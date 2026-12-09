/**
 * Resolves an accurate <= 900-block window around an on-chain Unix timestamp on chains with
 * ~1s nominal blocks that may drift over hours or days (respecting Aevum's 1,000-block getLogs cap).
 */
export interface BlockTimestampReader {
  getBlock(args: { blockNumber: bigint }): Promise<{ timestamp: bigint }>;
}

export async function resolveBlockWindowForTimestamp(
  reader: BlockTimestampReader,
  currentBlock: bigint,
  currentTs: number,
  targetTs: number,
  deployBlock: bigint,
  halfWindow = 450n,
): Promise<{ centerBlock: bigint; fromBlock: bigint; toBlock: bigint }> {
  const clamp = (b: bigint) => (b < deployBlock ? deployBlock : b > currentBlock ? currentBlock : b);

  const delta = BigInt(Math.max(0, currentTs - targetTs));
  let est = clamp(currentBlock > delta ? currentBlock - delta : deployBlock);

  // Up to 3 Newton-style timestamp corrections handle arbitrary block-time drift over days/weeks.
  for (let i = 0; i < 3; i++) {
    try {
      const blk = await reader.getBlock({ blockNumber: est });
      const errSec = targetTs - Number(blk.timestamp);
      if (Math.abs(errSec) <= 180) break;
      const next = clamp(est + BigInt(errSec));
      if (next === est) break;
      est = next;
    } catch {
      break;
    }
  }

  const fromBlock = est > halfWindow ? (est - halfWindow < deployBlock ? deployBlock : est - halfWindow) : deployBlock;
  let toBlock = est + halfWindow > currentBlock ? currentBlock : est + halfWindow;
  if (toBlock - fromBlock > 950n) {
    toBlock = fromBlock + 950n;
  }
  return { centerBlock: est, fromBlock, toBlock };
}
