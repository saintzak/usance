"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle,
  IdentificationBadge,
  ShieldWarning,
  Stamp,
  Timer,
  Vault,
  WarningOctagon,
} from "@phosphor-icons/react";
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
import { LifecycleTimeline } from "@/components/bill/LifecycleTimeline";
import { MaturityRing } from "@/components/instrument/MaturityRing";
import { Button, LinkButton } from "@/components/ui/Button";
import { CopyHashButton } from "@/components/ui/CopyHashButton";
import { connectBrowserWallet, signTypedDataWithWallet } from "@/lib/client/wallet";
import { useWallet, waitForClientReceipt } from "@/lib/client/WalletProvider";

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
  const { account: connectedWallet } = useWallet();

  const [detail, setDetail] = useState<BillDetailPayload | null>(null);
  const [nowSec, setNowSec] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<"not_found" | string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string; txUrl?: string } | null>(null);
  const [quote, setQuote] = useState<DeskQuote | null>(null);
  const [askInput, setAskInput] = useState("0.0194");

  const clockAnchorRef = useRef({ baseTs: 0, fetchedAtMs: Date.now() });
  const askInitializedForRef = useRef<string | null>(null);

  const syncAnchoredClock = useCallback(() => {
    if (clockAnchorRef.current.baseTs <= 0) return;
    const elapsed = Math.max(0, Math.floor((Date.now() - clockAnchorRef.current.fetchedAtMs) / 1000));
    setNowSec(clockAnchorRef.current.baseTs + elapsed);
  }, []);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch(`/api/bill/${billId}`, { cache: "no-store" });
      if (res.status === 404 || res.status === 400) {
        setDetail(null);
        setLoadError("not_found");
        return;
      }
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(errJson.error || `Failed to load bill (HTTP ${res.status}).`);
      }
      const json: BillDetailPayload = await res.json();
      setDetail(json);
      clockAnchorRef.current = { baseTs: json.blockTimestamp, fetchedAtMs: Date.now() };
      setNowSec(json.blockTimestamp);
      if (askInitializedForRef.current !== billId) {
        askInitializedForRef.current = billId;
        const defaultAsk = (BigInt(json.bill.face) * 97n) / 100n;
        setAskInput(formatUsd8(defaultAsk, 4).replace(/,/g, ""));
      }
    } catch (err) {
      setLoadError(toPlainError(err));
    } finally {
      setLoading(false);
    }
  }, [billId]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  useEffect(() => {
    const id = setInterval(syncAnchoredClock, 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") syncAnchoredClock();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [syncAnchoredClock]);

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
      if (address.toLowerCase() !== detail.bill.holder.toLowerCase()) {
        throw new Error(
          `Connected wallet (${shortAddress(address)}) is not the current bill holder (${shortAddress(detail.bill.holder)}).`,
        );
      }
      const ask = parseUsd8(askInput);
      const faceBig = BigInt(detail.bill.face);
      if (ask <= 0n || ask > faceBig) {
        throw new Error(`Ask price must be greater than 0 and at most ${formatUsd8(faceBig, 4)} tUSD8.`);
      }
      const expiry = detail.bill.dueAt - 5;
      if (expiry <= nowSec) {
        throw new Error("Listing window has closed (within 5 seconds of maturity).");
      }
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
      await waitForClientReceipt(hash, "list()");
      setMessage({ kind: "ok", text: "Bill listed for factoring on-chain.", txUrl: txUrl(hash) });
      await load();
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
      if (address.toLowerCase() !== detail.bill.debtor.toLowerCase()) {
        throw new Error(
          `Connected wallet (${shortAddress(address)}) is not the debtor (${shortAddress(detail.bill.debtor)}) for this bill.`,
        );
      }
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
      await waitForClientReceipt(hash, "cancelAuthorization()");
      setMessage({
        kind: "ok",
        text: "Authorization canceled on tUSD8. Anyone may now call Dishonor to stamp the bill permanently.",
        txUrl: txUrl(hash),
      });
      await load();
    } catch (err) {
      setMessage({ kind: "err", text: toPlainError(err) });
    } finally {
      setBusy(null);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="bezel-shell">
          <div className="bezel-core p-8 text-sm text-muted">Loading bill dossier from Aevum 44005...</div>
        </div>
      </div>
    );
  }

  if (!detail) {
    const isNotFound = loadError === "not_found" || !loadError;
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="bezel-shell">
          <div className="bezel-core space-y-4 p-8 text-center">
            <h1 className="font-display text-2xl font-bold text-ink">
              {isNotFound ? "Bill not found" : "Unable to reach Aevum RPC"}
            </h1>
            <p className="text-sm text-muted">
              {isNotFound
                ? "This bill ID does not exist on the current Aevum 44005 contract."
                : loadError}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              {!isNotFound && (
                <Button
                  type="button"
                  variant="secondary-workspace"
                  size="md"
                  onClick={() => {
                    setLoading(true);
                    load();
                  }}
                >
                  Retry
                </Button>
              )}
              <LinkButton href="/" variant="primary-workspace" size="md" leadingIcon={<ArrowLeft size={14} weight="bold" />}>
                Back to Ledger
              </LinkButton>
            </div>
          </div>
        </div>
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
    <div>
      {/* Sovereign Vault Emerald Instrument Header */}
      <section className="border-b-2 border-[#e6c77e]/45 bg-[#06322A] text-vault-text">
        <div className="mx-auto max-w-6xl px-4 py-7 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-vault-muted">
            <Link href="/" className="inline-flex items-center gap-1.5 font-medium hover:text-white">
              <ArrowLeft size={14} weight="bold" />
              Back to Live Ledger
            </Link>
            <div className="flex items-center gap-1.5 font-mono text-[11px]">
              <span>Serial {bill.nonceHex.slice(0, 16)}...</span>
              <CopyHashButton value={bill.nonceHex} label="Bill nonce copied" tone="dark" />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-end justify-between gap-6">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-vault-mint">
                Negotiable EIP-3009 Trade Bill · ERC-721 Instrument
              </p>
              <h1 className="mt-1.5 font-display text-4xl font-extrabold tracking-[-0.03em] tabular-nums text-white sm:text-5xl">
                {formatUsd8(face, 4)}{" "}
                <span className="font-mono text-lg font-medium text-vault-muted">tUSD8</span>
              </h1>
              <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-xs text-vault-muted">
                <span>Invoice Hash: {bill.invoiceHash.slice(0, 22)}...</span>
                <CopyHashButton value={bill.invoiceHash} label="Invoice hash copied" tone="dark" />
              </div>
            </div>

            <div className="flex items-center gap-4">
              {bill.status === 1 && (
                <div className="rounded-2xl border border-white/15 bg-white px-2.5 py-2 shadow-lg">
                  <MaturityRing
                    drawnAt={bill.drawnAt}
                    dueAt={bill.dueAt}
                    payBy={bill.payBy}
                    nowSec={nowSec}
                    status={bill.status}
                  />
                </div>
              )}
              <div className="flex flex-col items-end gap-2">
                {bill.status === 3 ? (
                  <span className="archival-stamp border-[#f59a8e] bg-[#3f1410] text-[#ffd7d2]">
                    <Stamp size={13} weight="duotone" />
                    DISHONORED
                  </span>
                ) : bill.status === 2 ? (
                  <span className="archival-stamp border-[#84eebf] bg-[#084637] text-[#c2fae0]">
                    <CheckCircle size={13} weight="duotone" />
                    SETTLED · 100%
                  </span>
                ) : bill.status === 4 ? (
                  <span className="archival-stamp border-[#9aaab3] bg-[#1b2b2f] text-[#dbe5ea]">LAPSED</span>
                ) : (
                  <StatusBadge
                    status={bill.status}
                    listed={liveListed}
                    protestedAt={bill.protestedAt}
                    activeLineId={bill.activeLineId}
                    pastDue={nowSec >= bill.dueAt}
                  />
                )}
                <span className="font-mono text-xs tabular-nums text-[#cfe6dc]">
                  {bill.status === 1
                    ? secsToDue > 0
                      ? `Matures in ${formatCountdown(secsToDue)}`
                      : secsToPayBy > 0
                        ? `Collectable now · ${formatCountdown(secsToPayBy)} grace left`
                        : "Grace window elapsed"
                    : `Resolved ${new Date(bill.resolvedAt * 1000).toISOString().replace("T", " ").slice(0, 19)} UTC`}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-6xl space-y-6 px-4 pt-6 sm:px-6 lg:px-8">
        {/* Protest Alert Banner */}
        {bill.status === 1 && bill.protestedAt > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ebd0ae] bg-pastel-orangeBg px-5 py-4 text-sm text-pastel-orangeInk">
            <div>
              <p className="font-display font-bold">Formal protest for non-payment recorded.</p>
              <p className="text-xs">
                Debtor may cure the shortfall and clear this bill by calling Settle before payBy (
                {formatCountdown(secsToPayBy)} left).
              </p>
            </div>
            <Button
              type="button"
              variant="primary-workspace"
              size="sm"
              loading={busy === "settle"}
              loadingLabel="Settling..."
              onClick={() => runRelay("settle")}
            >
              Settle Now to Clear
            </Button>
          </div>
        )}

        {/* 6-Node On-Chain Lifecycle Timeline + Bytecode Proof Badge */}
        <LifecycleTimeline bill={bill} txHistory={txHistory} nowSec={nowSec} />

        {/* Counterparties & Live Action Bar */}
        <section className="bezel-shell">
          <div className="bezel-core p-5 sm:p-6">
            <div className="grid gap-6 md:grid-cols-3">
              <div>
                <p className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Debtor (Promisor)
                </p>
                <div className="mt-1 flex items-center gap-1.5 font-mono text-xs font-semibold text-ink">
                  <a
                    href={addressUrl(bill.debtor)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-brand-cobalt underline underline-offset-4"
                  >
                    {shortAddress(bill.debtor, 10, 6)}
                  </a>
                  <CopyHashButton value={bill.debtor} label="Debtor address copied" />
                </div>
                <p className="mt-1 font-mono text-[11px] text-muted">
                  Live balance: {formatUsd8(BigInt(debtorUsdBalance), 4)} tUSD8
                  {debtorBlacklisted ? " · BLACKLISTED" : ""}
                </p>
                {bill.agentVerified && (
                  <span className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-[#b2decb] bg-pastel-greenBg px-2.5 py-0.5 font-mono text-[10px] font-semibold text-pastel-greenInk">
                    <IdentificationBadge size={12} weight="duotone" />
                    ERC-8004 Verified #{bill.debtorAgentId}
                  </span>
                )}
              </div>

              <div>
                <p className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Original Supplier
                </p>
                <div className="mt-1 flex items-center gap-1.5 font-mono text-xs font-semibold text-ink">
                  <a
                    href={addressUrl(bill.supplier)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-brand-cobalt underline underline-offset-4"
                  >
                    {shortAddress(bill.supplier, 10, 6)}
                  </a>
                  <CopyHashButton value={bill.supplier} label="Supplier address copied" />
                </div>
                <p className="mt-1 text-[11.5px] text-muted">Initial ERC-721 recipient bound in bill nonce.</p>
              </div>

              <div>
                <p className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Current Holder (Payee at Maturity)
                </p>
                <div className="mt-1 flex items-center gap-1.5 font-mono text-xs font-semibold text-ink">
                  <a
                    href={addressUrl(bill.holder)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-brand-cobalt underline underline-offset-4"
                  >
                    {shortAddress(bill.holder, 10, 6)}
                  </a>
                  <CopyHashButton value={bill.holder} label="Holder address copied" />
                </div>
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

            {bill.status === 1 && (
              <div className="mt-6 flex flex-wrap items-center gap-2.5 border-t border-hairline pt-5">
                {isMatured && !bill.authConsumed && (
                  <>
                    <Button
                      type="button"
                      variant="primary-workspace"
                      size="md"
                      disabled={busy !== null}
                      loading={busy === "keeper"}
                      loadingLabel="Executing..."
                      onClick={runKeeperSettleOrProtest}
                    >
                      Run Settle (Auto-Protest Fallback)
                    </Button>
                    <Button
                      type="button"
                      variant="secondary-workspace"
                      size="md"
                      disabled={busy !== null}
                      loading={busy === "protest"}
                      loadingLabel="Protesting..."
                      onClick={() => runRelay("protest")}
                    >
                      File Formal Protest
                    </Button>
                  </>
                )}

                {canDishonor && (
                  <Button
                    type="button"
                    variant="danger-outline"
                    size="md"
                    disabled={busy !== null}
                    loading={busy === "dishonor"}
                    loadingLabel="Finalizing..."
                    leadingIcon={<Stamp size={15} weight="duotone" />}
                    onClick={() => runRelay("dishonor")}
                  >
                    {bill.authConsumed || bill.protestedAt > 0
                      ? "Stamp DISHONORED On-Chain"
                      : "Finalize as Neutral LAPSED"}
                  </Button>
                )}

                {secsToDue > 0 && !bill.authConsumed && !isFactoredActive && (
                  <>
                    <Button
                      type="button"
                      variant="secondary-workspace"
                      size="md"
                      disabled={busy !== null}
                      loading={busy === "desk-quote"}
                      loadingLabel="Evaluating..."
                      onClick={() => runDesk("quote")}
                    >
                      Get Desk Underwriting Quote
                    </Button>
                    {liveListed && (
                      <>
                        <Button
                          type="button"
                          variant="primary-workspace"
                          size="md"
                          disabled={busy !== null}
                          loading={busy === "desk-factor"}
                          loadingLabel="Factoring..."
                          leadingIcon={<Vault size={15} weight="duotone" />}
                          onClick={() => runDesk("factor")}
                        >
                          Factor via Desk
                        </Button>
                        <Button
                          type="button"
                          variant="secondary-workspace"
                          size="md"
                          disabled={busy !== null}
                          loading={busy === "buy"}
                          loadingLabel="Buying..."
                          onClick={handleGaslessDirectBuy}
                        >
                          Buy Directly (Gasless EIP-3009)
                        </Button>
                      </>
                    )}
                  </>
                )}

                {secsToDue > 0 && !bill.authConsumed && isFactoredActive && (
                  <p className="inline-flex items-center gap-2 text-xs text-muted">
                    <Timer size={15} weight="duotone" className="text-brand-cobalt" />
                    <span>
                      Already factored into Credit Line #{bill.activeLineId}. Permissionless{" "}
                      <code className="font-mono font-semibold text-ink">settle()</code> unlocks automatically at
                      maturity ({formatCountdown(secsToDue)}).
                    </span>
                  </p>
                )}

                {secsToDue > 0 && !bill.authConsumed && isConnectedDebtor ? (
                  <Button
                    type="button"
                    variant="danger-outline"
                    size="sm"
                    disabled={busy !== null}
                    loading={busy === "cancel"}
                    loadingLabel="Canceling..."
                    leadingIcon={<WarningOctagon size={14} weight="duotone" />}
                    onClick={handleDebtorCancel}
                    className="ml-auto"
                  >
                    Debtor: Void Authorization
                  </Button>
                ) : secsToDue > 0 && !bill.authConsumed ? (
                  <span className="ml-auto font-mono text-[11px] text-muted">
                    Only debtor wallet ({shortAddress(bill.debtor)}) can void authorization.
                  </span>
                ) : null}
              </div>
            )}

            {message && (
              <div
                role="status"
                className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs ${
                  message.kind === "ok"
                    ? "border-[#b2decb] bg-pastel-greenBg text-pastel-greenInk"
                    : "border-[#ecc0ba] bg-pastel-redBg text-pastel-redInk"
                }`}
              >
                <span className="font-medium">{message.text}</span>
                {message.txUrl && (
                  <a
                    href={message.txUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono font-semibold underline"
                  >
                    View on Explorer
                    <ArrowUpRight size={12} weight="bold" />
                  </a>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Bottom 2-Column Dossier */}
        <div className="grid gap-6 lg:grid-cols-12">
          <section className="bezel-shell flex min-w-0 flex-col lg:col-span-6">
            <div className="bezel-core flex-1 space-y-4 p-5 sm:p-6">
              <p className="font-mono text-[10.5px] font-semibold uppercase tracking-widest text-muted">
                On-Chain Debtor Credit Record (Wallet Address)
              </p>
              <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                <div className="rounded-xl border border-hairline bg-elevated p-3">
                  <p className="text-muted">Honored</p>
                  <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-[#0f8a5f]">
                    {debtorAddressRecord.settledCount}
                  </p>
                </div>
                <div className="rounded-xl border border-hairline bg-elevated p-3">
                  <p className="text-muted">Dishonored</p>
                  <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-[#c2321f]">
                    {debtorAddressRecord.dishonoredCount}
                  </p>
                </div>
                <div
                  title="Neutral lapse: payBy elapsed without protest or voided auth (does not penalize debtor credit)."
                  className="rounded-xl border border-hairline bg-elevated p-3"
                >
                  <p className="text-muted">Lapsed</p>
                  <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-muted">
                    {debtorAddressRecord.lapsedCount}
                  </p>
                  <p className="text-[10px] text-muted">neutral</p>
                </div>
                <div className="rounded-xl border border-hairline bg-elevated p-3">
                  <p className="text-muted">Suppliers Settled</p>
                  <p className="mt-1 font-display text-2xl font-extrabold tabular-nums text-ink">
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

              {bill.status === 1 && !bill.authConsumed && (
                <div className="border-t border-hairline pt-4">
                  {isConnectedHolder && secsToDue > 10 ? (
                    <>
                      <p className="text-xs font-semibold text-ink">Bill Holder: List for Factoring</p>
                      <div className="mt-2 flex gap-2">
                        <input
                          type="text"
                          value={askInput}
                          onChange={(e) => setAskInput(e.target.value)}
                          className="field-input font-mono text-xs"
                          aria-label="Ask price in tUSD8"
                        />
                        <Button
                          type="button"
                          variant="secondary-workspace"
                          size="md"
                          disabled={busy !== null}
                          loading={busy === "list"}
                          loadingLabel="Listing..."
                          onClick={handleOwnerList}
                        >
                          List Ask Price
                        </Button>
                      </div>
                      <p className="mt-1.5 text-[11px] text-muted">
                        Listing closes 5 seconds before maturity so buys cannot race settlement.
                      </p>
                    </>
                  ) : (
                    <p className="text-xs text-muted">
                      Only the current ERC-721 holder ({shortAddress(bill.holder)}) can list this bill prior to
                      maturity.
                    </p>
                  )}
                </div>
              )}
            </div>
          </section>

          <section className="bezel-shell flex min-w-0 flex-col lg:col-span-6">
            <div className="bezel-core flex-1 space-y-4 p-5 sm:p-6">
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-[10.5px] font-semibold uppercase tracking-widest text-muted">
                  {bill.status !== 1
                    ? "On-Chain Resolution Proof"
                    : isFactoredActive
                      ? `Factored by Credit Line #${bill.activeLineId}`
                      : "Desk Underwriting Checklist"}
                </p>
                {quote && bill.status === 1 && !isFactoredActive && (
                  <span
                    className={`rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-bold ${
                      quote.decision === "APPROVE"
                        ? "border-[#b2decb] bg-pastel-greenBg text-pastel-greenInk"
                        : "border-[#ecc0ba] bg-pastel-redBg text-pastel-redInk"
                    }`}
                  >
                    {quote.decision}
                  </span>
                )}
                {isFactoredActive && (
                  <span className="rounded-full border border-[#b2decb] bg-pastel-greenBg px-2.5 py-0.5 font-mono text-[10.5px] font-bold text-pastel-greenInk">
                    PURCHASED
                  </span>
                )}
              </div>

              {bill.status !== 1 ? (
                <div className="space-y-3 text-xs leading-relaxed text-muted">
                  {bill.status === 2 && (
                    <p>
                      <strong className="text-[#0f8a5f]">Honored at maturity.</strong> Full face value was pulled from
                      the debtor via EIP-3009 <code className="font-mono text-ink">receiveWithAuthorization</code> and
                      paid to the ERC-721 holder. This bill token is permanently non-transferable.
                    </p>
                  )}
                  {bill.status === 3 && (
                    <p>
                      <strong className="text-[#c2321f]">Provably dishonored.</strong>{" "}
                      {bill.authConsumed
                        ? "The debtor voided their EIP-3009 authorization on tUSD8 before maturity."
                        : "A formal view-verified protest went uncured past the pay-by deadline."}{" "}
                      Zero-dishonor factoring lines now reject this debtor on-chain, and this bill token is permanently
                      locked.
                    </p>
                  )}
                  {bill.status === 4 && (
                    <p>
                      <strong className="text-ink">Neutral lapse.</strong> The pay-by window elapsed with no prior
                      protest and no voided authorization. Credit-line exposure was released without penalizing the
                      debtor&apos;s dishonor count.
                    </p>
                  )}

                  <dl className="divide-y divide-hairline border-y border-hairline font-mono text-[11px]">
                    <div className="flex justify-between gap-2 py-2">
                      <dt className="text-muted">tUSD8 authorizationState</dt>
                      <dd className="text-ink">
                        {bill.authConsumed ? "true (consumed / voided)" : "false (unconsumed)"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2 py-2">
                      <dt className="text-muted">ERC-721 resale lock</dt>
                      <dd className="text-ink">Locked (terminal state)</dd>
                    </div>
                    {txHistory?.drawTx && (
                      <TxRow label="Draw Transaction" hash={txHistory.drawTx} />
                    )}
                    {txHistory?.factorTx && (
                      <TxRow label="Factoring Buy Tx" hash={txHistory.factorTx} />
                    )}
                    {txHistory?.cancelAuthTx && (
                      <TxRow label="tUSD8 cancelAuthorization Tx" hash={txHistory.cancelAuthTx} tone="danger" />
                    )}
                    {txHistory?.dishonorTx && (
                      <TxRow label="Dishonor Proof Tx" hash={txHistory.dishonorTx} tone="danger" />
                    )}
                    {txHistory?.settleTx && (
                      <TxRow label="Maturity Settle Tx" hash={txHistory.settleTx} tone="success" />
                    )}
                    {txHistory?.lapseTx && (
                      <TxRow label="Lapse Finalize Tx" hash={txHistory.lapseTx} />
                    )}
                  </dl>
                </div>
              ) : isFactoredActive ? (
                <div className="space-y-3 text-xs leading-relaxed text-muted">
                  <p>
                    This bill passed all 8 mandate checks and was purchased by Credit Line #{bill.activeLineId}. The
                    supplier received immediate liquidity, and the ERC-721 bill sits in the Treasury awaiting maturity
                    settlement.
                  </p>
                  <dl className="divide-y divide-hairline border-y border-hairline font-mono text-[11px]">
                    {txHistory?.factorPrice && (
                      <div className="flex justify-between gap-2 py-2">
                        <dt className="text-muted">Factored Purchase Price</dt>
                        <dd className="font-semibold text-ink">
                          {formatUsd8(BigInt(txHistory.factorPrice), 4)} tUSD8
                        </dd>
                      </div>
                    )}
                    <div className="flex justify-between gap-2 py-2">
                      <dt className="text-muted">Maturity Payout to Treasury</dt>
                      <dd className="font-semibold text-[#0f8a5f]">{formatUsd8(face, 4)} tUSD8</dd>
                    </div>
                    {txHistory?.drawTx && <TxRow label="Draw Transaction" hash={txHistory.drawTx} />}
                    {txHistory?.factorTx && <TxRow label="Desk Factoring Tx" hash={txHistory.factorTx} tone="success" />}
                  </dl>
                </div>
              ) : !quote ? (
                <div className="rounded-xl border border-dashed border-hairline bg-elevated p-4 text-xs text-muted">
                  <ShieldWarning size={16} weight="duotone" className="mb-1 text-brand-cobalt" />
                  Click &ldquo;Get Desk Underwriting Quote&rdquo; above to evaluate all eight on-chain mandate
                  invariants against Credit Line #{PRIMARY_LINE_ID.toString()}.
                </div>
              ) : (
                <ul className="divide-y divide-hairline text-xs">
                  {quote.checks.map((c) => (
                    <li key={c.rule} className="flex items-start justify-between gap-3 py-2">
                      <div>
                        <p className="font-semibold text-ink">{c.rule}</p>
                        <p className="text-muted">{c.detail}</p>
                      </div>
                      <span
                        className={`shrink-0 font-mono text-[11px] font-bold ${
                          c.pass ? "text-[#0f8a5f]" : "text-[#c2321f]"
                        }`}
                      >
                        {c.pass ? "PASS" : "FAIL"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function TxRow({ label, hash, tone = "default" }: { label: string; hash: string; tone?: "default" | "success" | "danger" }) {
  const linkClass =
    tone === "danger"
      ? "font-semibold text-[#b42716]"
      : tone === "success"
        ? "font-semibold text-[#0f8a5f]"
        : "font-semibold text-brand-cobalt";
  return (
    <div className="flex items-center justify-between gap-2 py-2">
      <dt className="text-muted">{label}</dt>
      <dd className="flex items-center gap-1">
        <a href={txUrl(hash)} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-0.5 hover:underline ${linkClass}`}>
          {hash.slice(0, 14)}...
          <ArrowUpRight size={11} weight="bold" />
        </a>
        <CopyHashButton value={hash} label={`${label} hash copied`} />
      </dd>
    </div>
  );
}
