import { readLedgerSnapshot } from "@/lib/server/ledger";
import { LedgerDashboard } from "@/components/LedgerDashboard";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const snapshot = await readLedgerSnapshot(40);
  return <LedgerDashboard initial={snapshot} />;
}
