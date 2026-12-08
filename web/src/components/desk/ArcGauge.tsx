"use client";

interface ArcGaugeProps {
  label: string;
  pct: number;
  detail: string;
  accent?: "emerald" | "cobalt" | "vermilion";
}

export function ArcGauge({ label, pct, detail, accent = "emerald" }: ArcGaugeProps) {
  const clamped = Math.max(0, Math.min(100, pct));
  const radius = 24;
  // 270-degree calibrated gauge (from 135 deg to 405 deg) with 0 and 100 endpoint ticks
  const circumference = 2 * Math.PI * radius;
  const arcLen = circumference * 0.75;
  const filledLen = clamped > 0 ? Math.max(4, (arcLen * clamped) / 100) : 0;

  const strokeColor =
    accent === "cobalt" ? "#2443B8" : accent === "vermilion" ? "#C2321F" : "#0F8A5F";

  return (
    <div className="flex items-center gap-4 rounded-2xl border border-hairline bg-elevated px-4 py-3.5">
      <div className="relative flex h-[68px] w-[68px] shrink-0 items-center justify-center">
        <svg viewBox="0 0 68 68" className="h-[68px] w-[68px]" aria-hidden="true">
          <circle
            cx="34"
            cy="32"
            r={radius}
            fill="none"
            stroke="#cfdcd6"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={`${arcLen} ${circumference}`}
            transform="rotate(135 34 32)"
          />
          {filledLen > 0 && (
            <circle
              cx="34"
              cy="32"
              r={radius}
              fill="none"
              stroke={strokeColor}
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={`${filledLen} ${circumference}`}
              transform="rotate(135 34 32)"
              style={{ transition: "stroke-dasharray 320ms cubic-bezier(0.2, 0.8, 0.2, 1)" }}
            />
          )}
          <text x="13" y="61" fill="#687c74" fontSize="8" fontFamily="monospace" fontWeight="600">
            0
          </text>
          <text x="45" y="61" fill="#687c74" fontSize="8" fontFamily="monospace" fontWeight="600">
            100
          </text>
        </svg>
      </div>
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted">{label}</p>
        <p className="mt-0.5 font-display text-2xl font-extrabold leading-none tabular-nums text-ink">
          {clamped.toFixed(1)}%
        </p>
        <p className="mt-1 truncate font-mono text-[11px] tabular-nums text-muted">{detail}</p>
      </div>
    </div>
  );
}
