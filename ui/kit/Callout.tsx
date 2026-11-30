import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import { color, radius, shadow } from "./tokens.stylex";

const styles = stylex.create({
  base: {
    display: "flex",
    alignItems: "flex-start",
    gap: 10,
    padding: 12,
    borderRadius: radius.lg,
    backgroundColor: color.bg,
    boxShadow: shadow.ring,
  },
  dangerRing: { boxShadow: shadow.dangerRing },
  mark: {
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    width: 18,
    height: 18,
    marginTop: 1,
    borderRadius: radius.full,
    color: color.onInverse,
    fontSize: 12,
    fontWeight: 600,
    lineHeight: 1,
  },
  info: { backgroundColor: color.textSecondary },
  success: { backgroundColor: color.success },
  warning: { backgroundColor: color.warning },
  danger: { backgroundColor: color.danger },
  body: { display: "flex", flexDirection: "column", gap: 2, minWidth: 0 },
  title: { fontWeight: 500, color: color.text },
  text: { fontSize: 12, color: color.textSecondary },
});

export type CalloutTone = "info" | "success" | "warning" | "danger";

const MARK: Record<CalloutTone, IconName | "!"> = {
  info: "info",
  success: "check",
  warning: "!",
  danger: "!",
};

export interface CalloutProps {
  tone?: CalloutTone;
  title: ReactNode;
  children?: ReactNode;
  role?: "status" | "alert";
}

export function Callout({ tone = "info", title, children, role }: CalloutProps) {
  const mark = MARK[tone];
  return (
    <div role={role ?? (tone === "danger" ? "alert" : "status")} {...stylex.props(styles.base, tone === "danger" && styles.dangerRing)}>
      <span aria-hidden="true" {...stylex.props(styles.mark, styles[tone])}>
        {mark === "!" ? "!" : <Icon name={mark} size={11} strokeWidth={3} />}
      </span>
      <div {...stylex.props(styles.body)}>
        <span {...stylex.props(styles.title)}>{title}</span>
        {children ? <span {...stylex.props(styles.text)}>{children}</span> : null}
      </div>
    </div>
  );
}
