import React from "react";

interface BlindspotLogoProps {
  size?: number;
  showWordmark?: boolean;
}

/**
 * Original minimal Blindspot emblem:
 * a precision search lens revealing an overlooked green publication node outside the baseline arc.
 */
export function BlindspotLogo({ size = 28, showWordmark = true }: BlindspotLogoProps) {
  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="32" height="32" rx="9" fill="#0F172A" />
        {/* Baseline search aperture */}
        <circle cx="14.5" cy="16.5" r="7.5" stroke="#60A5FA" strokeWidth="1.9" />
        {/* Inner shared core */}
        <circle cx="14.5" cy="16.5" r="2.7" fill="#A78BFA" />
        {/* Overlooked outer ring sector */}
        <path
          d="M21 9.5A10.5 10.5 0 0 1 25.5 18"
          stroke="#10B981"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeDasharray="2 2.4"
        />
        {/* Newly discovered blind-spot paper node */}
        <circle cx="23.5" cy="10.2" r="3" fill="#10B981" stroke="#0F172A" strokeWidth="1.2" />
      </svg>
      {showWordmark && (
        <span className="text-[17px] font-semibold tracking-[-0.025em] text-[#0F172A]">
          Blindspot
        </span>
      )}
    </span>
  );
}
