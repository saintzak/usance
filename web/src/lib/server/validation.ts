import { z } from "zod";

const MAX_UINT256 = (1n << 256n) - 1n;

export function isValidUint256String(val: string): boolean {
  if (!/^\d+$/.test(val) || val.length > 78) return false;
  try {
    const n = BigInt(val);
    return n >= 0n && n <= MAX_UINT256;
  } catch {
    return false;
  }
}

export const uint256StrSchema = z
  .string()
  .refine(isValidUint256String, "Must be a valid unsigned 256-bit integer.");
