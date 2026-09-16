/**
 * Gnosis Safe 持有人与阈值管理（治理加固 T1：多签分散化）
 *
 * 用法：
 *   ACTION=list                      npx hardhat run scripts/safe-owners.js --network sepolia
 *   ACTION=add OWNERS=0xaaa,0xbbb THRESHOLD=2   npx hardhat run scripts/safe-owners.js --network sepolia
 *   ACTION=remove OWNERS=0xaaa THRESHOLD=1      npx hardhat run scripts/safe-owners.js --network sepolia
 *   ACTION=threshold THRESHOLD=3                npx hardhat run scripts/safe-owners.js --network sepolia
 *
 * 环境变量：
 *   SAFE        多签地址；缺省读取 deployments/safe-<network>.json
 *   ACTION      list / add / remove / threshold，缺省 list
 *   OWNERS      目标持有人地址，逗号分隔（add / remove 用）
 *   THRESHOLD   目标签名阈值；add / remove 缺省保持当前值
 *   PRIVATE_KEY 当前持有人私钥（取 .env 中第一个，必须是该 Safe 的持有人）
 *
 * 说明：
 *   - 所有变更打包为一笔 Safe 交易（协议套件自动 MultiSend），避免中间态暴露
 *   - 签名阈值是在交易**开始执行前**校验的，因此 MultiSend 中途修改阈值不影响本笔交易的签名要求
 *   - 中间态一律保持合法：新增持有人时阈值暂不提高，最后再统一改为目标值
 *   - ⚠️ 阈值提到 2 之后，scripts/safe-exec.js（单签执行）将不再可用，需改用多签流程
 */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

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
  const action = (process.env.ACTION || "list").toLowerCase();

  const Safe = require("@safe-global/protocol-kit").default || require("@safe-global/protocol-kit");
  const protocolKit = await Safe.init({ provider: hre.network.config.url, signer, safeAddress });

  const owners = await protocolKit.getOwners();
  const threshold = await protocolKit.getThreshold();

  console.log("=".repeat(70));
  console.log(`网络         : ${network.name}`);
  console.log(`多签         : ${safeAddress}`);
  console.log(`当前持有人   : ${owners.length} 位`);
  owners.forEach((o, i) => console.log(`   ${i + 1}. ${o}`));
  console.log(`当前阈值     : ${threshold} / ${owners.length}`);
  console.log("=".repeat(70));

  if (action === "list") return;

  if (!["add", "remove", "threshold"].includes(action)) {
    throw new Error("ACTION 仅支持 list / add / remove / threshold");
  }

  const targets = (process.env.OWNERS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (action !== "threshold" && !targets.length) throw new Error("需要 OWNERS=0x...,0x...");
  for (const t of targets) {
    if (!ethers.isAddress(t)) throw new Error("OWNERS 中存在非法地址: " + t);
  }

  const targetThreshold = Number(process.env.THRESHOLD || threshold);

  const isOwner = await protocolKit.isOwner(deployer.address);
  console.log(`签名者       : ${deployer.address} ${isOwner ? "（是持有人）" : "（不是持有人）"}`);
  if (!isOwner) throw new Error("当前私钥不是该多签的持有人，无法签名");

  const lower = owners.map((o) => o.toLowerCase());
  const shrink = (tx) => ({ to: tx.data.to, value: tx.data.value, data: tx.data.data });

  // ⚠️ 不用 protocol-kit 的 createChangeThresholdTx / createAddOwnerTx(threshold)：
  //    它们的阈值校验基于「链上当前持有人数」，感知不到同一批交易里的 pending 变更，
  //    会误报 "Threshold cannot exceed owner count"。这里自行编码 calldata，
  //    并按 Safe 合约约束（阈值必须 <= 当前持有人数）逐笔提升，保证每个中间态合法。
  const SAFE_IFACE = new ethers.Interface([
    "function addOwnerWithThreshold(address owner, uint256 _threshold)",
    "function changeThreshold(uint256 _threshold)",
  ]);
  const addOwnerTx = (owner, th) => ({
    to: safeAddress,
    value: "0",
    data: SAFE_IFACE.encodeFunctionData("addOwnerWithThreshold", [owner, th]),
  });
  const changeThresholdTx = (th) => ({
    to: safeAddress,
    value: "0",
    data: SAFE_IFACE.encodeFunctionData("changeThreshold", [th]),
  });

  if (targetThreshold < 1) throw new Error("THRESHOLD 至少为 1");

  const transactions = [];
  let pendingThreshold = threshold; // 跟踪 MultiSend 内部执行到当前的阈值
  let pendingCount = owners.length;

  if (action === "add") {
    const toAdd = targets.filter((t) => !lower.includes(t.toLowerCase()));
    if (!toAdd.length) {
      console.log("   （没有需要新增的持有人，地址已存在）");
    }
    const finalCount = owners.length + toAdd.length;
    if (targetThreshold > finalCount) {
      throw new Error(`THRESHOLD ${targetThreshold} 超过变更后的持有人总数 ${finalCount}`);
    }
    for (const t of toAdd) {
      pendingCount += 1;
      pendingThreshold = Math.min(targetThreshold, pendingCount);
      transactions.push(addOwnerTx(t, pendingThreshold));
      console.log(`   + 新增持有人 ${t}（阈值设为 ${pendingThreshold}）`);
    }
  } else if (action === "remove") {
    const toRemove = targets.filter((t) => lower.includes(t.toLowerCase()));
    if (!toRemove.length) {
      console.log("   （没有需要移除的持有人，地址不在列表中）");
    }
    const newCount = owners.length - toRemove.length;
    if (newCount < 1) throw new Error("不能移除全部持有人，否则多签将永久失联");
    if (targetThreshold > newCount) {
      throw new Error(`THRESHOLD ${targetThreshold} 超过变更后的持有人总数 ${newCount}`);
    }
    const keepThreshold = Math.min(threshold, newCount); // 中间态保持合法
    for (const t of toRemove) {
      // removeOwner 需要 prevOwner（链表），仍交给协议套件计算
      transactions.push(shrink(await protocolKit.createRemoveOwnerTx({ ownerAddress: t, threshold: keepThreshold })));
      console.log(`   - 移除持有人 ${t}（阈值暂调整为 ${keepThreshold}）`);
    }
    pendingCount = newCount;
    pendingThreshold = keepThreshold;
  }

  if (pendingThreshold !== targetThreshold) {
    transactions.push(changeThresholdTx(targetThreshold));
    console.log(`   ~ 阈值 ${pendingThreshold} → ${targetThreshold}`);
  }

  if (!transactions.length) {
    console.log("无需变更。");
    return;
  }

  console.log("-".repeat(70));
  console.log(`共 ${transactions.length} 笔调用，将由协议套件打包为 MultiSend 一笔执行`);
  console.log(`本笔交易的签名要求：${threshold}（执行前校验，不受中途阈值变更影响）`);

  const safeTx = await protocolKit.createTransaction({ transactions });
  const signed = await protocolKit.signTransaction(safeTx);
  const result = await protocolKit.executeTransaction(signed);

  const response = result.transactionResponse;
  const hash = (response && response.hash) || result.hash;
  console.log(`✔ 多签交易已执行: ${hash}`);
  const receipt = response && (await response.wait());
  if (receipt) console.log(`  区块 ${receipt.blockNumber}，gas ${receipt.gasUsed}`);

  const afterOwners = await protocolKit.getOwners();
  const afterThreshold = await protocolKit.getThreshold();
  console.log();
  console.log(`变更后持有人 : ${afterOwners.length} 位`);
  afterOwners.forEach((o, i) => console.log(`   ${i + 1}. ${o}`));
  console.log(`变更后阈值   : ${afterThreshold} / ${afterOwners.length}`);

  const file = path.join(__dirname, "..", "deployments", `safe-${network.name}.json`);
  const info = JSON.parse(fs.readFileSync(file, "utf8"));
  info.owners = afterOwners;
  info.threshold = afterThreshold;
  info.updatedAt = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify(info, null, 2));
  console.log(`记录已更新   : deployments/safe-${network.name}.json`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
