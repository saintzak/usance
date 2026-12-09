import { parseAbiItem } from "viem";
import {
  fiatTokenAbi,
  usanceBillsAbi,
  TUSD8_ADDRESS,
  type Address,
  type Hex,
} from "@usance/sdk";
import { CHAIN_CONFIG, DEPLOY_BLOCK, PRIMARY_LINE_ID, USANCE_ADDRESS } from "../config";
import { getPublicClient, getSandboxAddresses } from "./aevum";
import { resolveBlockWindowForTimestamp } from "./blockWindow";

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
  isStagedDefaulter: boolean;
  listing: {
    active: boolean;
    price: string;
    expiry: number;
    version: string;
  };
}

export interface BillTxHistory {
  drawTx?: Hex;
  factorTx?: Hex;
  factorPrice?: string;
  cancelAuthTx?: Hex;
  settleTx?: Hex;
  dishonorTx?: Hex;
  lapseTx?: Hex;
}

export interface DeskDecisionRecord {
  kind: "APPROVED" | "REFUSED";
  label: string;
  billId?: string;
  detail: string;
  txHash: Hex;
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
  /** Exact on-chain lineDebtorExposure(lineId, sandboxBuyer) reading */
  sandboxDebtorExposure: string;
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
  stale?: boolean;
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
    vettedGoodSettled: number;
    vettedGoodDishonored: number;
    stagedDefaulterDishonored: number;
    activeFace: string;
    settledFace: string;
    dishonoredFace: string;
  };
  bills: BillSnapshot[];
  primaryLine: CreditLineSnapshot | null;
  recentDeskDecisions: DeskDecisionRecord[];
  capabilities: {
    relayerEnabled: boolean;
    sandboxEnabled: boolean;
    defaulterEnabled: boolean;
    deskEnabled: boolean;
  };
}

const EV_BILL_DRAWN = parseAbiItem(
  "event BillDrawn(uint256 indexed billId, address indexed debtor, address indexed supplier, uint128 face, uint40 dueAt, uint40 payBy, bytes32 invoiceHash, uint256 debtorAgentId, bool agentVerified)",
);
const EV_BILL_SOLD = parseAbiItem(
  "event BillSold(uint256 indexed billId, address indexed seller, address indexed buyer, uint128 price, uint256 lineId)",
);
const EV_BILL_SETTLED = parseAbiItem(
  "event BillSettled(uint256 indexed billId, address indexed debtor, address indexed holder, uint128 face)",
);
const EV_BILL_DISHONORED = parseAbiItem(
  "event BillDishonored(uint256 indexed billId, address indexed debtor, address indexed holder, uint128 face, uint8 reason)",
);
const EV_BILL_LAPSED = parseAbiItem(
  "event BillLapsed(uint256 indexed billId, address indexed debtor, address indexed holder, uint128 face)",
);
const EV_AUTH_CANCELED = parseAbiItem(
  "event AuthorizationCanceled(address indexed authorizer, bytes32 indexed nonce)",
);

// Pinned genesis Aevum 44005 deployment proofs (so /desk always displays verified APPROVED + REFUSED proofs beyond 950 blocks).
const PINNED_DEPLOYMENT_PROOFS: DeskDecisionRecord[] = [
  {
    kind: "APPROVED",
    label: "Bought via Line #1",
    billId: "39039366263173352503846750767019772137442524246140467437164563099205158501810",
    detail: "Paid 0.0485 tUSD8 (3.00% discount · ERC-721 routed to Treasury)",
    txHash: "0x3eb3b9d4bb3e1f9b9091306bb903bf4ebbbcc6b069ae8c33a925ad7007477339",
  },
  {
    kind: "REFUSED",
    label: "DiscountBelowFloor",
    billId: "58702222156136103088647798160296093889882789633636649685705847063934114791412",
    detail: "0.0200 tUSD8 at 0% discount -> reverted on-chain (0x5bec58ea)",
    txHash: "0x9bddbe8c1d9783f4f76368133a9f6cb9f5cea1331ef8ba87d2133be49849b473",
  },
  {
    kind: "REFUSED",
    label: "DebtorHasDishonor",
    billId: "83519562120308706168133325248190793387474564371231253942993426114242581380517",
    detail: "0.0200 tUSD8 by dishonored debtor -> reverted on-chain (0x32dea882)",
    txHash: "0xc8781252e039968ad49430f981d35aec9311c655ebfde136a5694d652b55dd09",
  },
];

export async function readCreditLine(lineId: bigint): Promise<CreditLineSnapshot | null> {
  if (!CHAIN_CONFIG.isConfigured) return null;
  const client = getPublicClient();
  const sandbox = getSandboxAddresses();
  const res = await client.readContract({
    address: USANCE_ADDRESS,
    abi: usanceBillsAbi,
    functionName: "creditLines",
    args: [lineId],
  });
  const treasury = res[0];
  if (treasury === "0x0000000000000000000000000000000000000000") return null;

  const [treasuryBalance, treasuryAllowance, sandboxDebtorExposure] = await Promise.all([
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
    sandbox.buyer
      ? client
          .readContract({
            address: USANCE_ADDRESS,
            abi: usanceBillsAbi,
            functionName: "lineDebtorExposure",
            args: [lineId, sandbox.buyer],
          })
          .catch(() => 0n)
      : Promise.resolve(0n),
  ]);

  return {
    lineId: lineId.toString(),
    treasury,
    agent: res[1],
    totalCap: res[2].toString(),
    spent: res[3].toString(),
    maxBillFace: res[4].toString(),
    maxDebtorExposure: res[5].toString(),
    sandboxDebtorExposure: sandboxDebtorExposure.toString(),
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

export async function readBillDetail(
  billId: bigint,
  opts: { withHistory?: boolean } = { withHistory: true },
): Promise<{
  bill: BillSnapshot;
  txHistory: BillTxHistory;
  debtorAddressRecord: CreditRecordSnapshot;
  debtorAgentRecord: CreditRecordSnapshot | null;
  debtorUsdBalance: string;
  debtorBlacklisted: boolean;
  blockTimestamp: number;
} | null> {
  if (!CHAIN_CONFIG.isConfigured) return null;
  const client = getPublicClient();
  const sandbox = getSandboxAddresses();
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
  const currentTs = Number(block.timestamp);
  const deployBlk = DEPLOY_BLOCK > 0n ? DEPLOY_BLOCK : 0n;
  const withHistory = opts.withHistory !== false;

  const [
    holder,
    listing,
    activeLineId,
    authConsumed,
    addrRec,
    agentRec,
    debtorUsdBalance,
    debtorBlacklisted,
  ] = await Promise.all([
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

  let txHistory: BillTxHistory = {};
  if (withHistory) {
    // Timestamp-corrected block windows survive multi-day block-time drift cleanly within 1,000-block RPC caps.
    const [drawWin, resolveWin] = await Promise.all([
      resolveBlockWindowForTimestamp(client, block.number, currentTs, Number(rawBill.drawnAt), deployBlk),
      Number(rawBill.resolvedAt) > 0
        ? resolveBlockWindowForTimestamp(client, block.number, currentTs, Number(rawBill.resolvedAt), deployBlk)
        : Promise.resolve(null),
    ]);
    const effResolveWin = resolveWin ?? drawWin;
    const distinctWindows =
      effResolveWin.fromBlock !== drawWin.fromBlock || effResolveWin.toBlock !== drawWin.toBlock;

    const [drawLogs, soldLogsDraw, soldLogsResolve, settleLogs, dishonorLogs, lapseLogs, cancelLogsRes, cancelLogsDraw] =
      await Promise.all([
        client
          .getLogs({
            address: USANCE_ADDRESS,
            event: EV_BILL_DRAWN,
            args: { billId },
            fromBlock: drawWin.fromBlock,
            toBlock: drawWin.toBlock,
          })
          .catch(() => []),
        client
          .getLogs({
            address: USANCE_ADDRESS,
            event: EV_BILL_SOLD,
            args: { billId },
            fromBlock: drawWin.fromBlock,
            toBlock: drawWin.toBlock,
          })
          .catch(() => []),
        distinctWindows
          ? client
              .getLogs({
                address: USANCE_ADDRESS,
                event: EV_BILL_SOLD,
                args: { billId },
                fromBlock: effResolveWin.fromBlock,
                toBlock: effResolveWin.toBlock,
              })
              .catch(() => [])
          : Promise.resolve([]),
        Number(rawBill.status) === 2
          ? client
              .getLogs({
                address: USANCE_ADDRESS,
                event: EV_BILL_SETTLED,
                args: { billId },
                fromBlock: effResolveWin.fromBlock,
                toBlock: effResolveWin.toBlock,
              })
              .catch(() => [])
          : Promise.resolve([]),
        Number(rawBill.status) === 3
          ? client
              .getLogs({
                address: USANCE_ADDRESS,
                event: EV_BILL_DISHONORED,
                args: { billId },
                fromBlock: effResolveWin.fromBlock,
                toBlock: effResolveWin.toBlock,
              })
              .catch(() => [])
          : Promise.resolve([]),
        Number(rawBill.status) === 4
          ? client
              .getLogs({
                address: USANCE_ADDRESS,
                event: EV_BILL_LAPSED,
                args: { billId },
                fromBlock: effResolveWin.fromBlock,
                toBlock: effResolveWin.toBlock,
              })
              .catch(() => [])
          : Promise.resolve([]),
        Number(rawBill.status) === 3
          ? client
              .getLogs({
                address: TUSD8_ADDRESS,
                event: EV_AUTH_CANCELED,
                args: { authorizer: rawBill.debtor, nonce: nonceHex },
                fromBlock: effResolveWin.fromBlock,
                toBlock: effResolveWin.toBlock,
              })
              .catch(() => [])
          : Promise.resolve([]),
        Number(rawBill.status) === 3 && distinctWindows
          ? client
              .getLogs({
                address: TUSD8_ADDRESS,
                event: EV_AUTH_CANCELED,
                args: { authorizer: rawBill.debtor, nonce: nonceHex },
                fromBlock: drawWin.fromBlock,
                toBlock: drawWin.toBlock,
              })
              .catch(() => [])
          : Promise.resolve([]),
      ]);

    const soldLogs = [...soldLogsDraw, ...soldLogsResolve];
    const lastSold = soldLogs.length > 0 ? soldLogs[soldLogs.length - 1] : null;
    const cancelLogs = cancelLogsRes.length > 0 ? cancelLogsRes : cancelLogsDraw;

    txHistory = {
      drawTx: drawLogs[0]?.transactionHash,
      factorTx: lastSold?.transactionHash,
      factorPrice: lastSold?.args?.price ? lastSold.args.price.toString() : undefined,
      cancelAuthTx: cancelLogs[0]?.transactionHash,
      settleTx: settleLogs[0]?.transactionHash,
      dishonorTx: dishonorLogs[0]?.transactionHash,
      lapseTx: lapseLogs[0]?.transactionHash,
    };
  }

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

  const isStagedDefaulter = Boolean(
    sandbox.defaulter && rawBill.debtor.toLowerCase() === sandbox.defaulter.toLowerCase(),
  );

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
      isStagedDefaulter,
      listing: {
        price: listing[0].toString(),
        expiry: Number(listing[1]),
        version: listing[2].toString(),
        active: listing[3],
      },
    },
    txHistory,
    debtorAddressRecord: mapRec(addrRec),
    debtorAgentRecord: agentRec ? mapRec(agentRec) : null,
    debtorUsdBalance: debtorUsdBalance.toString(),
    debtorBlacklisted,
    blockTimestamp: currentTs,
  };
}

interface CachedLedger {
  fetchedAt: number;
  expiresAt: number;
  maxBills: number;
  snapshot: LedgerSnapshot;
}

let cachedLedger: CachedLedger | null = null;
let lastGoodSnapshot: LedgerSnapshot | null = null;
let inflightLedger: Promise<LedgerSnapshot> | null = null;
let ledgerGen = 0;

export function invalidateLedgerCache(): void {
  ledgerGen += 1;
  cachedLedger = null;
}

export async function readLedgerSnapshot(
  maxBills = 40,
  opts?: { fresh?: boolean },
): Promise<LedgerSnapshot> {
  const now = Date.now();
  // Protect QDay RPC from rapid ?fresh=1 loops: treat cache < 2s old as fresh.
  if (cachedLedger && cachedLedger.maxBills === maxBills) {
    if (opts?.fresh && now - cachedLedger.fetchedAt < 2_000) {
      return cachedLedger.snapshot;
    }
    if (!opts?.fresh && cachedLedger.expiresAt > now) {
      return cachedLedger.snapshot;
    }
  }

  // Single-flight: concurrent visitors share ONE batched RPC rebuild.
  if (inflightLedger && !opts?.fresh) {
    return inflightLedger;
  }

  const myGen = ledgerGen;
  const run = buildLedgerSnapshot(maxBills)
    .then((snap) => {
      if (myGen === ledgerGen) {
        cachedLedger = { fetchedAt: Date.now(), expiresAt: Date.now() + 8_000, maxBills, snapshot: snap };
      }
      lastGoodSnapshot = snap;
      return snap;
    })
    .catch((err) => {
      if (lastGoodSnapshot) {
        return { ...lastGoodSnapshot, stale: true };
      }
      throw err;
    })
    .finally(() => {
      if (inflightLedger === run) inflightLedger = null;
    });

  inflightLedger = run;
  return run;
}

async function buildLedgerSnapshot(maxBills: number): Promise<LedgerSnapshot> {
  const sandbox = getSandboxAddresses();
  const capabilities = {
    relayerEnabled: Boolean(sandbox.relayer),
    sandboxEnabled: Boolean(sandbox.relayer && sandbox.buyer && sandbox.supplier && sandbox.deskAgent),
    defaulterEnabled: Boolean(sandbox.relayer && sandbox.defaulter && sandbox.supplier),
    deskEnabled: Boolean(sandbox.deskAgent),
  };

  const client = getPublicClient();
  const block = await client.getBlock({ blockTag: "latest" });
  const nowSec = Number(block.timestamp);

  if (!CHAIN_CONFIG.isConfigured) {
    return {
      configured: false,
      chainId: CHAIN_CONFIG.chainId,
      usanceAddress: USANCE_ADDRESS,
      blockNumber: block.number.toString(),
      blockTimestamp: nowSec,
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
      capabilities,
    };
  }

  const [totalBillsBig, primaryLine, buyerRec, defaulterRec] = await Promise.all([
    client.readContract({
      address: USANCE_ADDRESS,
      abi: usanceBillsAbi,
      functionName: "billCount",
    }),
    readCreditLine(PRIMARY_LINE_ID),
    sandbox.buyer
      ? client
          .readContract({
            address: USANCE_ADDRESS,
            abi: usanceBillsAbi,
            functionName: "addressRecords",
            args: [sandbox.buyer],
          })
          .catch(() => null)
      : Promise.resolve(null),
    sandbox.defaulter
      ? client
          .readContract({
            address: USANCE_ADDRESS,
            abi: usanceBillsAbi,
            functionName: "addressRecords",
            args: [sandbox.defaulter],
          })
          .catch(() => null)
      : Promise.resolve(null),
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

  const reversed = [...ids].reverse();

  // Batched via viem HTTP JSON-RPC batching (batchSize=40) into <= 4 HTTP requests.
  const coreBills = await Promise.all(
    reversed.map(async (id) => {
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
      return { id, nonceHex, rawBill, holder, listing, activeLineId };
    }),
  );

  const uniqueDebtors = Array.from(new Set(coreBills.map((c) => c.rawBill.debtor)));
  const logStart = block.number > 950n ? block.number - 950n : 0n;
  const fromBlk = DEPLOY_BLOCK > logStart ? DEPLOY_BLOCK : logStart;

  const [authFlags, allowFlags, soldLogs] = await Promise.all([
    Promise.all(
      coreBills.map(({ rawBill, nonceHex }) =>
        client
          .readContract({
            address: TUSD8_ADDRESS,
            abi: fiatTokenAbi,
            functionName: "authorizationState",
            args: [rawBill.debtor, nonceHex],
          })
          .catch(() => false),
      ),
    ),
    primaryLine?.requireDebtorAllowlist
      ? Promise.all(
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
        )
      : Promise.resolve([] as boolean[]),
    client
      .getLogs({
        address: USANCE_ADDRESS,
        event: EV_BILL_SOLD,
        fromBlock: fromBlk,
        toBlock: block.number,
      })
      .catch(() => []),
  ]);

  const rawBills: Omit<BillSnapshot, "vetted" | "isStagedDefaulter">[] = coreBills.map(
    ({ id, nonceHex, rawBill, holder, listing, activeLineId }, idx) => ({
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
      authConsumed: authFlags[idx] ?? false,
      activeLineId: activeLineId.toString(),
      listing: {
        price: listing[0].toString(),
        expiry: Number(listing[1]),
        version: listing[2].toString(),
        active: listing[3],
      },
    }),
  );

  const knownDebtors = new Set<string>();
  const defaulterLower = sandbox.defaulter?.toLowerCase() ?? null;
  if (sandbox.buyer) knownDebtors.add(sandbox.buyer.toLowerCase());
  if (defaulterLower) knownDebtors.add(defaulterLower);

  if (primaryLine?.requireDebtorAllowlist) {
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
  let vettedGoodSettled = 0;
  let vettedGoodDishonored = 0;
  let stagedDefaulterDishonored = 0;
  let activeFace = 0n;
  let settledFace = 0n;
  let dishonoredFace = 0n;

  const bills: BillSnapshot[] = rawBills.map((b) => {
    const debtorLower = b.debtor.toLowerCase();
    const isStagedDefaulter = Boolean(defaulterLower && debtorLower === defaulterLower);
    const isVetted = !vettedScopeActive || knownDebtors.has(debtorLower);
    if (isVetted) {
      vettedBillCount++;
      const faceBig = BigInt(b.face);
      const effectiveListed = b.status === 1 && b.listing.active && nowSec <= b.listing.expiry && nowSec < b.dueAt;
      if (b.status === 1) {
        activeCount++;
        activeFace += faceBig;
        if (effectiveListed) listedCount++;
      } else if (b.status === 2) {
        settledCount++;
        settledFace += faceBig;
        if (!isStagedDefaulter) vettedGoodSettled++;
      } else if (b.status === 3) {
        dishonoredCount++;
        dishonoredFace += faceBig;
        if (isStagedDefaulter) stagedDefaulterDishonored++;
        else vettedGoodDishonored++;
      } else if (b.status === 4) {
        lapsedCount++;
      }
    }
    return { ...b, vetted: isVetted, isStagedDefaulter };
  });

  // When totalBills exceeds our 40-bill display slice, use exact on-chain lifetime addressRecords so KPIs never shrink.
  if (totalBills > maxBills && (buyerRec || defaulterRec)) {
    const bActive = buyerRec ? Number(buyerRec[0]) : 0;
    const bSettled = buyerRec ? Number(buyerRec[1]) : 0;
    const bDishon = buyerRec ? Number(buyerRec[2]) : 0;
    const bLapsed = buyerRec ? Number(buyerRec[3]) : 0;
    const dActive = defaulterRec ? Number(defaulterRec[0]) : 0;
    const dSettled = defaulterRec ? Number(defaulterRec[1]) : 0;
    const dDishon = defaulterRec ? Number(defaulterRec[2]) : 0;
    const dLapsed = defaulterRec ? Number(defaulterRec[3]) : 0;

    vettedBillCount = bActive + bSettled + bDishon + bLapsed + dActive + dSettled + dDishon + dLapsed;
    activeCount = bActive + dActive;
    settledCount = bSettled + dSettled;
    dishonoredCount = bDishon + dDishon;
    lapsedCount = bLapsed + dLapsed;
    vettedGoodSettled = bSettled;
    vettedGoodDishonored = bDishon;
    stagedDefaulterDishonored = dDishon;
    activeFace = (buyerRec ? buyerRec[5] : 0n) + (defaulterRec ? defaulterRec[5] : 0n);
    settledFace = (buyerRec ? buyerRec[6] : 0n) + (defaulterRec ? defaulterRec[6] : 0n);
    dishonoredFace = (buyerRec ? buyerRec[7] : 0n) + (defaulterRec ? defaulterRec[7] : 0n);
  }

  // Merge recent live BillSold logs + pinned primary-deployment proofs (deduped by txHash).
  const seenHashes = new Set<string>();
  const recentDeskDecisions: DeskDecisionRecord[] = [];
  for (const lg of [...soldLogs].reverse().slice(0, 4)) {
    if (lg.args.lineId && lg.args.lineId === PRIMARY_LINE_ID && lg.transactionHash && lg.args.billId !== undefined) {
      const key = lg.transactionHash.toLowerCase();
      if (seenHashes.has(key)) continue;
      seenHashes.add(key);
      const priceNum = Number(lg.args.price ?? 0n) / 1e6;
      recentDeskDecisions.push({
        kind: "APPROVED",
        label: `Bought via Line #${lg.args.lineId.toString()}`,
        billId: lg.args.billId.toString(),
        detail: `Paid ${priceNum.toFixed(4)} tUSD8 (ERC-721 routed to Treasury)`,
        txHash: lg.transactionHash,
      });
    }
  }

  if (USANCE_ADDRESS.toLowerCase() === "0xcb207d0de11b0e1c8c3717b141f1c19476ce3465") {
    for (const pinned of PINNED_DEPLOYMENT_PROOFS) {
      const key = pinned.txHash.toLowerCase();
      if (!seenHashes.has(key)) {
        seenHashes.add(key);
        recentDeskDecisions.push(pinned);
      }
    }
  }

  return {
    configured: true,
    chainId: CHAIN_CONFIG.chainId,
    usanceAddress: USANCE_ADDRESS,
    blockNumber: block.number.toString(),
    blockTimestamp: nowSec,
    totalBills,
    vettedScopeActive,
    vettedBillCount,
    stats: {
      activeCount,
      listedCount,
      settledCount,
      dishonoredCount,
      lapsedCount,
      vettedGoodSettled,
      vettedGoodDishonored,
      stagedDefaulterDishonored,
      activeFace: activeFace.toString(),
      settledFace: settledFace.toString(),
      dishonoredFace: dishonoredFace.toString(),
    },
    bills,
    primaryLine,
    recentDeskDecisions: recentDeskDecisions.slice(0, 6),
    capabilities,
  };
}
