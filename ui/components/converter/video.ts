/**
 * What the converter can do with videos, kept apart from the UI: the choices,
 * their settings, the estimates and the request sent to Rust.
 *
 * Kept free of value imports from `model.ts`, which imports this file.
 */

import { renderName, todayIso, type Collision } from "./export";

/** `webp` is an animated WebP: a GIF, ten to thirty times lighter. */
export type VideoChoice = "mp4" | "lighter" | "webm" | "gif" | "webp" | "audio";
export type AudioTrack = "keep" | "light" | "remove";

/** One video of the selection, as `video_info` describes it. */
export type VideoInfo = {
  path: string;
  size: number;
  /** In seconds. */
  duration: number;
  /** As displayed: a phone video filmed upright is taller than wide. */
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  /** Of the video track, in kb/s; 0 when unknown. */
  bitrate: number;
  /** Of the sound track, in kb/s; 0 when unknown or silent. */
  audioBitrate: number;
  codec: string;
  /** Empty when the video is silent. */
  audioCodec: string;
};

export interface VideoSettings {
  choice: VideoChoice;
  /** 1–100. */
  quality: number;
  /** Shortest side in pixels ("1080" for 1080p); 0 keeps the original. */
  maxHeight: number;
  /** Frames per second; 0 keeps the original. */
  fps: number;
  audio: AudioTrack;
  normalize: boolean;
  keepDate: boolean;
  namePattern: string;
  collision: Collision;
}

export const DEFAULT_VIDEO: VideoSettings = {
  choice: "mp4",
  quality: 70,
  maxHeight: 0,
  fps: 0,
  audio: "keep",
  normalize: false,
  keepDate: true,
  namePattern: "{nom}",
  collision: "rename",
};

/** A GIF is read like a video: it moves, and FFmpeg decodes it. */
export const VIDEO_EXTENSIONS = ["mp4", "mov", "m4v", "webm", "mkv", "avi", "gif"];

export const isVideoPath = (path: string) =>
  VIDEO_EXTENSIONS.includes((/\.([^./\\]+)$/.exec(path)?.[1] ?? "").toLowerCase());

export const VIDEO_CHOICES: VideoChoice[] = ["mp4", "lighter", "webm", "gif", "webp", "audio"];

/** A looping picture without sound: the GIF and the animated WebP share their settings. */
export const isAnimated = (choice: VideoChoice) => choice === "gif" || choice === "webp";

export const VIDEO_LABEL: Record<VideoChoice, string> = {
  mp4: "MP4",
  lighter: "Vidéo allégée",
  webm: "WebM",
  gif: "GIF animé",
  webp: "WebP animé",
  audio: "Son seul",
};

export const VIDEO_HINT: Record<VideoChoice, string> = {
  mp4: "Se lit partout, téléphone comme ordinateur",
  lighter: "Même format, bien plus léger",
  webm: "Le plus léger pour un site web, plus lent à créer",
  gif: "Sans son, lourd au-delà de 10 secondes",
  webp: "Comme un GIF, bien plus léger",
  audio: "Garde la piste son en M4A",
};

export const VIDEO_QUALITY_CHIPS = [
  { label: "Légère", quality: 45 },
  { label: "Équilibrée", quality: 70 },
  { label: "Maximale", quality: 90 },
] as const;

export const DEFINITION_CHIPS = [
  { label: "Originale", height: 0 },
  { label: "1080p", height: 1080 },
  { label: "720p", height: 720 },
  { label: "480p", height: 480 },
] as const;

export const FPS_OPTIONS = [
  { value: "0", label: "Comme l’original" },
  { value: "30", label: "30" },
  { value: "24", label: "24" },
] as const;

/** A GIF is small by nature: 0 keeps its usual size and rhythm, 480p at 12 images/s. */
export const GIF_DEFINITION_CHIPS = [
  { label: "480p", height: 0 },
  { label: "360p", height: 360 },
  { label: "240p", height: 240 },
] as const;

export const GIF_FPS_OPTIONS = [
  { value: "0", label: "12" },
  { value: "15", label: "15" },
  { value: "10", label: "10" },
] as const;

export const AUDIO_OPTIONS: { value: AudioTrack; label: string }[] = [
  { value: "keep", label: "Garder" },
  { value: "light", label: "Plus léger" },
  { value: "remove", label: "Retirer" },
];

/** Which controls a choice offers. */
export function videoFeatures(choice: VideoChoice) {
  // A GIF has no sound, and no quality: only its size and its rhythm.
  const video = choice !== "audio" && !isAnimated(choice);
  const moving = choice !== "audio";
  return { quality: video, definition: moving, fps: moving, audio: video, normalize: !isAnimated(choice) };
}

// ---------------------------------------------------------------- labels

/** `1:24`, or `1:02:03` past the hour. */
export function clockLabel(seconds: number) {
  const total = Math.max(0, Math.round(seconds));
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
}

/** How long a job takes, in words: `40 s`, `5 min`, `1 h 20`. */
export function durationLabel(seconds: number) {
  if (seconds < 55) return `${Math.max(5, Math.round(seconds / 5) * 5)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}

const shortSide = (info: VideoInfo) => Math.min(info.width, info.height);

/** `4K`, `1080p`… from the shortest side, as people name video sizes. */
export function definitionLabel(info: VideoInfo) {
  const side = shortSide(info);
  if (side >= 2000) return "4K";
  return `${side}p`;
}

// ---------------------------------------------------------------- trims

/** The part of a video kept, in seconds from its start. */
export type Trim = { start: number; end: number };

/** A trim that keeps the whole video is no trim. Mirrors Rust's `Trim::within`. */
export function trimWithin(trim: Trim | undefined, duration: number): Trim | null {
  if (!trim) return null;
  const start = Math.max(0, trim.start);
  const end = duration > 0 ? Math.min(duration, trim.end) : trim.end;
  if (!(end - start > 0.05) || (start < 0.05 && duration > 0 && end > duration - 0.05)) return null;
  return { start, end };
}

/** The video as its kept part: shorter, and lighter in the same share. */
export function trimmedInfo(info: VideoInfo, trim: Trim | undefined): VideoInfo {
  const kept = trimWithin(trim, info.duration);
  if (!kept || info.duration <= 0) return info;
  const share = (kept.end - kept.start) / info.duration;
  return { ...info, duration: kept.end - kept.start, size: Math.round(info.size * share) };
}

/** `0:23 → 0:46 · sur 1:32` */
export function trimLabel(trim: Trim, duration: number) {
  return `${clockLabel(trim.start)} → ${clockLabel(trim.end)} · sur ${clockLabel(duration)}`;
}

// ---------------------------------------------------------------- estimates

const GIF_HEIGHT = 480;
const GIF_FPS = 12;
/**
 * A GIF only takes its own sizes and rhythms: what a video group had set
 * (1080p, 30 images/s) would make it far too heavy.
 */
export const gifHeight = (settings: VideoSettings) =>
  GIF_DEFINITION_CHIPS.some((chip) => chip.height === settings.maxHeight && chip.height) ? settings.maxHeight : GIF_HEIGHT;
export const gifFps = (settings: VideoSettings) => chosenGifFps(settings) || GIF_FPS;
/** The rhythm picked for a GIF; 0 when none was: a video slows to 12, a GIF keeps its own. */
const chosenGifFps = (settings: VideoSettings) =>
  GIF_FPS_OPTIONS.some((option) => option.value === String(settings.fps) && settings.fps) ? settings.fps : 0;

/** The size of the output; never larger than the source. Same rule as Rust's `output_size`. */
export function videoOutputSize(choice: VideoChoice, settings: VideoSettings, info: VideoInfo) {
  const limit = isAnimated(choice) ? gifHeight(settings) : settings.maxHeight;
  const side = shortSide(info);
  if (!limit || side <= limit || !side) return { width: info.width, height: info.height };
  const scale = limit / side;
  const even = (value: number) => Math.max(2, Math.round((value * scale) / 2) * 2);
  return { width: even(info.width), height: even(info.height) };
}

/** Frames per second of the output: the setting never adds frames. */
function outputFps(choice: VideoChoice, settings: VideoSettings, info: VideoInfo) {
  const source = info.fps > 0 ? info.fps : 30;
  const wanted = !isAnimated(choice)
    ? settings.fps
    : info.codec === "gif"
      ? chosenGifFps(settings)
      : gifFps(settings);
  return wanted && source > wanted + 0.5 ? wanted : source;
}

/** WebM output: the WebM choice, or a WebM made lighter. Mirrors Rust's `Target`. */
const isWebmOut = (choice: VideoChoice, info: VideoInfo) =>
  choice === "webm" || (choice === "lighter" && /\.webm$/i.test(info.path));

/** The sound written, in kb/s: never more than the source has. Same rule as Rust's `audio_rate`. */
function audioKbps(choice: VideoChoice, settings: VideoSettings, info: VideoInfo) {
  if (!info.hasAudio || settings.audio === "remove") return 0;
  const light = settings.audio === "light";
  const webm = isWebmOut(choice, info);
  const target = webm ? (light ? 64 : 128) : light ? 96 : 160;
  // AAC already, not too heavy: copied as it is.
  if (!webm && info.audioCodec === "aac" && !settings.normalize && !light && info.audioBitrate > 0 && info.audioBitrate <= target) {
    return info.audioBitrate;
  }
  return info.audioBitrate > 0 ? Math.min(target, Math.max(48, info.audioBitrate)) : target;
}

/** Video kb/s past which a re-encode is heavier than the source. Same rule as Rust's `source_budget`. */
function sourceBudget(info: VideoInfo, width: number, height: number, fps: number) {
  if (!info.bitrate || !info.width || !info.height) return 0;
  const area = Math.min(1, (width * height) / (info.width * info.height));
  const rate = info.fps > 0 && fps > 0 ? Math.min(1, fps / info.fps) : 1;
  return info.bitrate * Math.pow(area, 0.75) * Math.sqrt(rate);
}

/** Google's highest recommended VP9 bitrate for this size. Same rule as Rust's `webm_ceiling`. */
function webmCeiling(width: number, height: number, fps: number, quality: number) {
  const pixels = Math.max(0.05, (width * height) / (1920 * 1080));
  return 2610 * Math.pow(pixels, 0.75) * (fps > 35 ? 1.67 : 1) * Math.pow(2, (quality - 70) / 23);
}

/** Whether the source can be copied as it is into the output. Same rule as Rust's `copy_args`. */
function canCopy(choice: VideoChoice, settings: VideoSettings, info: VideoInfo) {
  if (isAnimated(choice) || choice === "audio") return false;
  const webm = isWebmOut(choice, info);
  const video = webm ? ["vp9", "vp8", "av1"].includes(info.codec) : info.codec === "h264";
  const audio = webm ? ["opus", "vorbis", ""].includes(info.audioCodec) : ["aac", ""].includes(info.audioCodec);
  const size = videoOutputSize(choice, settings, info);
  const picture =
    size.width === info.width &&
    size.height === info.height &&
    (!settings.fps || info.fps <= 0 || info.fps <= settings.fps + 0.5);
  const sound = settings.audio === "remove" || !info.hasAudio || (settings.audio === "keep" && audio);
  return video && picture && sound && !settings.normalize;
}

/** What converting one video should give: its size, and whether the original is kept instead. */
export type VideoOutcome = { bytes: number; kept: boolean };

/**
 * The size of one video once converted. Encoders aim for a quality, not a size,
 * so this is an order of magnitude, measured on ordinary footage: a calm video
 * ends up lighter. Like Rust, it never lets a video come out heavier than it was.
 */
export function videoOutcome(choice: VideoChoice, settings: VideoSettings, info: VideoInfo): VideoOutcome {
  if (choice === "audio") return { bytes: info.hasAudio ? info.duration * 16_000 : 0, kept: false };
  const size = videoOutputSize(choice, settings, info);
  const fps = outputFps(choice, settings, info);
  // A GIF weighs about 0.28 byte per pixel and per image, measured on ordinary footage
  // (0.18 for a calm shot, 0.36 for a busy one): often heavier than the video it comes from.
  if (choice === "gif") return { bytes: info.duration * fps * size.width * size.height * 0.28, kept: false };
  // An animated WebP: about 0.025 byte per pixel and per image (0.01 to 0.07), measured the same way.
  if (choice === "webp") return { bytes: info.duration * fps * size.width * size.height * 0.025, kept: false };

  const webm = isWebmOut(choice, info);
  const lighter = choice === "lighter";
  const pixels = Math.pow(Math.min(size.width, size.height) / 1080, 1.5);
  const motion = Math.sqrt(fps / 30);
  const budget = sourceBudget(info, size.width, size.height, fps) * (lighter ? 0.7 : 1);
  // kb/s of the video track. Measured on 720p footage at quality 70: about 1,400 kb/s in
  // WebM, 1,650 with the system's H.264 encoder (0.62× that for a lighter video).
  let video: number;
  if (webm) {
    video = 2800 * Math.pow(2, (settings.quality - 70) / 23) * (lighter ? 0.75 : 1) * pixels * motion;
    const ceiling = webmCeiling(size.width, size.height, fps, settings.quality);
    video = Math.min(video, budget > 0 ? Math.min(budget, ceiling) : ceiling);
  } else {
    video = 3600 * Math.pow(2, (settings.quality - 70) / 30) * (lighter ? 0.62 : 1) * pixels * motion;
  }
  const audio = audioKbps(choice, settings, info);
  const bytesAt = (kbps: number) => (info.duration * (kbps + audio) * 1000) / 8;
  let bytes = bytesAt(video);

  // Heavier than the source (a lighter video: not clearly lighter): Rust copies the original,
  // or encodes again under the source's bitrate.
  const limit = lighter ? info.size * 0.9 : info.size;
  if (info.size > 0 && bytes > limit && !webm) {
    if (canCopy(choice, settings, info)) {
      const sound = settings.audio === "remove" ? (info.duration * info.audioBitrate * 1000) / 8 : 0;
      return { bytes: Math.max(0, info.size - sound), kept: true };
    }
    if (budget > 0) bytes = bytesAt(budget * (lighter ? 0.6 / 0.7 : 0.8));
  }
  if (info.size > 0 && bytes > limit && webm && canCopy(choice, settings, info)) {
    return { bytes: info.size, kept: true };
  }
  // Otherwise Rust encodes again, lower, until it is under the limit.
  return { bytes: info.size > 0 ? Math.min(bytes, limit) : bytes, kept: false };
}

export const estimateVideo = (choice: VideoChoice, settings: VideoSettings, info: VideoInfo) =>
  videoOutcome(choice, settings, info).bytes;

/** Cores of this computer: the times below were measured on 12. */
const CORES = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 8;
const MACHINE = Math.min(2.5, Math.max(0.8, Math.sqrt(12 / CORES)));
/** Apple computers encode H.264 with their own chip. */
const APPLE = typeof navigator !== "undefined" && /Mac/.test(navigator.userAgent);

/**
 * Roughly how long one video takes, in seconds. Measured on a recent 12-core
 * computer: 20 s of 720p take 4 s in WebM and 1 s in MP4.
 */
export function encodeSeconds(choice: VideoChoice, settings: VideoSettings, info: VideoInfo, eco: boolean) {
  if (choice === "audio") return 1 + info.duration * 0.01;
  const size = videoOutputSize(choice, settings, info);
  // Millions of pixels per second, read and written.
  const read = ((info.width * info.height) / 1e6) * (info.fps > 0 ? info.fps : 30);
  const written = ((size.width * size.height) / 1e6) * outputFps(choice, settings, info);
  let perSecond: number;
  let calm: number;
  if (choice === "gif") {
    perSecond = 0.004 * read;
    calm = 1.5;
  } else if (choice === "webp") {
    perSecond = 0.06 * written + 0.002 * read;
    calm = 1.5;
  } else if (isWebmOut(choice, info)) {
    perSecond = 0.009 * written + 0.001 * read;
    calm = 1.7;
  } else {
    // The system encoder works on its own chip: reading the source is most of the work.
    perSecond = (APPLE ? 0.0026 : 0.005) * read;
    calm = 1.1;
  }
  return 0.5 + info.duration * perSecond * MACHINE * (eco ? calm : 1);
}

// ---------------------------------------------------------------- plan

type VideoInput = { path: string; size: number };

export interface VideoPlan {
  count: number;
  /** Estimated output of one video; null until Rust has described it. */
  estimateFor: (input: VideoInput) => number | null;
  estimate: number | null;
  /** Whether the original would be kept as it is: converting it gains nothing. */
  keptFor: (input: VideoInput) => boolean;
  /** Estimated time for the whole group, in seconds. */
  seconds: number | null;
  problem: string;
  cta: string;
  /** One line under the choice when its group is folded: `1080p · qualité 70`. */
  summary: string;
  /** Extension of the files written; a lighter video keeps its own. */
  extensionFor: (path: string) => string;
  request: (output: string | null) => Record<string, unknown>;
  doneTitle: (converted: number) => string;
}

const plural = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`;

function extensionFor(choice: VideoChoice, path: string) {
  switch (choice) {
    case "mp4":
      return "mp4";
    case "webm":
      return "webm";
    case "gif":
      return "gif";
    case "webp":
      return "webp";
    case "audio":
      return "m4a";
    case "lighter": {
      const extension = (/\.([^./\\]+)$/.exec(path)?.[1] ?? "").toLowerCase();
      return ["webm", "mov", "mkv"].includes(extension) ? extension : "mp4";
    }
  }
}

export function videoPlanOf(
  inputs: VideoInput[],
  settings: VideoSettings,
  infos: VideoInfo[],
  eco: boolean,
  /** False when FFmpeg is missing on this computer. */
  supported: boolean,
): VideoPlan {
  const { choice } = settings;
  const features = videoFeatures(choice);
  const byPath = new Map(infos.map((info) => [info.path, info]));
  const count = inputs.length;

  const outcomeFor = (input: VideoInput) => {
    const info = byPath.get(input.path);
    return info ? videoOutcome(choice, settings, info) : null;
  };
  const estimateFor = (input: VideoInput) => outcomeFor(input)?.bytes ?? null;
  const keptFor = (input: VideoInput) => outcomeFor(input)?.kept ?? false;
  const estimates = inputs.map(estimateFor);
  const known = estimates.every((value) => value !== null);
  const estimate = known && count > 0 ? estimates.reduce<number>((sum, value) => sum + (value ?? 0), 0) : null;
  const seconds =
    known && count > 0
      ? inputs.reduce((sum, input) => sum + encodeSeconds(choice, settings, byPath.get(input.path)!, eco), 0) /
        // Two videos are encoded at once, each slower for it: the encoder already
        // uses most cores, so it gains little, and nothing on a small computer.
        (eco || count < 2 || CORES < 8 ? 1 : isWebmOut(choice, byPath.get(inputs[0].path)!) ? 1.3 : 1.15)
      : null;

  let problem = "";
  if (count === 0) problem = "Choisis une vidéo.";
  else if (!supported) problem = "FFmpeg est introuvable : les vidéos en ont besoin.";
  else if (choice === "audio" && known && inputs.every((input) => !byPath.get(input.path)!.hasAudio)) {
    problem = count > 1 ? "Ces vidéos n’ont pas de son." : "Cette vidéo n’a pas de son.";
  }

  const many = count > 1;
  const cta = {
    mp4: many ? `Convertir ${count} vidéos en MP4` : "Convertir en MP4",
    lighter: many ? `Alléger ${count} vidéos` : "Alléger la vidéo",
    webm: many ? `Convertir ${count} vidéos en WebM` : "Convertir en WebM",
    gif: many ? `Convertir ${count} vidéos en GIF` : "Convertir en GIF",
    webp: many ? `Convertir ${count} vidéos en WebP animé` : "Convertir en WebP animé",
    audio: many ? `Extraire le son de ${count} vidéos` : "Extraire le son",
  }[choice];

  const definition = settings.maxHeight ? `${settings.maxHeight}p max` : "définition d’origine";
  const summary =
    choice === "audio"
      ? "M4A · 128 kb/s"
      : isAnimated(choice)
        ? `${gifHeight(settings)}p max · ${gifFps(settings)} images/s`
        : `${definition} · qualité ${settings.quality}`;

  const request = (output: string | null) => ({
    inputs: inputs.map((input) => input.path),
    output,
    kind: choice,
    quality: Math.round(Math.min(100, Math.max(1, settings.quality))),
    max_height:
      isAnimated(choice) ? gifHeight(settings) : features.definition ? Math.max(0, Math.round(settings.maxHeight)) : 0,
    // 0 lets Rust slow a video to 12 images/s, and keep a GIF's own rhythm.
    fps: isAnimated(choice) ? chosenGifFps(settings) : features.fps ? settings.fps : 0,
    audio: features.audio ? settings.audio : "keep",
    normalize: features.normalize && settings.normalize,
    keep_date: settings.keepDate,
    eco,
    name_pattern: settings.namePattern.trim() || "{nom}",
    collision: settings.collision,
    export_date: todayIso(),
  });

  const doneTitle = (converted: number) =>
    ({
      mp4: `${plural(converted, "vidéo convertie", "vidéos converties")} en MP4`,
      lighter: plural(converted, "vidéo allégée", "vidéos allégées"),
      webm: `${plural(converted, "vidéo convertie", "vidéos converties")} en WebM`,
      gif: plural(converted, "GIF créé", "GIF créés"),
      webp: plural(converted, "WebP animé créé", "WebP animés créés"),
      audio: plural(converted, "piste son extraite", "pistes son extraites"),
    })[choice];

  return {
    count,
    estimateFor,
    estimate,
    keptFor,
    seconds,
    problem,
    cta,
    summary,
    extensionFor: (path) => extensionFor(choice, path),
    request,
    doneTitle,
  };
}

const stemOf = (path: string) => (path.split(/[\\/]/).filter(Boolean).at(-1) ?? path).replace(/\.[^.]+$/, "");

/** The first output names of the group, for the File tab. */
export function previewVideoNames(inputs: VideoInput[], settings: VideoSettings, infos: VideoInfo[], count = 3) {
  const byPath = new Map(infos.map((info) => [info.path, info]));
  const date = todayIso();
  return inputs.slice(0, count).map((input, index) => {
    const info = byPath.get(input.path);
    const name = renderName(settings.namePattern || "{nom}", {
      stem: stemOf(input.path),
      index: index + 1,
      total: inputs.length,
      date,
      width: info ? videoOutputSize(settings.choice, settings, info).width : 0,
      quality: String(settings.quality),
    });
    return `${name}.${extensionFor(settings.choice, input.path)}`;
  });
}
