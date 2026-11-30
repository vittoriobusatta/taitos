/**
 * Export settings of image output (the Image, Dimensions and File tabs), and
 * what they change: estimates, output names, the request sent to Rust.
 *
 * Kept free of value imports from `model.ts`, which imports this file.
 */

import { t } from "@lingui/core/macro";
import { frenchTokens } from "../../i18n";

export type Metadata = "strip" | "date" | "all";
export type Collision = "rename" | "replace" | "skip";
export type ImageFormat = "webp" | "jpg" | "png";

/** Settings that apply to every image of the batch. */
export interface ExportImage {
  quality: number;
  lossless: boolean;
  /** WebP encoder effort, 0 (fast) to 6 (smallest). */
  effort: number;
  /** Longest side in pixels; 0 keeps the original size. */
  maxSide: number;
  metadata: Metadata;
}

/** Settings that apply to the batch as a whole. */
export interface ExportFile {
  namePattern: string;
  collision: Collision;
}

/**
 * The placeholders of a name pattern. Rust reads both spellings: French ones
 * for the French interface, English ones for the others.
 */
const FRENCH_TOKENS = ["{nom}", "{n}", "{date}", "{largeur}", "{qualité}"];
const ENGLISH_TOKENS = ["{name}", "{n}", "{date}", "{width}", "{quality}"];
export const nameTokens = () => (frenchTokens() ? FRENCH_TOKENS : ENGLISH_TOKENS);
/** The pattern that keeps each file's own name. */
export const nameToken = () => nameTokens()[0];

export const DEFAULT_IMAGE: ExportImage = { quality: 75, lossless: false, effort: 4, maxSide: 0, metadata: "strip" };
export const DEFAULT_FILE: ExportFile = {
  // Read when the settings are first made, in the language the interface speaks.
  get namePattern() {
    return nameToken();
  },
  collision: "rename",
};

// Labels are getters: they are read in the language the interface speaks at that moment.
export const QUALITY_CHIPS = [
  {
    get label() {
      return t({ message: "Légère", comment: "Quality preset" });
    },
    quality: 55,
  },
  {
    get label() {
      return t({ message: "Équilibrée", comment: "Quality preset" });
    },
    quality: 75,
  },
  {
    get label() {
      return t({ message: "Maximale", comment: "Quality preset" });
    },
    quality: 90,
  },
] as const;

export const SIZE_CHIPS = [
  {
    get label() {
      return t({ message: "Original", comment: "Image size: the one it already has" });
    },
    side: 0,
  },
  { label: "Full HD", side: 1920 },
  { label: "Web", side: 1280 },
  {
    get label() {
      return t({ message: "Vignette", comment: "Image size: a small thumbnail, 640 px" });
    },
    side: 640,
  },
] as const;

export const METADATA_LABEL: Record<Metadata, string> = {
  get strip() {
    return t({ message: "Tout retirer", comment: "Image metadata" });
  },
  get date() {
    return t({ message: "Garder date et orientation", comment: "Image metadata" });
  },
  get all() {
    return t({ message: "Tout garder", comment: "Image metadata" });
  },
};

export const COLLISION_LABEL: Record<Collision, string> = {
  get rename() {
    return t({ message: "Renommer", comment: "When the output file already exists" });
  },
  get replace() {
    return t({ message: "Remplacer", comment: "When the output file already exists" });
  },
  get skip() {
    return t({ message: "Ignorer", comment: "When the output file already exists" });
  },
};

/** One image of the selection, folders opened, as `image_info` describes it. */
export type ImageInfo = { path: string; size: number; width: number | null; height: number | null };

/** What the plan needs to apply the export settings. */
export interface ExportContext {
  image: ExportImage;
  file: ExportFile;
  /** Every image of the selection; empty until Rust has described them. */
  images: ImageInfo[];
  /** A calm run: a few images at a time instead of one per core. */
  eco: boolean;
}

export const isImageFormat = (format: string): format is ImageFormat =>
  format === "webp" || format === "jpg" || format === "png";

/** Which controls a format offers. */
export function featuresOf(format: ImageFormat) {
  return {
    quality: format !== "png",
    effort: format === "webp",
    lossless: format === "webp",
  };
}

export const isDefaultSize = (image: ExportImage) => image.maxSide === 0;

export const sameImage = (a: ExportImage, b: ExportImage) =>
  a.quality === b.quality &&
  a.lossless === b.lossless &&
  a.effort === b.effort &&
  a.maxSide === b.maxSide &&
  a.metadata === b.metadata;

// ---------------------------------------------------------------- sizes

/** How much smaller the image gets: 1 when it keeps its size. */
export function scaleOf(image: ExportImage, width: number | null, height: number | null) {
  if (!image.maxSide || !width || !height) return 1;
  return Math.min(1, image.maxSide / Math.max(width, height));
}

export function outputSize(image: ExportImage, width: number, height: number) {
  const scale = scaleOf(image, width, height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Relative weight against quality 75, through the presets' factors (55 → 0.6, 90 → 1.8). */
const QUALITY_POINTS: [number, number][] = [
  [1, 0.15],
  [55, 0.6],
  [75, 1],
  [90, 1.8],
  [100, 3.2],
];

function qualityFactor(quality: number) {
  const q = Math.min(100, Math.max(1, quality));
  for (let index = 1; index < QUALITY_POINTS.length; index++) {
    const [q1, f1] = QUALITY_POINTS[index];
    const [q0, f0] = QUALITY_POINTS[index - 1];
    if (q <= q1) return f0 + ((q - q0) / (q1 - q0)) * (f1 - f0);
  }
  return QUALITY_POINTS.at(-1)![1];
}

/** Output bytes per input byte, before any resizing. */
export function bytesFactor(format: ImageFormat, image: ExportImage) {
  if (format === "png") return 1.35;
  if (format === "jpg") return 0.3 * qualityFactor(image.quality);
  // Effort 4 is the reference; 0 is about 12 % heavier, 6 about 8 % lighter.
  const effort = (1.12 - 0.04 * image.effort) / 0.96;
  if (image.lossless) return 0.5 * effort;
  return 0.22 * qualityFactor(image.quality) * effort;
}

export function estimateImage(format: ImageFormat, image: ExportImage, info: ImageInfo) {
  const scale = scaleOf(image, info.width, info.height);
  return info.size * bytesFactor(format, image) * scale * scale;
}

const isUnder = (path: string, folder: string) => {
  const trimmed = folder.replace(/[\\/]+$/, "");
  return path.startsWith(`${trimmed}/`) || path.startsWith(`${trimmed}\\`);
};

/** The images an input stands for: itself, or those found in the folder. */
export const imagesOf = (context: ExportContext, path: string, directory: boolean) =>
  context.images.filter((image) => (directory ? isUnder(image.path, path) : image.path === path));

/**
 * Estimated output of one input (a file, or a folder of images). Null when the
 * images are not described yet; the caller falls back to its own guess.
 */
export function estimateInput(
  format: ImageFormat,
  context: ExportContext,
  input: { path: string; directory: boolean },
): number | null {
  const images = imagesOf(context, input.path, input.directory);
  if (images.length === 0) return null;
  return images.reduce((sum, info) => sum + estimateImage(format, context.image, info), 0);
}

/** How many images the setting makes smaller. */
export function reducedCount(image: ExportImage, images: ImageInfo[]) {
  return images.filter((info) => scaleOf(image, info.width, info.height) < 1).length;
}

// ---------------------------------------------------------------- names

export function qualityLabel(format: ImageFormat, image: ExportImage) {
  if (format === "png" || (format === "webp" && image.lossless)) return "sp";
  return String(image.quality);
}

/** Today in the user's time zone, as `{date}` shows it. */
export function todayIso(now = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export interface NameParts {
  stem: string;
  /** 1-based. */
  index: number;
  total: number;
  date: string;
  width: number;
  quality: string;
}

/** Same rules as `render_name` in Rust, so the preview shows the real names. */
export function renderName(pattern: string, parts: NameParts) {
  const digits = Math.max(2, String(parts.total).length);
  const name = pattern.replace(/\{([^{}]*)\}/g, (token, key: string) => {
    switch (key) {
      case "nom":
      case "name":
        return parts.stem;
      case "n":
        return String(parts.index).padStart(digits, "0");
      case "date":
        return parts.date;
      case "largeur":
      case "width":
        return String(parts.width);
      case "qualité":
      case "qualite":
      case "quality":
        return parts.quality;
      default:
        return token;
    }
  });
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, "-").trim().replace(/^\.+|\.+$/g, "").trim();
  return clean || parts.stem;
}

const stemOf = (path: string) =>
  (path.split(/[\\/]/).filter(Boolean).at(-1) ?? path).replace(/\.[^.]+$/, "");

/** The first output names of a batch, for the File tab. */
export function previewNames(format: ImageFormat, context: ExportContext, count = 3) {
  const date = todayIso();
  const total = context.images.length;
  return context.images.slice(0, count).map((info, index) => {
    const image = context.image;
    const width = info.width && info.height ? outputSize(image, info.width, info.height).width : 0;
    const name = renderName(context.file.namePattern || nameToken(), {
      stem: stemOf(info.path),
      index: index + 1,
      total,
      date,
      width,
      quality: qualityLabel(format, image),
    });
    return `${name}.${format}`;
  });
}

// ---------------------------------------------------------------- request

export const imageRequest = (image: ExportImage) => ({
  quality: Math.round(Math.min(100, Math.max(1, image.quality))),
  lossless: image.lossless,
  effort: Math.round(Math.min(6, Math.max(0, image.effort))),
  max_side: Math.max(0, Math.round(image.maxSide)),
  metadata: image.metadata,
});

/** The fields `run_conversion` reads for image output. */
export function exportRequest(context: ExportContext) {
  return {
    image: imageRequest(context.image),
    name_pattern: context.file.namePattern.trim() || nameToken(),
    collision: context.file.collision,
    export_date: todayIso(),
    eco: context.eco,
  };
}
