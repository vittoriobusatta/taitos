import { t } from "@lingui/core/macro";
import * as stylex from "@stylexjs/stylex";
import { color, radius } from "./tokens.stylex";

const spin = stylex.keyframes({
  from: { transform: "rotate(0deg)" },
  to: { transform: "rotate(360deg)" },
});

const styles = stylex.create({
  base: {
    display: "inline-block",
    flexShrink: 0,
    width: 14,
    height: 14,
    borderRadius: radius.full,
    borderWidth: 1.5,
    borderStyle: "solid",
    borderColor: "currentColor",
    borderTopColor: "transparent",
    opacity: 0.8,
    animationName: spin,
    animationDuration: "0.8s",
    animationTimingFunction: "linear",
    animationIterationCount: "infinite",
  },
  onLight: {
    borderColor: color.borderStrong,
    borderTopColor: color.text,
    opacity: 1,
  },
});

export interface SpinnerProps {
  /** Grey ring with a dark arc, for light surfaces. Otherwise it follows the text colour. */
  tone?: "current" | "light";
  label?: string;
}

export function Spinner({ tone = "current", label = t`En cours` }: SpinnerProps) {
  return <span role="status" aria-label={label} {...stylex.props(styles.base, tone === "light" && styles.onLight)} />;
}
