"use client";

import { useState } from "react";
import { CheckCircle, ShieldWarning } from "@phosphor-icons/react";
import { formatUsd8 } from "@usance/sdk";

interface DiscountCliffSliderProps {
  /** Sample bill face value in 6-decimal base units (default 0.02 tUSD8 = 20000n) */
  sampleFace?: bigint;
  /** On-chain minDiscountBps from Credit Line #1 (e.g. 300 = 3.00%) */
  minDiscountBps: number;
}

export function DiscountCliffSlider({ sampleFace = 20_000n, minDiscountBps }: DiscountCliffSliderProps) {
  // Slider runs from 900 (90.0%) to 1000 (100.0%) in 0.1% steps
  const [askTenthsPct, setAskTenthsPct] = useState(985);

  const maxAllowedTenths = Math.round((10_000 - minDiscountBps) / 10); // 970 for 300 bps
  const askPct = askTenthsPct / 10;
  const maxPct = maxAllowedTenths / 10;

  const askPriceUnits = (sampleFace * BigInt(askTenthsPct)) / 1000n;
  const maxAllowedUnits = (sampleFace * BigInt(10_000 - minDiscountBps)) / 10_000n;
  const reverts = askPriceUnits > maxAllowedUnits;

  // Position of the cutoff cliff inside [90.0%, 100.0%] range
  const cutoffLeftPct = Math.max(5, Math.min(95, ((maxPct - 90) / 10) * 100));
  const thumbLeftPct = ((askPct - 90) / 10) * 100;

  const liveRules = [
    { name: "Lifetime cap", pass: true },
    { name: `Discount floor (≥ ${(minDiscountBps / 100).toFixed(0)}%)`, pass: !reverts },
    { name: "Bill face cap", pass: true },
    { name: "Debtor exposure", pass: true },
    { name: "Session expiry", pass: true },
    { name: "Debtor allowlist", pass: true },
    { name: "Zero dishonor", pass: true },
    { name: "Routes to treasury", pass: true },
  ];

  return (
    <div className="space-y-3 rounded-2xl border border-hairline bg-elevated p-4 sm:p-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-display text-sm font-bold text-ink">
            Interactive Ask-Price Floor Simulator (90% &rarr; 100%)
          </p>
          <p className="mt-0.5 text-[11.5px] text-muted">
            Drag past {maxPct.toFixed(1)}% to preview the exact Solidity cliff on a{" "}
            {formatUsd8(sampleFace, 2)} tUSD8 bill.
          </p>
        </div>
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10.5px] font-bold uppercase ${
            reverts
              ? "border-[#e8b4ae] bg-[#fceae8] text-[#b42716]"
              : "border-[#b4decb] bg-[#e3f5ee] text-[#096144]"
          }`}
        >
          {reverts ? <ShieldWarning size={13} weight="duotone" /> : <CheckCircle size={13} weight="duotone" />}
          {reverts ? `${askPct.toFixed(1)}% · Reverts` : `${askPct.toFixed(1)}% · Approved`}
        </span>
      </div>

      {/* Dual-zone cliff track with real accessible range input overlaid */}
      <div className="relative pt-1">
        <div className="relative flex h-10 w-full items-center overflow-hidden rounded-xl border border-hairline bg-surface">
          {/* Approved emerald zone */}
          <div
            style={{ width: `${cutoffLeftPct}%` }}
            className="flex h-full items-center bg-[#bfe9d6] px-3 font-mono text-[10.5px] font-semibold text-[#074d37]"
          >
            <span className="truncate sm:hidden">≤ {maxPct.toFixed(1)}% OK</span>
            <span className="hidden truncate sm:inline">
              ≤ {maxPct.toFixed(1)}% APPROVED ({formatUsd8(maxAllowedUnits, 4)} tUSD8)
            </span>
          </div>
          {/* Cliff divider */}
          <div className="h-full w-0.5 shrink-0 bg-[#c2321f]" />
          {/* Reverted crimson zone */}
          <div className="flex h-full flex-1 items-center justify-end bg-[#f8d7d3] pr-2.5 font-mono text-[10px] font-semibold text-[#9d2013]/80">
            <span className="sr-only">Cliff above {maxPct.toFixed(1)}%</span>
          </div>

          {/* Visual thumb indicator */}
          <div
            aria-hidden="true"
            style={{ left: `calc(${thumbLeftPct}% - 10px)` }}
            className={`pointer-events-none absolute top-1/2 flex h-7 w-5 -translate-y-1/2 items-center justify-center rounded-md border-2 border-white shadow-md transition-colors ${
              reverts ? "bg-[#c2321f]" : "bg-[#0b6b4f]"
            }`}
          >
            <span className="h-3 w-0.5 rounded-full bg-white/85" />
          </div>

          <input
            type="range"
            min={900}
            max={1000}
            step={1}
            value={askTenthsPct}
            onChange={(e) => setAskTenthsPct(Number(e.target.value))}
            aria-label="Simulated ask price percentage of face value"
            className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
          />
        </div>
        <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-muted">
          <span>90.0% face</span>
          <span className="font-semibold text-[#b42716]">Floor cliff: &gt; {maxPct.toFixed(1)}% reverts</span>
          <span>100.0% face</span>
        </div>
      </div>

      {/* Exact Solidity check caption + preview label */}
      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
        <span className="text-muted">Client preview matching UsanceBills.sol:469-470</span>
        {reverts ? (
          <span className="rounded-lg border border-[#ecc0ba] bg-[#fceae8] px-2.5 py-1 font-semibold text-[#b42716]">
            DiscountBelowFloor({askPriceUnits.toString()}, {maxAllowedUnits.toString()})
          </span>
        ) : (
          <span className="rounded-lg border border-[#b4decb] bg-[#e3f5ee] px-2.5 py-1 font-semibold text-[#096144]">
            buyWithLine() OK · pays {formatUsd8(askPriceUnits, 4)} tUSD8
          </span>
        )}
      </div>

      {/* 8-Rule Live Gate Rail — 2 columns, zero truncation */}
      <div className="grid grid-cols-1 gap-2 border-t border-hairline pt-3 sm:grid-cols-2">
        {liveRules.map((rule) => (
          <div
            key={rule.name}
            className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium ${
              rule.pass
                ? "border-[#cde5da] bg-surface text-ink"
                : "border-[#e7b5ae] bg-[#fceae8] font-semibold text-[#a92616]"
            }`}
          >
            <span className="whitespace-nowrap">{rule.name}</span>
            <span
              className={`shrink-0 font-mono text-[10.5px] font-bold ${rule.pass ? "text-[#0f8a5f]" : "text-[#c2321f]"}`}
            >
              {rule.pass ? "PASS" : "FAIL"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
