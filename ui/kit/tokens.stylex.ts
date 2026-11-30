import * as stylex from "@stylexjs/stylex";

/**
 * Neutrals follow one 12-step grey scale (Radix-style), each step with one job:
 * 2 #f9f9f9 soft surface · 3 #f0f0f0 hover · 4 #e8e8e8 pressed, selected, separators ·
 * 5 #e0e0e0 border · 7 #cecece strong border · 8 #bbbbbb hovered border ·
 * 10 #767676 muted text · 11 #646464 secondary text · 12 #171717 text.
 * A hovered element sits one step above its surface: white -> bgHover, bgSubtle -> bgActive.
 */
export const color = stylex.defineVars({
  text: "#171717",
  textSecondary: "#646464",
  textMuted: "#767676",
  textDisabled: "#a8a8a8",

  bg: "#ffffff",
  bgSubtle: "#f9f9f9",
  bgHover: "#f0f0f0",
  bgActive: "#e8e8e8",
  bgSelected: "#e8e8e8",
  bgTrack: "#e8e8e8",

  border: "#e0e0e0",
  borderSubtle: "#e8e8e8",
  borderStrong: "#cecece",
  borderDashed: "#bbbbbb",

  inverse: "#171717",
  inverseHover: "#383838",
  onInverse: "#ffffff",
  onInverseMuted: "rgba(255, 255, 255, 0.65)",

  focus: "#0a72ef",
  success: "#1a7f37",
  successBg: "#e9f7ec",
  warning: "#a15c00",
  warningBg: "#fff4e0",
  danger: "#d93036",
  dangerText: "#c0262c",
  dangerBg: "#ffeceb",
});

export const radius = stylex.defineVars({
  xs: "4px",
  sm: "5px",
  md: "6px",
  lg: "8px",
  xl: "10px",
  xxl: "12px",
  full: "999px",
});

export const font = stylex.defineVars({
  sans: '"Geist Variable", -apple-system, BlinkMacSystemFont, sans-serif',
  mono: '"Geist Mono Variable", ui-monospace, "SF Mono", monospace',
});

export const shadow = stylex.defineVars({
  /** Hairline ring used by cards on a grey surface. */
  card: "0 0 0 1px rgba(0, 0, 0, 0.08), 0 1px 2px rgba(0, 0, 0, 0.04)",
  ring: "0 0 0 1px rgba(0, 0, 0, 0.08)",
  tile: "0 0 0 1px rgba(0, 0, 0, 0.04)",
  raised: "0 1px 2px rgba(0, 0, 0, 0.12), 0 0 0 1px rgba(0, 0, 0, 0.04)",
  knob: "0 1px 2px rgba(0, 0, 0, 0.2)",
  popover: "0 4px 12px rgba(0, 0, 0, 0.12), 0 0 0 1px rgba(0, 0, 0, 0.06)",
  dangerRing: "0 0 0 1px rgba(217, 48, 54, 0.25)",
});

export const motion = stylex.defineVars({
  fast: "120ms",
  base: "200ms",
  ease: "cubic-bezier(0.2, 0, 0, 1)",
});

/** File-type colours. Keep in sync with FILE_KINDS in file-kinds.ts, which carries them for runtime use. */
export const fileColor = stylex.defineVars({
  heicFg: "#5a2fc2",
  heicSolid: "#7c4dff",
  heicBg: "#efe9ff",
  pngFg: "#1f5fbf",
  pngSolid: "#2f7cf6",
  pngBg: "#e3efff",
  jpgFg: "#a3195f",
  jpgSolid: "#e2459a",
  jpgBg: "#ffe6f2",
  webpFg: "#1e7a37",
  webpSolid: "#1fa64e",
  webpBg: "#e2f6e6",
  pdfFg: "#c0262c",
  pdfSolid: "#e5383b",
  pdfBg: "#ffe5e3",
  folderFg: "#a15c00",
  folderSolid: "#e8a317",
  folderBg: "#fff4e0",
  fileFg: "#666666",
  fileSolid: "#8f8f8f",
  fileBg: "#f0f0f0",
  mp4Fg: "#a84d00",
  mp4Solid: "#f2780c",
  mp4Bg: "#fff0e2",
  movFg: "#3b33b8",
  movSolid: "#4f46e5",
  movBg: "#ecebff",
  webmFg: "#0b6b62",
  webmSolid: "#0d9488",
  webmBg: "#ddf5f2",
  gifFg: "#a21caf",
  gifSolid: "#d946ef",
  gifBg: "#fbe8fe",
  /** Other videos (MKV, AVI) and sound files. */
  mediaFg: "#475569",
  mediaSolid: "#64748b",
  mediaBg: "#eef1f5",
});
