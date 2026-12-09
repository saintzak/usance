"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  CircleNotch,
  IdentificationBadge,
  Play,
  SealCheck,
  ShieldWarning,
  WarningOctagon,
} from "@phosphor-icons/react";
import { addressUrl, formatUsd8, shortAddress, toPlainError, txUrl, usanceBillsAbi } from "@usance/sdk";
import type { CreditLineSnapshot, DeskDecisionRecord, LedgerSnapshot } from "@/lib/server/ledger";
import { DESK_AGENT_ID, PRIMARY_LINE_ID, USANCE_ADDRESS } from "@/lib/config";
import { connectBrowserWallet } from "@/lib/client/wallet";
import { useWallet, waitForClientReceipt } from "@/lib/client/WalletProvider";
import { useSandboxStream, type StreamDoneMeta } from "@/lib/client/useSandboxStream";
import type { SandboxStreamEvent } from "@/lib/client/streamParser";
import { ArcGauge } from "@/components/desk/ArcGauge";
import { DiscountCliffSlider } from "@/components/desk/DiscountCliffSlider";
import { Button } from "@/components/ui/Button";
import { CopyHashButton } from "@/components/ui/CopyHashButton";
import { BytecodeBadge } from "@/components/ui/BytecodeBadge";
import { TxStepperDrawer } from "@/components/sandbox/TxStepperDrawer";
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
  const { account: connectedWallet } = useWallet();
  const [line, setLine] = useState<CreditLineSnapshot | null>(null);
  const [decisions, setDecisions] = useState<DeskDecisionRecord[]>([]);
  const [sandboxReady, setSandboxReady] = useState(false);
  const [nowSec, setNowSec] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyRevoke, setBusyRevoke] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: "ok" | "err"; text: string; url?: string } | null>(null);
  const [lastProof, setLastProof] = useState<{
    billId?: string;
    refusalReason?: string;
    revertedHash?: string;
    revertedUrl?: string;
  } | null>(null);

  const clockAnchorRef = useRef({ baseTs: 0, fetchedAtMs: Date.now() });

  const load = useCallback(async (fresh = false) => {
    setLoadError(null);
    try {
      const res = await fetch(fresh ? "/api/ledger?fresh=1" : "/api/ledger", { cache: "no-store" });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({ error: "Unable to read Factoring Desk state." }));
        throw new Error(errJson.error || `Ledger API returned HTTP ${res.status}.`);
      }
      const json: LedgerSnapshot = await res.json();
      setLine(json.primaryLine);
      setDecisions(json.recentDeskDecisions ?? []);
      setSandboxReady(json.capabilities.sandboxEnabled);
      clockAnchorRef.current = { baseTs: json.blockTimestamp, fetchedAtMs: Date.now() };
      setNowSec(json.blockTimestamp);
    } catch (err) {
      setLoadError(toPlainError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const sync = () => {
      if (clockAnchorRef.current.baseTs <= 0) return;
      const elapsed = Math.max(0, Math.floor((Date.now() - clockAnchorRef.current.fetchedAtMs) / 1000));
      setNowSec(clockAnchorRef.current.baseTs + elapsed);
    };
    const id = setInterval(sync, 1000);
    return () => clearInterval(id);
  }, []);

  const handleStreamDone = useCallback(
    (ev: SandboxStreamEvent, meta: StreamDoneMeta) => {
      setLastProof({
        billId: ev.billId,
        refusalReason: ev.refusalReason,
        revertedHash: meta.revertedHash,
        revertedUrl: meta.revertedUrl,
      });
      pushToast("Reverted DiscountBelowFloor proof confirmed", "success");
    },
    [pushToast],
  );

  const handleStreamComplete = useCallback(async () => {
    await load(true);
  }, [load]);

  const { drawer, runningLabel, runScenario, closeDrawer, reopenDrawer } = useSandboxStream({
    onDone: handleStreamDone,
    onComplete: handleStreamComplete,
  });

  async function handleRevokeLine() {
    if (!line) return;
    setBusyRevoke(true);
    setStatusMsg(null);
    try {
      const { client, address } = await connectBrowserWallet();
      if (address.toLowerCase() !== line.treasury.toLowerCase()) {
        throw new Error(
          `Connected wallet (${shortAddress(address)}) is not the Treasury (${shortAddress(line.treasury)}) for Credit Line #${line.lineId}.`,
        );
      }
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
      await waitForClientReceipt(hash, "revokeLine()");
      setStatusMsg({ kind: "ok", text: "Credit line revoked on-chain in 1 transaction.", url: txUrl(hash) });
      await load(true);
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
  const activeDebtorExposure = line?.sandboxDebtorExposure ? BigInt(line.sandboxDebtorExposure) : 0n;
  const exposurePct =
    maxExposureBig > 0n ? Math.min(100, Number((activeDebtorExposure * 1000n) / maxExposureBig) / 10) : 0;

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
            ) : loadError && !line ? (
              <div className="space-y-3 rounded-xl border border-[#ecc0ba] bg-pastel-redBg p-4 text-xs text-pastel-redInk">
                <p className="font-semibold">Unable to load live Credit Line #{PRIMARY_LINE_ID.toString()} from Aevum RPC.</p>
                <p>{loadError}</p>
                <Button type="button" variant="secondary-workspace" size="sm" onClick={() => load(true)}>
                  Retry RPC Sync
                </Button>
              </div>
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
                    detail={`${formatUsd8(activeDebtorExposure, 4)} / ${formatUsd8(maxExposureBig, 2)} tUSD8`}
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

                <div className="space-y-2">
                  <Button
                    type="button"
                    variant="primary-workspace"
                    size="lg"
                    disabled={!sandboxReady}
                    loading={drawer.running}
                    loadingLabel={runningLabel || "Streaming live proof..."}
                    trailingIcon={<Play size={13} weight="fill" />}
                    trailingCircle
                    onClick={() => {
                      setStatusMsg(null);
                      runScenario("prompt_injection");
                    }}
                    className="w-full"
                  >
                    {sandboxReady ? "Run Live Hijacked-Key Mandate Test" : "Awaiting Live Deployment"}
                  </Button>
                  {drawer.running && !drawer.open && (
                    <Button
                      type="button"
                      variant="secondary-workspace"
                      size="sm"
                      onClick={reopenDrawer}
                      leadingIcon={<CircleNotch size={13} weight="bold" className="animate-spin text-[#0f8a5f]" />}
                      className="w-full"
                    >
                      Reopen Live Stream Drawer
                    </Button>
                  )}
                </div>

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
        onClose={closeDrawer}
        onRunAgain={(sc) => runScenario(sc)}
      />
    </div>
  );
}
