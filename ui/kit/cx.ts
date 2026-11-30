import * as stylex from "@stylexjs/stylex";

/** Resolve StyleX styles to a class string, for Base UI's `className` (which may be a function of state). */
export function cx(...styles: stylex.StyleXStyles[]): string {
  return stylex.props(...styles).className ?? "";
}
