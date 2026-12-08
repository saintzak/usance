import { ethers } from "hardhat";
import fs from "node:fs";
import path from "node:path";

const REAL_TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483";
const REAL_ERC8004 = "0xF45E7f39Caba1d2055f613970575a7e7069636Be";

async function main() {
  const [deployer] = await ethers.getSigners();
  const net = await ethers.provider.getNetwork();
  const chainId = Number(net.chainId);
  const balance = await ethers.provider.getBalance(deployer.address);

  console.log(`Deploying UsanceBills on chainId=${chainId} from ${deployer.address}`);
  console.log(`Deployer native balance: ${ethers.formatEther(balance)} tQDAY`);

  if (balance === 0n) {
    throw new Error("Deployer has 0 tQDAY. Fund the deployer address from the Aevum faucet first.");
  }

  const UsanceBills = await ethers.getContractFactory("UsanceBills");
  const usance = await UsanceBills.deploy(REAL_TUSD8, REAL_ERC8004, {
    type: 0,
    gasPrice: ethers.parseUnits("1", "gwei"),
  });
  const deployTx = usance.deploymentTransaction();
  await usance.waitForDeployment();
  const receipt = deployTx ? await deployTx.wait() : null;
  const address = await usance.getAddress();

  const outDir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(outDir, { recursive: true });
  const filePath = path.join(outDir, chainId === 44005 ? "aevum.json" : `chain-${chainId}.json`);
  const existing = fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, "utf8")) : {};

  const payload = {
    ...existing,
    network: chainId === 44005 ? "QDay Aevum Testnet" : `chain-${chainId}`,
    chainId,
    deployedAt: new Date().toISOString(),
    deployer: deployer.address,
    tUSD8: REAL_TUSD8,
    identityRegistry: REAL_ERC8004,
    usanceBills: address,
    deployTxHash: deployTx?.hash ?? null,
    deployBlock: receipt?.blockNumber ?? null,
    explorerContractUrl: `https://explorer-test.qday.info/address/${address}`,
    explorerDeployTxUrl: deployTx ? `https://explorer-test.qday.info/tx/${deployTx.hash}` : null,
  };

  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2));
  console.log("Deployment written to:", filePath);
  console.log(JSON.stringify(payload, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
