import { t } from "@lingui/core/macro";
import * as stylex from "@stylexjs/stylex";
import { invoke } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { useEffect, useRef, useState } from "react";
import { Button, IconButton } from "../kit/Button";
import { Progress } from "../kit/Progress";
import { color, radius, shadow } from "../kit/tokens.stylex";

/** Waits a moment after launch, so the check never slows the first screen. */
const CHECK_DELAY_MS = 3000;
/** Gives up on a slow network rather than keep a request open. */
const CHECK_TIMEOUT_MS = 30_000;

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

/**
 * Looks for a newer version once, shortly after launch, and offers to install it
 * in a small card in the corner. The check asks GitHub for the latest release's
 * `latest.json` (the `plugins.updater` endpoint in tauri.conf.json); no file and
 * nothing about the user is sent. Every download is checked against the public
 * key in tauri.conf.json before it is installed. Development builds never check.
 *
 * Installing restarts the app. While `converting`, the card asks first: update
 * at the end of the conversion, or stop it and update now.
 */
export default function UpdateBanner({ converting }: { converting: boolean }) {
  const [update, setUpdate] = useState<Update | null>(null);
  const [state, setState] = useState<State>({ step: "available" });
  const [dismissed, setDismissed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        if (await invoke<boolean>("is_dev_build")) return;
        const found = await check({ timeout: CHECK_TIMEOUT_MS });
        if (!cancelled && found) setUpdate(found);
      } catch {
        // Offline, GitHub unreachable, or outside the app (a browser): try again next launch.
      }
    }, CHECK_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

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
