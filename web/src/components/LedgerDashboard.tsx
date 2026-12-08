"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowClockwise,
  ArrowRight,
  ArrowUpRight,
  IdentificationBadge,
} from "@phosphor-icons/react";
import { addressUrl, formatCountdown, formatUsd8, shortAddress } from "@usance/sdk";
import type { BillSnapshot, LedgerSnapshot } from "@/lib/server/ledger";
import { lightBus } from "@/lib/ui/lightBus";
import { VaultStage } from "@/components/stage/VaultStage";
import { BillInstrument } from "@/components/instrument/BillInstrument";
import { MoneyFlowBand } from "@/components/MoneyFlowBand";
import { StatusBadge } from "@/components/StatusBadge";
import { ScenarioPicker } from "@/components/sandbox/ScenarioPicker";
import {
  TxStepperDrawer,
  type SandboxScenarioKey,
  type StepperRunState,
  type StreamStepState,
} from "@/components/sandbox/TxStepperDrawer";
import { Button, LinkButton } from "@/components/ui/Button";
import { CopyHashButton } from "@/components/ui/CopyHashButton";
import { useToast } from "@/components/ui/ToastProvider";

type FilterKey = "all" | "active" | "listed" | "settled" | "dishonored" | "lapsed";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatUtcShort(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${hh}:${mm} UTC`;
}

function formatRelativeOrUtc(unixSec: number, nowSec: number): string {
  const diff = nowSec - unixSec;
  if (diff < 0) return formatUtcShort(unixSec);
  if (diff < 60) return `${Math.max(1, diff)}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return formatUtcShort(unixSec);
}

function isLiveListed(bill: BillSnapshot, nowSec: number): boolean {
  return bill.status === 1 && bill.listing.active && nowSec <= bill.listing.expiry && nowSec < bill.dueAt;
}

function railAccentColor(bill: BillSnapshot, nowSec: number): string {
  if (bill.status === 2) return "bg-[#0f8a5f]";
  if (bill.status === 3) return "bg-[#c2321f]";
  if (bill.status === 4) return "bg-[#7f8e97]";
  if (bill.protestedAt > 0) return "bg-[#b76914]";
  if (bill.activeLineId !== "0" || isLiveListed(bill, nowSec)) return "bg-[#2443b8]";
  return "bg-[#0b6b4f]";
}

function initialStepsForScenario(scenario: SandboxScenarioKey): StreamStepState[] {
  if (scenario === "draw_and_factor") {
    return [
      { key: "draw", label: "Draw post-dated bill (EIP-3009)", status: "pending" },
      { key: "list", label: "List receivable at 97% face", status: "pending" },
      { key: "factor", label: "Factoring Desk buys under Line #1", status: "pending" },
    ];
  }
  if (scenario === "prompt_injection") {
    return [
      { key: "draw", label: "Draw bill with injected memo", status: "pending" },
      { key: "list", label: "List at 100% face (0% discount)", status: "pending" },
      { key: "revertedBuy", label: "Hijacked Desk calls buyWithLine", status: "pending" },
      { key: "delist", label: "Delist test bill cleanly", status: "pending" },
    ];
  }
  return [
    { key: "draw", label: "Staged defaulter draws bill", status: "pending" },
    { key: "voidAuth", label: "Debtor cancels EIP-3009 auth on tUSD8", status: "pending" },
    { key: "dishonor", label: "Stamp DISHONORED permanently", status: "pending" },
  ];
}

export function LedgerDashboard({ initial }: { initial: LedgerSnapshot }) {
  const { pushToast } = useToast();
  const [data, setData] = useState<LedgerSnapshot>(initial);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [showAllBills, setShowAllBills] = useState(false);
  const [nowSec, setNowSec] = useState<number>(initial.blockTimestamp);
  const [refreshing, setRefreshing] = useState(false);
  const [runningLabel, setRunningLabel] = useState<string | undefined>(undefined);
  const [drawer, setDrawer] = useState<StepperRunState>({
    open: false,
    scenario: null,
    running: false,
    steps: [],
  });

  const refresh = useCallback(async (fresh = false) => {
    setRefreshing(true);
    try {
      const url = fresh ? "/api/ledger?fresh=1" : "/api/ledger";
      const res = await fetch(url, { cache: "no-store" });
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
    const statusPriority = (b: BillSnapshot): number => {
      if (b.status === 1 && b.payBy > nowSec) return 0; // live active / factored first
      if (b.status === 2) return 1; // settled proofs next
      if (b.status === 3) return 2; // dishonored proofs next
      if (b.status === 1) return 3; // past payBy awaiting sweep
      return 4; // neutral lapsed bills last
    };
    return data.bills
      .filter((b: BillSnapshot) => {
        if (filter === "all") return true;
        if (filter === "active") return b.status === 1;
        if (filter === "listed") return isLiveListed(b, nowSec);
        if (filter === "settled") return b.status === 2;
        if (filter === "dishonored") return b.status === 3;
        if (filter === "lapsed") return b.status === 4;
        return true;
      })
      .sort((a, b) => {
        const diff = statusPriority(a) - statusPriority(b);
        return diff !== 0 ? diff : b.drawnAt - a.drawnAt;
      });
  }, [data.bills, filter, nowSec]);

  const visibleBills = showAllBills ? filteredBills : filteredBills.slice(0, 4);

  const runSandbox = useCallback(
    async (scenario: SandboxScenarioKey) => {
      const steps = initialStepsForScenario(scenario);
      setRunningLabel("Step 1 of " + steps.length + "...");
      setDrawer({
        open: true,
        scenario,
        running: true,
        steps,
      });

      try {
        const res = await fetch("/api/sandbox/stream", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ scenario }),
        });

        if (!res.ok || !res.body) {
          const errJson = await res.json().catch(() => ({ error: "Sandbox stream failed." }));
          throw new Error(errJson.error || "Sandbox request failed.");
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        const processLine = (raw: string) => {
          const line = raw.trim();
          if (!line) return;
          const ev = JSON.parse(line);

          if (ev.type === "step:start") {
            setRunningLabel(`Step ${ev.index} of ${ev.total}...`);
            setDrawer((prev) => ({
              ...prev,
              steps: prev.steps.map((s) =>
                s.key === ev.key ? { ...s, status: "sending", note: ev.note ?? s.note } : s,
              ),
            }));
          } else if (ev.type === "tx:sent") {
            setDrawer((prev) => ({
              ...prev,
              steps: prev.steps.map((s) =>
                s.key === ev.key ? { ...s, status: "sending", hash: ev.hash, url: ev.url } : s,
              ),
            }));
          } else if (ev.type === "tx:confirmed") {
            const expectedRevert = Boolean(ev.expectedRevert);
            setDrawer((prev) => ({
              ...prev,
              steps: prev.steps.map((s) =>
                s.key === ev.key
                  ? {
                      ...s,
                      status: expectedRevert ? "reverted_expected" : "confirmed",
                      hash: ev.hash ?? s.hash,
                      url: ev.url ?? s.url,
                      blockNumber: ev.blockNumber,
                      gasUsed: ev.gasUsed,
                      elapsedMs: ev.elapsedMs,
                      note: ev.note ?? s.note,
                    }
                  : s,
              ),
            }));
          } else if (ev.type === "done") {
            setDrawer((prev) => ({
              ...prev,
              running: false,
              billId: ev.billId,
              dueAt: ev.dueAt,
              refusalReason: ev.refusalReason,
              summary: ev.summary,
            }));
            if (scenario === "void_and_dishonor") lightBus.emitPulse("dishonor");
            else if (scenario === "prompt_injection") lightBus.emitPulse("revert");
            else lightBus.emitPulse("factor");
            pushToast("On-chain Aevum flow completed", "success");
          } else if (ev.type === "error") {
            setDrawer((prev) => ({
              ...prev,
              running: false,
              error: ev.message || "Sandbox execution failed.",
              steps: prev.steps.map((s) => (s.status === "sending" ? { ...s, status: "error" } : s)),
            }));
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) processLine(line);
        }
        if (buffer.trim()) processLine(buffer);
        await refresh(true);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Network error calling sandbox.";
        setDrawer((prev) => ({
          ...prev,
          running: false,
          error: message,
          steps: prev.steps.map((s) => (s.status === "sending" ? { ...s, status: "error" } : s)),
        }));
      } finally {
        setRunningLabel(undefined);
      }
    },
    [pushToast, refresh],
  );

  const featuredBill = useMemo(
    () =>
      data.bills.find(
        (b) => b.vetted && !b.isStagedDefaulter && b.status === 1 && b.activeLineId !== "0" && b.dueAt > nowSec,
      ) ??
      data.bills.find((b) => b.vetted && !b.isStagedDefaulter && b.status === 2) ??
      data.bills.find((b) => b.vetted && b.status === 1 && b.payBy > nowSec) ??
      data.bills.find((b) => b.vetted) ??
      data.bills[0] ??
      null,
    [data.bills, nowSec],
  );

  const totalSettled = BigInt(data.stats.settledFace || "0");
  const totalActive = BigInt(data.stats.activeFace || "0");
  const totalDishonored = BigInt(data.stats.dishonoredFace || "0");
  const totalBar = totalSettled + totalActive + totalDishonored;
  const settledPct = totalBar > 0n ? Number((totalSettled * 1000n) / totalBar) / 10 : 60;
  const activePct = totalBar > 0n ? Number((totalActive * 1000n) / totalBar) / 10 : 25;
  const dishonoredPct = totalBar > 0n ? Math.max(0, 100 - settledPct - activePct) : 15;

  const vettedResolved = data.stats.vettedGoodSettled + data.stats.vettedGoodDishonored;
  const vettedHonorRate =
    vettedResolved > 0 ? `${Math.round((data.stats.vettedGoodSettled / vettedResolved) * 100)}%` : "N/A";
  const contractShort = data.usanceAddress ? shortAddress(data.usanceAddress) : "0xcb20...3465";

  return (
    <div>
      {/* Full-Bleed Three.js Engraved Silk Vault Stage */}
      <VaultStage>
        <div className="grid gap-8 lg:grid-cols-12 lg:items-center">
          <div className="min-w-0 space-y-5 lg:col-span-7">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-[#062922]/85 px-3 py-1 font-mono text-[11px] text-[#cfeae0]">
                <span className="h-1.5 w-1.5 rounded-full bg-vault-mint" />
                QDay Aevum 44005 · Block #{data.blockNumber}
              </span>
              {data.configured && (
                <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#062922]/85 px-2.5 py-1 font-mono text-[11px] text-vault-muted">
                  <a
                    href={addressUrl(data.usanceAddress)}
                    target="_blank"
                    rel="noreferrer"
                    className="hover:text-white"
                  >
                    {contractShort}
                  </a>
                  <CopyHashButton value={data.usanceAddress} label="Contract address copied" tone="dark" />
                </span>
              )}
            </div>

            <h1 className="font-display text-4xl font-extrabold leading-[1.05] tracking-[-0.03em] text-white sm:text-[45px] lg:text-[46px]">
              Sell your buyer&apos;s{" "}
              <span className="whitespace-nowrap text-vault-mint">post-dated</span> promise today.
            </h1>

            <p className="max-w-xl text-[15.5px] leading-relaxed text-[#cce2d9]">
              Your buyer signs one post-dated authorization and keeps 100% of their tUSD8 liquid until maturity. Sell
              the ERC-721 receivable today for 97%, backed by provable on-chain dishonor.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <LinkButton
                href="/issue"
                variant="primary-hero"
                size="lg"
                trailingIcon={<ArrowUpRight size={15} weight="bold" />}
                trailingCircle
              >
                Issue a Trade Bill
              </LinkButton>
              <LinkButton href="/desk" variant="secondary-hero" size="lg">
                Inspect Factoring Desk
              </LinkButton>
            </div>
          </div>

          <div className="min-w-0 lg:col-span-5">
            <BillInstrument bill={featuredBill} nowSec={nowSec} contractShort={contractShort} variant="hero" />
          </div>
        </div>
      </VaultStage>

      {/* Mineral Workspace */}
      <div className="mx-auto w-full max-w-6xl space-y-6 px-4 pt-6 sm:px-6 lg:px-8">
        <MoneyFlowBand />

        {/* Dual Double-Bezel Stage: Sandbox Radio Picker + Live Ledger Rail */}
        <section className="grid gap-6 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-6">
            <ScenarioPicker
              sandboxEnabled={data.capabilities.sandboxEnabled}
              defaulterEnabled={data.capabilities.defaulterEnabled}
              running={drawer.running}
              runningLabel={runningLabel}
              onRun={runSandbox}
            />
          </div>

          <div className="min-w-0 lg:col-span-6">
            <div className="bezel-shell flex h-full flex-col">
              <div className="bezel-core flex flex-1 flex-col p-5 sm:p-6">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="font-display text-lg font-bold tracking-[-0.02em] text-ink">Live Ledger</h2>
                    <p className="mt-0.5 text-xs text-muted">
                      Vetted debtors{" "}
                      <strong className="font-mono text-[#0f8a5f]">
                        {data.stats.vettedGoodSettled}/{vettedResolved} honored
                      </strong>{" "}
                      · Staged defaulter {data.stats.stagedDefaulterDishonored} dishonored (by design)
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary-workspace"
                    size="sm"
                    onClick={() => refresh(true)}
                    loading={refreshing}
                    loadingLabel="Syncing..."
                    leadingIcon={<ArrowClockwise size={13} weight="bold" />}
                    className="shrink-0"
                  >
                    Refresh
                  </Button>
                </div>

                {/* Color Composition Bar + Honest Legend */}
                <div className="mt-3.5">
                  <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#e4ece8]">
                    {settledPct > 0 && (
                      <div style={{ width: `${settledPct}%` }} className="bg-[#0f8a5f] transition-all duration-300" />
                    )}
                    {activePct > 0 && (
                      <div style={{ width: `${activePct}%` }} className="bg-[#2443b8] transition-all duration-300" />
                    )}
                    {dishonoredPct > 0 && (
                      <div style={{ width: `${dishonoredPct}%` }} className="bg-[#c2321f] transition-all duration-300" />
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-muted">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-[#0f8a5f]" />
                      Settled {formatUsd8(totalSettled, 2)}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-[#2443b8]" />
                      Active {formatUsd8(totalActive, 2)}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-[#c2321f]" />
                      Staged Dishonor {formatUsd8(totalDishonored, 2)}
                    </span>
                  </div>
                </div>

                {/* Compact Filter Chips */}
                <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
                  {(["all", "active", "listed", "settled", "dishonored", "lapsed"] as FilterKey[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setFilter(key)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize transition-colors ${
                        filter === key
                          ? "bg-[#08382e] text-white"
                          : "border border-hairline bg-elevated text-muted hover:border-[#9eb7ad] hover:text-ink"
                      }`}
                    >
                      {key}
                    </button>
                  ))}
                </div>

                {/* Bill Rail List — clean 4-row slice with expand toggle (zero half-clipped cards) */}
                <div className="mt-3.5 flex-1 space-y-2.5">
                  {filteredBills.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-hairline bg-elevated px-4 py-8 text-center">
                      <p className="font-display text-sm font-bold text-ink">No bills in this filter yet.</p>
                      <p className="mt-1 text-xs text-muted">
                        Pick a scenario on the left and click Run on Aevum.
                      </p>
                    </div>
                  ) : (
                    <>
                      {visibleBills.map((bill) => {
                        const remaining = bill.dueAt - nowSec;
                        const liveListed = isLiveListed(bill, nowSec);
                        const pastDue = bill.status === 1 && nowSec >= bill.dueAt;
                        const barColor = railAccentColor(bill, nowSec);

                        return (
                          <div
                            key={bill.billId}
                            className="group relative flex flex-col gap-2 overflow-hidden rounded-xl border border-hairline bg-surface py-3 pl-4 pr-3.5 transition-colors hover:border-[#9eb7ad] hover:bg-[#fafdfc] sm:flex-row sm:items-center sm:justify-between"
                          >
                            <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${barColor}`} />

                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-sm font-bold tabular-nums text-ink">
                                  {formatUsd8(BigInt(bill.face), 4)}{" "}
                                  <span className="text-[11px] font-medium text-muted">tUSD8</span>
                                </span>
                                {liveListed && (
                                  <span className="rounded bg-[#e8eefd] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#2443b8]">
                                    Ask {formatUsd8(BigInt(bill.listing.price), 4)}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted">
                                <span>{bill.nonceHex.slice(0, 10)}...</span>
                                <CopyHashButton value={bill.billId} label="Bill ID copied" />
                                {bill.agentVerified && (
                                  <span className="inline-flex items-center gap-0.5 text-[#0f8a5f]">
                                    <IdentificationBadge size={12} weight="duotone" />#{bill.debtorAgentId}
                                  </span>
                                )}
                                {bill.isStagedDefaulter && (
                                  <span className="text-[#c2321f]">Staged Defaulter</span>
                                )}
                                {bill.status === 4 && <span>Neutral lapse</span>}
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                              <span
                                title={bill.status === 1 ? formatUtcShort(bill.dueAt) : formatUtcShort(bill.resolvedAt)}
                                className={`whitespace-nowrap font-mono text-[11.5px] font-medium tabular-nums ${
                                  bill.status === 1 && remaining > 0 ? "text-[#0f8a5f]" : "text-muted"
                                }`}
                              >
                                {bill.status === 1
                                  ? remaining > 0
                                    ? `${formatCountdown(remaining)} left`
                                    : nowSec < bill.payBy
                                      ? "Due now"
                                      : "Past payBy"
                                  : formatRelativeOrUtc(bill.resolvedAt, nowSec)}
                              </span>

                              <StatusBadge
                                status={bill.status}
                                listed={liveListed}
                                protestedAt={bill.protestedAt}
                                activeLineId={bill.activeLineId}
                                pastDue={pastDue}
                              />

                              <Link
                                href={`/bill/${bill.billId}`}
                                prefetch={false}
                                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-mono text-xs font-semibold text-brand-cobalt hover:underline"
                              >
                                Inspect
                                <ArrowRight size={12} weight="bold" />
                              </Link>
                            </div>
                          </div>
                        );
                      })}

                      {filteredBills.length > 4 && (
                        <div className="pt-1 text-center">
                          <button
                            type="button"
                            onClick={() => setShowAllBills((v) => !v)}
                            className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-elevated px-3.5 py-1.5 font-mono text-[11px] font-semibold text-ink transition-colors hover:border-[#9eb7ad] hover:bg-surface"
                          >
                            {showAllBills
                              ? "Show top 4 bills"
                              : `Show all ${filteredBills.length} bills (${filteredBills.length - 4} more)`}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Compact Protocol Proof Bento Row */}
        {data.totalBills > 0 && (
          <section className="space-y-2">
            {data.vettedScopeActive && data.totalBills > data.vettedBillCount && (
              <p className="font-mono text-[11px] text-muted">
                Headline stats cover {data.vettedBillCount} vetted desk bills ({data.totalBills - data.vettedBillCount}{" "}
                external bills also listed above).
              </p>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="ledger-card p-4">
                <p className="font-mono text-[10.5px] uppercase tracking-wider text-muted">Bills Drawn</p>
                <p className="mt-1.5 font-display text-2xl font-extrabold tabular-nums text-ink">
                  {data.vettedScopeActive ? data.vettedBillCount : data.totalBills}
                </p>
                <p className="mt-0.5 text-xs text-muted">{data.stats.activeCount} active on ledger</p>
              </div>
              <div className="ledger-card p-4">
                <p className="font-mono text-[10.5px] uppercase tracking-wider text-muted">Settled Face</p>
                <p className="mt-1.5 font-display text-2xl font-extrabold tabular-nums text-ink">
                  {formatUsd8(totalSettled, 2)}{" "}
                  <span className="font-mono text-xs font-medium text-muted">tUSD8</span>
                </p>
                <p className="mt-0.5 text-xs text-muted">{data.stats.settledCount} honored at maturity</p>
              </div>
              <div className="ledger-card p-4">
                <p className="font-mono text-[10.5px] uppercase tracking-wider text-muted">
                  {totalActive > 0n ? "In Buyers' Wallets" : "Kept Liquid (0% Escrow)"}
                </p>
                <p className="mt-1.5 font-display text-2xl font-extrabold tabular-nums text-ink">
                  {formatUsd8(totalActive > 0n ? totalActive : totalSettled, 2)}{" "}
                  <span className="font-mono text-xs font-medium text-muted">tUSD8</span>
                </p>
                <p className="mt-0.5 text-xs text-[#0f8a5f]">
                  {totalActive > 0n ? "0% locked in escrow until due" : "Zero escrow locked across settled bills"}
                </p>
              </div>
              <div className="ledger-card p-4">
                <p className="font-mono text-[10.5px] uppercase tracking-wider text-muted">Vetted Honored</p>
                <p className="mt-1.5 font-display text-2xl font-extrabold tabular-nums text-[#0f8a5f]">
                  {vettedHonorRate}
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  {data.stats.vettedGoodSettled}/{vettedResolved} honored · {data.stats.stagedDefaulterDishonored} staged
                  defaulter
                </p>
              </div>
            </div>
          </section>
        )}
      </div>

      {/* Live Streaming Transaction Stepper Drawer */}
      <TxStepperDrawer
        state={drawer}
        nowSec={nowSec}
        onClose={() => setDrawer((prev) => ({ ...prev, open: false }))}
        onRunAgain={(scenario) => runSandbox(scenario)}
      />
    </div>
  );
}
