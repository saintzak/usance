"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowUpRight,
  IdentificationBadge,
  Play,
  SealCheck,
  ShieldWarning,
  WarningOctagon,
} from "@phosphor-icons/react";
import { addressUrl, formatUsd8, shortAddress, toPlainError, txUrl, usanceBillsAbi, type Address } from "@usance/sdk";
import type { BillSnapshot, CreditLineSnapshot, DeskDecisionRecord, LedgerSnapshot } from "@/lib/server/ledger";
import { DESK_AGENT_ID, PRIMARY_LINE_ID, USANCE_ADDRESS } from "@/lib/config";
import { connectBrowserWallet } from "@/lib/client/wallet";
import { ArcGauge } from "@/components/desk/ArcGauge";
import { DiscountCliffSlider } from "@/components/desk/DiscountCliffSlider";
import { Button } from "@/components/ui/Button";
import { CopyHashButton } from "@/components/ui/CopyHashButton";
import { BytecodeBadge } from "@/components/ui/BytecodeBadge";
import {
  TxStepperDrawer,
  type SandboxScenarioKey,
  type StepperRunState,
} from "@/components/sandbox/TxStepperDrawer";
import { useToast } from "@/components/ui/ToastProvider";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatExpiryUtc(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} UTC`;
}

const STATIC_MANDATE_RULES = [
  { rule: "Lifetime Credit Cap", value: "5.0000 tUSD8", enforcement: "EIP-2612 permit + line.spent <= totalCap" },
  { rule: "Minimum Discount Floor", value: ">= 3.00% (max pay 97%)", enforcement: "Reverts DiscountBelowFloor on-chain" },
  { rule: "Per-Bill Face Cap", value: "0.1000 tUSD8", enforcement: "Reverts ExceedsMaxBillFace" },
  { rule: "Max Active Exposure / Debtor", value: "0.2000 tUSD8", enforcement: "Tracks live lineDebtorExposure[lineId][debtor]" },
  { rule: "Mandate Session Expiry", value: "30 days", enforcement: "Reverts LineExpired after expiry timestamp" },
  { rule: "Debtor Allowlist Gate", value: "Required (ON)", enforcement: "Treasury explicitly approves each debtor" },
  { rule: "Zero-Dishonor Credit Check", value: "Required (ON)", enforcement: "Checks address + ERC-8004 owner dishonor counts" },
  { rule: "NFT Custody Routing", value: "Strictly to Treasury", enforcement: "ERC-721 transfers directly to line.treasury" },
];

export default function FactoringDeskPage() {
  const { pushToast } = useToast();
  const [line, setLine] = useState<CreditLineSnapshot | null>(null);
  const [bills, setBills] = useState<BillSnapshot[]>([]);
  const [decisions, setDecisions] = useState<DeskDecisionRecord[]>([]);
  const [connectedWallet, setConnectedWallet] = useState<Address | null>(null);
  const [sandboxReady, setSandboxReady] = useState(false);
  const [nowSec, setNowSec] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyRevoke, setBusyRevoke] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: "ok" | "err"; text: string; url?: string } | null>(null);
  const [drawer, setDrawer] = useState<StepperRunState>({
    open: false,
    scenario: null,
    running: false,
    steps: [],
  });
  const [lastProof, setLastProof] = useState<{
    billId?: string;
    refusalReason?: string;
    revertedHash?: string;
    revertedUrl?: string;
  } | null>(null);

  const load = useCallback(async (fresh = false) => {
    try {
      const res = await fetch(fresh ? "/api/ledger?fresh=1" : "/api/ledger", { cache: "no-store" });
      if (res.ok) {
        const json: LedgerSnapshot = await res.json();
        setLine(json.primaryLine);
        setBills(json.bills ?? []);
        setDecisions(json.recentDeskDecisions ?? []);
        setSandboxReady(json.capabilities.sandboxEnabled);
        setNowSec(json.blockTimestamp);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    if (typeof window === "undefined") return;
    const eth = (window as unknown as { ethereum?: { request: (a: { method: string }) => Promise<string[]> } })
      .ethereum;
    if (!eth) return;
    eth
      .request({ method: "eth_accounts" })
      .then((accs) => {
        if (accs?.[0]) setConnectedWallet(accs[0] as Address);
      })
      .catch(() => {});
  }, [load]);

  const runInjectionStream = useCallback(
    async (scenario: SandboxScenarioKey = "prompt_injection") => {
      setStatusMsg(null);
      setDrawer({
        open: true,
        scenario,
        running: true,
        steps: [
          { key: "draw", label: "Draw bill with injected memo", status: "pending" },
          { key: "list", label: "List at 100% face (0% discount)", status: "pending" },
          { key: "revertedBuy", label: "Hijacked Desk calls buyWithLine", status: "pending" },
          { key: "delist", label: "Delist test bill cleanly", status: "pending" },
        ],
      });

      try {
        const res = await fetch("/api/sandbox/stream", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ scenario }),
        });
        if (!res.ok || !res.body) {
          const errJson = await res.json().catch(() => ({ error: "Mandate test stream failed." }));
          throw new Error(errJson.error || "Mandate test failed.");
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let revertedHash: string | undefined;
        let revertedUrl: string | undefined;

        const processLine = (raw: string) => {
          const ln = raw.trim();
          if (!ln) return;
          const ev = JSON.parse(ln);
          if (ev.type === "step:start") {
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
            if (ev.key === "revertedBuy") {
              revertedHash = ev.hash;
              revertedUrl = ev.url;
            }
            setDrawer((prev) => ({
              ...prev,
              steps: prev.steps.map((s) =>
                s.key === ev.key
                  ? {
                      ...s,
                      status: ev.expectedRevert ? "reverted_expected" : "confirmed",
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
              refusalReason: ev.refusalReason,
              summary: ev.summary,
            }));
            setLastProof({
              billId: ev.billId,
              refusalReason: ev.refusalReason,
              revertedHash,
              revertedUrl,
            });
            pushToast("Reverted DiscountBelowFloor proof confirmed", "success");
          } else if (ev.type === "error") {
            setDrawer((prev) => ({
              ...prev,
              running: false,
              error: ev.message || "Mandate test failed.",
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
          for (const ln of lines) processLine(ln);
        }
        if (buffer.trim()) processLine(buffer);
        await load(true);
      } catch (err) {
        setDrawer((prev) => ({
          ...prev,
          running: false,
          error: toPlainError(err),
          steps: prev.steps.map((s) => (s.status === "sending" ? { ...s, status: "error" } : s)),
        }));
      }
    },
    [load, pushToast],
  );

  async function handleRevokeLine() {
    if (!line) return;
    setBusyRevoke(true);
    setStatusMsg(null);
    try {
      const { client, address } = await connectBrowserWallet();
      const hash = await client.writeContract({
        account: address,
        chain: client.chain,
        address: USANCE_ADDRESS,
        abi: usanceBillsAbi,
        functionName: "revokeLine",
        args: [BigInt(line.lineId)],
        type: "legacy",
        gasPrice: 1_000_000_000n,
      });
      setStatusMsg({ kind: "ok", text: "Credit line revoked in 1 transaction.", url: txUrl(hash) });
      setTimeout(() => load(true), 2500);
    } catch (err) {
      setStatusMsg({ kind: "err", text: toPlainError(err) });
    } finally {
      setBusyRevoke(false);
    }
  }

  const capBig = line ? BigInt(line.totalCap) : 0n;
  const spentBig = line ? BigInt(line.spent) : 0n;
  const spentPct = capBig > 0n ? Math.min(100, Number((spentBig * 1000n) / capBig) / 10) : 0;

  const maxExposureBig = line ? BigInt(line.maxDebtorExposure) : 200_000n;
  const activeLineExposure = bills
    .filter((b) => b.status === 1 && b.activeLineId === (line?.lineId ?? PRIMARY_LINE_ID.toString()))
    .reduce((acc, b) => acc + BigInt(b.face), 0n);
  const exposurePct =
    maxExposureBig > 0n ? Math.min(100, Number((activeLineExposure * 1000n) / maxExposureBig) / 10) : 0;

  const isTreasuryConnected = Boolean(
    line && connectedWallet && connectedWallet.toLowerCase() === line.treasury.toLowerCase(),
  );

  return (
    <div>
      {/* Sovereign Vault Emerald Sub-Header */}
      <section className="border-b-2 border-[#e6c77e]/45 bg-[#06322A] text-vault-text">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-[#083e33] px-3 py-1 font-mono text-[11px] text-[#cbe8dc]">
              <IdentificationBadge size={14} weight="duotone" className="text-vault-mint" />
              Autonomous Desk Agent ERC-8004 #{DESK_AGENT_ID.toString()} · Credit Line #{PRIMARY_LINE_ID.toString()}
            </span>
            <BytecodeBadge variant="header" />
          </div>
          <h1 className="mt-3 font-display text-3xl font-extrabold tracking-[-0.025em] text-white sm:text-4xl">
            Factoring Desk &amp; On-Chain Risk Controls
          </h1>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-vault-muted">
            The treasury authorizes a bounded EIP-2612 permit credit line with an explicit session expiry. The Desk
            Agent evaluates eight deterministic underwriting rules and can only buy bills signed by treasury-approved
            debtors at or below the discount floor. Every purchased ERC-721 bill routes directly to the treasury.
          </p>
        </div>
      </section>

      {/* Risk Cockpit Workspace */}
      <div className="mx-auto grid max-w-6xl gap-6 px-4 pt-8 sm:px-6 lg:grid-cols-12 lg:px-8">
        {/* Left: Double-Bezel Active Mandate + Arc Gauges + Cliff Slider + Decisions */}
        <section className="bezel-shell min-w-0 lg:col-span-7">
          <div className="bezel-core space-y-6 p-5 sm:p-6">
            {loading ? (
              <p className="text-sm text-muted">Reading live Credit Line #{PRIMARY_LINE_ID.toString()} from Aevum 44005...</p>
            ) : line ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-4">
                  <div className="min-w-0">
                    <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-ink">
                      Credit-Line Telemetry &amp; Mandate Bounds
                    </h2>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-xs text-muted">
                      <span>Desk Key {shortAddress(line.agent)}</span>
                      <CopyHashButton value={line.agent} label="Desk agent address copied" />
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11px] font-bold uppercase ${
                      line.revoked
                        ? "border-[#ecc0ba] bg-pastel-redBg text-pastel-redInk"
                        : "border-[#b2decb] bg-pastel-greenBg text-pastel-greenInk"
                    }`}
                  >
                    <SealCheck size={14} weight="duotone" />
                    {line.revoked ? "Revoked" : "Mandate Active"}
                  </span>
                </div>

                {/* Live Arc Gauges */}
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <ArcGauge
                    label="Lifetime Cap Used"
                    pct={spentPct}
                    detail={`${formatUsd8(spentBig, 4)} / ${formatUsd8(capBig, 2)} tUSD8`}
                    accent="emerald"
                  />
                  <ArcGauge
                    label="Live Debtor Exposure"
                    pct={exposurePct}
                    detail={`${formatUsd8(activeLineExposure, 4)} / ${formatUsd8(maxExposureBig, 2)} tUSD8`}
                    accent="cobalt"
                  />
                </div>

                {/* Interactive Ask-Price Floor Cliff Simulator */}
                <DiscountCliffSlider minDiscountBps={line.minDiscountBps} />

                {/* Mandate Parameters */}
                <dl className="grid gap-x-6 gap-y-3 border-t border-hairline pt-4 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-muted">Treasury (Funds + Receives NFTs)</dt>
                    <dd className="mt-0.5 flex items-center gap-1 font-mono font-medium text-ink">
                      <a
                        href={addressUrl(line.treasury)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-brand-cobalt underline underline-offset-4"
                      >
                        {shortAddress(line.treasury, 10, 6)}
                      </a>
                      <CopyHashButton value={line.treasury} label="Treasury address copied" />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Treasury Live tUSD8 Balance</dt>
                    <dd className="mt-0.5 font-mono font-semibold tabular-nums text-ink">
                      {formatUsd8(BigInt(line.treasuryBalance), 4)} tUSD8
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Minimum Discount Floor</dt>
                    <dd className="mt-0.5 font-mono font-semibold text-ink">
                      {(line.minDiscountBps / 100).toFixed(2)}% (max pay{" "}
                      {((10_000 - line.minDiscountBps) / 100).toFixed(0)}%)
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Per-Bill Face Cap</dt>
                    <dd className="mt-0.5 font-mono font-semibold text-ink">
                      {formatUsd8(BigInt(line.maxBillFace), 4)} tUSD8
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Max Active Exposure / Debtor</dt>
                    <dd className="mt-0.5 font-mono font-semibold text-ink">
                      {formatUsd8(BigInt(line.maxDebtorExposure), 4)} tUSD8
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Mandate Session Expiry</dt>
                    <dd className="mt-0.5 font-mono font-semibold text-ink">{formatExpiryUtc(line.expiry)}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-muted">Debtor Allowlist &amp; Dishonor Gate</dt>
                    <dd className="mt-0.5 font-mono font-medium text-ink">
                      {line.requireDebtorAllowlist ? "Allowlist ON" : "Allowlist OFF"} ·{" "}
                      {line.requireZeroDishonor ? "Zero-Dishonor ON" : "Zero-Dishonor OFF"} · Max term{" "}
                      {Math.round(line.maxTerm / 3600)}h
                    </dd>
                  </div>
                </dl>

                {/* Stated Worst-Case Loss Bound */}
                <div className="rounded-xl border border-hairline bg-elevated p-4 text-xs text-muted">
                  <p className="font-display text-sm font-bold text-ink">Stated Worst-Case Loss Bound</p>
                  <p className="mt-1 leading-relaxed">
                    Lifetime purchase cap is{" "}
                    <strong className="font-mono text-ink">{formatUsd8(capBig, 2)} tUSD8</strong>, and active exposure
                    per approved debtor is capped at{" "}
                    <strong className="font-mono text-ink">{formatUsd8(BigInt(line.maxDebtorExposure), 2)} tUSD8</strong>{" "}
                    face at any moment. A compromised agent key can only buy bills signed by treasury-approved debtors
                    at or below the {(line.minDiscountBps / 100).toFixed(2)}% discount floor, with every ERC-721 routed
                    directly to the treasury. A default blocks that debtor once{" "}
                    <code className="font-mono text-ink">dishonor()</code> records it: immediately for a voided
                    authorization, or after <code className="font-mono text-ink">payBy</code> for a protested
                    non-payment.
                  </p>
                </div>

                {/* Role-Gated 1-Tx Kill Switch */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
                  <div className="min-w-0 text-xs text-muted">
                    <p className="font-medium text-ink">Treasury Emergency Kill Switch</p>
                    <p className="mt-0.5 font-mono text-[11px]">
                      {isTreasuryConnected
                        ? `Treasury connected · Auto-expires ${formatExpiryUtc(line.expiry)}`
                        : `Only Treasury (${shortAddress(line.treasury)}) can revoke · Auto-expires ${formatExpiryUtc(line.expiry)}`}
                    </p>
                  </div>
                  {isTreasuryConnected ? (
                    <Button
                      type="button"
                      variant="danger-outline"
                      size="sm"
                      disabled={busyRevoke || line.revoked}
                      loading={busyRevoke}
                      loadingLabel="Revoking..."
                      leadingIcon={<WarningOctagon size={14} weight="duotone" />}
                      onClick={handleRevokeLine}
                    >
                      {line.revoked ? "Line Revoked" : "1-Tx Kill Switch (Revoke Line)"}
                    </Button>
                  ) : (
                    <span className="rounded-full border border-hairline bg-elevated px-3 py-1 font-mono text-[10.5px] font-semibold text-muted">
                      Role-gated to Treasury
                    </span>
                  )}
                </div>

                {statusMsg && (
                  <div
                    className={`rounded-xl border px-4 py-3 text-xs ${
                      statusMsg.kind === "ok"
                        ? "border-[#b2decb] bg-pastel-greenBg text-pastel-greenInk"
                        : "border-[#ecc0ba] bg-pastel-redBg text-pastel-redInk"
                    }`}
                  >
                    {statusMsg.text}{" "}
                    {statusMsg.url && (
                      <a href={statusMsg.url} target="_blank" rel="noreferrer" className="font-mono underline">
                        View on Explorer
                      </a>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-4">
                <h2 className="font-display text-xl font-bold text-ink">On-Chain Mandate Invariants</h2>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-hairline font-mono text-[10px] uppercase tracking-wider text-muted">
                        <th className="py-2 pr-3 font-medium">Mandate Rule</th>
                        <th className="py-2 pr-3 font-medium">Default Bound</th>
                        <th className="py-2 font-medium">EVM Enforcement</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline">
                      {STATIC_MANDATE_RULES.map((row) => (
                        <tr key={row.rule}>
                          <td className="py-2.5 pr-3 font-medium text-ink">{row.rule}</td>
                          <td className="py-2.5 pr-3 font-mono text-ink">{row.value}</td>
                          <td className="py-2.5 text-muted">{row.enforcement}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Right: Sticky Hijacked-Key Mandate Defense Tester + Verified On-Chain Decisions */}
        <aside className="min-w-0 space-y-6 lg:sticky lg:top-24 lg:col-span-5 lg:self-start">
          <section className="bezel-shell">
            <div className="bezel-core flex flex-col justify-between space-y-5 p-5 sm:p-6">
              <div className="space-y-4">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-[#c7d3f7] bg-[#e8eefd] px-3 py-1 font-mono text-[10.5px] font-bold uppercase tracking-wider text-brand-cobalt">
                  <ShieldWarning size={13} weight="duotone" />
                  Hijacked-Key Defense Proof
                </div>

                <h2 className="font-display text-2xl font-extrabold leading-tight tracking-[-0.02em] text-ink">
                  Even a compromised agent key cannot break the price floor
                </h2>

                <p className="text-xs leading-relaxed text-muted">
                  Simulates a hijacked Desk agent key (as if tricked by an adversarial invoice memo) calling{" "}
                  <code className="font-mono font-semibold text-ink">buyWithLine()</code> at 0% discount against the
                  live Aevum contract, broadcasting a real reverted transaction you can verify on Explorer.
                </p>

                <Button
                  type="button"
                  variant="primary-workspace"
                  size="lg"
                  disabled={!sandboxReady}
                  loading={drawer.running}
                  loadingLabel="Streaming live proof..."
                  trailingIcon={<Play size={13} weight="fill" />}
                  trailingCircle
                  onClick={() => runInjectionStream("prompt_injection")}
                  className="w-full"
                >
                  {sandboxReady ? "Run Live Hijacked-Key Mandate Test" : "Awaiting Live Deployment"}
                </Button>

                {lastProof && (
                  <div className="space-y-3 rounded-xl border border-[#ecc0ba] bg-[#fff8f7] p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                        Latest Live EVM Verdict
                      </span>
                      <span className="archival-stamp border-[#c2321f] bg-[#fceae8] text-[#b42716]">
                        REFUSED · DISCOUNT BELOW FLOOR
                      </span>
                    </div>
                    {lastProof.refusalReason && (
                      <p className="font-mono text-[11px] font-medium text-ink">{lastProof.refusalReason}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-3 pt-1 font-mono text-[11px]">
                      {lastProof.billId && (
                        <Link
                          href={`/bill/${lastProof.billId}`}
                          className="font-semibold text-brand-cobalt hover:underline"
                        >
                          Inspect Bill &rarr;
                        </Link>
                      )}
                      {lastProof.revertedUrl && lastProof.revertedHash && (
                        <a
                          href={lastProof.revertedUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-[#b42716] hover:underline"
                        >
                          Reverted Tx {lastProof.revertedHash.slice(0, 10)}...
                          <ArrowUpRight size={11} weight="bold" />
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="border-t border-hairline pt-4 text-[11.5px] leading-relaxed text-muted">
                Note: The Desk Agent is deterministic and rule-based (no LLM calls in the signing loop); on serverless
                deployments it runs on-demand via API requests rather than as an always-on daemon.
              </div>
            </div>
          </section>

          {decisions.length > 0 && (
            <section className="bezel-shell">
              <div className="bezel-core space-y-3 p-5">
                <p className="font-mono text-[10.5px] font-semibold uppercase tracking-widest text-muted">
                  Recent On-Chain Desk Decisions (Explorer Proofs)
                </p>
                <ul className="divide-y divide-hairline overflow-hidden rounded-xl border border-hairline bg-elevated text-xs">
                  {decisions.map((d) => (
                    <li
                      key={`${d.kind}-${d.txHash}`}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                              d.kind === "APPROVED"
                                ? "border-[#b2decb] bg-pastel-greenBg text-pastel-greenInk"
                                : "border-[#ecc0ba] bg-pastel-redBg text-pastel-redInk"
                            }`}
                          >
                            {d.kind}
                          </span>
                          <span className="font-semibold text-ink">{d.label}</span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted">{d.detail}</p>
                      </div>
                      <div className="flex items-center gap-1 font-mono text-[11px]">
                        <a
                          href={txUrl(d.txHash)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 font-semibold text-brand-cobalt hover:underline"
                        >
                          {d.txHash.slice(0, 10)}...
                          <ArrowUpRight size={11} weight="bold" />
                        </a>
                        <CopyHashButton value={d.txHash} label="Decision tx hash copied" />
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}
        </aside>
      </div>

      <TxStepperDrawer
        state={drawer}
        nowSec={nowSec}
        onClose={() => setDrawer((prev) => ({ ...prev, open: false }))}
        onRunAgain={(sc) => runInjectionStream(sc)}
      />
    </div>
  );
}
