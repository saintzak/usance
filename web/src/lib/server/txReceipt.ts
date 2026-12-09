import type { Hex, PublicClient, TransactionReceipt } from "viem";

export class TxRevertedError extends Error {
  readonly txHash: Hex;
  constructor(txHash: Hex, context?: string) {
    super(
      context
        ? `${context} reverted on-chain (${txHash.slice(0, 12)}...).`
        : `Transaction reverted on-chain (${txHash.slice(0, 12)}...).`,
    );
    this.name = "TxRevertedError";
    this.txHash = txHash;
  }
}

export async function confirmReceiptOrThrow(
  client: Pick<PublicClient, "waitForTransactionReceipt">,
  hash: Hex,
  context?: string,
  timeoutMs = 25_000,
): Promise<TransactionReceipt> {
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: timeoutMs });
  if (receipt.status !== "success") {
    throw new TxRevertedError(hash, context);
  }
  return receipt;
}

export function classifyServerErrorStatus(err: unknown): number {
  if (err instanceof TxRevertedError) return 422;
  const errName = err instanceof Error ? err.name : "";
  if (errName === "HttpRequestError" || errName === "TimeoutError") return 502;
  const msg = err instanceof Error ? err.message : String(err);
  if (/timeout|timed out|fetch failed|econn|enotfound|http request failed|\b50[234]\b/i.test(msg)) {
    return 502;
  }
  if (/not configured|not enabled/i.test(msg)) {
    return 503;
  }
  return 400;
}
