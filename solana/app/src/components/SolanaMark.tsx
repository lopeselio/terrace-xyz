import { useId } from "react";

/** A quiet Solana mark (three slanted bars, purple to green), wherever the app says "Solana". */
export function SolanaMark({ size = 18 }: { size?: number }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-label="Solana" style={{ flex: "none" }}>
      <defs>
        <linearGradient id={`sol${id}`} x1="4" y1="28" x2="28" y2="4" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#9945FF" />
          <stop offset="1" stopColor="#14F195" />
        </linearGradient>
      </defs>
      <g fill={`url(#sol${id})`}>
        <path d="M9 7h18l-4 4H5z" />
        <path d="M5 14h18l4 4H9z" />
        <path d="M9 21h18l-4 4H5z" />
      </g>
    </svg>
  );
}
