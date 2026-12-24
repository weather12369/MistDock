import type { JSX } from 'react'

export function BrandMark(): JSX.Element {
  return (
    <svg
      className="brand-mark"
      width="26"
      height="26"
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient
          id="mistdock-brand-gradient"
          x1="4"
          y1="3"
          x2="28"
          y2="29"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#A9C4FF" />
          <stop offset="1" stopColor="#5F7AFF" />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="32" height="32" rx="9" fill="url(#mistdock-brand-gradient)" />
      <rect
        x="0.8"
        y="0.8"
        width="30.4"
        height="30.4"
        rx="8.2"
        fill="none"
        stroke="rgba(255,255,255,0.46)"
        strokeWidth="1.4"
      />
      <path
        d="M9.4 22V10.2l6.6 6.9 6.6-6.9V22"
        fill="none"
        stroke="white"
        strokeWidth="2.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
