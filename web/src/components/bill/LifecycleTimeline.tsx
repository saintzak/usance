"use client";

import { ArrowUpRight, Check, Clock, Prohibit, Warning } from "@phosphor-icons/react";
import { computeDiscountBps, formatCountdown, formatUsd8, txUrl } from "@usance/sdk";
import type { BillSnapshot, BillTxHistory } from "@/lib/server/ledger";
import { BytecodeBadge } from "@/components/ui/BytecodeBadge";

interface LifecycleTimelineProps {
  bill: BillSnapshot;
  txHistory?: BillTxHistory;
  nowSec: number;
}

interface TimelineNode {
  key: string;
  title: string;
  caption: string;
  txHash?: string;
  state: "done" | "active" | "pending" | "danger" | "muted";
  badgeText?: string;
}

export function LifecycleTimeline({ bill, txHistory, nowSec }: LifecycleTimelineProps) {
  const face = BigInt(bill.face);
  const secsToDue = bill.dueAt - nowSec;
  const liveListed = bill.status === 1 && bill.listing.active && nowSec <= bill.listing.expiry && nowSec < bill.dueAt;
  const wasFactored = bill.activeLineId !== "0" || Boolean(txHistory?.factorTx);
  const wasListed = liveListed || wasFactored || Boolean(txHistory?.factorPrice);
  const isSettled = bill.status === 2;
  const isDishonored = bill.status === 3;
  const isLapsed = bill.status === 4;
  const isProtested = bill.status === 1 && bill.protestedAt > 0;

  const listedCaption = txHistory?.factorPrice
    ? `Ask ${formatUsd8(BigInt(txHistory.factorPrice), 4)} (${(
        computeDiscountBps(face, BigInt(txHistory.factorPrice)) / 100
      ).toFixed(0)}% disc.)`
    : liveListed
      ? `Ask ${formatUsd8(BigInt(bill.listing.price), 4)} tUSD8`
      : "Optional secondary sale";

  const nodes: TimelineNode[] = [
    {
      key: "drawn",
      title: "Drawn (0% Escrow)",
      caption: txHistory?.drawTx ? `Tx ${txHistory.drawTx.slice(0, 10)}...` : "EIP-3009 minted",
      txHash: txHistory?.drawTx,
      state: "done",
    },
    {
      key: "listed",
      title: "Listed for Sale",
      caption: listedCaption,
      state: wasListed ? "done" : bill.status === 1 ? "pending" : "muted",
    },
    {
      key: "factored",
      title: wasFactored ? `Factored (Line #${bill.activeLineId !== "0" ? bill.activeLineId : "1"})` : "Factored",
      caption: txHistory?.factorTx ? `Tx ${txHistory.factorTx.slice(0, 10)}...` : "Desk or direct buy",
      txHash: txHistory?.factorTx,
      state: wasFactored ? "done" : bill.status === 1 ? "pending" : "muted",
    },
    {
      key: "due",
      title:
        bill.status === 1 && secsToDue > 0
          ? "Awaiting Due Date"
          : isDishonored && bill.authConsumed
            ? "Maturity Not Reached"
            : "Maturity Reached",
      caption:
        bill.status === 1
          ? secsToDue > 0
            ? `validAfter in ${formatCountdown(secsToDue)}`
            : "Collectable now"
          : isDishonored && bill.authConsumed
            ? "Voided pre-maturity"
            : "validAfter passed",
      state:
        bill.status === 1 && secsToDue > 0
          ? "active"
          : isSettled || (bill.status === 1 && secsToDue <= 0) || isLapsed
            ? "done"
            : isDishonored
              ? "muted"
              : "pending",
      badgeText: bill.status === 1 && secsToDue > 0 ? formatCountdown(secsToDue) : undefined,
    },
    {
      key: "settle",
      title: isSettled ? "Settled (100%)" : isLapsed ? "Neutral Lapse" : isProtested ? "Formal Protest" : "Settle / Protest",
      caption: txHistory?.settleTx
        ? `Tx ${txHistory.settleTx.slice(0, 10)}...`
        : txHistory?.lapseTx
          ? `Tx ${txHistory.lapseTx.slice(0, 10)}...`
          : `Grace window ${Math.round((bill.payBy - bill.dueAt) / 60)}m`,
      txHash: txHistory?.settleTx ?? txHistory?.lapseTx,
      state: isSettled ? "done" : isLapsed ? "muted" : isProtested ? "danger" : bill.status === 1 && secsToDue <= 0 ? "active" : "pending",
    },
    {
      key: "dishonor",
      title: isDishonored ? "Voided → Dishonored" : "Or Void → Dishonor",
      caption: txHistory?.dishonorTx
        ? `Tx ${txHistory.dishonorTx.slice(0, 10)}...`
        : txHistory?.cancelAuthTx
          ? `cancelAuth ${txHistory.cancelAuthTx.slice(0, 8)}...`
          : "cancelAuth proof path",
      txHash: txHistory?.dishonorTx ?? txHistory?.cancelAuthTx,
      state: isDishonored ? "danger" : "muted",
    },
  ];

  return (
    <section className="bezel-shell">
      <div className="bezel-core p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">
              On-Chain Lifecycle Timeline
            </p>
            <h2 className="mt-0.5 font-display text-lg font-bold tracking-[-0.02em] text-ink">
              Every state transition linked directly to Aevum 44005
            </h2>
          </div>
          <BytecodeBadge variant="card" />
        </div>

        <ol className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6 lg:gap-2">
          {nodes.map((node, idx) => {
            const circleStyle =
              node.state === "done"
                ? "border-[#0f8a5f] bg-[#e3f5ee] text-[#0b6b4f]"
                : node.state === "active"
                  ? "border-[#2443b8] bg-[#2443b8] text-white ring-4 ring-[#2443b8]/15"
                  : node.state === "danger"
                    ? "border-[#c2321f] bg-[#fceae8] text-[#c2321f] ring-4 ring-[#c2321f]/12"
                    : "border-[#c6d4ce] bg-[#f4f7f5] text-[#6d7f78]";

            const connectorStyle =
              node.state === "done"
                ? "bg-[#0f8a5f]"
                : node.state === "active"
                  ? "bg-[#2443b8]"
                  : node.state === "danger"
                    ? "bg-[#c2321f]"
                    : "bg-[#d5dfda]";

            return (
              <li key={node.key} className="relative flex flex-row items-start gap-3 lg:flex-col lg:gap-2">
                {/* Horizontal connector line on desktop */}
                {idx < nodes.length - 1 && (
                  <span
                    aria-hidden="true"
                    className={`hidden h-0.5 lg:block lg:absolute lg:left-9 lg:right-0 lg:top-4 ${connectorStyle}`}
                  />
                )}

                <span
                  className={`relative z-10 flex h-8 min-w-[32px] shrink-0 items-center justify-center rounded-full border-2 px-1.5 font-mono text-[10px] font-bold ${circleStyle}`}
                >
                  {node.badgeText ? (
                    node.badgeText
                  ) : node.state === "done" ? (
                    <Check size={14} weight="bold" />
                  ) : node.state === "danger" ? (
                    <Warning size={14} weight="bold" />
                  ) : node.state === "active" ? (
                    <Clock size={14} weight="bold" />
                  ) : node.key === "dishonor" ? (
                    <Prohibit size={13} weight="bold" />
                  ) : (
                    idx + 1
                  )}
                </span>

                <div className="min-w-0">
                  <p
                    className={`font-display text-xs font-bold leading-snug ${
                      node.state === "danger"
                        ? "text-[#b42716]"
                        : node.state === "active"
                          ? "text-[#2443b8]"
                          : node.state === "done"
                            ? "text-ink"
                            : "text-muted"
                    }`}
                  >
                    {node.title}
                  </p>
                  {node.txHash ? (
                    <a
                      href={txUrl(node.txHash)}
                      target="_blank"
                      rel="noreferrer"
                      className={`mt-0.5 inline-flex items-center gap-0.5 font-mono text-[10.5px] underline underline-offset-2 ${
                        node.state === "danger" ? "text-[#b42716]" : "text-brand-cobalt"
                      }`}
                    >
                      {node.caption}
                      <ArrowUpRight size={10} weight="bold" />
                    </a>
                  ) : (
                    <p className="mt-0.5 font-mono text-[10.5px] text-muted">{node.caption}</p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
