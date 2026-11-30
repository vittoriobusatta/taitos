import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { cx } from "./cx";
import { color, motion, radius, shadow } from "./tokens.stylex";

const styles = stylex.create({
  track: {
    display: "flex",
    gap: 2,
    padding: 2,
    borderRadius: radius.lg,
    backgroundColor: color.bgTrack,
  },
  item: {
    flexGrow: 1,
    flexBasis: 0,
    height: 28,
    paddingInline: 8,
    margin: 0,
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: "transparent",
    color: { default: color.textSecondary, ":hover": color.text },
    fontSize: 12,
    fontWeight: 500,
    whiteSpace: "nowrap",
    cursor: "pointer",
    transitionProperty: "background-color, color, box-shadow",
    transitionDuration: motion.fast,
  },
  pressed: {
    backgroundColor: color.bg,
    boxShadow: shadow.raised,
    color: color.text,
  },
  disabled: { opacity: 0.45, cursor: "default" },
});

export interface SegmentOption<V extends string> {
  value: V;
  label: ReactNode;
  disabled?: boolean;
}

export interface SegmentedControlProps<V extends string> {
  value: V;
  onValueChange: (value: V) => void;
  options: SegmentOption<V>[];
  "aria-label"?: string;
  "aria-labelledby"?: string;
  disabled?: boolean;
}

/** One value out of a few, always one selected (clicking the active item does nothing). */
export function SegmentedControl<V extends string>({
  value,
  onValueChange,
  options,
  disabled,
  ...aria
}: SegmentedControlProps<V>) {
  return (
    <ToggleGroup
      {...aria}
      value={[value]}
      disabled={disabled}
      onValueChange={(next) => {
        const picked = next[0] as V | undefined;
        if (picked !== undefined && picked !== value) onValueChange(picked);
      }}
      className={cx(styles.track)}
    >
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          className={(state) => cx(styles.item, state.pressed && styles.pressed, state.disabled && styles.disabled)}
        >
          {option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
