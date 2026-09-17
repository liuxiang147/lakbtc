/**
 * LAK 自动交易机器人 —— 带护栏的循环交易
 *
 * ── 用法 ──────────────────────────────────────────────────────────────
 *   node scripts/auto-trade.js                按护栏自动跑（默认「卖出」策略）
 *   DRY=1 node scripts/auto-trade.js          预演：算全套数字，但不签名、不花 gas
 *   node scripts/auto-trade.js --rounds 1     只跑 1 轮
 *   node scripts/auto-trade.js --size 5       单笔卖 5 LAK
 *   node scripts/auto-trade.js --min-eth 0.0001
 *
 * ── 为什么默认策略是「卖出」而不是「买入」──────────────────────────────
 *   钱包 ETH 只剩 0.00039，而一笔 swap 的 gas 约 0.00017。
 *   买入要同时花掉「本金 + gas」，跑两轮就空了；
 *   卖出只花 gas，还能把 LAK 换回 ETH —— 在 gas 紧张时这是唯一能持续的策略。
 *
 * ── 护栏（任何一条触发就停机，绝不“再试一次”）────────────────────────
 *   ① 单笔规模         --size        默认 3 LAK
 *   ② 价格冲击上限     --max-impact  默认 1.5%（池子太浅，超过就是自己砸自己）
 *   ③ 轮数上限         --rounds      默认 3
 *   ④ ETH 余额下限     --min-eth     默认 0.00022（不够一笔 swap 的 gas 就停）
 *   ⑤ 出错即停         子进程非 0 退出，或链上 nonce 没有 +1 → 立刻终止
 *
 * ── 🔴 关于「用部署钱包交易自家代币」──────────────────────────────────
 *   链上会永久留下「部署者在买卖自家代币」的记录。用户已知悉并明确授权。
 *   本脚本不做任何隐藏：每笔都打印完整参数与交易哈希，接受区块浏览器复核。
 *
 * ── ⚠️ 与 trade.js 的关系 ──────────────────────────────────────────────
 *   本脚本**不重新实现交易**，而是循环调用已验证过的 scripts/trade.js。
 *   这样下单逻辑只有一份 —— trade.js 里的滑点保护、余额检查、口径约定
 *   在这一版里同样生效，不会出现“自动化版本”和“手动版本”行为不一致。
 */
require("dotenv").config();

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

/* ------------------------------- 参数解析 ------------------------------- */

function arg(name, def) {
  const i = process.argv.indexOf("--" + name);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  return def;
}

const SIZE = Number(arg("size", 3)); // 单笔卖出多少 LAK
const ROUNDS = Number(arg("rounds", 3)); // 最多几轮
const MAX_IMPACT = Number(arg("max-impact", 1.5)); // 价格冲击上限 %
// ETH 余额下限。
// 🔴 不要凭"一笔 gas 约 0.00015"就设 0.00022 —— 实测这个值**不够**：
//    余额 0.000277 时 trade.js 仍在预演阶段报
//    `insufficient funds for intrinsic transaction cost` 并拒发。
//    原因是 gasLimit 会按 swap 上限预估，再叠加 gasPrice 波动。
//    留足一倍余量取 0.00035。
const MIN_ETH = ethers.parseEther(arg("min-eth", "0.00035"));
const DRY = process.env.DRY === "1" || process.argv.includes("--dry");

/* ------------------------------ 链上连接 ------------------------------ */

const NETWORK = process.env.NETWORK || "sepolia";
const RPC =
  process.env.RPC_URL || { sepolia: "https://ethereum-sepolia-rpc.publicnode.com" }[NETWORK];

const POOL = require("../data/pool-sepolia.json");
const LAK = POOL.token;
const PAIR = POOL.pair;
const WETH = "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14";
const EXPLORER = "https://sepolia.etherscan.io";

const provider = new ethers.JsonRpcProvider(RPC);
const wallet = new ethers.Wallet(process.env.PRIVATE_KEY, provider);

const ERC20 = [
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
];
const PAIR_ABI = ["function getReserves() view returns (uint112,uint112,uint32)"];

/* ------------------------------- 工具函数 ------------------------------- */

const n = (x) => Number(x);
const f8 = (x) => x.toFixed(8);

/** 读池子储备与钱包状态 */
async function snapshot() {
  const pair = new ethers.Contract(PAIR, PAIR_ABI, provider);
  const lak = new ethers.Contract(LAK, ERC20, provider);
  const [r, eth, bal, nonce] = await Promise.all([
    pair.getReserves(),
    provider.getBalance(wallet.address),
    lak.balanceOf(wallet.address),
    provider.getTransactionCount(wallet.address),
  ]);
  const rLAK = n(ethers.formatUnits(r[0], 18));
  const rWETH = n(ethers.formatUnits(r[1], 18));
  return { rLAK, rWETH, price: rWETH / rLAK, eth, lak: bal, nonce };
}

/**
 * 算这笔卖出的价格冲击（与 swap.js / trade.js 同一口径：1 LAK = X WETH）
 * Uniswap V2：dy = rWETH·x·0.997 / (rLAK + x·0.997)
 * 冲击 = (平均价 − 现价) / 现价，卖出为负
 */
function impactOf(s, x) {
  const xf = x * 0.997;
  const dy = (s.rWETH * xf) / (s.rLAK + xf);
  const avg = dy / x;
  return ((avg - s.price) / s.price) * 100;
}

/* -------------------------------- 主流程 -------------------------------- */

(async () => {
  console.log("=".repeat(74));
  console.log(DRY ? "  LAK 自动交易机器人 —— 预演模式（不签名、不花 gas）" : "  LAK 自动交易机器人 —— 真实执行");
  console.log("=".repeat(74));
  console.log(`  交易钱包      ${wallet.address}`);
  console.log(`  策略          卖出 LAK 换 ETH`);
  console.log(`  单笔规模      ${SIZE} LAK`);
  console.log(`  轮数上限      ${ROUNDS}`);
  console.log(`  冲击上限      ${MAX_IMPACT}%`);
  console.log(`  ETH 下限      ${ethers.formatEther(MIN_ETH)}（低于此值停机）`);
  console.log("");

  const logDir = path.join(__dirname, "..", "logs");
  fs.mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, `auto-trade-${Date.now()}.log`);
  const logs = [];
  const say = (line) => {
    console.log(line);
    logs.push(line);
  };

  const start = await snapshot();
  say(`起始状态  池子 ${f8(start.rLAK)} LAK + ${f8(start.rWETH)} WETH`);
  say(`          现价 1 LAK = ${start.price.toFixed(10)} WETH`);
  say(`          钱包 ${ethers.formatEther(start.eth)} ETH / ${ethers.formatUnits(start.lak, 18)} LAK`);
  say(`          nonce ${start.nonce}`);
  say("");

  let done = 0;
  let gained = 0;

  for (let i = 1; i <= ROUNDS; i++) {
    say(`──────── 第 ${i} / ${ROUNDS} 轮 ────────`);

    const s = await snapshot();

    // 护栏 ④：gas 不够就停
    if (s.eth < MIN_ETH) {
      say(`  ⛔ 停机：ETH 余额 ${ethers.formatEther(s.eth)} 低于下限 ${ethers.formatEther(MIN_ETH)}`);
      say(`     一笔 swap 的 gas 约 0.00017，再跑会卡在 gas 不足。`);
      break;
    }

    // 护栏 ①：LAK 是否够卖
    const lakBal = n(ethers.formatUnits(s.lak, 18));
    if (lakBal < SIZE) {
      say(`  ⛔ 停机：LAK 余额 ${lakBal} 不足单笔规模 ${SIZE}`);
      break;
    }

    // 护栏 ②：价格冲击
    const impact = impactOf(s, SIZE);
    say(`  当前     池子 ${f8(s.rLAK)} LAK + ${f8(s.rWETH)} WETH   现价 ${s.price.toFixed(10)}`);
    say(`  预计冲击 ${impact.toFixed(2)}%（上限 −${MAX_IMPACT}%）`);

    if (impact < -MAX_IMPACT) {
      say(`  ⛔ 跳过：冲击 ${impact.toFixed(2)}% 超过上限 −${MAX_IMPACT}%`);
      say(`     池子太浅，这个量会把自己的价格砸下去。缩小 --size 再来。`);
      break;
    }

    // 调用已验证的 trade.js 下单（DRY 时透传）
    const args = [path.join(__dirname, "trade.js"), "sell", String(SIZE), "--slippage", "0.5"];
    say(`  执行     node scripts/trade.js sell ${SIZE} --slippage 0.5${DRY ? "  [DRY]" : ""}`);

    const r = spawnSync(process.execPath, args, {
      encoding: "utf8",
      env: { ...process.env, DRY: DRY ? "1" : "" },
    });

    const out = (r.stdout || "") + (r.stderr || "");
    const hash = (out.match(/0x[0-9a-fA-F]{64}/) || [])[0];

    if (r.status !== 0) {
      say(`  ⛔ 停机：trade.js 非 0 退出（status ${r.status}）`);
      say("     最后 6 行输出：");
      out.trim().split("\n").slice(-6).forEach((l) => say("       " + l.trim()));
      break;
    }

    // 护栏 ⑤：不能只看子进程退出码 —— 用链上状态确认真的成交了一笔
    //
    // 🔴 判据不能用「单次查 nonce」：publicnode 这类公共 RPC 有多个后端，
    //    刚发完交易可能查到还没同步的节点。（实测踩到：交易已上链、LAK 已扣 3，
    //    但 nonce 仍返回旧的 67，导致机器人误判"没上链"并停机。）
    //    正确判据 = nonce 增加 **或** 池子/余额已变化，任一成立即视为成交。
    let after = await snapshot();
    if (!DRY) {
      let nonceOk = after.nonce > s.nonce;
      for (let k = 0; !nonceOk && k < 4; k++) {
        await new Promise((res) => setTimeout(res, 3000));
        nonceOk = (await provider.getTransactionCount(wallet.address)) > s.nonce;
      }
      // 重试等过之后**重新取一次**快照 —— 一开始那次可能正好落在延迟节点上
      if (!nonceOk) after = await snapshot();
      const moved =
        after.eth !== s.eth || after.lak !== s.lak || after.rLAK !== s.rLAK || after.rWETH !== s.rWETH;
      if (!nonceOk && !moved) {
        say(`  ⛔ 停机：nonce 未增加且池子/余额无变化，交易没有真正上链`);
        break;
      }
      if (!nonceOk) {
        say(`  ℹ️  nonce 仍显示 ${s.nonce}（RPC 后端延迟），但池子与余额已变化 → 判定成交`);
      }
    }

    // ⚠️ 不能用 (after.eth − s.eth) 算"本轮到账多少"：
    //    publicnode 这类公共 RPC 有多个后端，**getBalance 会滞后一轮** ——
    //    实测三轮里每轮都显示「+0.00000000 ETH」，看着像不亏钱，实际每轮净亏 gas。
    //    而同一个快照里的池子储备（getReserves）是准的，所以「换出多少」用池子口径算，
    //    余额只如实打印并标注它可能滞后。
    const gotWeth = s.rWETH - after.rWETH;
    const spentLak = n(ethers.formatUnits(s.lak, 18)) - n(ethers.formatUnits(after.lak, 18));
    gained += gotWeth;

    // 🔴 预演模式必须把 trade.js 自己算的数字展示出来。
    //    否则"预演"只剩本脚本的摘要（链上余额没变 → 全 0），等于白跑一趟：
    //    看不到真实报价，就没法在花钱之前判断这笔划不划算。
    if (DRY) {
      out
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => /预计得到|最少得到|成交均价|池子现价|相对现价|价格冲击|手续费|无需|已授权/.test(l))
        .forEach((l) => say("       " + l));
      say(`      合计把卖出 ${SIZE} LAK，把 ETH 余额留在 ${ethers.formatEther(after.eth)}`);
      done++;
      if (i < ROUNDS) {
        say("  等待 15 秒…");
        await new Promise((res) => setTimeout(res, 15000));
      }
      say("");
      continue;
    }

    say(`  ✅ 成交   卖出 ${spentLak.toFixed(4)} LAK，换出 ${gotWeth.toFixed(8)} ETH（池子口径）`);
    if (hash) say(`     交易哈希 ${hash}`);
    if (hash) say(`     区块浏览器 ${EXPLORER}/tx/${hash}`);
    say(`     池子变为 ${f8(after.rLAK)} LAK + ${f8(after.rWETH)} WETH`);
    say(`     ETH 余额 ${ethers.formatEther(after.eth)}（⚠️ 公共 RPC 的余额查询可能滞后一轮，仅作参考）`);
    done++;

    if (i < ROUNDS) {
      say(`  等待 15 秒…`);
      await new Promise((res) => setTimeout(res, 15000));
    }
    say("");
  }

  say("=".repeat(74));
  say(`  结束：完成 ${done} 轮${DRY ? "（预演，未上链）" : ""}`);
  if (!DRY) {
    const end = await snapshot();
    say(`  ETH 净变化 ${(n(ethers.formatEther(end.eth)) - n(ethers.formatEther(start.eth))).toFixed(8)}`);
    say(`  LAK 净变化 ${(n(ethers.formatUnits(end.lak, 18)) - n(ethers.formatUnits(start.lak, 18))).toFixed(4)}`);
  }
  say("=".repeat(74));

  fs.writeFileSync(logFile, logs.join("\n") + "\n", "utf8");
  console.log(`\n日志已写入 ${logFile}`);
})().catch((e) => {
  console.error("\n❌ 自动交易中止：", e.message || e);
  process.exit(1);
});
