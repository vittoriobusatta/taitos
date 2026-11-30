import { Progress as BaseProgress } from "@base-ui/react/progress";
import * as stylex from "@stylexjs/stylex";
import { cx } from "./cx";
import { color, motion, radius } from "./tokens.stylex";

const slide = stylex.keyframes({
  "0%": { transform: "translateX(-100%)" },
  "100%": { transform: "translateX(250%)" },
});

const styles = stylex.create({
  root: { width: "100%" },
  track: {
    position: "relative",
    height: 4,
    width: "100%",
    overflow: "hidden",
    borderRadius: radius.full,
    backgroundColor: color.bgTrack,
  },
  indicator: {
    height: "100%",
    borderRadius: radius.full,
    backgroundColor: color.inverse,
    transitionProperty: "width",
    transitionDuration: motion.base,
    transitionTimingFunction: motion.ease,
  },
  indeterminate: {
    width: "40%",
    animationName: slide,
    animationDuration: "1.1s",
    animationTimingFunction: "cubic-bezier(0.65, 0, 0.35, 1)",
    animationIterationCount: "infinite",
  },
});

export interface ProgressProps {
  /** 0–100, or null when the length of the job is unknown. */
  value: number | null;
  label?: string;
}

export function Progress({ value, label = "Progression" }: ProgressProps) {
  return (
    <BaseProgress.Root value={value} aria-label={label} className={cx(styles.root)}>
      <BaseProgress.Track className={cx(styles.track)}>
        <BaseProgress.Indicator className={cx(styles.indicator, value === null && styles.indeterminate)} />
      </BaseProgress.Track>
    </BaseProgress.Root>
  );
}
