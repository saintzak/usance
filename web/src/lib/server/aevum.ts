import {
  createPublicClient,
  createWalletClient,
  http,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { aevumTestnet } from "@usance/sdk";
import { RPC_URL } from "../config";
import { enqueueForAddress } from "./txQueue";
import { validateServerPrivateKeyHex } from "./keyGuard";
import { classifyServerErrorStatus, confirmReceiptOrThrow, TxRevertedError } from "./txReceipt";

export { classifyServerErrorStatus, confirmReceiptOrThrow, TxRevertedError };

export const LEGACY_GAS_PRICE = 1_000_000_000n; // 1 gwei on Aevum Testnet

let cachedPublicClient: PublicClient | null = null;

export function getPublicClient(): PublicClient {
  if (!cachedPublicClient) {
    cachedPublicClient = createPublicClient({
      chain: aevumTestnet,
      transport: http(RPC_URL, {
        batch: { batchSize: 40, wait: 10 },
        retryCount: 2,
        timeout: 15_000,
      }),
    });
  }
  return cachedPublicClient;
}

export async function confirmOrThrow(hash: Hex, context?: string, timeoutMs = 25_000): Promise<TransactionReceipt> {
  return confirmReceiptOrThrow(getPublicClient(), hash, context, timeoutMs);
}

export async function writeSimulatedLegacy(
  wallet: { account: PrivateKeyAccount; client: WalletClient },
  simRequest: {
    address: Address;
    abi: readonly unknown[];
    functionName: string;
    args?: readonly unknown[];
  },
): Promise<Hex> {
  return enqueueForAddress(wallet.account.address, async () => {
    const publicClient = getPublicClient();
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const nonce = await publicClient.getTransactionCount({
          address: wallet.account.address,
          blockTag: "pending",
        });
        return await wallet.client.writeContract({
          account: wallet.account,
          chain: aevumTestnet,
          address: simRequest.address,
          abi: simRequest.abi,
          functionName: simRequest.functionName,
          args: simRequest.args,
          nonce,
          type: "legacy",
          gasPrice: LEGACY_GAS_PRICE,
        } as Parameters<WalletClient["writeContract"]>[0]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const isNonceRace = /nonce too low|replacement transaction underpriced|already known/i.test(msg);
        if (isNonceRace && attempt === 0) {
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }
        if (isNonceRace) {
          throw new Error("Demo relayer is busy with a concurrent transaction. Please retry in a few seconds.");
        }
        throw err;
      }
    }
    throw new Error("Transaction submission failed after retry.");
  });
}

export function getServerAccount(envKey: string): PrivateKeyAccount | null {
  const raw = process.env[envKey]?.trim();
  if (!raw) return null;
  return privateKeyToAccount(validateServerPrivateKeyHex(raw, envKey));
}

export function getServerWalletClient(envKey: string): { account: PrivateKeyAccount; client: WalletClient } | null {
  const account = getServerAccount(envKey);
  if (!account) return null;
  const client = createWalletClient({
    account,
    chain: aevumTestnet,
    transport: http(RPC_URL, { retryCount: 2, timeout: 20_000 }),
  });
  return { account, client };
}

export function getSandboxAddresses(): {
  relayer: Address | null;
  buyer: Address | null;
  supplier: Address | null;
  deskAgent: Address | null;
  defaulter: Address | null;
} {
  return {
    relayer: getServerAccount("RELAYER_PRIVATE_KEY")?.address ?? null,
    buyer: getServerAccount("SANDBOX_BUYER_PRIVATE_KEY")?.address ?? null,
    supplier: getServerAccount("SANDBOX_SUPPLIER_PRIVATE_KEY")?.address ?? null,
    deskAgent: getServerAccount("SANDBOX_DESK_AGENT_PRIVATE_KEY")?.address ?? null,
    defaulter: getServerAccount("SANDBOX_DEFAULTER_PRIVATE_KEY")?.address ?? null,
  };
}
