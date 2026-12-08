import {
  fiatTokenAbi,
  usanceBillsAbi,
  TUSD8_ADDRESS,
  type Address,
  type Hex,
} from "@usance/sdk";
import { CHAIN_CONFIG, PRIMARY_LINE_ID, USANCE_ADDRESS } from "../config";
import { getPublicClient, getSandboxAddresses } from "./aevum";

export interface BillSnapshot {
  billId: string;
  nonceHex: Hex;
  debtor: Address;
  supplier: Address;
  holder: Address;
  face: string;
  dueAt: number;
  payBy: number;
  drawnAt: number;
  protestedAt: number;
  resolvedAt: number;
  status: number;
  invoiceHash: Hex;
  creditKey: Hex;
  debtorAgentId: string;
  agentVerified: boolean;
  authConsumed: boolean;
  activeLineId: string;
  vetted: boolean;
  listing: {
    active: boolean;
    price: string;
    expiry: number;
    version: string;
  };
}

export interface CreditRecordSnapshot {
  activeCount: number;
  settledCount: number;
  dishonoredCount: number;
  lapsedCount: number;
  uniqueSuppliersSettled: number;
  activeFace: string;
  totalSettledFace: string;
  totalDishonoredFace: string;
}

export interface CreditLineSnapshot {
  lineId: string;
  treasury: Address;
  agent: Address;
  totalCap: string;
  spent: string;
  maxBillFace: string;
  maxDebtorExposure: string;
  maxTerm: number;
  expiry: number;
  minDiscountBps: number;
  minDistinctSuppliers: number;
  requireZeroDishonor: boolean;
  requireVerifiedAgent: boolean;
  requireDebtorAllowlist: boolean;
  revoked: boolean;
  treasuryBalance: string;
  treasuryAllowance: string;
}

export interface LedgerSnapshot {
  configured: boolean;
  chainId: number;
  usanceAddress: Address;
  blockNumber: string;
  blockTimestamp: number;
  totalBills: number;
  vettedScopeActive: boolean;
  vettedBillCount: number;
  stats: {
    activeCount: number;
    listedCount: number;
    settledCount: number;
    dishonoredCount: number;
    lapsedCount: number;
    activeFace: string;
    settledFace: string;
    dishonoredFace: string;
  };
  bills: BillSnapshot[];
  primaryLine: CreditLineSnapshot | null;
  capabilities: {
    relayerEnabled: boolean;
    sandboxEnabled: boolean;
    defaulterEnabled: boolean;
    deskEnabled: boolean;
  };
}

export async function readCreditLine(lineId: bigint): Promise<CreditLineSnapshot | null> {
  if (!CHAIN_CONFIG.isConfigured) return null;
  const client = getPublicClient();
  const res = await client.readContract({
    address: USANCE_ADDRESS,
    abi: usanceBillsAbi,
    functionName: "creditLines",
    args: [lineId],
  });
  const treasury = res[0];
  if (treasury === "0x0000000000000000000000000000000000000000") return null;

  const [treasuryBalance, treasuryAllowance] = await Promise.all([
    client.readContract({
      address: TUSD8_ADDRESS,
      abi: fiatTokenAbi,
      functionName: "balanceOf",
      args: [treasury],
    }),
    client.readContract({
      address: TUSD8_ADDRESS,
      abi: fiatTokenAbi,
      functionName: "allowance",
      args: [treasury, USANCE_ADDRESS],
    }),
  ]);

  return {
    lineId: lineId.toString(),
    treasury,
    agent: res[1],
    totalCap: res[2].toString(),
    spent: res[3].toString(),
    maxBillFace: res[4].toString(),
    maxDebtorExposure: res[5].toString(),
    maxTerm: Number(res[6]),
    expiry: Number(res[7]),
    minDiscountBps: Number(res[8]),
    minDistinctSuppliers: Number(res[9]),
    requireZeroDishonor: res[10],
    requireVerifiedAgent: res[11],
    requireDebtorAllowlist: res[12],
    revoked: res[13],
    treasuryBalance: treasuryBalance.toString(),
    treasuryAllowance: treasuryAllowance.toString(),
  };
}

export async function readBillDetail(billId: bigint): Promise<{
  bill: BillSnapshot;
  debtorAddressRecord: CreditRecordSnapshot;
  debtorAgentRecord: CreditRecordSnapshot | null;
  debtorUsdBalance: string;
  debtorBlacklisted: boolean;
  blockTimestamp: number;
} | null> {
  if (!CHAIN_CONFIG.isConfigured) return null;
  const client = getPublicClient();
  const [block, rawBill] = await Promise.all([
    client.getBlock({ blockTag: "latest" }),
    client.readContract({
      address: USANCE_ADDRESS,
      abi: usanceBillsAbi,
      functionName: "getBill",
      args: [billId],
    }),
  ]);
  if (rawBill.status === 0) return null;

  const nonceHex = `0x${billId.toString(16).padStart(64, "0")}` as Hex;
  const [holder, listing, activeLineId, authConsumed, addrRec, agentRec, debtorUsdBalance, debtorBlacklisted] =
    await Promise.all([
      client.readContract({
        address: USANCE_ADDRESS,
        abi: usanceBillsAbi,
        functionName: "ownerOf",
        args: [billId],
      }),
      client.readContract({
        address: USANCE_ADDRESS,
        abi: usanceBillsAbi,
        functionName: "listings",
        args: [billId],
      }),
      client.readContract({
        address: USANCE_ADDRESS,
        abi: usanceBillsAbi,
        functionName: "billActiveLine",
        args: [billId],
      }),
      client.readContract({
        address: TUSD8_ADDRESS,
        abi: fiatTokenAbi,
        functionName: "authorizationState",
        args: [rawBill.debtor, nonceHex],
      }),
      client.readContract({
        address: USANCE_ADDRESS,
        abi: usanceBillsAbi,
        functionName: "addressRecords",
        args: [rawBill.debtor],
      }),
      rawBill.agentVerified
        ? client.readContract({
            address: USANCE_ADDRESS,
            abi: usanceBillsAbi,
            functionName: "agentRecords",
            args: [rawBill.creditKey],
          })
        : Promise.resolve(null),
      client.readContract({
        address: TUSD8_ADDRESS,
        abi: fiatTokenAbi,
        functionName: "balanceOf",
        args: [rawBill.debtor],
      }),
      client.readContract({
        address: TUSD8_ADDRESS,
        abi: fiatTokenAbi,
        functionName: "isBlacklisted",
        args: [rawBill.debtor],
      }),
    ]);

  const mapRec = (r: readonly [number, number, number, number, number, bigint, bigint, bigint]): CreditRecordSnapshot => ({
    activeCount: Number(r[0]),
    settledCount: Number(r[1]),
    dishonoredCount: Number(r[2]),
    lapsedCount: Number(r[3]),
    uniqueSuppliersSettled: Number(r[4]),
    activeFace: r[5].toString(),
    totalSettledFace: r[6].toString(),
    totalDishonoredFace: r[7].toString(),
  });

  return {
    bill: {
      billId: billId.toString(),
      nonceHex,
      debtor: rawBill.debtor,
      supplier: rawBill.supplier,
      holder,
      face: rawBill.face.toString(),
      dueAt: Number(rawBill.dueAt),
      payBy: Number(rawBill.payBy),
      drawnAt: Number(rawBill.drawnAt),
      protestedAt: Number(rawBill.protestedAt),
      resolvedAt: Number(rawBill.resolvedAt),
      status: Number(rawBill.status),
      invoiceHash: rawBill.invoiceHash,
      creditKey: rawBill.creditKey,
      debtorAgentId: rawBill.debtorAgentId.toString(),
      agentVerified: rawBill.agentVerified,
      authConsumed,
      activeLineId: activeLineId.toString(),
      vetted: true,
      listing: {
        price: listing[0].toString(),
        expiry: Number(listing[1]),
        version: listing[2].toString(),
        active: listing[3],
      },
    },
    debtorAddressRecord: mapRec(addrRec),
    debtorAgentRecord: agentRec ? mapRec(agentRec) : null,
    debtorUsdBalance: debtorUsdBalance.toString(),
    debtorBlacklisted,
    blockTimestamp: Number(block.timestamp),
  };
}

export async function readLedgerSnapshot(maxBills = 40): Promise<LedgerSnapshot> {
  const sandbox = getSandboxAddresses();
  const capabilities = {
    relayerEnabled: Boolean(sandbox.relayer),
    sandboxEnabled: Boolean(sandbox.relayer && sandbox.buyer && sandbox.supplier && sandbox.deskAgent),
    defaulterEnabled: Boolean(sandbox.relayer && sandbox.defaulter && sandbox.supplier),
    deskEnabled: Boolean(sandbox.deskAgent),
  };

  const client = getPublicClient();
  const block = await client.getBlock({ blockTag: "latest" });

  if (!CHAIN_CONFIG.isConfigured) {
    return {
      configured: false,
      chainId: CHAIN_CONFIG.chainId,
      usanceAddress: USANCE_ADDRESS,
      blockNumber: block.number.toString(),
      blockTimestamp: Number(block.timestamp),
      totalBills: 0,
      vettedScopeActive: false,
      vettedBillCount: 0,
      stats: {
        activeCount: 0,
        listedCount: 0,
        settledCount: 0,
        dishonoredCount: 0,
        lapsedCount: 0,
        activeFace: "0",
        settledFace: "0",
        dishonoredFace: "0",
      },
      bills: [],
      primaryLine: null,
      capabilities,
    };
  }

  const [totalBillsBig, primaryLine] = await Promise.all([
    client.readContract({
      address: USANCE_ADDRESS,
      abi: usanceBillsAbi,
      functionName: "billCount",
    }),
    readCreditLine(PRIMARY_LINE_ID),
  ]);

  const totalBills = Number(totalBillsBig);
  const start = Math.max(0, totalBills - maxBills);
  const ids =
    totalBills > 0
      ? await client.readContract({
          address: USANCE_ADDRESS,
          abi: usanceBillsAbi,
          functionName: "getBillIds",
          args: [BigInt(start), BigInt(maxBills)],
        })
      : [];

  // Show newest first
  const reversed = [...ids].reverse();
  const rawBills: Omit<BillSnapshot, "vetted">[] = [];

  for (const id of reversed) {
    const nonceHex = `0x${id.toString(16).padStart(64, "0")}` as Hex;
    const [rawBill, holder, listing, activeLineId] = await Promise.all([
      client.readContract({
        address: USANCE_ADDRESS,
        abi: usanceBillsAbi,
        functionName: "getBill",
        args: [id],
      }),
      client.readContract({
        address: USANCE_ADDRESS,
        abi: usanceBillsAbi,
        functionName: "ownerOf",
        args: [id],
      }),
      client.readContract({
        address: USANCE_ADDRESS,
        abi: usanceBillsAbi,
        functionName: "listings",
        args: [id],
      }),
      client.readContract({
        address: USANCE_ADDRESS,
        abi: usanceBillsAbi,
        functionName: "billActiveLine",
        args: [id],
      }),
    ]);
    const authConsumed = await client
      .readContract({
        address: TUSD8_ADDRESS,
        abi: fiatTokenAbi,
        functionName: "authorizationState",
        args: [rawBill.debtor, nonceHex],
      })
      .catch(() => false);

    rawBills.push({
      billId: id.toString(),
      nonceHex,
      debtor: rawBill.debtor,
      supplier: rawBill.supplier,
      holder,
      face: rawBill.face.toString(),
      dueAt: Number(rawBill.dueAt),
      payBy: Number(rawBill.payBy),
      drawnAt: Number(rawBill.drawnAt),
      protestedAt: Number(rawBill.protestedAt),
      resolvedAt: Number(rawBill.resolvedAt),
      status: Number(rawBill.status),
      invoiceHash: rawBill.invoiceHash,
      creditKey: rawBill.creditKey,
      debtorAgentId: rawBill.debtorAgentId.toString(),
      agentVerified: rawBill.agentVerified,
      authConsumed,
      activeLineId: activeLineId.toString(),
      listing: {
        price: listing[0].toString(),
        expiry: Number(listing[1]),
        version: listing[2].toString(),
        active: listing[3],
      },
    });
  }

  // Filter headline KPIs to vetted debtors (sandbox + primary credit-line allowlist) so external junk bills cannot skew hero metrics.
  const knownDebtors = new Set<string>();
  if (sandbox.buyer) knownDebtors.add(sandbox.buyer.toLowerCase());
  if (sandbox.defaulter) knownDebtors.add(sandbox.defaulter.toLowerCase());

  if (primaryLine?.requireDebtorAllowlist) {
    const uniqueDebtors = Array.from(new Set(rawBills.map((b) => b.debtor)));
    const allowFlags = await Promise.all(
      uniqueDebtors.map((d) =>
        client
          .readContract({
            address: USANCE_ADDRESS,
            abi: usanceBillsAbi,
            functionName: "lineDebtorAllowed",
            args: [PRIMARY_LINE_ID, d],
          })
          .catch(() => false),
      ),
    );
    uniqueDebtors.forEach((d, idx) => {
      if (allowFlags[idx]) knownDebtors.add(d.toLowerCase());
    });
  }

  const vettedScopeActive = knownDebtors.size > 0;
  let vettedBillCount = 0;
  let activeCount = 0;
  let listedCount = 0;
  let settledCount = 0;
  let dishonoredCount = 0;
  let lapsedCount = 0;
  let activeFace = 0n;
  let settledFace = 0n;
  let dishonoredFace = 0n;

  const bills: BillSnapshot[] = rawBills.map((b) => {
    const isVetted = !vettedScopeActive || knownDebtors.has(b.debtor.toLowerCase());
    if (isVetted) {
      vettedBillCount++;
      const faceBig = BigInt(b.face);
      if (b.status === 1) {
        activeCount++;
        activeFace += faceBig;
        if (b.listing.active) listedCount++;
      } else if (b.status === 2) {
        settledCount++;
        settledFace += faceBig;
      } else if (b.status === 3) {
        dishonoredCount++;
        dishonoredFace += faceBig;
      } else if (b.status === 4) {
        lapsedCount++;
      }
    }
    return { ...b, vetted: isVetted };
  });

  return {
    configured: true,
    chainId: CHAIN_CONFIG.chainId,
    usanceAddress: USANCE_ADDRESS,
    blockNumber: block.number.toString(),
    blockTimestamp: Number(block.timestamp),
    totalBills,
    vettedScopeActive,
    vettedBillCount,
    stats: {
      activeCount,
      listedCount,
      settledCount,
      dishonoredCount,
      lapsedCount,
      activeFace: activeFace.toString(),
      settledFace: settledFace.toString(),
      dishonoredFace: dishonoredFace.toString(),
    },
    bills,
    primaryLine,
    capabilities,
  };
}
