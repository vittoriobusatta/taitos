import { Separator as BaseSeparator } from "@base-ui/react/separator";
import * as stylex from "@stylexjs/stylex";
import { color } from "./tokens.stylex";

const styles = stylex.create({
  root: {
    flexShrink: 0,
    alignSelf: "stretch",
    height: 1,
    margin: 0,
    borderWidth: 0,
    backgroundColor: color.borderSubtle,
  },
  strong: { backgroundColor: color.border },
});

/**
 * A horizontal rule between two blocks. It carries no spacing of its own:
 * the gap of the flex column around it sets the space on both sides.
 */
export function Separator({ strong = false }: { strong?: boolean }) {
  return <BaseSeparator orientation="horizontal" {...stylex.props(styles.root, strong && styles.strong)} />;
}
