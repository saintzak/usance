"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowUpRight, Wallet } from "@phosphor-icons/react";
import { createPublicClient, http } from "viem";
import { aevumTestnet, fiatTokenAbi, formatUsd8, shortAddress, TUSD8_ADDRESS, type Address } from "@usance/sdk";
import { CHAIN_CONFIG, REPO_URL, RPC_URL } from "@/lib/config";
import { connectBrowserWallet, hasBrowserWallet } from "@/lib/client/wallet";
import { BytecodeBadge } from "@/components/ui/BytecodeBadge";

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
      setWalletError("No browser wallet detected. One-click Live Sandbox works with zero wallet.");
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

  const isHome = pathname === "/";

  return (
    <header
      className={`sticky top-0 z-30 bg-[#07382E] text-vault-text ${
        isHome ? "border-b border-transparent" : "border-b border-white/10"
      }`}
    >
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-6">
          <Link href="/" className="group flex items-center gap-2.5 text-white">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#e6c77e]/45 bg-[#0a4337] shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="2.5" y="4" width="19" height="16" rx="2.5" stroke="#E6C77E" strokeWidth="1.75" />
                <path d="M6.5 9.5H17.5M6.5 13H13M6.5 16.5H10.5" stroke="#F1F7F4" strokeWidth="1.65" strokeLinecap="round" />
                <circle cx="16.8" cy="15.4" r="2.1" fill="#84EEBF" />
              </svg>
            </span>
            <span className="font-display text-lg font-bold tracking-[-0.02em] text-white">Usance</span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-1 sm:flex">
            {NAV_ITEMS.map((item) => {
              const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? "border border-white/15 bg-[#0c4a3d] text-white"
                      : "text-vault-muted hover:bg-white/5 hover:text-white"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="hidden items-center gap-1.5 rounded-full border border-white/15 bg-[#08392f] px-3 py-1 font-mono text-[11px] text-[#d6ece2] md:inline-flex">
            <span className="h-1.5 w-1.5 rounded-full bg-vault-mint" />
            Aevum {CHAIN_CONFIG.chainId}
          </span>

          <BytecodeBadge variant="header" />

          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="hidden items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium text-vault-muted transition-colors hover:bg-white/5 hover:text-white md:inline-flex"
          >
            Source
            <ArrowUpRight size={13} weight="bold" />
          </a>

          {account ? (
            <div className="flex items-center gap-2 rounded-full border border-[#84eebf]/35 bg-[#093e33] px-3 py-1.5 font-mono text-xs text-white">
              <span>{shortAddress(account)}</span>
              {usdBalance !== null && <span className="text-vault-mint">{usdBalance} tUSD8</span>}
            </div>
          ) : (
            <button
              type="button"
              onClick={handleConnect}
              disabled={connecting}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#e6c77e]/45 bg-[#0a4337] px-3.5 py-1.5 text-xs font-semibold text-[#f3e4bd] transition-colors hover:border-[#e6c77e]/80 hover:bg-[#0e5243] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-cobalt disabled:opacity-60"
            >
              <Wallet size={14} weight="duotone" className="text-[#e6c77e]" />
              {connecting ? "Connecting..." : "Connect Wallet"}
            </button>
          )}
        </div>
      </div>

      {/* Mobile navigation strip */}
      <nav aria-label="Mobile Primary" className="flex items-center gap-1 border-t border-white/10 px-4 py-2 sm:hidden">
        {NAV_ITEMS.map((item) => {
          const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                active ? "bg-[#0d4d3f] text-white" : "text-vault-muted"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      {walletError && (
        <div className="border-t border-[#e6c77e]/30 bg-[#1a332b] px-4 py-2 text-center text-xs text-[#f4dfb0]">
          {walletError}
        </div>
      )}
    </header>
  );
}
