import { formatUnits, parseUnits } from "viem";
import { TUSD8_DECIMALS } from "./chain.js";

export function formatUsd8(raw: bigint, decimalsToShow = 2): string {
  const num = Number(formatUnits(raw, TUSD8_DECIMALS));
  if (!Number.isFinite(num)) return formatUnits(raw, TUSD8_DECIMALS);
  return num.toLocaleString("en-US", {
    minimumFractionDigits: decimalsToShow,
    maximumFractionDigits: Math.max(decimalsToShow, 4),
  });
}

export function parseUsd8(input: string): bigint {
  return parseUnits(input.trim(), TUSD8_DECIMALS);
}

export function shortAddress(addr: string, head = 6, tail = 4): string {
  if (!addr || addr.length <= head + tail + 2) return addr;
  return `${addr.slice(0, head)}...${addr.slice(-tail)}`;
}

export function computeDiscountBps(face: bigint, price: bigint): number {
  if (face <= 0n || price >= face) return 0;
  return Number(((face - price) * 10_000n) / face);
}

export function formatCountdown(secondsRemaining: number): string {
  if (secondsRemaining <= 0) return "Matured";
  const hrs = Math.floor(secondsRemaining / 3600);
  const mins = Math.floor((secondsRemaining % 3600) / 60);
  const secs = Math.floor(secondsRemaining % 60);
  if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, "0")}s`;
  return `${secs}s`;
}
