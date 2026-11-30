import { t } from "@lingui/core/macro";
import * as stylex from "@stylexjs/stylex";
import { Icon } from "./Icon";
import { Spinner } from "./Spinner";
import { color, radius } from "./tokens.stylex";

const styles = stylex.create({
  dot: {
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    width: 18,
    height: 18,
    borderRadius: radius.full,
    color: color.onInverse,
    fontSize: 12,
    fontWeight: 600,
    lineHeight: 1,
  },
  success: { backgroundColor: color.success },
  error: { backgroundColor: color.danger },
  pending: {
    display: "inline-block",
    width: 14,
    height: 14,
    borderRadius: radius.full,
    borderWidth: 1.5,
    borderStyle: "solid",
    borderColor: color.borderDashed,
  },
});

export type Status = "pending" | "running" | "success" | "error";

const LABELS: Record<Status, () => string> = {
  pending: () => t`En attente`,
  running: () => t`En cours`,
  success: () => t`Terminé`,
  error: () => t`Échec`,
};

export function StatusIcon({ status, label = LABELS[status]() }: { status: Status; label?: string }) {
  switch (status) {
    case "pending":
      return <span role="img" aria-label={label} {...stylex.props(styles.pending)} />;
    case "running":
      return <Spinner tone="light" label={label} />;
    case "success":
      return (
        <span role="img" aria-label={label} {...stylex.props(styles.dot, styles.success)}>
          <Icon name="check" size={11} strokeWidth={3} />
        </span>
      );
    case "error":
      return (
        <span role="img" aria-label={label} {...stylex.props(styles.dot, styles.error)}>
          !
        </span>
      );
  }
}
