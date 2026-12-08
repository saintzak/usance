// Adapted from Aevum Starter Kit (https://github.com/qday-io/aevum-starter-kit), MIT License, Copyright (c) 2026 PQA Labs.
import { defineChain, type Address, type Chain } from "viem";

export const AEVUM_CHAIN_ID = 44005;
export const AEVUM_FORK_CHAIN_ID = 440050;
export const MAX_LOG_RANGE = 1000n;

export const TUSD8_ADDRESS: Address = "0x456569838f1d43009A91ebA4263147Afd7233483";
export const TUSD8_DECIMALS = 6;
export const ERC8004_IDENTITY_REGISTRY: Address = "0xF45E7f39Caba1d2055f613970575a7e7069636Be";

export const aevumTestnet: Chain = defineChain({
  id: AEVUM_CHAIN_ID,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "Test QDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://rpc-test.qday.info"] },
  },
  blockExplorers: {
    default: { name: "Aevum Explorer", url: "https://explorer-test.qday.info" },
  },
  contracts: {
    multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" },
  },
  testnet: true,
});

export const EXPLORER_BASE = "https://explorer-test.qday.info";

export function txUrl(hash: string): string {
  return `${EXPLORER_BASE}/tx/${hash}`;
}

export function addressUrl(address: string): string {
  return `${EXPLORER_BASE}/address/${address}`;
}
