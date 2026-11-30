import * as stylex from "@stylexjs/stylex";
import { useId, type ReactNode } from "react";
import { color } from "./tokens.stylex";

const styles = stylex.create({
  section: { display: "flex", flexDirection: "column", gap: 8, minWidth: 0 },
  header: { display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 },
  label: { fontSize: 12, fontWeight: 500, color: color.textSecondary, lineHeight: 1.3 },
  aside: { fontSize: 12, color: color.textMuted },
});

export function SectionLabel({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <h2 id={id} {...stylex.props(styles.label)}>
      {children}
    </h2>
  );
}

export interface SectionProps {
  label: ReactNode;
  /** Something small on the right of the label, e.g. a reset link. */
  aside?: ReactNode;
  children: ReactNode;
}

export function Section({ label, aside, children }: SectionProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} {...stylex.props(styles.section)}>
      <div {...stylex.props(styles.header)}>
        <SectionLabel id={id}>{label}</SectionLabel>
        {aside ? <span {...stylex.props(styles.aside)}>{aside}</span> : null}
      </div>
      {children}
    </section>
  );
}
