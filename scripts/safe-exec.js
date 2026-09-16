/**
 * 通过 Gnosis Safe 多签执行合约调用（支持多签签名收集）
 *
 * 用法：
 *   # 预设：验证多签执行链路（调用 LAK 的 setFeeBps(当前值)，幂等无副作用）
 *   PRESET=verify-flow npx hardhat run scripts/safe-exec.js --network sepolia
 *
 *   # 预设：批量撤销部署者的全部角色（完成权限移交）
 *   PRESET=renounce-deployer npx hardhat run scripts/safe-exec.js --network sepolia
 *
 *   # 自定义调用
 *   TO=0x... DATA=0x... npx hardhat run scripts/safe-exec.js --network sepolia
 *
 *   # 只收集签名不执行（用于真实分散持有的场景：各持有人分别在各自机器上跑）
 *   DRY_RUN=1 PRESET=verify-flow npx hardhat run scripts/safe-exec.js --network sepolia
 *
 * 环境变量：
 *   SAFE            多签地址；缺省读取 deployments/safe-<network>.json
 *   TOKEN           LAK 合约地址；缺省读取 deployments/<network>.json
 *   PRESET          verify-flow / renounce-deployer（与 TO+DATA 二选一）
 *   TO / DATA / VALUE  自定义目标合约与 calldata
 *   PRIVATE_KEY     签署账户私钥，可逗号分隔多个
 *   SAFE_OWNER_KEYS 额外持有人私钥（逗号分隔），与 PRIVATE_KEY 合并后筛选出真正的持有人
 *   DRY_RUN=1       只收集签名、不广播交易
 *
 * 说明：
 *   - 本脚本会把「本机能提供的全部持有人签名」合并到同一笔交易上，凑够阈值即执行
 *   - ⚠️ 必须自行校验签名数量：protocol-kit 的 executeTransaction 内部
 *     有个 #addPreValidatedSignature，会在签名不足时补一个「预验证签名」，
 *     使 its 自己的检查通过、但链上必然 revert。因此这里先自己判定。
 *   - 签名不足时会把待签交易写入 deployments/pending-safe-<network>.json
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

/** 合并 PRIVATE_KEY 与 SAFE_OWNER_KEYS 中的全部私钥（去重，统一 0x 前缀） */
function collectKeys() {
  const raw = [...(process.env.PRIVATE_KEY || "").split(","), ...(process.env.SAFE_OWNER_KEYS || "").split(",")];
  const out = [];
  for (const k of raw) {
    const t = k.trim();
    if (!t) continue;
    const hex = t.startsWith("0x") ? t : "0x" + t;
    if (hex.length !== 66) continue;
    if (!out.includes(hex)) out.push(hex);
  }
  return out;
}

async function main() {
  const { ethers, network } = hre;

  const safeAddress = process.env.SAFE || readJson(`deployments/safe-${network.name}.json`).safeAddress;
  const tokenAddress = process.env.TOKEN || readJson(`deployments/${network.name}.json`).address;
  const token = await ethers.getContractAt("LAK", tokenAddress);

  /* ---------------------------- 1. 构造待执行交易 ---------------------------- */

  const transactions = [];

  if (process.env.PRESET === "renounce-deployer") {
    const [deployer] = await ethers.getSigners();
    for (const name of ROLE_NAMES) {
      transactions.push({
        to: tokenAddress,
        value: "0",
        data: token.interface.encodeFunctionData("revokeRole", [await token[name](), deployer.address]),
      });
    }
    console.log(`预设 renounce-deployer：批量撤销 ${deployer.address} 的全部 ${transactions.length} 个角色`);
  } else if (process.env.PRESET === "verify-flow") {
    const current = await token.feeBps();
    transactions.push({
      to: tokenAddress,
      value: "0",
      data: token.interface.encodeFunctionData("setFeeBps", [current]),
    });
    console.log(`预设 verify-flow：调用 setFeeBps(${current})（幂等，仅用于验证多签执行链路）`);
  } else if (process.env.PRESET === "timelock-migrate") {
    // 把六个角色转交时间锁；PAUSER_ROLE 有意保留在多签（应急响应，已白皮书披露）
    const timelock = process.env.TIMELOCK || readJson(`deployments/timelock-${network.name}.json`).address;
    if (!timelock) throw new Error("缺少时间锁地址，请先部署或设置 TIMELOCK");
    const KEEP = ["PAUSER_ROLE"];
    const migrate = ROLE_NAMES.filter((n) => !KEEP.includes(n));
    // DEFAULT_ADMIN_ROLE 必须最后撤销（它是其余角色的管理员，先撤会失去操作能力）
    const revokeOrder = migrate.filter((n) => n !== "DEFAULT_ADMIN_ROLE").concat("DEFAULT_ADMIN_ROLE");

    for (const name of migrate) {
      transactions.push({
        to: tokenAddress,
        value: "0",
        data: token.interface.encodeFunctionData("grantRole", [await token[name](), timelock]),
      });
    }
    for (const name of revokeOrder) {
      transactions.push({
        to: tokenAddress,
        value: "0",
        data: token.interface.encodeFunctionData("revokeRole", [await token[name](), safeAddress]),
      });
    }
    console.log(`预设 timelock-migrate：时间锁 ${timelock}`);
    console.log(`  授予 ${migrate.length} 个角色给时间锁，再从多签撤销（共 ${transactions.length} 笔）`);
    console.log(`  保留在多签：${KEEP.join(" / ")}（应急暂停，不纳入时间锁）`);
  } else if (process.env.TO && process.env.DATA) {
    transactions.push({ to: process.env.TO, value: process.env.VALUE || "0", data: process.env.DATA });
  } else {
    throw new Error("需要指定 PRESET，或同时提供 TO 与 DATA");
  }

  /* --------------------------- 2. 筛选本机可签名者 --------------------------- */

  const Safe = require("@safe-global/protocol-kit").default || require("@safe-global/protocol-kit");
  const keys = collectKeys();
  const kits = [];

  for (const k of keys) {
    let address;
    try {
      address = new ethers.Wallet(k).address;
    } catch {
      continue;
    }
    const kit = await Safe.init({ provider: hre.network.config.url, signer: k, safeAddress });
    if (await kit.isOwner(address)) kits.push({ address, kit });
  }

  if (!kits.length) throw new Error("本机没有任何私钥是该多签的持有人，无法签名");

  const owners = await kits[0].kit.getOwners();
  const threshold = await kits[0].kit.getThreshold();

  console.log("=".repeat(70));
  console.log(`网络         : ${network.name}`);
  console.log(`多签         : ${safeAddress}`);
  console.log(`持有人       : ${owners.length} 位 / 阈值 ${threshold}（交易数 ${transactions.length}）`);
  console.log(`本机可签名   : ${kits.length} 位`);
  kits.forEach((k, i) => console.log(`   ${i + 1}. ${k.address}`));
  console.log("=".repeat(70));

  /* ---------------------------- 3. 创建并逐个签名 ---------------------------- */

  const base = await kits[0].kit.createTransaction({ transactions });
  const expectedHash = await kits[0].kit.getTransactionHash(base);
  console.log(`交易哈希     : ${expectedHash}`);
  console.log(`nonce        : ${base.data.nonce}`);

  for (const { address, kit } of kits) {
    const tx = await kit.createTransaction({ transactions });
    const h = await kit.getTransactionHash(tx);
    if (h.toLowerCase() !== expectedHash.toLowerCase()) {
      throw new Error(`交易哈希不一致（${address}）—— 链上 nonce 可能已变化，请重跑`);
    }
    const signed = await kit.signTransaction(tx);
    let added = 0;
    for (const [signer, sig] of signed.signatures) {
      if (!base.signatures.has(signer)) {
        base.addSignature(sig);
        added += 1;
      }
    }
    console.log(`✔ 已签名     : ${address}（新增 ${added}，累计 ${base.signatures.size}）`);
  }

  /* ------------------------ 4. 自行校验签名数（关键） ------------------------ */

  if (base.signatures.size < threshold) {
    const missing = threshold - base.signatures.size;
    const dir = path.join(__dirname, "..", "deployments");
    fs.mkdirSync(dir, { recursive: true });
    const pendingFile = path.join(dir, `pending-safe-${network.name}.json`);
    fs.writeFileSync(
      pendingFile,
      JSON.stringify(
        {
          network: network.name,
          safeAddress,
          safeTxHash: expectedHash,
          nonce: base.data.nonce,
          transactions: transactions.map((t) => ({ to: t.to, value: t.value, data: t.data })),
          signedBy: [...base.signatures.keys()],
          missing,
          createdAt: new Date().toISOString(),
        },
        null,
        2
      )
    );
    throw new Error(
      `签名不足：已有 ${base.signatures.size} 个，还需 ${missing} 个。` +
        `待签记录已写入 deployments/pending-safe-${network.name}.json，凑齐后再次运行即可。`
    );
  }

  if (process.env.DRY_RUN === "1") {
    console.log(`DRY_RUN=1：已收集 ${base.signatures.size} 个签名（阈值 ${threshold}），未广播。`);
    return;
  }

  /* -------------------------------- 5. 执行 -------------------------------- */

  const result = await kits[0].kit.executeTransaction(base);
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
