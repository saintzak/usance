"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { createPublicClient, http, type Address, type Hex, type WalletClient } from "viem";
import { aevumTestnet, fiatTokenAbi, formatUsd8, TUSD8_ADDRESS } from "@usance/sdk";
import { RPC_URL } from "@/lib/config";
import { connectBrowserWallet, hasBrowserWallet } from "@/lib/client/wallet";

const clientPublic = createPublicClient({
  chain: aevumTestnet,
  transport: http(RPC_URL),
});

export async function waitForClientReceipt(hash: Hex, context = "Transaction"): Promise<void> {
  const receipt = await clientPublic.waitForTransactionReceipt({
    hash,
    timeout: 30_000,
  });
  if (receipt.status !== "success") {
    throw new Error(`${context} reverted on-chain.`);
  }
}

export async function fetchLatestChainTimestamp(): Promise<number> {
  try {
    const block = await clientPublic.getBlock({ blockTag: "latest" });
    return Number(block.timestamp);
  } catch {
    return Math.floor(Date.now() / 1000);
  }
}

interface WalletContextValue {
  account: Address | null;
  usdBalance: string | null;
  connecting: boolean;
  walletError: string | null;
  connect: () => Promise<{ address: Address; chainId: number; client: WalletClient } | null>;
  clearError: () => void;
  refreshBalance: () => Promise<void>;
}

const WalletContext = createContext<WalletContextValue>({
  account: null,
  usdBalance: null,
  connecting: false,
  walletError: null,
  connect: async () => null,
  clearError: () => {},
  refreshBalance: async () => {},
});

export function WalletProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Address | null>(null);
  const [usdBalance, setUsdBalance] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);

  const refreshBalance = useCallback(async () => {
    if (!account) {
      setUsdBalance(null);
      return;
    }
    try {
      const bal = await clientPublic.readContract({
        address: TUSD8_ADDRESS,
        abi: fiatTokenAbi,
        functionName: "balanceOf",
        args: [account],
      });
      setUsdBalance(formatUsd8(bal, 2));
    } catch {
      setUsdBalance(null);
    }
  }, [account]);

  useEffect(() => {
    refreshBalance();
  }, [refreshBalance]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.ethereum) return;
    const eth = window.ethereum;
    let active = true;

    eth
      .request({ method: "eth_accounts" })
      .then((accs) => {
        if (!active) return;
        const list = Array.isArray(accs) ? (accs as Address[]) : [];
        setAccount(list[0] ?? null);
      })
      .catch(() => {});

    const handleAccountsChanged = (accs: unknown) => {
      const list = Array.isArray(accs) ? (accs as Address[]) : [];
      setAccount(list[0] ?? null);
      setWalletError(null);
    };

    const handleChainChanged = () => {
      setWalletError(null);
    };

    eth.on?.("accountsChanged", handleAccountsChanged);
    eth.on?.("chainChanged", handleChainChanged);
    return () => {
      active = false;
      eth.removeListener?.("accountsChanged", handleAccountsChanged);
      eth.removeListener?.("chainChanged", handleChainChanged);
    };
  }, []);

  const connect = useCallback(async () => {
    setWalletError(null);
    if (!hasBrowserWallet()) {
      setWalletError("No browser wallet detected. One-click Live Sandbox works with zero wallet.");
      return null;
    }
    setConnecting(true);
    try {
      const res = await connectBrowserWallet();
      setAccount(res.address);
      return res;
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : "Could not connect wallet.");
      return null;
    } finally {
      setConnecting(false);
    }
  }, []);

  const clearError = useCallback(() => setWalletError(null), []);

  const value = useMemo(
    () => ({
      account,
      usdBalance,
      connecting,
      walletError,
      connect,
      clearError,
      refreshBalance,
    }),
    [account, usdBalance, connecting, walletError, connect, clearError, refreshBalance],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletContextValue {
  return useContext(WalletContext);
}
