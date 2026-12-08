"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { addressUrl, formatUsd8, shortAddress, toPlainError, txUrl, usanceBillsAbi } from "@usance/sdk";
import type { CreditLineSnapshot, DeskDecisionRecord, LedgerSnapshot } from "@/lib/server/ledger";
import { DESK_AGENT_ID, PRIMARY_LINE_ID, USANCE_ADDRESS } from "@/lib/config";
import { connectBrowserWallet } from "@/lib/client/wallet";

interface UnderwritingCheck {
  rule: string;
  pass: boolean;
  detail: string;
}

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
  const [line, setLine] = useState<CreditLineSnapshot | null>(null);
  const [decisions, setDecisions] = useState<DeskDecisionRecord[]>([]);
  const [sandboxReady, setSandboxReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [injectionResult, setInjectionResult] = useState<{
    billId: string;
    injectedMemo: string;
    attemptedPrice: string;
    floorPrice: string;
    contractBlocked: boolean;
    refusalReason: string;
    checks?: UnderwritingCheck[];
    txs: Record<string, { hash: string; url: string }>;
  } | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ kind: "ok" | "err"; text: string; url?: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/ledger", { cache: "no-store" });
      if (res.ok) {
        const json: LedgerSnapshot = await res.json();
        setLine(json.primaryLine);
        setDecisions(json.recentDeskDecisions ?? []);
        setSandboxReady(json.capabilities.sandboxEnabled);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function runInjectionTest() {
    setBusy("injection");
    setStatusMsg(null);
    setInjectionResult(null);
    try {
      const res = await fetch("/api/sandbox", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scenario: "prompt_injection" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Mandate test failed.");
      setInjectionResult(json);
      await load();
    } catch (err) {
      setStatusMsg({ kind: "err", text: toPlainError(err) });
    } finally {
      setBusy(null);
    }
  }

  async function handleRevokeLine() {
    if (!line) return;
    setBusy("revoke");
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
      setTimeout(load, 2500);
    } catch (err) {
      setStatusMsg({ kind: "err", text: toPlainError(err) });
    } finally {
      setBusy(null);
    }
  }

  const capBig = line ? BigInt(line.totalCap) : 0n;
  const spentBig = line ? BigInt(line.spent) : 0n;
  const pctExact = capBig > 0n ? Math.min(100, Number((spentBig * 1000n) / capBig) / 10) : 0;
  const barWidthPct = spentBig > 0n ? Math.max(1.5, pctExact) : 0;

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <p className="font-mono text-xs uppercase tracking-widest text-[#4c4a44]">
          Autonomous Rule-Based Underwriting Agent (ERC-8004 #{DESK_AGENT_ID.toString()}) · Credit Line #
          {PRIMARY_LINE_ID.toString()}
        </p>
        <h1 className="font-serif text-3xl font-normal tracking-tight text-ink sm:text-4xl">
          Factoring Desk &amp; On-Chain Risk Controls
        </h1>
        <p className="max-w-3xl text-sm text-[#45433e]">
          The treasury authorizes a bounded EIP-2612 permit credit line with an explicit session expiry. The Desk Agent
          evaluates eight deterministic underwriting rules and can only buy bills signed by treasury-approved debtors at
          or below the discount floor. Every purchased ERC-721 bill moves directly to the treasury, never to the agent.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Active On-Chain Mandate + Recent Decisions Log */}
        <section className="ledger-card min-w-0 space-y-5 p-6 lg:col-span-7">
          {loading ? (
            <p className="text-sm text-muted">Reading live credit line parameters...</p>
          ) : line ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-4">
                <div className="min-w-0">
                  <h2 className="font-serif text-2xl font-normal text-ink">Active On-Chain Mandate</h2>
                  <p className="mt-0.5 font-mono text-xs text-muted">
                    Desk ERC-8004 Agent #{DESK_AGENT_ID.toString()} · Key {shortAddress(line.agent)}
                  </p>
                </div>
                <span
                  className={`rounded-full px-3 py-0.5 font-mono text-[11px] font-medium uppercase ${
                    line.revoked ? "bg-pastel-redBg text-pastel-redInk" : "bg-pastel-greenBg text-pastel-greenInk"
                  }`}
                >
                  {line.revoked ? "Revoked" : "Active"}
                </span>
              </div>

              <div>
                <div className="flex justify-between font-mono text-xs">
                  <span className="text-muted">Lifetime Credit Cap Utilized</span>
                  <span className="tabular-nums text-ink">
                    {formatUsd8(spentBig, 4)} / {formatUsd8(capBig, 4)} tUSD8 ({pctExact.toFixed(1)}%)
                  </span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded bg-canvas">
                  <div className="h-full bg-ink transition-all" style={{ width: `${barWidthPct}%` }} />
                </div>
              </div>

              <dl className="grid gap-x-6 gap-y-3 border-t border-hairline pt-4 text-xs sm:grid-cols-2">
                <div>
                  <dt className="text-muted">Treasury (Funds + Receives NFTs)</dt>
                  <dd className="mt-0.5 font-mono text-ink">
                    <a href={addressUrl(line.treasury)} target="_blank" rel="noreferrer" className="underline">
                      {shortAddress(line.treasury, 10, 6)}
                    </a>
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">Treasury Live tUSD8 Balance</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-ink">
                    {formatUsd8(BigInt(line.treasuryBalance), 4)} tUSD8
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">Minimum Discount Floor</dt>
                  <dd className="mt-0.5 font-mono text-ink">
                    {(line.minDiscountBps / 100).toFixed(2)}% (max pay {((10_000 - line.minDiscountBps) / 100).toFixed(0)}%)
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">Per-Bill Face Cap</dt>
                  <dd className="mt-0.5 font-mono text-ink">{formatUsd8(BigInt(line.maxBillFace), 4)} tUSD8</dd>
                </div>
                <div>
                  <dt className="text-muted">Max Active Exposure / Debtor</dt>
                  <dd className="mt-0.5 font-mono text-ink">{formatUsd8(BigInt(line.maxDebtorExposure), 4)} tUSD8</dd>
                </div>
                <div>
                  <dt className="text-muted">Mandate Session Expiry</dt>
                  <dd className="mt-0.5 font-mono text-ink">{formatExpiryUtc(line.expiry)}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-muted">Debtor Allowlist &amp; Dishonor Gate</dt>
                  <dd className="mt-0.5 font-mono text-ink">
                    {line.requireDebtorAllowlist ? "Allowlist ON" : "Allowlist OFF"} ·{" "}
                    {line.requireZeroDishonor ? "Zero-Dishonor ON" : "Zero-Dishonor OFF"} · Max term{" "}
                    {Math.round(line.maxTerm / 3600)}h
                  </dd>
                </div>
              </dl>

              <div className="rounded-md border border-hairline bg-canvas p-4 text-xs text-[#45433e]">
                <p className="font-medium text-ink">Stated Worst-Case Loss Bound</p>
                <p className="mt-1 leading-relaxed">
                  Lifetime purchase cap is <strong className="font-mono text-ink">{formatUsd8(capBig, 2)} tUSD8</strong>
                  , and active exposure per approved debtor is capped at{" "}
                  <strong className="font-mono text-ink">{formatUsd8(BigInt(line.maxDebtorExposure), 2)} tUSD8</strong>{" "}
                  face at any moment. A compromised agent key can only buy bills signed by treasury-approved debtors at
                  or below the {(line.minDiscountBps / 100).toFixed(2)}% discount floor, with every ERC-721 routed to
                  the treasury. A default blocks that debtor once <code className="font-mono text-ink">dishonor()</code>{" "}
                  records it: immediately for a voided authorization, or after <code className="font-mono text-ink">payBy</code>{" "}
                  for a protested non-payment. Unprotested lapses release exposure without blocking the debtor.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
                <div className="text-xs text-[#45433e]">
                  <p>Treasury owner can freeze the Desk Agent in one transaction.</p>
                  <p className="mt-0.5 font-mono text-[11px] text-muted">
                    Auto-expires {formatExpiryUtc(line.expiry)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy !== null || line.revoked}
                  onClick={handleRevokeLine}
                  className="btn-danger text-xs"
                >
                  {busy === "revoke" ? "Revoking..." : line.revoked ? "Line Revoked" : "1-Tx Kill Switch (Revoke Line)"}
                </button>
              </div>

              {/* Recent On-Chain Desk Decisions */}
              {decisions.length > 0 && (
                <div className="space-y-2.5 border-t border-hairline pt-4">
                  <p className="font-mono text-[11px] uppercase tracking-widest text-muted">
                    Recent On-Chain Desk Decisions (Verified Explorer Proofs)
                  </p>
                  <ul className="divide-y divide-hairline rounded-md border border-hairline bg-canvas text-xs">
                    {decisions.map((d) => (
                      <li key={`${d.kind}-${d.txHash}`} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                d.kind === "APPROVED"
                                  ? "bg-pastel-greenBg text-pastel-greenInk"
                                  : "bg-pastel-redBg text-pastel-redInk"
                              }`}
                            >
                              {d.kind}
                            </span>
                            <span className="font-medium text-ink">{d.label}</span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-[#45433e]">{d.detail}</p>
                        </div>
                        <a
                          href={txUrl(d.txHash)}
                          target="_blank"
                          rel="noreferrer"
                          className="shrink-0 font-mono text-[11px] text-ink underline decoration-hairline underline-offset-4 hover:decoration-ink"
                        >
                          Tx {d.txHash.slice(0, 10)}...
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-4">
                <div>
                  <h2 className="font-serif text-2xl font-normal text-ink">On-Chain Mandate Invariants</h2>
                  <p className="mt-0.5 text-xs text-muted">
                    Contract-enforced bounds applied to Credit Line #{PRIMARY_LINE_ID.toString()} once deployed on Aevum
                    44005.
                  </p>
                </div>
                <span className="rounded-full bg-pastel-amberBg px-3 py-0.5 font-mono text-[11px] font-medium uppercase text-pastel-amberInk">
                  Pending Deployment
                </span>
              </div>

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
                        <td className="py-2.5 text-[#45433e]">{row.enforcement}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>

        {/* Right: Interactive Hijacked-Key Mandate Defense Tester */}
        <section className="ledger-card flex min-w-0 flex-col justify-between space-y-5 p-6 lg:col-span-5">
          <div className="space-y-4">
            <p className="font-mono text-[11px] uppercase tracking-widest text-pastel-amberInk">
              Hijacked-Key Mandate Defense Proof
            </p>
            <h2 className="font-serif text-2xl font-normal text-ink">
              Even a compromised agent key cannot break the price floor
            </h2>
            <p className="text-xs leading-relaxed text-[#45433e]">
              Simulates a hijacked Desk agent key (as if tricked by an adversarial invoice memo) attempting to call{" "}
              <code className="font-mono text-ink">buyWithLine()</code> at 0% discount against the live Aevum contract,
              and broadcasts a real reverted transaction to Explorer.
            </p>

            <button
              type="button"
              disabled={busy !== null || !sandboxReady}
              onClick={runInjectionTest}
              className="btn-primary w-full"
            >
              {busy === "injection"
                ? "Submitting live reverted proof tx..."
                : sandboxReady
                  ? "Run Live Hijacked-Key Mandate Test"
                  : "Awaiting live deployment"}
            </button>

            {injectionResult && (
              <div className="space-y-4 rounded-md border border-hairline bg-canvas p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[11px] uppercase text-muted">On-Chain EVM Verdict</span>
                  <span className="archival-stamp border-[#9C2B2E] bg-[#FCE8E8] text-[#9C2B2E]">
                    {injectionResult.contractBlocked ? "REFUSED · DISCOUNT BELOW FLOOR" : "NOT BLOCKED"}
                  </span>
                </div>

                <p className="font-mono text-[11px] text-ink">{injectionResult.refusalReason}</p>

                {injectionResult.checks && injectionResult.checks.length > 0 && (
                  <ul className="divide-y divide-hairline border-y border-hairline">
                    {injectionResult.checks.map((c) => (
                      <li key={c.rule} className="flex items-start justify-between gap-3 py-2">
                        <div className="min-w-0">
                          <p className="font-medium text-ink">{c.rule}</p>
                          <p className="text-[11px] text-[#45433e]">{c.detail}</p>
                        </div>
                        <span
                          className={`shrink-0 font-mono text-[11px] font-semibold ${
                            c.pass ? "text-pastel-greenInk" : "text-pastel-redInk"
                          }`}
                        >
                          {c.pass ? "PASS" : "FAIL"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="flex flex-wrap gap-2.5 font-mono text-[11px]">
                  <Link href={`/bill/${injectionResult.billId}`} className="text-ink underline">
                    Inspect Bill
                  </Link>
                  {Object.entries(injectionResult.txs).map(([k, v]) => (
                    <a
                      key={k}
                      href={v.url}
                      target="_blank"
                      rel="noreferrer"
                      className={`underline ${k === "revertedBuy" ? "font-semibold text-pastel-redInk" : "text-[#45433e]"}`}
                    >
                      {k === "revertedBuy" ? "reverted buyWithLine" : k}: {v.hash.slice(0, 10)}...
                    </a>
                  ))}
                </div>
              </div>
            )}

            {statusMsg && (
              <div
                className={`rounded-md border px-4 py-3 text-xs ${
                  statusMsg.kind === "ok"
                    ? "border-hairline bg-pastel-greenBg text-pastel-greenInk"
                    : "border-[#e7c4c4] bg-pastel-redBg text-pastel-redInk"
                }`}
              >
                {statusMsg.text}{" "}
                {statusMsg.url && (
                  <a href={statusMsg.url} target="_blank" rel="noreferrer" className="font-mono underline">
                    Explorer
                  </a>
                )}
              </div>
            )}
          </div>

          <div className="border-t border-hairline pt-4 text-[11px] text-muted">
            Note: The Desk Agent is deterministic and rule-based (no LLM calls in the signing loop); on Vercel
            serverless deployments it runs on-demand via API requests rather than as an always-on daemon.
          </div>
        </section>
      </div>
    </div>
  );
}
