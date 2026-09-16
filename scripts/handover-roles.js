/**
 * 角色交接：把 LAK 的七类角色授予多签，并撤销部署者的角色
 *
 * 用途：
 *   - 部署时未设置 MULTISIG，事后补做交接
 *   - 部署过程中途失败（如 RPC 超时）后的补完
 *   - 幂等：已授予/已撤销的会被跳过，重复运行安全
 *
 * 用法：
 *   npx hardhat run scripts/handover-roles.js --network sepolia
 *   RENOUNCE=true npx hardhat run scripts/handover-roles.js --network sepolia   # 同时撤销部署者角色
 *
 * 环境变量：
 *   TOKEN       LAK 合约地址；缺省读 deployments/<network>.json
 *   SAFE        多签地址；缺省读 deployments/safe-<network>.json
 *   RENOUNCE    true 表示交接完成后撤销部署者的全部角色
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

// 撤销顺序：DEFAULT_ADMIN_ROLE 必须最后（它是其余角色的管理员）
const REVOKE_ORDER = [...ROLES.filter((r) => r !== "DEFAULT_ADMIN_ROLE"), "DEFAULT_ADMIN_ROLE"];

function readJson(rel) {
  const f = path.join(__dirname, "..", rel);
  if (!fs.existsSync(f)) throw new Error("缺少文件: " + rel);
  return JSON.parse(fs.readFileSync(f, "utf8"));
}

async function main() {
  const { ethers, network } = hre;
  const [deployer] = await ethers.getSigners();

  const tokenAddress = process.env.TOKEN || readJson(`deployments/${network.name}.json`).address;
  const safeAddress = process.env.SAFE || readJson(`deployments/safe-${network.name}.json`).safeAddress;
  const renounce = process.env.RENOUNCE === "true";

  if (!ethers.isAddress(safeAddress)) throw new Error("多签地址非法: " + safeAddress);
  if ((await ethers.provider.getCode(safeAddress)) === "0x") throw new Error("多签地址上没有合约代码");
  if (safeAddress.toLowerCase() === deployer.address.toLowerCase()) throw new Error("目标与部署账户相同");

  const token = await ethers.getContractAt("LAK", tokenAddress);

  console.log("=".repeat(72));
  console.log(`网络         : ${network.name}`);
  console.log(`LAK 合约     : ${tokenAddress}`);
  console.log(`多签         : ${safeAddress}`);
  console.log(`部署账户     : ${deployer.address}`);
  console.log(`撤销部署者角色: ${renounce}`);
  console.log("=".repeat(72));

  /* ------------------------------ 1. 授予多签 ------------------------------ */

  console.log();
  console.log("--- 授予多签 ---");
  for (const name of ROLES) {
    const role = await token[name]();
    if (await token.hasRole(role, safeAddress)) {
      console.log(`   ${name.padEnd(20)} 已持有，跳过`);
      continue;
    }
    const tx = await token.grantRole(role, safeAddress);
    await tx.wait();
    console.log(`✔ ${name.padEnd(20)} → 多签  (${tx.hash})`);
  }

  /* --------------------------- 2. 撤销部署者角色 --------------------------- */

  if (renounce) {
    console.log();
    console.log("--- 撤销部署者角色 ---");
    for (const name of REVOKE_ORDER) {
      const role = await token[name]();
      if (!(await token.hasRole(role, deployer.address))) {
        console.log(`   ${name.padEnd(20)} 已无，跳过`);
        continue;
      }
      const tx = await token.renounceRole(role, deployer.address);
      await tx.wait();
      console.log(`✔ ${name.padEnd(20)} ← 部署者 (${tx.hash})`);
    }
  }

  /* --------------------------------- 3. 复核 --------------------------------- */

  console.log();
  console.log("--- 复核 ---");
  let allGood = true;
  for (const name of ROLES) {
    const role = await token[name]();
    const atSafe = await token.hasRole(role, safeAddress);
    const atDeployer = await token.hasRole(role, deployer.address);
    const ok = atSafe && !atDeployer;
    if (!ok) allGood = false;
    console.log(`   ${name.padEnd(20)} 多签=${String(atSafe).padEnd(5)} 部署者=${String(atDeployer).padEnd(5)} ${ok ? "✅" : "⚠️"}`);
  }
  console.log();
  console.log(allGood ? "✅ 交接完成：七类角色均由多签持有，部署者已无任何权限" : "⚠️ 仍有角色未达预期，请检查");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
