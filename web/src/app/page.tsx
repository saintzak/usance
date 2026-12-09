import { readLedgerSnapshot, type LedgerSnapshot } from "@/lib/server/ledger";
import { LedgerDashboard } from "@/components/LedgerDashboard";
import { CHAIN_CONFIG, USANCE_ADDRESS } from "@/lib/config";
import { getSandboxAddresses } from "@/lib/server/aevum";

export const dynamic = "force-dynamic";

function fallbackLedgerSnapshot(): LedgerSnapshot {
  const sandbox = getSandboxAddresses();
  return {
    configured: CHAIN_CONFIG.isConfigured,
    stale: true,
    chainId: CHAIN_CONFIG.chainId,
    usanceAddress: USANCE_ADDRESS,
    blockNumber: "0",
    blockTimestamp: Math.floor(Date.now() / 1000),
    totalBills: 0,
    vettedScopeActive: false,
    vettedBillCount: 0,
    stats: {
      activeCount: 0,
      listedCount: 0,
      settledCount: 0,
      dishonoredCount: 0,
      lapsedCount: 0,
      vettedGoodSettled: 0,
      vettedGoodDishonored: 0,
      stagedDefaulterDishonored: 0,
      activeFace: "0",
      settledFace: "0",
      dishonoredFace: "0",
    },
    bills: [],
    primaryLine: null,
    recentDeskDecisions: [],
    capabilities: {
      relayerEnabled: Boolean(sandbox.relayer),
      sandboxEnabled: Boolean(sandbox.relayer && sandbox.buyer && sandbox.supplier && sandbox.deskAgent),
      defaulterEnabled: Boolean(sandbox.relayer && sandbox.defaulter && sandbox.supplier),
      deskEnabled: Boolean(sandbox.deskAgent),
    },
  };
}

export default async function HomePage() {
  let snapshot: LedgerSnapshot;
  try {
    snapshot = await readLedgerSnapshot(40);
  } catch {
    snapshot = fallbackLedgerSnapshot();
  }
  return <LedgerDashboard initial={snapshot} />;
}
