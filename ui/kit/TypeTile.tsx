import * as stylex from "@stylexjs/stylex";
import { FILE_KINDS, type FileKind } from "./file-kinds";
import type { IconName } from "./Icon";
import { Icon } from "./Icon";
import { fileColor, shadow } from "./tokens.stylex";

const styles = stylex.create({
  base: {
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    color: "#ffffff",
    boxShadow: shadow.tile,
  },
  xs: { width: 20, height: 20, borderRadius: 5 },
  sm: { width: 28, height: 28, borderRadius: 7 },
  md: { width: 32, height: 32, borderRadius: 8 },
  lg: { width: 44, height: 44, borderRadius: 10 },
  heic: { backgroundColor: fileColor.heicSolid },
  png: { backgroundColor: fileColor.pngSolid },
  jpg: { backgroundColor: fileColor.jpgSolid },
  webp: { backgroundColor: fileColor.webpSolid },
  pdf: { backgroundColor: fileColor.pdfSolid },
  folder: { backgroundColor: fileColor.folderSolid },
  file: { backgroundColor: fileColor.fileSolid },
  mp4: { backgroundColor: fileColor.mp4Solid },
  mov: { backgroundColor: fileColor.movSolid },
  webm: { backgroundColor: fileColor.webmSolid },
  video: { backgroundColor: fileColor.mediaSolid },
  gif: { backgroundColor: fileColor.gifSolid },
  audio: { backgroundColor: fileColor.mediaSolid },
});

const ICON_SIZE = { xs: 12, sm: 15, md: 16, lg: 20 } as const;

export interface TypeTileProps {
  kind: FileKind;
  size?: keyof typeof ICON_SIZE;
  /** Replace the kind's own icon while keeping its colours (e.g. "compress" on a PDF). */
  icon?: IconName;
}

export function TypeTile({ kind, size = "md", icon }: TypeTileProps) {
  return (
    <span aria-hidden="true" {...stylex.props(styles.base, styles[size], styles[kind])}>
      <Icon name={icon ?? FILE_KINDS[kind].icon} size={ICON_SIZE[size]} />
    </span>
  );
}
