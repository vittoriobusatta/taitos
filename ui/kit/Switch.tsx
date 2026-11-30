import { Switch as BaseSwitch } from "@base-ui/react/switch";
import * as stylex from "@stylexjs/stylex";
import { useId, type ReactNode } from "react";
import { Card } from "./Card";
import { cx } from "./cx";
import { color, motion, radius, shadow } from "./tokens.stylex";

const styles = stylex.create({
  root: {
    position: "relative",
    display: "inline-flex",
    flexShrink: 0,
    width: 32,
    height: 18,
    padding: 2,
    margin: 0,
    borderWidth: 0,
    borderRadius: radius.full,
    backgroundColor: color.borderDashed,
    cursor: "pointer",
    transitionProperty: "background-color",
    transitionDuration: motion.base,
    transitionTimingFunction: motion.ease,
  },
  on: { backgroundColor: color.inverse },
  disabled: { opacity: 0.45, cursor: "default" },
  thumb: {
    display: "block",
    width: 14,
    height: 14,
    borderRadius: radius.full,
    backgroundColor: "#ffffff",
    boxShadow: shadow.knob,
    transform: "translateX(0)",
    transitionProperty: "transform",
    transitionDuration: motion.base,
    transitionTimingFunction: motion.ease,
  },
  thumbOn: { transform: "translateX(14px)", backgroundColor: color.onInverse },
  row: { display: "flex", alignItems: "center", gap: 12 },
  text: { display: "flex", flexDirection: "column", gap: 2, flexGrow: 1, minWidth: 0 },
  label: { fontWeight: 500, color: color.text, cursor: "pointer" },
  description: { fontSize: 12, color: color.textSecondary },
});

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
}

export function Switch({ checked, onCheckedChange, disabled, ...rest }: SwitchProps) {
  return (
    <BaseSwitch.Root
      {...rest}
      checked={checked}
      disabled={disabled}
      onCheckedChange={(next) => onCheckedChange(next)}
      className={(state) => cx(styles.root, state.checked && styles.on, state.disabled && styles.disabled)}
    >
      <BaseSwitch.Thumb className={(state) => cx(styles.thumb, state.checked && styles.thumbOn)} />
    </BaseSwitch.Root>
  );
}

export interface SwitchCardProps extends Omit<SwitchProps, "aria-label" | "aria-labelledby" | "aria-describedby"> {
  label: ReactNode;
  description?: ReactNode;
}

/** A switch with its label and explanation, on a flat card. */
export function SwitchCard({ label, description, ...switchProps }: SwitchCardProps) {
  const id = useId();
  return (
    <Card tone="flat" padded>
      <div {...stylex.props(styles.row)}>
        <div {...stylex.props(styles.text)}>
          <label htmlFor={id} id={`${id}-label`} {...stylex.props(styles.label)}>
            {label}
          </label>
          {description ? (
            <span id={`${id}-desc`} {...stylex.props(styles.description)}>
              {description}
            </span>
          ) : null}
        </div>
        <Switch
          {...switchProps}
          id={id}
          aria-labelledby={`${id}-label`}
          aria-describedby={description ? `${id}-desc` : undefined}
        />
      </div>
    </Card>
  );
}
