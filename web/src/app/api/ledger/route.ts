import { NextResponse } from "next/server";
import { toPlainError } from "@usance/sdk";
import { readLedgerSnapshot } from "@/lib/server/ledger";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const fresh = url.searchParams.get("fresh") === "1";
    const snapshot = await readLedgerSnapshot(40, { fresh });
    return NextResponse.json(snapshot, {
      headers: {
        "cache-control": fresh ? "no-store" : "public, s-maxage=5, stale-while-revalidate=30",
      },
    });
  } catch (err) {
    return NextResponse.json({ error: toPlainError(err) }, { status: 500 });
  }
}
