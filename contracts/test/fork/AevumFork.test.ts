import { expect } from "chai";
import { ethers } from "hardhat";
import { impersonateAccount, setBalance, time } from "@nomicfoundation/hardhat-network-helpers";

const REAL_TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483";
const REAL_ERC8004 = "0xF45E7f39Caba1d2055f613970575a7e7069636Be";
const TUSD8_WHALE = "0x94ef5dB164e7BBf4149e298c5588C035Ea8E9C05";

const FIAT_TOKEN_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address,uint256) returns (bool)",
  "function nonces(address) view returns (uint256)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
  "function RECEIVE_WITH_AUTHORIZATION_TYPEHASH() view returns (bytes32)",
  "function authorizationState(address,bytes32) view returns (bool)",
  "function cancelAuthorization(address,bytes32,bytes)",
];

const IDENTITY_ABI = [
  "function register(string agentURI) returns (uint256)",
  "function ownerOf(uint256) view returns (address)",
  "function isAuthorizedOrOwner(address,uint256) view returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
];

describe("AevumFork (Real tUSD8 + ERC-8004)", function () {
  before(function () {
    if (process.env.FORK !== "1") {
      this.skip();
    }
  });

  it("proves Invariant I4 on real tUSD8 + ERC-8004: register, draw, direct gasless buy, permit line buy, exact dueAt+1 settle, cancel dishonor, and protest expiry dishonor", async function () {
    const [, debtor, supplier, buyer, treasury, deskAgent, relayer] = await ethers.getSigners();
    const net = await ethers.provider.getNetwork();
    const chainId = net.chainId;

    const usd = new ethers.Contract(REAL_TUSD8, FIAT_TOKEN_ABI, ethers.provider);
    const registry = new ethers.Contract(REAL_ERC8004, IDENTITY_ABI, ethers.provider);
    expect(await usd.RECEIVE_WITH_AUTHORIZATION_TYPEHASH()).to.equal(
      "0xd099cc98ef71107a616c4f0f941f04c322d8e254fe26b3c6668db87aae413de8",
    );

    // Fund test accounts from real whale on local fork
    await setBalance(TUSD8_WHALE, ethers.parseEther("5"));
    await impersonateAccount(TUSD8_WHALE);
    const whaleSigner = await ethers.getSigner(TUSD8_WHALE);
    await (usd.connect(whaleSigner) as any).transfer(debtor.address, 500_000n);
    await (usd.connect(whaleSigner) as any).transfer(buyer.address, 500_000n);
    await (usd.connect(whaleSigner) as any).transfer(treasury.address, 500_000n);

    // Register debtor on REAL ERC-8004 Identity Registry
    const regTx = await (registry.connect(debtor) as any).register("data:application/json;base64,e30=");
    const regRcpt = await regTx.wait();
    let debtorAgentId = 0n;
    for (const log of regRcpt.logs) {
      if (log.address.toLowerCase() === REAL_ERC8004.toLowerCase() && log.topics.length === 4) {
        debtorAgentId = BigInt(log.topics[3]);
      }
    }
    expect(debtorAgentId).to.be.greaterThan(0n);

    // Deploy UsanceBills against REAL tUSD8 and REAL ERC-8004
    const UsanceBills = await ethers.getContractFactory("UsanceBills");
    const usance: any = await UsanceBills.deploy(REAL_TUSD8, REAL_ERC8004);
    await usance.waitForDeployment();
    const usanceAddr = await usance.getAddress();

    // Verify dynamic DOMAIN_SEPARATOR matches fork chainId
    const domainSepNow = await usd.DOMAIN_SEPARATOR();
    const expectedDynamicDomainSep = ethers.TypedDataEncoder.hashDomain({
      name: "tUSD8",
      version: "2",
      chainId,
      verifyingContract: REAL_TUSD8,
    });
    expect(domainSepNow).to.equal(expectedDynamicDomainSep);
    const domain = { name: "tUSD8", version: "2", chainId, verifyingContract: REAL_TUSD8 };

    const receiveTypes = {
      ReceiveWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    };

    // 1. Bill #1: ERC-8004 verified draw -> permit credit line buy -> exact dueAt+1 settle
    const now1 = await time.latest();
    const terms1 = {
      debtor: debtor.address,
      supplier: supplier.address,
      face: 100_000n,
      dueAt: now1 + 120,
      payBy: now1 + 120 + 360,
      invoiceHash: ethers.keccak256(ethers.toUtf8Bytes("FORK-INV-001")),
      debtorAgentId,
      useAgentId: true,
    };
    const nonce1 = await usance.billNonce(terms1);
    const sig1 = await debtor.signTypedData(domain, receiveTypes, {
      from: debtor.address,
      to: usanceAddr,
      value: terms1.face,
      validAfter: terms1.dueAt,
      validBefore: terms1.payBy,
      nonce: nonce1,
    });
    await usance.connect(relayer).draw(terms1, sig1);
    const billId1 = BigInt(nonce1);
    expect((await usance.getBill(billId1)).agentVerified).to.equal(true);

    // Open Desk credit line via real tUSD8 EIP-2612 permit + allowlist debtor
    const permitDeadline = now1 + 3600;
    const permitNonce = await usd.nonces(treasury.address);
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
      { owner: treasury.address, spender: usanceAddr, value: 400_000n, nonce: permitNonce, deadline: permitDeadline },
    );
    await usance.connect(treasury).openLineWithPermit(
      {
        agent: deskAgent.address,
        totalCap: 400_000n,
        maxBillFace: 200_000n,
        maxDebtorExposure: 200_000n,
        maxTerm: 3600,
        expiry: now1 + 7200,
        minDiscountBps: 300,
        minDistinctSuppliers: 0,
        requireZeroDishonor: true,
        requireVerifiedAgent: true,
        requireDebtorAllowlist: true,
      },
      permitDeadline,
      permitSig,
    );
    await usance.connect(treasury).setLineDebtor(1n, debtor.address, true);

    await usance.connect(supplier).list(billId1, 97_000n, terms1.dueAt - 10);
    await usance.connect(deskAgent).buyWithLine(1n, billId1, 97_000n);
    expect(await usance.ownerOf(billId1)).to.equal(treasury.address);

    // Exact boundary settle at dueAt + 1 on real tUSD8!
    const treasBefore = await usd.balanceOf(treasury.address);
    await time.setNextBlockTimestamp(terms1.dueAt + 1);
    await usance.connect(relayer).settle(billId1);
    expect(await usd.balanceOf(treasury.address)).to.equal(treasursPlus(treasBefore, 100_000n));

    // 2. Bill #2: Direct gasless secondary-market buy() + settle on real tUSD8
    const now2 = await time.latest();
    const terms2 = {
      debtor: debtor.address,
      supplier: supplier.address,
      face: 80_000n,
      dueAt: now2 + 120,
      payBy: now2 + 120 + 360,
      invoiceHash: ethers.keccak256(ethers.toUtf8Bytes("FORK-INV-002")),
      debtorAgentId: 0n,
      useAgentId: false,
    };
    const nonce2 = await usance.billNonce(terms2);
    const sig2 = await debtor.signTypedData(domain, receiveTypes, {
      from: debtor.address,
      to: usanceAddr,
      value: terms2.face,
      validAfter: terms2.dueAt,
      validBefore: terms2.payBy,
      nonce: nonce2,
    });
    await usance.connect(relayer).draw(terms2, sig2);
    const billId2 = BigInt(nonce2);

    const ask2 = 76_000n;
    await usance.connect(supplier).list(billId2, ask2, terms2.dueAt - 10);
    const l2 = await usance.listings(billId2);
    const buyNonce2 = await usance.buyNonce(billId2, ask2, l2.version, buyer.address);
    const buySig2 = await buyer.signTypedData(domain, receiveTypes, {
      from: buyer.address,
      to: usanceAddr,
      value: ask2,
      validAfter: now2 - 10,
      validBefore: now2 + 600,
      nonce: buyNonce2,
    });
    await usance.connect(relayer).buy(billId2, ask2, buyer.address, now2 - 10, now2 + 600, buySig2);
    expect(await usance.ownerOf(billId2)).to.equal(buyer.address);

    const buyerBeforeSettle = await usd.balanceOf(buyer.address);
    await time.setNextBlockTimestamp(terms2.dueAt + 1);
    await usance.connect(relayer).settle(billId2);
    expect(await usd.balanceOf(buyer.address)).to.equal(buyerBeforeSettle + 80_000n);

    // 3. Bill #3: Real tUSD8 cancelAuthorization -> immediate Dishonored(VoidedByDebtor)
    const now3 = await time.latest();
    const terms3 = {
      debtor: debtor.address,
      supplier: supplier.address,
      face: 50_000n,
      dueAt: now3 + 120,
      payBy: now3 + 120 + 360,
      invoiceHash: ethers.keccak256(ethers.toUtf8Bytes("FORK-INV-003")),
      debtorAgentId: 0n,
      useAgentId: false,
    };
    const nonce3 = await usance.billNonce(terms3);
    const sig3 = await debtor.signTypedData(domain, receiveTypes, {
      from: debtor.address,
      to: usanceAddr,
      value: terms3.face,
      validAfter: terms3.dueAt,
      validBefore: terms3.payBy,
      nonce: nonce3,
    });
    await usance.connect(relayer).draw(terms3, sig3);
    const cancelSig3 = await debtor.signTypedData(
      domain,
      {
        CancelAuthorization: [
          { name: "authorizer", type: "address" },
          { name: "nonce", type: "bytes32" },
        ],
      },
      { authorizer: debtor.address, nonce: nonce3 },
    );
    await (usd.connect(relayer) as any).cancelAuthorization(debtor.address, nonce3, cancelSig3);
    await usance.connect(relayer).dishonor(BigInt(nonce3));
    expect((await usance.getBill(BigInt(nonce3))).status).to.equal(3n); // Dishonored

    // 4. Bill #4: Insolvent debtor -> protest() during window -> payBy -> Dishonored(ExpiredUnpaid)
    const now4 = await time.latest();
    const remBal: bigint = await usd.balanceOf(debtor.address);
    const terms4 = {
      debtor: debtor.address,
      supplier: supplier.address,
      face: remBal + 10_000n, // exceeds debtor balance
      dueAt: now4 + 120,
      payBy: now4 + 120 + 360,
      invoiceHash: ethers.keccak256(ethers.toUtf8Bytes("FORK-INV-004")),
      debtorAgentId: 0n,
      useAgentId: false,
    };
    const nonce4 = await usance.billNonce(terms4);
    const sig4 = await debtor.signTypedData(domain, receiveTypes, {
      from: debtor.address,
      to: usanceAddr,
      value: terms4.face,
      validAfter: terms4.dueAt,
      validBefore: terms4.payBy,
      nonce: nonce4,
    });
    await usance.connect(relayer).draw(terms4, sig4);
    const billId4 = BigInt(nonce4);

    await time.setNextBlockTimestamp(terms4.dueAt + 5);
    await usance.connect(relayer).protest(billId4);
    await time.setNextBlockTimestamp(terms4.payBy);
    await expect(usance.connect(relayer).dishonor(billId4))
      .to.emit(usance, "BillDishonored")
      .withArgs(billId4, debtor.address, supplier.address, terms4.face, 2n);

    expect(await usd.balanceOf(usanceAddr)).to.equal(0n);
  });
});

function treasursPlus(a: bigint, b: bigint): bigint {
  return a + b;
}
