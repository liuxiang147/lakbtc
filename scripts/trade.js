/**
 * LAK 个人交易工具 —— 在本项目的 Uniswap V2 池子上买入 / 卖出
 *
 * 与 scripts/simulate-swaps.js 的区别（两者不要混用）：
 *   - simulate-swaps.js  ：**随机批量演练**，用于造数据让前端 K 线有东西可渲染，
 *                          ROUNDS 轮随机买/卖，且 amountOutMin 传 0（无滑点保护）
 *   - trade.js（本脚本） ：**手动单笔交易**，带完整预演、滑点保护、余额与风控检查
 *
 * ── 用法 ──────────────────────────────────────────────────────────────
 *   node scripts/trade.js                    查看池子价格、钱包余额、授权状态
 *   node scripts/trade.js price              同上
 *   node scripts/trade.js buy 0.001          用 0.001 ETH 买入 LAK
 *   node scripts/trade.js sell 100           卖出 100 LAK 换 ETH
 *
 * ── 预演（不下单，强烈建议先用它确认数字）─────────────────────────────
 *   DRY=1 node scripts/trade.js buy 0.001
 *
 * ── 可选参数 ──────────────────────────────────────────────────────────
 *   --slippage 2   允许的滑点百分比，默认 1
 *   --dry          同 DRY=1
 *
 * ── 环境变量 ──────────────────────────────────────────────────────────
 *   PRIVATE_KEY   .env 里的私钥 → 默认交易钱包
 *   TRADE_KEY     可选：临时指定另一个钱包来交易（不改动 .env）
 *   NETWORK       默认 sepolia
 *   SLIPPAGE      同 --slippage
 *   DRY=1         只计算不发送
 *
 * ── 关于到账金额 ──────────────────────────────────────────────────────
 *   当前链上 feeBps = 0、currentBurnBps = 0，且合约无交易开关 / 限额 / 冷却，
 *   所以**兑换是全额到账**。脚本会在下单前实时复查这几个参数，若治理方
 *   中途开启手续费或行情销毁，会先把实际扣减比例算给你看再继续。
 *
 * ── ⚠️ 价格口径统一约定（踩过坑，务必遵守）─────────────────────────────
 *   池子里 token0 = LAK、token1 = WETH，本项目**一律用「1 LAK = X WETH」描述价格**。
 *   不要把 LAK/WETH 与 WETH/LAK 两种写法混在一起比较，否则算出的"涨跌幅/价格冲击"
 *   符号与数量级都会错（曾出现把 +6% 算成 -100% 的情况）。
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

if (!RPC) throw new Error(`未配置 ${NETWORK} 的 RPC，请设置 RPC_URL 或 ${NETWORK.toUpperCase()}_RPC_URL`);

const deployment = readJson(`deployments/${NETWORK}.json`);
const pool = readJson(`deployments/pool-${NETWORK}.json`);

const TOKEN = deployment.address;
const PAIR = pool.pair;
const ROUTER = pool.router;
const WETH = pool.weth;

/* --------------------------------- ABI --------------------------------- */

const TOKEN_ABI = [
  "function symbol() view returns (string)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function paused() view returns (bool)",
  "function isBlocked(address) view returns (bool)",
  "function feeBps() view returns (uint256)",
  "function currentBurnBps() view returns (uint256)",
];

const PAIR_ABI = [
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
];

const ROUTER_ABI = [
  "function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)",
  "function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)",
];

/* ------------------------- gas 定价（可选覆盖） ------------------------- */

/**
 * ⚠️ 为什么需要这个开关：
 *    ethers 默认按 `maxFeePerGas = 2 × baseFee` 预留缓冲，而本项目钱包长期只有
 *    0.0003 ETH 上下 —— 按缓冲算会直接报
 *    `insufficient funds for intrinsic transaction cost`（实测**只差 0.0000015 ETH**），
 *    可实际按当前 gasPrice 明明够。
 *    设 GAS_PRICE_GWEI 即改发**传统（legacy）交易**：用固定 gasPrice 结算，不再预留双倍缓冲。
 *
 * 用法：$env:GAS_PRICE_GWEI="1.6"    ← 要略高于当时的 baseFee，否则节点会拒收
 */
function gasOverrides() {
  const gwei = Number(process.env.GAS_PRICE_GWEI || 0);
  if (!(gwei > 0)) return {};
  return { gasPrice: ethers.parseUnits(String(gwei), "gwei") };
}

/* ------------------------------- 参数解析 ------------------------------- */

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        out[key] = next;
        i++;
      } else out[key] = true;
    } else out._.push(a);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const cmd = String(args._[0] || "price").toLowerCase();
const amountArg = args._[1];
const slippagePct = Number(args.slippage ?? process.env.SLIPPAGE ?? 1);
const dry = process.env.DRY === "1" || args.dry === true;

/* ------------------------------- 显示工具 ------------------------------- */

const line = (s) => console.log(s);
const fmtLak = (v) => Number(ethers.formatUnits(v, 18)).toLocaleString("en-US", { maximumFractionDigits: 4 });
const fmtEth = (v) => Number(ethers.formatEther(v)).toFixed(9);
const wethOf = (v) => Number(ethers.formatUnits(v, 18));

function explorerTx(hash) {
  return EXPLORER ? `${EXPLORER}/tx/${hash}` : hash;
}

/* ----------------------------- 池子与报价 ----------------------------- */

const { tryGetChain, quoteOut: chainQuoteOut } = require("./lib/chains");

/** 手续费率**按链取**：Uniswap V2 = 0.30%（997/1000）；PancakeSwap V2 = 0.25%（9975/10000） */
const FEE = tryGetChain(NETWORK) || { feeNumerator: 997n, feeDenominator: 1000n };

/**
 * 恒定乘积报价（含手续费）—— 不要把 0.30% 写死
 *     amountOut = reserveOut × (amountIn × feeNum) / (reserveIn × feeDen + amountIn × feeNum)
 *
 * ⚠️ 分子分母量纲必须一致（都以 feeDen 为基准）。
 *    曾写成 `inAfterFee = amountIn*997/1000` 再塞进分母 → 两边量纲不同，报价偏小约 1000 倍。
 *    现统一委托给 scripts/lib/chains.js，避免每个脚本各写一份、各自漂移。
 */
function quoteOut(amountIn, reserveIn, reserveOut) {
  return chainQuoteOut(amountIn, reserveIn, reserveOut, FEE);
}

async function loadState(provider, account) {
  const token = new ethers.Contract(TOKEN, TOKEN_ABI, provider);
  const pair = new ethers.Contract(PAIR, PAIR_ABI, provider);

  const [t0, t1, reserves, symbol, paused, blocked, feeBps, burnBps] = await Promise.all([
    pair.token0(),
    pair.token1(),
    pair.getReserves(),
    token.symbol(),
    token.paused(),
    token.isBlocked(account),
    token.feeBps(),
    token.currentBurnBps(),
  ]);

  // ⚠️ 储备方向必须按 token0/token1 判定，不能假设 reserve0 就是 LAK
  const wethIsToken0 = t0.toLowerCase() === WETH.toLowerCase();
  const lakReserve = wethIsToken0 ? reserves[1] : reserves[0];
  const wethReserve = wethIsToken0 ? reserves[0] : reserves[1];

  const [ethBal, lakBal, allowance] = await Promise.all([
    provider.getBalance(account),
    token.balanceOf(account),
    token.allowance(account, ROUTER),
  ]);

  return {
    token, pair, symbol,
    lakReserve, wethReserve, wethIsToken0,
    ethBal, lakBal, allowance,
    paused, blocked,
    feeBps: BigInt(feeBps),
    burnBps: BigInt(burnBps),
  };
}

/* -------------------------------- 主流程 -------------------------------- */

async function main() {
  if (!Number.isFinite(slippagePct) || slippagePct < 0 || slippagePct > 50) {
    throw new Error(`滑点必须是 0–50 之间的数字（百分比），收到 "${args.slippage ?? process.env.SLIPPAGE}"`);
  }

  const privateKey = process.env.TRADE_KEY || process.env.PRIVATE_KEY;
  if (!privateKey) throw new Error("未找到私钥：请在 .env 配置 PRIVATE_KEY，或用 TRADE_KEY=0x... 临时指定");

  const provider = new ethers.JsonRpcProvider(RPC);
  const wallet = new ethers.Wallet(privateKey.trim(), provider);
  const account = wallet.address;

  const net = await provider.getNetwork();
  line("=".repeat(74));
  line(`网络         : ${NETWORK}（chainId ${net.chainId}）`);
  line(`交易钱包     : ${account}`);
  line(`代币合约     : ${TOKEN}`);
  line(`交易池       : ${PAIR}`);
  line(`Router       : ${ROUTER}`);
  line("=".repeat(74));

  const s = await loadState(provider, account);

  /* ------------------------------ 池子现状 ------------------------------ */

  // 统一口径：1 LAK = ? WETH
  const spotWethPerLak = wethOf(s.wethReserve) / wethOf(s.lakReserve);
  const spotLakPerWeth = 1 / spotWethPerLak;

  line("");
  line("池子现状");
  line(`  储备           ${fmtLak(s.lakReserve)} LAK  +  ${wethOf(s.wethReserve).toFixed(10)} WETH`);
  line(`  现价           1 LAK = ${spotWethPerLak.toFixed(10)} WETH    |    1 WETH = ${spotLakPerWeth.toFixed(0)} LAK`);

  line("");
  line("钱包现状");
  line(`  ETH            ${fmtEth(s.ethBal)}`);
  line(`  ${s.symbol.padEnd(13)}  ${fmtLak(s.lakBal)}`);
  line(
    `  授权 Router    ${
      s.allowance >= s.lakBal && s.lakBal > 0n
        ? "已授权（卖出无需再 approve）"
        : s.allowance === 0n
          ? "未授权（第一次卖出会自动 approve）"
          : `额度 ${fmtLak(s.allowance)} LAK（可能不够，脚本会自动补授权）`
    }`
  );

  line("");
  line("到账是否有扣减");
  line(`  手续费         ${s.feeBps} bps   行情销毁  ${s.burnBps} bps`);
  line(
    `  ⇒              ${
      s.feeBps === 0n && s.burnBps === 0n
        ? "无扣减，兑换全额到账 ✅"
        : `⚠️ 合计扣减 ${(Number(s.feeBps + s.burnBps) / 100).toFixed(2)}%，实得会少于报价`
    }`
  );
  line("");

  if (cmd === "price" || cmd === "info") return;

  if (cmd !== "buy" && cmd !== "sell") {
    line(`未知命令 "${cmd}"。可用：price | buy <ETH> | sell <LAK>`);
    line("例：node scripts/trade.js buy 0.001");
    return;
  }

  if (!amountArg) {
    throw new Error(`请给出数量，例：node scripts/trade.js ${cmd} ${cmd === "buy" ? "0.001" : "100"}`);
  }

  const isBuy = cmd === "buy";

  /* ------------------------------- 预演 ------------------------------- */

  const amountIn = isBuy ? ethers.parseEther(amountArg) : ethers.parseUnits(amountArg, 18);
  if (amountIn <= 0n) throw new Error("数量必须大于 0");

  const reserveIn = isBuy ? s.wethReserve : s.lakReserve;
  const reserveOut = isBuy ? s.lakReserve : s.wethReserve;

  const { out: amountOut } = quoteOut(amountIn, reserveIn, reserveOut);
  if (amountOut === 0n) throw new Error("兑换结果为零 —— 输入金额相对池子太小，或池子储备异常");

  const minOut = (amountOut * BigInt(Math.round((100 - slippagePct) * 1000))) / 100000n;

  // 实际成交价（统一为 1 LAK = ? WETH）
  const amtInHuman = wethOf(amountIn);
  const amtOutHuman = wethOf(amountOut);
  const execWethPerLak = isBuy ? amtInHuman / amtOutHuman : amtOutHuman / amtInHuman;
  const execDiffPct = (execWethPerLak / spotWethPerLak - 1) * 100;

  // 成交后的储备与价格（0.3% 手续费留在池内，故 reserveIn 按全额 amountIn 增长）
  const newLak = isBuy ? s.lakReserve - amountOut : s.lakReserve + amountIn;
  const newWeth = isBuy ? s.wethReserve + amountIn : s.wethReserve - amountOut;
  const newSpotWethPerLak = wethOf(newWeth) / wethOf(newLak);
  const impactPct = (newSpotWethPerLak / spotWethPerLak - 1) * 100;

  line("=".repeat(74));
  line(`交易预演${dry ? "（DRY=1，只算不发）" : ""}`);
  line("=".repeat(74));

  if (isBuy) {
    line(`  方向          用 ETH 买入 ${s.symbol}`);
    line(`  支付           ${ethers.formatEther(amountIn)} ETH`);
    line(`  预计得到       ${fmtLak(amountOut)} ${s.symbol}`);
    line(`  最少得到       ${fmtLak(minOut)} ${s.symbol}   （滑点上限 ${slippagePct}%，低于此值整笔回滚）`);
  } else {
    line(`  方向          卖出 ${s.symbol} 换 ETH`);
    line(`  支付           ${fmtLak(amountIn)} ${s.symbol}`);
    line(`  预计得到       ${fmtEth(amountOut)} ETH`);
    line(`  最少得到       ${fmtEth(minOut)} ETH   （滑点上限 ${slippagePct}%，低于此值整笔回滚）`);
  }

  line(`  成交均价       1 LAK = ${execWethPerLak.toFixed(10)} WETH`);
  line(`  池子现价       1 LAK = ${spotWethPerLak.toFixed(10)} WETH`);
  line(`  相对现价       ${execDiffPct >= 0 ? "+" : ""}${execDiffPct.toFixed(2)}%   （含 0.3% 手续费与滑点，越接近 0 越好）`);
  line(`  价格冲击       ${impactPct >= 0 ? "+" : ""}${impactPct.toFixed(2)}%   →  成交后 1 LAK = ${newSpotWethPerLak.toFixed(10)} WETH`);
  line("");

  if (Math.abs(impactPct) > 5) {
    line(`⚠️  价格冲击 ${impactPct.toFixed(2)}%，已超过 5% —— 这笔相对池子偏大。`);
    line("   池子很浅（储备仅几百 LAK / 0.016 WETH），大额交易会明显推动价格。");
    line("");
  }

  /* ------------------------------ 风控检查 ------------------------------ */

  if (s.paused) throw new Error("代币合约当前处于暂停状态（paused = true），任何转账都会失败");
  if (s.blocked) throw new Error(`钱包 ${account} 已被 COMPLIANCE_ROLE 加入黑名单，无法转账`);

  const deadline = Math.floor(Date.now() / 1000) + 600;
  const router = new ethers.Contract(ROUTER, ROUTER_ABI, wallet);

  if (dry) {
    line("DRY=1 —— 未发送任何交易。去掉 DRY=1 即真实下单。");
    return;
  }

  /* -------------------------------- 执行 -------------------------------- */

  let tx;

  if (isBuy) {
    const need = amountIn + ethers.parseEther("0.0004"); // 预留 gas
    if (s.ethBal < need) {
      throw new Error(
        `ETH 不足：需要约 ${fmtEth(need)}（含 gas 预留），钱包只有 ${fmtEth(s.ethBal)}。\n` +
          `     测试网领水龙头：https://cloud.google.com/application/web3/faucet/ethereum/sepolia`
      );
    }
    line("发送交易：swapExactETHForTokens ...");
    tx = await router.swapExactETHForTokens(minOut, [WETH, TOKEN], account, deadline, {
      ...gasOverrides(),
      value: amountIn,
    });
  } else {
    if (s.lakBal < amountIn) {
      throw new Error(`LAK 不足：需要 ${fmtLak(amountIn)}，钱包只有 ${fmtLak(s.lakBal)}`);
    }
    if (s.allowance < amountIn) {
      line("授权额度不足，先 approve ...");
      const tokenAsWallet = new ethers.Contract(TOKEN, TOKEN_ABI, wallet);
      const ap = await tokenAsWallet.approve(ROUTER, ethers.MaxUint256, gasOverrides());
      line(`  approve 已提交 ${ap.hash}`);
      await ap.wait();
      line("  approve 已确认");
    }
    line("发送交易：swapExactTokensForETH ...");
    tx = await router.swapExactTokensForETH(amountIn, minOut, [TOKEN, WETH], account, deadline, gasOverrides());
  }

  line(`  已提交 ${tx.hash}`);
  line(`  ${explorerTx(tx.hash)}`);

  const rc = await tx.wait();
  line(`  已确认，区块 ${rc.blockNumber}，gas 用量 ${rc.gasUsed.toString()}`);
  line("");

  /* ------------------------------ 交易后 ------------------------------ */

  const after = await loadState(provider, account);
  const afterSpot = wethOf(after.wethReserve) / wethOf(after.lakReserve);

  line("=".repeat(74));
  line("交易后");
  line("=".repeat(74));
  line(`  钱包 ETH       ${fmtEth(after.ethBal)}`);
  line(`  钱包 ${s.symbol.padEnd(9)} ${fmtLak(after.lakBal)}`);
  line(`  池子储备       ${fmtLak(after.lakReserve)} LAK + ${wethOf(after.wethReserve).toFixed(10)} WETH`);
  line(`  池子现价       1 LAK = ${afterSpot.toFixed(10)} WETH  |  1 WETH = ${(1 / afterSpot).toFixed(0)} LAK`);
  line("");
  line("若要让官网 K 线反映这笔交易，需要重新导出并部署：");
  line("  npx hardhat run scripts/export-pool.js --network sepolia");
  line("  node scripts/build.js");
}

main().catch((e) => {
  console.error("");
  console.error("✖ " + (e.shortMessage || e.message || e));
  process.exit(1);
});
