import { t } from "@lingui/core/macro";
import { Menu } from "@base-ui/react/menu";
import * as stylex from "@stylexjs/stylex";
import { cloneElement, isValidElement, type ReactNode } from "react";
import type { TypeTileProps } from "../../kit/TypeTile";
import { Icon } from "../../kit";
import { cx } from "../../kit/cx";
import { color, font, radius, shadow } from "../../kit/tokens.stylex";

export type ConvertOption = {
  /** null is « Comme le groupe ». */
  value: string | null;
  tile: ReactNode;
  label: string;
  /** The size this file would have: "≈ 2,4 Mo". */
  size?: string;
  /** A size worth a second thought, such as a long GIF. */
  heavy?: boolean;
};

export interface ConvertMenuProps {
  /** "Les vidéos sortent en MP4"; absent when the file is alone in its group. */
  caption?: string;
  /** The first option, « Comme le groupe », when the file has a group. */
  group?: ConvertOption;
  options: ConvertOption[];
  /** The option chosen: null follows the group. */
  value: string | null;
  onChange: (value: string | null) => void;
}

/**
 * « Convertir en » in the header of a preview: a file can leave its group for
 * another output format. It then becomes a group of its own, with its own settings.
 */
export function ConvertMenu({ caption, group, options, value, onChange }: ConvertMenuProps) {
  const chosen = options.find((option) => option.value === value) ?? group ?? options[0];
  const own = value !== null && group !== undefined;
  const item = (option: ConvertOption, label = option.label) => (
    <Menu.RadioItem
      key={option.value ?? "group"}
      value={option.value ?? ""}
      closeOnClick
      className={(state) => cx(styles.item, state.highlighted && styles.itemHighlighted)}
    >
      <span {...stylex.props(styles.tile)}>{option.tile}</span>
      <span {...stylex.props(styles.itemLabel)}>{label}</span>
      {option.size ? <span {...stylex.props(styles.size, option.heavy && styles.heavy)}>{option.size}</span> : null}
      <Menu.RadioItemIndicator className={cx(styles.check)}>
        <Icon name="check" size={14} />
      </Menu.RadioItemIndicator>
    </Menu.RadioItem>
  );
  return (
    <Menu.Root>
      <Menu.Trigger className={(state) => cx(styles.trigger, own && styles.triggerOwn, state.open && styles.triggerOpen)}>
        <span {...stylex.props(styles.lead)}>{t`Convertir en`}</span>
        <span {...stylex.props(styles.tile)}>{small(chosen.tile)}</span>
        {chosen.label}
        {group && !own ? <small {...stylex.props(styles.lead)}>{t`comme le groupe`}</small> : null}
        <Icon name="chevronDown" size={14} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={6} className={cx(styles.positioner)}>
          <Menu.Popup className={cx(styles.popup)}>
            <Menu.RadioGroup value={value ?? ""} onValueChange={(next: string) => onChange(next === "" ? null : next)}>
              {group ? (
                <Menu.Group>
                  {caption ? <Menu.GroupLabel className={cx(styles.caption)}>{caption}</Menu.GroupLabel> : null}
                  {item(group, t`Comme le groupe`)}
                </Menu.Group>
              ) : null}
              {group ? <Menu.Separator className={cx(styles.separator)} /> : null}
              {options.filter((option) => option.value !== null).map((option) => item(option))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** The pill is 30px tall: its tile drops to the smallest size so it sits inside with room around it. */
function small(tile: ReactNode) {
  return isValidElement<TypeTileProps>(tile) ? cloneElement(tile, { size: "xs" }) : tile;
}

const styles = stylex.create({
  trigger: {
    flexShrink: 0,
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    height: 30,
    paddingInline: 10,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: color.border, ":hover": color.borderDashed },
    borderRadius: radius.full,
    backgroundColor: color.bg,
    color: color.text,
    fontFamily: font.sans,
    fontSize: 13,
    fontWeight: 500,
    cursor: "pointer",
    whiteSpace: "nowrap",
  },
  triggerOwn: { backgroundColor: color.bgSelected, borderColor: color.bgSelected },
  triggerOpen: { borderColor: color.borderDashed },
  lead: { fontWeight: 400, fontSize: 12, color: color.textSecondary },
  tile: { display: "inline-flex", flexShrink: 0 },
  positioner: { zIndex: 20, outline: "none" },
  popup: {
    minWidth: 240,
    padding: 4,
    borderRadius: radius.lg,
    backgroundColor: color.bg,
    boxShadow: shadow.popover,
    outline: "none",
  },
  caption: { paddingBlock: 6, paddingInline: 8, fontSize: 12, color: color.textSecondary },
  item: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    minHeight: 34,
    paddingInline: 8,
    borderRadius: radius.md,
    fontSize: 13,
    color: color.text,
    cursor: "default",
    outline: "none",
    userSelect: "none",
  },
  itemHighlighted: { backgroundColor: color.bgHover },
  itemLabel: { flexGrow: 1 },
  size: { fontFamily: font.mono, fontSize: 12, color: color.textSecondary, fontVariantNumeric: "tabular-nums" },
  heavy: { color: color.warning },
  check: { display: "inline-flex", width: 14, color: color.text },
  separator: { height: 1, marginBlock: 4, marginInline: 4, backgroundColor: color.borderSubtle },
});
