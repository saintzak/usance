"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, ArrowUpRight, FileText, Signature, Wallet } from "@phosphor-icons/react";
import {
  AEVUM_CHAIN_ID,
  MIN_GRACE_WINDOW,
  TUSD8_ADDRESS,
  buildBillTypedData,
  computeSaltedInvoiceHash,
  parseUsd8,
  shortAddress,
  toPlainError,
  type Address,
  type Hex,
} from "@usance/sdk";
import { CHAIN_CONFIG, USANCE_ADDRESS } from "@/lib/config";
import { signTypedDataWithWallet } from "@/lib/client/wallet";
import { fetchLatestChainTimestamp, useWallet } from "@/lib/client/WalletProvider";
import { BillInstrument } from "@/components/instrument/BillInstrument";
import { Button } from "@/components/ui/Button";
import { CopyHashButton } from "@/components/ui/CopyHashButton";

function generateSalt32(): Hex {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}` as Hex;
}

function formatReadableTimestamp(ms: number): string {
  return (
    new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "UTC",
    }).format(new Date(ms)) + " UTC"
  );
}

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const MIN_RELAY_FACE = 1_000n; // 0.001 tUSD8
const MAX_RELAY_FACE = 5_000_000n; // 5.00 tUSD8

export default function IssueBillPage() {
  const { account: walletAddr, connecting, walletError, connect } = useWallet();
  const [supplier, setSupplier] = useState("");
  const [faceInput, setFaceInput] = useState("0.05");
  const [termSeconds, setTermSeconds] = useState(180);
  const [graceSeconds, setGraceSeconds] = useState(360);
  const [invoiceRef, setInvoiceRef] = useState("INV-2026-041");
  const [debtorAgentId, setDebtorAgentId] = useState("");

  const [clientNowMs, setClientNowMs] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    billId: string;
    txHash: string;
    explorerUrl: string;
    salt: Hex;
    invoiceHash: Hex;
  } | null>(null);

  useEffect(() => {
    setClientNowMs(Date.now());
    const id = setInterval(() => setClientNowMs(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);

  const previewDueDate = useMemo(() => {
    if (clientNowMs === null) return "Computing local time...";
    return formatReadableTimestamp(clientNowMs + termSeconds * 1000);
  }, [clientNowMs, termSeconds]);

  const previewPayBy = useMemo(() => {
    if (clientNowMs === null) return "Computing local time...";
    return formatReadableTimestamp(clientNowMs + (termSeconds + graceSeconds) * 1000);
  }, [clientNowMs, termSeconds, graceSeconds]);

  async function handleConnect() {
    setError(null);
    const res = await connect();
    if (!res && walletError) {
      setError(walletError);
    }
  }

  async function handleSignAndDraw(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);

    if (!CHAIN_CONFIG.isConfigured) {
      setError("UsanceBills contract address is not configured.");
      return;
    }

    if (!walletAddr) {
      setError("Connect your wallet above before signing as the buyer.");
      return;
    }

    const trimmedSupplier = supplier.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(trimmedSupplier)) {
      setError("Enter a valid 42-character supplier address (0x...).");
      return;
    }
    if (trimmedSupplier.toLowerCase() === ZERO_ADDRESS) {
      setError("Supplier address cannot be the zero address.");
      return;
    }
    if (trimmedSupplier.toLowerCase() === walletAddr.toLowerCase()) {
      setError("Supplier address cannot be the same as your buyer wallet.");
      return;
    }

    let face: bigint;
    try {
      face = parseUsd8(faceInput.trim());
    } catch {
      setError("Enter a valid face value between 0.001 and 5.00 tUSD8.");
      return;
    }
    if (face < MIN_RELAY_FACE || face > MAX_RELAY_FACE) {
      setError("Relayed face value must be between 0.001 and 5.00 tUSD8.");
      return;
    }

    const trimmedAgentId = debtorAgentId.trim();
    if (trimmedAgentId.length > 0 && (!/^\d+$/.test(trimmedAgentId) || BigInt(trimmedAgentId) === 0n)) {
      setError("Buyer ERC-8004 Agent ID must be a positive whole number, or leave it blank.");
      return;
    }

    setSubmitting(true);
    try {
      const nowSec = await fetchLatestChainTimestamp();
      const dueAt = nowSec + Number(termSeconds);
      const payBy = dueAt + Math.max(MIN_GRACE_WINDOW, Number(graceSeconds));
      const salt = generateSalt32();
      const invoiceHash = computeSaltedInvoiceHash(
        JSON.stringify({ ref: invoiceRef.trim() || "INV-CUSTOM", face: faceInput, issuedAt: nowSec }),
        salt,
      );
      const useAgentId = trimmedAgentId.length > 0;
      const agentIdBig = useAgentId ? BigInt(trimmedAgentId) : 0n;

      const terms = {
        debtor: walletAddr,
        supplier: trimmedSupplier as Address,
        face,
        dueAt,
        payBy,
        invoiceHash,
        debtorAgentId: agentIdBig,
        useAgentId,
      };

      const typed = buildBillTypedData(AEVUM_CHAIN_ID, USANCE_ADDRESS, terms, TUSD8_ADDRESS, nowSec);
      const debtorSig = await signTypedDataWithWallet(walletAddr, {
        domain: typed.domain,
        types: typed.types,
        primaryType: typed.primaryType,
        message: typed.message,
      });

      const res = await fetch("/api/relay", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "draw",
          terms: {
            ...terms,
            face: terms.face.toString(),
            debtorAgentId: terms.debtorAgentId.toString(),
          },
          debtorSig,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Relayer rejected bill issuance.");
      }

      setResult({
        billId: json.billId,
        txHash: json.txHash,
        explorerUrl: json.explorerUrl,
        salt,
        invoiceHash,
      });
    } catch (err) {
      setError(toPlainError(err));
    } finally {
      setSubmitting(false);
    }
  }

  const contractShort = CHAIN_CONFIG.isConfigured ? shortAddress(USANCE_ADDRESS) : "Pending";

  return (
    <div>
      {/* Sovereign Vault Emerald Sub-Header */}
      <section className="border-b-2 border-[#e6c77e]/45 bg-[#06322A] text-vault-text">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-[#083e33] px-3 py-1 font-mono text-[11px] text-[#cbe8dc]">
            <FileText size={14} weight="duotone" className="text-vault-mint" />
            Gasless EIP-3009 Issuance · Zero Escrow Lock
          </span>
          <h1 className="mt-3 font-display text-3xl font-extrabold tracking-[-0.025em] text-white sm:text-4xl">
            Draw a post-dated trade bill
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-vault-muted">
            Sign one off-chain EIP-3009 ReceiveWithAuthorization message. Zero tUSD8 moves today and zero tQDAY gas is
            needed. The relayer submits <code className="font-mono text-white">draw()</code> and mints the ERC-721 bill
            directly to your supplier.
          </p>
        </div>
      </section>

      <div className="mx-auto grid max-w-6xl gap-6 px-4 pt-8 sm:px-6 lg:grid-cols-12 lg:px-8">
        {/* Left: Double-Bezel Issuance Form */}
        <div className="bezel-shell min-w-0 lg:col-span-7 lg:self-start">
          <form onSubmit={handleSignAndDraw} className="bezel-core space-y-5 p-5 sm:p-6">
            <div className="rounded-xl border border-[#c2e4d6] bg-[#eef8f3] px-4 py-3 text-xs text-ink">
              <p className="font-display text-sm font-bold text-[#084434]">
                You are signing as the buyer: you promise to pay your supplier on the due date.
              </p>
              <p className="mt-0.5 text-muted">
                Your tUSD8 stays liquid in your wallet until maturity. Your supplier receives the transferable ERC-721
                bill immediately.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-4">
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted">Buyer Wallet (Debtor Signer)</p>
                <p className="mt-0.5 font-mono text-sm font-semibold text-ink">
                  {walletAddr ? shortAddress(walletAddr, 10, 6) : "Connect wallet below to sign"}
                </p>
              </div>
              <span className="rounded-full border border-hairline bg-elevated px-2.5 py-1 font-mono text-[10.5px] text-muted">
                0 gas · EIP-3009
              </span>
            </div>

            <div>
              <label htmlFor="supplier" className="block text-xs font-semibold text-ink">
                Supplier Address (Receives ERC-721 Bill NFT)
              </label>
              <input
                id="supplier"
                type="text"
                required
                placeholder="0x..."
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
                className="field-input mt-1.5 font-mono text-xs"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="face" className="block text-xs font-semibold text-ink">
                  Face Value (tUSD8)
                </label>
                <input
                  id="face"
                  type="text"
                  required
                  value={faceInput}
                  onChange={(e) => setFaceInput(e.target.value)}
                  className="field-input mt-1.5 font-mono"
                />
                <p className="mt-1 text-[11px] text-muted">Relayed range: 0.001 to 5.00 tUSD8 (6 decimals).</p>
              </div>

              <div>
                <label htmlFor="invoiceRef" className="block text-xs font-semibold text-ink">
                  Invoice Reference (Salted Locally)
                </label>
                <input
                  id="invoiceRef"
                  type="text"
                  value={invoiceRef}
                  onChange={(e) => setInvoiceRef(e.target.value)}
                  className="field-input mt-1.5 font-mono text-xs"
                />
                <p className="mt-1 text-[11px] text-muted">Hashed with a 32-byte random salt before hitting chain.</p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="term" className="block text-xs font-semibold text-ink">
                  Maturity Delay (validAfter)
                </label>
                <select
                  id="term"
                  value={termSeconds}
                  onChange={(e) => setTermSeconds(Number(e.target.value))}
                  className="field-input mt-1.5"
                >
                  <option value={90}>90 seconds (Live demo)</option>
                  <option value={180}>3 minutes (Demo standard)</option>
                  <option value={600}>10 minutes</option>
                  <option value={3600}>1 hour</option>
                  <option value={86400}>24 hours</option>
                  <option value={2592000}>Net-30 (30 days)</option>
                </select>
              </div>

              <div>
                <label htmlFor="grace" className="block text-xs font-semibold text-ink">
                  Settlement Grace Window (payBy - dueAt)
                </label>
                <select
                  id="grace"
                  value={graceSeconds}
                  onChange={(e) => setGraceSeconds(Number(e.target.value))}
                  className="field-input mt-1.5"
                >
                  <option value={300}>5 minutes (minimum)</option>
                  <option value={360}>6 minutes</option>
                  <option value={1800}>30 minutes</option>
                  <option value={86400}>24 hours</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="agentId" className="block text-xs font-semibold text-ink">
                Buyer ERC-8004 Agent ID (Optional)
              </label>
              <input
                id="agentId"
                type="text"
                placeholder="Leave blank for wallet-keyed credit, or enter your AgentIdentity token ID"
                value={debtorAgentId}
                onChange={(e) => setDebtorAgentId(e.target.value)}
                className="field-input mt-1.5 font-mono text-xs"
              />
            </div>

            {(error || walletError) && (
              <div
                role="alert"
                className="rounded-xl border border-[#ecc0ba] bg-pastel-redBg px-4 py-3 text-xs text-pastel-redInk"
              >
                {error || walletError}
              </div>
            )}

            {!walletAddr ? (
              <Button
                type="button"
                variant="primary-workspace"
                size="lg"
                disabled={!CHAIN_CONFIG.isConfigured}
                loading={connecting}
                loadingLabel="Connecting wallet..."
                leadingIcon={<Wallet size={16} weight="duotone" />}
                trailingIcon={<ArrowRight size={14} weight="bold" />}
                trailingCircle
                onClick={handleConnect}
                className="w-full"
              >
                {CHAIN_CONFIG.isConfigured ? "Connect Wallet to Sign & Mint" : "Contract pending deployment"}
              </Button>
            ) : (
              <Button
                type="submit"
                variant="primary-workspace"
                size="lg"
                disabled={!CHAIN_CONFIG.isConfigured}
                loading={submitting}
                loadingLabel="Signing & Relaying..."
                leadingIcon={<Signature size={16} weight="duotone" />}
                trailingIcon={<ArrowRight size={14} weight="bold" />}
                trailingCircle
                className="w-full"
              >
                Sign Post-Dated Authorization &amp; Mint Bill
              </Button>
            )}

            {result && (
              <div className="space-y-2 rounded-xl border border-[#b2decb] bg-pastel-greenBg/75 p-4 text-xs">
                <p className="font-display font-bold text-pastel-greenInk">Bill minted on Aevum Testnet.</p>
                <div className="flex flex-wrap gap-3 font-mono">
                  <Link href={`/bill/${result.billId}`} className="font-semibold text-brand-cobalt hover:underline">
                    Open Bill Dossier &rarr;
                  </Link>
                  <a
                    href={result.explorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 text-ink hover:underline"
                  >
                    Explorer Tx {result.txHash.slice(0, 10)}...
                    <ArrowUpRight size={11} weight="bold" />
                  </a>
                </div>
                <div className="flex items-center gap-1.5 break-all font-mono text-[11px] text-muted">
                  <span>Saved invoice salt: {result.salt.slice(0, 18)}...</span>
                  <CopyHashButton value={result.salt} label="Invoice salt copied" />
                </div>
              </div>
            )}
          </form>
        </div>

        {/* Right: Live Negotiable Bill Preview + Plain-Language Signature Translator */}
        <aside className="min-w-0 space-y-6 lg:col-span-5">
          <BillInstrument
            bill={null}
            nowSec={clientNowMs ? Math.floor(clientNowMs / 1000) : 0}
            contractShort={contractShort}
            variant="preview"
            previewData={{
              faceInput: faceInput.trim() || "0.05",
              debtorLabel: walletAddr ? shortAddress(walletAddr) : "Your Wallet (Buyer)",
              supplierLabel: /^0x[0-9a-fA-F]{40}$/.test(supplier.trim())
                ? shortAddress(supplier.trim() as Address)
                : "Supplier 0x...",
              dueLabel: previewDueDate,
              agentId: debtorAgentId.trim() || undefined,
            }}
          />

          <div className="bezel-shell">
            <div className="bezel-core space-y-4 p-5 sm:p-6">
              <div>
                <p className="font-mono text-[10.5px] font-semibold uppercase tracking-widest text-muted">
                  Plain-Language Signature Preview
                </p>
                <h2 className="mt-0.5 font-display text-xl font-bold text-ink">What you&apos;re signing</h2>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  Wallets display EIP-3009 timestamps as raw Unix integers. Review these translated terms before signing:
                </p>
              </div>

              <dl className="divide-y divide-hairline border-y border-hairline text-xs">
                <div className="flex items-center justify-between gap-3 py-2.5">
                  <dt className="text-muted">Money leaving wallet today</dt>
                  <dd className="font-mono font-semibold text-[#0f8a5f]">0.0000 tUSD8</dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2.5">
                  <dt className="text-muted">Collectable amount at maturity</dt>
                  <dd className="font-mono font-semibold text-ink">{faceInput || "0"} tUSD8</dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2.5">
                  <dt className="text-muted">Earliest collection (validAfter)</dt>
                  <dd className="text-right font-mono text-ink">{previewDueDate}</dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2.5">
                  <dt className="text-muted">Collection deadline (validBefore)</dt>
                  <dd className="text-right font-mono text-ink">{previewPayBy}</dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2.5">
                  <dt className="text-muted">Sole authorized collector (to)</dt>
                  <dd className="text-right font-mono text-ink">{contractShort}</dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2.5">
                  <dt className="text-muted">Relayer tampering defense</dt>
                  <dd className="text-right text-ink">Nonce commits to supplier, face &amp; schedule</dd>
                </div>
              </dl>

              <div className="rounded-xl border border-hairline bg-elevated p-3.5 text-xs text-muted">
                <p className="font-semibold text-ink">No testnet tokens?</p>
                <p className="mt-1 leading-relaxed">
                  Return to the{" "}
                  <Link href="/" className="font-semibold text-brand-cobalt hover:underline">
                    Live Ledger
                  </Link>{" "}
                  and run the zero-wallet server sandbox to test draw, factor, hijacked-key defense, and dishonor in one
                  click.
                </p>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
