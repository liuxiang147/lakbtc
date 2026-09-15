/**
 * 通过 Gnosis Safe 多签执行合约调用（治理 / 演练）
 *
 * 用法：
 *   # 预设：批量撤销部署者的全部角色，完成权限移交
 *   PRESET=renounce-deployer npx hardhat run scripts/safe-exec.js --network sepolia
 *
 *   # 自定义调用
 *   SAFE=0x... TO=0x... DATA=0x... npx hardhat run scripts/safe-exec.js --network sepolia
 *
 * 环境变量：
 *   SAFE        多签地址；缺省读取 deployments/safe-<network>.json
 *   TO / DATA   自定义目标合约与 calldata（与 PRESET 二选一）
 *   TOKEN       LAK 合约地址；缺省读取 deployments/<network>.json
 *   PRIVATE_KEY 签名私钥（取 .env 中第一个），必须是该 Safe 的持有人
 *
 * 说明：多个 transactions 会由协议套件自动打包进 MultiSend，一笔 Safe 交易内完成。
 */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

const ROLE_NAMES = [
  "DEFAULT_ADMIN_ROLE",
  "MINTER_ROLE",
  "BURNER_ROLE",
  "PAUSER_ROLE",
  "COMPLIANCE_ROLE",
  "FEE_ROLE",
  "ORACLE_ROLE",
];

function readJson(rel) {
  const f = path.join(__dirname, "..", rel);
  if (!fs.existsSync(f)) throw new Error("缺少文件: " + rel);
  return JSON.parse(fs.readFileSync(f, "utf8"));
}

async function main() {
  const { ethers, network } = hre;
  const [deployer] = await ethers.getSigners();

  const pk = (process.env.PRIVATE_KEY || "").split(",")[0].trim();
  const signer = pk.startsWith("0x") ? pk : "0x" + pk;

  const safeAddress = process.env.SAFE || readJson(`deployments/safe-${network.name}.json`).safeAddress;
  const tokenAddress = process.env.TOKEN || readJson(`deployments/${network.name}.json`).address;

  const transactions = [];

  if (process.env.PRESET === "renounce-deployer") {
    const token = await ethers.getContractAt("LAK", tokenAddress);
    for (const name of ROLE_NAMES) {
      transactions.push({
        to: tokenAddress,
        value: "0",
        data: token.interface.encodeFunctionData("revokeRole", [await token[name](), deployer.address]),
      });
    }
    console.log(`预设 renounce-deployer：由多签批量撤销 ${deployer.address} 的全部 ${transactions.length} 个角色`);
  } else if (process.env.TO && process.env.DATA) {
    transactions.push({ to: process.env.TO, value: process.env.VALUE || "0", data: process.env.DATA });
  } else {
    throw new Error("需要指定 PRESET，或同时提供 TO 与 DATA");
  }

  console.log("=".repeat(66));
  console.log(`网络      : ${network.name}`);
  console.log(`多签      : ${safeAddress}`);
  console.log(`签名者    : ${deployer.address}`);
  console.log(`交易数量  : ${transactions.length}`);
  console.log("=".repeat(66));

  const Safe = require("@safe-global/protocol-kit").default || require("@safe-global/protocol-kit");
  const protocolKit = await Safe.init({ provider: hre.network.config.url, signer, safeAddress });

  const owners = await protocolKit.getOwners();
  const threshold = await protocolKit.getThreshold();
  const isOwner = await protocolKit.isOwner(deployer.address);
  console.log(`多签持有人 : ${owners.join(", ")}`);
  console.log(`签名阈值   : ${threshold} / ${owners.length}`);
  console.log(`签名者资格 : ${isOwner ? "是持有人" : "不是持有人（无法签名）"}`);
  if (!isOwner) throw new Error("当前私钥不是该多签的持有人");

  const safeTx = await protocolKit.createTransaction({ transactions });
  const signed = await protocolKit.signTransaction(safeTx);
  const result = await protocolKit.executeTransaction(signed);

  const response = result.transactionResponse;
  const hash = (response && response.hash) || result.hash;
  console.log(`✔ 多签交易已执行: ${hash}`);
  const receipt = response && (await response.wait());
  if (receipt) console.log(`  区块 ${receipt.blockNumber}，gas ${receipt.gasUsed}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
