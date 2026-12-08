const ERROR_MESSAGES: Record<string, string> = {
  ZeroAddress: "An address parameter cannot be the zero address.",
  ZeroAmount: "Bill face amount must be greater than zero.",
  SelfDrawnBill: "Debtor and supplier cannot be the same address.",
  InvalidSchedule:
    "Maturity must be in the future (<= 365 days) with a grace window between 5 minutes and 30 days.",
  BillAlreadyExists: "A bill with these exact terms has already been drawn.",
  BillNotActive: "This bill is no longer active.",
  AuthorizationAlreadyConsumed: "This debtor payment authorization was already voided or used on tUSD8.",
  InvalidDebtorSignature: "Debtor EIP-3009 signature does not match the bill terms or tUSD8 domain.",
  DebtorNotAuthorizedForAgent: "Debtor wallet does not own or control the claimed ERC-8004 Agent ID.",
  InsufficientGasForIdentityCheck: "Relayer supplied too little gas to verify the ERC-8004 identity check.",
  InsufficientGasForProtest: "Relayer supplied too little gas to verify the debtor's protest fault check.",
  NotBillOwner: "Only the current ERC-721 holder of this bill can perform that action.",
  InvalidPrice: "Ask price must be greater than zero and cannot exceed the bill face value.",
  InvalidExpiry: "Listing expiry must be in the future and strictly before bill maturity.",
  ListingNotActive: "This bill is not currently listed for sale.",
  ListingExpired: "This listing has expired.",
  BillMatured: "This bill has already reached maturity; call settle or protest instead of buying.",
  PriceMismatch: "The listing price changed before execution.",
  InvalidBuyer: "Buyer cannot be the zero address or the current seller.",
  NotYetDue: "This bill has not passed its maturity timestamp yet.",
  PastPayBy: "The settlement window has passed; call dishonor to finalize as dishonored or lapsed.",
  TokenPaused: "tUSD8 is currently paused by the issuer; protest cannot brand the debtor.",
  AlreadyProtested: "A formal protest for non-payment has already been recorded for this bill.",
  DebtorSolvent: "Debtor currently has sufficient balance and a valid signature; call settle instead of protest.",
  NotDishonorable: "Bill cannot be dishonored while still active, unexpired, and unvoided.",
  InvalidLineParams: "Credit line caps, term, expiry, or minimum discount parameters are invalid.",
  InsufficientAllowance: "Treasury tUSD8 allowance is below the required amount.",
  InsufficientTreasuryBalance: "Treasury wallet currently lacks enough tUSD8 balance for this purchase.",
  LineNotFound: "Credit line does not exist.",
  NotLineTreasury: "Only the credit line treasury can manage or revoke this line.",
  NotLineAgent: "Only the authorized desk agent key can purchase under this line.",
  LineRevoked: "This credit line has been revoked by its treasury.",
  LineExpired: "This credit line has expired.",
  DiscountBelowFloor: "Refused by on-chain mandate: ask price violates the treasury's minimum discount floor.",
  ExceedsMaxBillFace: "Refused by on-chain mandate: bill face exceeds per-bill limit.",
  ExceedsLineCap: "Refused by on-chain mandate: purchase would exceed the credit line spend cap.",
  ExceedsMaxTerm: "Refused by on-chain mandate: remaining maturity exceeds the credit line maximum term.",
  ExceedsDebtorExposure: "Refused by on-chain mandate: active exposure limit for this debtor would be exceeded.",
  DebtorNotApproved: "Refused by on-chain mandate: debtor is not on this treasury's approved counterparty allowlist.",
  DebtorHasDishonor: "Refused by on-chain mandate: debtor (or its ERC-8004 owner) has an on-chain dishonor record.",
  AgentIdentityRequired: "Refused by on-chain mandate: debtor must hold a verified ERC-8004 Agent ID.",
  InsufficientCreditHistory: "Refused by on-chain mandate: debtor lacks enough distinct settled suppliers.",
  AccountFrozen: "Withdrawal is blocked while the account is blacklisted on tUSD8.",
  NoCreditAvailable: "No pull-fallback credit is available for this account.",
  TransferFailed: "Token transfer failed.",
};

export function toPlainError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  for (const [key, message] of Object.entries(ERROR_MESSAGES)) {
    if (raw.includes(key)) return message;
  }
  if (raw.includes("authorization is used or canceled")) {
    return "tUSD8 rejected settlement: the debtor voided or already consumed this authorization.";
  }
  if (raw.includes("transfer amount exceeds balance")) {
    return "tUSD8 rejected settlement: debtor wallet currently lacks sufficient tUSD8 balance.";
  }
  if (raw.includes("authorization is not yet valid")) {
    return "tUSD8 rejected settlement: block timestamp has not passed validAfter yet.";
  }
  if (raw.includes("User rejected")) {
    return "Wallet signature or transaction was canceled in your wallet.";
  }
  return raw.length > 220 ? `${raw.slice(0, 220)}...` : raw;
}
