import { cn } from "@/lib/utils";

export interface CadenceLogoProps {
  className?: string;
  size?: number;
}

/** Marca visual Cadence inspirada en Cadence iOS/Android (obsidiana + ondas #00F5DC). */
export function CadenceLogo({ className, size = 24 }: CadenceLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <defs>
        <linearGradient id="cadence-bg-grad" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#141C2B" />
          <stop offset="100%" stopColor="#05070B" />
        </linearGradient>
        <linearGradient id="cadence-bar-grad" x1="6" y1="7" x2="26" y2="25" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#00F5DC" />
          <stop offset="100%" stopColor="#14B8A6" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill="url(#cadence-bg-grad)" />
      <rect
        x="0.75"
        y="0.75"
        width="30.5"
        height="30.5"
        rx="8.25"
        stroke="rgba(255,255,255,0.16)"
        strokeWidth="1.5"
      />
      <rect x="7.5" y="13" width="3.2" height="9" rx="1.6" fill="url(#cadence-bar-grad)" opacity="0.88" />
      <rect x="12.5" y="7.5" width="3.2" height="17" rx="1.6" fill="url(#cadence-bar-grad)" />
      <rect x="17.5" y="10.5" width="3.2" height="13.5" rx="1.6" fill="#00E5FF" />
      <rect x="22.5" y="14.5" width="3.2" height="7" rx="1.6" fill="url(#cadence-bar-grad)" opacity="0.85" />
    </svg>
  );
}
