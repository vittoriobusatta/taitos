import { t } from "@lingui/core/macro";
import * as stylex from "@stylexjs/stylex";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { Icon, Spinner } from "../../kit";
import { color, font, radius, shadow } from "../../kit/tokens.stylex";
import {
  imageRequest,
  type ExportContext,
  type ExportImage,
  type ImageFormat,
  type ImageInfo,
} from "./export";
import { FORMAT_LABEL, deltaLabel, fileName, sizeLabel } from "./model";

/** What the `preview` command sends back. */
type Rendered = {
  output: string;
  estimatedBytes: number;
  exact: boolean;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
};

export function useRenderedPreview(path: string | null, format: ImageFormat | null, context: ExportContext) {
  const request = path && format ? imageRequest(context.image) : null;
  const key = request ? JSON.stringify([path, format, request]) : null;
  const [rendered, setRendered] = useState<{ path: string; key: string; value: Rendered } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);

  // Let the slider settle before encoding, and discard results for requests that have changed.
  useEffect(() => {
    if (!path || !format || !request || !key) {
      setRendered(null);
      setFailure(null);
      return;
    }
    let disposed = false;
    const timer = window.setTimeout(() => {
      invoke<Rendered>("preview", { request: { path, format, image: request } })
        .then((value) => {
          if (disposed) return;
          setRendered({ path, key, value });
          setFailure(null);
        })
        .catch((cause) => {
          if (!disposed) setFailure({ key, message: String(cause) });
        });
    }, 150);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
    // The key captures the file, format and encoding settings.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const current = rendered?.key === key ? rendered.value : null;
  const error = failure?.key === key ? failure.message : "";
  return {
    shown: rendered?.path === path ? rendered.value : null,
    current,
    loading: key !== null && !current && !error,
    error,
  };
}

/** One file as the frame shows it. */
type Scene = { path: string; original: string | null; after: string | null; width: number | null; height: number | null };

/** Zoom steps in percent of the source's real pixels; "fit" shows the whole image. */
const ZOOM_STEPS = [25, 50, 100, 200, 400];
type Zoom = "fit" | number;
const STRIP_INSET = 4;

function stripScrollBehavior(): ScrollBehavior {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}

/** Thumbnails asked of Rust once per path. */
const thumbs = new Map<string, Promise<string | null>>();
export function thumbOf(path: string) {
  let pending = thumbs.get(path);
  if (!pending) {
    pending = invoke<string>("thumbnail", { path }).catch(() => null);
    thumbs.set(path, pending);
  }
  return pending;
}

export function settingLabel(format: ImageFormat, image: ExportImage) {
  const label = FORMAT_LABEL[format];
  if (format === "png") return label;
  if (format === "webp" && image.lossless) return t`${label} · sans perte`;
  const quality = image.quality;
  return t({ message: `${label} · q ${quality}`, comment: "q stands for quality" });
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(target.tagName));

export interface PreviewProps {
  format: ImageFormat;
  context: ExportContext;
  /** The images one can step through, in list order. */
  images: ImageInfo[];
  path: string;
  render: ReturnType<typeof useRenderedPreview>;
  /** The « Convertir en » menu of this image. */
  convert?: ReactNode;
  onSelect: (path: string) => void;
  onClose: () => void;
}

/** One image before and after the export settings, in place of the file list. */
export function Preview({ format, context, images, path, render, convert, onSelect, onClose }: PreviewProps) {
  const index = Math.max(
    0,
    images.findIndex((info) => info.path === path),
  );
  const info = images[index] ?? { path, size: 0, width: null, height: null };
  const image = context.image;
  const { shown, current, loading, error } = render;
  const [split, setSplit] = useState(50);
  const [zoom, setZoom] = useState<Zoom>("fit");
  const [compare, setCompare] = useState<HTMLDivElement | null>(null);
  const [boxWidth, setBoxWidth] = useState(0);
  useLayoutEffect(() => {
    if (!compare) return;
    const observer = new ResizeObserver(() => setBoxWidth(compare.offsetWidth));
    observer.observe(compare);
    setBoxWidth(compare.offsetWidth);
    return () => observer.disconnect();
  }, [compare]);
  const strip = useRef<HTMLDivElement>(null);
  const previousStripPath = useRef<string | null>(null);
  useLayoutEffect(() => {
    const box = strip.current;
    const selected = box?.querySelector<HTMLButtonElement>('[aria-current="true"]');
    if (!box || !selected) return;
    const behavior = previousStripPath.current === null ? "auto" : stripScrollBehavior();
    previousStripPath.current = path;
    const viewport = box.getBoundingClientRect();
    const bounds = selected.getBoundingClientRect();
    const left = bounds.left - viewport.left - STRIP_INSET;
    const right = bounds.right - viewport.right + STRIP_INSET;
    if (left < -1 || right > 1) {
      box.scrollTo({ left: box.scrollLeft + (left < -1 ? left : right), behavior });
    }
  }, [path, index]);
  const [source, setSource] = useState<{ path: string; url: string } | null>(null);
  const [thumb, setThumb] = useState<{ path: string; url: string } | null>(null);

  // The before does not depend on the settings: show the thumbnail at once, then the source at preview size.
  const neighbors = [images[index - 1]?.path, images[index + 1]?.path].filter((item): item is string => !!item);
  const neighborKey = neighbors.join("\n");
  useEffect(() => {
    let disposed = false;
    let url: string | null = null;
    thumbOf(path).then((value) => !disposed && value && setThumb({ path, url: value }));
    invoke<ArrayBuffer>("preview_source", { path })
      .then(async (bytes) => {
        if (disposed) return;
        url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
        const decoded = new Image();
        decoded.src = url;
        await decoded.decode();
        if (!disposed) setSource({ path, url });
      })
      .catch(() => {})
      .finally(() => {
        // Then decode the files one may step to, while this one is looked at.
        if (!disposed && neighbors.length > 0) invoke("prefetch_preview", { paths: neighbors }).catch(() => {});
      });
    return () => {
      disposed = true;
      if (url) URL.revokeObjectURL(url);
    };
    // `neighborKey` stands for `neighbors`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, neighborKey]);

  const step = (direction: -1 | 1) => {
    const next = images[index + direction];
    if (next) onSelect(next.path);
  };

  const handlers = useRef({ onClose, step, zoomBy: (_direction: -1 | 1) => {}, setZoom });
  handlers.current = { onClose, step, zoomBy: (direction: -1 | 1) => zoomBy(direction), setZoom };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      if (event.key === "Escape" || event.key === " ") {
        event.preventDefault();
        handlers.current.onClose();
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        handlers.current.step(event.key === "ArrowLeft" ? -1 : 1);
      } else if (event.key === "+" || event.key === "=" || event.key === "-") {
        event.preventDefault();
        handlers.current.zoomBy(event.key === "-" ? -1 : 1);
      } else if (event.key === "0" || event.key === "1") {
        event.preventDefault();
        handlers.current.setZoom(event.key === "0" ? "fit" : 100);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const moveSplit = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setSplit(Math.min(100, Math.max(0, ((event.clientX - box.left) / box.width) * 100)));
  };

  // What the frame shows: this file once its after is encoded. Until then the
  // last file stays in place, both halves and frame size, so stepping through
  // the files never flashes an empty or wrongly sized frame.
  const live: Scene = {
    path,
    original: source?.path === path ? source.url : thumb?.path === path ? thumb.url : null,
    after: shown?.output ?? null,
    width: shown?.sourceWidth ?? info.width,
    height: shown?.sourceHeight ?? info.height,
  };
  const lastScene = useRef<Scene | null>(null);
  const settled = live.after !== null && live.original !== null;
  if (settled) lastScene.current = live;
  const held = !settled && !error && lastScene.current !== null && lastScene.current.path !== path;
  const scene = held ? lastScene.current! : live;
  const { original, width, height } = scene;
  const ratio = width && height ? width / height : 4 / 3;

  // "Fit" is whatever percent of the real pixels the frame shows; steps are relative to the source.
  const fitPercent = width && boxWidth ? (boxWidth / width) * 100 : 100;
  const percent = zoom === "fit" ? fitPercent : zoom;
  const scale = percent / fitPercent;
  const smaller = ZOOM_STEPS.filter((value) => value < percent - 0.5);
  const larger = ZOOM_STEPS.filter((value) => value > percent + 0.5);
  function zoomBy(direction: -1 | 1) {
    const next = direction < 0 ? smaller[smaller.length - 1] : larger[0];
    if (next !== undefined) setZoom(next);
  }

  return (
    <section {...stylex.props(styles.root)} aria-label={t`Aperçu de ${fileName(path)}`}>
      <header {...stylex.props(styles.head)}>
        <button type="button" onClick={onClose} {...stylex.props(styles.back)}>
          <Icon name="arrowLeft" size={14} />
          {t`Tous les fichiers`}
        </button>
        <div {...stylex.props(styles.title)}>
          <b {...stylex.props(styles.titleName)} title={path}>
            {fileName(path)}
          </b>
        </div>
        {convert}
        <div {...stylex.props(styles.numbers)}>
          {current ? (
            <>
              {sizeLabel(info.size)} →{" "}
              <b {...stylex.props(styles.numbersStrong)}>
                {current.exact ? "" : "≈ "}
                {sizeLabel(current.estimatedBytes)}
              </b>{" "}
              {info.size > 0 ? (
                <em {...stylex.props(styles.numbersDelta, current.estimatedBytes > info.size && styles.numbersWorse)}>
                  ({deltaLabel(info.size, current.estimatedBytes)})
                </em>
              ) : null}
            </>
          ) : loading ? t`Calcul…` : "—"}
          <small {...stylex.props(styles.numbersDims)}>
            {current ? `${current.width} × ${current.height} px` : width && height ? `${width} × ${height} px` : ""}
          </small>
        </div>
      </header>

      <div {...stylex.props(styles.stage)}>
        <div {...stylex.props(styles.frame)}>
          <div
            ref={setCompare}
            role="slider"
            tabIndex={0}
            aria-label={t`Séparation avant / après`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(split)}
            aria-valuetext={t`${Math.round(split)} % d’original`}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              moveSplit(event);
            }}
            onPointerMove={(event) => event.buttons && moveSplit(event)}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              event.stopPropagation();
              setSplit((value) => Math.min(100, Math.max(0, value + (event.key === "ArrowLeft" ? -5 : 5))));
            }}
            {...stylex.props(styles.compare)}
            style={
              {
                "--split": `${split}%`,
                "--ratio": String(ratio),
                transform: `scale(${scale})`,
                imageRendering: scale > 1.01 ? "pixelated" : undefined,
              } as CSSProperties
            }
          >
            <div {...stylex.props(styles.pane, styles.before)}>
              {original ? <img src={original} alt="" draggable={false} {...stylex.props(styles.layer, styles.beforeImage)} /> : null}
            </div>
            <div {...stylex.props(styles.pane, styles.after)}>
              {scene.after ? <img src={scene.after} alt="" draggable={false} {...stylex.props(styles.layer, styles.afterImage)} /> : null}
            </div>
            {error && !loading ? (
              <span {...stylex.props(styles.pending)}>
                <span {...stylex.props(styles.message)} role="alert">
                  {error}
                </span>
              </span>
            ) : held ? (
              <span {...stylex.props(styles.pendingCorner)}>
                <Spinner label={t`Encodage de l’aperçu`} />
              </span>
            ) : loading || !shown ? (
              <span {...stylex.props(styles.pending)}>
                <Spinner label={shown ? t`Mise à jour de l’aperçu` : t`Encodage de l’aperçu`} />
              </span>
            ) : null}
            <span {...stylex.props(styles.handle)} aria-hidden="true">
              <span {...stylex.props(styles.knob)}>
                <Icon name="chevronLeft" size={10} />
                <Icon name="chevronRight" size={10} />
              </span>
            </span>
            <span {...stylex.props(styles.tag, styles.tagStart)}>{t({ message: "Original", comment: "The image before conversion" })}</span>
            <span {...stylex.props(styles.tag, styles.tagEnd)}>{settingLabel(format, image)}</span>
          </div>
        </div>
      </div>

      <footer {...stylex.props(styles.foot)}>
        <div
          ref={strip}
          {...stylex.props(styles.strip)}
          aria-label={t`Fichiers`}
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            event.stopPropagation();
            step(event.key === "ArrowLeft" ? -1 : 1);
          }}
        >
          {images.map((item) => (
            <Thumb
              key={item.path}
              info={item}
              current={item.path === path}
              onClick={() => onSelect(item.path)}
            />
          ))}
        </div>
      </footer>
    </section>
  );
}

function Thumb({
  info,
  current,
  onClick,
}: {
  info: ImageInfo;
  current: boolean;
  onClick: () => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let disposed = false;
    thumbOf(info.path).then((value) => !disposed && setSrc(value));
    return () => {
      disposed = true;
    };
  }, [info.path]);
  return (
    <button
      type="button"
      aria-label={fileName(info.path)}
      aria-current={current || undefined}
      title={fileName(info.path)}
      onClick={onClick}
      {...stylex.props(styles.thumb, current && styles.thumbCurrent)}
    >
      {src ? <img src={src} alt="" {...stylex.props(styles.thumbImage)} /> : null}
    </button>
  );
}

const styles = stylex.create({
  root: {
    flexGrow: 1,
    minWidth: 0,
    minHeight: 0,
    display: "grid",
    // Without a column template the implicit column grows to the whole thumbnail strip.
    gridTemplateColumns: "minmax(0, 1fr)",
    gridTemplateRows: "auto minmax(0, 1fr) auto",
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
  title: {
    flexGrow: 1,
    minWidth: 0,
    display: "flex",
    alignItems: "baseline",
    gap: 8,
  },
  titleName: {
    overflow: "hidden",
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
    fontWeight: 500,
  },
  stage: {
    position: "relative",
    minHeight: 0,
    padding: 24,
    overflow: "hidden",
  },
  frame: {
    width: "100%",
    height: "100%",
    display: "grid",
    placeItems: "center",
    containerType: "size",
  },
  compare: {
    position: "relative",
    containerType: "inline-size",
    width: "min(100cqw, calc(100cqh * var(--ratio)))",
    aspectRatio: "var(--ratio)",
    overflow: "hidden",
    borderRadius: radius.md,
    backgroundColor: color.canvas,
    backgroundImage: color.canvasPattern,
    backgroundSize: "16px 16px",
    boxShadow: shadow.frame,
    cursor: "ew-resize",
    touchAction: "none",
    userSelect: "none",
    transformOrigin: "30% 30%",
    outline: { default: "none", ":focus-visible": `2px solid ${color.focus}` },
    outlineOffset: 2,
  },
  pane: {
    position: "absolute",
    top: 0,
    bottom: 0,
    overflow: "hidden",
    pointerEvents: "none",
  },
  before: { left: 0, width: "var(--split)" },
  after: { left: "var(--split)", right: 0 },
  layer: {
    position: "absolute",
    top: 0,
    width: "100cqw",
    height: "100%",
    display: "block",
    objectFit: "contain",
  },
  beforeImage: { left: 0 },
  afterImage: { right: 0 },
  handle: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: "var(--split)",
    width: 2,
    marginLeft: -1,
    backgroundColor: "#fff",
    boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.18)",
    pointerEvents: "none",
  },
  knob: {
    position: "absolute",
    top: "50%",
    left: "50%",
    width: 26,
    height: 26,
    transform: "translate(-50%, -50%)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.full,
    backgroundColor: "#fff",
    boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.18), 0 2px 6px rgba(0, 0, 0, 0.2)",
    color: "#171717",
  },
  tag: {
    position: "absolute",
    top: 10,
    paddingBlock: 3,
    paddingInline: 9,
    borderRadius: radius.full,
    backgroundColor: "rgba(23, 23, 23, 0.75)",
    color: "#fff",
    fontFamily: font.mono,
    fontSize: 11.5,
    fontWeight: 500,
    pointerEvents: "none",
  },
  tagStart: { left: 10 },
  tagEnd: { right: 10 },
  message: {
    margin: 0,
    maxWidth: 360,
    textAlign: "center",
    fontSize: 13,
    color: color.dangerText,
  },
  /** Over the after side only, while it encodes. */
  /** While the next file encodes over the last one: out of the way, bottom right. */
  pendingCorner: {
    position: "absolute",
    right: 12,
    bottom: 12,
    display: "grid",
    placeItems: "center",
    width: 28,
    height: 28,
    borderRadius: radius.full,
    backgroundColor: color.bg,
    boxShadow: shadow.ring,
    color: color.textSecondary,
    pointerEvents: "none",
  },
  pending: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: "var(--split)",
    display: "grid",
    placeItems: "center",
    color: color.textMuted,
    pointerEvents: "none",
  },
  foot: {
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    gap: 8,
    paddingBlock: 10,
    paddingInline: 16,
    backgroundColor: color.bg,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: color.border,
  },
  strip: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    display: "flex",
    justifyContent: "safe center",
    gap: 8,
    paddingBlock: 4,
    paddingInline: STRIP_INSET,
    overflowX: "auto",
    overscrollBehaviorX: "contain",
    scrollbarWidth: "none",
  },
  thumb: {
    position: "relative",
    flexShrink: 0,
    width: 40,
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
  thumbImage: {
    width: "100%",
    height: "100%",
    display: "block",
    objectFit: "cover",
    borderRadius: radius.md,
  },
  numbers: {
    flexShrink: 0,
    maxWidth: "45%",
    lineHeight: 1.35,
    textAlign: "right",
    fontFamily: font.mono,
    fontSize: 12,
    color: color.textSecondary,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  numbersStrong: { fontWeight: 500, color: color.text },
  numbersDelta: { fontStyle: "normal", color: color.success },
  numbersWorse: { color: color.warning },
  numbersDims: {
    display: "block",
    minHeight: "1.35em",
    overflow: "hidden",
    textOverflow: "ellipsis",
    fontSize: 11.5,
    color: color.textMuted,
  },
});
