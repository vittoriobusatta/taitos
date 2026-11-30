import { t } from "@lingui/core/macro";
import * as stylex from "@stylexjs/stylex";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { useEffect, useRef, useState } from "react";
import { Button, IconButton } from "../kit/Button";
import { Progress } from "../kit/Progress";
import { StatusIcon } from "../kit/StatusIcon";
import { color, radius, shadow } from "../kit/tokens.stylex";

/** Waits a moment after launch, so the check never slows the first screen. */
const CHECK_DELAY_MS = 3000;
/** Looks again while the app stays open, so a new version shows without a relaunch. */
const RECHECK_MS = 60 * 60 * 1000;
/** Gives up on a slow network rather than keep a request open. */
const CHECK_TIMEOUT_MS = 30_000;
/** How long the answer to Check for Updates… stays when there is nothing to install. */
const NOTICE_MS = 6000;

const styles = stylex.create({
  banner: {
    position: "fixed",
    insetInlineStart: 28,
    bottom: 28,
    zIndex: 12,
    display: "flex",
    flexDirection: "column",
    gap: 8,
    width: 300,
    maxWidth: "calc(100vw - 56px)",
    padding: 12,
    borderRadius: radius.lg,
    backgroundColor: color.bg,
    boxShadow: shadow.popover,
    fontSize: 13,
    color: color.text,
  },
  row: { display: "flex", alignItems: "center", gap: 8 },
  actions: { display: "flex", flexWrap: "wrap", gap: 8 },
  text: { flexGrow: 1, minWidth: 0 },
  title: { margin: 0, fontWeight: 500 },
  detail: { margin: 0, fontSize: 12, color: color.textSecondary },
  close: { marginBlock: -4, marginInlineEnd: -4 },
});

type State =
  | { step: "available" }
  /** Asked to update while a conversion runs: wait for it, or stop it. */
  | { step: "confirm" }
  /** Installs as soon as the conversion ends. */
  | { step: "waiting" }
  | { step: "downloading"; percent: number | null }
  | { step: "installing" }
  | { step: "failed" };

/** The answer to Check for Updates… when it finds nothing to install. */
type Notice =
  | { kind: "checking" }
  | { kind: "upToDate"; version: string }
  /** Development builds never look for updates. */
  | { kind: "dev" }
  /** Offline, or GitHub unreachable. */
  | { kind: "failed" };

/**
 * Looks for a newer version shortly after launch, then every hour while the app
 * stays open, and offers to install it in a small card in the corner. The check asks GitHub for the latest release's
 * `latest.json` (the `plugins.updater` endpoint in tauri.conf.json); no file and
 * nothing about the user is sent. Every download is checked against the public
 * key in tauri.conf.json before it is installed. Development builds never check.
 *
 * Check for Updates…, in the app menu (the Help menu on Windows and Linux), looks
 * again on demand: a new version shows in the same card, and otherwise the card
 * says the app is up to date (or why it couldn't tell) for a few seconds.
 *
 * Installing restarts the app. While `converting`, the card asks first: update
 * at the end of the conversion, or stop it and update now.
 */
export default function UpdateBanner({ converting }: { converting: boolean }) {
  const [update, setUpdate] = useState<Update | null>(null);
  const [state, setState] = useState<State>({ step: "available" });
  const [dismissed, setDismissed] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const started = useRef(false);
  const updateRef = useRef<Update | null>(null);
  /** Counts the checks asked from the menu, so only the latest one answers. */
  const lastCheck = useRef(0);

  useEffect(() => {
    let mounted = true;

    /** Looks for a newer version. `manual` checks, from the menu, always answer. */
    const lookForUpdate = async (manual: boolean) => {
      if (updateRef.current) {
        // Already found: show it again if it was put off.
        if (manual) setDismissed(false);
        return;
      }
      // Only menu checks count: a background check that starts meanwhile must not
      // silence the answer, or the card would keep saying "Checking…".
      const id = manual ? ++lastCheck.current : lastCheck.current;
      const answer = (next: Notice | null) => {
        if (manual && mounted && id === lastCheck.current) setNotice(next);
      };
      answer({ kind: "checking" });
      try {
        if (await invoke<boolean>("is_dev_build")) return answer({ kind: "dev" });
        const found = await check({ timeout: CHECK_TIMEOUT_MS });
        if (!mounted) return;
        if (found) {
          updateRef.current = found;
          setUpdate(found);
          setDismissed(false);
          setNotice(null);
        } else {
          answer({ kind: "upToDate", version: await getVersion() });
        }
      } catch {
        // Offline, GitHub unreachable, or outside the app (a browser): try again at the next check.
        answer({ kind: "failed" });
      }
    };

    const timer = window.setTimeout(() => void lookForUpdate(false), CHECK_DELAY_MS);
    // Once a version is found, the checks stop (see the top of lookForUpdate).
    const recheck = window.setInterval(() => void lookForUpdate(false), RECHECK_MS);
    const unlisten = listen("check-updates", () => void lookForUpdate(true)).catch(() => null);
    return () => {
      mounted = false;
      window.clearTimeout(timer);
      window.clearInterval(recheck);
      void unlisten.then((stop) => stop?.());
    };
  }, []);

  // The answer goes away by itself, except while the check runs.
  useEffect(() => {
    if (!notice || notice.kind === "checking") return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const install = async () => {
    if (!update || started.current) return;
    started.current = true;
    setState({ step: "downloading", percent: null });
    let total = 0;
    let received = 0;
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
        } else if (event.event === "Progress") {
          received += event.data.chunkLength;
          if (total > 0) setState({ step: "downloading", percent: Math.min(100, Math.round((received / total) * 100)) });
        } else if (event.event === "Finished") {
          setState({ step: "installing" });
        }
      });
      // On Windows the installer closes the app itself and opens the new version.
      await relaunch();
    } catch {
      started.current = false;
      setState({ step: "failed" });
    }
  };

  /** Stops the conversion in progress (FFmpeg included), then updates. */
  const installNow = () => {
    void invoke("cancel_conversion").catch(() => {});
    void install();
  };

  // The conversion ended: install if asked to, or forget the question.
  useEffect(() => {
    if (converting) return;
    if (state.step === "waiting") void install();
    else if (state.step === "confirm") setState({ step: "available" });
  }, [converting, state.step]);

  if ((!update || dismissed) && notice) {
    const title = {
      checking: t`Recherche de mises à jour…`,
      upToDate: t`Taitos est à jour`,
      dev: t`Pas de mises à jour en développement`,
      failed: t`Impossible de vérifier les mises à jour`,
    }[notice.kind];
    const current = notice.kind === "upToDate" ? notice.version : "";
    const detail = {
      checking: null,
      upToDate: t`Tu as la dernière version, ${current}.`,
      dev: t`Seule l’app installée cherche les nouvelles versions.`,
      failed: t`Vérifie ta connexion à Internet, puis réessaie.`,
    }[notice.kind];
    const status =
      notice.kind === "dev" ? null : ({ checking: "running", upToDate: "success", failed: "error" } as const)[notice.kind];
    return (
      <section role="status" aria-label={t`Mise à jour`} {...stylex.props(styles.banner)}>
        <div {...stylex.props(styles.row)}>
          {status ? <StatusIcon status={status} /> : null}
          <div {...stylex.props(styles.text)}>
            <p {...stylex.props(styles.title)}>{title}</p>
            {detail ? <p {...stylex.props(styles.detail)}>{detail}</p> : null}
          </div>
          <IconButton icon="x" size="sm" label={t`Fermer`} xstyle={styles.close} onClick={() => setNotice(null)} />
        </div>
      </section>
    );
  }

  if (!update || dismissed) return null;

  const busy = state.step === "downloading" || state.step === "installing";
  const version = update.version;
  const detail = {
    available: t`Tes réglages sont conservés.`,
    confirm: t`Une conversion est en cours, et la mise à jour redémarre Taitos.`,
    waiting: t`Elle s’installera à la fin de la conversion.`,
    downloading:
      state.step === "downloading" && state.percent !== null
        ? t`Téléchargement… ${state.percent} %`
        : t`Téléchargement…`,
    installing: t`Installation, Taitos va redémarrer…`,
    failed: t`Réessaie, ou télécharge-la sur la page GitHub de Taitos.`,
  }[state.step];

  return (
    <section role="status" aria-label={t`Mise à jour`} {...stylex.props(styles.banner)}>
      <div {...stylex.props(styles.row)}>
        <div {...stylex.props(styles.text)}>
          <p {...stylex.props(styles.title)}>
            {state.step === "failed" ? t`La mise à jour n’a pas pu s’installer` : t`Taitos ${version} est disponible`}
          </p>
          <p {...stylex.props(styles.detail)}>{detail}</p>
        </div>
        {busy ? null : (
          <IconButton
            icon="x"
            size="sm"
            label={t`Plus tard`}
            xstyle={styles.close}
            onClick={() => (state.step === "waiting" || state.step === "confirm" ? setState({ step: "available" }) : setDismissed(true))}
          />
        )}
      </div>
      {busy ? (
        <Progress
          value={state.step === "downloading" ? state.percent : null}
          label={t({ message: "Téléchargement de la mise à jour", comment: "Progress bar label" })}
        />
      ) : state.step === "confirm" ? (
        <div {...stylex.props(styles.actions)}>
          <Button variant="primary" size="sm" onClick={() => setState({ step: "waiting" })}>
            {t`À la fin de la conversion`}
          </Button>
          <Button variant="secondary" size="sm" onClick={installNow}>
            {t({ message: "Arrêter et mettre à jour", comment: "Stops the conversion in progress, then updates" })}
          </Button>
        </div>
      ) : state.step === "waiting" ? (
        <div {...stylex.props(styles.row)}>
          <Button variant="secondary" size="sm" onClick={installNow}>
            {t({ message: "Arrêter et mettre à jour", comment: "Stops the conversion in progress, then updates" })}
          </Button>
        </div>
      ) : (
        <div {...stylex.props(styles.row)}>
          <Button
            variant="primary"
            size="sm"
            onClick={() => (converting ? setState({ step: "confirm" }) : void install())}
          >
            {state.step === "failed" ? t`Réessayer` : t`Mettre à jour`}
          </Button>
        </div>
      )}
    </section>
  );
}
