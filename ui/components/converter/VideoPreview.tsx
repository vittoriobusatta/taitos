import { t } from "@lingui/core/macro";
import * as stylex from "@stylexjs/stylex";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Button, Icon } from "../../kit";
import { color, font, radius } from "../../kit/tokens.stylex";
import { deltaLabel, fileName, sizeLabel } from "./model";
import { thumbOf } from "./Preview";
import { clockLabel, trimWithin, type Trim, type VideoInfo } from "./video";

/** Frames in the strip under the player. */
const FRAMES = 12;
/** A GIF longer than this is offered a shorter cut. */
const LONG_GIF = 15;
/** What that shorter cut keeps. */
const SHORT_GIF = 8;
/** The shortest part one can keep, in seconds. */
const MIN_KEPT = 0.5;

/** Frames asked of Rust once per path. */
const strips = new Map<string, Promise<string[]>>();
function framesOf(path: string) {
  let pending = strips.get(path);
  if (!pending) {
    pending = invoke<string[]>("video_frames", { path, count: FRAMES }).catch(() => []);
    strips.set(path, pending);
  }
  return pending;
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(target.tagName));

export interface VideoPreviewProps {
  /** The videos one can step through, in list order. */
  videos: VideoInfo[];
  path: string;
  trim: Trim | null;
  onTrim: (path: string, trim: Trim | null) => void;
  /** What this video becomes once converted, with its trim. */
  estimate: number | null;
  /** The original would be kept as it is. */
  kept: boolean;
  /** Bytes written, once converted: replaces the estimate. */
  written?: number | null;
  /** The file written, once converted and not yet put away: shown instead of the source. */
  output?: string | null;
  /** The group sends it to a GIF: a long one is offered a shorter cut. */
  gif: boolean;
  /** The « Convertir en » menu of this video. */
  convert?: ReactNode;
  onSelect: (path: string) => void;
  onClose: () => void;
}

/**
 * The largest box of the video's shape that fits in `stage`, in pixels.
 *
 * A phone filmed upright stores its frames lying down, with a rotation to apply.
 * WebKit misplaces such a video when `object-fit` has room to letterbox it: the
 * picture lands off centre and gets cut. A box of exactly the video's shape
 * leaves `object-fit` nothing to do. `width` and `height` are as displayed.
 */
function useFit(stage: HTMLElement | null, width: number, height: number) {
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    if (!stage) return;
    const measure = () => {
      const style = getComputedStyle(stage);
      const room = (size: number, start: string, end: string) =>
        Math.max(0, size - parseFloat(start) - parseFloat(end));
      setBox({
        width: room(stage.clientWidth, style.paddingLeft, style.paddingRight),
        height: room(stage.clientHeight, style.paddingTop, style.paddingBottom),
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stage]);
  if (!box || !width || !height || !box.width || !box.height) return null;
  const scale = Math.min(box.width / width, box.height / height);
  return { width: Math.floor(width * scale), height: Math.floor(height * scale) };
}

/** One video, played, with the strip that chooses the part to keep. */
export function VideoPreview({
  videos,
  path,
  trim,
  onTrim,
  estimate,
  kept,
  written,
  output,
  gif,
  convert,
  onSelect,
  onClose,
}: VideoPreviewProps) {
  const index = Math.max(0, videos.findIndex((info) => info.path === path));
  const info = videos[index];
  const duration = info?.duration ?? 0;
  const range = trimWithin(trim ?? undefined, duration) ?? { start: 0, end: duration };
  const trimmed = range.start > 0 || range.end < duration;

  const player = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(range.start);
  const [unplayable, setUnplayable] = useState(false);
  const [poster, setPoster] = useState<string | null>(null);
  const [frames, setFrames] = useState<string[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const fit = useFit(stage, info?.width ?? 0, info?.height ?? 0);

  useEffect(() => {
    let disposed = false;
    setPlaying(false);
    setUnplayable(false);
    setTime(range.start);
    setFrames([]);
    thumbOf(path).then((value) => !disposed && setPoster(value));
    framesOf(path).then((value) => !disposed && setFrames(value));
    return () => {
      disposed = true;
    };
    // A new file starts at the beginning of its kept part.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  // Keep the reading inside the kept part.
  const rangeRef = useRef(range);
  rangeRef.current = range;
  const onTime = () => {
    const video = player.current;
    if (!video) return;
    const { start, end } = rangeRef.current;
    if (video.currentTime >= end - 0.02) {
      video.currentTime = start;
      if (!video.loop && video.paused) setPlaying(false);
    }
    setTime(video.currentTime);
  };
  const toggle = () => {
    const video = player.current;
    if (!video || unplayable) return;
    if (video.paused) {
      const { start, end } = rangeRef.current;
      if (video.currentTime < start || video.currentTime >= end - 0.05) video.currentTime = start;
      void video.play().catch(() => setUnplayable(true));
    } else {
      video.pause();
    }
  };
  const seek = (seconds: number) => {
    const video = player.current;
    if (video) video.currentTime = seconds;
    setTime(seconds);
  };

  const step = (direction: -1 | 1) => {
    const next = videos[index + direction];
    if (next) onSelect(next.path);
  };
  const handlers = useRef({ onClose, step, toggle });
  handlers.current = { onClose, step, toggle };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        handlers.current.onClose();
      } else if (event.key === " ") {
        event.preventDefault();
        handlers.current.toggle();
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        handlers.current.step(event.key === "ArrowLeft" ? -1 : 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---- the strip
  const strip = useRef<HTMLDivElement>(null);
  const grab = useRef<"start" | "end" | "time" | null>(null);
  const timeAt = (event: ReactPointerEvent) => {
    const box = strip.current!.getBoundingClientRect();
    return Math.min(duration, Math.max(0, ((event.clientX - box.left) / box.width) * duration));
  };
  const setRange = (start: number, end: number) => {
    const next = { start: Math.round(start * 10) / 10, end: Math.round(end * 10) / 10 };
    onTrim(path, trimWithin(next, duration));
  };
  const move = (event: ReactPointerEvent) => {
    if (!grab.current || duration <= 0) return;
    const at = timeAt(event);
    if (grab.current === "start") {
      const start = Math.min(at, range.end - MIN_KEPT);
      setRange(start, range.end);
      seek(start);
    } else if (grab.current === "end") {
      const end = Math.max(at, range.start + MIN_KEPT);
      setRange(range.start, end);
      seek(end);
    } else {
      seek(Math.min(range.end, Math.max(range.start, at)));
    }
  };
  const percent = (seconds: number) => (duration > 0 ? (seconds / duration) * 100 : 0);

  const keptSeconds = range.end - range.start;
  const longGif = gif && keptSeconds > LONG_GIF && !dismissed.has(path);
  const source = info ? convertFileSrc(path, "media") : null;
  // The player cannot read a GIF: the picture shows it moving, the strip still cuts it.
  const animated = /\.gif$/i.test(path);
  // What was made, once it is: the source and its strip are done with.
  const [broken, setBroken] = useState<string | null>(null);
  const result = output && output !== broken ? output : null;
  const resultSource = result ? convertFileSrc(result, "media") : null;
  const resultKind = result ? (/\.(gif|webp)$/i.test(result) ? "image" : /\.m4a$/i.test(result) ? "sound" : "video") : null;

  if (!info) return null;
  return (
    <section {...stylex.props(styles.root)} aria-label={t`Aperçu de ${fileName(path)}`}>
      <header {...stylex.props(styles.head)}>
        <button type="button" onClick={onClose} {...stylex.props(styles.back)}>
          <Icon name="arrowLeft" size={14} />
          {t`Tous les fichiers`}
        </button>
        <b {...stylex.props(styles.name)} title={path}>
          {fileName(path)}
        </b>
        {convert}
        <div {...stylex.props(styles.numbers)}>
          <span>
            {sizeLabel(info.size)} →{" "}
            {kept ? (
              <b {...stylex.props(styles.strong)}>{t`gardée telle quelle`}</b>
            ) : written != null ? (
              <>
                <b {...stylex.props(styles.strong)}>{sizeLabel(written)}</b>{" "}
                <em {...stylex.props(styles.delta, written > info.size && styles.worse)}>
                  ({deltaLabel(info.size, written)})
                </em>
              </>
            ) : estimate != null ? (
              <>
                <b {...stylex.props(styles.strong)}>≈ {sizeLabel(estimate)}</b>{" "}
                <em {...stylex.props(styles.delta, estimate > info.size && styles.worse)}>
                  ({deltaLabel(info.size, estimate)})
                </em>
              </>
            ) : (
              "—"
            )}
          </span>
          <small {...stylex.props(styles.dims)}>
            {info.width} × {info.height} · {clockLabel(duration)}
          </small>
        </div>
      </header>

      {resultSource ? (
        <div ref={setStage} {...stylex.props(styles.stage)}>
          {resultKind === "image" ? (
            <img key={result} src={resultSource} alt="" onError={() => setBroken(result)} {...stylex.props(styles.picture)} />
          ) : resultKind === "sound" ? (
            <audio key={result} src={resultSource} controls onError={() => setBroken(result)} />
          ) : (
            <video
              key={result}
              src={resultSource}
              controls
              playsInline
              onError={() => setBroken(result)}
              {...stylex.props(styles.video, fit && styles.fitted(fit.width, fit.height))}
            />
          )}
          <span {...stylex.props(styles.madeTag)}>{t`Fichier créé`}</span>
        </div>
      ) : (
      <>
      <div ref={setStage} {...stylex.props(styles.stage)}>
        {animated && source ? (
          <img key={path} src={source} alt="" {...stylex.props(styles.picture)} />
        ) : unplayable ? (
          <div {...stylex.props(styles.still)}>
            {poster ? <img src={poster} alt="" {...stylex.props(styles.stillImage)} /> : null}
            <p {...stylex.props(styles.stillText)}>
              {t`Cette vidéo ne se lit pas ici. La découpe marche quand même : choisis la partie à garder avec la bande.`}
            </p>
          </div>
        ) : (
          <video
            key={path}
            ref={player}
            src={source ?? undefined}
            poster={poster ?? undefined}
            preload="metadata"
            playsInline
            onClick={toggle}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onTimeUpdate={onTime}
            onLoadedMetadata={() => seek(range.start)}
            onError={() => setUnplayable(true)}
            {...stylex.props(styles.video, styles.playable, fit && styles.fitted(fit.width, fit.height))}
          />
        )}
        <div {...stylex.props(styles.overlay)}>
          <button
            type="button"
            onClick={toggle}
            disabled={unplayable || animated}
            aria-label={playing ? t`Pause` : t`Lecture`}
            title={playing ? t`Pause (espace)` : t`Lecture (espace)`}
            {...stylex.props(styles.play)}
          >
            <Icon name={playing ? "pause" : "play"} size={12} />
          </button>
          <span {...stylex.props(styles.clock)}>
            <b {...stylex.props(styles.clockNow)}>{clockLabel(time)}</b> / {clockLabel(duration)}
          </span>
        </div>
      </div>

      <div {...stylex.props(styles.trimArea)}>
        {longGif ? (
          <div {...stylex.props(styles.advice)} role="status">
            <span {...stylex.props(styles.adviceText)}>
              {estimate != null
                ? t`Un GIF de ${clockLabel(keptSeconds)} pèserait ≈ ${sizeLabel(estimate)}. Les GIF sont faits pour quelques secondes.`
                : t`Un GIF de ${clockLabel(keptSeconds)} serait très lourd. Les GIF sont faits pour quelques secondes.`}
            </span>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                const start = Math.min(range.start, Math.max(0, duration - SHORT_GIF));
                setRange(start, start + SHORT_GIF);
                seek(start);
              }}
            >
              {t`Garder ${SHORT_GIF} s`}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setDismissed((value) => new Set(value).add(path))}>
              {t`Tout garder`}
            </Button>
          </div>
        ) : null}
        <div {...stylex.props(styles.labels)} aria-hidden="true">
          <span {...stylex.props(styles.label)} style={{ left: `calc(${percent(range.start)}% + 7px)` }}>
            {clockLabel(range.start)}
          </span>
          <span {...stylex.props(styles.label)} style={{ left: `calc(${percent(range.end)}% - 7px)` }}>
            {clockLabel(range.end)}
          </span>
          {trimmed ? (
            <button type="button" onClick={() => onTrim(path, null)} {...stylex.props(styles.reset)}>
              {t`Tout garder`}
            </button>
          ) : null}
        </div>
        <div
          ref={strip}
          role="group"
          aria-label={t`Partie gardée : ${clockLabel(range.start)} à ${clockLabel(range.end)}`}
          onPointerDown={(event) => {
            const target = event.target as HTMLElement;
            grab.current = target.dataset.handle === "start" ? "start" : target.dataset.handle === "end" ? "end" : "time";
            if (grab.current !== "time") player.current?.pause();
            event.currentTarget.setPointerCapture(event.pointerId);
            move(event);
          }}
          onPointerMove={move}
          onPointerUp={() => (grab.current = null)}
          onPointerCancel={() => (grab.current = null)}
          {...stylex.props(styles.strip)}
        >
          <div {...stylex.props(styles.frames)}>
            {Array.from({ length: FRAMES }, (_, frame) =>
              frames[frame] ? (
                <img key={frame} src={frames[frame]} alt="" draggable={false} {...stylex.props(styles.frame)} />
              ) : (
                <span key={frame} {...stylex.props(styles.frame)} />
              ),
            )}
          </div>
          <div {...stylex.props(styles.shade)} style={{ left: 0, width: `${percent(range.start)}%` }} />
          <div {...stylex.props(styles.shade)} style={{ left: `${percent(range.end)}%`, right: 0 }} />
          <div
            {...stylex.props(styles.selection)}
            style={{ left: `${percent(range.start)}%`, right: `${100 - percent(range.end)}%` }}
          />
          <span
            data-handle="start"
            {...stylex.props(styles.handle, styles.handleStart)}
            style={{ left: `${percent(range.start)}%` }}
          />
          <span
            data-handle="end"
            {...stylex.props(styles.handle, styles.handleEnd)}
            style={{ left: `calc(${percent(range.end)}% - 14px)` }}
          />
          <span {...stylex.props(styles.playhead)} style={{ left: `${percent(time)}%` }} />
          <span {...stylex.props(styles.kept)} style={{ left: `${percent((range.start + range.end) / 2)}%` }}>
            {/* From the two labels as shown, so 0:08 → 0:16 always reads 0:08. */}
            {clockLabel(Math.round(range.end) - Math.round(range.start))}
          </span>
        </div>
      </div>
      </>
      )}

      {videos.length > 1 ? (
        <footer {...stylex.props(styles.foot)}>
          <div {...stylex.props(styles.thumbs)} aria-label={t`Vidéos`}>
            {videos.map((item) => (
              <Thumb key={item.path} path={item.path} current={item.path === path} onClick={() => onSelect(item.path)} />
            ))}
          </div>
        </footer>
      ) : null}
    </section>
  );
}

function Thumb({ path, current, onClick }: { path: string; current: boolean; onClick: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let disposed = false;
    thumbOf(path).then((value) => !disposed && setSrc(value));
    return () => {
      disposed = true;
    };
  }, [path]);
  return (
    <button
      type="button"
      aria-label={fileName(path)}
      aria-current={current || undefined}
      title={fileName(path)}
      onClick={onClick}
      {...stylex.props(styles.thumb, current && styles.thumbCurrent)}
    >
      {src ? <img src={src} alt="" {...stylex.props(styles.thumbImage)} /> : null}
    </button>
  );
}

const TRIM_YELLOW = "#f2b705";

const styles = stylex.create({
  root: {
    flexGrow: 1,
    minWidth: 0,
    minHeight: 0,
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gridTemplateRows: "auto minmax(0, 1fr) auto auto",
    overflow: "hidden",
    backgroundColor: color.bgHover,
  },
  head: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    height: 57, // The list header (56) plus this bottom border, so the line sits at the same place.
    paddingInline: 16,
    backgroundColor: color.bg,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: color.border,
  },
  back: {
    flexShrink: 0,
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    height: 28,
    paddingInline: 8,
    margin: 0,
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: { default: "transparent", ":hover": color.bgHover },
    color: color.textSecondary,
    font: "inherit",
    fontSize: 13,
    cursor: "pointer",
  },
  name: {
    flexGrow: 1,
    minWidth: 0,
    overflow: "hidden",
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
    fontWeight: 500,
  },
  numbers: {
    flexShrink: 0,
    display: "grid",
    textAlign: "right",
    fontFamily: font.mono,
    fontSize: 12,
    lineHeight: 1.35,
    color: color.textSecondary,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
  strong: { fontWeight: 500, color: color.text },
  delta: { fontStyle: "normal", color: color.success },
  worse: { color: color.warning },
  dims: { fontSize: 11.5, color: color.textMuted },
  stage: {
    position: "relative",
    minHeight: 0,
    padding: 20,
    display: "grid",
    placeItems: "center",
    overflow: "hidden",
  },
  video: {
    maxWidth: "100%",
    maxHeight: "100%",
    width: "100%",
    height: "100%",
    objectFit: "contain",
    display: "block",
  },
  playable: { cursor: "pointer" },
  /** Exactly the video's shape: see `useFit`. */
  fitted: (width: number, height: number) => ({ width, height }),
  /** A picture shown as it is: a GIF, the file made. */
  picture: {
    maxWidth: "100%",
    maxHeight: "100%",
    width: "100%",
    height: "100%",
    objectFit: "contain",
    display: "block",
  },
  madeTag: {
    position: "absolute",
    left: 28,
    top: 28,
    paddingBlock: 4,
    paddingInline: 10,
    borderRadius: 999,
    fontSize: 12,
    fontWeight: 500,
    color: "#fff",
    backgroundColor: "rgba(0, 0, 0, 0.6)",
  },
  still: { display: "grid", justifyItems: "center", gap: 12, maxWidth: 420 },
  stillImage: { maxWidth: "100%", maxHeight: 280, borderRadius: radius.md, opacity: 0.6 },
  stillText: { margin: 0, textAlign: "center", color: color.textSecondary, fontSize: 13 },
  /** Play and time, in the picture's bottom left corner. */
  overlay: {
    position: "absolute",
    left: 28,
    bottom: 28,
    display: "flex",
    alignItems: "center",
    gap: 8,
    paddingBlock: 4,
    paddingInlineStart: 4,
    paddingInlineEnd: 12,
    borderRadius: radius.full,
    backgroundColor: "rgba(23, 23, 23, 0.82)",
    color: "#fff",
  },
  play: {
    display: "grid",
    placeItems: "center",
    width: 26,
    height: 26,
    padding: 0,
    margin: 0,
    borderWidth: 0,
    borderRadius: radius.full,
    backgroundColor: { default: "#fff", ":hover": "#ececec" },
    color: "#171717",
    cursor: { default: "pointer", ":disabled": "default" },
  },
  clock: { fontFamily: font.mono, fontSize: 12, fontVariantNumeric: "tabular-nums", color: "rgba(255, 255, 255, 0.75)" },
  clockNow: { fontWeight: 500, color: "#fff" },
  trimArea: {
    display: "grid",
    gap: 4,
    paddingTop: 10,
    paddingBottom: 14,
    paddingInline: 16,
    backgroundColor: color.bg,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: color.border,
  },
  advice: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    marginBottom: 6,
    paddingBlock: 6,
    paddingInline: 10,
    borderRadius: radius.lg,
    backgroundColor: color.warningBg,
    color: color.warningText,
    fontSize: 13,
  },
  adviceText: { flexGrow: 1, flexBasis: 220 },
  labels: { position: "relative", height: 18 },
  label: {
    position: "absolute",
    top: 0,
    transform: "translateX(-50%)",
    paddingInline: 5,
    borderRadius: radius.xs,
    backgroundColor: TRIM_YELLOW,
    color: color.text,
    fontFamily: font.mono,
    fontSize: 11,
    lineHeight: "16px",
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
  reset: {
    position: "absolute",
    right: 0,
    top: -2,
    height: 20,
    paddingInline: 6,
    margin: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover": color.bgHover },
    color: color.textSecondary,
    font: "inherit",
    fontSize: 12,
    cursor: "pointer",
  },
  strip: {
    position: "relative",
    height: 46,
    overflow: "hidden",
    borderRadius: radius.lg,
    backgroundColor: "#111",
    touchAction: "none",
    userSelect: "none",
    cursor: "pointer",
  },
  frames: { position: "absolute", inset: 0, display: "flex", pointerEvents: "none" },
  frame: { flexGrow: 1, flexBasis: 0, minWidth: 0, height: "100%", objectFit: "cover", display: "block" },
  shade: { position: "absolute", top: 0, bottom: 0, backgroundColor: color.trimShade, pointerEvents: "none" },
  selection: {
    position: "absolute",
    top: 0,
    bottom: 0,
    borderBlockWidth: 3,
    borderBlockStyle: "solid",
    borderBlockColor: TRIM_YELLOW,
    pointerEvents: "none",
  },
  handle: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 14,
    backgroundColor: TRIM_YELLOW,
    cursor: "ew-resize",
    "::after": {
      content: '""',
      position: "absolute",
      top: "50%",
      left: 6,
      width: 2,
      height: 14,
      marginTop: -7,
      borderRadius: 2,
      backgroundColor: "rgba(0, 0, 0, 0.45)",
      pointerEvents: "none",
    },
  },
  handleStart: { borderTopLeftRadius: radius.lg, borderBottomLeftRadius: radius.lg },
  handleEnd: { borderTopRightRadius: radius.lg, borderBottomRightRadius: radius.lg },
  playhead: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 2,
    marginLeft: -1,
    backgroundColor: "#fff",
    boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.4)",
    pointerEvents: "none",
  },
  /** How long the kept part lasts, in its middle. */
  kept: {
    position: "absolute",
    top: "50%",
    transform: "translate(-50%, -50%)",
    paddingInline: 7,
    borderRadius: radius.full,
    backgroundColor: "rgba(23, 23, 23, 0.82)",
    color: "#fff",
    fontFamily: font.mono,
    fontSize: 11,
    lineHeight: "18px",
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
    pointerEvents: "none",
  },
  foot: {
    minWidth: 0,
    paddingBlock: 10,
    paddingInline: 16,
    backgroundColor: color.bg,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: color.border,
  },
  thumbs: {
    display: "flex",
    justifyContent: "safe center",
    gap: 8,
    paddingBlock: 4,
    paddingInline: 4,
    overflowX: "auto",
    scrollbarWidth: "none",
  },
  thumb: {
    flexShrink: 0,
    width: 56,
    height: 40,
    padding: 0,
    margin: 0,
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: color.bgSubtle,
    boxShadow: `0 0 0 1px ${color.border}`,
    opacity: { default: 0.6, ":hover": 1 },
    cursor: "pointer",
  },
  thumbCurrent: { opacity: 1, boxShadow: `0 0 0 2px ${color.inverse}` },
  thumbImage: { width: "100%", height: "100%", display: "block", objectFit: "cover", borderRadius: radius.md },
});
