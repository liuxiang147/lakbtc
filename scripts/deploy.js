/**
 * 部署 LAK（娱乐 / 电子音乐 / Club 生态代币）
 *
 * 用法：
 *   npx hardhat run scripts/deploy.js --network sepolia
 *   npx hardhat run scripts/deploy.js --network ethereum
 *
 * 环境变量：
 *   INITIAL_SUPPLY  创世发行量（人类可读，默认 6300000 = 硬顶 30%）
 *   MULTISIG        可选，多签地址；部署后把所有角色一并授予
 *   RENOUNCE=true   可选，交接给多签后撤销部署者自身的全部角色
 */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

const ROLES = [
  "DEFAULT_ADMIN_ROLE",
  "MINTER_ROLE",
  "BURNER_ROLE",
  "PAUSER_ROLE",
  "COMPLIANCE_ROLE",
  "FEE_ROLE",
  "ORACLE_ROLE",
];

async function main() {
  const { ethers, network } = hre;
  const [deployer] = await ethers.getSigners();
  const chainId = Number((await ethers.provider.getNetwork()).chainId);

  const initialSupplyHuman = process.env.INITIAL_SUPPLY || "6300000";
  const initialSupply = ethers.parseUnits(initialSupplyHuman, 18);

  console.log("=".repeat(66));
  console.log(`网络       : ${network.name} (chainId ${chainId})`);
  console.log(`部署账户   : ${deployer.address}`);
  console.log(`账户余额   : ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} ETH`);
  console.log(`创世发行   : ${initialSupplyHuman} LAK`);
  console.log("=".repeat(66));

  const LAK = await ethers.getContractFactory("LAK");
  const token = await LAK.deploy(initialSupply, deployer.address);
  await token.waitForDeployment();

  const address = await token.getAddress();
  const tx = token.deploymentTransaction();
  console.log(`✔ LAK 部署成功: ${address}`);
  if (tx) console.log(`  交易哈希: ${tx.hash}`);

  const multisig = (process.env.MULTISIG || "").trim();
  if (multisig && ethers.isAddress(multisig)) {
    for (const r of ROLES) {
      const role = await token[r]();
      const txr = await token.grantRole(role, multisig);
      await txr.wait();
      console.log(`  已授予 ${r} → ${multisig}`);
    }
    if (process.env.RENOUNCE === "true") {
      for (const r of ROLES) {
        const role = await token[r]();
        const txr = await token.revokeRole(role, deployer.address);
        await txr.wait();
      }
      console.log(`  已撤销部署者 ${deployer.address} 的全部角色（仅多签可控）`);
    }
  } else {
    console.log("  提示：未设置 MULTISIG，权限暂由部署账户持有，建议尽快交接多签");
  }

  const info = {
    network: network.name,
    chainId,
    address,
    deployer: deployer.address,
    admin: multisig || deployer.address,
    name: await token.name(),
    symbol: await token.symbol(),
    decimals: Number(await token.decimals()),
    initialSupply: ethers.formatUnits(initialSupply, 18),
    maxSupply: ethers.formatUnits(await token.MAX_SUPPLY(), 18),
    feeBps: Number(await token.feeBps()),
    burnBps: Number(await token.currentBurnBps()),
    txHash: tx ? tx.hash : null,
    deployedAt: new Date().toISOString(),
  };

  const dir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${network.name}.json`), JSON.stringify(info, null, 2));
  console.log(`✔ 部署信息: deployments/${network.name}.json`);
  console.log(`  验证命令: npx hardhat verify ${address} "${initialSupply}" "${deployer.address}" --network ${network.name}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
