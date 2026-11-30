import * as stylex from "@stylexjs/stylex";
import type { ComponentProps, ReactNode } from "react";
import { color, font } from "./tokens.stylex";

/**
 * A plain, dense data table. Column widths come from `columns`
 * (a number in px, or "auto" for the flexible column); the layout is fixed
 * so long names truncate instead of pushing the numbers around.
 */

const styles = stylex.create({
  table: {
    width: "100%",
    borderCollapse: "collapse",
    borderSpacing: 0,
    tableLayout: "fixed",
  },
  head: {
    position: "sticky",
    top: 0,
    zIndex: 1,
  },
  headCell: {
    height: 32,
    paddingInline: 6,
    paddingBlock: 0,
    backgroundColor: color.bgSubtle,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: color.border,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: color.border,
    color: color.textSecondary,
    fontSize: 12,
    fontWeight: 400,
    textAlign: "start",
    whiteSpace: "nowrap",
    paddingInlineStart: { default: 6, ":first-child": 24 },
    paddingInlineEnd: { default: 6, ":last-child": 24 },
  },
  row: {
    backgroundColor: { default: "transparent", ":hover": color.bgHover },
    transitionProperty: "background-color",
    transitionDuration: "80ms",
  },
  rowInteractive: { cursor: "pointer" },
  rowSelected: { backgroundColor: { default: color.bgSelected, ":hover": color.bgActive } },
  cell: {
    height: 56,
    paddingBlock: 0,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: color.borderSubtle,
    verticalAlign: "middle",
    paddingInlineStart: { default: 6, ":first-child": 24 },
    paddingInlineEnd: { default: 6, ":last-child": 24 },
  },
  compact: { height: 40 },
  start: { textAlign: "start" },
  end: { textAlign: "end" },
  center: { textAlign: "center" },
  numeric: {
    fontFamily: font.mono,
    fontSize: 12,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
  muted: { color: color.textSecondary },
  truncate: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
});

export type ColumnWidth = number | "auto";

export interface TableProps extends Omit<ComponentProps<"table">, "className" | "style"> {
  columns?: ColumnWidth[];
  children: ReactNode;
}

export function Table({ columns, children, ...rest }: TableProps) {
  return (
    <table {...rest} {...stylex.props(styles.table)}>
      {columns ? (
        <colgroup>
          {columns.map((width, i) => (
            <col key={i} style={width === "auto" ? undefined : { width }} />
          ))}
        </colgroup>
      ) : null}
      {children}
    </table>
  );
}

export function TableHeader({ children }: { children: ReactNode }) {
  return (
    <thead {...stylex.props(styles.head)}>
      <tr>{children}</tr>
    </thead>
  );
}

export function TableBody({ children }: { children: ReactNode }) {
  return <tbody>{children}</tbody>;
}

type Align = "start" | "end" | "center";

export interface TableHeadCellProps extends Omit<ComponentProps<"th">, "className" | "style" | "align"> {
  align?: Align;
  children?: ReactNode;
}

export function TableHeadCell({ align = "start", children, ...rest }: TableHeadCellProps) {
  return (
    <th scope="col" {...rest} {...stylex.props(styles.headCell, styles[align])}>
      {children}
    </th>
  );
}

export interface TableRowProps extends Omit<ComponentProps<"tr">, "className" | "style"> {
  selected?: boolean;
  /** The row does something on click: shows the pointer cursor. */
  interactive?: boolean;
  children: ReactNode;
}

export function TableRow({ selected = false, interactive = false, children, ...rest }: TableRowProps) {
  return (
    <tr
      aria-selected={selected || undefined}
      {...rest}
      {...stylex.props(styles.row, interactive && styles.rowInteractive, selected && styles.rowSelected)}
    >
      {children}
    </tr>
  );
}

export interface TableCellProps extends Omit<ComponentProps<"td">, "className" | "style" | "align"> {
  align?: Align;
  /** Monospace, tabular figures: sizes, counts, page numbers. */
  numeric?: boolean;
  muted?: boolean;
  truncate?: boolean;
  compact?: boolean;
  xstyle?: stylex.StyleXStyles;
  children?: ReactNode;
}

export function TableCell({
  align = "start",
  numeric = false,
  muted = false,
  truncate = false,
  compact = false,
  xstyle,
  children,
  ...rest
}: TableCellProps) {
  return (
    <td
      {...rest}
      {...stylex.props(
        styles.cell,
        styles[align],
        compact && styles.compact,
        numeric && styles.numeric,
        muted && styles.muted,
        truncate && styles.truncate,
        xstyle,
      )}
    >
      {children}
    </td>
  );
}
