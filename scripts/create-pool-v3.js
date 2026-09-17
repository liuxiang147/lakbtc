/**
 * 在 Uniswap V3 上为 LAK 创建交易对并注入初始流动性（X Layer / OKX）
 *
 * ── 为什么必须单独一个脚本 ────────────────────────────────────────────
 *   X Layer（chainId 196）上**没有 Uniswap V2 / PancakeSwap V2 部署**
 *   （V2 标准路由地址在该链上均无合约，2026-09-17 已链上探针确认），只有 Uniswap V3。
 *   V3 与 V2 的建池机制**根本不同**，不能复用 create-pool.js：
 *
 *     V2: router.addLiquidity(...)                    —— 全价格区间，一个动作搞定
 *     V3: factory.createPool → pool.initialize(sqrtPriceX96) → positionManager.mint(区间)
 *         必须显式选费率档 + 指定价格区间，流动性是「一个 NFT 头寸」而不是 ERC-20 LP
 *
 *   ⚠️ 另一个后果：V3 的 LP 是 ERC-721。发给多签后，多签要操作该头寸
 *      （减仓 / 收手续费）必须能执行 NFT 相关调用，比 V2 的 ERC-20 LP 麻烦得多。
 *
 * ── 用法 ──────────────────────────────────────────────────────────────
 *   # 先预演（不发交易）
 *   DRY=1 LAK_AMOUNT=2000 QUOTE=USDT QUOTE_AMOUNT=20 npx hardhat run scripts/create-pool-v3.js --network xlayer
 *
 *   # 真实建池（费率档 0.30%，区间 ±50%）
 *   LAK_AMOUNT=2000 QUOTE=USDT QUOTE_AMOUNT=20 FEE=3000 RANGE_PCT=50 npx hardhat run scripts/create-pool-v3.js --network xlayer
 *
 * ── 环境变量 ──────────────────────────────────────────────────────────
 *   TOKEN         LAK 合约地址；缺省读 deployments/<network>.json
 *   QUOTE         对手资产：USDT / USDC / WOKB / 0x…（默认 WOKB）
 *   LAK_AMOUNT    投放的 LAK 数量（人类可读）
 *   QUOTE_AMOUNT  投放的对手资产数量（人类可读）—— 与 LAK_AMOUNT 的比值决定**初始价**
 *   FEE           费率档：500 / 3000 / 10000（默认 3000 = 0.30%）
 *   RANGE_PCT     价格区间：±N%（默认 50）
 *   LP_TO         NFT 头寸接收地址；缺省读 deployments/safe-<network>.json，再缺省为部署账户
 *   DRY=1         只做校验与预演
 *
 * ── ⚠️ 小数位必须从链上读，不要写死 ──────────────────────────────────
 *   本脚本早期版本把 LAK 的小数位写死为 18：对真实 LAK 恰好正确，但一旦换成
 *   非 18 位的标的（冒烟测试用 6 位的 USDT）报价就会差 10^6 倍。**现已全部从合约读取。**
 */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");
const { getChain, resolveQuote } = require("./lib/chains");

const V3_FACTORY_ABI = [
  "function getPool(address,address,uint24) view returns (address)",
  "function createPool(address,address,uint24) returns (address)",
];
const POOL_ABI = [
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function initialize(uint160 sqrtPriceX96)",
  "function liquidity() view returns (uint128)",
];
const NPM_ABI = [
  "function mint((address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline) params) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)",
  "function balanceOf(address) view returns (uint256)",
];
const ERC20_ABI = [
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
];

function readJsonOrNull(rel) {
  const f = path.join(__dirname, "..", rel);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null;
}

/** 整数平方根（Newton 法） */
function isqrt(n) {
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

/**
 * 由「原始最小单位」的 token1/token0 比价算 sqrtPriceX96。
 *   sqrtPriceX96 = floor( sqrt(price) × 2^96 ) = isqrt( priceNum × 2^192 / priceDen )
 *
 * ⚠️ 必须用 BigInt 精确算 —— sqrtPriceX96 是 160 位数，用 JS 浮点会损失精度，
 *    初始化出去的价格就偏了（而且不可逆）。
 */
function sqrtPriceX96From(priceNum, priceDen) {
  return isqrt((priceNum << 192n) / priceDen);
}

const alignDown = (t, s) => Math.floor(t / s) * s;
const alignUp = (t, s) => Math.ceil(t / s) * s;

async function main() {
  const { ethers, network } = hre;
  const [deployer] = await ethers.getSigners();

  const cfg = getChain(network.name);
  if (cfg.dexType !== "v3" || !cfg.v3) {
    throw new Error(
      `${cfg.label} 不是 V3 链（dexType=${cfg.dexType ?? "v2"}）。本链请用 scripts/create-pool.js（V2 路径）。`
    );
  }

  const deployed = readJsonOrNull(`deployments/${network.name}.json`);
  const tokenAddress = process.env.TOKEN || (deployed && deployed.address);
  if (!tokenAddress) throw new Error("未找到 LAK 地址：请先部署，或设置 TOKEN=0x…");

  if ((await ethers.provider.getCode(tokenAddress)) === "0x") {
    throw new Error(`${cfg.label}（chainId ${cfg.chainId}）上的 ${tokenAddress} 没有合约代码 —— 该地址可能部署在别的链上`);
  }

  const quote = resolveQuote(cfg, process.env.QUOTE);
  const fee = Number(process.env.FEE || 3000);
  const spacing = cfg.v3.tickSpacing[fee];
  if (!spacing) throw new Error(`不支持的费率档 ${fee}；可用：${Object.keys(cfg.v3.tickSpacing).join(" / ")}`);
  const rangePct = Number(process.env.RANGE_PCT || 50);
  if (!(rangePct > 0 && rangePct < 1000)) throw new Error("RANGE_PCT 应在 0–1000 之间");
  const dry = process.env.DRY === "1";

  const safeRec = readJsonOrNull(`deployments/safe-${network.name}.json`);
  const lpTo = process.env.LP_TO || (safeRec && safeRec.safeAddress) || deployer.address;
  const lpIsSafe = Boolean(safeRec && lpTo === safeRec.safeAddress);

  /* ------------------- 1. 读代币元数据（小数位一律从链上取） ------------------- */

  const base = new ethers.Contract(tokenAddress, ERC20_ABI, deployer);
  const baseSymbol = await base.symbol().catch(() => "LAK");
  const baseDecimals = Number(await base.decimals()); // 🔴 不写死 18

  const quoteToken = new ethers.Contract(quote.address, ERC20_ABI, deployer);
  // 稳定币的 decimals 也已从链上复核（BNB Chain 的 USDT 是 18 位，不是 6 位）
  const quoteDecimals = Number(await quoteToken.decimals());
  const quoteSymbol = await quoteToken.symbol().catch(() => quote.symbol);

  if (!process.env.QUOTE_AMOUNT) throw new Error("必须指定 QUOTE_AMOUNT（它决定初始价）");
  const baseAmount = ethers.parseUnits(process.env.LAK_AMOUNT || "1000", baseDecimals);
  const quoteAmount = ethers.parseUnits(process.env.QUOTE_AMOUNT, quoteDecimals);

  const factory = new ethers.Contract(cfg.v3.factory, V3_FACTORY_ABI, deployer);
  const npmAddress = cfg.v3.positionManager;

  /* ----------------------------- 2. 价格与排序 ----------------------------- */

  // V3 要求 token0 < token1（按地址比较）—— 报价方向随排序翻转，极易搞反
  const baseIsLower = tokenAddress.toLowerCase() < quote.address.toLowerCase();
  const token0 = baseIsLower ? tokenAddress : quote.address;
  const token1 = baseIsLower ? quote.address : tokenAddress;
  const decimals0 = baseIsLower ? baseDecimals : quoteDecimals;
  const decimals1 = baseIsLower ? quoteDecimals : baseDecimals;

  // 原始最小单位比价：直接用两种代币的 raw 数量比，天然免去小数位换算
  const priceNum = baseIsLower ? quoteAmount : baseAmount;
  const priceDen = baseIsLower ? baseAmount : quoteAmount;
  const sqrtPriceX96 = sqrtPriceX96From(priceNum, priceDen);

  const priceRawFloat = Number(priceNum) / Number(priceDen);
  const currentTick = Math.floor(Math.log(priceRawFloat) / Math.log(1.0001));
  const tickDelta = Math.floor(Math.log(1 + rangePct / 100) / Math.log(1.0001));
  const tickLower = alignDown(currentTick - tickDelta, spacing);
  const tickUpper = alignUp(currentTick + tickDelta, spacing);

  const humanPrice =
    Number(ethers.formatUnits(quoteAmount, quoteDecimals)) / Number(ethers.formatUnits(baseAmount, baseDecimals));
  const feePct = (fee / 10000).toFixed(2);

  console.log("=".repeat(74));
  console.log(`网络         : ${network.name}（${cfg.label}，chainId ${cfg.chainId}）`);
  console.log(`DEX          : ${cfg.dex}   费率档 ${fee} = ${feePct}%   区间 ±${rangePct}%`);
  console.log(`LAK 合约     : ${tokenAddress}（${baseDecimals} 位小数）`);
  console.log(`对手资产     : ${quoteSymbol}（${quoteDecimals} 位小数）`);
  console.log(`V3 Factory   : ${cfg.v3.factory}`);
  console.log(`PositionMgr  : ${npmAddress}`);
  if (lpIsSafe) {
    console.log(`头寸接收方   : ${lpTo}（多签；⚠️ V3 的 LP 是 ERC-721，多签操作头寸比 V2 麻烦）`);
  } else if (process.env.LP_TO) {
    console.log(`头寸接收方   : ${lpTo}（由 LP_TO 指定）`);
  } else {
    console.log(`头寸接收方   : ${lpTo}（⚠️ 部署热钱包 —— 本链尚无多签记录）`);
  }
  console.log(`投放         : ${ethers.formatUnits(baseAmount, baseDecimals)} ${baseSymbol}  +  ${ethers.formatUnits(quoteAmount, quoteDecimals)} ${quoteSymbol}`);
  console.log(`初始价       : 1 ${baseSymbol} = ${humanPrice.toFixed(8)} ${quoteSymbol}（由两者比值决定，不构成任何定价）`);
  console.log(`模式         : ${dry ? "DRY=1 预演（不发送交易）" : "真实发送"}`);
  console.log("=".repeat(74));

  /* ------------------------------ 3. 资金检查 ------------------------------ */

  const needMore = (msg) => {
    if (!dry) throw new Error(msg);
    console.log(`  ⚠️ [DRY] ${msg}（真实执行会在此中止）`);
  };
  console.log();
  console.log("--- 资金检查 ---");
  const baseBal = await base.balanceOf(deployer.address);
  const quoteBal = await quoteToken.balanceOf(deployer.address);
  const nativeBal = await ethers.provider.getBalance(deployer.address);
  const fBase = (v) => ethers.formatUnits(v, baseDecimals);
  const fQuote = (v) => ethers.formatUnits(v, quoteDecimals);
  console.log(`  ${baseSymbol.padEnd(6)} 余额  : ${fBase(baseBal)}（需 ≥ ${fBase(baseAmount)}）`);
  console.log(`  ${quoteSymbol.padEnd(6)} 余额  : ${fQuote(quoteBal)}（需 ≥ ${fQuote(quoteAmount)}）`);
  console.log(`  ${cfg.native.padEnd(6)} 余额  : ${ethers.formatEther(nativeBal)}（gas 用）`);
  if (baseBal < baseAmount) needMore(`${baseSymbol} 不足`);
  if (quoteBal < quoteAmount) needMore(`${quoteSymbol} 不足`);
  if (nativeBal === 0n) needMore(`${cfg.native} 为 0，付不了 gas`);

  /* --------------------------- 4. 建池 + 初始化 --------------------------- */

  console.log();
  console.log("--- 池子 ---");
  console.log(`  token0       : ${token0}  （${baseIsLower ? baseSymbol : quoteSymbol}，${decimals0} 位）`);
  console.log(`  token1       : ${token1}  （${baseIsLower ? quoteSymbol : baseSymbol}，${decimals1} 位）`);
  console.log(`  sqrtPriceX96 : ${sqrtPriceX96.toString()}`);
  console.log(`  当前 tick    : ${currentTick}`);
  console.log(`  区间 tick    : ${tickLower} ～ ${tickUpper}（间距 ${spacing}）`);

  let poolAddress = await factory.getPool(token0, token1, fee);
  if (poolAddress === ethers.ZeroAddress) {
    if (dry) {
      console.log(`  [DRY] 池子不存在 —— 真实执行会 createPool + initialize`);
    } else {
      const tx = await factory.createPool(token0, token1, fee);
      await tx.wait();
      poolAddress = await factory.getPool(token0, token1, fee);
      console.log(`  已创建池子   : ${poolAddress}  (${tx.hash})`);
    }
  } else {
    console.log(`  池子已存在   : ${poolAddress}`);
  }

  if (poolAddress === ethers.ZeroAddress) {
    console.log();
    console.log("DRY=1 —— 未发送任何交易。");
    return;
  }

  const pool = new ethers.Contract(poolAddress, POOL_ABI, deployer);
  const slot0 = await pool.slot0();
  if (slot0.sqrtPriceX96 === 0n) {
    if (dry) {
      console.log(`  [DRY] 池子未初始化 —— 真实执行会 initialize(${sqrtPriceX96})`);
    } else {
      const tx = await pool.initialize(sqrtPriceX96);
      await tx.wait();
      console.log(`  已初始化价格 : ${sqrtPriceX96}  (${tx.hash})`);
    }
  } else {
    console.log(`  池子已有价格 : sqrtPriceX96 = ${slot0.sqrtPriceX96}（沿用，不覆盖）`);
    if (slot0.sqrtPriceX96 !== sqrtPriceX96) {
      console.log(`  ⚠️ 与本次目标价 ${sqrtPriceX96} 不同 —— 以链上价格为准，`);
      console.log(`     实际注入比例由当前价格与 tick 区间共同决定（可能只吃掉部分金额，余下留钱包）。`);
    }
  }

  /* ------------------------------ 5. 授权 + mint ------------------------------ */

  const npm = new ethers.Contract(npmAddress, NPM_ABI, deployer);
  const deadline = Math.floor(Date.now() / 1000) + 1200;

  if (dry) {
    console.log();
    console.log("DRY=1 —— 未发送任何交易。");
    console.log("（真实执行会在授权后先 staticCall 精确算出实际消耗，再以 5% 滑点保护成交）");
    return;
  }

  for (const [addr, amt, sym, dec] of [
    [tokenAddress, baseAmount, baseSymbol, baseDecimals],
    [quote.address, quoteAmount, quoteSymbol, quoteDecimals],
  ]) {
    const t = new ethers.Contract(addr, ERC20_ABI, deployer);
    const cur = await t.allowance(deployer.address, npmAddress);
    if (cur < amt) {
      const tx = await t.approve(npmAddress, amt);
      await tx.wait();
      console.log(`授权 ${sym.padEnd(6)} : ${ethers.formatUnits(amt, dec)} (${tx.hash})`);
    } else {
      console.log(`已有授权 ${sym.padEnd(4)} : ${ethers.formatUnits(cur, dec)}`);
    }
  }

  const params = {
    token0,
    token1,
    fee,
    tickLower,
    tickUpper,
    amount0Desired: baseIsLower ? baseAmount : quoteAmount,
    amount1Desired: baseIsLower ? quoteAmount : baseAmount,
    amount0Min: 0n,
    amount1Min: 0n,
    recipient: lpTo,
    deadline,
  };

  // staticCall 精确预演实际消耗（链上计算，不花 gas）—— 比浮点估算可靠
  console.log();
  console.log("--- 精确预演（staticCall，链上计算，不花 gas）---");
  const q = await npm.mint.staticCall(params);
  console.log(`  实际消耗 token0 : ${ethers.formatUnits(q[2], decimals0)}`);
  console.log(`  实际消耗 token1 : ${ethers.formatUnits(q[3], decimals1)}`);
  console.log(`  所得 liquidity  : ${q[1].toString()}`);

  // 5% 滑点上限（防 staticCall 与实际执行之间被抢跑）
  params.amount0Min = (q[2] * 9500n) / 10000n;
  params.amount1Min = (q[3] * 9500n) / 10000n;

  const tx = await npm.mint(params);
  console.log();
  console.log(`mint 交易     : ${tx.hash}`);
  console.log(`               ${cfg.explorer}/tx/${tx.hash}`);
  const rc = await tx.wait();
  console.log(`已上链       : 区块 ${rc.blockNumber}，gas ${rc.gasUsed}`);

  /* -------------------------------- 6. 核验 -------------------------------- */

  const after0 = await new ethers.Contract(token0, ERC20_ABI, deployer).balanceOf(deployer.address);
  const after1 = await new ethers.Contract(token1, ERC20_ABI, deployer).balanceOf(deployer.address);
  const liquidity = await pool.liquidity();
  const slotAfter = await pool.slot0();
  const npmBal = await npm.balanceOf(lpTo);

  console.log();
  console.log("--- 结果核验 ---");
  console.log(`  池子地址     : ${poolAddress}`);
  console.log(`  费率档       : ${fee}（${feePct}%）`);
  console.log(`  当前 tick    : ${slotAfter.tick}`);
  console.log(`  池内流动性   : ${liquidity.toString()}`);
  console.log(`  头寸 NFT     : ${lpTo} 持有 ${npmBal} 个`);
  console.log(`  账户剩余     : ${ethers.formatUnits(after0, decimals0)} token0 / ${ethers.formatUnits(after1, decimals1)} token1`);
  console.log(`  ⚠️ V3 是**区间流动性**：「池内储备」不是固定数字，`);
  console.log(`     报价请走 Quoter（${cfg.v3.quoterV2}）或 OKX DEX 前端，不要拿账户余额比。`);

  const record = {
    network: network.name,
    chainId: cfg.chainId,
    protocol: cfg.dex,
    poolType: "v3",
    factory: cfg.v3.factory,
    positionManager: npmAddress,
    quoterV2: cfg.v3.quoterV2,
    pool: poolAddress,
    fee,
    tickLower,
    tickUpper,
    baseSymbol,
    baseAddress: tokenAddress,
    baseDecimals,
    quoteSymbol,
    quoteAddress: quote.address,
    quoteDecimals,
    initialBase: ethers.formatUnits(baseAmount, baseDecimals),
    initialQuote: ethers.formatUnits(quoteAmount, quoteDecimals),
    actualBaseUsed: ethers.formatUnits(q[2], baseIsLower ? baseDecimals : quoteDecimals),
    actualQuoteUsed: ethers.formatUnits(q[3], baseIsLower ? quoteDecimals : baseDecimals),
    positionOwner: lpTo,
    positionOwnerIsSafe: lpIsSafe,
    nftTokenId: q[0].toString(),
    txHash: tx.hash,
    blockNumber: rc.blockNumber,
    createdAt: new Date().toISOString(),
    note:
      "V3 区间流动性，初始比例仅由本次注入与所选区间决定，不构成任何定价、参考价或价格承诺。" +
      "⚠️ V3 的 LP 是 ERC-721 头寸，与 V2 的 ERC-20 LP 不是一回事，对外不可混用「LP 锁定」的表述。",
  };
  const out = path.join(__dirname, "..", "deployments", `pool-${network.name}.json`);
  fs.writeFileSync(out, JSON.stringify(record, null, 2));
  console.log();
  console.log(`记录已保存   : deployments/pool-${network.name}.json`);
}

main().catch((e) => {
  console.error("");
  console.error("✖ " + (e.shortMessage || e.message || e));
  process.exit(1);
});
