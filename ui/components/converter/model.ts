/**
 * What the converter can do with a given selection, kept apart from the UI.
 *
 * The user never picks a "mode": the files they drop decide which results make
 * sense (the scenario), they pick one, and everything else — format, quality,
 * destination, the request sent to Rust — is derived from that choice.
 */

import { bytesFactor, estimateInput, exportRequest, isImageFormat, type ExportContext } from "./export";
import { VIDEO_EXTENSIONS, isVideoPath } from "./video";

export type Input = { path: string; directory: boolean; size: number; items: number };

export type Report = {
  output: string;
  converted: number;
  failures: [string, string][];
  size: { before: number; after: number; targetReached: boolean | null } | null;
};

export type Scenario = "empty" | "images" | "pdfs" | "single-pdf";
export type Format = "webp" | "jpg" | "png" | "pdf";
export type Choice = Format | "compress" | "organize";
export type Preset = "light" | "balanced" | "max";
export type Level = "light" | "balanced" | "strong";
export type PageAction = "keep" | "remove" | "split";
export type Rotation = "0" | "90" | "180" | "270";

export const EXTENSIONS = ["png", "jpg", "jpeg", "webp", "heic", "heif", "pdf", ...VIDEO_EXTENSIONS];

export const FORMAT_LABEL: Record<Format, string> = { webp: "WebP", jpg: "JPEG", png: "PNG", pdf: "PDF" };

export const PRESETS: Record<Preset, { label: string; quality: number; factor: number; hint: string }> = {
  light: {
    label: "Légère",
    quality: 55,
    factor: 0.6,
    hint: "Pour envoyer par message. De petits défauts se voient en zoomant.",
  },
  balanced: {
    label: "Équilibrée",
    quality: 75,
    factor: 1,
    hint: "Aucune différence visible à l’écran. Le bon choix la plupart du temps.",
  },
  max: { label: "Maximale", quality: 90, factor: 1.8, hint: "Pour imprimer ou retoucher ensuite." },
};

export const LEVELS: Record<Level, { label: string; factor: number }> = {
  light: { label: "Légère", factor: 0.7 },
  balanced: { label: "Équilibrée", factor: 0.45 },
  strong: { label: "Forte", factor: 0.3 },
};

// ---------------------------------------------------------------- paths

// Paths come from the system as is: `/` on macOS and Linux, `\` on Windows.

/** The separator a path already uses, so that derived paths keep its style. */
const separatorOf = (path: string) => (path.includes("\\") && !path.includes("/") ? "\\" : "/");
const trimEnd = (path: string) => path.replace(/[\\/]+$/, "");

export const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
export const stem = (path: string) => fileName(path).replace(/\.[^.]+$/, "");
export function dirOf(path: string) {
  const trimmed = trimEnd(path);
  const cut = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (cut < 0) return trimmed;
  const parent = trimmed.slice(0, cut);
  // Keep the root itself: `/`, or `C:\` on Windows.
  if (parent === "" || /^[A-Za-z]:$/.test(parent)) return parent + separatorOf(path);
  return parent;
}
export const joinPath = (dir: string, name: string) => `${trimEnd(dir)}${separatorOf(dir)}${name}`;
export const isInside = (path: string, folder: string) =>
  path.startsWith(`${trimEnd(folder)}${separatorOf(folder)}`);
export const extensionOf = (path: string) => (/\.([^./\\]+)$/.exec(path)?.[1] ?? "").toLowerCase();
export const isPdf = (input: Input) => !input.directory && extensionOf(input.path) === "pdf";
/** Videos have their own choices and settings: see `video.ts`. */
export const isVideo = (input: Input) => !input.directory && isVideoPath(input.path);

const SAME_EXTENSION: Record<Format, string[]> = {
  webp: ["webp"],
  jpg: ["jpg", "jpeg"],
  png: ["png"],
  pdf: ["pdf"],
};

// ---------------------------------------------------------------- numbers

const oneDecimal = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function sizeLabel(bytes: number) {
  if (bytes < 100_000) return `${Math.round(bytes / 1000)} Ko`;
  return `${oneDecimal.format(bytes / 1_000_000)} Mo`;
}

/** `−78 %` with a real minus sign and a narrow no-break space, as in the mockup. */
export function deltaLabel(before: number, after: number) {
  if (before <= 0) return "";
  const value = Math.round((after / before - 1) * 100);
  if (value === 0) return "=";
  return `${value > 0 ? "+" : "−"}${Math.abs(value)} %`;
}

export const plural = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`;

/** Accepts "2,5" as well as "2.5". Returns NaN for anything else. */
export const parseMegabytes = (text: string) => (text.trim() ? Number(text.trim().replace(",", ".")) : NaN);

// ---------------------------------------------------------------- scenario

export function scenarioOf(inputs: Input[]): Scenario {
  if (inputs.length === 0) return "empty";
  const pdfs = inputs.filter(isPdf).length;
  if (pdfs === 0) return "images";
  if (pdfs === 1 && inputs.length === 1) return "single-pdf";
  return "pdfs";
}

export const CHOICES: Record<Scenario, Choice[]> = {
  empty: [],
  images: ["webp", "jpg", "png", "pdf"],
  pdfs: ["pdf"],
  "single-pdf": ["compress", "organize", "webp", "jpg", "png"],
};

const DEFAULT_CHOICE: Record<Scenario, Choice> = {
  empty: "webp",
  images: "webp",
  pdfs: "pdf",
  "single-pdf": "compress",
};

/** A PDF can only be built from files picked one by one, not from a folder. */
export const isChoiceDisabled = (choice: Choice, inputs: Input[]) =>
  choice === "pdf" && inputs.some((input) => input.directory);

export function resolveChoice(wanted: Choice | null, inputs: Input[]): Choice {
  const scenario = scenarioOf(inputs);
  if (wanted && CHOICES[scenario].includes(wanted) && !isChoiceDisabled(wanted, inputs)) return wanted;
  return DEFAULT_CHOICE[scenario];
}

// ---------------------------------------------------------------- plan

export interface Settings {
  choice: Choice;
  preset: Preset;
  lighten: boolean;
  level: Level;
  /** Target size typed by the user, in Mo; empty for none. */
  target: string;
  pageAction: PageAction;
  selection: string;
  rotation: Rotation;
  rotationPages: string;
  pageCount: number | null;
  /** Export settings of image output (quality, size, names); absent keeps the presets. */
  exportCtx?: ExportContext;
}

export type Kind = "batch" | "single" | "merge" | "compress" | "organize" | "export";

export interface Plan {
  kind: Kind;
  format: Format;
  /** The result is a folder (batch, page export, split). */
  folderOutput: boolean;
  /** Where the result lands if the user does not pick a destination; null lets Rust decide. */
  defaultOutput: string | null;
  /** What is shown as the destination when `defaultOutput` is null. */
  displayOutput: string;
  /** Estimated size of the result for one input, or null when we cannot guess. */
  estimateFor: (input: Input) => number | null;
  estimate: number | null;
  problem: string;
  cta: string;
  /** Files read, folders opened. */
  fileCount: number;
  request: (output: string | null) => Record<string, unknown>;
}

function imageFactor(format: Format, settings: Settings, fromPdf: boolean) {
  const preset = PRESETS[settings.preset].factor;
  if (fromPdf) {
    if (format === "webp") return 0.36 * preset;
    if (format === "jpg") return 0.5 * preset;
    return 2.1;
  }
  if (format === "webp") return 0.22 * preset;
  if (format === "jpg") return 0.3 * preset;
  if (format === "png") return 1.35;
  return settings.lighten ? 0.35 : 1.05;
}

export function planOf(inputs: Input[], settings: Settings): Plan {
  const { choice } = settings;
  const first = inputs[0];
  const dir = first ? dirOf(first.path) : "";
  const name = first ? stem(first.path) : "";
  const hasFolder = inputs.some((input) => input.directory);
  const scenario = scenarioOf(inputs);
  const format: Format = choice === "compress" || choice === "organize" ? "pdf" : choice;
  let quality = format === "webp" || format === "jpg" ? PRESETS[settings.preset].quality : null;

  let kind: Kind;
  if (choice === "compress") kind = "compress";
  else if (choice === "organize") kind = "organize";
  else if (scenario === "single-pdf") kind = "export";
  else if (format === "pdf") kind = "merge";
  else if (inputs.length > 1 || hasFolder) kind = "batch";
  else kind = "single";

  // Batch and single image output follow the export settings instead of the presets.
  const exportCtx = (kind === "batch" || kind === "single") && isImageFormat(format) ? settings.exportCtx : undefined;
  if (exportCtx && quality !== null) quality = exportCtx.image.quality;

  const split = kind === "organize" && settings.pageAction === "split";
  const folderOutput = kind === "batch" || kind === "export" || split;

  let defaultOutput: string | null = null;
  // Nothing dropped yet: there is no file to name the result after.
  if (first) switch (kind) {
    case "batch":
      defaultOutput = null;
      break;
    case "single": {
      const same = SAME_EXTENSION[format].includes(extensionOf(first.path));
      defaultOutput = joinPath(dir, `${name}${same ? "-converted" : ""}.${format}`);
      break;
    }
    case "merge":
      defaultOutput = inputs.length === 1 ? joinPath(dir, `${name}.pdf`) : joinPath(dir, `${name}-merged.pdf`);
      break;
    case "compress":
      defaultOutput = joinPath(dir, `${name}-compressed.pdf`);
      break;
    case "organize":
      defaultOutput = split ? joinPath(dir, `${name}-split`) : joinPath(dir, `${name}-organized.pdf`);
      break;
    case "export":
      defaultOutput = joinPath(dir, `${name}-pages`);
      break;
  }
  const batchFolder = first ? joinPath(first.directory ? first.path : dir, "converted") : "";
  const displayOutput = defaultOutput ?? batchFolder;

  const targetMb = parseMegabytes(settings.target);
  const targetBytes = Number.isFinite(targetMb) ? Math.round(targetMb * 1_000_000) : null;

  const estimateFor = (input: Input): number | null => {
    if (exportCtx && isImageFormat(format)) {
      return estimateInput(format, exportCtx, input) ?? input.size * bytesFactor(format, exportCtx.image);
    }
    switch (kind) {
      case "organize":
        return null;
      case "compress": {
        const guess = input.size * LEVELS[settings.level].factor;
        return targetBytes && targetBytes > 0 ? Math.min(guess, targetBytes) : guess;
      }
      case "merge":
        return isPdf(input) ? input.size * (settings.lighten ? 0.6 : 1) : input.size * imageFactor("pdf", settings, false);
      default:
        return input.size * imageFactor(format, settings, kind === "export");
    }
  };
  const estimates = inputs.map(estimateFor);
  const estimate = estimates.some((value) => value === null)
    ? null
    : estimates.reduce<number>((sum, value) => sum + (value ?? 0), 0);

  let problem = "";
  if (inputs.length === 0) problem = "Choisis une image, un PDF ou un dossier.";
  else if (kind === "merge" && hasFolder) problem = "Sélectionne les fichiers un par un pour créer un PDF.";
  else if (kind === "organize" && settings.pageAction === "remove" && !settings.selection.trim()) {
    problem = "Indique les pages à retirer.";
  } else if (kind === "compress" && settings.target.trim() && !(targetMb >= 0.001)) {
    problem = "Saisis une taille cible d’au moins 0,001 Mo.";
  }

  const pages = settings.pageCount;
  const fileCount = inputs.reduce((sum, input) => sum + (input.directory ? input.items : 1), 0);
  const label = FORMAT_LABEL[format];
  const cta = {
    batch: `Convertir ${plural(fileCount, "fichier", "fichiers")} en ${label}`,
    single: `Convertir en ${label}`,
    merge: "Créer le PDF",
    compress: "Alléger le PDF",
    organize: split ? "Séparer les pages" : "Enregistrer le PDF",
    export: pages ? `Exporter ${plural(pages, "page", "pages")} en ${label}` : `Exporter les pages en ${label}`,
  }[kind];

  const request = (output: string | null) => ({
    inputs: inputs.map((input) => input.path),
    format,
    quality,
    output,
    compress: kind === "merge" && settings.lighten,
    pdf_compression: kind === "compress" ? { level: settings.level, target: targetBytes } : null,
    pages:
      kind === "organize"
        ? {
            action: settings.pageAction,
            selection: settings.selection,
            rotation: Number(settings.rotation),
            rotation_pages: settings.rotationPages,
          }
        : null,
    ...(exportCtx ? exportRequest(exportCtx) : {}),
  });

  return { kind, format, folderOutput, defaultOutput, displayOutput, estimateFor, estimate, problem, cta, fileCount, request };
}

/** Which input a failure belongs to: the file itself, or the folder it was found in. */
export function inputForFailure(inputs: Input[], failedPath: string) {
  return (
    inputs.find((input) => input.path === failedPath) ??
    inputs.find((input) => input.directory && isInside(failedPath, input.path))
  );
}

export function doneTitle(plan: Plan, report: Report, inputs: Input[], settings: Settings) {
  const label = FORMAT_LABEL[plan.format];
  switch (plan.kind) {
    case "batch":
    case "single":
      return `${plural(report.converted, "fichier converti", "fichiers convertis")} en ${label}`;
    case "merge":
      return inputs.some(isPdf)
        ? `${inputs.length} fichiers fusionnés en un PDF`
        : `PDF de ${plural(inputs.length, "page", "pages")} créé`;
    case "compress":
      return "PDF allégé";
    case "organize":
      return settings.pageAction === "split"
        ? `${plural(report.converted, "PDF créé", "PDF créés")}, un par page`
        : `PDF de ${plural(report.converted, "page", "pages")} enregistré`;
    case "export":
      return settings.pageCount
        ? `${plural(settings.pageCount, "page exportée", "pages exportées")} en ${label}`
        : `Pages exportées en ${label}`;
  }
}
