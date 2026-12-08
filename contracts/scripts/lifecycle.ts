import { ethers } from "hardhat";
import type { BaseWallet, Contract } from "ethers";
import fs from "node:fs";
import path from "node:path";

const REAL_TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483";
const REAL_ERC8004 = "0xF45E7f39Caba1d2055f613970575a7e7069636Be";

const FIAT_TOKEN_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address,uint256) returns (bool)",
  "function nonces(address) view returns (uint256)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
  "function authorizationState(address,bytes32) view returns (bool)",
  "function cancelAuthorization(address,bytes32,bytes)",
];

const IDENTITY_ABI = [
  "function register(string agentURI) returns (uint256)",
  "function ownerOf(uint256) view returns (address)",
  "function balanceOf(address) view returns (uint256)",
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
];

const TX_OPTS = { type: 0 as const, gasPrice: ethers.parseUnits("1", "gwei") };

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function loadWalletBundle(): Record<string, { address: string; privateKey: string }> {
  const walletPath =
    process.env.TESTNET_WALLET_FILE ||
    path.resolve(__dirname, "..", "..", "..", ".testnet-wallet.json");
  if (!fs.existsSync(walletPath)) {
    throw new Error(`Wallet bundle not found at ${walletPath}`);
  }
  return JSON.parse(fs.readFileSync(walletPath, "utf8"));
}

async function ensureNative(funder: BaseWallet, recipient: string, minWei: bigint, targetWei: bigint) {
  const current = await ethers.provider.getBalance(recipient);
  if (current >= minWei) return null;
  const tx = await funder.sendTransaction({ to: recipient, value: targetWei - current, ...TX_OPTS });
  const rcpt = await tx.wait();
  return rcpt?.hash ?? tx.hash;
}

async function ensureUsd(usd: Contract, funder: BaseWallet, recipient: string, minAmt: bigint, targetAmt: bigint) {
  const current: bigint = await usd.balanceOf(recipient);
  if (current >= minAmt) return null;
  const tx = await (usd.connect(funder) as any).transfer(recipient, targetAmt - current, TX_OPTS);
  const rcpt = await tx.wait();
  return rcpt?.hash ?? tx.hash;
}

async function main() {
  const deployFile = path.join(__dirname, "..", "deployments", "aevum.json");
  if (!fs.existsSync(deployFile)) {
    throw new Error("Run deploy.ts first so contracts/deployments/aevum.json exists.");
  }
  const deployment = JSON.parse(fs.readFileSync(deployFile, "utf8"));
  const usanceAddr: string = deployment.usanceBills;

  const bundle = loadWalletBundle();
  const deployer = new ethers.Wallet(bundle.deployer.privateKey, ethers.provider);
  const relayer = new ethers.Wallet(bundle.relayer.privateKey, ethers.provider);
  const buyer = new ethers.Wallet(bundle.sandboxBuyer.privateKey, ethers.provider);
  const supplier = new ethers.Wallet(bundle.sandboxSupplier.privateKey, ethers.provider);
  const treasury = new ethers.Wallet(bundle.sandboxTreasury.privateKey, ethers.provider);
  const deskAgent = new ethers.Wallet(bundle.sandboxDeskAgent.privateKey, ethers.provider);

  const usd = new ethers.Contract(REAL_TUSD8, FIAT_TOKEN_ABI, ethers.provider);
  const registry = new ethers.Contract(REAL_ERC8004, IDENTITY_ABI, ethers.provider);
  const usance = await ethers.getContractAt("UsanceBills", usanceAddr);

  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  if (chainId !== 44005) throw new Error(`Expected chainId 44005, got ${chainId}`);

  const domain = { name: "tUSD8", version: "2", chainId: 44005, verifyingContract: REAL_TUSD8 };

  console.log("1. Funding role wallets from deployer...");
  await ensureNative(deployer, relayer.address, ethers.parseEther("0.10"), ethers.parseEther("0.18"));
  await ensureNative(deployer, buyer.address, ethers.parseEther("0.04"), ethers.parseEther("0.06"));
  await ensureNative(deployer, supplier.address, ethers.parseEther("0.04"), ethers.parseEther("0.06"));
  await ensureNative(deployer, treasury.address, ethers.parseEther("0.04"), ethers.parseEther("0.06"));
  await ensureNative(deployer, deskAgent.address, ethers.parseEther("0.06"), ethers.parseEther("0.10"));

  await ensureUsd(usd, deployer, buyer.address, 250_000n, 400_000n);
  await ensureUsd(usd, deployer, treasury.address, 400_000n, 600_000n);

  console.log("2. Registering ERC-8004 identities (Desk + Debtor)...");
  async function registerAgent(wallet: BaseWallet, name: string, description: string) {
    const meta = {
      type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
      name,
      description,
      services: [],
      supportedTrust: ["reputation"],
    };
    const uri = `data:application/json;base64,${Buffer.from(JSON.stringify(meta)).toString("base64")}`;
    const tx = await (registry.connect(wallet) as any).register(uri, TX_OPTS);
    const rcpt = await tx.wait();
    let agentId: string | null = null;
    for (const log of rcpt.logs) {
      if (log.address.toLowerCase() === REAL_ERC8004.toLowerCase() && log.topics.length === 4) {
        agentId = BigInt(log.topics[3]).toString();
      }
    }
    return { txHash: rcpt.hash as string, agentId };
  }

  const deskReg = await registerAgent(
    deskAgent,
    "Usance Factoring Desk",
    "Permit-bounded AI receivables buyer operating under on-chain UsanceBills risk mandates.",
  );
  const debtorReg = await registerAgent(
    buyer,
    "Meridian Logistics Ltd (Sandbox Debtor)",
    "Sandbox B2B buyer issuing post-dated EIP-3009 trade bills on QDay Aevum Testnet.",
  );
  console.log("ERC-8004 registered:", { deskReg, debtorReg });

  console.log("3. Opening allowlisted permit-bounded Desk Credit Line...");
  const now = Number((await ethers.provider.getBlock("latest"))!.timestamp);
  const permitDeadline = now + 7200;
  const permitNonce: bigint = await usd.nonces(treasury.address);
  const lineCap = 5_000_000n; // 5.00 tUSD8 lifetime cap (~257 sandbox runs); treasury balance cycles on settle
  const permitSig = await treasury.signTypedData(
    domain,
    {
      Permit: [
        { name: "owner", type: "address" },
        { name: "spender", type: "address" },
        { name: "value", type: "uint256" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    { owner: treasury.address, spender: usanceAddr, value: lineCap, nonce: permitNonce, deadline: permitDeadline },
  );

  const lineParams = {
    agent: deskAgent.address,
    totalCap: lineCap,
    maxBillFace: 100_000n, // 0.10 tUSD8
    maxDebtorExposure: 200_000n, // 0.20 tUSD8 max active exposure per allowlisted debtor
    maxTerm: 86400,
    expiry: now + 30 * 86400,
    minDiscountBps: 300, // >= 3% discount floor
    minDistinctSuppliers: 0,
    requireZeroDishonor: true,
    requireVerifiedAgent: false,
    requireDebtorAllowlist: true,
  };

  const openTx = await (usance.connect(treasury) as any).openLineWithPermit(lineParams, permitDeadline, permitSig, TX_OPTS);
  const openRcpt = await openTx.wait();
  const lineId = Number(await usance.nextLineId()) - 1;

  const allowTx = await (usance.connect(treasury) as any).setLineDebtor(lineId, buyer.address, true, TX_OPTS);
  const allowRcpt = await allowTx.wait();
  console.log("Opened lineId:", lineId, "openTx:", openRcpt.hash, "allowTx:", allowRcpt.hash);

  async function signBill(terms: any) {
    const nonce = await usance.billNonce(terms);
    const sig = await buyer.signTypedData(
      domain,
      {
        ReceiveWithAuthorization: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "validAfter", type: "uint256" },
          { name: "validBefore", type: "uint256" },
          { name: "nonce", type: "bytes32" },
        ],
      },
      {
        from: terms.debtor,
        to: usanceAddr,
        value: terms.face,
        validAfter: terms.dueAt,
        validBefore: terms.payBy,
        nonce,
      },
    );
    return { nonce, billId: BigInt(nonce), sig };
  }

  console.log("4. Bill #1: Gasless draw -> Prompt-Injection Refusal -> Factoring Buy -> Live Maturity Settlement...");
  const tNow1 = Number((await ethers.provider.getBlock("latest"))!.timestamp);
  const bill1Terms = {
    debtor: buyer.address,
    supplier: supplier.address,
    face: 50_000n, // 0.05 tUSD8
    dueAt: tNow1 + 75,
    payBy: tNow1 + 75 + 600,
    invoiceHash: ethers.keccak256(ethers.toUtf8Bytes("INV-2026-1001|salt:01a8c3f9")),
    debtorAgentId: BigInt(debtorReg.agentId ?? "0"),
    useAgentId: Boolean(debtorReg.agentId),
  };
  const b1 = await signBill(bill1Terms);
  const draw1Rcpt = await (await (usance.connect(relayer) as any).draw(bill1Terms, b1.sig, TX_OPTS)).wait();

  // List at 0% discount (prompt injection test) -> prove contract reverts DiscountBelowFloor
  await (await (usance.connect(supplier) as any).list(b1.billId, 50_000n, bill1Terms.dueAt - 5, TX_OPTS)).wait();
  let promptInjectionRefusal = "DID_NOT_REVERT";
  try {
    await (usance.connect(deskAgent) as any).buyWithLine.staticCall(lineId, b1.billId, 50_000n);
  } catch (e: any) {
    promptInjectionRefusal = e?.revert?.name || e?.shortMessage || String(e).slice(0, 140);
  }

  // Relist at 3% discount (0.0485 tUSD8) and factor via Desk Agent
  const list1Rcpt = await (await (usance.connect(supplier) as any).list(b1.billId, 48_500n, bill1Terms.dueAt - 5, TX_OPTS)).wait();
  const buy1Rcpt = await (await (usance.connect(deskAgent) as any).buyWithLine(lineId, b1.billId, 48_500n, TX_OPTS)).wait();

  // Wait for maturity (dueAt + 2s)
  while (true) {
    const ts = Number((await ethers.provider.getBlock("latest"))!.timestamp);
    if (ts > bill1Terms.dueAt + 1) break;
    await sleep(Math.min((bill1Terms.dueAt + 2 - ts) * 1000, 10_000));
  }
  const settle1Rcpt = await (await (usance.connect(relayer) as any).settle(b1.billId, TX_OPTS)).wait();
  console.log("Bill #1 settled:", settle1Rcpt.hash);

  console.log("5. Bill #2: Separate demo debtor voids via cancelAuthorization -> Provable DISHONORED -> Mandate Refusal...");
  // Use a dedicated sandbox defaulter wallet so sandboxBuyer keeps a clean zero-dishonor record for live Vercel demos.
  const defaulter = bundle.sandboxDefaulter
    ? new ethers.Wallet(bundle.sandboxDefaulter.privateKey, ethers.provider)
    : ethers.Wallet.createRandom().connect(ethers.provider);
  await ensureNative(deployer, defaulter.address, ethers.parseEther("0.02"), ethers.parseEther("0.03"));
  await ensureUsd(usd, deployer, defaulter.address, 40_000n, 60_000n);
  await (await (usance.connect(treasury) as any).setLineDebtor(lineId, defaulter.address, true, TX_OPTS)).wait();
  const defaulterReg = await registerAgent(
    defaulter,
    "Harborline Freight Co (Dishonor Demo Debtor)",
    "Ephemeral debtor demonstrating provable EIP-3009 cancelAuthorization dishonor on Aevum Testnet.",
  );

  async function signBillWith(signer: BaseWallet, terms: any) {
    const nonce = await usance.billNonce(terms);
    const sig = await signer.signTypedData(
      domain,
      {
        ReceiveWithAuthorization: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "validAfter", type: "uint256" },
          { name: "validBefore", type: "uint256" },
          { name: "nonce", type: "bytes32" },
        ],
      },
      {
        from: terms.debtor,
        to: usanceAddr,
        value: terms.face,
        validAfter: terms.dueAt,
        validBefore: terms.payBy,
        nonce,
      },
    );
    return { nonce, billId: BigInt(nonce), sig };
  }

  const tNow2 = Number((await ethers.provider.getBlock("latest"))!.timestamp);
  const bill2Terms = {
    debtor: defaulter.address,
    supplier: supplier.address,
    face: 30_000n,
    dueAt: tNow2 + 300,
    payBy: tNow2 + 900,
    invoiceHash: ethers.keccak256(ethers.toUtf8Bytes("INV-2026-1002|salt:99d4e2a1")),
    debtorAgentId: BigInt(defaulterReg.agentId ?? "0"),
    useAgentId: Boolean(defaulterReg.agentId),
  };
  const b2 = await signBillWith(defaulter, bill2Terms);
  const draw2Rcpt = await (await (usance.connect(relayer) as any).draw(bill2Terms, b2.sig, TX_OPTS)).wait();

  const cancelSig = await defaulter.signTypedData(
    domain,
    {
      CancelAuthorization: [
        { name: "authorizer", type: "address" },
        { name: "nonce", type: "bytes32" },
      ],
    },
    { authorizer: defaulter.address, nonce: b2.nonce },
  );
  const cancelRcpt = await (await (usd.connect(relayer) as any).cancelAuthorization(defaulter.address, b2.nonce, cancelSig, TX_OPTS)).wait();
  const dishonorRcpt = await (await (usance.connect(relayer) as any).dishonor(b2.billId, TX_OPTS)).wait();
  console.log("Bill #2 dishonored:", dishonorRcpt.hash);

  // Bill #3: Prove Desk refuses post-dishonor even with useAgentId=false
  const tNow3 = Number((await ethers.provider.getBlock("latest"))!.timestamp);
  const bill3Terms = {
    debtor: defaulter.address,
    supplier: supplier.address,
    face: 20_000n,
    dueAt: tNow3 + 300,
    payBy: tNow3 + 900,
    invoiceHash: ethers.keccak256(ethers.toUtf8Bytes("INV-2026-1003|salt:45ff01ab")),
    debtorAgentId: 0n,
    useAgentId: false,
  };
  const b3 = await signBillWith(defaulter, bill3Terms);
  const draw3Rcpt = await (await (usance.connect(relayer) as any).draw(bill3Terms, b3.sig, TX_OPTS)).wait();
  await (await (usance.connect(supplier) as any).list(b3.billId, 18_500n, bill3Terms.dueAt - 5, TX_OPTS)).wait();

  let postDishonorRefusal = "DID_NOT_REVERT";
  try {
    await (usance.connect(deskAgent) as any).buyWithLine.staticCall(lineId, b3.billId, 18_500n);
  } catch (e: any) {
    postDishonorRefusal = e?.revert?.name || e?.shortMessage || String(e).slice(0, 140);
  }

  const updated = {
    ...deployment,
    lifecycleRanAt: new Date().toISOString(),
    roles: {
      relayer: relayer.address,
      sandboxBuyer: buyer.address,
      sandboxSupplier: supplier.address,
      sandboxTreasury: treasury.address,
      sandboxDeskAgent: deskAgent.address,
      demoDefaulter: defaulter.address,
    },
    erc8004: {
      deskAgentId: deskReg.agentId,
      deskRegisterTx: deskReg.txHash,
      debtorAgentId: debtorReg.agentId,
      debtorRegisterTx: debtorReg.txHash,
      defaulterAgentId: defaulterReg.agentId,
      defaulterRegisterTx: defaulterReg.txHash,
    },
    creditLines: {
      primaryLineId: lineId,
      openWithPermitTx: openRcpt.hash,
      allowDebtorTx: allowRcpt.hash,
      params: {
        totalCap: lineParams.totalCap.toString(),
        maxBillFace: lineParams.maxBillFace.toString(),
        maxDebtorExposure: lineParams.maxDebtorExposure.toString(),
        minDiscountBps: lineParams.minDiscountBps,
        requireZeroDishonor: lineParams.requireZeroDishonor,
        requireDebtorAllowlist: lineParams.requireDebtorAllowlist,
      },
    },
    evidenceTxs: {
      bill1Id: b1.billId.toString(),
      bill1DrawTx: draw1Rcpt.hash,
      bill1ListTx: list1Rcpt.hash,
      bill1PromptInjectionRefusal: promptInjectionRefusal,
      bill1DeskBuyTx: buy1Rcpt.hash,
      bill1SettleTx: settle1Rcpt.hash,
      bill2Id: b2.billId.toString(),
      bill2DrawTx: draw2Rcpt.hash,
      bill2CancelAuthTx: cancelRcpt.hash,
      bill2DishonorTx: dishonorRcpt.hash,
      bill3Id: b3.billId.toString(),
      bill3DrawTx: draw3Rcpt.hash,
      bill3PostDishonorRefusal: postDishonorRefusal,
    },
  };

  fs.writeFileSync(deployFile, JSON.stringify(updated, null, 2));
  console.log("Lifecycle evidence saved to:", deployFile);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
