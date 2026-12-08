"use client";

import {
  createWalletClient,
  custom,
  type Address,
  type Hex,
  type WalletClient,
} from "viem";
import { aevumTestnet, AEVUM_CHAIN_ID } from "@usance/sdk";
import { RPC_URL } from "../config";

interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
  }
}

export function hasBrowserWallet(): boolean {
  return typeof window !== "undefined" && Boolean(window.ethereum);
}

export async function connectBrowserWallet(): Promise<{
  address: Address;
  chainId: number;
  client: WalletClient;
}> {
  if (!window.ethereum) {
    throw new Error("No EVM browser wallet detected. Install MetaMask or Rabby, or use Sandbox Mode.");
  }
  const accounts = (await window.ethereum.request({ method: "eth_requestAccounts" })) as Address[];
  if (!accounts || accounts.length === 0) {
    throw new Error("No wallet account authorized.");
  }
  await ensureAevumNetwork();
  const chainHex = (await window.ethereum.request({ method: "eth_chainId" })) as string;
  const client = createWalletClient({
    account: accounts[0],
    chain: aevumTestnet,
    transport: custom(window.ethereum),
  });
  return {
    address: accounts[0],
    chainId: parseInt(chainHex, 16),
    client,
  };
}

export async function ensureAevumNetwork(): Promise<void> {
  if (!window.ethereum) return;
  const hexChainId = `0x${AEVUM_CHAIN_ID.toString(16)}`;
  try {
    await window.ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: hexChainId }],
    });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 4902) {
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: hexChainId,
            chainName: "QDay Aevum Testnet",
            nativeCurrency: { name: "Test QDAY", symbol: "tQDAY", decimals: 18 },
            rpcUrls: [RPC_URL],
            blockExplorerUrls: ["https://explorer-test.qday.info"],
          },
        ],
      });
      return;
    }
    throw err;
  }
}

export async function signTypedDataWithWallet(
  address: Address,
  typedData: {
    domain: Record<string, unknown>;
    types: Record<string, readonly { name: string; type: string }[]>;
    primaryType: string;
    message: Record<string, unknown>;
  },
): Promise<Hex> {
  if (!window.ethereum) throw new Error("No browser wallet found.");
  await ensureAevumNetwork();
  const client = createWalletClient({
    account: address,
    chain: aevumTestnet,
    transport: custom(window.ethereum),
  });
  return client.signTypedData({
    account: address,
    domain: typedData.domain,
    types: typedData.types,
    primaryType: typedData.primaryType,
    message: typedData.message,
  } as Parameters<WalletClient["signTypedData"]>[0]);
}
