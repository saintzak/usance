import { NextResponse } from "next/server";
import { toPlainError } from "@usance/sdk";
import { readBillDetail, readCreditLine } from "@/lib/server/ledger";
import { isValidUint256String } from "@/lib/server/validation";
import { PRIMARY_LINE_ID } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    if (!isValidUint256String(id)) {
      return NextResponse.json({ error: "Invalid bill ID format." }, { status: 400 });
    }
    const [detail, primaryLine] = await Promise.all([
      readBillDetail(BigInt(id)),
      readCreditLine(PRIMARY_LINE_ID),
    ]);
    if (!detail) {
      return NextResponse.json({ error: "Bill not found on UsanceBills." }, { status: 404 });
    }
    return NextResponse.json(
      { ...detail, primaryLine },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json({ error: toPlainError(err) }, { status: 502 });
  }
}
