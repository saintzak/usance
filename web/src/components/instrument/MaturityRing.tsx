"use client";

import { formatCountdown } from "@usance/sdk";

interface MaturityRingProps {
  drawnAt: number;
  dueAt: number;
  payBy: number;
  nowSec: number;
  status: number;
}

const CIRC = 2 * Math.PI * 26; // ~163.36

export function MaturityRing({ drawnAt, dueAt, payBy, nowSec, status }: MaturityRingProps) {
  const totalWindow = Math.max(1, payBy - drawnAt);
  const termFrac = Math.min(0.85, Math.max(0.15, (dueAt - drawnAt) / totalWindow));
  const graceFrac = 1 - termFrac;

  const termArcLen = CIRC * termFrac;
  const graceArcLen = CIRC * graceFrac;

  const elapsedTerm = status === 1 ? Math.min(1, Math.max(0, (nowSec - drawnAt) / Math.max(1, dueAt - drawnAt))) : 1;
  const secsToDue = dueAt - nowSec;
  const secsToPayBy = payBy - nowSec;

  const progressLen = termArcLen * elapsedTerm;

  let centerMain = "DONE";
  let centerSub = "FINAL";
  let primaryStroke = "#0F8A5F";

  if (status === 1) {
    if (secsToDue > 0) {
      centerMain = secsToDue < 60 ? `${secsToDue}s` : formatCountdown(secsToDue).replace(/ .*/, "");
      centerSub = "DUE";
      primaryStroke = "#0F8A5F";
    } else if (secsToPayBy > 0) {
      centerMain = "NOW";
      centerSub = "GRACE";
      primaryStroke = "#2443B8";
    } else {
      centerMain = "PAST";
      centerSub = "PAYBY";
      primaryStroke = "#B76914";
    }
  } else if (status === 2) {
    centerMain = "100%";
    centerSub = "PAID";
    primaryStroke = "#0F8A5F";
  } else if (status === 3) {
    centerMain = "VOID";
    centerSub = "PROOF";
    primaryStroke = "#C2321F";
  } else if (status === 4) {
    centerMain = "END";
    centerSub = "LAPSE";
    primaryStroke = "#5E6D77";
  }

  return (
    <div
      className="relative h-16 w-16 shrink-0"
      aria-label={status === 1 ? `Maturity status: ${centerMain} ${centerSub}` : `Resolved: ${centerSub}`}
    >
      <svg viewBox="0 0 64 64" width="64" height="64" className="block">
        <circle cx="32" cy="32" r="26" fill="none" stroke="#DCE6E1" strokeWidth="4.5" />
        {/* Grace window arc in cobalt */}
        <circle
          cx="32"
          cy="32"
          r="26"
          fill="none"
          stroke="#2443B8"
          strokeOpacity="0.35"
          strokeWidth="4.5"
          strokeDasharray={`${graceArcLen.toFixed(1)} ${CIRC.toFixed(1)}`}
          strokeDashoffset={`-${termArcLen.toFixed(1)}`}
          strokeLinecap="round"
          transform="rotate(-90 32 32)"
        />
        {/* Elapsed term arc in emerald / status color */}
        <circle
          cx="32"
          cy="32"
          r="26"
          fill="none"
          stroke={primaryStroke}
          strokeWidth="4.5"
          strokeDasharray={`${Math.max(8, progressLen).toFixed(1)} ${CIRC.toFixed(1)}`}
          strokeLinecap="round"
          transform="rotate(-90 32 32)"
        />
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center font-mono text-ink">
        <span className="text-[12px] font-semibold leading-none tabular-nums">{centerMain}</span>
        <span className="mt-0.5 text-[8px] tracking-wider text-muted">{centerSub}</span>
      </div>
    </div>
  );
}
