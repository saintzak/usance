import {
  concatHex,
  encodeAbiParameters,
  keccak256,
  parseAbiParameters,
  stringToHex,
  type Address,
  type Hex,
} from "viem";
import { TUSD8_ADDRESS } from "./chain.js";

export const BILL_NONCE_TAG = keccak256(stringToHex("USANCE_BILL_V1"));
export const BUY_NONCE_TAG = keccak256(stringToHex("USANCE_BUY_V1"));

export const MIN_GRACE_WINDOW = 300;
export const MAX_GRACE_WINDOW = 30 * 86_400;
export const MAX_TERM = 365 * 86_400;

export interface BillTerms {
  debtor: Address;
  supplier: Address;
  face: bigint;
  dueAt: number;
  payBy: number;
  invoiceHash: Hex;
  debtorAgentId: bigint;
  useAgentId: boolean;
}

export function computeSaltedInvoiceHash(invoiceJson: string, saltHex32: Hex): Hex {
  if (!/^0x[0-9a-fA-F]{64}$/.test(saltHex32)) {
    throw new Error("saltHex32 must be a 32-byte hex string (0x + 64 hex chars)");
  }
  return keccak256(concatHex([stringToHex(invoiceJson), saltHex32]));
}

export function validateBillSchedule(dueAt: number, payBy: number, nowSec?: number): void {
  const grace = payBy - dueAt;
  if (grace < MIN_GRACE_WINDOW) {
    throw new Error(`Grace window must be at least ${MIN_GRACE_WINDOW}s (got ${grace}s).`);
  }
  if (grace > MAX_GRACE_WINDOW) {
    throw new Error(`Grace window cannot exceed ${MAX_GRACE_WINDOW}s (got ${grace}s).`);
  }
  if (nowSec !== undefined) {
    if (dueAt <= nowSec) {
      throw new Error("Maturity timestamp (dueAt) must be strictly in the future.");
    }
    if (dueAt - nowSec > MAX_TERM) {
      throw new Error(`Term cannot exceed ${MAX_TERM}s.`);
    }
  }
}

export function computeBillNonce(chainId: number | bigint, usanceAddress: Address, t: BillTerms): Hex {
  return keccak256(
    encodeAbiParameters(
      parseAbiParameters(
        "bytes32, uint256, address, address, address, uint128, uint40, uint40, bytes32, uint256, bool",
      ),
      [
        BILL_NONCE_TAG,
        BigInt(chainId),
        usanceAddress,
        t.debtor,
        t.supplier,
        t.face,
        t.dueAt,
        t.payBy,
        t.invoiceHash,
        t.debtorAgentId,
        t.useAgentId,
      ],
    ),
  );
}

export function computeBuyNonce(
  chainId: number | bigint,
  usanceAddress: Address,
  billId: bigint,
  price: bigint,
  listingVersion: bigint,
  buyer: Address,
): Hex {
  return keccak256(
    encodeAbiParameters(parseAbiParameters("bytes32, uint256, address, uint256, uint128, uint64, address"), [
      BUY_NONCE_TAG,
      BigInt(chainId),
      usanceAddress,
      billId,
      price,
      listingVersion,
      buyer,
    ]),
  );
}

export function tusd8Domain(chainId: number, tokenAddress: Address = TUSD8_ADDRESS) {
  return {
    name: "tUSD8",
    version: "2",
    chainId,
    verifyingContract: tokenAddress,
  } as const;
}

export const receiveWithAuthorizationTypes = {
  ReceiveWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

export const cancelAuthorizationTypes = {
  CancelAuthorization: [
    { name: "authorizer", type: "address" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

export const permitTypes = {
  Permit: [
    { name: "owner", type: "address" },
    { name: "spender", type: "address" },
    { name: "value", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export function buildBillTypedData(
  chainId: number,
  usanceAddress: Address,
  terms: BillTerms,
  tokenAddress: Address = TUSD8_ADDRESS,
  nowSec?: number,
) {
  if (terms.face <= 0n) throw new Error("Bill face amount must be positive.");
  if (terms.debtor.toLowerCase() === terms.supplier.toLowerCase()) {
    throw new Error("Debtor and supplier cannot be the same address.");
  }
  validateBillSchedule(terms.dueAt, terms.payBy, nowSec);

  const nonce = computeBillNonce(chainId, usanceAddress, terms);
  return {
    domain: tusd8Domain(chainId, tokenAddress),
    types: receiveWithAuthorizationTypes,
    primaryType: "ReceiveWithAuthorization" as const,
    message: {
      from: terms.debtor,
      to: usanceAddress,
      value: terms.face,
      validAfter: BigInt(terms.dueAt),
      validBefore: BigInt(terms.payBy),
      nonce,
    },
    nonce,
    billId: BigInt(nonce),
  };
}

export function buildCancelTypedData(
  chainId: number,
  authorizer: Address,
  nonce: Hex,
  tokenAddress: Address = TUSD8_ADDRESS,
) {
  return {
    domain: tusd8Domain(chainId, tokenAddress),
    types: cancelAuthorizationTypes,
    primaryType: "CancelAuthorization" as const,
    message: {
      authorizer,
      nonce,
    },
  };
}

export function buildPermitTypedData(
  chainId: number,
  owner: Address,
  spender: Address,
  value: bigint,
  nonce: bigint,
  deadline: bigint,
  tokenAddress: Address = TUSD8_ADDRESS,
) {
  return {
    domain: tusd8Domain(chainId, tokenAddress),
    types: permitTypes,
    primaryType: "Permit" as const,
    message: {
      owner,
      spender,
      value,
      nonce,
      deadline,
    },
  };
}
