# Usance

Post-dated EIP-3009 bills of exchange, transferable ERC-721 receivables, permit-bounded AI factoring credit lines, and provable on-chain dishonor records on QDay Aevum Testnet (Chain ID 44005).

## Problem

Small suppliers routinely wait 30 to 90 days on net-terms invoices. On-chain invoice checkouts either force the buyer to pay immediately or lock the buyer's working capital inside an escrow contract until delivery. Meanwhile, giving an autonomous AI agent a funded wallet to buy receivables creates an unbounded drain risk if the agent key leaks or falls for a prompt injection inside an invoice memo.

## How Usance works

Usance combines three properties of `tUSD8` (Circle FiatTokenV2_2) that standard checkout flows leave unused:

1. `validAfter` turns an EIP-3009 `ReceiveWithAuthorization` into a post-dated instrument. The buyer signs once for a future due date (`dueAt`) and keeps 100% of their `tUSD8` in their own wallet until maturity.
2. `receiveWithAuthorization` restricts redemption to the `to` address (`UsanceBills`). No third party can front-run the authorization into a plain transfer, so the contract can mint a transferable ERC-721 bill NFT to the supplier and route proceeds at maturity strictly to `ownerOf(billId)`.
3. `cancelAuthorization` plus `authorizationState` makes a broken promise objective on-chain evidence. Because `UsanceBills` is the sole authorized collector, a consumed nonce on an active bill proves the debtor voided their own authorization before maturity.

```mermaid
sequenceDiagram
    participant Buyer as Debtor (Buyer)
    participant Relayer as Gasless Relayer
    participant Contract as UsanceBills (ERC-721)
    participant Supplier as Supplier
    participant Desk as AI Desk Agent (ERC-8004)
    participant Treasury as Factoring Treasury
    participant Token as tUSD8 (EIP-3009 / EIP-2612)

    Buyer->>Relayer: Off-chain EIP-3009 ReceiveWithAuthorization (validAfter = dueAt, nonce = billNonce(terms))
    Relayer->>Contract: draw(terms, debtorSig) [0 tUSD8 moved]
    Contract->>Token: Read live DOMAIN_SEPARATOR() & authorizationState()
    Contract-->>Supplier: Mint ERC-721 Bill #billId
    Supplier->>Contract: list(billId, askPrice <= 97% face, expiry < dueAt)
    Treasury->>Contract: openLineWithPermit(params, EIP-2612 permitSig) + setLineDebtor(buyer, true)
    Desk->>Contract: buyWithLine(lineId, billId, maxPrice)
    Contract->>Token: transferFrom(Treasury -> Contract, askPrice)
    Contract->>Token: transfer(Contract -> Supplier, askPrice)
    Contract-->>Treasury: Transfer ERC-721 Bill #billId (never to Desk Agent)
    Note over Buyer,Token: Maturity reached (dueAt < block.timestamp < payBy)
    Relayer->>Contract: settle(billId)
    Contract->>Token: receiveWithAuthorization(Buyer -> Contract, face)
    Contract->>Token: transfer(holder = Treasury, face)
```

### Protest for non-payment vs neutral lapse

If a holder simply forgets to call `settle()` during the collection window (`dueAt < now < payBy`), a solvent debtor should not be branded a defaulter. Usance mirrors bill-of-exchange law with two distinct outcomes after `payBy`:

- **Formal Protest (`protest(billId)`):** During the maturity window, anyone can file a protest only if view-only checks prove debtor fault (`balanceOf(debtor) < face`, `isBlacklisted(debtor)`, `authorizationState == true`, or invalid ERC-1271 signature while `tUSD8` is unpaused). Using view checks rather than `try/catch` around redemption prevents a relayer from forging a failure with low gas. The debtor can still cure the shortfall and call `settle()` before `payBy`. If the bill expires uncured after a protest, `dishonor()` marks it `Dishonored (ExpiredUnpaid)`.
- **Neutral Lapse (`Lapsed`):** If `payBy` passes with no prior protest and no voided authorization, `dishonor()` finalizes the bill as `Lapsed`, releasing line exposure without incrementing `dishonoredCount`.

## Architecture

| Package | Path | Responsibility |
|---|---|---|
| Contracts | `contracts/` | `UsanceBills.sol` (Solidity 0.8.24, Shanghai EVM), `IFiatTokenV2_2`, `IIdentityRegistry`, local mocks, unit + 200-step stateful fuzz tests, real Aevum fork test, Shanghai opcode scanner |
| SDK | `packages/usance-sdk/` | Aevum chain definition, ABIs, deterministic `computeBillNonce()` / `computeBuyNonce()`, salted invoice hashing, schedule validation, chunked 1,000-block log reader, plain-language error mapping |
| Web App | `web/` | Next.js 15 App Router editorial ledger (`/`), gasless issuer with plain-language EIP-712 prompt translator (`/issue`), live countdown bill dossier (`/bill/[id]`), AI Factoring Desk console (`/desk`), hardened `/api/relay`, `/api/sandbox`, and `/api/desk` routes |

## QDay Aevum integration

- **Network:** QDay Aevum Testnet, Chain ID `44005`, RPC `https://rpc-test.qday.info` (HTTPS polling, legacy type-0 transactions at `1 gwei`, `1s` block time).
- **Shanghai EVM compliance:** Compiled with `solc 0.8.24`, `evmVersion: "shanghai"`, storage-based OpenZeppelin `ReentrancyGuard` (no `TSTORE`/`TLOAD`/`MCOPY`). Every build runs `contracts/tools/check-shanghai.mjs` across all runtime and creation bytecodes.
- **`tUSD8` (`0x456569838f1d43009A91ebA4263147Afd7233483`):** Uses native `FiatTokenV2_2` bytes-signature overloads (`receiveWithAuthorization`, `cancelAuthorization`, `permit`), live `DOMAIN_SEPARATOR()` reads (never cached, proven dynamic on fork), `authorizationState()`, `isBlacklisted()`, and `paused()`.
- **ERC-8004 Identity Registry (`0xF45E7f39Caba1d2055f613970575a7e7069636Be`):** Integrates `isAuthorizedOrOwner()` and `ownerOf()` with a safe fallback when `identityRegistry == address(0)`, has no code, or reverts. Reputation is keyed by `(agentId, ownerAtDraw)` so buying an identity NFT or rotating approved operators cannot spoof or reset credit history.
- **1,000-block RPC log cap:** The UI reads structured views (`getBillIds`, `getBill`, `creditLines`, `addressRecords`) directly from the contract and chunks event queries to `<= 1,000` blocks via `getLogsChunked`.

## Security invariants & honest loss bounds

Verified by 15 unit tests (including 100-sample SDK-to-Solidity nonce parity and a 200-step randomized stateful sequence test) plus a live fork test against real `tUSD8` and `ERC-8004`:

- **I1 (Balance custody):** After every external call, `usd.balanceOf(UsanceBills) >= totalCredits`. The contract holds zero funds between transactions except pull-fallback credits accrued when a transfer to a blacklisted recipient fails. `withdraw()` checks `!usd.isBlacklisted(msg.sender)` so credits cannot bypass issuer freezes.
- **I2 (Terminal finality):** `Settled`, `Dishonored`, and `Lapsed` are final and mutually exclusive. Resolved bill NFTs are non-transferable in `_update` so settled or dead paper cannot be resold on NFT marketplaces.
- **I3 (Proceeds routing):** Settlement sends face value strictly to `ownerOf(billId)` at maturity.
- **I4 (Signature parity):** Post-dated EIP-3009 signatures verified at `draw()` redeem cleanly on real `tUSD8` at `dueAt + 1`, unless the debtor voided, lacked funds, was blacklisted, or `tUSD8` was paused.
- **I5 (No debtor approve path):** Funds leave a debtor's wallet exclusively through the debtor's own EIP-3009 signature committed to exact terms.
- **I6 (Desk mandate bounds):** Lifetime purchase cap on the primary demo line is `5.00 tUSD8`. Risk outstanding at any moment is at most `0.20 tUSD8` face (`0.194 tUSD8` paid at the 3% discount floor) per treasury-approved debtor. The Desk agent can only buy bills signed by debtors the treasury approved, at or below 97% of face value, and every purchased bill NFT routes directly to the treasury. A default blocks that debtor once `dishonor()` records it: immediately for a voided authorization, or after `payBy` for a protested non-payment. If maturing bills are never settled or protested, lapses release exposure without blocking the debtor, so lifetime loss is bounded only by the `5.00 tUSD8` purchase cap; the on-demand keeper sweep in `/api/sandbox` settles maturing demo bills automatically to prevent uncollected lapses.
- **I7 (Provable dishonor):** Active, unexpired, unvoided bills revert on `dishonor()`. Unprotested expirations become neutral `Lapsed`.

### Known limitations & trust assumptions

- **Testnet only and unaudited:** Built during Aevum Builder Challenge #1 for testnet `tUSD8` only.
- **Unsecured trade credit:** Like a real post-dated cheque, a debtor can cancel their authorization before maturity; Usance makes that default permanent, objective on-chain credit evidence rather than locking collateral upfront.
- **Upgradeable external contracts:** Both `tUSD8` (ZeppelinOS proxy) and QDay's ERC-8004 Identity Registry (EIP-1967 proxy) are upgradeable contracts controlled by QDay admins; `tUSD8` admins also hold pause and blacklist powers.
- **Serverless rate limits & keeper:** Vercel API rate limits live in per-isolate memory; hard loss limits are enforced globally on-chain by `UsanceBills`. The Desk agent and keeper run on-demand via API requests rather than as always-on daemons.
- **Sandbox demo wallets:** One-click sandbox scenarios sign with server-held testnet wallets cycling `0.02 tUSD8` inside a closed house loop (visitor input cannot change buyer, supplier, or amount).

## Live Aevum Testnet deployment

> Pending live deployment once throwaway deployer receives Discord `/faucet` testnet tokens. Deployed addresses and verified explorer transaction hashes will be recorded in `contracts/deployments/aevum.json` and mirrored here.

## Local setup & verification

Prerequisites: Node.js 22+ and npm 10+.

```bash
git clone https://github.com/saintzak/usance.git
cd usance
npm install

# Compile Solidity (Shanghai EVM) + verify zero Cancun opcodes
npm run contracts:build

# Build and test TypeScript SDK
npm run sdk:build
npm run sdk:test

# Run unit tests (15 tests, 100-sample nonce parity, 200-step stateful fuzz)
npm run contracts:test

# Run fork test against real tUSD8 and ERC-8004 on Aevum Testnet
npm run contracts:test:fork

# Typecheck and build Next.js web app
npm run web:lint
npm run web:build
```

### Environment variables (`web/.env.local`)

Copy `web/.env.example` to `web/.env.local`:

| Variable | Required | Purpose |
|---|---|---|
| `NEXT_PUBLIC_RPC_URL` | Yes | Aevum HTTPS RPC (`https://rpc-test.qday.info`) |
| `NEXT_PUBLIC_USANCE_ADDRESS` | Yes | Deployed `UsanceBills` address on Chain ID `44005` |
| `NEXT_PUBLIC_DEPLOY_BLOCK` | Recommended | Deployment block number for chunked log queries |
| `NEXT_PUBLIC_PRIMARY_LINE_ID` | Recommended | Active treasury credit line ID displayed on `/desk` (default `1`) |
| `NEXT_PUBLIC_DESK_AGENT_ID` | Optional | Registered ERC-8004 Agent ID for the Desk |
| `NEXT_PUBLIC_SANDBOX_DEBTOR_AGENT_ID` | Optional | Registered ERC-8004 Agent ID for the sandbox debtor |
| `TRUSTED_IP_HEADER` | Production | Platform client-IP header (`x-vercel-forwarded-for` on Vercel) |
| `RELAYER_PRIVATE_KEY` | Optional | Enables `/api/relay` gasless submissions (fresh testnet key only) |
| `SANDBOX_*_PRIVATE_KEY` | Optional | Enables closed-loop one-click demo buttons on `/` and `/desk` |

## Credits & license

Released under the MIT License ([LICENSE](LICENSE)). Based in part on [Aevum Starter Kit](https://github.com/qday-io/aevum-starter-kit) (MIT License, Copyright (c) 2026 PQA Labs) for the Shanghai opcode scanner, chunked log reader, and `MockUSD8` test base. See [NOTICE.md](NOTICE.md) for direct dependencies.
