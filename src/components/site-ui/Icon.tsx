import type { SVGProps } from "react"

/* Line icons on a 24px grid (1.75px stroke) and the button arrows on a 16px grid (1.8px stroke), all currentColor. */
const ICONS = {
  spreadsheet: {
    grid: 24,
    d: (
      <>
        <rect x="4" y="5" width="16" height="14" rx="2" />
        <path d="M4 10h16M10 5v14" />
      </>
    ),
  },
  mail: {
    grid: 24,
    d: (
      <>
        <rect x="3.5" y="6" width="17" height="12" rx="2" />
        <path d="M4 7l8 6 8-6" />
      </>
    ),
  },
  chat: { grid: 24, d: <path d="M5 6h14v9H9l-4 3z" /> },
  file: {
    grid: 24,
    d: (
      <>
        <path d="M7 3.5h7l4 4V20H7z" />
        <path d="M14 3.5V8h4" />
      </>
    ),
  },
  receipt: {
    grid: 24,
    d: (
      <>
        <path d="M6 3.5h12V20l-3-1.5-3 1.5-3-1.5L6 20z" />
        <path d="M9 8h6M9 12h6" />
      </>
    ),
  },
  bars: { grid: 24, d: <path d="M5 19V9M12 19V5M19 19v-7" /> },
  sticky: {
    grid: 24,
    d: (
      <>
        <path d="M5 5h14v9l-5 5H5z" />
        <path d="M14 19v-5h5" />
      </>
    ),
  },
  folder: { grid: 24, d: <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" /> },
  phone: { grid: 24, d: <path d="M7 4h3l1.5 4-2 1.5a10 10 0 0 0 5 5l1.5-2 4 1.5v3a2 2 0 0 1-2 2A15 15 0 0 1 5 6a2 2 0 0 1 2-2z" /> },
  copy: {
    grid: 24,
    d: (
      <>
        <rect x="8" y="8" width="11" height="12" rx="2" />
        <path d="M5 16V5a1 1 0 0 1 1-1h9" />
      </>
    ),
  },
  document: {
    grid: 24,
    d: (
      <>
        <path d="M7 3.5h7l4 4V20H7z" />
        <path d="M14 3.5V8h4M10 12h5M10 16h5" />
      </>
    ),
  },
  "arrow-up-right": { grid: 16, d: <path d="M5 11L11 5M6 5h5v5" /> },
  "arrow-down": { grid: 16, d: <path d="M8 3v10M4 9l4 4 4-4" /> },
  "chevron-left": { grid: 16, d: <path d="M10 3L5 8l5 5" /> },
  check: { grid: 16, d: <path d="M4 8.4l2.6 2.6L12 5.6" /> },
} as const

export type IconName = keyof typeof ICONS

interface IconProps extends Omit<SVGProps<SVGSVGElement>, "name"> {
  name: IconName
  size?: number
}

export function Icon({ name, size, ...rest }: IconProps) {
  const icon = ICONS[name]
  const small = icon.grid === 16
  return (
    <svg
      viewBox={`0 0 ${icon.grid} ${icon.grid}`}
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={small ? 1.8 : 1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {icon.d}
    </svg>
  )
}
