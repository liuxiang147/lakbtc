/**
 * 部署 LAK 治理时间锁（T2 · 治理加固）
 *
 * 用法：
 *   # 全新部署（部署即自我管理，无过渡期）
 *   npx hardhat run scripts/deploy-timelock.js --network sepolia
 *
 *   # 对已部署实例做收尾（放弃多余的管理员，并复核配置）
 *   TIMELOCK=0x... npx hardhat run scripts/deploy-timelock.js --network sepolia
 *
 * 环境变量：
 *   SAFE       提议者多签地址；缺省读取 deployments/safe-<network>.json
 *   MIN_DELAY  最小延迟秒数，缺省 172800（48 小时）
 *   EXECUTORS  执行者地址（逗号分隔），缺省 0x0 表示任何人可执行
 *   TIMELOCK   已部署的时间锁地址；提供则跳过部署，只做收尾与复核
 *
 * 关于管理员（OpenZeppelin 5.0.2 行为）：
 *   构造函数**总是**把 DEFAULT_ADMIN_ROLE 授予时间锁自身（自我管理）。
 *   第 4 个参数 admin 只是「可选的过渡管理员」。本脚本默认传 address(0)，
 *   即部署完成的那一刻起就只有时间锁能管理自己，不存在过渡期特权。
 *   注意 5.0 已移除旧版（4.x）的 TIMELOCK_ADMIN_ROLE，统一用 DEFAULT_ADMIN_ROLE。
 *
 * 注意：本脚本只处理时间锁，**不改动 LAK 合约的角色**。
 *       角色迁移由后续步骤通过多签执行（PAUSER_ROLE 保留在多签，不迁移）。
 */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

function writeJson(rel, obj) {
  const f = path.join(__dirname, "..", rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(obj, null, 2));
}

async function main() {
  const { ethers, network } = hre;
  const [deployer] = await ethers.getSigners();

  /* --------------------------------- 参数准备 -------------------------------- */

  const safeFile = path.join(__dirname, "..", "deployments", `safe-${network.name}.json`);
  if (!fs.existsSync(safeFile)) throw new Error("缺少多签记录，请先运行 scripts/create-safe.js");
  const safe = process.env.SAFE || JSON.parse(fs.readFileSync(safeFile, "utf8")).safeAddress;

  const minDelay = Number(process.env.MIN_DELAY || 48 * 3600);
  const proposers = [safe];
  const executors = (process.env.EXECUTORS || ethers.ZeroAddress)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (!ethers.isAddress(safe)) throw new Error("多签地址非法: " + safe);
  if ((await ethers.provider.getCode(safe)) === "0x") throw new Error("多签地址上没有合约代码: " + safe);
  if (!Number.isInteger(minDelay) || minDelay < 0) throw new Error("MIN_DELAY 必须是非负整数");

  const fmtExecutors = executors
    .map((e) => (e === ethers.ZeroAddress ? "任何地址（address(0)，开放执行）" : e))
    .join(", ");

  console.log("=".repeat(72));
  console.log(`网络         : ${network.name}`);
  console.log(`部署账户     : ${deployer.address}`);
  console.log(`余额         : ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} ETH`);
  console.log(`最小延迟     : ${minDelay} 秒（${(minDelay / 3600).toFixed(2)} 小时）`);
  console.log(`提议者       : ${proposers.join(", ")}`);
  console.log(`执行者       : ${fmtExecutors}`);
  console.log("=".repeat(72));

  /* ------------------------------- 部署 / 复用 ------------------------------- */

  let timelock;
  let address;
  let txHash = null;
  let blockNumber = null;

  if (process.env.TIMELOCK) {
    address = process.env.TIMELOCK;
    if (!ethers.isAddress(address)) throw new Error("TIMELOCK 地址非法: " + address);
    if ((await ethers.provider.getCode(address)) === "0x") throw new Error("该地址上没有合约代码");
    timelock = await ethers.getContractAt("LAKTimelock", address);
    console.log(`复用已部署实例: ${address}（跳过部署，仅做收尾与复核）`);
  } else {
    const Factory = await ethers.getContractFactory("LAKTimelock");
    // admin 传 address(0)：构造函数会让时间锁自我管理，且不授予任何外部地址过渡权限
    timelock = await Factory.deploy(minDelay, proposers, executors, ethers.ZeroAddress);
    console.log(`部署交易     : ${timelock.deploymentTransaction().hash}`);
    await timelock.waitForDeployment();
    address = await timelock.getAddress();
    const receipt = await timelock.deploymentTransaction().wait();
    txHash = timelock.deploymentTransaction().hash;
    blockNumber = receipt.blockNumber;
    console.log(`时间锁地址   : ${address}`);
    console.log(`已上链       : 区块 ${receipt.blockNumber}，gas ${receipt.gasUsed}`);
  }

  /* ---------------------------- 收尾：确保无外部管理员 ---------------------------- */

  const ADMIN = await timelock.DEFAULT_ADMIN_ROLE();
  if (await timelock.hasRole(ADMIN, deployer.address)) {
    const tx = await timelock.renounceRole(ADMIN, deployer.address);
    await tx.wait();
    console.log(`✔ 已放弃部署者的 DEFAULT_ADMIN_ROLE: ${tx.hash}`);
  } else {
    console.log("✔ 部署者不持有 DEFAULT_ADMIN_ROLE（无需放弃）");
  }

  /* ---------------------------------- 复核 ---------------------------------- */

  console.log();
  console.log("--- 配置复核 ---");
  const adminDeployer = await timelock.hasRole(ADMIN, deployer.address);
  const adminSelf = await timelock.hasRole(ADMIN, address);
  const safeProposer = await timelock.hasRole(await timelock.PROPOSER_ROLE(), safe);
  const safeCanceller = await timelock.hasRole(await timelock.CANCELLER_ROLE(), safe);
  const openExec = await timelock.hasRole(await timelock.EXECUTOR_ROLE(), ethers.ZeroAddress);
  const delay = await timelock.getMinDelay();

  console.log(`minDelay                    : ${delay.toString()} 秒（${(Number(delay) / 3600).toFixed(2)} 小时）`);
  console.log(`部署者持有 DEFAULT_ADMIN    : ${adminDeployer}（应为 false）`);
  console.log(`时间锁持有 DEFAULT_ADMIN    : ${adminSelf}（应为 true）`);
  console.log(`多签持有 PROPOSER_ROLE      : ${safeProposer}（应为 true）`);
  console.log(`多签持有 CANCELLER_ROLE     : ${safeCanceller}（应为 true）`);
  console.log(`EXECUTOR 开放给 address(0)  : ${openExec}`);

  writeJson(`deployments/timelock-${network.name}.json`, {
    network: network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    address,
    minDelay: Number(delay),
    proposers,
    executors,
    selfAdministered: adminSelf && !adminDeployer,
    deployer: deployer.address,
    txHash,
    blockNumber,
    updatedAt: new Date().toISOString(),
  });
  console.log();
  console.log(`记录已保存   : deployments/timelock-${network.name}.json`);
  console.log();
  console.log("下一步：把 LAK 的六个角色转交时间锁（PAUSER_ROLE 保留在多签，不迁移）");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
