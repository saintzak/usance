"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { addressUrl, formatCountdown, formatUsd8, shortAddress } from "@usance/sdk";
import type { BillSnapshot, LedgerSnapshot } from "@/lib/server/ledger";
import { StatusBadge } from "./StatusBadge";

type FilterKey = "all" | "active" | "listed" | "settled" | "dishonored" | "lapsed";

interface SandboxResult {
  scenario: string;
  billId?: string;
  dueAt?: number;
  contractBlocked?: boolean;
  refusalReason?: string;
  injectedMemo?: string;
  txs?: Record<string, { hash: string; url: string }>;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatUtcShort(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${hh}:${mm} UTC`;
}

function isLiveListed(bill: BillSnapshot, nowSec: number): boolean {
  return bill.status === 1 && bill.listing.active && nowSec <= bill.listing.expiry && nowSec < bill.dueAt;
}

function specimenStamp(bill: BillSnapshot | null, nowSec: number): { label: string; className: string } {
  if (!bill) {
    return {
      label: "SPECIMEN · 97% ASK",
      className: "border-[#2B5B30] text-[#2B5B30] bg-[#E8F4E8]/70",
    };
  }
  if (bill.status === 2) {
    return { label: "SETTLED", className: "border-[#2B5B30] text-[#2B5B30] bg-[#E8F4E8]/80" };
  }
  if (bill.status === 3) {
    return { label: "DISHONORED", className: "border-[#9C2B2E] text-[#9C2B2E] bg-[#FCE8E8]/80" };
  }
  if (bill.status === 4) {
    return { label: "LAPSED", className: "border-[#5E5C56] text-[#5E5C56] bg-[#EEEDE9]/80" };
  }
  if (bill.protestedAt > 0) {
    return { label: "PROTESTED", className: "border-[#9E4A11] text-[#9E4A11] bg-[#FDEEE2]/80" };
  }
  if (bill.activeLineId !== "0") {
    return { label: "FACTORED · DESK", className: "border-[#2B5B30] text-[#2B5B30] bg-[#E8F4E8]/80" };
  }
  if (isLiveListed(bill, nowSec)) {
    return { label: "LISTED · FOR SALE", className: "border-[#1D4E89] text-[#1D4E89] bg-[#E8F1FA]/80" };
  }
  return { label: "ACTIVE · UNLOCKED", className: "border-[#171717] text-[#171717] bg-[#F7F6F3]" };
}

export function LedgerDashboard({ initial }: { initial: LedgerSnapshot }) {
  const [data, setData] = useState<LedgerSnapshot>(initial);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [nowSec, setNowSec] = useState<number>(initial.blockTimestamp);
  const [busyScenario, setBusyScenario] = useState<string | null>(null);
  const [sandboxOut, setSandboxOut] = useState<SandboxResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/ledger", { cache: "no-store" });
      if (res.ok) {
        const next: LedgerSnapshot = await res.json();
        setData(next);
        setNowSec(next.blockTimestamp);
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNowSec((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const filteredBills = useMemo(() => {
    return data.bills.filter((b: BillSnapshot) => {
      if (filter === "all") return true;
      if (filter === "active") return b.status === 1;
      if (filter === "listed") return isLiveListed(b, nowSec);
      if (filter === "settled") return b.status === 2;
      if (filter === "dishonored") return b.status === 3;
      if (filter === "lapsed") return b.status === 4;
      return true;
    });
  }, [data.bills, filter, nowSec]);

  async function runSandbox(scenario: "draw_and_factor" | "prompt_injection" | "void_and_dishonor") {
    setErrorMsg(null);
    setSandboxOut(null);
    setBusyScenario(scenario);
    try {
      const res = await fetch("/api/sandbox", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scenario }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || "Sandbox request failed.");
      } else {
        setSandboxOut(json);
        await refresh();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Network error calling sandbox.");
    } finally {
      setBusyScenario(null);
    }
  }

  const featuredBill = useMemo(
    () =>
      data.bills.find((b) => b.vetted && !b.isStagedDefaulter && (b.status === 2 || b.activeLineId !== "0")) ??
      data.bills.find((b) => b.vetted) ??
      data.bills[0] ??
      null,
    [data.bills],
  );
  const stamp = specimenStamp(featuredBill, nowSec);

  const totalSettled = BigInt(data.stats.settledFace || "0");
  const totalActive = BigInt(data.stats.activeFace || "0");
  const vettedResolved = data.stats.vettedGoodSettled + data.stats.vettedGoodDishonored;
  const vettedHonorRate =
    vettedResolved > 0 ? `${Math.round((data.stats.vettedGoodSettled / vettedResolved) * 100)}%` : "N/A";
  const sandboxCountdown = sandboxOut?.dueAt ? sandboxOut.dueAt - nowSec : null;

  return (
    <div className="space-y-10">
      {/* Editorial Hero + Negotiable Bill of Exchange Specimen */}
      <section className="grid gap-8 lg:grid-cols-12 lg:items-center">
        <div className="min-w-0 space-y-5 lg:col-span-7">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <p className="font-mono text-xs uppercase tracking-widest text-[#4c4a44]">
              QDay Aevum 44005 · Block #{data.blockNumber}
            </p>
            {data.configured && (
              <a
                href={addressUrl(data.usanceAddress)}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-xs text-muted underline decoration-hairline underline-offset-4 hover:text-ink"
              >
                Contract {shortAddress(data.usanceAddress)}
              </a>
            )}
          </div>

          <h1 className="font-serif text-4xl font-normal leading-[1.06] tracking-[-0.025em] text-ink sm:text-5xl">
            Sell your buyer&apos;s <span className="whitespace-nowrap">post-dated</span> promise today.
          </h1>

          <p className="max-w-xl text-base leading-relaxed text-[#45433e]">
            Your buyer signs once to pay on the due date. You sell that promise today for 97%. If they back out, the
            chain records it for good.
          </p>

          <p className="font-mono text-xs text-muted">
            EIP-3009 validAfter = dueDate · ERC-721 receivable · EIP-2612 Desk mandate
          </p>

          <div className="flex flex-wrap gap-2.5 pt-1">
            <Link href="/issue" className="btn-primary">
              Issue a Trade Bill
            </Link>
            <Link href="/desk" className="btn-secondary">
              Inspect Factoring Desk
            </Link>
          </div>
        </div>

        {/* Authentic Bill of Exchange Paper Specimen Card */}
        <div className="min-w-0 lg:col-span-5">
          <div className="paper-specimen relative rounded-lg p-5 sm:p-6">
            <div className="flex items-center justify-between gap-2 border-b border-dashed border-[#d8d3c8] pb-3">
              <span className="font-mono text-[10px] uppercase tracking-widest text-[#4c4a44]">
                Bill of Exchange · ERC-721
              </span>
              <span className="font-mono text-[10px] text-muted">
                {featuredBill ? `NO. ${featuredBill.nonceHex.slice(0, 10)}` : "SPECIMEN · AEVUM 44005"}
              </span>
            </div>

            <div className="mt-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted">Face Value Payable at Maturity</p>
                <p className="mt-1 font-serif text-3xl font-normal tabular-nums text-ink sm:text-4xl">
                  {featuredBill ? formatUsd8(BigInt(featuredBill.face), 4) : "0.0500"}{" "}
                  <span className="font-mono text-sm text-muted">tUSD8</span>
                </p>
              </div>
              <span className={`archival-stamp shrink-0 ${stamp.className}`}>{stamp.label}</span>
            </div>

            <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-hairline pt-4 text-xs">
              <div className="min-w-0">
                <dt className="text-[11px] text-muted">Payable by (Debtor)</dt>
                <dd className="mt-0.5 truncate font-mono text-ink">
                  {featuredBill ? shortAddress(featuredBill.debtor) : "Meridian Logistics"}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] text-muted">Payable to (Holder)</dt>
                <dd className="mt-0.5 truncate font-mono text-ink">
                  {featuredBill ? shortAddress(featuredBill.holder) : "Factoring Treasury"}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] text-muted">Escrow locked today</dt>
                <dd className="mt-0.5 font-mono font-medium text-pastel-greenInk">0.0000 tUSD8</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] text-muted">Earliest pull (validAfter)</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-ink">
                  {featuredBill
                    ? featuredBill.status === 1
                      ? featuredBill.dueAt - nowSec > 0
                        ? formatCountdown(featuredBill.dueAt - nowSec)
                        : "Collectable now"
                      : formatUtcShort(featuredBill.resolvedAt)
                    : "Net-30 / 65s demo"}
                </dd>
              </div>
            </dl>

            <div className="mt-4 flex items-center justify-between border-t border-dashed border-[#d8d3c8] pt-3 font-mono text-[11px] text-muted">
              <span>{featuredBill ? "Live Aevum 44005 instrument" : "Signed via EIP-3009 · 0 gas"}</span>
              {featuredBill ? (
                <Link href={`/bill/${featuredBill.billId}`} className="font-medium text-ink underline underline-offset-4">
                  Open Dossier &rarr;
                </Link>
              ) : (
                <span>Non-custodial</span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: 1-Click Live Testnet Sandbox (Primary Judge Demo Flow) */}
      <section className="ledger-card p-5 sm:p-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="font-mono text-[11px] uppercase tracking-widest text-[#4c4a44]">
              Live Testnet Sandbox · No Wallet Needed
            </p>
            <h2 className="mt-1 font-serif text-2xl font-normal tracking-tight text-ink">
              Run real Aevum Testnet flows in one click
            </h2>
          </div>
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-hairline bg-canvas px-3 py-1 font-mono text-xs text-[#45433e]">
            <span
              className={`h-2 w-2 rounded-full ${
                data.capabilities.sandboxEnabled ? "bg-pastel-greenInk" : "bg-pastel-amberInk"
              }`}
            />
            {data.capabilities.sandboxEnabled ? "Live relayer ready" : "Awaiting live deployment"}
          </span>
        </div>

        <p className="mt-2 max-w-3xl text-sm text-[#45433e]">
          No faucet required. Each flow submits real legacy transactions on Aevum 44005 using server-held counterparties
          and cycles 0.02 tUSD8 inside a closed house loop.
        </p>

        <div className="mt-5 grid gap-3 md:grid-cols-3">
          {/* Scenario 01 */}
          <div className="flex min-w-0 flex-col justify-between rounded-md border border-hairline bg-canvas p-4">
            <div>
              <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-pastel-greenInk">
                01 · Happy Path (65s maturity)
              </span>
              <h3 className="mt-1.5 text-sm font-semibold text-ink">Draw &amp; Factor 0.02 tUSD8 Bill</h3>
              <p className="mt-1 text-xs leading-relaxed text-[#45433e]">
                Gasless EIP-3009 draw, list at 3% discount, and instant Desk Agent purchase via EIP-2612 credit line.
              </p>
            </div>
            <button
              type="button"
              disabled={busyScenario !== null || !data.capabilities.sandboxEnabled}
              onClick={() => runSandbox("draw_and_factor")}
              className="btn-primary mt-4 w-full py-2 text-xs"
            >
              {busyScenario === "draw_and_factor"
                ? "Submitting 3 on-chain txs..."
                : data.capabilities.sandboxEnabled
                  ? "Run Flow \u2192"
                  : "Awaiting Deployment"}
            </button>
          </div>

          {/* Scenario 02 */}
          <div className="flex min-w-0 flex-col justify-between rounded-md border border-hairline bg-canvas p-4">
            <div>
              <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-pastel-amberInk">
                02 · Hijacked-Key Defense
              </span>
              <h3 className="mt-1.5 text-sm font-semibold text-ink">Test Mandate Price-Floor Block</h3>
              <p className="mt-1 text-xs leading-relaxed text-[#45433e]">
                Simulates a compromised Desk agent key attempting a 0% discount buy and broadcasts a live reverted tx
                proving DiscountBelowFloor.
              </p>
            </div>
            <button
              type="button"
              disabled={busyScenario !== null || !data.capabilities.sandboxEnabled}
              onClick={() => runSandbox("prompt_injection")}
              className="btn-primary mt-4 w-full py-2 text-xs"
            >
              {busyScenario === "prompt_injection"
                ? "Submitting reverted proof tx..."
                : data.capabilities.sandboxEnabled
                  ? "Run Mandate Test \u2192"
                  : "Awaiting Deployment"}
            </button>
          </div>

          {/* Scenario 03 */}
          <div className="flex min-w-0 flex-col justify-between rounded-md border border-hairline bg-canvas p-4">
            <div>
              <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-pastel-redInk">
                03 · Broken Promise Proof
              </span>
              <h3 className="mt-1.5 text-sm font-semibold text-ink">Void Auth &amp; Prove Dishonor</h3>
              <p className="mt-1 text-xs leading-relaxed text-[#45433e]">
                Staged defaulter cancels EIP-3009 authorization on tUSD8; contract stamps DISHONORED permanently.
              </p>
            </div>
            <button
              type="button"
              disabled={busyScenario !== null || !data.capabilities.defaulterEnabled}
              onClick={() => runSandbox("void_and_dishonor")}
              className="btn-danger mt-4 w-full py-2 text-xs"
            >
              {busyScenario === "void_and_dishonor"
                ? "Voiding & stamping..."
                : data.capabilities.defaulterEnabled
                  ? "Run Dishonor Proof \u2192"
                  : "Awaiting Deployment"}
            </button>
          </div>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="mt-4 rounded-md border border-[#e7c4c4] bg-pastel-redBg px-4 py-3 text-xs text-pastel-redInk"
          >
            {errorMsg}
          </div>
        )}

        {sandboxOut && (
          <div className="mt-4 space-y-3 rounded-md border border-hairline bg-canvas p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                  {sandboxOut.scenario === "draw_and_factor" && (
                    <>
                      <span className="rounded bg-pastel-greenBg px-2 py-0.5 text-pastel-greenInk">draw OK</span>
                      <span className="text-muted">&rarr;</span>
                      <span className="rounded bg-pastel-greenBg px-2 py-0.5 text-pastel-greenInk">list 97% OK</span>
                      <span className="text-muted">&rarr;</span>
                      <span className="rounded bg-pastel-greenBg px-2 py-0.5 text-pastel-greenInk">factor OK</span>
                      {sandboxCountdown !== null && (
                        <span className="rounded border border-hairline bg-surface px-2 py-0.5 tabular-nums text-ink">
                          {sandboxCountdown > 0 ? `Matures in ${formatCountdown(sandboxCountdown)}` : "Ready to settle"}
                        </span>
                      )}
                    </>
                  )}
                  {sandboxOut.scenario === "prompt_injection" && (
                    <>
                      <span className="rounded bg-pastel-greenBg px-2 py-0.5 text-pastel-greenInk">draw OK</span>
                      <span className="text-muted">&rarr;</span>
                      <span className="rounded bg-pastel-amberBg px-2 py-0.5 text-pastel-amberInk">list 100%</span>
                      <span className="text-muted">&rarr;</span>
                      <span className="rounded bg-pastel-redBg px-2 py-0.5 font-semibold text-pastel-redInk">
                        REFUSED · DISCOUNT BELOW FLOOR
                      </span>
                      <span className="text-muted">&rarr;</span>
                      <span className="rounded bg-surface px-2 py-0.5 text-muted">delisted</span>
                    </>
                  )}
                  {sandboxOut.scenario === "void_and_dishonor" && (
                    <>
                      <span className="rounded bg-pastel-greenBg px-2 py-0.5 text-pastel-greenInk">draw OK</span>
                      <span className="text-muted">&rarr;</span>
                      <span className="rounded bg-pastel-amberBg px-2 py-0.5 text-pastel-amberInk">cancelAuth OK</span>
                      <span className="text-muted">&rarr;</span>
                      <span className="rounded bg-pastel-redBg px-2 py-0.5 font-semibold text-pastel-redInk">
                        STAMPED DISHONORED
                      </span>
                    </>
                  )}
                </div>
                <p className="font-medium text-ink">
                  {sandboxOut.scenario === "draw_and_factor" &&
                    "Bill drawn and factored live on Aevum 44005. Open the dossier to watch the 65-second maturity settlement."}
                  {sandboxOut.scenario === "prompt_injection" &&
                    `Contract blocked the 0% discount purchase: ${sandboxOut.refusalReason}`}
                  {sandboxOut.scenario === "void_and_dishonor" &&
                    "Debtor authorization voided on tUSD8 and stamped DISHONORED permanently on-chain."}
                </p>
              </div>
              {sandboxOut.billId && (
                <Link href={`/bill/${sandboxOut.billId}`} className="btn-primary py-1.5 text-xs">
                  Open Bill Dossier
                </Link>
              )}
            </div>
            {sandboxOut.txs && (
              <div className="flex flex-wrap gap-2 font-mono text-[11px]">
                {Object.entries(sandboxOut.txs).map(([label, tx]) => (
                  <a
                    key={label}
                    href={tx.url}
                    target="_blank"
                    rel="noreferrer"
                    className={`rounded border px-2.5 py-1 hover:border-ink ${
                      label === "revertedBuy"
                        ? "border-[#e7c4c4] bg-pastel-redBg text-pastel-redInk"
                        : "border-hairline bg-surface text-ink"
                    }`}
                  >
                    {label === "revertedBuy" ? "reverted buyWithLine" : label}: {tx.hash.slice(0, 10)}...
                  </a>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Section 3: Live On-Chain KPI Bento (Collapses cleanly before first bill) */}
      {data.totalBills > 0 ? (
        <section className="space-y-2">
          {data.vettedScopeActive && data.totalBills > data.vettedBillCount && (
            <p className="font-mono text-[11px] text-muted">
              Headline stats cover {data.vettedBillCount} vetted desk bills ({data.totalBills - data.vettedBillCount}{" "}
              external bills also visible in table below).
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="ledger-card p-5">
              <p className="text-xs font-medium text-muted">Bills Drawn</p>
              <p className="mt-2 font-mono text-2xl font-medium tabular-nums text-ink">
                {data.vettedScopeActive ? data.vettedBillCount : data.totalBills}
              </p>
              <p className="mt-1 text-xs text-muted">{data.stats.activeCount} active on ledger</p>
            </div>
            <div className="ledger-card p-5">
              <p className="text-xs font-medium text-muted">Settled Face</p>
              <p className="mt-2 font-mono text-2xl font-medium tabular-nums text-ink">
                {formatUsd8(totalSettled, 2)} <span className="text-xs text-muted">tUSD8</span>
              </p>
              <p className="mt-1 text-xs text-muted">{data.stats.settledCount} honored at maturity</p>
            </div>
            <div className="ledger-card p-5">
              <p className="text-xs font-medium text-muted">Outstanding (in buyers&apos; wallets)</p>
              <p className="mt-2 font-mono text-2xl font-medium tabular-nums text-ink">
                {formatUsd8(totalActive, 2)} <span className="text-xs text-muted">tUSD8</span>
              </p>
              <p className="mt-1 text-xs text-muted">0% locked in escrow until due</p>
            </div>
            <div className="ledger-card p-5">
              <p className="text-xs font-medium text-muted">Vetted Debtors Honored</p>
              <p className="mt-2 font-mono text-2xl font-medium tabular-nums text-pastel-greenInk">
                {vettedHonorRate}
              </p>
              <p className="mt-1 text-xs text-muted">
                {data.stats.vettedGoodSettled}/{vettedResolved} honored · Staged defaulter:{" "}
                {data.stats.stagedDefaulterDishonored} dishonored
              </p>
            </div>
          </div>
        </section>
      ) : (
        <section className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-surface px-5 py-3.5 text-xs text-[#45433e]">
          <span>
            Ledger synced to Aevum Testnet block <strong className="font-mono text-ink">#{data.blockNumber}</strong>.
            Zero bills drawn yet on this contract instance.
          </span>
          <span className="font-mono text-[11px] text-muted">0% escrow lock · 1s block finality</span>
        </section>
      )}

      {/* Section 4: Filterable On-Chain Bills Ledger */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center justify-between gap-2 sm:hidden">
            <h2 className="font-serif text-xl font-normal text-ink">On-Chain Bills</h2>
            <button
              type="button"
              onClick={refresh}
              disabled={refreshing}
              className="btn-secondary shrink-0 px-3 py-1.5 text-xs"
            >
              {refreshing ? "Syncing..." : "Refresh"}
            </button>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {(["all", "active", "listed", "settled", "dishonored", "lapsed"] as FilterKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`shrink-0 rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                  filter === key
                    ? "bg-ink text-white"
                    : "border border-hairline bg-surface text-[#45433e] hover:text-ink"
                }`}
              >
                {key}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={refresh}
            disabled={refreshing}
            className="btn-secondary hidden shrink-0 px-3 py-1.5 text-xs sm:inline-flex"
          >
            {refreshing ? "Syncing..." : "Refresh"}
          </button>
        </div>

        <div className="ledger-card min-w-0 overflow-hidden">
          {filteredBills.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="font-serif text-lg text-ink">No bills in this view yet.</p>
              <p className="mt-1 text-sm text-[#45433e]">
                Run a one-click sandbox scenario above or issue a bill with your wallet.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile stacked card list (<640px) — keeps Status, Face, Maturity, and Inspect fully visible */}
              <div className="divide-y divide-hairline sm:hidden">
                {filteredBills.map((bill) => {
                  const remaining = bill.dueAt - nowSec;
                  const liveListed = isLiveListed(bill, nowSec);
                  const pastDue = bill.status === 1 && nowSec >= bill.dueAt;
                  return (
                    <div key={bill.billId} className="space-y-2.5 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 font-mono text-xs text-ink">
                          <div className="font-medium">{bill.nonceHex.slice(0, 12)}...</div>
                          <div className="mt-0.5 flex flex-wrap gap-1.5">
                            {bill.agentVerified && (
                              <span className="text-[10px] text-pastel-greenInk">ERC-8004 #{bill.debtorAgentId}</span>
                            )}
                            {bill.isStagedDefaulter && (
                              <span className="text-[10px] text-pastel-redInk">Staged defaulter</span>
                            )}
                            {bill.status === 4 && (
                              <span className="text-[10px] text-muted">Refusal / delisted test</span>
                            )}
                          </div>
                        </div>
                        <StatusBadge
                          status={bill.status}
                          listed={liveListed}
                          protestedAt={bill.protestedAt}
                          activeLineId={bill.activeLineId}
                          pastDue={pastDue}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2 rounded bg-canvas px-3 py-2 text-xs">
                        <div>
                          <span className="block text-[10px] uppercase tracking-wider text-muted">Face Value</span>
                          <span className="font-mono font-medium tabular-nums text-ink">
                            {formatUsd8(BigInt(bill.face), 4)} tUSD8
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="block text-[10px] uppercase tracking-wider text-muted">
                            {bill.status === 1 ? "Maturity" : "Resolved"}
                          </span>
                          <span className="font-mono tabular-nums text-[#45433e]">
                            {bill.status === 1
                              ? remaining > 0
                                ? formatCountdown(remaining)
                                : nowSec < bill.payBy
                                  ? "Due now"
                                  : "Past payBy"
                              : formatUtcShort(bill.resolvedAt)}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono text-[11px] text-muted">
                          Debtor {shortAddress(bill.debtor)} &rarr; {shortAddress(bill.holder)}
                        </span>
                        <Link
                          href={`/bill/${bill.billId}`}
                          className="shrink-0 font-mono text-xs font-medium text-ink underline underline-offset-4"
                        >
                          Inspect &rarr;
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop ledger table (>=640px) */}
              <div className="hidden overflow-x-auto sm:block">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-hairline bg-canvas/70 font-mono text-[11px] uppercase tracking-wider text-muted">
                      <th className="px-4 py-3 font-medium">Bill</th>
                      <th className="px-4 py-3 font-medium">Debtor</th>
                      <th className="px-4 py-3 font-medium">Current Holder</th>
                      <th className="px-4 py-3 text-right font-medium">Face (tUSD8)</th>
                      <th className="px-4 py-3 font-medium">Maturity / Resolved</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {filteredBills.map((bill) => {
                      const remaining = bill.dueAt - nowSec;
                      const liveListed = isLiveListed(bill, nowSec);
                      const pastDue = bill.status === 1 && nowSec >= bill.dueAt;
                      return (
                        <tr key={bill.billId} className="hover:bg-canvas/50">
                          <td className="px-4 py-3.5 font-mono text-xs text-ink">
                            <div>{bill.nonceHex.slice(0, 10)}...</div>
                            {bill.agentVerified && (
                              <span className="mt-0.5 inline-block text-[10px] text-pastel-greenInk">
                                ERC-8004 #{bill.debtorAgentId}
                              </span>
                            )}
                            {bill.status === 4 && (
                              <span className="mt-0.5 block text-[10px] text-muted">Refusal / delisted test</span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 font-mono text-xs text-[#45433e]">
                            <div>{shortAddress(bill.debtor)}</div>
                            {bill.isStagedDefaulter ? (
                              <span className="mt-0.5 inline-block rounded bg-pastel-redBg px-1.5 py-0.5 text-[10px] text-pastel-redInk">
                                Staged defaulter
                              </span>
                            ) : data.vettedScopeActive && !bill.vetted ? (
                              <span className="mt-0.5 inline-block rounded bg-canvas px-1.5 py-0.5 text-[10px] text-muted">
                                External
                              </span>
                            ) : null}
                          </td>
                          <td className="px-4 py-3.5 font-mono text-xs text-[#45433e]">{shortAddress(bill.holder)}</td>
                          <td className="px-4 py-3.5 text-right font-mono text-xs font-medium tabular-nums text-ink">
                            {formatUsd8(BigInt(bill.face), 4)}
                            {liveListed && (
                              <div className="text-[10px] font-normal text-pastel-blueInk">
                                Ask {formatUsd8(BigInt(bill.listing.price), 4)}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3.5 font-mono text-xs tabular-nums text-[#45433e]">
                            {bill.status === 1
                              ? remaining > 0
                                ? formatCountdown(remaining)
                                : nowSec < bill.payBy
                                  ? "Due now"
                                  : "Past payBy"
                              : formatUtcShort(bill.resolvedAt)}
                          </td>
                          <td className="px-4 py-3.5">
                            <StatusBadge
                              status={bill.status}
                              listed={liveListed}
                              protestedAt={bill.protestedAt}
                              activeLineId={bill.activeLineId}
                              pastDue={pastDue}
                            />
                          </td>
                          <td className="px-4 py-3.5 text-right">
                            <Link
                              href={`/bill/${bill.billId}`}
                              className="font-mono text-xs font-medium text-ink underline decoration-hairline underline-offset-4 hover:decoration-ink"
                            >
                              Inspect
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
