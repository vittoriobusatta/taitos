import type { ReactNode, SVGProps } from "react";

const paths = {
  /** Live Photo: the shutter, its ring, and the dotted halo of the motion around it. */
  heic: (
    <>
      <circle cx="12" cy="12" r="2.8" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="5.6" />
      <circle cx="12" cy="12" r="8.8" strokeDasharray="1.3 2.3" />
    </>
  ),
  /** Transparency checkerboard. The two corner cells follow the frame's rounded corners. */
  png: (
    <>
      <g fill="currentColor" fillOpacity=".5" stroke="none">
        <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H8v4H4z" />
        <path d="M12 4h4v4h-4zM8 8h4v4H8zM16 8h4v4h-4zM4 12h4v4H4zM12 12h4v4h-4zM8 16h4v4H8z" />
        <path d="M16 16h4v1.5a2.5 2.5 0 0 1-2.5 2.5H16z" />
      </g>
      <rect x="4" y="4" width="16" height="16" rx="2.5" />
    </>
  ),
  /** A photo: sun over hills. */
  jpg: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <circle cx="15.5" cy="9.5" r="1.6" />
      <path d="M3.5 17.5 9 12l4 4 2.5-2.5 5 4" />
    </>
  ),
  /** An image inside a browser window. */
  webp: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M3 8.5h18M6.5 17.2 10 13.7l2.5 2.5 2-2 3 3" />
      <circle cx="5.9" cy="6.3" r=".7" fill="currentColor" stroke="none" />
      <circle cx="8.1" cy="6.3" r=".7" fill="currentColor" stroke="none" />
    </>
  ),
  /** A document with more pages behind it. */
  pdf: (
    <>
      <path d="M8.5 3h7l4 4v10.5" strokeOpacity=".55" />
      <path d="M13 6H6a1.5 1.5 0 0 0-1.5 1.5V20A1.5 1.5 0 0 0 6 21.5h9a1.5 1.5 0 0 0 1.5-1.5V9.5z" />
      <path d="M13 6v3.5h3.5M7.5 14h6M7.5 17.5h4" />
    </>
  ),
  /** A folder of pictures. */
  folder: (
    <>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path d="M7 16.5 10 13.5l2 2 1.5-1.5 3 2.5" />
    </>
  ),
  /** Any other file: a blank page. */
  file: (
    <>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
    </>
  ),
  /** A video that plays anywhere. */
  play: <path d="M8 5.2v13.6a1 1 0 0 0 1.5.9l11-6.8a1 1 0 0 0 0-1.8l-11-6.8a1 1 0 0 0-1.5.9z" fill="currentColor" stroke="none" />,
  pause: (
    <>
      <rect x="6.5" y="5" width="3.6" height="14" rx="1" fill="currentColor" stroke="none" />
      <rect x="13.9" y="5" width="3.6" height="14" rx="1" fill="currentColor" stroke="none" />
    </>
  ),
  /** Cutting a video. */
  scissors: (
    <>
      <circle cx="6.5" cy="17" r="2.8" />
      <circle cx="17.5" cy="17" r="2.8" />
      <path d="M8.4 14.9 18 3.5M15.6 14.9 6 3.5" />
    </>
  ),
  /** A strip of film. */
  film: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M7.5 4v16M16.5 4v16M3 9.3h4.5M3 14.7h4.5M16.5 9.3H21M16.5 14.7H21" />
    </>
  ),
  /** A clip that plays again and again. */
  loop: <path d="M17 3l3 3-3 3M20 6H8a4 4 0 0 0-4 4v1M7 21l-3-3 3-3M4 18h12a4 4 0 0 0 4-4v-1" />,
  /** A sound wave. */
  wave: <path d="M4 10v4M8 6.5v11M12 3.5v17M16 7.5v9M20 10.5v3" />,
  leaf: <path d="M5 19c0-8 5-13 14-14-.7 9-5.5 14-14 14zM5 19l7-7" />,
  compress: <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />,
  pages: (
    <>
      <rect x="6" y="3" width="12" height="7.5" rx="1.5" />
      <rect x="6" y="13.5" width="12" height="7.5" rx="1.5" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7" />,
  /** A globe, for the language. */
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.3 2.4 3.4 5.2 3.4 8.5s-1.1 6.1-3.4 8.5c-2.3-2.4-3.4-5.2-3.4-8.5s1.1-6.1 3.4-8.5z" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  fit: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  chevronUp: <path d="m6 15 6-6 6 6" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  chevronLeft: <path d="m15 6-6 6 6 6" />,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  arrowLeft: <path d="M19 12H5M11 6l-6 6 6 6" />,
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  rotate: <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />,
  alert: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5.5M12 16.5h.01" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5M12 7.5h.01" />
    </>
  ),
  reveal: <path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />,
  refresh: <path d="M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5" />,
  grip: (
    <g fill="currentColor" stroke="none">
      <circle cx="9" cy="6" r="1.8" />
      <circle cx="15" cy="6" r="1.8" />
      <circle cx="9" cy="12" r="1.8" />
      <circle cx="15" cy="12" r="1.8" />
      <circle cx="9" cy="18" r="1.8" />
      <circle cx="15" cy="18" r="1.8" />
    </g>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof paths;

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "name"> {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  /** Accessible name. Without it the icon is decorative. */
  label?: string;
}

export function Icon({ name, size = 16, strokeWidth = 2, label, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      style={{ flexShrink: 0, display: "block" }}
      {...rest}
    >
      {paths[name]}
    </svg>
  );
}
