import { t } from "@lingui/core/macro";
import type { IconName } from "./Icon";

export type FileKind =
  | "heic"
  | "png"
  | "jpg"
  | "webp"
  | "pdf"
  | "folder"
  | "file"
  | "mp4"
  | "mov"
  | "webm"
  /** Any other video container (MKV, AVI). */
  | "video"
  | "gif"
  | "audio";

export interface FileKindInfo {
  label: string;
  icon: IconName;
  fg: string;
  bg: string;
  /** Solid tile background, with a white icon on top. */
  solid: string;
}

export const FILE_KINDS: Record<FileKind, FileKindInfo> = {
  heic: { label: "HEIC", icon: "heic", fg: "#5a2fc2", bg: "#efe9ff", solid: "#7c4dff" },
  png: { label: "PNG", icon: "png", fg: "#1f5fbf", bg: "#e3efff", solid: "#2f7cf6" },
  jpg: { label: "JPEG", icon: "jpg", fg: "#a3195f", bg: "#ffe6f2", solid: "#e2459a" },
  webp: { label: "WebP", icon: "webp", fg: "#1e7a37", bg: "#e2f6e6", solid: "#1fa64e" },
  pdf: { label: "PDF", icon: "pdf", fg: "#c0262c", bg: "#ffe5e3", solid: "#e5383b" },
  folder: {
    get label() {
      return t({ message: "Dossier", comment: "A folder" });
    },
    icon: "folder",
    fg: "#a15c00",
    bg: "#fff4e0",
    solid: "#e8a317",
  },
  file: {
    get label() {
      return t({ message: "Fichier", comment: "A file of another kind" });
    },
    icon: "file",
    fg: "#666666",
    bg: "#f0f0f0",
    solid: "#8f8f8f",
  },
  mp4: { label: "MP4", icon: "play", fg: "#a84d00", bg: "#fff0e2", solid: "#f2780c" },
  mov: { label: "MOV", icon: "film", fg: "#3b33b8", bg: "#ecebff", solid: "#4f46e5" },
  webm: { label: "WebM", icon: "play", fg: "#0b6b62", bg: "#ddf5f2", solid: "#0d9488" },
  video: {
    get label() {
      return t({ message: "Vidéo", comment: "A video in another format (MKV, AVI)" });
    },
    icon: "film",
    fg: "#475569",
    bg: "#eef1f5",
    solid: "#64748b",
  },
  gif: { label: "GIF", icon: "loop", fg: "#a21caf", bg: "#fbe8fe", solid: "#d946ef" },
  audio: {
    get label() {
      return t({ message: "Son", context: "file kind", comment: "A sound file" });
    },
    icon: "wave",
    fg: "#475569",
    bg: "#eef1f5",
    solid: "#64748b",
  },
};

const VIDEO_KINDS: FileKind[] = ["mp4", "mov", "webm", "video", "gif"];
export const isVideoKind = (kind: FileKind) => VIDEO_KINDS.includes(kind);

export function fileKindOf(path: string, directory = false): FileKind {
  if (directory) return "folder";
  const extension = path.split(".").pop()?.toLowerCase();
  switch (extension) {
    case "heic":
    case "heif":
      return "heic";
    case "png":
      return "png";
    case "jpg":
    case "jpeg":
      return "jpg";
    case "webp":
      return "webp";
    case "pdf":
      return "pdf";
    case "mp4":
    case "m4v":
      return "mp4";
    case "mov":
      return "mov";
    case "webm":
      return "webm";
    case "mkv":
    case "avi":
      return "video";
    case "gif":
      return "gif";
    default:
      return "file";
  }
}
