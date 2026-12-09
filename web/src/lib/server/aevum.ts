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
import { classifyServerErrorStatus, confirmReceiptOrThrow, TxRevertedError } from "./txReceipt";

export { classifyServerErrorStatus, confirmReceiptOrThrow, TxRevertedError };

// Public Foundry/Hardhat default test private keys — strictly refused on live Aevum 44005.
const FORBIDDEN_PUBLIC_KEYS = new Set([
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c3711e15141b007a6",
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
]);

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
  const normalized = (raw.startsWith("0x") ? raw : `0x${raw}`).toLowerCase() as Hex;
  if (!/^0x[0-9a-f]{64}$/.test(normalized)) {
    throw new Error(`${envKey} is malformed.`);
  }
  if (FORBIDDEN_PUBLIC_KEYS.has(normalized)) {
    throw new Error(`${envKey} uses a public Anvil/Hardhat key, which is refused on Aevum 44005.`);
  }
  return privateKeyToAccount(normalized);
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
