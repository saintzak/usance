# Third-Party Notices

Usance is released under the MIT License (see [LICENSE](LICENSE)).

## Adapted Components
- **Aevum Starter Kit** (MIT License, Copyright (c) 2026 PQA Labs, https://github.com/qday-io/aevum-starter-kit):
  - Shanghai EVM opcode scanner (`contracts/tools/check-shanghai.mjs`) adapted for Hardhat artifacts.
  - Aevum Testnet chain constants and chunked log scanner (`packages/usance-sdk/src/chain.ts`, `logs.ts`).
  - Local `MockUSD8` test token base structure (`contracts/src/mocks/MockUSD8.sol`).

## Direct Dependencies
| Package | License | Used in |
|---|---|---|
| `@openzeppelin/contracts` (v5.1.0) | MIT | `contracts` |
| `hardhat` & `@nomicfoundation/*` | MIT | `contracts` |
| `viem` | MIT | `packages/usance-sdk`, `contracts`, `web` |
| `next`, `react`, `react-dom` | MIT | `web` |
| `tailwindcss` | MIT | `web` |
| `typescript` | Apache-2.0 | workspace |
