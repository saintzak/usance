import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type { Address, Hex } from "viem";

const ONE_USD = 1_000_000n;
const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

describe("UsanceBills", function () {
  let deployer: HardhatEthersSigner;
  let debtor: HardhatEthersSigner;
  let debtor2: HardhatEthersSigner;
  let operator1: HardhatEthersSigner;
  let operator2: HardhatEthersSigner;
  let supplier: HardhatEthersSigner;
  let supplier2: HardhatEthersSigner;
  let buyer: HardhatEthersSigner;
  let treasury: HardhatEthersSigner;
  let deskAgent: HardhatEthersSigner;
  let relayer: HardhatEthersSigner;
  let attacker: HardhatEthersSigner;

  let usd: any;
  let registry: any;
  let usance: any;
  let chainId: bigint;

  async function usdDomain(tokenAddr?: string, overrideChainId?: bigint) {
    return {
      name: "tUSD8",
      version: "2",
      chainId: overrideChainId ?? chainId,
      verifyingContract: tokenAddr ?? (await usd.getAddress()),
    };
  }

  async function signReceiveAuth(
    signer: HardhatEthersSigner,
    from: string,
    to: string,
    value: bigint,
    validAfter: number,
    validBefore: number,
    nonce: string,
    domainOverride?: { name: string; version: string; chainId: bigint; verifyingContract: string },
  ) {
    const domain = domainOverride ?? (await usdDomain());
    const types = {
      ReceiveWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    };
    return signer.signTypedData(domain, types, {
      from,
      to,
      value,
      validAfter,
      validBefore,
      nonce,
    });
  }

  async function signCancelAuth(signer: HardhatEthersSigner, authorizer: string, nonce: string) {
    const domain = await usdDomain();
    const types = {
      CancelAuthorization: [
        { name: "authorizer", type: "address" },
        { name: "nonce", type: "bytes32" },
      ],
    };
    return signer.signTypedData(domain, types, { authorizer, nonce });
  }

  async function signPermit(signer: HardhatEthersSigner, spender: string, value: bigint, deadline: number) {
    const domain = await usdDomain();
    const nonce = await usd.nonces(signer.address);
    const types = {
      Permit: [
        { name: "owner", type: "address" },
        { name: "spender", type: "address" },
        { name: "value", type: "uint256" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    };
    return signer.signTypedData(domain, types, {
      owner: signer.address,
      spender,
      value,
      nonce,
      deadline,
    });
  }

  async function makeTerms(overrides: Partial<any> = {}) {
    const now = await time.latest();
    return {
      debtor: debtor.address,
      supplier: supplier.address,
      face: 10n * ONE_USD,
      dueAt: now + 180,
      payBy: now + 180 + 360,
      invoiceHash: ethers.keccak256(ethers.toUtf8Bytes(`INV-${now}-${Math.random()}`)),
      debtorAgentId: 0n,
      useAgentId: false,
      ...overrides,
    };
  }

  async function drawBill(terms: any, signer: HardhatEthersSigner = debtor, targetUsance = usance) {
    const nonce = await targetUsance.billNonce(terms);
    const sig = await signReceiveAuth(
      signer,
      terms.debtor,
      await targetUsance.getAddress(),
      terms.face,
      terms.dueAt,
      terms.payBy,
      nonce,
    );
    await targetUsance.connect(relayer).draw(terms, sig);
    return { billId: BigInt(nonce), nonce, sig };
  }

  async function assertBalanceInvariant(targetUsance = usance) {
    const bal = await usd.balanceOf(await targetUsance.getAddress());
    const credits = await targetUsance.totalCredits();
    expect(bal).to.be.greaterThanOrEqual(credits, "Invariant I1 violated: contract balance < totalCredits");
  }

  beforeEach(async function () {
    [
      deployer,
      debtor,
      debtor2,
      operator1,
      operator2,
      supplier,
      supplier2,
      buyer,
      treasury,
      deskAgent,
      relayer,
      attacker,
    ] = await ethers.getSigners();
    const net = await ethers.provider.getNetwork();
    chainId = net.chainId;

    const MockUSD8 = await ethers.getContractFactory("MockUSD8");
    usd = await MockUSD8.deploy();
    await usd.waitForDeployment();

    const MockIdentityRegistry = await ethers.getContractFactory("MockIdentityRegistry");
    registry = await MockIdentityRegistry.deploy();
    await registry.waitForDeployment();

    const UsanceBills = await ethers.getContractFactory("UsanceBills");
    usance = await UsanceBills.deploy(await usd.getAddress(), await registry.getAddress());
    await usance.waitForDeployment();

    await usd.mint(debtor.address, 2_000n * ONE_USD);
    await usd.mint(debtor2.address, 2_000n * ONE_USD);
    await usd.mint(operator1.address, 500n * ONE_USD);
    await usd.mint(operator2.address, 500n * ONE_USD);
    await usd.mint(buyer.address, 2_000n * ONE_USD);
    await usd.mint(treasury.address, 2_000n * ONE_USD);
  });

  afterEach(async function () {
    await assertBalanceInvariant();
  });

  describe("Issuance, EIP-3009 verification & SDK parity", function () {
    it("draws a post-dated bill without locking debtor funds and mints ERC-721 to supplier", async function () {
      const balBefore = await usd.balanceOf(debtor.address);
      const terms = await makeTerms();
      const { billId } = await drawBill(terms);

      expect(await usd.balanceOf(debtor.address)).to.equal(balBefore);
      expect(await usance.ownerOf(billId)).to.equal(supplier.address);
      expect(await usance.billCount()).to.equal(1n);

      const bill = await usance.getBill(billId);
      expect(bill.status).to.equal(1n); // Active
      expect(bill.protestedAt).to.equal(0n);
      expect(bill.face).to.equal(terms.face);
      expect(bill.debtor).to.equal(debtor.address);

      const rec = await usance.addressRecords(debtor.address);
      expect(rec.activeCount).to.equal(1n);
      expect(rec.activeFace).to.equal(terms.face);
    });

    it("rejects wrong signer, wrong domain, tampered terms, high-s, and 64-byte signatures", async function () {
      const terms = await makeTerms();
      const nonce = await usance.billNonce(terms);
      const usanceAddr = await usance.getAddress();

      const badSignerSig = await signReceiveAuth(
        attacker,
        terms.debtor,
        usanceAddr,
        terms.face,
        terms.dueAt,
        terms.payBy,
        nonce,
      );
      await expect(usance.connect(relayer).draw(terms, badSignerSig)).to.be.revertedWithCustomError(
        usance,
        "InvalidDebtorSignature",
      );

      const wrongDomainSig = await signReceiveAuth(
        debtor,
        terms.debtor,
        usanceAddr,
        terms.face,
        terms.dueAt,
        terms.payBy,
        nonce,
        await usdDomain(await usd.getAddress(), chainId + 1n),
      );
      await expect(usance.connect(relayer).draw(terms, wrongDomainSig)).to.be.revertedWithCustomError(
        usance,
        "InvalidDebtorSignature",
      );

      const validSig = await signReceiveAuth(
        debtor,
        terms.debtor,
        usanceAddr,
        terms.face,
        terms.dueAt,
        terms.payBy,
        nonce,
      );

      // Relayer supplier redirection fails
      await expect(
        usance.connect(relayer).draw({ ...terms, supplier: attacker.address }, validSig),
      ).to.be.revertedWithCustomError(usance, "InvalidDebtorSignature");

      // High-s malleable signature MUST be rejected
      const parsed = ethers.Signature.from(validSig);
      const highS = SECP256K1_N - BigInt(parsed.s);
      const flippedV = parsed.v === 27 ? 28 : 27;
      const malleableSig = ethers.concat([
        parsed.r,
        ethers.toBeHex(highS, 32),
        ethers.toBeHex(flippedV, 1),
      ]);
      await expect(usance.connect(relayer).draw(terms, malleableSig)).to.be.revertedWithCustomError(
        usance,
        "InvalidDebtorSignature",
      );

      // 64-byte compact ERC-2098 signature MUST be rejected
      const compact64 = ethers.hexlify(ethers.getBytes(validSig).slice(0, 64));
      await expect(usance.connect(relayer).draw(terms, compact64)).to.be.revertedWithCustomError(
        usance,
        "InvalidDebtorSignature",
      );
    });

    it("rejects zero addresses, zero face, self-drawn bills, invalid schedules, duplicate draw, and pre-canceled auths", async function () {
      const UsanceBills = await ethers.getContractFactory("UsanceBills");
      await expect(UsanceBills.deploy(ethers.ZeroAddress, ethers.ZeroAddress)).to.be.revertedWithCustomError(
        usance,
        "ZeroAddress",
      );

      const now = await time.latest();
      await expect(drawBill(await makeTerms({ supplier: ethers.ZeroAddress }))).to.be.revertedWithCustomError(
        usance,
        "ZeroAddress",
      );
      await expect(drawBill(await makeTerms({ face: 0n }))).to.be.revertedWithCustomError(usance, "ZeroAmount");
      await expect(drawBill(await makeTerms({ supplier: debtor.address }))).to.be.revertedWithCustomError(
        usance,
        "SelfDrawnBill",
      );

      // Past dueAt, grace < 300s, grace > 30 days
      await expect(drawBill(await makeTerms({ dueAt: now - 1, payBy: now + 500 }))).to.be.revertedWithCustomError(
        usance,
        "InvalidSchedule",
      );
      await expect(drawBill(await makeTerms({ dueAt: now + 100, payBy: now + 399 }))).to.be.revertedWithCustomError(
        usance,
        "InvalidSchedule",
      );
      await expect(
        drawBill(await makeTerms({ dueAt: now + 100, payBy: now + 100 + 31 * 86400 })),
      ).to.be.revertedWithCustomError(usance, "InvalidSchedule");

      const okTerms = await makeTerms();
      const { sig } = await drawBill(okTerms);
      await expect(usance.connect(relayer).draw(okTerms, sig)).to.be.revertedWithCustomError(
        usance,
        "BillAlreadyExists",
      );

      // Pre-canceled authorization
      const preCancelTerms = await makeTerms();
      const preNonce = await usance.billNonce(preCancelTerms);
      const cancelSig = await signCancelAuth(debtor, debtor.address, preNonce);
      await usd.cancelAuthorization(debtor.address, preNonce, cancelSig);
      await expect(drawBill(preCancelTerms)).to.be.revertedWithCustomError(
        usance,
        "AuthorizationAlreadyConsumed",
      );
    });

    it("supports ERC-1271 smart wallet debtors for draw and settle", async function () {
      const Mock1271 = await ethers.getContractFactory("MockERC1271Wallet");
      const smartDebtor = await Mock1271.deploy(debtor.address);
      await smartDebtor.waitForDeployment();
      const smartAddr = await smartDebtor.getAddress();
      await usd.mint(smartAddr, 50n * ONE_USD);

      const terms = await makeTerms({ debtor: smartAddr });
      const { billId } = await drawBill(terms, debtor);
      expect(await usance.ownerOf(billId)).to.equal(supplier.address);

      await time.setNextBlockTimestamp(terms.dueAt + 1);
      const supBefore = await usd.balanceOf(supplier.address);
      await usance.connect(relayer).settle(billId);
      expect(await usd.balanceOf(supplier.address)).to.equal(supBefore + terms.face);
    });

    it("matches TypeScript SDK billNonce() and buyNonce() across 100 random Terms", async function () {
      const { computeBillNonce, computeBuyNonce } = await import("../../../packages/usance-sdk/dist/eip712.js");
      const usanceAddr = (await usance.getAddress()) as Address;
      for (let i = 0; i < 100; i++) {
        const terms = {
          debtor: ethers.Wallet.createRandom().address as Address,
          supplier: ethers.Wallet.createRandom().address as Address,
          face: BigInt(1 + ((i * 7919) % 50_000_000)),
          dueAt: 1_800_000_000 + i * 37,
          payBy: 1_800_000_600 + i * 41,
          invoiceHash: ethers.keccak256(ethers.toUtf8Bytes(`rnd-${i}`)) as Hex,
          debtorAgentId: BigInt(i * 13),
          useAgentId: i % 2 === 0,
        };
        const solNonce = await usance.billNonce(terms);
        const sdkNonce = computeBillNonce(chainId, usanceAddr, terms);
        expect(sdkNonce).to.equal(solNonce);

        const solBuy = await usance.buyNonce(BigInt(solNonce), 950_000n, BigInt(i + 1), buyer.address);
        const sdkBuy = computeBuyNonce(
          chainId,
          usanceAddr,
          BigInt(solNonce),
          950_000n,
          BigInt(i + 1),
          buyer.address as Address,
        );
        expect(sdkBuy).to.equal(solBuy);
      }
    });
  });

  describe("Exact boundaries, protest for non-payment, settlement & lapse vs dishonor", function () {
    it("enforces exact timestamps: settle fails at dueAt, succeeds at dueAt+1 and payBy-1, fails at payBy, pins settled NFT", async function () {
      // Test 1: transfer before dueAt, dueAt fails, dueAt+1 succeeds
      const t1 = await makeTerms();
      const { billId: b1 } = await drawBill(t1);

      await usance.connect(supplier).transferFrom(supplier.address, buyer.address, b1);

      await time.setNextBlockTimestamp(t1.dueAt);
      await expect(usance.settle(b1)).to.be.revertedWithCustomError(usance, "NotYetDue");

      const buyerBefore = await usd.balanceOf(buyer.address);

      await time.setNextBlockTimestamp(t1.dueAt + 1);
      await usance.connect(relayer).settle(b1);
      expect(await usd.balanceOf(buyer.address)).to.equal(buyerBefore + t1.face);

      // Settled bills stay pinned as receipts (cannot be transferred on NFT markets)
      await expect(
        usance.connect(buyer).transferFrom(buyer.address, supplier.address, b1),
      ).to.be.revertedWithCustomError(usance, "BillNotActive");

      // Double settle and dishonor both revert
      await expect(usance.settle(b1)).to.be.revertedWithCustomError(usance, "BillNotActive");
      await expect(usance.dishonor(b1)).to.be.revertedWithCustomError(usance, "BillNotActive");

      // Test 2: exact payBy - 1 succeeds
      const t2 = await makeTerms();
      const { billId: b2 } = await drawBill(t2);
      await time.setNextBlockTimestamp(t2.payBy - 1);
      await usance.connect(relayer).settle(b2);
      expect((await usance.getBill(b2)).status).to.equal(2n); // Settled

      // Test 3: exact payBy reverts settle with PastPayBy
      const t3 = await makeTerms();
      const { billId: b3 } = await drawBill(t3);
      await time.setNextBlockTimestamp(t3.payBy);
      await expect(usance.settle(b3)).to.be.revertedWithCustomError(usance, "PastPayBy");
    });

    it("marks unprotested expired bill as neutral Lapsed (never falsely brands solvent debtor)", async function () {
      const terms = await makeTerms();
      const { billId } = await drawBill(terms);

      // Solvent debtor cannot be protested during maturity window
      await time.setNextBlockTimestamp(terms.dueAt + 10);
      await expect(usance.connect(relayer).protest(billId)).to.be.revertedWithCustomError(usance, "DebtorSolvent");

      // Nobody calls settle; exact payBy arrives -> dishonor marks neutral Lapsed!
      await time.setNextBlockTimestamp(terms.payBy);
      await expect(usance.connect(relayer).dishonor(billId))
        .to.emit(usance, "BillLapsed")
        .withArgs(billId, debtor.address, supplier.address, terms.face);

      const bill = await usance.getBill(billId);
      expect(bill.status).to.equal(4n); // Lapsed
      const rec = await usance.addressRecords(debtor.address);
      expect(rec.dishonoredCount).to.equal(0n);
      expect(rec.lapsedCount).to.equal(1n);
      expect(rec.activeCount).to.equal(0n);
    });

    it("records formal protest when debtor is insolvent/blacklisted, allows cure before payBy, or marks Dishonored at payBy", async function () {
      // Case A: Insolvent debtor protested, then cures before payBy -> settles cleanly!
      const tCure = await makeTerms({ face: 10n * ONE_USD });
      const { billId: bCure } = await drawBill(tCure);
      const debtorBal = await usd.balanceOf(debtor.address);
      await usd.connect(debtor).transfer(attacker.address, debtorBal); // drain balance

      await time.setNextBlockTimestamp(tCure.dueAt + 5);
      await expect(usance.connect(relayer).protest(bCure)).to.emit(usance, "BillProtested");
      // Second protest reverts AlreadyProtested
      await expect(usance.connect(relayer).protest(bCure)).to.be.revertedWithCustomError(usance, "AlreadyProtested");

      // Debtor cures shortfall before payBy -> settle succeeds!
      await usd.mint(debtor.address, 20n * ONE_USD);
      await usance.connect(relayer).settle(bCure);
      expect((await usance.getBill(bCure)).status).to.equal(2n); // Settled

      // Case B: Insolvent debtor protested and fails to cure by payBy -> Dishonored(ExpiredUnpaid)
      const tFail = await makeTerms({ face: 50n * ONE_USD });
      const { billId: bFail } = await drawBill(tFail);
      // Pause check: protest must revert TokenPaused while tUSD8 is paused
      await usd.setPaused(true);
      await time.setNextBlockTimestamp(tFail.dueAt + 5);
      await expect(usance.protest(bFail)).to.be.revertedWithCustomError(usance, "TokenPaused");
      await usd.setPaused(false);

      // Debtor only holds 10 tUSD8 < 50 tUSD8 face -> protest succeeds
      await expect(usance.connect(relayer).protest(bFail)).to.emit(usance, "BillProtested");

      // Exact payBy arrives -> Dishonored(ExpiredUnpaid = 2)
      await time.setNextBlockTimestamp(tFail.payBy);
      await expect(usance.connect(relayer).dishonor(bFail))
        .to.emit(usance, "BillDishonored")
        .withArgs(bFail, debtor.address, supplier.address, tFail.face, 2n);
      expect((await usance.addressRecords(debtor.address)).dishonoredCount).to.equal(1n);
    });

    it("stamps Dishonored(VoidedByDebtor) immediately on cancelAuthorization and blocks selling a voided bill", async function () {
      const terms = await makeTerms();
      const { billId, nonce } = await drawBill(terms);

      await expect(usance.dishonor(billId)).to.be.revertedWithCustomError(usance, "NotDishonorable");

      // Supplier lists bill before cancellation
      const price = 9_600_000n;
      await usance.connect(supplier).list(billId, price, terms.dueAt - 10);
      const l = await usance.listings(billId);
      const bNonce = await usance.buyNonce(billId, price, l.version, buyer.address);
      const now = await time.latest();
      const buySig = await signReceiveAuth(buyer, buyer.address, await usance.getAddress(), price, now - 5, now + 300, bNonce);

      // Debtor cancels authorization gaslessly
      const cancelSig = await signCancelAuth(debtor, debtor.address, nonce);
      await usd.connect(relayer).cancelAuthorization(debtor.address, nonce, cancelSig);

      // H2 FIX: Buying or relisting a voided bill MUST revert AuthorizationAlreadyConsumed!
      await expect(
        usance.connect(relayer).buy(billId, price, buyer.address, now - 5, now + 300, buySig),
      ).to.be.revertedWithCustomError(usance, "AuthorizationAlreadyConsumed");

      await expect(usance.connect(supplier).list(billId, price, terms.dueAt - 10)).to.be.revertedWithCustomError(
        usance,
        "AuthorizationAlreadyConsumed",
      );

      // Anyone can stamp dishonor immediately
      await expect(usance.connect(relayer).dishonor(billId))
        .to.emit(usance, "BillDishonored")
        .withArgs(billId, debtor.address, supplier.address, terms.face, 1n); // VoidedByDebtor

      // N1 FIX: canceling an already-expired authorization after payBy still yields neutral Lapsed
      const tLateCancel = await makeTerms();
      const { billId: bLate, nonce: nLate } = await drawBill(tLateCancel);
      await time.setNextBlockTimestamp(tLateCancel.payBy + 5);
      const lateCancelSig = await signCancelAuth(debtor, debtor.address, nLate);
      await usd.connect(relayer).cancelAuthorization(debtor.address, nLate, lateCancelSig);
      await expect(usance.connect(relayer).dishonor(bLate))
        .to.emit(usance, "BillLapsed")
        .withArgs(bLate, debtor.address, supplier.address, tLateCancel.face);

      // N1 FIX: protest() succeeds on a canceled bill during maturity window
      const tCancProt = await makeTerms();
      const { billId: bCancProt, nonce: nCancProt } = await drawBill(tCancProt);
      const cSig2 = await signCancelAuth(debtor, debtor.address, nCancProt);
      await usd.connect(relayer).cancelAuthorization(debtor.address, nCancProt, cSig2);
      await time.setNextBlockTimestamp(tCancProt.dueAt + 5);
      await expect(usance.connect(relayer).protest(bCancProt)).to.emit(usance, "BillProtested");
    });
  });

  describe("Secondary market & listing version hygiene", function () {
    it("executes gasless EIP-3009 buy, enforces pre-maturity listings, rejects stale buy sig with InvalidSignature, and covers listing errors", async function () {
      const terms = await makeTerms();
      const { billId } = await drawBill(terms);
      const price = 9_600_000n;
      const expiry = terms.dueAt - 10;

      await expect(usance.connect(attacker).list(billId, price, expiry)).to.be.revertedWithCustomError(
        usance,
        "NotBillOwner",
      );
      await expect(usance.connect(supplier).list(billId, 0n, expiry)).to.be.revertedWithCustomError(
        usance,
        "InvalidPrice",
      );
      await expect(usance.connect(supplier).list(billId, terms.face + 1n, expiry)).to.be.revertedWithCustomError(
        usance,
        "InvalidPrice",
      );
      // L2 FIX: expiry >= dueAt rejected
      await expect(usance.connect(supplier).list(billId, price, terms.dueAt)).to.be.revertedWithCustomError(
        usance,
        "InvalidExpiry",
      );

      await usance.connect(supplier).list(billId, price, expiry);
      const listing1 = await usance.listings(billId);

      // Buyer signs for version 1
      const buyNonceV1 = await usance.buyNonce(billId, price, listing1.version, buyer.address);
      const now = await time.latest();
      const staleSig = await signReceiveAuth(
        buyer,
        buyer.address,
        await usance.getAddress(),
        price,
        now - 10,
        now + 300,
        buyNonceV1,
      );

      // Delist + relist at same price -> version increments -> stale sig reverts specifically InvalidSignature on token
      await usance.connect(supplier).delist(billId);
      await expect(
        usance.connect(relayer).buy(billId, price, buyer.address, now - 10, now + 300, staleSig),
      ).to.be.revertedWithCustomError(usance, "ListingNotActive");

      await usance.connect(supplier).list(billId, price, expiry);
      await expect(
        usance.connect(relayer).buy(billId, price, buyer.address, now - 10, now + 300, staleSig),
      ).to.be.revertedWithCustomError(usd, "InvalidSignature");

      // InvalidBuyer (zero or seller) & PriceMismatch
      await expect(
        usance.connect(relayer).buy(billId, price, supplier.address, now - 10, now + 300, staleSig),
      ).to.be.revertedWithCustomError(usance, "InvalidBuyer");
      await expect(
        usance.connect(relayer).buy(billId, price - 1n, buyer.address, now - 10, now + 300, staleSig),
      ).to.be.revertedWithCustomError(usance, "PriceMismatch");

      // Manual NFT transfer wipes active listing
      await usance.connect(supplier).transferFrom(supplier.address, supplier2.address, billId);
      expect((await usance.listings(billId)).active).to.equal(false);

      // New owner lists and buyer buys gaslessly
      await usance.connect(supplier2).list(billId, price, expiry);
      const listingFinal = await usance.listings(billId);
      const buyNonceFinal = await usance.buyNonce(billId, price, listingFinal.version, buyer.address);
      const freshSig = await signReceiveAuth(
        buyer,
        buyer.address,
        await usance.getAddress(),
        price,
        now - 10,
        now + 300,
        buyNonceFinal,
      );

      const s2Before = await usd.balanceOf(supplier2.address);
      await usance.connect(relayer).buy(billId, price, buyer.address, now - 10, now + 300, freshSig);
      expect(await usd.balanceOf(supplier2.address)).to.equal(s2Before + price);
      expect(await usance.ownerOf(billId)).to.equal(buyer.address);
    });
  });

  describe("Permit-bounded AI factoring credit lines (H2, H3 & full error matrix)", function () {
    async function openDeskLine(overrides: Partial<any> = {}) {
      const now = await time.latest();
      const params = {
        agent: deskAgent.address,
        totalCap: 30n * ONE_USD,
        maxBillFace: 15n * ONE_USD,
        maxDebtorExposure: 20n * ONE_USD,
        maxTerm: 3600,
        expiry: now + 86400,
        minDiscountBps: 300,
        minDistinctSuppliers: 0,
        requireZeroDishonor: true,
        requireVerifiedAgent: false,
        requireDebtorAllowlist: true,
        ...overrides,
      };
      const permitDeadline = now + 3600;
      const sig = await signPermit(treasury, await usance.getAddress(), params.totalCap, permitDeadline);
      return { params, permitDeadline, sig };
    }

    it("enforces debtor allowlist, distinct-supplier history, floor discount, caps, term, expiry, revocation, and voided-bill rejection", async function () {
      const { params, permitDeadline, sig } = await openDeskLine({ totalCap: 25n * ONE_USD });

      // Bad permit with 0 existing allowance MUST revert InsufficientAllowance
      const badSig = await signPermit(attacker, await usance.getAddress(), params.totalCap, permitDeadline);
      await expect(
        usance.connect(treasury).openLineWithPermit(params, permitDeadline, badSig),
      ).to.be.revertedWithCustomError(usance, "InsufficientAllowance");

      // Front-run valid permit -> openLineWithPermit still succeeds!
      await usd.permit(treasury.address, await usance.getAddress(), params.totalCap, permitDeadline, sig);
      await usance.connect(treasury).openLineWithPermit(params, permitDeadline, sig);
      const lineId = 1n;

      // H3 FIX: Unapproved debtor is blocked by allowlist even if bill meets discount floor
      const t1 = await makeTerms({ face: 10n * ONE_USD });
      const { billId: b1 } = await drawBill(t1);
      await usance.connect(supplier).list(b1, 9_700_000n, t1.dueAt - 10);

      await expect(
        usance.connect(attacker).buyWithLine(lineId, b1, 9_700_000n),
      ).to.be.revertedWithCustomError(usance, "NotLineAgent");

      await expect(
        usance.connect(deskAgent).buyWithLine(lineId, b1, 9_700_000n),
      ).to.be.revertedWithCustomError(usance, "DebtorNotApproved");

      // Treasury approves debtor on line
      await expect(usance.connect(attacker).setLineDebtor(lineId, debtor.address, true)).to.be.revertedWithCustomError(
        usance,
        "NotLineTreasury",
      );
      await usance.connect(treasury).setLineDebtor(lineId, debtor.address, true);

      // Prompt injection (0% discount) -> reverts DiscountBelowFloor
      await usance.connect(supplier).list(b1, 10n * ONE_USD, t1.dueAt - 10);
      await expect(
        usance.connect(deskAgent).buyWithLine(lineId, b1, 10n * ONE_USD),
      ).to.be.revertedWithCustomError(usance, "DiscountBelowFloor");

      // Valid 3% discount -> NFT goes to treasury, never deskAgent
      await usance.connect(supplier).list(b1, 9_700_000n, t1.dueAt - 10);
      await usance.connect(deskAgent).buyWithLine(lineId, b1, 9_700_000n);
      expect(await usance.ownerOf(b1)).to.equal(treasury.address);

      // MaxTerm exceeded (dueAt > now + 3600)
      const now = await time.latest();
      const tLong = await makeTerms({ face: 5n * ONE_USD, dueAt: now + 7200, payBy: now + 8000 });
      const { billId: bLong } = await drawBill(tLong);
      await usance.connect(supplier).list(bLong, 4_500_000n, tLong.dueAt - 10);
      await expect(
        usance.connect(deskAgent).buyWithLine(lineId, bLong, 4_500_000n),
      ).to.be.revertedWithCustomError(usance, "ExceedsMaxTerm");

      // H2 FIX: Debtor cancels bill after listing -> buyWithLine reverts AuthorizationAlreadyConsumed
      const tVoid = await makeTerms({ face: 5n * ONE_USD });
      const { billId: bVoid, nonce: nVoid } = await drawBill(tVoid);
      await usance.connect(supplier).list(bVoid, 4_500_000n, tVoid.dueAt - 10);
      const cancelSig = await signCancelAuth(debtor, debtor.address, nVoid);
      await usd.cancelAuthorization(debtor.address, nVoid, cancelSig);
      await expect(
        usance.connect(deskAgent).buyWithLine(lineId, bVoid, 4_500_000n),
      ).to.be.revertedWithCustomError(usance, "AuthorizationAlreadyConsumed");

      // Open Line 2 requiring verified ERC-8004 agent AND minDistinctSuppliers = 2
      const { params: p2, permitDeadline: d2, sig: s2 } = await openDeskLine({
        totalCap: 20n * ONE_USD,
        minDistinctSuppliers: 2,
        requireVerifiedAgent: true,
        requireDebtorAllowlist: false,
      });
      await usance.connect(treasury).openLineWithPermit(p2, d2, s2);
      const line2 = 2n;

      // Unverified bill -> reverts AgentIdentityRequired
      const tUnver = await makeTerms({ face: 5n * ONE_USD });
      const { billId: bUnver } = await drawBill(tUnver);
      await usance.connect(supplier).list(bUnver, 4_500_000n, tUnver.dueAt - 10);
      await expect(
        usance.connect(deskAgent).buyWithLine(line2, bUnver, 4_500_000n),
      ).to.be.revertedWithCustomError(usance, "AgentIdentityRequired");

      // Verified bill, but debtor2 has only 1 distinct supplier settled (even if 2 bills with same supplier!)
      await registry.connect(debtor2).register("ipfs://debtor2");
      const d2AgentId = 0n;
      for (let k = 0; k < 2; k++) {
        const ts = await makeTerms({ debtor: debtor2.address, supplier: supplier.address, debtorAgentId: d2AgentId, useAgentId: true });
        const { billId: bs } = await drawBill(ts, debtor2);
        await time.setNextBlockTimestamp(ts.dueAt + 1);
        await usance.settle(bs);
      }
      // Still only 1 distinct supplier -> InsufficientCreditHistory!
      const tNeed2 = await makeTerms({ debtor: debtor2.address, supplier: supplier2.address, face: 5n * ONE_USD, debtorAgentId: d2AgentId, useAgentId: true });
      const { billId: bNeed2 } = await drawBill(tNeed2, debtor2);
      await usance.connect(supplier2).list(bNeed2, 4_500_000n, tNeed2.dueAt - 10);
      await expect(
        usance.connect(deskAgent).buyWithLine(line2, bNeed2, 4_500_000n),
      ).to.be.revertedWithCustomError(usance, "InsufficientCreditHistory");

      // Settle bill to supplier2 -> now uniqueSuppliersSettled == 2 -> next bill succeeds!
      await time.setNextBlockTimestamp(tNeed2.dueAt + 1);
      await usance.settle(bNeed2);
      const tPass = await makeTerms({ debtor: debtor2.address, supplier: supplier.address, face: 12n * ONE_USD, debtorAgentId: d2AgentId, useAgentId: true });
      const { billId: bPass } = await drawBill(tPass, debtor2);
      await usance.connect(supplier).list(bPass, 11_000_000n, tPass.dueAt - 10);
      await usance.connect(deskAgent).buyWithLine(line2, bPass, 11_000_000n);

      // Next purchase pushes line2 spent (11 + 10 = 21 > 20 cap) -> ExceedsLineCap!
      const tCap = await makeTerms({ debtor: debtor2.address, supplier: supplier2.address, face: 11n * ONE_USD, debtorAgentId: d2AgentId, useAgentId: true });
      const { billId: bCap } = await drawBill(tCap, debtor2);
      await usance.connect(supplier2).list(bCap, 10_000_000n, tCap.dueAt - 10);
      await expect(
        usance.connect(deskAgent).buyWithLine(line2, bCap, 10_000_000n),
      ).to.be.revertedWithCustomError(usance, "ExceedsLineCap");

      // Line expiry boundary: after expiry -> LineExpired
      const tExp = await makeTerms({ debtor: debtor2.address, supplier: supplier2.address, face: 2n * ONE_USD, dueAt: p2.expiry + 600, payBy: p2.expiry + 1000, debtorAgentId: d2AgentId, useAgentId: true });
      const { billId: bExp } = await drawBill(tExp, debtor2);
      await usance.connect(supplier2).list(bExp, 1_800_000n, tExp.dueAt - 10);
      await time.setNextBlockTimestamp(p2.expiry + 1);
      await expect(
        usance.connect(deskAgent).buyWithLine(line2, bExp, 1_800_000n),
      ).to.be.revertedWithCustomError(usance, "LineExpired");
    });

    it("M2 FIX: ERC-8004 approved operators share the NFT owner's credit record so dishonor cannot be dodged", async function () {
      // debtor owns ERC-8004 agentId 0 and approves operator1 & operator2
      await registry.connect(debtor).register("ipfs://corporate-parent");
      const agentId = 0n;
      await registry.connect(debtor).setApprovalForAll(operator1.address, true);
      await registry.connect(debtor).setApprovalForAll(operator2.address, true);

      const { params, permitDeadline, sig } = await openDeskLine({ requireDebtorAllowlist: false });
      await usance.connect(treasury).openLineWithPermit(params, permitDeadline, sig);
      const lineId = 1n;

      // operator1 draws under agentId 0 and voids it -> DISHONORED on agentRecords[(0, debtor)]
      const tOp1 = await makeTerms({ debtor: operator1.address, debtorAgentId: agentId, useAgentId: true });
      const { billId: bOp1, nonce: nOp1 } = await drawBill(tOp1, operator1);
      const cancelSig = await signCancelAuth(operator1, operator1.address, nOp1);
      await usd.cancelAuthorization(operator1.address, nOp1, cancelSig);
      await usance.dishonor(bOp1);

      // operator2 (clean address!) draws under same agentId 0 -> MUST be refused with DebtorHasDishonor!
      const tOp2 = await makeTerms({ debtor: operator2.address, debtorAgentId: agentId, useAgentId: true });
      const { billId: bOp2 } = await drawBill(tOp2, operator2);
      await usance.connect(supplier).list(bOp2, 9_500_000n, tOp2.dueAt - 10);
      await expect(
        usance.connect(deskAgent).buyWithLine(lineId, bOp2, 9_500_000n),
      ).to.be.revertedWithCustomError(usance, "DebtorHasDishonor");
    });
  });

  describe("Pull-fallback compliance freeze (M1) & ERC-8004 fallbacks", function () {
    it("accrues credit when holder is blacklisted, blocks withdraw while frozen (M1), and succeeds after un-blacklisting", async function () {
      const terms = await makeTerms();
      const { billId } = await drawBill(terms);

      await expect(usance.connect(supplier).withdraw(supplier2.address)).to.be.revertedWithCustomError(
        usance,
        "NoCreditAvailable",
      );

      await usd.setBlacklisted(supplier.address, true);
      await time.setNextBlockTimestamp(terms.dueAt + 1);

      await expect(usance.settle(billId))
        .to.emit(usance, "CreditAccrued")
        .withArgs(supplier.address, terms.face);

      // M1 FIX: blacklisted holder CANNOT bypass freeze via withdraw(cleanAddress)
      await expect(usance.connect(supplier).withdraw(supplier2.address)).to.be.revertedWithCustomError(
        usance,
        "AccountFrozen",
      );

      // Once issuer un-blacklists the account, withdraw succeeds cleanly
      await usd.setBlacklisted(supplier.address, false);
      const before = await usd.balanceOf(supplier.address);
      await usance.connect(supplier).withdraw(supplier.address);
      expect(await usd.balanceOf(supplier.address)).to.equal(before + terms.face);
      expect(await usance.credits(supplier.address)).to.equal(0n);
    });

    it("rejects ERC-8004 impersonation, prevents NFT-buyout reputation transfer, and survives address(0), EOA, or reverting registry", async function () {
      await registry.connect(debtor).register("ipfs://debtor-0");
      const agentId = 0n;

      await expect(
        drawBill(await makeTerms({ debtor: attacker.address, debtorAgentId: agentId, useAgentId: true }), attacker),
      ).to.be.revertedWithCustomError(usance, "DebtorNotAuthorizedForAgent");

      // Settle under (0, debtor), then transfer NFT to attacker -> attacker starts at 0
      const t1 = await makeTerms({ debtorAgentId: agentId, useAgentId: true });
      const { billId: b1 } = await drawBill(t1);
      await time.setNextBlockTimestamp(t1.dueAt + 1);
      await usance.settle(b1);
      expect((await usance.agentRecords(await usance.computeAgentCreditKey(agentId, debtor.address))).settledCount).to.equal(1n);

      await registry.connect(debtor).transferFrom(debtor.address, attacker.address, agentId);
      expect((await usance.agentRecords(await usance.computeAgentCreditKey(agentId, attacker.address))).settledCount).to.equal(0n);

      // Reverting registry falls back cleanly
      await registry.setForceRevert(true);
      const { billId: bRev } = await drawBill(await makeTerms({ debtorAgentId: agentId, useAgentId: true }));
      expect((await usance.getBill(bRev)).agentVerified).to.equal(false);

      // EOA registry (no code) falls back cleanly
      const UsanceBills = await ethers.getContractFactory("UsanceBills");
      const eoaReg = await UsanceBills.deploy(await usd.getAddress(), attacker.address);
      await eoaReg.waitForDeployment();
      const { billId: bEoa } = await drawBill(await makeTerms({ useAgentId: true, debtorAgentId: 1n }), debtor, eoaReg);
      expect((await eoaReg.getBill(bEoa)).agentVerified).to.equal(false);

      // Zero-address registry falls back cleanly
      const zeroReg = await UsanceBills.deploy(await usd.getAddress(), ethers.ZeroAddress);
      await zeroReg.waitForDeployment();
      const { billId: bZero } = await drawBill(await makeTerms({ useAgentId: true, debtorAgentId: 1n }), debtor, zeroReg);
      expect((await zeroReg.getBill(bZero)).agentVerified).to.equal(false);
    });
  });

  describe("Randomized 200-step stateful invariant verification", function () {
    it("preserves lineDebtorExposure, CreditRecord totals, and I1 across 200 deterministic pseudo-random operations", async function () {
      // Deterministic LCG PRNG for reproducible fuzzing
      let seed = 0x51a7c3n;
      const nextRand = (mod: number) => {
        seed = (seed * 1103515245n + 12345n) & 0x7fffffffn;
        return Number(seed % BigInt(mod));
      };

      const now0 = await time.latest();
      const cap = 500n * ONE_USD;
      const sig = await signPermit(treasury, await usance.getAddress(), cap, now0 + 10_000);
      await usance.connect(treasury).openLineWithPermit(
        {
          agent: deskAgent.address,
          totalCap: cap,
          maxBillFace: 20n * ONE_USD,
          maxDebtorExposure: 100n * ONE_USD,
          maxTerm: 3600,
          expiry: now0 + 500_000,
          minDiscountBps: 200,
          minDistinctSuppliers: 0,
          requireZeroDishonor: false,
          requireVerifiedAgent: false,
          requireDebtorAllowlist: false,
        },
        now0 + 10_000,
        sig,
      );
      const lineId = 1n;

      const debtors = [debtor, debtor2];
      const suppliers = [supplier, supplier2];
      const activeBills: { id: bigint; nonce: string; debtorIdx: number; dueAt: number; payBy: number; face: bigint }[] = [];
      let successfulLineBuys = 0;

      for (let step = 0; step < 200; step++) {
        const op = nextRand(7);
        const now = await time.latest();

        if (op <= 1 || activeBills.length === 0) {
          // Draw a new bill
          const dIdx = nextRand(2);
          const sIdx = nextRand(2);
          const face = BigInt((1 + nextRand(5)) * 1_000_000);
          const dueAt = now + 40 + nextRand(80);
          const payBy = dueAt + 300 + nextRand(100);
          const terms = {
            debtor: debtors[dIdx].address,
            supplier: suppliers[sIdx].address,
            face,
            dueAt,
            payBy,
            invoiceHash: ethers.keccak256(ethers.toUtf8Bytes(`FUZZ-${step}`)),
            debtorAgentId: 0n,
            useAgentId: false,
          };
          const { billId, nonce } = await drawBill(terms, debtors[dIdx]);
          activeBills.push({ id: billId, nonce, debtorIdx: dIdx, dueAt, payBy, face });
        } else if (op === 2) {
          // List & buyWithLine if before dueAt
          const b = activeBills[nextRand(activeBills.length)];
          const ownerAddr = await usance.ownerOf(b.id);
          if (now + 10 < b.dueAt && ownerAddr !== treasury.address) {
            const ownerSigner = [supplier, supplier2, buyer].find((s) => s.address === ownerAddr);
            if (ownerSigner) {
              const ask = (b.face * 97n) / 100n;
              await usance.connect(ownerSigner).list(b.id, ask, b.dueAt - 1);
              const line = await usance.creditLines(lineId);
              const curExp = await usance.lineDebtorExposure(lineId, debtors[b.debtorIdx].address);
              if (line.spent + ask <= line.totalCap && curExp + b.face <= line.maxDebtorExposure) {
                await usance.connect(deskAgent).buyWithLine(lineId, b.id, ask);
                successfulLineBuys++;
              }
            }
          }
        } else if (op === 3) {
          // Transfer an active bill NFT to buyer
          const b = activeBills[nextRand(activeBills.length)];
          const ownerAddr = await usance.ownerOf(b.id);
          const ownerSigner = [supplier, supplier2, treasury].find((s) => s.address === ownerAddr);
          if (ownerSigner && ownerAddr !== buyer.address) {
            await usance.connect(ownerSigner).transferFrom(ownerAddr, buyer.address, b.id);
          }
        } else if (op === 4) {
          // Advance time by 20s and settle any matured bills
          await time.increase(20);
          const curNow = await time.latest();
          for (let i = activeBills.length - 1; i >= 0; i--) {
            const b = activeBills[i];
            if (curNow > b.dueAt && curNow < b.payBy) {
              await usance.connect(relayer).settle(b.id);
              activeBills.splice(i, 1);
            } else if (curNow >= b.payBy) {
              await usance.connect(relayer).dishonor(b.id);
              activeBills.splice(i, 1);
            }
          }
        } else if (op === 5) {
          // Cancel & dishonor a random active bill
          const idx = nextRand(activeBills.length);
          const b = activeBills[idx];
          const dSigner = debtors[b.debtorIdx];
          const cSig = await signCancelAuth(dSigner, dSigner.address, b.nonce);
          await usd.cancelAuthorization(dSigner.address, b.nonce, cSig);
          await usance.connect(relayer).dishonor(b.id);
          activeBills.splice(idx, 1);
        } else {
          // Advance time slightly
          await time.increase(10);
        }

        // Assert exact non-circular invariants after EVERY step
        await assertBalanceInvariant();
        for (const d of debtors) {
          let expectedExposure = 0n;
          let expectedActiveCount = 0n;
          let expectedActiveFace = 0n;
          for (const b of activeBills) {
            if (debtors[b.debtorIdx].address === d.address) {
              expectedActiveCount += 1n;
              expectedActiveFace += b.face;
              const isHeldByTreasury = (await usance.ownerOf(b.id)) === treasury.address;
              const activeLine = await usance.billActiveLine(b.id);
              // Non-circular check: treasury only acquires bills via lineId in this sequence
              expect(activeLine === lineId).to.equal(isHeldByTreasury);
              if (isHeldByTreasury) {
                expectedExposure += b.face;
              }
            }
          }
          expect(await usance.lineDebtorExposure(lineId, d.address)).to.equal(expectedExposure);
          const rec = await usance.addressRecords(d.address);
          expect(rec.activeCount).to.equal(expectedActiveCount);
          expect(rec.activeFace).to.equal(expectedActiveFace);
        }
      }
      expect(successfulLineBuys).to.be.greaterThanOrEqual(10);
    });
  });
});
