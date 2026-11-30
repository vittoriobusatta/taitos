import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import * as stylex from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { cx } from "./cx";
import { color, radius } from "./tokens.stylex";

const styles = stylex.create({
  popup: {
    paddingBlock: 5,
    paddingInline: 8,
    borderRadius: radius.sm,
    backgroundColor: color.inverse,
    color: color.onInverse,
    fontSize: 12,
    lineHeight: 1.3,
    maxWidth: 260,
    transitionProperty: "opacity, transform",
    transitionDuration: "100ms",
  },
  hidden: { opacity: 0, transform: "scale(0.97)" },
});

export const TooltipProvider = BaseTooltip.Provider;

export interface TooltipProps {
  content: ReactNode;
  /** The element that triggers the tooltip; it must accept a ref and props. */
  children: ReactElement;
  side?: "top" | "bottom" | "left" | "right";
}

export function Tooltip({ content, children, side = "top" }: TooltipProps) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} sideOffset={6}>
          <BaseTooltip.Popup
            className={(state) =>
              cx(styles.popup, (state.transitionStatus === "starting" || state.transitionStatus === "ending") && styles.hidden)
            }
          >
            {content}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
