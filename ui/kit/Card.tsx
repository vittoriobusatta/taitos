import * as stylex from "@stylexjs/stylex";
import type { ComponentProps, ReactNode } from "react";
import { color, radius, shadow } from "./tokens.stylex";

const styles = stylex.create({
  base: {
    backgroundColor: color.bg,
    borderRadius: radius.lg,
    overflow: "hidden",
  },
  raised: { boxShadow: shadow.card },
  flat: { boxShadow: shadow.ring },
  danger: { boxShadow: shadow.dangerRing },
  padded: { padding: 12 },
});

export interface CardProps extends Omit<ComponentProps<"div">, "className" | "style"> {
  /** raised: option lists. flat: single settings (switch, destination). danger: errors. */
  tone?: "raised" | "flat" | "danger";
  padded?: boolean;
  xstyle?: stylex.StyleXStyles;
  children: ReactNode;
}

export function Card({ tone = "raised", padded = false, xstyle, children, ...rest }: CardProps) {
  return (
    <div {...rest} {...stylex.props(styles.base, styles[tone], padded && styles.padded, xstyle)}>
      {children}
    </div>
  );
}
