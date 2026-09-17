/**
 * LAK 练手资金发放 —— 给指定地址转 LAK（可选同时转测试 ETH 作 gas）
 *
 * 用途：在 MetaMask 里新建了钱包想练手买卖，但它既没有 LAK 也没有 gas。
 *       本脚本从 .env 里的钱包一次性把两样都打过去。
 *
 * ── 用法 ──────────────────────────────────────────────────────────────
 *   node scripts/fund-wallet.js <地址> --lak 2000 --eth 0.0004
 *   node scripts/fund-wallet.js <地址> --lak 2000     只转 LAK
 *   node scripts/fund-wallet.js <地址> --eth 0.0004   只转 ETH（只补 gas）
 *
 * ── 预演（不下单，强烈建议先跑一遍）──────────────────────────────────
 *   DRY=1 node scripts/fund-wallet.js <地址> --lak 2000 --eth 0.0004
 *
 * ── 环境变量 ──────────────────────────────────────────────────────────
 *   PRIVATE_KEY   .env 里的私钥 → 默认出资钱包
 *   FUND_KEY      可选：临时换一个出资钱包（不改动 .env）
 *   NETWORK       默认 sepolia
 *   DRY=1         只计算不发送
 *
 * ── ⚠️ 安全检查（任一项不过就直接拒绝发放）───────────────────────────
 *   - 地址校验和：`ethers.getAddress()` 对错误大小写会抛错。
 *     地址抄错一个字符，币不会"退回"，而是**永久进黑洞** —— 故必须先校验。
 *   - 收款方是合约地址 → 拒绝（转进去多半取不出来）
 *   - 代币 `paused()` 为真   → 拒绝
 *   - 收款方在 `isBlocked()` → 拒绝
 *   - 出资方余额不足         → 拒绝，并打印还差多少
 *
 * ── 为什么 ETH 要一起转 ───────────────────────────────────────────────
 *   只给 LAK 是没用的：approve 与 swap 都要付 gas。
 *   只给 ETH 也没用：没币可练。所以默认建议两样都给。
 */
require("dotenv").config();

const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

/* ------------------------------ 网络与地址 ------------------------------ */

const NETWORK = process.env.NETWORK || "sepolia";

const RPC =
  process.env.RPC_URL ||
  process.env[`${NETWORK.toUpperCase()}_RPC_URL`] ||
  { sepolia: "https://ethereum-sepolia-rpc.publicnode.com" }[NETWORK];

const EXPLORER =
  { sepolia: "https://sepolia.etherscan.io", localhost: "http://127.0.0.1:8545" }[NETWORK] || "";

function readJson(rel) {
  const f = path.join(__dirname, "..", rel);
  if (!fs.existsSync(f)) throw new Error("缺少文件: " + rel);
  return JSON.parse(fs.readFileSync(f, "utf8"));
}

if (!RPC) throw new Error(`未配置 ${NETWORK} 的 RPC`);

const deployment = readJson(`deployments/${NETWORK}.json`);
const pool = readJson(`deployments/pool-${NETWORK}.json`);

const TOKEN = deployment.address;
const ROUTER = pool.router;

const TOKEN_ABI = [
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function paused() view returns (bool)",
  "function isBlocked(address) view returns (bool)",
];

/* ------------------------------- 参数解析 ------------------------------- */

function usage(msg) {
  if (msg) console.log(`\n❌ ${msg}`);
  console.log(`
用法：node scripts/fund-wallet.js <地址> [--lak 数量] [--eth 数量]

  <地址>        收款地址（必填）
  --lak 2000    转多少 LAK
  --eth 0.0004  转多少测试 ETH（用于 gas）

  --lak 与 --eth 至少要给一个，两个都不给不会执行（避免误发）。

预演：DRY=1 node scripts/fund-wallet.js <地址> --lak 2000 --eth 0.0004
`);
  process.exit(1);
}

function parseArgs(argv) {
  const out = { to: null, lak: null, eth: null };
  const rest = argv.slice(2);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--lak") out.lak = rest[++i];
    else if (a === "--eth") out.eth = rest[++i];
    else if (a === "-h" || a === "--help") usage();
    else if (!out.to) out.to = a;
    else usage(`多余的参数: ${a}`);
  }
  return out;
}

const args = parseArgs(process.argv);
const DRY = process.env.DRY === "1" || process.argv.includes("--dry");

if (!args.to) usage("缺少收款地址");
if (!args.lak && !args.eth) usage("--lak 与 --eth 至少要给一个（防止误发）");

/* --------------------------------- 主流程 -------------------------------- */

(async () => {
  const key = process.env.FUND_KEY || process.env.PRIVATE_KEY;
  if (!key) throw new Error("缺少出资私钥：请在 .env 里设置 PRIVATE_KEY，或用 FUND_KEY 临时指定");

  const provider = new ethers.JsonRpcProvider(RPC);
  const sender = new ethers.Wallet(key, provider);

  /* ---- 1. 校验收款地址（最重要的一步：抄错就是永久丢币）---- */
  console.log("=== 地址校验 ===");
  console.log(`  输入     : ${args.to}`);

  let to;
  try {
    // ⚠️ getAddress 对错误的大小写校验和会抛错；对全小写/全大写则照常返回校验和形式
    to = ethers.getAddress(args.to);
  } catch (e) {
    console.log(`  ❌ 校验和不通过：${e.message}`);
    console.log("     → 大小写混乱说明抄写过程中出错了，请回到钱包重新复制，不要手工敲。");
    process.exit(1);
  }
  console.log(`  规范形式 : ${to}${to === args.to ? "  ✅ 与原输入一致" : "  ⚠️ 与原输入大小写不同（已按规范形式使用）"}`);

  if (to.toLowerCase() === sender.address.toLowerCase()) {
    console.log("  ⚠️ 收款方就是出资方自己，无需发放。");
    process.exit(1);
  }

  const code = await provider.getCode(to);
  if (code && code !== "0x") {
    console.log(`  ❌ 该地址是合约（有 ${(code.length - 2) / 2} 字节代码），不是普通钱包账户。`);
    console.log("     → 转给合约多半取不出来，已拒绝。");
    process.exit(1);
  }
  console.log("  类型     : 普通钱包账户 ✅");

  /* ---- 2. 读代币与双方状态 ---- */
  const token = new ethers.Contract(TOKEN, TOKEN_ABI, provider);
  const [symbol, decimals, paused, blocked, senderEth, senderLak, toEth, toLak] = await Promise.all([
    token.symbol(),
    token.decimals(),
    token.paused(),
    token.isBlocked(to),
    provider.getBalance(sender.address),
    token.balanceOf(sender.address),
    provider.getBalance(to),
    token.balanceOf(to),
  ]);

  console.log("\n=== 代币与风控检查 ===");
  console.log(`  代币         : ${symbol}（精度 ${decimals}）`);
  console.log(`  合约 paused  : ${paused}${paused ? "  ❌ 已暂停，拒绝发放" : "  ✅"}`);
  console.log(`  收款方黑名单 : ${blocked}${blocked ? "  ❌ 被拉黑，拒绝发放" : "  ✅"}`);
  if (paused || blocked) process.exit(1);

  /* ---- 3. 计算金额 ---- */
  const lakAmount = args.lak ? ethers.parseUnits(String(args.lak), decimals) : 0n;
  const ethAmount = args.eth ? ethers.parseEther(String(args.eth)) : 0n;

  console.log("\n=== 发放前状态 ===");
  console.log(`  出资方 ${sender.address}`);
  console.log(`    ETH : ${ethers.formatEther(senderEth)}`);
  console.log(`    LAK : ${ethers.formatUnits(senderLak, decimals)}`);
  console.log(`  收款方 ${to}`);
  console.log(`    ETH : ${ethers.formatEther(toEth)}`);
  console.log(`    LAK : ${ethers.formatUnits(toLak, decimals)}`);

  console.log("\n=== 本次发放 ===");
  if (lakAmount > 0n) console.log(`  ${ethers.formatUnits(lakAmount, decimals)} ${symbol}`);
  if (ethAmount > 0n) console.log(`  ${ethers.formatEther(ethAmount)} ETH（用于 gas）`);
  if (lakAmount === 0n && ethAmount === 0n) usage("数量不能为 0");

  /* ---- 4. 余额是否够（含 gas 预估）---- */
  const fee = await provider.getFeeData();
  const gasPrice = fee.gasPrice || 0n;
  // 代币转账约 46k gas；ETH 转账约 21k gas
  const gasNeeded = (lakAmount > 0n ? 46000n : 0n) * gasPrice + (ethAmount > 0n ? 21000n : 0n) * gasPrice;

  console.log("\n=== gas 预估（当前 " + (Number(gasPrice) / 1e9).toFixed(3) + " gwei）===");
  console.log(`  预计手续费 : ${ethers.formatEther(gasNeeded)} ETH`);

  const totalEthNeeded = ethAmount + gasNeeded;
  if (lakAmount > senderLak) {
    console.log(`  ❌ LAK 不足：需要 ${ethers.formatUnits(lakAmount, decimals)}，只有 ${ethers.formatUnits(senderLak, decimals)}`);
    process.exit(1);
  }
  if (totalEthNeeded > senderEth) {
    console.log(`  ❌ ETH 不足：本次需 ${ethers.formatEther(totalEthNeeded)}（含 gas），只有 ${ethers.formatEther(senderEth)}`);
    process.exit(1);
  }
  console.log(`  ✅ 余额充足（发放后出资方剩约 ${ethers.formatEther(senderEth - totalEthNeeded)} ETH）`);

  if (DRY) {
    console.log("\n=== DRY=1 预演结束，未发送任何交易 ===\n");
    return;
  }

  /* ---- 5. 执行 ---- */
  const signer = sender;

  if (lakAmount > 0n) {
    console.log("\n=== 转账 LAK ===");
    const tx = await new ethers.Contract(TOKEN, TOKEN_ABI, signer).transfer(to, lakAmount);
    console.log(`  已提交 : ${tx.hash}`);
    const rc = await tx.wait();
    console.log(`  ✅ 已确认（区块 ${rc.blockNumber}，gas ${rc.gasUsed}）`);
    if (EXPLORER) console.log(`  ${EXPLORER}/tx/${tx.hash}`);
  }

  if (ethAmount > 0n) {
    console.log("\n=== 转账 ETH（gas 费）===");
    const tx = await signer.sendTransaction({ to, value: ethAmount });
    console.log(`  已提交 : ${tx.hash}`);
    const rc = await tx.wait();
    console.log(`  ✅ 已确认（区块 ${rc.blockNumber}，gas ${rc.gasUsed}）`);
    if (EXPLORER) console.log(`  ${EXPLORER}/tx/${tx.hash}`);
  }

  /* ---- 6. 回读确认 ---- */
  console.log("\n=== 发放后状态（回读链上确认）===");
  const [afterEth, afterLak] = await Promise.all([provider.getBalance(to), token.balanceOf(to)]);
  console.log(`  收款方 ${to}`);
  console.log(`    ETH : ${ethers.formatEther(afterEth)}`);
  console.log(`    LAK : ${ethers.formatUnits(afterLak, decimals)}`);
  const [leftEth, leftLak] = await Promise.all([provider.getBalance(sender.address), token.balanceOf(sender.address)]);
  console.log(`  出资方 ${sender.address}`);
  console.log(`    ETH : ${ethers.formatEther(leftEth)}`);
  console.log(`    LAK : ${ethers.formatUnits(leftLak, decimals)}`);

  if (EXPLORER) console.log(`\n  地址页：${EXPLORER}/address/${to}\n`);
})().catch((e) => {
  console.error("\n❌ " + (e.shortMessage || e.message || e));
  process.exit(1);
});
