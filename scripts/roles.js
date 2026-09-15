/**
 * 角色权限管理（grant / revoke / 查询）
 *
 * 用法：
 *   TOKEN=0x... ROLE=MINTER_ROLE ACCOUNT=0x... ACTION=grant  npx hardhat run scripts/roles.js --network sepolia
 *   TOKEN=0x... ACTION=list ACCOUNT=0x...                    npx hardhat run scripts/roles.js --network sepolia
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

async function resolve(network) {
  if (process.env.TOKEN) return process.env.TOKEN;
  const f = path.join(__dirname, "..", "deployments", `${network.name}.json`);
  if (!fs.existsSync(f)) throw new Error("请设置 TOKEN 环境变量");
  return JSON.parse(fs.readFileSync(f, "utf8")).address;
}

async function main() {
  const { ethers, network } = hre;
  const token = await ethers.getContractAt("LAK", await resolve(network));
  const action = (process.env.ACTION || "list").toLowerCase();
  const account = process.env.ACCOUNT;

  if (action === "list") {
    if (!account) throw new Error("查询需要 ACCOUNT");
    console.log(`角色状态 @ ${account}`);
    for (const r of ROLE_NAMES) {
      const role = await token[r]();
      console.log(`  ${r.padEnd(20)} ${await token.hasRole(role, account)}`);
    }
    return;
  }

  const roleName = process.env.ROLE;
  if (!roleName || !ROLE_NAMES.includes(roleName)) throw new Error(`ROLE 必须是: ${ROLE_NAMES.join(" / ")}`);
  const role = await token[roleName]();

  if (action === "grant") {
    const tx = await token.grantRole(role, account);
    await tx.wait();
    console.log(`✔ 已授予 ${roleName} → ${account}`);
  } else if (action === "revoke") {
    const tx = await token.revokeRole(role, account);
    await tx.wait();
    console.log(`✔ 已撤销 ${roleName} ← ${account}`);
  } else {
    throw new Error("ACTION 仅支持 grant / revoke / list");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
