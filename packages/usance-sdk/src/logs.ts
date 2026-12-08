// Adapted from Aevum Starter Kit (https://github.com/qday-io/aevum-starter-kit), MIT License, Copyright (c) 2026 PQA Labs.
import type { AbiEvent, Address, GetLogsReturnType, PublicClient } from "viem";
import { MAX_LOG_RANGE } from "./chain.js";

export interface ChunkedLogsArgs<E extends AbiEvent> {
  address: Address;
  event: E;
  args?: Record<string, unknown>;
  fromBlock: bigint;
  toBlock?: bigint;
  step?: bigint;
}

export async function getLogsChunked<E extends AbiEvent>(
  client: PublicClient,
  { address, event, args, fromBlock, toBlock, step = MAX_LOG_RANGE }: ChunkedLogsArgs<E>,
): Promise<GetLogsReturnType<E>> {
  if (step < 1n || step > MAX_LOG_RANGE) {
    throw new Error(`step must be between 1 and ${MAX_LOG_RANGE}`);
  }
  const end = toBlock ?? (await client.getBlockNumber());
  const out: unknown[] = [];
  for (let start = fromBlock; start <= end; start += step) {
    const stop = start + step - 1n > end ? end : start + step - 1n;
    const logs = await client.getLogs({
      address,
      event,
      args,
      fromBlock: start,
      toBlock: stop,
    } as Parameters<PublicClient["getLogs"]>[0]);
    out.push(...logs);
  }
  return out as GetLogsReturnType<E>;
}
