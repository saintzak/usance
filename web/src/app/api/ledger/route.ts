import { NextResponse } from "next/server";
import { toPlainError } from "@usance/sdk";
import { readLedgerSnapshot } from "@/lib/server/ledger";
import { checkRateLimit, extractClientIp } from "@/lib/server/rateLimit";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    let fresh = url.searchParams.get("fresh") === "1";

    if (fresh) {
      const ip = extractClientIp(request);
      const limit = checkRateLimit({
        scope: "ledger_fresh",
        ip,
        perIpLimit: 20,
        perIpWindowMs: 60 * 1000,
        globalDailyLimit: 2000,
      });
      if (!limit.ok) {
        // Degrade gracefully to cached snapshot instead of breaking UI refreshes
        fresh = false;
      }
    }

    const snapshot = await readLedgerSnapshot(40, { fresh });
    return NextResponse.json(snapshot, {
      headers: {
        "cache-control": fresh ? "no-store" : "public, s-maxage=5, stale-while-revalidate=30",
      },
    });
  } catch (err) {
    return NextResponse.json({ error: toPlainError(err) }, { status: 502 });
  }
}
