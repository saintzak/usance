import { NextResponse } from "next/server";
import { toPlainError, type Hex } from "@usance/sdk";
import { CHAIN_CONFIG, USANCE_ADDRESS } from "@/lib/config";
import { getPublicClient } from "@/lib/server/aevum";
import { verifyDeployedBytecode, type BytecodeVerificationResult } from "@/lib/server/verifyBytecode";

export const dynamic = "force-dynamic";

interface CachedProof {
  expiresAt: number;
  payload: BytecodeVerificationResult & { usanceAddress: string };
}

let cached: CachedProof | null = null;

export async function GET() {
  if (!CHAIN_CONFIG.isConfigured) {
    return NextResponse.json(
      { error: "UsanceBills contract address is not configured." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  const now = Date.now();
  if (cached && cached.expiresAt > now) {
    return NextResponse.json(cached.payload, {
      headers: { "cache-control": "public, s-maxage=300, stale-while-revalidate=600" },
    });
  }

  try {
    const publicClient = getPublicClient();
    const code = (await publicClient.getCode({ address: USANCE_ADDRESS })) ?? ("0x" as Hex);
    const result = verifyDeployedBytecode(code);
    const payload = {
      ...result,
      usanceAddress: USANCE_ADDRESS,
    };

    if (result.codeBytes === 0) {
      return NextResponse.json(
        { ...payload, error: "RPC returned empty bytecode for contract address." },
        { status: 503, headers: { "cache-control": "no-store" } },
      );
    }

    const verified = result.match && result.immutablesValid;
    if (verified) {
      cached = { expiresAt: now + 5 * 60 * 1000, payload };
      return NextResponse.json(payload, {
        headers: { "cache-control": "public, s-maxage=300, stale-while-revalidate=600" },
      });
    }

    return NextResponse.json(payload, {
      headers: { "cache-control": "no-store" },
    });
  } catch (err) {
    return NextResponse.json(
      { error: toPlainError(err) },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}
