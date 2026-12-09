import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ERC8004_IDENTITY_REGISTRY, TUSD8_ADDRESS, type Hex } from "@usance/sdk";
import { resolveBlockWindowForTimestamp } from "../src/lib/server/blockWindow.ts";
import { verifyDeployedBytecode } from "../src/lib/server/verifyBytecode.ts";
import compiledArtifact from "../src/lib/server/compiledUsanceArtifact.json" with { type: "json" };
import {
  TxRevertedError,
  classifyServerErrorStatus,
  confirmReceiptOrThrow,
} from "../src/lib/server/txReceipt.ts";
import { isTerminalStreamEvent, parseNdjsonChunk } from "../src/lib/client/streamParser.ts";
import { extractClientIp } from "../src/lib/server/rateLimit.ts";
import { isValidUint256String } from "../src/lib/server/validation.ts";
import { FORBIDDEN_PUBLIC_KEYS, validateServerPrivateKeyHex } from "../src/lib/server/keyGuard.ts";

describe("web server & client hardening", () => {
  it("resolves accurate <=950-block windows across multi-day block-time drift", async () => {
    const deployBlock = 5_200_000n;
    const currentBlock = 5_600_000n; // +400,000 blocks (~4.6 days)

    // Test both 1.02s and 1.08s average block times (large cumulative drift)
    for (const secPerBlock of [1.02, 1.08]) {
      const originTs = 1_760_000_000;
      const tsFor = (b: bigint) => originTs + Math.floor(Number(b - deployBlock) * secPerBlock);
      const currentTs = tsFor(currentBlock);
      const targetBlock = 5_245_000n;
      const targetTs = tsFor(targetBlock);

      const reader = {
        async getBlock({ blockNumber }: { blockNumber: bigint }) {
          return { timestamp: BigInt(tsFor(blockNumber)) };
        },
      };

      const win = await resolveBlockWindowForTimestamp(
        reader,
        currentBlock,
        currentTs,
        targetTs,
        deployBlock,
      );

      assert.ok(win.toBlock - win.fromBlock <= 950n, `window exceeded 950 blocks: ${win.toBlock - win.fromBlock}`);
      assert.ok(
        targetBlock >= win.fromBlock && targetBlock <= win.toBlock,
        `target block ${targetBlock} missed window [${win.fromBlock}, ${win.toBlock}] at ${secPerBlock}s/block`,
      );
    }
  });

  it("verifies deployed bytecode against compiled artifact and detects 1-byte tamper", () => {
    // Build a valid simulated on-chain bytecode by patching immutable slots with TUSD8 and ERC-8004
    const chars = compiledArtifact.deployedBytecode.replace(/^0x/i, "").toLowerCase().split("");
    const entries = Object.entries(compiledArtifact.immutableReferences);
    assert.equal(entries.length, 2, "expected 2 immutable references in UsanceBills");

    const expectedAddrs = [TUSD8_ADDRESS, ERC8004_IDENTITY_REGISTRY];
    const maskedBytes = new Set<number>();

    entries.forEach(([, slots], idx) => {
      const paddedHex = expectedAddrs[idx].replace(/^0x/i, "").toLowerCase().padStart(64, "0");
      for (const { start, length } of slots) {
        for (let b = start; b < start + length; b++) maskedBytes.add(b);
        for (let i = 0; i < paddedHex.length; i++) {
          chars[start * 2 + i] = paddedHex[i];
        }
      }
    });

    const validHex = `0x${chars.join("")}` as Hex;
    const ok = verifyDeployedBytecode(validHex);
    assert.equal(ok.match, true);
    assert.equal(ok.immutablesValid, true);
    assert.equal(ok.diffBytes, 0);
    assert.equal(ok.codeBytes, ok.compiledBytes);

    // Flip 1 non-immutable byte and verify mismatch is caught cleanly
    let flipByteIdx = 0;
    while (maskedBytes.has(flipByteIdx)) flipByteIdx++;
    const tamperedChars = [...chars];
    tamperedChars[flipByteIdx * 2] = tamperedChars[flipByteIdx * 2] === "a" ? "b" : "a";
    const tamperedHex = `0x${tamperedChars.join("")}` as Hex;
    const bad = verifyDeployedBytecode(tamperedHex);
    assert.equal(bad.match, false);
    assert.equal(bad.diffBytes, 1);

    // Empty bytecode (e.g. RPC failure) fails verification
    const empty = verifyDeployedBytecode("0x");
    assert.equal(empty.match, false);
    assert.equal(empty.codeBytes, 0);
  });

  it("throws TxRevertedError on reverted receipts and maps HTTP statuses accurately", async () => {
    const hash = "0x1111111111111111111111111111111111111111111111111111111111111111" as Hex;
    const okClient = {
      async waitForTransactionReceipt() {
        return { status: "success", transactionHash: hash, blockNumber: 123n, gasUsed: 50_000n } as never;
      },
    };
    const rcpt = await confirmReceiptOrThrow(okClient, hash, "settle()");
    assert.equal(rcpt.status, "success");

    const revertedClient = {
      async waitForTransactionReceipt() {
        return { status: "reverted", transactionHash: hash, blockNumber: 124n, gasUsed: 42_000n } as never;
      },
    };
    await assert.rejects(
      () => confirmReceiptOrThrow(revertedClient, hash, "draw()"),
      (err: unknown) => {
        assert.ok(err instanceof TxRevertedError);
        assert.equal(err.txHash, hash);
        assert.equal(classifyServerErrorStatus(err), 422);
        return true;
      },
    );

    assert.equal(classifyServerErrorStatus(new Error("HTTP request failed: fetch failed")), 502);
    assert.equal(classifyServerErrorStatus(new Error("Upstream returned 502 Bad Gateway")), 502);
    assert.equal(
      classifyServerErrorStatus(new Error("Bill 97424560641417502983412 reverted: BillNotActive")),
      400,
    );
    assert.equal(classifyServerErrorStatus(new Error("Relayer not configured")), 503);
    assert.equal(classifyServerErrorStatus(new Error("Invalid input")), 400);
  });

  it("parses chunked NDJSON safely across splits, skips malformed lines, and flags terminal events", () => {
    const chunk1 = '{"type":"step:start","key":"draw","index":1,"total":3}\nnot-json-line\n{"type":"tx:sen';
    const chunk2 = 't","key":"draw","hash":"0xabc"}\n';

    const p1 = parseNdjsonChunk("", chunk1, false);
    assert.equal(p1.events.length, 1);
    assert.equal(p1.events[0].type, "step:start");
    assert.equal(p1.malformedLines, 1);
    assert.equal(p1.remainder, '{"type":"tx:sen');

    const p2 = parseNdjsonChunk(p1.remainder, chunk2, false);
    assert.equal(p2.events.length, 1);
    assert.equal(p2.events[0].type, "tx:sent");
    assert.equal(p2.events[0].hash, "0xabc");
    assert.equal(p2.remainder, "");

    const allEvents = [...p1.events, ...p2.events];
    assert.equal(allEvents.some(isTerminalStreamEvent), false);

    const p3 = parseNdjsonChunk("", '{"type":"done","billId":"1"}', true);
    assert.equal(p3.events.length, 1);
    assert.equal(isTerminalStreamEvent(p3.events[0]), true);
  });

  it("extracts client IP across comma-separated trusted headers and fails closed in production", () => {
    const reqVercel = new Request("https://usance.vercel.app/api/sandbox", {
      headers: { "x-vercel-forwarded-for": "203.0.113.10, 10.0.0.1", "x-real-ip": "198.51.100.7" },
    });
    assert.equal(
      extractClientIp(reqVercel, "x-vercel-forwarded-for,x-real-ip", "production"),
      "203.0.113.10",
    );

    const reqFallback = new Request("https://usance.vercel.app/api/sandbox", {
      headers: { "x-real-ip": "198.51.100.7" },
    });
    assert.equal(
      extractClientIp(reqFallback, "x-vercel-forwarded-for,x-real-ip", "production"),
      "198.51.100.7",
    );

    const reqUntrusted = new Request("https://usance.vercel.app/api/sandbox", {
      headers: { "x-forwarded-for": "1.2.3.4" },
    });
    assert.equal(
      extractClientIp(reqUntrusted, "x-vercel-forwarded-for,x-real-ip", "production"),
      "shared-untrusted",
    );
  });

  it("validates uint256 decimal strings strictly without BigInt overflow", () => {
    const maxUint256 = ((1n << 256n) - 1n).toString();
    const overflowUint256 = (1n << 256n).toString();
    assert.equal(isValidUint256String("0"), true);
    assert.equal(isValidUint256String("1"), true);
    assert.equal(isValidUint256String(maxUint256), true);
    assert.equal(isValidUint256String(overflowUint256), false);
    assert.equal(isValidUint256String("-1"), false);
    assert.equal(isValidUint256String("0x10"), false);
    assert.equal(isValidUint256String("9".repeat(90)), false);
  });

  it("refuses every public Foundry/Hardhat key and enforces exact 64-hex-char format", () => {
    assert.equal(FORBIDDEN_PUBLIC_KEYS.length, 5);
    for (const key of FORBIDDEN_PUBLIC_KEYS) {
      assert.match(key, /^0x[0-9a-f]{64}$/, `forbidden key has wrong length/format: ${key}`);
      assert.throws(
        () => validateServerPrivateKeyHex(key, "RELAYER_PRIVATE_KEY"),
        /public Anvil\/Hardhat key/,
      );
      assert.throws(
        () => validateServerPrivateKeyHex(key.toUpperCase(), "RELAYER_PRIVATE_KEY"),
        /public Anvil\/Hardhat key/,
      );
    }
    const safeKey = `0x${"12".repeat(32)}`;
    assert.equal(validateServerPrivateKeyHex(safeKey, "RELAYER_PRIVATE_KEY"), safeKey);
    assert.throws(() => validateServerPrivateKeyHex("0x1234", "RELAYER_PRIVATE_KEY"), /malformed/);
  });
});
