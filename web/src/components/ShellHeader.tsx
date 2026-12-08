"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { createPublicClient, http } from "viem";
import { aevumTestnet, fiatTokenAbi, formatUsd8, shortAddress, TUSD8_ADDRESS, type Address } from "@usance/sdk";
import { CHAIN_CONFIG, REPO_URL, RPC_URL } from "@/lib/config";
import { connectBrowserWallet, hasBrowserWallet } from "@/lib/client/wallet";

const NAV_ITEMS = [
  { href: "/", label: "Ledger" },
  { href: "/issue", label: "Issue Bill" },
  { href: "/desk", label: "Factoring Desk" },
];

export function ShellHeader() {
  const pathname = usePathname();
  const [account, setAccount] = useState<Address | null>(null);
  const [usdBalance, setUsdBalance] = useState<string | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    if (!account) {
      setUsdBalance(null);
      return;
    }
    const client = createPublicClient({ chain: aevumTestnet, transport: http(RPC_URL) });
    client
      .readContract({
        address: TUSD8_ADDRESS,
        abi: fiatTokenAbi,
        functionName: "balanceOf",
        args: [account],
      })
      .then((bal) => setUsdBalance(formatUsd8(bal, 2)))
      .catch(() => setUsdBalance(null));
  }, [account]);

  async function handleConnect() {
    setWalletError(null);
    if (!hasBrowserWallet()) {
      setWalletError("No browser wallet detected. Sandbox Mode works with zero wallet.");
      return;
    }
    setConnecting(true);
    try {
      const res = await connectBrowserWallet();
      setAccount(res.address);
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Could not connect wallet.");
    } finally {
      setConnecting(false);
    }
  }

  return (
    <header className="sticky top-0 z-30 border-b border-hairline bg-surface/95 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2.5 text-ink">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="2" y="3" width="20" height="18" rx="3" stroke="#171717" strokeWidth="1.75" />
              <path d="M6.5 9H17.5M6.5 13H13.5M6.5 17H11" stroke="#171717" strokeWidth="1.75" strokeLinecap="round" />
              <circle cx="17" cy="16" r="2.2" fill="#2B5B30" />
            </svg>
            <span className="font-serif text-xl font-semibold tracking-tight">Usance</span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-1 sm:flex">
            {NAV_ITEMS.map((item) => {
              const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    active ? "bg-canvas text-ink" : "text-muted hover:text-ink"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="hidden items-center gap-1.5 rounded-md border border-hairline bg-canvas px-2.5 py-1 font-mono text-xs text-muted md:inline-flex">
            <span className="h-1.5 w-1.5 rounded-full bg-pastel-greenInk" />
            Aevum {CHAIN_CONFIG.chainId}
          </span>

          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="hidden rounded-md px-2.5 py-1.5 text-xs font-medium text-muted hover:text-ink md:inline-flex"
          >
            Source
          </a>

          {account ? (
            <div className="flex items-center gap-2 rounded-md border border-hairline bg-canvas px-3 py-1.5 font-mono text-xs">
              <span className="text-ink">{shortAddress(account)}</span>
              {usdBalance !== null && <span className="text-muted">{usdBalance} tUSD8</span>}
            </div>
          ) : (
            <button type="button" onClick={handleConnect} disabled={connecting} className="btn-primary py-1.5 text-xs">
              {connecting ? "Connecting..." : "Connect Wallet"}
            </button>
          )}
        </div>
      </div>

      {/* Mobile navigation strip */}
      <nav aria-label="Mobile Primary" className="flex items-center gap-1 border-t border-hairline px-4 py-2 sm:hidden">
        {NAV_ITEMS.map((item) => {
          const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                active ? "bg-canvas text-ink" : "text-muted"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      {walletError && (
        <div className="border-t border-hairline bg-pastel-amberBg px-4 py-2 text-center text-xs text-pastel-amberInk">
          {walletError}
        </div>
      )}
    </header>
  );
}
