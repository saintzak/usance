"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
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
import { connectBrowserWallet, signTypedDataWithWallet } from "@/lib/client/wallet";

function generateSalt32(): Hex {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}` as Hex;
}

function formatReadableTimestamp(ms: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(ms));
}

export default function IssueBillPage() {
  const [supplier, setSupplier] = useState("");
  const [faceInput, setFaceInput] = useState("0.05");
  const [termSeconds, setTermSeconds] = useState(180);
  const [graceSeconds, setGraceSeconds] = useState(360);
  const [invoiceRef, setInvoiceRef] = useState("INV-2026-041");
  const [debtorAgentId, setDebtorAgentId] = useState("");

  const [walletAddr, setWalletAddr] = useState<Address | null>(null);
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
    try {
      const res = await connectBrowserWallet();
      setWalletAddr(res.address);
    } catch (err) {
      setError(toPlainError(err));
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

    if (!/^0x[0-9a-fA-F]{40}$/.test(supplier.trim())) {
      setError("Enter a valid 42-character supplier address (0x...).");
      return;
    }

    setSubmitting(true);
    try {
      const face = parseUsd8(faceInput);
      const nowSec = Math.floor(Date.now() / 1000);
      const dueAt = nowSec + Number(termSeconds);
      const payBy = dueAt + Math.max(MIN_GRACE_WINDOW, Number(graceSeconds));
      const salt = generateSalt32();
      const invoiceHash = computeSaltedInvoiceHash(
        JSON.stringify({ ref: invoiceRef.trim() || "INV-CUSTOM", face: faceInput, issuedAt: nowSec }),
        salt,
      );
      const useAgentId = debtorAgentId.trim().length > 0 && /^\d+$/.test(debtorAgentId.trim());
      const agentIdBig = useAgentId ? BigInt(debtorAgentId.trim()) : 0n;

      const terms = {
        debtor: walletAddr,
        supplier: supplier.trim() as Address,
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

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <p className="font-mono text-xs uppercase tracking-widest text-[#4c4a44]">Gasless EIP-3009 Issuance</p>
        <h1 className="font-serif text-3xl font-normal tracking-tight text-ink sm:text-4xl">
          Draw a post-dated trade bill
        </h1>
        <p className="max-w-2xl text-sm text-[#45433e]">
          Sign one off-chain EIP-3009 ReceiveWithAuthorization message. Zero tUSD8 moves today and zero tQDAY gas is
          needed. The relayer submits <code className="font-mono text-xs text-ink">draw()</code> and mints the ERC-721
          bill directly to your supplier.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <form onSubmit={handleSignAndDraw} className="ledger-card min-w-0 space-y-5 p-6 lg:col-span-7">
          <div className="rounded-md border border-hairline bg-canvas px-4 py-3 text-xs text-ink">
            <p className="font-medium">
              You are signing as the buyer: you promise to pay your supplier on the due date.
            </p>
            <p className="mt-0.5 text-[#45433e]">
              Your tUSD8 stays liquid in your wallet until maturity. Your supplier receives the transferable ERC-721
              bill immediately.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-4">
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted">Buyer Wallet (Debtor Signer)</p>
              <p className="mt-0.5 font-mono text-sm text-ink">
                {walletAddr ? shortAddress(walletAddr, 10, 6) : "Not connected"}
              </p>
            </div>
            {!walletAddr && (
              <button type="button" onClick={handleConnect} className="btn-secondary py-1.5 text-xs">
                Connect Wallet
              </button>
            )}
          </div>

          <div>
            <label htmlFor="supplier" className="block text-xs font-medium text-ink">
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
              <label htmlFor="face" className="block text-xs font-medium text-ink">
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
              <label htmlFor="invoiceRef" className="block text-xs font-medium text-ink">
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
              <label htmlFor="term" className="block text-xs font-medium text-ink">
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
              <label htmlFor="grace" className="block text-xs font-medium text-ink">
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
            <label htmlFor="agentId" className="block text-xs font-medium text-ink">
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

          {error && (
            <div
              role="alert"
              className="rounded-md border border-[#e7c4c4] bg-pastel-redBg px-4 py-3 text-xs text-pastel-redInk"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !walletAddr || !CHAIN_CONFIG.isConfigured}
            className="btn-primary w-full"
          >
            {!CHAIN_CONFIG.isConfigured
              ? "Contract pending deployment"
              : !walletAddr
                ? "Connect wallet to sign"
                : submitting
                  ? "Signing & Relaying..."
                  : "Sign Post-Dated Authorization & Mint Bill"}
          </button>

          {result && (
            <div className="rounded-md border border-hairline bg-pastel-greenBg/60 p-4 text-xs">
              <p className="font-medium text-pastel-greenInk">Bill minted on Aevum Testnet.</p>
              <div className="mt-2 flex flex-wrap gap-3 font-mono">
                <Link href={`/bill/${result.billId}`} className="text-ink underline">
                  Open Bill Dossier
                </Link>
                <a href={result.explorerUrl} target="_blank" rel="noreferrer" className="text-ink underline">
                  Explorer Tx {result.txHash.slice(0, 10)}...
                </a>
              </div>
              <p className="mt-2 break-all font-mono text-[11px] text-muted">
                Saved salt (keep privately to prove invoice reference): {result.salt}
              </p>
            </div>
          )}
        </form>

        {/* Plain-Language EIP-712 Signature Translator */}
        <aside className="ledger-card flex min-w-0 flex-col justify-between space-y-5 p-6 lg:col-span-5">
          <div className="space-y-4">
            <p className="font-mono text-[11px] uppercase tracking-widest text-[#4c4a44]">
              Plain-Language Signature Preview
            </p>
            <h2 className="font-serif text-2xl font-normal text-ink">What you&apos;re signing</h2>
            <p className="text-xs leading-relaxed text-[#45433e]">
              Wallets display EIP-3009 timestamps as raw Unix integers. Review these translated terms before signing:
            </p>

            <dl className="divide-y divide-hairline border-y border-hairline text-xs">
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-muted">Money leaving wallet today</dt>
                <dd className="font-mono font-medium text-pastel-greenInk">0.0000 tUSD8</dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-muted">Collectable amount at maturity</dt>
                <dd className="font-mono font-medium text-ink">{faceInput || "0"} tUSD8</dd>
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
                <dd className="text-right font-mono text-ink">
                  {CHAIN_CONFIG.isConfigured ? shortAddress(USANCE_ADDRESS) : "Contract pending deployment"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-muted">Relayer tampering defense</dt>
                <dd className="text-right text-ink">Nonce commits to supplier, face &amp; schedule</dd>
              </div>
            </dl>
          </div>

          <div className="rounded-md border border-hairline bg-canvas p-4 text-xs text-[#45433e]">
            <p className="font-medium text-ink">No testnet tokens?</p>
            <p className="mt-1">
              Return to the{" "}
              <Link href="/" className="text-ink underline">
                Live Ledger
              </Link>{" "}
              and run the closed-loop server sandbox to execute draw, factor, prompt-injection defense, maturity settle,
              and dishonor in one click.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
