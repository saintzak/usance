"use client";

import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { ArrowRight, IdentificationBadge, Prohibit, SealCheck, Stamp, Timer } from "@phosphor-icons/react";
import { formatUsd8, shortAddress } from "@usance/sdk";
import type { BillSnapshot } from "@/lib/server/ledger";
import { Guilloche } from "./Guilloche";
import { MaturityRing } from "./MaturityRing";
import { TiltSurface } from "./TiltSurface";

interface BillInstrumentProps {
  bill: BillSnapshot | null;
  nowSec: number;
  contractShort: string;
  variant?: "hero" | "preview";
  previewData?: {
    faceInput: string;
    debtorLabel: string;
    supplierLabel: string;
    dueLabel: string;
    agentId?: string;
  };
}

function getStampMeta(bill: BillSnapshot | null, nowSec: number) {
  if (!bill) {
    return {
      label: "SPECIMEN · 0% ESCROW",
      colorClass: "border-brand-emerald text-brand-emerald bg-[#e3f5ee]/80",
      Icon: SealCheck,
    };
  }
  if (bill.status === 2) {
    return {
      label: "SETTLED · 100%",
      colorClass: "border-[#0F8A5F] text-[#0F8A5F] bg-[#e3f5ee]/85",
      Icon: SealCheck,
    };
  }
  if (bill.status === 3) {
    return {
      label: "DISHONORED",
      colorClass: "border-[#C2321F] text-[#C2321F] bg-[#fceae8]/90",
      Icon: Stamp,
    };
  }
  if (bill.status === 4) {
    return {
      label: "LAPSED",
      colorClass: "border-[#5E6D77] text-[#5E6D77] bg-[#eceff1]/90",
      Icon: Prohibit,
    };
  }
  if (bill.protestedAt > 0) {
    return {
      label: "PROTESTED",
      colorClass: "border-[#B76914] text-[#B76914] bg-[#fdf1e2]/90",
      Icon: Timer,
    };
  }
  if (bill.activeLineId !== "0") {
    return {
      label: `FACTORED · LINE #${bill.activeLineId}`,
      colorClass: "border-brand-cobalt text-brand-cobalt bg-[#e8eefd]/85",
      Icon: SealCheck,
    };
  }
  const liveListed = bill.listing.active && nowSec <= bill.listing.expiry && nowSec < bill.dueAt;
  if (liveListed) {
    return {
      label: "LISTED · FOR SALE",
      colorClass: "border-brand-cobalt text-brand-cobalt bg-[#e8eefd]/85",
      Icon: Timer,
    };
  }
  return {
    label: "ACTIVE · UNLOCKED",
    colorClass: "border-brand-emerald text-brand-emerald bg-[#e3f5ee]/80",
    Icon: Timer,
  };
}

export function BillInstrument({ bill, nowSec, contractShort, variant = "hero", previewData }: BillInstrumentProps) {
  const reduce = useReducedMotion();
  const stamp = getStampMeta(bill, nowSec);
  const StampIcon = stamp.Icon;

  const isPreview = variant === "preview" && previewData;
  const seedHex = bill?.nonceHex ?? "0x564f7f8e1a2b";
  const serialShort = bill ? `NO. ${bill.nonceHex.slice(0, 10)}` : isPreview ? "DRAFT · PREVIEW" : "NO. 0x564f7f8e";

  const faceDisplay = isPreview
    ? previewData.faceInput || "0.05"
    : bill
      ? formatUsd8(BigInt(bill.face), 4)
      : "0.0500";

  const debtorDisplay = isPreview
    ? previewData.debtorLabel
    : bill
      ? shortAddress(bill.debtor)
      : "0x75De...C568";

  const isTreasuryHolder = Boolean(!isPreview && bill && bill.activeLineId !== "0");
  const holderDisplay = isPreview
    ? previewData.supplierLabel
    : bill
      ? shortAddress(bill.holder)
      : "0x6982...B818";

  const shellClasses =
    variant === "hero"
      ? "rounded-[22px] p-[7px] border border-white/25 bg-gradient-to-br from-white/20 via-[#e6c77e]/15 to-white/5 shadow-[0_34px_64px_-22px_rgba(2,20,15,0.75)]"
      : "bezel-shell";

  const cardInner = (
    <div
      className="relative overflow-hidden rounded-[15px] border border-[#c6d8d0] px-6 pb-4 pt-5 pl-7 text-ink"
      style={{
        background:
          "radial-gradient(circle at 18% 15%, rgba(255,244,214,0.34), transparent 55%), linear-gradient(160deg, #FFFFFF 0%, #F4F9F6 100%)",
      }}
    >
      {/* Conic holographic foil strip */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-[10px] opacity-80"
        style={{
          background:
            "conic-gradient(from 40deg at 50% 50%, #0B6B4F, #2443B8, #C99B3B, #0F8A5F, #2443B8, #0B6B4F)",
        }}
      />

      {/* Procedural Guilloche rosette positioned left behind face value at <= 12% opacity */}
      <Guilloche seedHex={seedHex} className="absolute -left-9 top-2.5 h-[250px] w-[250px]" />

      {/* Microtext security border (clean, never clips mid-token on desktop or mobile) */}
      <div className="relative flex items-center justify-between gap-2 border-b border-dashed border-[#bfd1c9] pb-2 font-mono text-[8.5px] tracking-[0.12em] text-[#547468]">
        <span className="truncate">USANCE · AEVUM 44005</span>
        <span className="shrink-0 normal-case tracking-[0.06em]">{serialShort}</span>
      </div>

      {/* Top row: Face value on left, MaturityRing cleanly isolated top-right */}
      <div className="relative mt-3.5 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted">
            Payable at Maturity
          </p>
          <p className="mt-1 font-display text-4xl font-extrabold leading-none tracking-[-0.03em] tabular-nums text-[#093529] sm:text-[44px]">
            {faceDisplay}{" "}
            <span className="font-mono text-sm font-medium text-muted">tUSD8</span>
          </p>
        </div>

        {!isPreview && (
          <MaturityRing
            drawnAt={bill?.drawnAt ?? nowSec - 20}
            dueAt={bill?.dueAt ?? nowSec + 46}
            payBy={bill?.payBy ?? nowSec + 406}
            nowSec={nowSec}
            status={bill?.status ?? 1}
          />
        )}
      </div>

      {/* Key metadata grid */}
      <dl className="relative mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-hairline pt-3.5 text-xs">
        <div className="min-w-0">
          <dt className="flex items-center gap-1 text-[11px] text-[#546962]">
            <span>Debtor</span>
            {bill?.agentVerified && (
              <span className="inline-flex items-center gap-0.5 font-mono text-[10px] font-semibold text-brand-emerald">
                <IdentificationBadge size={12} weight="duotone" />#{bill.debtorAgentId}
              </span>
            )}
          </dt>
          <dd className="mt-0.5 truncate font-mono text-[12.5px] font-semibold text-ink">{debtorDisplay}</dd>
        </div>
        <div className="min-w-0">
          <dt className="flex items-center gap-1 text-[11px] text-[#546962]">
            <span>{isPreview ? "Supplier (ERC-721 Mint)" : "Current Holder"}</span>
            {isTreasuryHolder && (
              <span className="rounded bg-[#e8eefd] px-1 py-0.5 font-mono text-[9.5px] font-semibold text-brand-cobalt">
                Treasury
              </span>
            )}
          </dt>
          <dd className="mt-0.5 truncate font-mono text-[12.5px] font-semibold text-brand-cobalt">
            {holderDisplay}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[11px] text-[#546962]">Escrow Locked Today</dt>
          <dd className="mt-0.5 font-mono text-[12.5px] font-semibold text-[#0F8A5F]">0.0000 tUSD8 (0%)</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[11px] text-[#546962]">
            {isPreview ? "Earliest Collection" : "Serial · Mandate Floor"}
          </dt>
          <dd className="mt-0.5 truncate font-mono text-[12.5px] font-semibold text-[#9A6B19]">
            {isPreview ? previewData.dueLabel : `${serialShort} · ≥3%`}
          </dd>
        </div>
      </dl>

      {/* Bottom strip: Contract link on left, crisp non-overlapping spring Stamp bottom-right */}
      <div className="relative mt-3.5 flex items-center justify-between gap-2 border-t border-dashed border-[#c7d6cf] pt-3 font-mono text-[11px] text-muted">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate">{contractShort}</span>
          {bill && variant === "hero" && (
            <Link
              href={`/bill/${bill.billId}`}
              prefetch={false}
              className="inline-flex shrink-0 items-center gap-1 font-semibold text-brand-cobalt hover:underline"
            >
              Dossier
              <ArrowRight size={12} weight="bold" />
            </Link>
          )}
        </div>

        <motion.span
          key={stamp.label}
          initial={reduce ? false : { scale: 1.25, rotate: -8, opacity: 0.4 }}
          animate={{ scale: 1, rotate: -4, opacity: 1 }}
          transition={{ type: "spring", stiffness: 260, damping: 24 }}
          className={`archival-stamp shrink-0 ${stamp.colorClass}`}
        >
          <StampIcon size={13} weight="duotone" />
          {stamp.label}
        </motion.span>
      </div>
    </div>
  );

  return (
    <div className={shellClasses}>
      {variant === "hero" ? <TiltSurface>{cardInner}</TiltSurface> : cardInner}
    </div>
  );
}
