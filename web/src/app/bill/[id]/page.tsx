"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  AEVUM_CHAIN_ID,
  TUSD8_ADDRESS,
  addressUrl,
  buildCancelTypedData,
  computeBuyNonce,
  computeDiscountBps,
  fiatTokenAbi,
  formatCountdown,
  formatUsd8,
  parseUsd8,
  receiveWithAuthorizationTypes,
  shortAddress,
  toPlainError,
  tusd8Domain,
  txUrl,
  usanceBillsAbi,
  type Address,
} from "@usance/sdk";
import { USANCE_ADDRESS, PRIMARY_LINE_ID } from "@/lib/config";
import type { BillSnapshot, BillTxHistory, CreditLineSnapshot, CreditRecordSnapshot } from "@/lib/server/ledger";
import { StatusBadge } from "@/components/StatusBadge";
import { connectBrowserWallet, signTypedDataWithWallet } from "@/lib/client/wallet";

interface BillDetailPayload {
  bill: BillSnapshot;
  txHistory?: BillTxHistory;
  debtorAddressRecord: CreditRecordSnapshot;
  debtorAgentRecord: CreditRecordSnapshot | null;
  debtorUsdBalance: string;
  debtorBlacklisted: boolean;
  blockTimestamp: number;
  primaryLine: CreditLineSnapshot | null;
}

interface DeskQuote {
  decision: "APPROVE" | "REFUSE";
  recommendedMaxPrice: string;
  txHash?: string;
  explorerUrl?: string;
  checks: { rule: string; pass: boolean; detail: string }[];
}

export default function BillDetailPage() {
  const params = useParams<{ id: string }>();
  const billId = params.id;

  const [detail, setDetail] = useState<BillDetailPayload | null>(null);
  const [connectedWallet, setConnectedWallet] = useState<Address | null>(null);
  const [nowSec, setNowSec] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string; txUrl?: string } | null>(null);
  const [quote, setQuote] = useState<DeskQuote | null>(null);
  const [askInput, setAskInput] = useState("0.0194");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/bill/${billId}`, { cache: "no-store" });
      if (res.ok) {
        const json: BillDetailPayload = await res.json();
        setDetail(json);
        setNowSec(json.blockTimestamp);
        const defaultAsk = (BigInt(json.bill.face) * 97n) / 100n;
        setAskInput(formatUsd8(defaultAsk, 4).replace(/,/g, ""));
      }
    } finally {
      setLoading(false);
    }
  }, [billId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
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
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNowSec((t) => (t > 0 ? t + 1 : t)), 1000);
    return () => clearInterval(id);
  }, []);

  async function runRelay(action: "settle" | "protest" | "dishonor") {
    setBusy(action);
    setMessage(null);
    try {
      const res = await fetch("/api/relay", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, billId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `Failed to ${action}.`);
      setMessage({ kind: "ok", text: `Executed ${action}() on Aevum Testnet.`, txUrl: json.explorerUrl });
      await load();
    } catch (err) {
      setMessage({ kind: "err", text: toPlainError(err) });
    } finally {
      setBusy(null);
    }
  }

  async function runKeeperSettleOrProtest() {
    setBusy("keeper");
    setMessage(null);
    try {
      const res = await fetch("/api/sandbox", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scenario: "settle_or_protest", billId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Keeper call failed.");
      setMessage({
        kind: "ok",
        text:
          json.outcome === "settled"
            ? "Bill settled on-chain! Full face value paid to current NFT holder."
            : json.note || "Formal protest recorded on-chain.",
        txUrl: json.explorerUrl,
      });
      await load();
    } catch (err) {
      setMessage({ kind: "err", text: toPlainError(err) });
    } finally {
      setBusy(null);
    }
  }

  async function runDesk(action: "quote" | "factor") {
    setBusy(`desk-${action}`);
    setMessage(null);
    try {
      const res = await fetch("/api/desk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, billId, lineId: PRIMARY_LINE_ID.toString() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Desk request failed.");
      setQuote(json);
      if (action === "factor" && json.txHash) {
        setMessage({
          kind: "ok",
          text: "Factoring Desk bought this bill into the Treasury.",
          txUrl: json.explorerUrl,
        });
        await load();
      }
    } catch (err) {
      setMessage({ kind: "err", text: toPlainError(err) });
    } finally {
      setBusy(null);
    }
  }

  async function handleOwnerList() {
    if (!detail) return;
    setBusy("list");
    setMessage(null);
    try {
      const { client, address } = await connectBrowserWallet();
      setConnectedWallet(address);
      const ask = parseUsd8(askInput);
      const expiry = detail.bill.dueAt - 5;
      const hash = await client.writeContract({
        account: address,
        chain: client.chain,
        address: USANCE_ADDRESS,
        abi: usanceBillsAbi,
        functionName: "list",
        args: [BigInt(billId), ask, expiry],
        type: "legacy",
        gasPrice: 1_000_000_000n,
      });
      setMessage({ kind: "ok", text: "Bill listed for factoring.", txUrl: txUrl(hash) });
      setTimeout(load, 2500);
    } catch (err) {
      setMessage({ kind: "err", text: toPlainError(err) });
    } finally {
      setBusy(null);
    }
  }

  async function handleGaslessDirectBuy() {
    if (!detail || !detail.bill.listing.active) return;
    setBusy("buy");
    setMessage(null);
    try {
      const { address } = await connectBrowserWallet();
      setConnectedWallet(address);
      const price = BigInt(detail.bill.listing.price);
      const version = BigInt(detail.bill.listing.version);
      const buyNonce = computeBuyNonce(AEVUM_CHAIN_ID, USANCE_ADDRESS, BigInt(billId), price, version, address);
      const validAfter = Math.max(0, nowSec - 30);
      const validBefore = nowSec + 1800;

      const buyerSig = await signTypedDataWithWallet(address, {
        domain: tusd8Domain(AEVUM_CHAIN_ID, TUSD8_ADDRESS),
        types: receiveWithAuthorizationTypes,
        primaryType: "ReceiveWithAuthorization",
        message: {
          from: address,
          to: USANCE_ADDRESS,
          value: price,
          validAfter: BigInt(validAfter),
          validBefore: BigInt(validBefore),
          nonce: buyNonce,
        },
      });

      const res = await fetch("/api/relay", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "buy",
          billId,
          expectedPrice: price.toString(),
          buyer: address,
          validAfter,
          validBefore,
          buyerSig,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Gasless buy failed.");
      setMessage({ kind: "ok", text: "Purchased bill gaslessly via EIP-3009.", txUrl: json.explorerUrl });
      await load();
    } catch (err) {
      setMessage({ kind: "err", text: toPlainError(err) });
    } finally {
      setBusy(null);
    }
  }

  async function handleDebtorCancel() {
    if (!detail) return;
    setBusy("cancel");
    setMessage(null);
    try {
      const { client, address } = await connectBrowserWallet();
      setConnectedWallet(address);
      const cancelTyped = buildCancelTypedData(AEVUM_CHAIN_ID, address as Address, detail.bill.nonceHex, TUSD8_ADDRESS);
      const sig = await signTypedDataWithWallet(address, {
        domain: cancelTyped.domain,
        types: cancelTyped.types,
        primaryType: cancelTyped.primaryType,
        message: cancelTyped.message,
      });
      const hash = await client.writeContract({
        account: address,
        chain: client.chain,
        address: TUSD8_ADDRESS,
        abi: fiatTokenAbi,
        functionName: "cancelAuthorization",
        args: [address, detail.bill.nonceHex, sig],
        type: "legacy",
        gasPrice: 1_000_000_000n,
      });
      setMessage({
        kind: "ok",
        text: "Authorization canceled on tUSD8. Anyone may now call Dishonor to stamp the bill permanently.",
        txUrl: txUrl(hash),
      });
      setTimeout(load, 2500);
    } catch (err) {
      setMessage({ kind: "err", text: toPlainError(err) });
    } finally {
      setBusy(null);
    }
  }

  if (loading) {
    return <div className="ledger-card p-8 text-sm text-muted">Loading bill dossier from Aevum 44005...</div>;
  }

  if (!detail) {
    return (
      <div className="ledger-card space-y-3 p-8">
        <p className="font-serif text-2xl text-ink">Bill not found</p>
        <Link href="/" className="btn-secondary">
          Back to Ledger
        </Link>
      </div>
    );
  }

  const { bill, txHistory, debtorAddressRecord, debtorAgentRecord, debtorUsdBalance, debtorBlacklisted } = detail;
  const face = BigInt(bill.face);
  const secsToDue = bill.dueAt - nowSec;
  const secsToPayBy = bill.payBy - nowSec;
  const isMatured = bill.status === 1 && nowSec > bill.dueAt && nowSec < bill.payBy;
  const isPastPayBy = bill.status === 1 && nowSec >= bill.payBy;
  const canDishonor = bill.status === 1 && (bill.authConsumed || isPastPayBy);
  const liveListed = bill.status === 1 && bill.listing.active && nowSec <= bill.listing.expiry && nowSec < bill.dueAt;
  const isFactoredActive = bill.status === 1 && bill.activeLineId !== "0";

  const isConnectedDebtor = Boolean(
    connectedWallet && connectedWallet.toLowerCase() === bill.debtor.toLowerCase(),
  );
  const isConnectedHolder = Boolean(
    connectedWallet && connectedWallet.toLowerCase() === bill.holder.toLowerCase(),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <Link href="/" className="hover:text-ink">
          &larr; Back to Ledger
        </Link>
        <span className="font-mono">Bill Nonce {bill.nonceHex.slice(0, 18)}...</span>
      </div>

      {/* Protest Alert Banner */}
      {bill.status === 1 && bill.protestedAt > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#e7c49a] bg-pastel-orangeBg px-5 py-4 text-sm text-pastel-orangeInk">
          <div>
            <p className="font-medium">Formal protest for non-payment recorded.</p>
            <p className="text-xs">
              Debtor may cure the shortfall and clear this bill by calling Settle before the pay-by deadline (
              {formatCountdown(secsToPayBy)} left).
            </p>
          </div>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => runRelay("settle")}
            className="btn-primary py-1.5 text-xs"
          >
            Settle Now to Clear
          </button>
        </div>
      )}

      {/* Main Bill Instrument Header */}
      <section className="ledger-card p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-hairline pb-6">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-widest text-muted">
              Negotiable EIP-3009 Trade Bill · ERC-721 Instrument
            </p>
            <h1 className="mt-2 font-serif text-4xl font-normal tabular-nums text-ink">
              {formatUsd8(face, 4)} <span className="text-xl text-muted">tUSD8</span>
            </h1>
            <p className="mt-1 font-mono text-xs text-muted">Invoice Hash: {bill.invoiceHash.slice(0, 22)}...</p>
          </div>
          <div className="flex flex-col items-end gap-2">
            {bill.status === 3 ? (
              <span className="archival-stamp border-[#9C2B2E] bg-[#FCE8E8] text-[#9C2B2E]">DISHONORED</span>
            ) : bill.status === 2 ? (
              <span className="archival-stamp border-[#2B5B30] bg-[#E8F4E8] text-[#2B5B30]">SETTLED · 100%</span>
            ) : bill.status === 4 ? (
              <span className="archival-stamp border-[#5E5C56] bg-[#EEEDE9] text-[#5E5C56]">LAPSED</span>
            ) : (
              <StatusBadge
                status={bill.status}
                listed={liveListed}
                protestedAt={bill.protestedAt}
                activeLineId={bill.activeLineId}
                pastDue={nowSec >= bill.dueAt}
              />
            )}
            <span className="font-mono text-xs tabular-nums text-muted">
              {bill.status === 1
                ? secsToDue > 0
                  ? `Matures in ${formatCountdown(secsToDue)}`
                  : secsToPayBy > 0
                    ? `Collectable now · ${formatCountdown(secsToPayBy)} grace left`
                    : "Grace window elapsed"
                : `Resolved at ${new Date(bill.resolvedAt * 1000).toISOString().replace("T", " ").slice(0, 19)} UTC`}
            </span>
          </div>
        </div>

        <div className="mt-6 grid gap-6 md:grid-cols-3">
          <div>
            <p className="text-xs font-medium text-muted">Debtor (Promisor)</p>
            <a
              href={addressUrl(bill.debtor)}
              target="_blank"
              rel="noreferrer"
              className="mt-1 block font-mono text-xs text-ink underline decoration-hairline underline-offset-4"
            >
              {shortAddress(bill.debtor, 10, 6)}
            </a>
            <p className="mt-1 font-mono text-[11px] text-muted">
              Live balance: {formatUsd8(BigInt(debtorUsdBalance), 4)} tUSD8
              {debtorBlacklisted ? " · BLACKLISTED" : ""}
            </p>
            {bill.agentVerified && (
              <span className="mt-1.5 inline-block rounded-full bg-pastel-greenBg px-2 py-0.5 font-mono text-[10px] text-pastel-greenInk">
                ERC-8004 Verified #{bill.debtorAgentId}
              </span>
            )}
          </div>

          <div>
            <p className="text-xs font-medium text-muted">Original Supplier</p>
            <a
              href={addressUrl(bill.supplier)}
              target="_blank"
              rel="noreferrer"
              className="mt-1 block font-mono text-xs text-ink underline decoration-hairline underline-offset-4"
            >
              {shortAddress(bill.supplier, 10, 6)}
            </a>
            <p className="mt-1 text-[11px] text-muted">Initial ERC-721 recipient bound in bill nonce.</p>
          </div>

          <div>
            <p className="text-xs font-medium text-muted">Current Bill Holder (Payee at Maturity)</p>
            <a
              href={addressUrl(bill.holder)}
              target="_blank"
              rel="noreferrer"
              className="mt-1 block font-mono text-xs text-ink underline decoration-hairline underline-offset-4"
            >
              {shortAddress(bill.holder, 10, 6)}
            </a>
            <p className="mt-1 font-mono text-[11px] text-muted">
              {bill.activeLineId !== "0"
                ? `Held by Treasury via Credit Line #${bill.activeLineId}`
                : liveListed
                  ? `Listed at ${formatUsd8(BigInt(bill.listing.price), 4)} tUSD8 (${(
                      computeDiscountBps(face, BigInt(bill.listing.price)) / 100
                    ).toFixed(2)}% discount)`
                  : "Held off-market"}
            </p>
          </div>
        </div>

        {/* Permissionless Settlement / Protest / Dishonor / Role-Gated Action Bar */}
        {bill.status === 1 && (
          <div className="mt-6 flex flex-wrap items-center gap-2.5 border-t border-hairline pt-6">
            {isMatured && !bill.authConsumed && (
              <>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={runKeeperSettleOrProtest}
                  className="btn-primary"
                >
                  {busy === "keeper" ? "Executing..." : "Run Settle (Auto-Protest Fallback)"}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => runRelay("protest")}
                  className="btn-secondary"
                >
                  {busy === "protest" ? "Protesting..." : "File Formal Protest"}
                </button>
              </>
            )}

            {canDishonor && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => runRelay("dishonor")}
                className="btn-danger"
              >
                {busy === "dishonor"
                  ? "Finalizing..."
                  : bill.authConsumed || bill.protestedAt > 0
                    ? "Stamp DISHONORED On-Chain"
                    : "Finalize as Neutral LAPSED"}
              </button>
            )}

            {secsToDue > 0 && !bill.authConsumed && !isFactoredActive && (
              <>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => runDesk("quote")}
                  className="btn-secondary"
                >
                  {busy === "desk-quote" ? "Evaluating..." : "Get Desk Underwriting Quote"}
                </button>
                {liveListed && (
                  <>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => runDesk("factor")}
                      className="btn-primary"
                    >
                      {busy === "desk-factor" ? "Factoring..." : "Factor via Desk"}
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={handleGaslessDirectBuy}
                      className="btn-secondary"
                    >
                      {busy === "buy" ? "Buying..." : "Buy Directly (Gasless EIP-3009)"}
                    </button>
                  </>
                )}
              </>
            )}

            {secsToDue > 0 && !bill.authConsumed && isFactoredActive && (
              <p className="text-xs text-[#45433e]">
                Already factored into Credit Line #{bill.activeLineId}. Permissionless{" "}
                <code className="font-mono text-ink">settle()</code> unlocks automatically at maturity (
                {formatCountdown(secsToDue)}).
              </p>
            )}

            {secsToDue > 0 && !bill.authConsumed && isConnectedDebtor ? (
              <button
                type="button"
                disabled={busy !== null}
                onClick={handleDebtorCancel}
                className="btn-danger ml-auto"
              >
                {busy === "cancel" ? "Canceling..." : "Debtor: Void Authorization"}
              </button>
            ) : secsToDue > 0 && !bill.authConsumed ? (
              <span className="ml-auto font-mono text-[11px] text-muted">
                Only the debtor&apos;s wallet ({shortAddress(bill.debtor)}) can void this authorization.
              </span>
            ) : null}
          </div>
        )}

        {message && (
          <div
            role="status"
            className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-md border px-4 py-3 text-xs ${
              message.kind === "ok"
                ? "border-hairline bg-pastel-greenBg text-pastel-greenInk"
                : "border-[#e7c4c4] bg-pastel-redBg text-pastel-redInk"
            }`}
          >
            <span>{message.text}</span>
            {message.txUrl && (
              <a href={message.txUrl} target="_blank" rel="noreferrer" className="font-mono underline">
                View on Aevum Explorer
              </a>
            )}
          </div>
        )}
      </section>

      {/* Credit Record + Resolution / Factoring Proof Dossier */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="ledger-card min-w-0 space-y-4 p-6 lg:col-span-6">
          <p className="font-mono text-[11px] uppercase tracking-widest text-muted">On-Chain Debtor Credit Record</p>
          <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
            <div className="rounded-md border border-hairline bg-canvas p-3">
              <p className="text-muted">Honored</p>
              <p className="mt-1 font-mono text-lg font-medium text-pastel-greenInk">
                {debtorAddressRecord.settledCount}
              </p>
            </div>
            <div className="rounded-md border border-hairline bg-canvas p-3">
              <p className="text-muted">Dishonored</p>
              <p className="mt-1 font-mono text-lg font-medium text-pastel-redInk">
                {debtorAddressRecord.dishonoredCount}
              </p>
            </div>
            <div className="rounded-md border border-hairline bg-canvas p-3">
              <p className="text-muted">Lapsed</p>
              <p className="mt-1 font-mono text-lg font-medium text-muted">{debtorAddressRecord.lapsedCount}</p>
            </div>
            <div className="rounded-md border border-hairline bg-canvas p-3">
              <p className="text-muted">Distinct Suppliers</p>
              <p className="mt-1 font-mono text-lg font-medium text-ink">
                {debtorAddressRecord.uniqueSuppliersSettled}
              </p>
            </div>
          </div>

          {debtorAgentRecord && (
            <p className="font-mono text-[11px] text-muted">
              ERC-8004 Owner-Keyed Record (#{bill.debtorAgentId}): {debtorAgentRecord.settledCount} settled ·{" "}
              {debtorAgentRecord.dishonoredCount} dishonored · {debtorAgentRecord.lapsedCount} lapsed
            </p>
          )}

          {/* Role-gated Owner Listing Box (shown only when connected wallet is holder & >10s before maturity) */}
          {bill.status === 1 && !bill.authConsumed && (
            <div className="border-t border-hairline pt-4">
              {isConnectedHolder && secsToDue > 10 ? (
                <>
                  <p className="text-xs font-medium text-ink">Bill Holder: List for Factoring</p>
                  <div className="mt-2 flex gap-2">
                    <input
                      type="text"
                      value={askInput}
                      onChange={(e) => setAskInput(e.target.value)}
                      className="field-input font-mono text-xs"
                      aria-label="Ask price in tUSD8"
                    />
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={handleOwnerList}
                      className="btn-secondary whitespace-nowrap text-xs"
                    >
                      {busy === "list" ? "Listing..." : "List Ask Price"}
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] text-muted">
                    Listing closes 5 seconds before maturity so buys cannot race settlement.
                  </p>
                </>
              ) : (
                <p className="text-xs text-muted">
                  Only the current ERC-721 holder ({shortAddress(bill.holder)}) can list this bill prior to maturity.
                </p>
              )}
            </div>
          )}
        </section>

        <section className="ledger-card min-w-0 space-y-4 p-6 lg:col-span-6">
          <div className="flex items-center justify-between">
            <p className="font-mono text-[11px] uppercase tracking-widest text-muted">
              {bill.status !== 1
                ? "On-Chain Resolution Proof"
                : isFactoredActive
                  ? `Factored by Credit Line #${bill.activeLineId}`
                  : "Desk Underwriting Checklist"}
            </p>
            {quote && bill.status === 1 && !isFactoredActive && (
              <span
                className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium ${
                  quote.decision === "APPROVE"
                    ? "bg-pastel-greenBg text-pastel-greenInk"
                    : "bg-pastel-redBg text-pastel-redInk"
                }`}
              >
                {quote.decision}
              </span>
            )}
            {isFactoredActive && (
              <span className="rounded-full bg-pastel-greenBg px-2.5 py-0.5 font-mono text-[11px] font-medium text-pastel-greenInk">
                PURCHASED
              </span>
            )}
          </div>

          {bill.status !== 1 ? (
            <div className="space-y-3 text-xs leading-relaxed text-[#45433e]">
              {bill.status === 2 && (
                <p>
                  <strong className="text-pastel-greenInk">Honored at maturity.</strong> Full face value was pulled from
                  the debtor via EIP-3009 <code className="font-mono text-ink">receiveWithAuthorization</code> and paid
                  to the ERC-721 holder. This bill token is permanently non-transferable.
                </p>
              )}
              {bill.status === 3 && (
                <p>
                  <strong className="text-pastel-redInk">Provably dishonored.</strong>{" "}
                  {bill.authConsumed
                    ? "The debtor voided their EIP-3009 authorization on tUSD8 before maturity."
                    : "A formal view-verified protest went uncured past the pay-by deadline."}{" "}
                  Zero-dishonor factoring lines now reject this debtor on-chain, and this bill token is permanently
                  locked.
                </p>
              )}
              {bill.status === 4 && (
                <p>
                  <strong className="text-ink">Neutral lapse.</strong> The pay-by window elapsed with no prior protest
                  and no voided authorization. Credit-line exposure was released without penalizing the debtor&apos;s
                  dishonor count.
                </p>
              )}
              <dl className="divide-y divide-hairline border-y border-hairline font-mono text-[11px]">
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-muted">tUSD8 authorizationState</dt>
                  <dd className="text-ink">{bill.authConsumed ? "true (consumed / voided)" : "false (unconsumed)"}</dd>
                </div>
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-muted">ERC-721 resale lock</dt>
                  <dd className="text-ink">Locked (terminal state)</dd>
                </div>
                {txHistory?.drawTx && (
                  <div className="flex justify-between gap-2 py-2">
                    <dt className="text-muted">Draw Transaction</dt>
                    <dd>
                      <a href={txUrl(txHistory.drawTx)} target="_blank" rel="noreferrer" className="text-ink underline">
                        {txHistory.drawTx.slice(0, 14)}...
                      </a>
                    </dd>
                  </div>
                )}
                {txHistory?.factorTx && (
                  <div className="flex justify-between gap-2 py-2">
                    <dt className="text-muted">Factoring Buy Tx</dt>
                    <dd>
                      <a
                        href={txUrl(txHistory.factorTx)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-ink underline"
                      >
                        {txHistory.factorTx.slice(0, 14)}...
                      </a>
                    </dd>
                  </div>
                )}
                {txHistory?.cancelAuthTx && (
                  <div className="flex justify-between gap-2 py-2">
                    <dt className="text-muted">tUSD8 cancelAuthorization Tx</dt>
                    <dd>
                      <a
                        href={txUrl(txHistory.cancelAuthTx)}
                        target="_blank"
                        rel="noreferrer"
                        className="font-semibold text-pastel-redInk underline"
                      >
                        {txHistory.cancelAuthTx.slice(0, 14)}...
                      </a>
                    </dd>
                  </div>
                )}
                {txHistory?.dishonorTx && (
                  <div className="flex justify-between gap-2 py-2">
                    <dt className="text-muted">Dishonor Proof Tx</dt>
                    <dd>
                      <a
                        href={txUrl(txHistory.dishonorTx)}
                        target="_blank"
                        rel="noreferrer"
                        className="font-semibold text-pastel-redInk underline"
                      >
                        {txHistory.dishonorTx.slice(0, 14)}...
                      </a>
                    </dd>
                  </div>
                )}
                {txHistory?.settleTx && (
                  <div className="flex justify-between gap-2 py-2">
                    <dt className="text-muted">Maturity Settle Tx</dt>
                    <dd>
                      <a
                        href={txUrl(txHistory.settleTx)}
                        target="_blank"
                        rel="noreferrer"
                        className="font-semibold text-pastel-greenInk underline"
                      >
                        {txHistory.settleTx.slice(0, 14)}...
                      </a>
                    </dd>
                  </div>
                )}
                {txHistory?.lapseTx && (
                  <div className="flex justify-between gap-2 py-2">
                    <dt className="text-muted">Lapse Finalize Tx</dt>
                    <dd>
                      <a href={txUrl(txHistory.lapseTx)} target="_blank" rel="noreferrer" className="text-ink underline">
                        {txHistory.lapseTx.slice(0, 14)}...
                      </a>
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          ) : isFactoredActive ? (
            <div className="space-y-3 text-xs leading-relaxed text-[#45433e]">
              <p>
                This bill passed all 8 mandate checks and was purchased by Credit Line #{bill.activeLineId}. The supplier
                received immediate liquidity, and the ERC-721 bill sits in the Treasury awaiting maturity settlement.
              </p>
              <dl className="divide-y divide-hairline border-y border-hairline font-mono text-[11px]">
                {txHistory?.factorPrice && (
                  <div className="flex justify-between gap-2 py-2">
                    <dt className="text-muted">Factored Purchase Price</dt>
                    <dd className="text-ink">{formatUsd8(BigInt(txHistory.factorPrice), 4)} tUSD8</dd>
                  </div>
                )}
                <div className="flex justify-between gap-2 py-2">
                  <dt className="text-muted">Maturity Payout to Treasury</dt>
                  <dd className="text-pastel-greenInk">{formatUsd8(face, 4)} tUSD8</dd>
                </div>
                {txHistory?.drawTx && (
                  <div className="flex justify-between gap-2 py-2">
                    <dt className="text-muted">Draw Transaction</dt>
                    <dd>
                      <a href={txUrl(txHistory.drawTx)} target="_blank" rel="noreferrer" className="text-ink underline">
                        {txHistory.drawTx.slice(0, 14)}...
                      </a>
                    </dd>
                  </div>
                )}
                {txHistory?.factorTx && (
                  <div className="flex justify-between gap-2 py-2">
                    <dt className="text-muted">Desk Factoring Tx</dt>
                    <dd>
                      <a
                        href={txUrl(txHistory.factorTx)}
                        target="_blank"
                        rel="noreferrer"
                        className="font-semibold text-pastel-greenInk underline"
                      >
                        {txHistory.factorTx.slice(0, 14)}...
                      </a>
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          ) : !quote ? (
            <p className="text-xs text-muted">
              Click &ldquo;Get Desk Underwriting Quote&rdquo; above to evaluate all eight on-chain mandate invariants
              against Credit Line #{PRIMARY_LINE_ID.toString()}.
            </p>
          ) : (
            <ul className="divide-y divide-hairline text-xs">
              {quote.checks.map((c) => (
                <li key={c.rule} className="flex items-start justify-between gap-3 py-2">
                  <div>
                    <p className="font-medium text-ink">{c.rule}</p>
                    <p className="text-muted">{c.detail}</p>
                  </div>
                  <span
                    className={`shrink-0 font-mono text-[11px] font-medium ${
                      c.pass ? "text-pastel-greenInk" : "text-pastel-redInk"
                    }`}
                  >
                    {c.pass ? "PASS" : "FAIL"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
