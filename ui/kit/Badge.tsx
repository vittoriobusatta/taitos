import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import type { FileKind } from "./file-kinds";
import { color, fileColor, font, radius } from "./tokens.stylex";

const styles = stylex.create({
  base: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    height: 18,
    paddingInline: 7,
    borderRadius: radius.sm,
    fontSize: 11,
    fontWeight: 500,
    lineHeight: 1,
    whiteSpace: "nowrap",
  },
  mono: { fontFamily: font.mono, fontWeight: 400 },
  neutral: { backgroundColor: color.bgTrack, color: color.textSecondary },
  success: { backgroundColor: color.successBg, color: color.success },
  warning: { backgroundColor: color.warningBg, color: color.warning },
  danger: { backgroundColor: color.dangerBg, color: color.dangerText },
  heic: { backgroundColor: fileColor.heicBg, color: fileColor.heicFg },
  png: { backgroundColor: fileColor.pngBg, color: fileColor.pngFg },
  jpg: { backgroundColor: fileColor.jpgBg, color: fileColor.jpgFg },
  webp: { backgroundColor: fileColor.webpBg, color: fileColor.webpFg },
  pdf: { backgroundColor: fileColor.pdfBg, color: fileColor.pdfFg },
  folder: { backgroundColor: fileColor.folderBg, color: fileColor.folderFg },
  file: { backgroundColor: fileColor.fileBg, color: fileColor.fileFg },
  mp4: { backgroundColor: fileColor.mp4Bg, color: fileColor.mp4Fg },
  mov: { backgroundColor: fileColor.movBg, color: fileColor.movFg },
  webm: { backgroundColor: fileColor.webmBg, color: fileColor.webmFg },
  video: { backgroundColor: fileColor.mediaBg, color: fileColor.mediaFg },
  gif: { backgroundColor: fileColor.gifBg, color: fileColor.gifFg },
  audio: { backgroundColor: fileColor.mediaBg, color: fileColor.mediaFg },
});

export type BadgeTone = "neutral" | "success" | "warning" | "danger" | FileKind;

export interface BadgeProps {
  tone?: BadgeTone;
  mono?: boolean;
  children: ReactNode;
}

export function Badge({ tone = "neutral", mono = false, children }: BadgeProps) {
  return <span {...stylex.props(styles.base, styles[tone], mono && styles.mono)}>{children}</span>;
}
