import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { color, font, radius } from "./tokens.stylex";

/** A small keycap: tinted face, hairline ring and a thicker bottom edge. */
const styles = stylex.create({
  base: {
    display: "inline-flex",
    alignItems: "center",
    paddingTop: 2,
    paddingBottom: 3,
    paddingLeft: 5,
    paddingRight: 5,
    borderRadius: radius.xs,
    fontFamily: font.mono,
    fontSize: 11,
    fontWeight: 500,
    lineHeight: 1,
    letterSpacing: "0.02em",
    color: color.textSecondary,
    backgroundColor: color.bgHover,
    boxShadow: `inset 0 0 0 1px ${color.lineStrong}, inset 0 -1.5px 0 ${color.lineHover}`,
  },
  inverse: {
    color: color.onPrimary,
    backgroundColor: color.kbdOnPrimary,
    boxShadow: `inset 0 -1.5px 0 ${color.kbdOnPrimaryEdge}`,
  },
});

export interface KbdProps {
  children: ReactNode;
  /** Use on dark surfaces such as a primary button. */
  inverse?: boolean;
}

export function Kbd({ children, inverse = false }: KbdProps) {
  return <kbd {...stylex.props(styles.base, inverse && styles.inverse)}>{children}</kbd>;
}
