import { Field } from "@base-ui/react/field";
import { Input } from "@base-ui/react/input";
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { cx } from "./cx";
import { color, font, motion, radius } from "./tokens.stylex";

const styles = stylex.create({
  field: { display: "flex", flexDirection: "column", gap: 6, minWidth: 0 },
  label: { fontSize: 12, fontWeight: 500, color: color.text },
  control: {
    display: "flex",
    alignItems: "center",
    height: 32,
    backgroundColor: color.bg,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: color.borderStrong, ":hover": color.borderDashed, ":focus-within": color.focus },
    borderRadius: radius.md,
    transitionProperty: "border-color, box-shadow",
    transitionDuration: motion.fast,
    boxShadow: { default: "none", ":focus-within": "0 0 0 3px rgba(10, 114, 239, 0.15)" },
  },
  invalid: {
    borderColor: { default: color.danger, ":hover": color.danger, ":focus-within": color.danger },
    boxShadow: { default: "none", ":focus-within": "0 0 0 3px rgba(217, 48, 54, 0.15)" },
  },
  input: {
    flexGrow: 1,
    minWidth: 0,
    height: "100%",
    paddingInline: 10,
    margin: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    color: color.text,
    fontSize: 13,
    outline: "none",
    "::placeholder": { color: color.textMuted },
  },
  mono: { fontFamily: font.mono, fontSize: 12 },
  suffix: { paddingInlineEnd: 10, color: color.textSecondary, fontSize: 12, whiteSpace: "nowrap" },
  description: { fontSize: 12, color: color.textSecondary },
  error: { fontSize: 12, color: color.dangerText },
});

export interface TextFieldProps {
  label: ReactNode;
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  description?: ReactNode;
  /** Shown under the field and marks it invalid. */
  error?: string | null;
  suffix?: ReactNode;
  mono?: boolean;
  inputMode?: "text" | "numeric" | "decimal";
  disabled?: boolean;
  autoFocus?: boolean;
}

export function TextField({
  label,
  value,
  onValueChange,
  placeholder,
  description,
  error,
  suffix,
  mono = false,
  inputMode,
  disabled,
  autoFocus,
}: TextFieldProps) {
  const invalid = Boolean(error);
  return (
    <Field.Root invalid={invalid} disabled={disabled} className={cx(styles.field)}>
      <Field.Label className={cx(styles.label)}>{label}</Field.Label>
      <div {...stylex.props(styles.control, invalid && styles.invalid)}>
        <Input
          value={value}
          onValueChange={(next) => onValueChange(next)}
          placeholder={placeholder}
          inputMode={inputMode}
          autoFocus={autoFocus}
          spellCheck={false}
          autoComplete="off"
          className={cx(styles.input, mono && styles.mono)}
        />
        {suffix ? <span {...stylex.props(styles.suffix)}>{suffix}</span> : null}
      </div>
      {error ? (
        <Field.Error match className={cx(styles.error)}>
          {error}
        </Field.Error>
      ) : description ? (
        <Field.Description className={cx(styles.description)}>{description}</Field.Description>
      ) : null}
    </Field.Root>
  );
}
