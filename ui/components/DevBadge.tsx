import { t } from "@lingui/core/macro";
import * as stylex from "@stylexjs/stylex";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { color, font, radius } from "../kit/tokens.stylex";

const styles = stylex.create({
  badge: {
    position: "fixed",
    right: 10,
    bottom: 10,
    zIndex: 1000,
    paddingInline: 6,
    paddingBlock: 3,
    borderRadius: radius.sm,
    backgroundColor: color.warningBg,
    color: color.warning,
    fontFamily: font.mono,
    fontSize: 10,
    fontWeight: 600,
    letterSpacing: "0.06em",
    lineHeight: 1,
    pointerEvents: "none",
    userSelect: "none",
  },
});

/**
 * A small "DEV" mark in the corner of a development build (`tauri dev`), so it
 * can't be mistaken for the installed app. Release builds never show it.
 */
export default function DevBadge() {
  const [dev, setDev] = useState(false);
  useEffect(() => {
    invoke<boolean>("is_dev_build")
      .then(setDev)
      .catch(() => setDev(false));
  }, []);
  if (!dev) return null;
  return (
    <span role="note" aria-label={t`Version de développement`} {...stylex.props(styles.badge)}>
      DEV
    </span>
  );
}
