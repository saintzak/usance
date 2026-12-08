"use client";

import { useMemo } from "react";

interface GuillocheProps {
  seedHex: string;
  className?: string;
}

/** Deterministic mathematical spirograph rosette seeded from a bill's nonce hex (< 12% opacity behind face value). */
export function Guilloche({ seedHex, className = "" }: GuillocheProps) {
  const paths = useMemo(() => {
    const clean = seedHex.replace(/^0x/i, "");
    const seed = parseInt(clean.slice(0, 8) || "564f7f8e", 16) || 1337;
    const R = 96;
    const r1 = 23 + (seed % 9);
    const d1 = 44 + ((seed >> 4) % 15);
    const r2 = 15 + ((seed >> 8) % 7);
    const d2 = 34 + ((seed >> 12) % 15);

    const build = (r: number, d: number, phase: number, steps = 420) => {
      const pts: string[] = [];
      for (let i = 0; i <= steps; i++) {
        const t = (i / steps) * Math.PI * 16;
        const x = 130 + (R - r) * Math.cos(t + phase) + d * Math.cos(((R - r) / r) * t);
        const y = 130 + (R - r) * Math.sin(t + phase) - d * Math.sin(((R - r) / r) * t);
        pts.push(`${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`);
      }
      return `${pts.join(" ")} Z`;
    };

    return {
      outer: build(r1, d1, 0),
      inner: build(r2, d2, 0.5),
    };
  }, [seedHex]);

  return (
    <svg viewBox="0 0 260 260" aria-hidden="true" className={`pointer-events-none select-none ${className}`}>
      <circle
        cx="130"
        cy="130"
        r="118"
        fill="none"
        stroke="#0B6B4F"
        strokeWidth="1"
        strokeDasharray="2 3"
        opacity="0.11"
      />
      <path d={paths.outer} fill="none" stroke="#0B6B4F" strokeWidth="1.05" opacity="0.1" />
      <path d={paths.inner} fill="none" stroke="#B8862B" strokeWidth="1" opacity="0.11" />
    </svg>
  );
}
