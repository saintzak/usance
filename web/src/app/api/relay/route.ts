import { NextResponse } from "next/server";
import { z } from "zod";
import { toPlainError, txUrl, usanceBillsAbi, type Address, type Hex } from "@usance/sdk";
import { CHAIN_CONFIG, USANCE_ADDRESS } from "@/lib/config";
import {
  TxRevertedError,
  classifyServerErrorStatus,
  confirmOrThrow,
  getPublicClient,
  getServerWalletClient,
  writeSimulatedLegacy,
} from "@/lib/server/aevum";
import { invalidateLedgerCache } from "@/lib/server/ledger";
import { checkRateLimit, extractClientIp } from "@/lib/server/rateLimit";
import { uint256StrSchema } from "@/lib/server/validation";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const addressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/) as z.ZodType<Address>;
const bytes32Schema = z.string().regex(/^0x[0-9a-fA-F]{64}$/) as z.ZodType<Hex>;
const hexSchema = z.string().regex(/^0x[0-9a-fA-F]+$/) as z.ZodType<Hex>;

const relaySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("draw"),
    terms: z.object({
      debtor: addressSchema,
      supplier: addressSchema,
      face: uint256StrSchema,
      dueAt: z.number().int().positive(),
      payBy: z.number().int().positive(),
      invoiceHash: bytes32Schema,
      debtorAgentId: uint256StrSchema,
      useAgentId: z.boolean(),
    }),
    debtorSig: hexSchema,
  }),
  z.object({
    action: z.literal("buy"),
    billId: uint256StrSchema,
    expectedPrice: uint256StrSchema,
    buyer: addressSchema,
    validAfter: z.number().int().nonnegative(),
    validBefore: z.number().int().positive(),
    buyerSig: hexSchema,
  }),
  z.object({
    action: z.literal("settle"),
    billId: uint256StrSchema,
  }),
  z.object({
    action: z.literal("protest"),
    billId: uint256StrSchema,
  }),
  z.object({
    action: z.literal("dishonor"),
    billId: uint256StrSchema,
  }),
]);

const MIN_RELAY_USD = 1_000n; // 0.001 tUSD8 floor prevents dust gas griefing.
const MAX_RELAY_USD = 5_000_000n; // 5.00 tUSD8 cap prevents junk bills from skewing demo KPIs.
const MAX_BUY_WINDOW_SEC = 7_200; // 2 hours max buyer auth window.

export async function POST(request: Request) {
  if (!CHAIN_CONFIG.isConfigured) {
    return NextResponse.json({ error: "UsanceBills contract address is not configured." }, { status: 503 });
  }

  const ip = extractClientIp(request);
  const limit = checkRateLimit({
    scope: "relay",
    ip,
    perIpLimit: 25,
    perIpWindowMs: 60 * 60 * 1000,
    globalDailyLimit: 200,
  });
  if (!limit.ok) {
    return NextResponse.json(
      { error: limit.reason },
      { status: 429, headers: { "retry-after": String(limit.retryAfterSec) } },
    );
  }

  const relayer = getServerWalletClient("RELAYER_PRIVATE_KEY");
  if (!relayer) {
    return NextResponse.json({ error: "Gasless relayer is not enabled on this deployment." }, { status: 503 });
  }

  let parsed: z.infer<typeof relaySchema>;
  try {
    parsed = relaySchema.parse(await request.json());
  } catch (err) {
    return NextResponse.json({ error: `Invalid relay payload: ${toPlainError(err)}` }, { status: 400 });
  }

  const publicClient = getPublicClient();

  try {
    if (parsed.action === "draw") {
      const face = BigInt(parsed.terms.face);
      if (face < MIN_RELAY_USD || face > MAX_RELAY_USD) {
        return NextResponse.json(
          { error: "Relayed bill face must be between 0.001 and 5.00 tUSD8." },
          { status: 400 },
        );
      }
      const args = [
        {
          debtor: parsed.terms.debtor,
          supplier: parsed.terms.supplier,
          face,
          dueAt: parsed.terms.dueAt,
          payBy: parsed.terms.payBy,
          invoiceHash: parsed.terms.invoiceHash,
          debtorAgentId: BigInt(parsed.terms.debtorAgentId),
          useAgentId: parsed.terms.useAgentId,
        },
        parsed.debtorSig,
      ] as const;

      const sim = await publicClient.simulateContract({
        account: relayer.account,
        address: USANCE_ADDRESS,
        abi: usanceBillsAbi,
        functionName: "draw",
        args,
      });
      const hash = await writeSimulatedLegacy(relayer, sim.request);
      const receipt = await confirmOrThrow(hash, "draw()");
      invalidateLedgerCache();
      return NextResponse.json({
        action: "draw",
        billId: sim.result.toString(),
        txHash: hash,
        explorerUrl: txUrl(hash),
        status: receipt.status,
      });
    }

    if (parsed.action === "buy") {
      const price = BigInt(parsed.expectedPrice);
      if (price < MIN_RELAY_USD || price > MAX_RELAY_USD) {
        return NextResponse.json(
          { error: "Relayed purchase price must be between 0.001 and 5.00 tUSD8." },
          { status: 400 },
        );
      }
      if (parsed.validBefore - parsed.validAfter > MAX_BUY_WINDOW_SEC) {
        return NextResponse.json({ error: "Buyer signature validity window cannot exceed 2 hours." }, { status: 400 });
      }
      const sim = await publicClient.simulateContract({
        account: relayer.account,
        address: USANCE_ADDRESS,
        abi: usanceBillsAbi,
        functionName: "buy",
        args: [
          BigInt(parsed.billId),
          price,
          parsed.buyer,
          BigInt(parsed.validAfter),
          BigInt(parsed.validBefore),
          parsed.buyerSig,
        ],
      });
      const hash = await writeSimulatedLegacy(relayer, sim.request);
      const receipt = await confirmOrThrow(hash, "buy()");
      invalidateLedgerCache();
      return NextResponse.json({
        action: "buy",
        billId: parsed.billId,
        txHash: hash,
        explorerUrl: txUrl(hash),
        status: receipt.status,
      });
    }

    const fnName = parsed.action;
    const sim = await publicClient.simulateContract({
      account: relayer.account,
      address: USANCE_ADDRESS,
      abi: usanceBillsAbi,
      functionName: fnName,
      args: [BigInt(parsed.billId)],
    });
    const hash = await writeSimulatedLegacy(relayer, sim.request);
    const receipt = await confirmOrThrow(hash, `${fnName}()`);
    invalidateLedgerCache();
    return NextResponse.json({
      action: fnName,
      billId: parsed.billId,
      txHash: hash,
      explorerUrl: txUrl(hash),
      status: receipt.status,
    });
  } catch (err) {
    if (err instanceof TxRevertedError) {
      return NextResponse.json(
        { error: err.message, txHash: err.txHash, explorerUrl: txUrl(err.txHash) },
        { status: 422 },
      );
    }
    return NextResponse.json({ error: toPlainError(err) }, { status: classifyServerErrorStatus(err) });
  }
}
