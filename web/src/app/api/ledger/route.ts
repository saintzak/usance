import { NextResponse } from "next/server";
import { toPlainError } from "@usance/sdk";
import { readLedgerSnapshot } from "@/lib/server/ledger";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const snapshot = await readLedgerSnapshot(40);
    return NextResponse.json(snapshot, {
      headers: { "cache-control": "no-store" },
    });
  } catch (err) {
    return NextResponse.json({ error: toPlainError(err) }, { status: 500 });
  }
}
