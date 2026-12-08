import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  AEVUM_CHAIN_ID,
  ERC8004_IDENTITY_REGISTRY,
  MIN_GRACE_WINDOW,
  TUSD8_ADDRESS,
  buildBillTypedData,
  buildCancelTypedData,
  buildPermitTypedData,
  computeBillNonce,
  computeBuyNonce,
  computeSaltedInvoiceHash,
  getLogsChunked,
  toPlainError,
} from "../dist/index.js";

describe("@usance/sdk", () => {
  it("exposes verified Aevum chain and contract constants", () => {
    assert.equal(AEVUM_CHAIN_ID, 44005);
    assert.equal(TUSD8_ADDRESS, "0x456569838f1d43009A91ebA4263147Afd7233483");
    assert.equal(ERC8004_IDENTITY_REGISTRY, "0xF45E7f39Caba1d2055f613970575a7e7069636Be");
    assert.equal(MIN_GRACE_WINDOW, 300);
  });

  it("builds deterministic EIP-3009 bill typed data, enforces schedule rules, and salts invoice hashes", () => {
    const usance = "0x1111111111111111111111111111111111111111";
    const salt = "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef" as const;
    const invHash = computeSaltedInvoiceHash(JSON.stringify({ id: "INV-001" }), salt);
    assert.equal(invHash.length, 66);

    const now = 1_800_000_000;
    const terms = {
      debtor: "0x2222222222222222222222222222222222222222" as const,
      supplier: "0x3333333333333333333333333333333333333333" as const,
      face: 20_000n,
      dueAt: now + 180,
      payBy: now + 180 + MIN_GRACE_WINDOW,
      invoiceHash: invHash,
      debtorAgentId: 42n,
      useAgentId: true,
    };
    const typed = buildBillTypedData(44005, usance, terms, TUSD8_ADDRESS, now);
    assert.equal(typed.domain.name, "tUSD8");
    assert.equal(typed.domain.version, "2");
    assert.equal(typed.domain.chainId, 44005);
    assert.equal(typed.message.to, usance);
    assert.equal(typed.nonce, computeBillNonce(44005, usance, terms));

    // Schedule guard rejects grace < 300s and past dueAt
    assert.throws(
      () => buildBillTypedData(44005, usance, { ...terms, payBy: terms.dueAt + 120 }, TUSD8_ADDRESS, now),
      /Grace window must be at least 300s/,
    );
    assert.throws(
      () => buildBillTypedData(44005, usance, { ...terms, dueAt: now - 1 }, TUSD8_ADDRESS, now),
      /strictly in the future/,
    );

    // Mutating supplier changes nonce
    const mutated = computeBillNonce(44005, usance, {
      ...terms,
      supplier: "0x4444444444444444444444444444444444444444",
    });
    assert.notEqual(mutated, typed.nonce);

    // Buy nonce changes when listing version increments
    const b1 = computeBuyNonce(44005, usance, typed.billId, 19_400n, 1n, "0x5555555555555555555555555555555555555555");
    const b2 = computeBuyNonce(44005, usance, typed.billId, 19_400n, 2n, "0x5555555555555555555555555555555555555555");
    assert.notEqual(b1, b2);

    assert.equal(buildCancelTypedData(44005, terms.debtor, typed.nonce).primaryType, "CancelAuthorization");
    assert.equal(buildPermitTypedData(44005, terms.debtor, usance, 100_000n, 0n, 1_800_005_000n).primaryType, "Permit");
  });

  it("maps custom contract errors to plain-language explanations", () => {
    assert.match(toPlainError(new Error("execution reverted: DiscountBelowFloor(20000, 19400)")), /minimum discount floor/);
    assert.match(toPlainError(new Error("DebtorNotApproved")), /allowlist/);
    assert.match(toPlainError(new Error("AccountFrozen")), /blacklisted/);
    assert.match(toPlainError(new Error("DebtorSolvent")), /call settle instead of protest/);
  });

  it("enforces Aevum 1,000-block getLogsChunked limit", async () => {
    await assert.rejects(
      () =>
        getLogsChunked({} as never, {
          address: TUSD8_ADDRESS,
          event: { type: "event", name: "Transfer", inputs: [] } as never,
          fromBlock: 0n,
          toBlock: 10n,
          step: 1001n,
        }),
      /step must be between 1 and 1000/,
    );
  });
});
