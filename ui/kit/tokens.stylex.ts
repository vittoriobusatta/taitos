import * as stylex from "@stylexjs/stylex";

/** Dark values apply when the system, or the Appearance menu, asks for a dark window. */
const DARK = "@media (prefers-color-scheme: dark)";

/**
 * Neutrals follow one 12-step grey scale (Radix-style), each step with one job:
 * 2 #f9f9f9 soft surface · 3 #f0f0f0 hover · 4 #e8e8e8 pressed, selected, separators ·
 * 5 #e0e0e0 border · 7 #cecece strong border · 8 #bbbbbb hovered border ·
 * 10 #767676 muted text · 11 #646464 secondary text · 12 #171717 text.
 * A hovered element sits one step above its surface: white -> bgHover, bgSubtle -> bgActive.
 * The dark scale keeps each step's job, lighter as it goes up instead of darker:
 * #111111 surface · #181818 soft · #202020 hover · #282828 pressed · #2c2c2c border ·
 * #3a3a3a strong border · #505050 hovered border · #808080 muted · #a3a3a3 secondary · #eeeeee text.
 */
export const color = stylex.defineVars({
  text: { default: "#171717", [DARK]: "#eeeeee" },
  textSecondary: { default: "#646464", [DARK]: "#a3a3a3" },
  textMuted: { default: "#767676", [DARK]: "#808080" },
  textDisabled: { default: "#a8a8a8", [DARK]: "#525252" },

  bg: { default: "#ffffff", [DARK]: "#111111" },
  bgSubtle: { default: "#f9f9f9", [DARK]: "#181818" },
  bgHover: { default: "#f0f0f0", [DARK]: "#202020" },
  bgActive: { default: "#e8e8e8", [DARK]: "#282828" },
  bgSelected: { default: "#e8e8e8", [DARK]: "#282828" },
  bgTrack: { default: "#e8e8e8", [DARK]: "#2c2c2c" },

  border: { default: "#e0e0e0", [DARK]: "#2c2c2c" },
  borderSubtle: { default: "#e8e8e8", [DARK]: "#232323" },
  borderStrong: { default: "#cecece", [DARK]: "#3a3a3a" },
  borderDashed: { default: "#bbbbbb", [DARK]: "#505050" },

  inverse: { default: "#171717", [DARK]: "#ececec" },
  inverseHover: { default: "#383838", [DARK]: "#d4d4d4" },
  onInverse: { default: "#ffffff", [DARK]: "#171717" },
  onInverseMuted: { default: "rgba(255, 255, 255, 0.65)", [DARK]: "rgba(23, 23, 23, 0.6)" },

  /** The main button: near-black in light, near-white in dark. */
  primary: { default: "#262626", [DARK]: "#ececec" },
  primaryHover: { default: "#333333", [DARK]: "#ffffff" },
  primaryActive: { default: "#1c1c1c", [DARK]: "#d9d9d9" },
  primaryRing: { default: "#0f0f0f", [DARK]: "#ffffff" },
  primaryEdge: { default: "#000000", [DARK]: "#b5b5b5" },
  primaryGloss: { default: "rgba(255, 255, 255, 0.1)", [DARK]: "rgba(255, 255, 255, 0.6)" },
  onPrimary: { default: "#ffffff", [DARK]: "#171717" },
  /** A keycap shown on the main button. */
  kbdOnPrimary: { default: "rgba(255, 255, 255, 0.14)", [DARK]: "rgba(0, 0, 0, 0.08)" },
  kbdOnPrimaryEdge: { default: "rgba(255, 255, 255, 0.22)", [DARK]: "rgba(0, 0, 0, 0.14)" },

  /** Edges of raised controls (buttons, keycaps): a ring, and a darker bottom edge. Black on light, white on dark. */
  edge: { default: "rgba(0, 0, 0, 0.1)", [DARK]: "rgba(255, 255, 255, 0.11)" },
  edgeStrong: { default: "rgba(0, 0, 0, 0.11)", [DARK]: "rgba(255, 255, 255, 0.12)" },
  edgePressed: { default: "rgba(0, 0, 0, 0.13)", [DARK]: "rgba(255, 255, 255, 0.14)" },
  edgeHover: { default: "rgba(0, 0, 0, 0.14)", [DARK]: "rgba(255, 255, 255, 0.16)" },
  /** The bottom edge under a control; stays a shadow in dark. */
  edgeBottom: { default: "rgba(0, 0, 0, 0.07)", [DARK]: "rgba(0, 0, 0, 0.35)" },
  edgeBottomHover: { default: "rgba(0, 0, 0, 0.09)", [DARK]: "rgba(0, 0, 0, 0.4)" },
  edgeBottomSoft: { default: "rgba(0, 0, 0, 0.06)", [DARK]: "rgba(0, 0, 0, 0.35)" },
  edgeKey: { default: "rgba(0, 0, 0, 0.12)", [DARK]: "rgba(0, 0, 0, 0.4)" },
  /** A transparent wash over the surface, for ghost and icon buttons. */
  wash: { default: "rgba(0, 0, 0, 0.045)", [DARK]: "rgba(255, 255, 255, 0.06)" },
  washIcon: { default: "rgba(0, 0, 0, 0.05)", [DARK]: "rgba(255, 255, 255, 0.07)" },
  washStrong: { default: "rgba(0, 0, 0, 0.07)", [DARK]: "rgba(255, 255, 255, 0.09)" },
  /** Covers the window while files are dragged over it. */
  scrim: { default: "rgba(255, 255, 255, 0.82)", [DARK]: "rgba(17, 17, 17, 0.82)" },
  /** Floating dark bar (undo after "Clear all"): stays dark, lifted off a dark window. */
  toast: { default: "#262626", [DARK]: "#333333" },
  toastRing: { default: "#0f0f0f", [DARK]: "rgba(255, 255, 255, 0.1)" },
  /** Behind a transparent image in the preview. */
  canvas: { default: "#ffffff", [DARK]: "#1a1a1a" },
  canvasPattern: {
    default: "none",
    [DARK]: "repeating-conic-gradient(#222222 0% 25%, #1a1a1a 0% 50%)",
  },

  /** The part of a video kept by a trim. */
  trim: "#f2b705",
  trimBg: { default: "#fdf3cf", [DARK]: "rgba(242, 183, 5, 0.18)" },
  trimText: { default: "#6b5200", [DARK]: "#f5d264" },
  /** Over the frames of a video outside the trim. */
  trimShade: { default: "rgba(250, 250, 250, 0.8)", [DARK]: "rgba(20, 20, 20, 0.78)" },

  focus: { default: "#0a72ef", [DARK]: "#3b8ef5" },
  success: { default: "#1a7f37", [DARK]: "#4cc26b" },
  successBg: { default: "#e9f7ec", [DARK]: "rgba(76, 194, 107, 0.14)" },
  warning: { default: "#a15c00", [DARK]: "#f0a43a" },
  warningBg: { default: "#fff4e0", [DARK]: "rgba(240, 164, 58, 0.15)" },
  /** Text on warningBg, darker than the warning colour. */
  warningText: { default: "#6b3d00", [DARK]: "#f5c27a" },
  /** A warning shown inside an inverse bubble. */
  warningOnInverse: { default: "#ffc46b", [DARK]: "#a15c00" },
  danger: "#d93036",
  dangerHover: "#e23c42",
  dangerActive: "#c4282e",
  dangerText: { default: "#c0262c", [DARK]: "#ff7b7f" },
  dangerBg: { default: "#ffeceb", [DARK]: "rgba(229, 56, 59, 0.16)" },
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
  card: {
    default: "0 0 0 1px rgba(0, 0, 0, 0.08), 0 1px 2px rgba(0, 0, 0, 0.04)",
    [DARK]: "0 0 0 1px rgba(255, 255, 255, 0.09), 0 1px 2px rgba(0, 0, 0, 0.3)",
  },
  ring: { default: "0 0 0 1px rgba(0, 0, 0, 0.08)", [DARK]: "0 0 0 1px rgba(255, 255, 255, 0.09)" },
  tile: { default: "0 0 0 1px rgba(0, 0, 0, 0.04)", [DARK]: "0 0 0 1px rgba(255, 255, 255, 0.06)" },
  raised: {
    default: "0 1px 2px rgba(0, 0, 0, 0.12), 0 0 0 1px rgba(0, 0, 0, 0.04)",
    [DARK]: "0 1px 2px rgba(0, 0, 0, 0.4), 0 0 0 1px rgba(255, 255, 255, 0.08)",
  },
  knob: "0 1px 2px rgba(0, 0, 0, 0.2)",
  popover: {
    default: "0 4px 12px rgba(0, 0, 0, 0.12), 0 0 0 1px rgba(0, 0, 0, 0.06)",
    [DARK]: "0 8px 24px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.1)",
  },
  /** The preview's image, lifted off the stage. */
  frame: {
    default: "0 0 0 1px rgba(0, 0, 0, 0.08), 0 8px 24px -8px rgba(0, 0, 0, 0.2)",
    [DARK]: "0 0 0 1px rgba(255, 255, 255, 0.08), 0 8px 24px -8px rgba(0, 0, 0, 0.6)",
  },
  /** Ring around a thumbnail in the list. */
  thumb: {
    default: "0 0 0 1px rgba(0, 0, 0, 0.08), 0 1px 2px rgba(0, 0, 0, 0.06)",
    [DARK]: "0 0 0 1px rgba(255, 255, 255, 0.08), 0 1px 2px rgba(0, 0, 0, 0.3)",
  },
  dangerRing: "0 0 0 1px rgba(217, 48, 54, 0.25)",
});

export const motion = stylex.defineVars({
  fast: "120ms",
  base: "200ms",
  ease: "cubic-bezier(0.2, 0, 0, 1)",
});

/** File-type colours (solid ones stay the same in dark; text and tints lighten). Keep in sync with FILE_KINDS in file-kinds.ts, which carries them for runtime use. */
export const fileColor = stylex.defineVars({
  heicFg: { default: "#5a2fc2", [DARK]: "#b79dff" },
  heicSolid: "#7c4dff",
  heicBg: { default: "#efe9ff", [DARK]: "rgba(124, 77, 255, 0.18)" },
  pngFg: { default: "#1f5fbf", [DARK]: "#8db7fa" },
  pngSolid: "#2f7cf6",
  pngBg: { default: "#e3efff", [DARK]: "rgba(47, 124, 246, 0.18)" },
  jpgFg: { default: "#a3195f", [DARK]: "#ef99c7" },
  jpgSolid: "#e2459a",
  jpgBg: { default: "#ffe6f2", [DARK]: "rgba(226, 69, 154, 0.18)" },
  webpFg: { default: "#1e7a37", [DARK]: "#84ce9e" },
  webpSolid: "#1fa64e",
  webpBg: { default: "#e2f6e6", [DARK]: "rgba(31, 166, 78, 0.18)" },
  pdfFg: { default: "#c0262c", [DARK]: "#f19293" },
  pdfSolid: "#e5383b",
  pdfBg: { default: "#ffe5e3", [DARK]: "rgba(229, 56, 59, 0.18)" },
  folderFg: { default: "#a15c00", [DARK]: "#f2cc7f" },
  folderSolid: "#e8a317",
  folderBg: { default: "#fff4e0", [DARK]: "rgba(232, 163, 23, 0.18)" },
  fileFg: { default: "#666666", [DARK]: "#c1c1c1" },
  fileSolid: "#8f8f8f",
  fileBg: { default: "#f0f0f0", [DARK]: "rgba(143, 143, 143, 0.18)" },
  mp4Fg: { default: "#a84d00", [DARK]: "#f8b579" },
  mp4Solid: "#f2780c",
  mp4Bg: { default: "#fff0e2", [DARK]: "rgba(242, 120, 12, 0.18)" },
  movFg: { default: "#3b33b8", [DARK]: "#9e99f1" },
  movSolid: "#4f46e5",
  movBg: { default: "#ecebff", [DARK]: "rgba(79, 70, 229, 0.18)" },
  webmFg: { default: "#0b6b62", [DARK]: "#7ac4be" },
  webmSolid: "#0d9488",
  webmBg: { default: "#ddf5f2", [DARK]: "rgba(13, 148, 136, 0.18)" },
  gifFg: { default: "#a21caf", [DARK]: "#ea99f6" },
  gifSolid: "#d946ef",
  gifBg: { default: "#fbe8fe", [DARK]: "rgba(217, 70, 239, 0.18)" },
  /** Other videos (MKV, AVI) and sound files. */
  mediaFg: { default: "#475569", [DARK]: "#aab3bf" },
  mediaSolid: "#64748b",
  mediaBg: { default: "#eef1f5", [DARK]: "rgba(100, 116, 139, 0.18)" },
});
