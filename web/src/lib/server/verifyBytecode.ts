import { keccak256, type Hex } from "viem";
import { ERC8004_IDENTITY_REGISTRY, TUSD8_ADDRESS } from "@usance/sdk";
import compiledArtifact from "./compiledUsanceArtifact.json" with { type: "json" };

export interface CompiledBytecodeArtifact {
  commit: string;
  solcVersion: string;
  evmVersion: string;
  viaIR: boolean;
  optimizerRuns: number;
  deployedBytecode: string;
  immutableReferences: Record<string, Array<{ start: number; length: number }>>;
}

export interface BytecodeVerificationResult {
  match: boolean;
  immutablesValid: boolean;
  codeBytes: number;
  compiledBytes: number;
  diffBytes: number;
  commit: string;
  solcVersion: string;
  codeHash: Hex;
  extractedImmutables: string[];
}

export function verifyDeployedBytecode(
  onChainCodeHex: Hex,
  artifact: CompiledBytecodeArtifact = compiledArtifact as CompiledBytecodeArtifact,
  expectedAddresses: string[] = [TUSD8_ADDRESS, ERC8004_IDENTITY_REGISTRY],
): BytecodeVerificationResult {
  const onChain = onChainCodeHex.replace(/^0x/i, "").toLowerCase();
  const compiled = artifact.deployedBytecode.replace(/^0x/i, "").toLowerCase();
  const codeBytes = onChain.length / 2;
  const compiledBytes = compiled.length / 2;
  const codeHash = keccak256(`0x${onChain}` as Hex);

  if (codeBytes === 0 || codeBytes !== compiledBytes) {
    return {
      match: false,
      immutablesValid: false,
      codeBytes,
      compiledBytes,
      diffBytes: Math.abs(codeBytes - compiledBytes) || codeBytes,
      commit: artifact.commit,
      solcVersion: artifact.solcVersion,
      codeHash,
      extractedImmutables: [],
    };
  }

  const maskedOffsets = new Set<number>();
  const extractedSet = new Set<string>();
  let allSlotsConsistent = true;

  for (const slots of Object.values(artifact.immutableReferences)) {
    const slotValues = new Set<string>();
    for (const { start, length } of slots) {
      for (let i = start; i < start + length; i++) maskedOffsets.add(i);
      const rawSlot = onChain.slice(start * 2, (start + length) * 2);
      if (rawSlot.length === 64 && rawSlot.slice(0, 24) === "0".repeat(24)) {
        const addr = `0x${rawSlot.slice(24)}`;
        slotValues.add(addr);
        extractedSet.add(addr);
      } else {
        allSlotsConsistent = false;
      }
    }
    if (slotValues.size !== 1) allSlotsConsistent = false;
  }

  let diffBytes = 0;
  for (let i = 0; i < compiledBytes; i++) {
    if (maskedOffsets.has(i)) continue;
    if (onChain.slice(i * 2, i * 2 + 2) !== compiled.slice(i * 2, i * 2 + 2)) {
      diffBytes++;
    }
  }

  const normalizedExpected = new Set(expectedAddresses.map((a) => a.toLowerCase()));
  const immutablesValid =
    allSlotsConsistent &&
    extractedSet.size === normalizedExpected.size &&
    Array.from(normalizedExpected).every((addr) => extractedSet.has(addr));

  return {
    match: diffBytes === 0,
    immutablesValid,
    codeBytes,
    compiledBytes,
    diffBytes,
    commit: artifact.commit,
    solcVersion: artifact.solcVersion,
    codeHash,
    extractedImmutables: Array.from(extractedSet),
  };
}
