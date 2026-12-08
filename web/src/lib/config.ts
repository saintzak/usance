import {
  AEVUM_CHAIN_ID,
  ERC8004_IDENTITY_REGISTRY,
  TUSD8_ADDRESS,
  type Address,
} from "@usance/sdk";

export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL || "https://rpc-test.qday.info";
export const USANCE_ADDRESS = (process.env.NEXT_PUBLIC_USANCE_ADDRESS ||
  "0x0000000000000000000000000000000000000000") as Address;
export const DEPLOY_BLOCK = BigInt(process.env.NEXT_PUBLIC_DEPLOY_BLOCK || "0");
export const PRIMARY_LINE_ID = BigInt(process.env.NEXT_PUBLIC_PRIMARY_LINE_ID || "1");
export const DESK_AGENT_ID = BigInt(process.env.NEXT_PUBLIC_DESK_AGENT_ID || "0");
export const SANDBOX_DEBTOR_AGENT_ID = BigInt(process.env.NEXT_PUBLIC_SANDBOX_DEBTOR_AGENT_ID || "0");
export const REPO_URL = process.env.NEXT_PUBLIC_REPO_URL || "https://github.com/saintzak/usance";

export const CHAIN_CONFIG = {
  chainId: AEVUM_CHAIN_ID,
  rpcUrl: RPC_URL,
  tUSD8: TUSD8_ADDRESS,
  identityRegistry: ERC8004_IDENTITY_REGISTRY,
  usanceBills: USANCE_ADDRESS,
  isConfigured: USANCE_ADDRESS.toLowerCase() !== "0x0000000000000000000000000000000000000000",
} as const;

export const BILL_STATUS_LABELS: Record<number, string> = {
  0: "None",
  1: "Active",
  2: "Settled",
  3: "Dishonored",
  4: "Lapsed",
};

export const DISHONOR_REASON_LABELS: Record<number, string> = {
  0: "None",
  1: "Voided by Debtor",
  2: "Expired Unpaid (Protested)",
};
