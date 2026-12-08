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

## Live Aevum Testnet deployment (Chain ID 44005)

All contracts, identities, credit lines, settlements, and dishonor proofs below are deployed and verifiable on QDay Aevum Testnet (`contracts/deployments/aevum.json`).

### Contracts & Registered Identities

| Component | Address / ID | Explorer |
|---|---|---|
| `UsanceBills` (ERC-721 + Factoring) | `0xcb207D0de11B0e1C8C3717b141f1C19476Ce3465` (Block `5200860`) | [View Contract](https://explorer-test.qday.info/address/0xcb207D0de11B0e1C8C3717b141f1C19476Ce3465) |
| `tUSD8` (`FiatTokenV2_2`) | `0x456569838f1d43009A91ebA4263147Afd7233483` | [View Token](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) |
| ERC-8004 Identity Registry | `0xF45E7f39Caba1d2055f613970575a7e7069636Be` | [View Registry](https://explorer-test.qday.info/address/0xF45E7f39Caba1d2055f613970575a7e7069636Be) |
| AI Factoring Desk Agent | ERC-8004 `#1865` (`0x4BbD...9d2c`) | [Register Tx](https://explorer-test.qday.info/tx/0x4c77b0587d5cf02b6aaf5ccdec9ffea1de63f74b05639fd857a69da12aa2f777) |
| Sandbox Debtor (Meridian Logistics) | ERC-8004 `#1866` (`0x75De...C568`) | [Register Tx](https://explorer-test.qday.info/tx/0x34d600240ed9b9ad64d0b3751ad1027fef7a58a8692c207aa89abe624f6d233c) |
| Demo Defaulter (Harborline Freight) | ERC-8004 `#1867` (`0x4556...7579`) | [Register Tx](https://explorer-test.qday.info/tx/0x4ba76df989d21a42a40d36acc6b8f8020f85782013f28845169bb593b20ebba5) |

### Verified End-to-End Lifecycle Transactions

| Step | Action | Transaction Hash |
|---|---|---|
| Deploy | Deploy `UsanceBills` (`evmVersion: shanghai`, legacy type-0) | [`0x2afc4f8a...09a3a`](https://explorer-test.qday.info/tx/0x2afc4f8a7f095648e43ccb8fdef28604429d55a96a1f08e55bda09a15c809a3a) |
| Permit Line | `openLineWithPermit()` (Line `#1`: `5.00 tUSD8` cap, `>= 3%` discount floor, zero-dishonor + allowlist) | [`0xaa3e5d0e...97cfc`](https://explorer-test.qday.info/tx/0xaa3e5d0e4b93f9bdd72b18b1fdb34c1f84516324ef71d824279127deb5d97cfc) |
| Allowlist | `setLineDebtor(1, sandboxBuyer, true)` | [`0x26e802ef...7119c`](https://explorer-test.qday.info/tx/0x26e802ef17787af3df8f552aedf542990be11dc827e330b753ebb5743d57119c) |
| Bill #1 Draw | Gasless `draw()` (`0.05 tUSD8` face, `validAfter = dueAt`, 0 locked) | [`0xaab8816d...62f68`](https://explorer-test.qday.info/tx/0xaab8816d5c1ba9b18c9ede2833755efe60a477aec14950ec4534d52651a62f68) |
| Bill #1 List | `list()` at 3% discount (`0.0485 tUSD8`, after 0% prompt-injection attempt reverted) | [`0x623501dd...04a11`](https://explorer-test.qday.info/tx/0x623501ddd1faa4d1f3a8dd5f35b47fb60cf3f65454343f101bea3b532aa04a11) |
| Bill #1 Factor | AI Desk `buyWithLine()` (Treasury pays `0.0485 tUSD8`, receives ERC-721 NFT) | [`0x3eb3b9d4...77339`](https://explorer-test.qday.info/tx/0x3eb3b9d4bb3e1f9b9091306bb903bf4ebbbcc6b069ae8c33a925ad7007477339) |
| Bill #1 Settle | Live maturity `settle()` (`0.05 tUSD8` pulled from buyer via EIP-3009 to Treasury) | [`0xcc7ba4c6...7979f`](https://explorer-test.qday.info/tx/0xcc7ba4c60ac97b4afc7a302dd0bafbcad1b863cf6a993429ba247ddfe97f979f) |
| Bill #2 Draw | Gasless `draw()` (`0.03 tUSD8` by Harborline Freight) | [`0x1f61f12d...00cec`](https://explorer-test.qday.info/tx/0x1f61f12dbd478daead2e7e9e575d62ce88ed8f6eceb114b1d96a352427500cec) |
| Bill #2 Void | Debtor `cancelAuthorization()` on `tUSD8` | [`0x8ed9a0c7...c21de`](https://explorer-test.qday.info/tx/0x8ed9a0c76326ef4b70c03c9cb0c916cbfc08a9fdeb2bf75921edac10d82c21de) |
| Bill #2 Dishonor | `dishonor()` permanently records `VoidedByDebtor` (`dishonoredCount = 1`) | [`0xd4cc84d7...bd04e`](https://explorer-test.qday.info/tx/0xd4cc84d7dcc2e4c5792aa5d2615e2deb77779538d5e285c0a9cc20071b0bd04e) |
| Bill #3 Gate | Post-dishonor `draw()` (`0.02 tUSD8`) refused by Desk (`0x32dea882` = `DebtorHasDishonor`) | [`0x2a30de95...c1f2a`](https://explorer-test.qday.info/tx/0x2a30de955a00fd4dd0180b1da93ef926fdedcfe4b369579845a9e147ef6c1f2a) |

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
