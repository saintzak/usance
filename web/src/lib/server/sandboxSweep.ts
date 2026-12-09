import { fiatTokenAbi, TUSD8_ADDRESS, usanceBillsAbi, type Address } from "@usance/sdk";
import { USANCE_ADDRESS } from "@/lib/config";
import { confirmOrThrow, getPublicClient, getServerWalletClient, writeSimulatedLegacy } from "@/lib/server/aevum";
import { invalidateLedgerCache } from "@/lib/server/ledger";

const SANDBOX_ASK_FAIR = 19_400n; // 0.0194 tUSD8

export async function runBoundedHouseSweep(opts: { maxTxs?: number; budgetMs?: number } = {}): Promise<{
  sweptCount: number;
  supplierRecycled: string;
}> {
  const maxTxs = opts.maxTxs ?? 4;
  const budgetMs = opts.budgetMs ?? 18_000;
  const startedAt = Date.now();

  const publicClient = getPublicClient();
  const relayer = getServerWalletClient("RELAYER_PRIVATE_KEY");
  const buyer = getServerWalletClient("SANDBOX_BUYER_PRIVATE_KEY");
  const supplier = getServerWalletClient("SANDBOX_SUPPLIER_PRIVATE_KEY");
  const defaulter = getServerWalletClient("SANDBOX_DEFAULTER_PRIVATE_KEY");

  if (!relayer || !buyer || !supplier) return { sweptCount: 0, supplierRecycled: "0" };

  let sweptCount = 0;
  let supplierRecycled = "0";

  try {
    const sweepBlock = await publicClient.getBlock({ blockTag: "latest" });
    const sweepNow = Number(sweepBlock.timestamp);
    const sweepDebtors: Address[] = [buyer.account.address];
    if (defaulter) sweepDebtors.push(defaulter.account.address);

    const idLists = await Promise.all(
      sweepDebtors.map((addr) =>
        publicClient
          .readContract({
            address: USANCE_ADDRESS,
            abi: usanceBillsAbi,
            functionName: "getDebtorBillIds",
            args: [addr],
          })
          .then((ids) => [...ids].slice(-8).reverse())
          .catch(() => [] as bigint[]),
      ),
    );
    const candidateIds = idLists.flat();

    const candidateBills = await Promise.all(
      candidateIds.map((id) =>
        publicClient
          .readContract({
            address: USANCE_ADDRESS,
            abi: usanceBillsAbi,
            functionName: "getBill",
            args: [id],
          })
          .then((b) => ({ id, bill: b }))
          .catch(() => null),
      ),
    );

    const minReserveMs = 8_000;
    for (const item of candidateBills) {
      if (!item || sweptCount >= maxTxs || budgetMs - (Date.now() - startedAt) < minReserveMs) break;
      if (Number(item.bill.status) !== 1) continue;
      if (sweepNow > Number(item.bill.dueAt) && sweepNow < Number(item.bill.payBy)) {
        try {
          const sim = await publicClient.simulateContract({
            account: relayer.account,
            address: USANCE_ADDRESS,
            abi: usanceBillsAbi,
            functionName: "settle",
            args: [item.id],
          });
          const h = await writeSimulatedLegacy(relayer, sim.request);
          await confirmOrThrow(h, "sweep settle()", minReserveMs);
          sweptCount++;
        } catch {}
      } else if (sweepNow >= Number(item.bill.payBy)) {
        try {
          const sim = await publicClient.simulateContract({
            account: relayer.account,
            address: USANCE_ADDRESS,
            abi: usanceBillsAbi,
            functionName: "dishonor",
            args: [item.id],
          });
          const h = await writeSimulatedLegacy(relayer, sim.request);
          await confirmOrThrow(h, "sweep dishonor()", minReserveMs);
          sweptCount++;
        } catch {}
      }
    }
  } catch {}

  // Closed-loop supplier tUSD8 recycling only if enough budget remains for confirmation.
  if (budgetMs - (Date.now() - startedAt) >= 8_000) {
    try {
      const supplierBal = await publicClient.readContract({
        address: TUSD8_ADDRESS,
        abi: fiatTokenAbi,
        functionName: "balanceOf",
        args: [supplier.account.address],
      });
      if (supplierBal >= SANDBOX_ASK_FAIR) {
        const sweepSim = await publicClient.simulateContract({
          account: supplier.account,
          address: TUSD8_ADDRESS,
          abi: fiatTokenAbi,
          functionName: "transfer",
          args: [buyer.account.address, supplierBal],
        });
        const sweepHash = await writeSimulatedLegacy(supplier, sweepSim.request);
        await confirmOrThrow(sweepHash, "supplier recycle transfer()", 8_000);
        supplierRecycled = supplierBal.toString();
      }
    } catch {}
  }

  if (sweptCount > 0 || supplierRecycled !== "0") {
    invalidateLedgerCache();
  }
  return { sweptCount, supplierRecycled };
}
