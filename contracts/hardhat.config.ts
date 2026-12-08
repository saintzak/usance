import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-ethers";
import "@nomicfoundation/hardhat-chai-matchers";
import "@nomicfoundation/hardhat-network-helpers";

const AEVUM_RPC = process.env.AEVUM_RPC_URL || "https://rpc-test.qday.info";
const DEPLOYER_KEY = process.env.DEPLOYER_PRIVATE_KEY || "";
const FORK_ENABLED = process.env.FORK === "1";

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      evmVersion: "shanghai",
      optimizer: {
        enabled: true,
        runs: 200,
      },
      viaIR: true,
    },
  },
  paths: {
    sources: "./src",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
  networks: {
    hardhat: {
      hardfork: "shanghai",
      chainId: FORK_ENABLED ? 440050 : 31337,
      chains: {
        44005: {
          hardforkHistory: {
            shanghai: 0,
          },
        },
      },
      ...(FORK_ENABLED
        ? {
            forking: {
              url: AEVUM_RPC,
            },
          }
        : {}),
    },
    aevum: {
      url: AEVUM_RPC,
      chainId: 44005,
      accounts: DEPLOYER_KEY ? [DEPLOYER_KEY] : [],
      gasPrice: 1_000_000_000,
    },
  },
  mocha: {
    timeout: 120_000,
  },
};

export default config;
