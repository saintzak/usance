import { NextResponse } from "next/server";
import { z } from "zod";
import {
  computeDiscountBps,
  formatUsd8,
  toPlainError,
  txUrl,
  usanceBillsAbi,
} from "@usance/sdk";
import { CHAIN_CONFIG, PRIMARY_LINE_ID, USANCE_ADDRESS } from "@/lib/config";
import { getPublicClient, getServerWalletClient, writeSimulatedLegacy } from "@/lib/server/aevum";
import { readBillDetail, readCreditLine } from "@/lib/server/ledger";
import { checkRateLimit, extractClientIp } from "@/lib/server/rateLimit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const deskSchema = z.object({
  action: z.enum(["quote", "factor"]),
  billId: z.string().regex(/^\d+$/),
  lineId: z.string().regex(/^\d+$/).optional(),
});

export async function POST(request: Request) {
  if (!CHAIN_CONFIG.isConfigured) {
    return NextResponse.json({ error: "UsanceBills contract address is not configured." }, { status: 503 });
  }

  let parsed: z.infer<typeof deskSchema>;
  try {
    parsed = deskSchema.parse(await request.json());
  } catch (err) {
    return NextResponse.json({ error: `Invalid desk request: ${toPlainError(err)}` }, { status: 400 });
  }

  const ip = extractClientIp(request);
  const limit = checkRateLimit({
    scope: parsed.action === "factor" ? "desk_factor" : "desk_quote",
    ip,
    perIpLimit: parsed.action === "factor" ? 10 : 60,
    perIpWindowMs: 60 * 60 * 1000,
    globalDailyLimit: parsed.action === "factor" ? 60 : 600,
  });
  if (!limit.ok) {
    return NextResponse.json({ error: limit.reason }, { status: 429 });
  }

  const lineId = parsed.lineId ? BigInt(parsed.lineId) : PRIMARY_LINE_ID;
  const billId = BigInt(parsed.billId);
  const publicClient = getPublicClient();

  try {
    const [detail, line] = await Promise.all([readBillDetail(billId), readCreditLine(lineId)]);
    if (!detail) return NextResponse.json({ error: "Bill not found." }, { status: 404 });
    if (!line) return NextResponse.json({ error: `Credit line #${lineId} not found.` }, { status: 404 });

    const { bill, debtorAddressRecord, debtorAgentRecord, blockTimestamp } = detail;
    const face = BigInt(bill.face);
    const askPrice = BigInt(bill.listing.price);
    const maxAllowedPrice = (face * BigInt(10_000 - line.minDiscountBps)) / 10_000n;

    const [debtorAllowed, currentExposure] = await Promise.all([
      publicClient.readContract({
        address: USANCE_ADDRESS,
        abi: usanceBillsAbi,
        functionName: "lineDebtorAllowed",
        args: [lineId, bill.debtor],
      }),
      publicClient.readContract({
        address: USANCE_ADDRESS,
        abi: usanceBillsAbi,
        functionName: "lineDebtorExposure",
        args: [lineId, bill.debtor],
      }),
    ]);

    const checks = [
      {
        rule: "Line active & not revoked",
        pass: !line.revoked && blockTimestamp <= line.expiry,
        detail: line.revoked ? "Line revoked by treasury" : "Line active",
      },
      {
        rule: "Bill active & listed before maturity",
        pass: bill.status === 1 && bill.listing.active && blockTimestamp <= bill.listing.expiry && blockTimestamp < bill.dueAt,
        detail: bill.listing.active
          ? `Listed at ${formatUsd8(askPrice, 4)} tUSD8`
          : "Not currently listed for sale",
      },
      {
        rule: "EIP-3009 authorization unvoided",
        pass: !bill.authConsumed,
        detail: bill.authConsumed ? "Debtor already voided/consumed nonce on tUSD8" : "Authorization valid on tUSD8",
      },
      {
        rule: `Minimum discount floor (>= ${(line.minDiscountBps / 100).toFixed(2)}%)`,
        pass: bill.listing.active && askPrice <= maxAllowedPrice,
        detail: bill.listing.active
          ? `Offered ${(computeDiscountBps(face, askPrice) / 100).toFixed(2)}% (max allowed ${formatUsd8(maxAllowedPrice, 4)} tUSD8)`
          : `Max allowed price ${formatUsd8(maxAllowedPrice, 4)} tUSD8`,
      },
      {
        rule: "Debtor allowlist gate",
        pass: !line.requireDebtorAllowlist || debtorAllowed,
        detail: !line.requireDebtorAllowlist
          ? "Allowlist not required"
          : debtorAllowed
            ? "Debtor approved by treasury"
            : "Debtor not on treasury allowlist",
      },
      {
        rule: "Zero-dishonor credit check",
        pass:
          !line.requireZeroDishonor ||
          (debtorAddressRecord.dishonoredCount === 0 && (debtorAgentRecord?.dishonoredCount ?? 0) === 0),
        detail: `Address dishonors: ${debtorAddressRecord.dishonoredCount}${debtorAgentRecord ? ` | Agent owner dishonors: ${debtorAgentRecord.dishonoredCount}` : ""}`,
      },
      {
        rule: "Per-bill & debtor exposure caps",
        pass:
          face <= BigInt(line.maxBillFace) &&
          currentExposure + face <= BigInt(line.maxDebtorExposure) &&
          BigInt(line.spent) + askPrice <= BigInt(line.totalCap),
        detail: `Debtor exposure ${formatUsd8(currentExposure, 4)} + ${formatUsd8(face, 4)} / ${formatUsd8(BigInt(line.maxDebtorExposure), 4)} tUSD8`,
      },
      {
        rule: "Treasury allowance & balance",
        pass: BigInt(line.treasuryAllowance) >= askPrice && BigInt(line.treasuryBalance) >= askPrice,
        detail: `Treasury balance ${formatUsd8(BigInt(line.treasuryBalance), 4)} tUSD8`,
      },
    ];

    const approved = checks.every((c) => c.pass);

    if (parsed.action === "quote" || !approved) {
      return NextResponse.json({
        action: parsed.action,
        decision: approved ? "APPROVE" : "REFUSE",
        billId: parsed.billId,
        lineId: lineId.toString(),
        recommendedMaxPrice: maxAllowedPrice.toString(),
        checks,
      });
    }

    const desk = getServerWalletClient("SANDBOX_DESK_AGENT_PRIVATE_KEY");
    if (!desk) {
      return NextResponse.json({ error: "Desk agent signer is not configured." }, { status: 503 });
    }
    if (desk.account.address.toLowerCase() !== line.agent.toLowerCase()) {
      return NextResponse.json({ error: "Server desk key does not match this credit line's agent." }, { status: 403 });
    }

    const sim = await publicClient.simulateContract({
      account: desk.account,
      address: USANCE_ADDRESS,
      abi: usanceBillsAbi,
      functionName: "buyWithLine",
      args: [lineId, billId, askPrice],
    });
    const hash = await writeSimulatedLegacy(desk, sim.request);
    const receipt = await publicClient.waitForTransactionReceipt({ hash });

    return NextResponse.json({
      action: "factor",
      decision: "APPROVE",
      billId: parsed.billId,
      lineId: lineId.toString(),
      pricePaid: askPrice.toString(),
      txHash: hash,
      explorerUrl: txUrl(hash),
      status: receipt.status,
      checks,
    });
  } catch (err) {
    return NextResponse.json({ error: toPlainError(err) }, { status: 400 });
  }
}
