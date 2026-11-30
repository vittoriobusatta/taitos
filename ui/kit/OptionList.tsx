import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Tooltip } from "@base-ui/react/tooltip";
import * as stylex from "@stylexjs/stylex";
import { useRef, type ReactNode } from "react";
import { cx } from "./cx";
import { Icon } from "./Icon";
import { color, font, motion, radius, shadow } from "./tokens.stylex";

/**
 * Mutually exclusive choices laid out as a grid of tiles: the main way to pick
 * an output in the inspector. Hints are not printed on each tile: they show in
 * a dark bubble that opens to the left of the panel, over the file list, on
 * hover or focus. Keyboard: arrows move, space selects.
 */

const styles = stylex.create({
  grid: { display: "grid", gap: 6 },
  cols2: { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" },
  cols3: { gridTemplateColumns: "repeat(3, minmax(0, 1fr))" },
  tile: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingTop: 12,
    paddingBottom: 9,
    paddingInline: 4,
    minWidth: 0,
    textAlign: "center",
    cursor: "pointer",
    borderRadius: radius.xl,
    backgroundColor: { default: color.bg, ":hover": color.bgHover },
    boxShadow: shadow.ring,
    transitionProperty: "background-color, box-shadow",
    transitionDuration: motion.fast,
    outlineOffset: 2,
  },
  checked: {
    backgroundColor: { default: color.bg, ":hover": color.bg },
    boxShadow: `0 0 0 1.5px ${color.text}`,
  },
  disabled: { cursor: "default", opacity: 0.45 },
  label: { fontSize: 12.5, fontWeight: 500, lineHeight: 1.15, color: color.text, overflowWrap: "anywhere" },
  meta: {
    fontFamily: font.mono,
    fontSize: 11,
    color: color.textSecondary,
    whiteSpace: "nowrap",
    fontVariantNumeric: "tabular-nums",
  },
  metaWarning: { color: color.warning },
  check: { position: "absolute", top: 6, right: 6, display: "grid", color: color.text },
  positioner: { zIndex: 1000 },
  bubble: {
    width: 236,
    paddingTop: 10,
    paddingInline: 12,
    paddingBottom: 11,
    borderRadius: 9,
    backgroundColor: color.inverse,
    color: color.onInverse,
    boxShadow: "0 10px 30px -8px rgba(0, 0, 0, 0.4)",
    transitionProperty: "opacity, transform",
    transitionDuration: "120ms",
  },
  bubbleHidden: { opacity: 0, transform: "translateX(4px)" },
  bubbleHead: { display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, fontSize: 12.5, fontWeight: 600 },
  bubbleMeta: { fontFamily: font.mono, fontSize: 11.5, fontWeight: 400, opacity: 0.65, whiteSpace: "nowrap" },
  bubbleText: { marginTop: 2, fontSize: 12.5, lineHeight: 1.4, opacity: 0.85 },
  bubbleWarning: { opacity: 1, color: color.warningOnInverse },
  arrow: { width: 10, height: 10, right: -5 },
  arrowShape: {
    display: "block",
    width: 10,
    height: 10,
    borderRadius: 2,
    backgroundColor: color.inverse,
    transform: "rotate(45deg)",
  },
});

export interface OptionItem<V extends string> {
  value: V;
  label: ReactNode;
  /** Shown in a tooltip, never on the tile itself. */
  hint?: ReactNode;
  /** A warning also tints the tile's meta, so it shows without hovering. */
  hintTone?: "default" | "warning";
  /** Usually a TypeTile. */
  leading?: ReactNode;
  /** Under the label, e.g. the estimated size. */
  meta?: ReactNode;
  disabled?: boolean;
}

export interface OptionListProps<V extends string> {
  value: V;
  onValueChange: (value: V) => void;
  options: OptionItem<V>[];
  "aria-label"?: string;
  "aria-labelledby"?: string;
  disabled?: boolean;
}

/** Fill every row: 4 options make two rows of two rather than three and one. */
const columnsFor = (count: number) => (count === 4 || count === 2 ? styles.cols2 : styles.cols3);

export function OptionList<V extends string>({ value, onValueChange, options, disabled, ...aria }: OptionListProps<V>) {
  const tiles = useRef(new Map<V, HTMLElement>());
  // The bubble sits left of the whole panel, level with its tile, so it never covers the other tiles.
  const anchorOf = (key: V) => () => {
    const tile = tiles.current.get(key);
    if (!tile) return null;
    return {
      contextElement: tile,
      getBoundingClientRect: () => {
        const own = tile.getBoundingClientRect();
        const left = (tile.closest("aside") ?? tile).getBoundingClientRect().left;
        return new DOMRect(left, own.top, 0, own.height);
      },
    };
  };
  return (
    <RadioGroup
      {...aria}
      value={value}
      disabled={disabled}
      onValueChange={(next) => onValueChange(next as V)}
      className={cx(styles.grid, columnsFor(options.length))}
    >
      {options.map((option) => {
        const warning = option.hintTone === "warning";
        const tile = (
          <Radio.Root
            value={option.value}
            disabled={option.disabled}
            ref={(element: HTMLElement | null) => {
              if (element) tiles.current.set(option.value, element);
              else tiles.current.delete(option.value);
            }}
            className={(state) => cx(styles.tile, state.checked && styles.checked, state.disabled && styles.disabled)}
          >
            <span {...stylex.props(styles.check)}>
              <Radio.Indicator>
                <Icon name="check" size={12} strokeWidth={2.4} />
              </Radio.Indicator>
            </span>
            {option.leading}
            <span {...stylex.props(styles.label)}>{option.label}</span>
            {option.meta ? <span {...stylex.props(styles.meta, warning && styles.metaWarning)}>{option.meta}</span> : null}
          </Radio.Root>
        );
        if (!option.hint) return <span key={option.value} style={{ display: "contents" }}>{tile}</span>;
        return (
          <Tooltip.Root key={option.value}>
            <Tooltip.Trigger delay={300} render={tile} />
            <Tooltip.Portal>
              <Tooltip.Positioner
                side="left"
                align="center"
                sideOffset={10}
                collisionPadding={8}
                anchor={anchorOf(option.value)}
                className={cx(styles.positioner)}
              >
                <Tooltip.Popup
                  className={(state) =>
                    cx(
                      styles.bubble,
                      (state.transitionStatus === "starting" || state.transitionStatus === "ending") && styles.bubbleHidden,
                    )
                  }
                >
                  <div {...stylex.props(styles.bubbleHead)}>
                    <span>{option.label}</span>
                    {option.meta ? <span {...stylex.props(styles.bubbleMeta)}>{option.meta}</span> : null}
                  </div>
                  <div {...stylex.props(styles.bubbleText, warning && styles.bubbleWarning)}>{option.hint}</div>
                  <Tooltip.Arrow className={cx(styles.arrow)}>
                    <span {...stylex.props(styles.arrowShape)} />
                  </Tooltip.Arrow>
                </Tooltip.Popup>
              </Tooltip.Positioner>
            </Tooltip.Portal>
          </Tooltip.Root>
        );
      })}
    </RadioGroup>
  );
}
