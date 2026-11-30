import { Button as BaseButton } from "@base-ui/react/button";
import * as stylex from "@stylexjs/stylex";
import type { ComponentProps, ReactNode } from "react";
import { cx } from "./cx";
import { Icon, type IconName } from "./Icon";
import { Kbd } from "./Kbd";
import { Spinner } from "./Spinner";
import { color, motion, radius } from "./tokens.stylex";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

const styles = stylex.create({
  base: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    flexShrink: 0,
    margin: 0,
    borderWidth: 0,
    borderRadius: radius.md,
    fontWeight: 500,
    lineHeight: 1,
    whiteSpace: "nowrap",
    cursor: "pointer",
    userSelect: "none",
    textDecoration: "none",
    transitionProperty: "background-color, color, opacity, box-shadow, transform",
    transitionDuration: motion.fast,
    transitionTimingFunction: motion.ease,
  },
  sm: { height: 26, paddingInline: 10, fontSize: 12, gap: 6 },
  md: { height: 28, paddingInline: 10, fontSize: 13, gap: 6 },
  lg: { height: 36, paddingInline: 14, fontSize: 13, gap: 10 },
  fullWidth: { width: "100%" },

  /**
   * Raised look ("Touche"): a 2px bottom edge drawn with an inset shadow, softer than
   * the Kbd keycap. Pressing removes the edge and moves the button down 1px.
   */
  primary: {
    backgroundColor: { default: color.primary, ":hover": color.primaryHover, ":active": color.primaryActive },
    color: color.onPrimary,
    boxShadow: {
      default: `0 0 0 1px ${color.primaryRing}, inset 0 -2px 0 ${color.primaryEdge}, inset 0 1px 0 ${color.primaryGloss}`,
      ":active": `0 0 0 1px ${color.primaryRing}, inset 0 1px 2px rgba(0, 0, 0, 0.5)`,
    },
    transform: { default: "none", ":active": "translateY(1px)" },
  },
  secondary: {
    backgroundColor: { default: color.bg, ":hover": color.bgHover, ":active": color.bgActive },
    color: color.text,
    boxShadow: {
      default: `inset 0 0 0 1px ${color.edgeStrong}, inset 0 -2px 0 ${color.edgeBottom}, 0 1px 1px rgba(0, 0, 0, 0.04)`,
      ":hover": `inset 0 0 0 1px ${color.edgeHover}, inset 0 -2px 0 ${color.edgeBottomHover}, 0 1px 1px rgba(0, 0, 0, 0.05)`,
      ":active": `inset 0 0 0 1px ${color.edgePressed}, inset 0 1px 1px ${color.edgeBottom}`,
    },
    transform: { default: "none", ":active": "translateY(1px)" },
  },
  ghost: {
    backgroundColor: { default: "transparent", ":hover": color.wash, ":active": color.washStrong },
    color: color.text,
    boxShadow: {
      default: "none",
      ":hover": `inset 0 -1.5px 0 ${color.edgeBottomSoft}`,
      ":active": `inset 0 1px 1px ${color.edgeBottomSoft}`,
    },
    transform: { default: "none", ":active": "translateY(1px)" },
  },
  /** Solid red, white text, same edge as primary. */
  danger: {
    backgroundColor: { default: color.danger, ":hover": color.dangerHover, ":active": color.dangerActive },
    color: "#ffffff",
    boxShadow: {
      default: "0 0 0 1px #a81f25, inset 0 -2px 0 #9e1d22, inset 0 1px 0 rgba(255, 255, 255, 0.16)",
      ":active": "0 0 0 1px #a81f25, inset 0 1px 2px rgba(0, 0, 0, 0.3)",
    },
    transform: { default: "none", ":active": "translateY(1px)" },
  },

  disabled: { cursor: "default", opacity: 0.45, transform: "none" },
  /** A busy primary button turns grey instead of fading, as in the mockup. */
  busyPrimary: {
    backgroundColor: { default: color.bgActive, ":hover": color.bgActive },
    color: color.textSecondary,
    boxShadow: "none",
    transform: "none",
    opacity: 1,
    cursor: "default",
  },
});

/** Disabled buttons lose their edge so they read as flat. */
const disabledEdge = stylex.create({
  primary: { boxShadow: `0 0 0 1px ${color.primaryRing}` },
  secondary: { boxShadow: `inset 0 0 0 1px ${color.edge}` },
  ghost: { boxShadow: "none", backgroundColor: "transparent" },
  danger: { boxShadow: "0 0 0 1px #a81f25" },
});

type BaseProps = Omit<ComponentProps<typeof BaseButton>, "className" | "children">;

export interface ButtonProps extends BaseProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  /** Keyboard shortcut shown after the label, e.g. "⌘O". */
  kbd?: string;
  loading?: boolean;
  fullWidth?: boolean;
  children?: ReactNode;
  xstyle?: stylex.StyleXStyles;
}

export function Button({
  variant = "secondary",
  size = "md",
  icon,
  kbd,
  loading = false,
  fullWidth = false,
  disabled,
  children,
  xstyle,
  ...rest
}: ButtonProps) {
  const iconSize = size === "lg" ? 15 : 14;
  return (
    <BaseButton
      {...rest}
      disabled={disabled || loading}
      focusableWhenDisabled={loading}
      aria-busy={loading || undefined}
      className={(state) =>
        cx(
          styles.base,
          styles[size],
          styles[variant],
          fullWidth && styles.fullWidth,
          state.disabled && (loading && variant === "primary" ? styles.busyPrimary : !loading && styles.disabled),
          state.disabled && !loading && disabledEdge[variant],
          xstyle,
        )
      }
    >
      {loading ? <Spinner /> : icon ? <Icon name={icon} size={iconSize} /> : null}
      {children}
      {kbd && !loading ? <Kbd inverse={variant === "primary" || variant === "danger"}>{kbd}</Kbd> : null}
    </BaseButton>
  );
}

const iconStyles = stylex.create({
  base: {
    display: "inline-grid",
    placeItems: "center",
    flexShrink: 0,
    margin: 0,
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: { default: "transparent", ":hover": color.washIcon },
    color: { default: color.textMuted, ":hover": color.text },
    cursor: "pointer",
    transitionProperty: "background-color, color",
    transitionDuration: motion.fast,
  },
  sm: { width: 24, height: 24 },
  md: { width: 28, height: 28 },
  disabled: { opacity: 0.35, cursor: "default", backgroundColor: "transparent", color: color.textMuted },
});

export interface IconButtonProps extends BaseProps {
  icon: IconName;
  /** Accessible name; also the tooltip text if wrapped in a Tooltip. */
  label: string;
  size?: "sm" | "md";
  xstyle?: stylex.StyleXStyles;
}

export function IconButton({ icon, label, size = "md", xstyle, ...rest }: IconButtonProps) {
  return (
    <BaseButton
      aria-label={label}
      {...rest}
      className={(state) => cx(iconStyles.base, iconStyles[size], state.disabled && iconStyles.disabled, xstyle)}
    >
      <Icon name={icon} size={size === "sm" ? 13 : 14} />
    </BaseButton>
  );
}
