/**
 * 在 DEX 上为 LAK 创建交易对并注入初始流动性（多链）
 *
 * ── 用法 ──────────────────────────────────────────────────────────────
 *   # 建 LAK/WBNB（原生币路径，走 addLiquidityETH）
 *   LAK_AMOUNT=1000 ETH_AMOUNT=0.02 npx hardhat run scripts/create-pool.js --network bsc
 *
 *   # 建 LAK/USDT（ERC-20 路径，走 addLiquidity）—— 本次「50u 上 DEX」用这条
 *   LAK_AMOUNT=5000 QUOTE=USDT QUOTE_AMOUNT=50 npx hardhat run scripts/create-pool.js --network bsc
 *
 *   # 先预演，不发交易（强烈建议先跑一次）
 *   DRY=1 LAK_AMOUNT=5000 QUOTE=USDT QUOTE_AMOUNT=50 npx hardhat run scripts/create-pool.js --network bsc
 *
 * ── 环境变量 ──────────────────────────────────────────────────────────
 *   TOKEN         LAK 合约地址；缺省读 deployments/<network>.json
 *   QUOTE         对手资产：WETH/WBNB（原生路径）｜USDT/USDC（ERC-20 路径）｜0x… 自定义
 *   LAK_AMOUNT    注入的 LAK 数量（人类可读，默认 1000）
 *   ETH_AMOUNT    原生路径：注入的原生币数量（默认 0.01）
 *   QUOTE_AMOUNT  ERC-20 路径：注入的对手代币数量（**必填**，如 50）
 *   LP_TO         LP 接收地址；缺省读 deployments/safe-<network>.json，再缺省为部署账户
 *   ROUTER/FACTORY/WRAPPED  手动覆盖链配置（一般不需要）
 *   DRY=1         只做全部校验与预演，不发送任何交易
 *
 * ── 说明 ──────────────────────────────────────────────────────────────
 *   - 会先核验 Router.factory() / Router.WETH() 与链配置一致，避免把资金注入错误地址
 *   - 支持「LAK/原生币」与「LAK/ERC-20」两条路径；**不要用 addLiquidityETH 去建 ERC-20 对**
 *   - 手续费率与稳定币小数位来自 `scripts/lib/chains.js`，不写死（PancakeSwap 是 0.25%、
 *     BNB Chain 的 USDT 是 18 位，都跟 Uniswap 的常识不一样）
 *   - LP 默认发给多签 —— 注意：**「LP 发给多签」对外不可称「已锁定」**（多签随时可撤池子）。
 *     要声明锁定，须转入锁仓合约或烧毁 LP。见 LIQUIDITY-PLAYBOOK.md 6.3
 */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");
const { getChain, resolveQuote } = require("./lib/chains");

const ROUTER_ABI = [
  "function factory() view returns (address)",
  "function WETH() view returns (address)",
  "function addLiquidityETH(address token, uint amountTokenDesired, uint amountTokenMin, uint amountETHMin, address to, uint deadline) payable returns (uint amountToken, uint amountETH, uint liquidity)",
  "function addLiquidity(address tokenA, address tokenB, uint amountADesired, uint amountBDesired, uint amountAMin, uint amountBMin, address to, uint deadline) returns (uint amountA, uint amountB, uint liquidity)",
];
const FACTORY_ABI = [
  "function getPair(address,address) view returns (address)",
  "function allPairsLength() view returns (uint256)",
];
const PAIR_ABI = [
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
];
const ERC20_ABI = [
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
];

/** 读 deployments 下的 JSON；没有就返回 null（新链上这些文件尚未生成） */
function readJsonOrNull(rel) {
  const f = path.join(__dirname, "..", rel);
  if (!fs.existsSync(f)) return null;
  return JSON.parse(fs.readFileSync(f, "utf8"));
}

async function main() {
  const { ethers, network } = hre;
  const [deployer] = await ethers.getSigners();

  const cfg = getChain(network.name);
  // 🔴 X Layer 这类链只有 Uniswap V3，本脚本的 V2 路径在上面无合约可用 —— 提前拒绝，
  //    而不是让 router.factory() 抛一句看不出所以然的 "could not decode result data"
  if (cfg.dexType === "v3") {
    throw new Error(
      `${cfg.label} 上只有 ${cfg.dex}，没有 V2 部署，本脚本（V2 路径）不适用。` +
        `请改用 scripts/create-pool-v3.js --network ${network.name}`
    );
  }
  const routerAddress = process.env.ROUTER || cfg.router;
  const factoryAddress = process.env.FACTORY || cfg.factory;
  const wrappedAddress = process.env.WRAPPED || cfg.wrapped;

  const deployed = readJsonOrNull(`deployments/${network.name}.json`);
  const tokenAddress = process.env.TOKEN || (deployed && deployed.address);
  if (!tokenAddress) throw new Error(`未找到 LAK 地址：请先部署，或设置 TOKEN=0x…`);

  // 先确认该地址在**本条链上**确实有合约。
  // 否则后面 ethers 只会抛 "could not decode result data"，完全看不出是「地址填错链」还是「本链还没部署」。
  const code = await ethers.provider.getCode(tokenAddress);
  if (code === "0x") {
    throw new Error(
      `${cfg.label}（chainId ${cfg.chainId}）上的 ${tokenAddress} 没有合约代码 —— ` +
        `该地址可能部署在别的链上，或本链尚未部署 LAK`
    );
  }

  const quote = resolveQuote(cfg, process.env.QUOTE);

  // LP 接收方：优先环境变量 → 多签记录 → 部署账户
  const safeRec = readJsonOrNull(`deployments/safe-${network.name}.json`);
  const lpTo = process.env.LP_TO || (safeRec && safeRec.safeAddress) || deployer.address;
  const lpIsSafe = Boolean(safeRec && lpTo === safeRec.safeAddress);

  const lakAmount = ethers.parseUnits(process.env.LAK_AMOUNT || "1000", 18);
  const dry = process.env.DRY === "1";

  const token = new ethers.Contract(tokenAddress, ERC20_ABI, deployer);
  const router = new ethers.Contract(routerAddress, ROUTER_ABI, deployer);
  const factory = new ethers.Contract(factoryAddress, FACTORY_ABI, deployer);

  // ERC-20 路径必须显式给出数量；原生路径用 ETH_AMOUNT
  const quoteAmount = quote.isWrappedNative
    ? ethers.parseEther(process.env.ETH_AMOUNT || "0.01")
    : ethers.parseUnits(
        process.env.QUOTE_AMOUNT || "",
        quote.decimals
      );
  if (!quote.isWrappedNative && !process.env.QUOTE_AMOUNT) {
    throw new Error(`ERC-20 路径必须指定 QUOTE_AMOUNT（例：QUOTE_AMOUNT=50）`);
  }

  const feePct = Number(cfg.feeDenominator - cfg.feeNumerator) / Number(cfg.feeDenominator) * 100;

  console.log("=".repeat(74));
  console.log(`网络         : ${network.name}（${cfg.label}，chainId ${cfg.chainId}）`);
  console.log(`DEX          : ${cfg.dex}  手续费 ${feePct.toFixed(2)}%`);
  console.log(`LAK 合约     : ${tokenAddress}`);
  console.log(`对手资产     : ${quote.symbol}（${quote.decimals} 位小数）${quote.isWrappedNative ? " · 走 addLiquidityETH（原生币路径）" : " · 走 addLiquidity（ERC-20 路径）"}`);
  console.log(`路由合约     : ${routerAddress}`);
  if (lpIsSafe) {
    console.log(`LP 接收方    : ${lpTo}（多签；⚠️ 这不等于「LP 已锁定」，对外表述须区分）`);
  } else if (process.env.LP_TO) {
    console.log(`LP 接收方    : ${lpTo}（由 LP_TO 指定）`);
  } else {
    console.log(`LP 接收方    : ${lpTo}（⚠️ 部署热钱包 —— 本链尚无多签记录）`);
    console.log(`               建议先跑 scripts/create-safe.js --network ${network.name}，或用 LP_TO=0x… 指定`);
  }
  console.log(`注入 LAK     : ${ethers.formatUnits(lakAmount, 18)}`);
  console.log(`注入 ${quote.symbol.padEnd(5)}    : ${ethers.formatUnits(quoteAmount, quote.decimals)}`);
  console.log(`模式         : ${dry ? "DRY=1 预演（不发送交易）" : "真实发送"}`);
  console.log("=".repeat(74));

  /* ---------------------- 1. 核验 DEX 合约接口自洽 ---------------------- */

  const [routerFactory, routerWrapped] = await Promise.all([router.factory(), router.WETH()]);
  const okFactory = routerFactory.toLowerCase() === factoryAddress.toLowerCase();
  const okWrapped = routerWrapped.toLowerCase() === wrappedAddress.toLowerCase();
  console.log();
  console.log("--- DEX 接口核验 ---");
  console.log(`Router.factory() = ${routerFactory}  ${okFactory ? "✅" : "❌ 与链配置不符"}`);
  console.log(`Router.WETH()    = ${routerWrapped}  ${okWrapped ? "✅" : "❌ 与链配置不符"}`);
  if (!okFactory || !okWrapped) {
    throw new Error("路由合约与链配置不符，已中止（避免把资金注入错误地址）");
  }

  const pairBefore = await factory.getPair(tokenAddress, quote.address);
  const pairExists = pairBefore !== ethers.ZeroAddress;
  console.log(
    `LAK/${quote.symbol} 交易对 = ${pairBefore}${pairExists ? "（已存在，本次为增加流动性）" : "（尚未创建，本次将创建）"}`
  );
  console.log(`Factory 交易对总数: ${(await factory.allPairsLength()).toString()}`);

  /* --------------------------- 2. 余额与授权 --------------------------- */

  const lakBal = await token.balanceOf(deployer.address);
  const lakSymbol = await token.symbol().catch(() => "LAK");
  console.log();
  console.log("--- 资金检查 ---");
  console.log(`部署账户 ${lakSymbol.padEnd(4)}  : ${ethers.formatUnits(lakBal, 18)}（需 ≥ ${ethers.formatUnits(lakAmount, 18)}）`);
  // DRY 模式下资金不足只告警不中止 —— 否则「没资金的链」永远排练不了
  const needMore = (msg) => {
    if (!dry) throw new Error(msg);
    console.log(`  ⚠️ [DRY] ${msg}（真实执行会在此中止）`);
  };
  if (lakBal < lakAmount) needMore(`${lakSymbol} 不足 —— 请先从多签拨付到部署账户`);

  let nativeBal = 0n;
  if (quote.isWrappedNative) {
    nativeBal = await ethers.provider.getBalance(deployer.address);
    console.log(`部署账户 ${cfg.native.padEnd(4)}  : ${ethers.formatEther(nativeBal)}（需 ≥ ${ethers.formatEther(quoteAmount)} + gas）`);
    if (nativeBal <= quoteAmount) needMore(`${cfg.native} 不足`);
  } else {
    const quoteToken = new ethers.Contract(quote.address, ERC20_ABI, deployer);
    const quoteBal = await quoteToken.balanceOf(deployer.address);
    nativeBal = await ethers.provider.getBalance(deployer.address);
    console.log(`部署账户 ${quote.symbol.padEnd(4)}  : ${ethers.formatUnits(quoteBal, quote.decimals)}（需 ≥ ${ethers.formatUnits(quoteAmount, quote.decimals)}）`);
    console.log(`部署账户 ${cfg.native.padEnd(4)}  : ${ethers.formatEther(nativeBal)}（gas 用）`);
    if (quoteBal < quoteAmount) needMore(`${quote.symbol} 不足`);
  }

  // 两条路径都要授权 LAK
  const lakAllowance = await token.allowance(deployer.address, routerAddress);
  if (lakAllowance < lakAmount && !dry) {
    const tx = await token.approve(routerAddress, lakAmount);
    console.log(`\n授权 LAK     : ${tx.hash}`);
    await tx.wait();
    console.log(`已授权 ${ethers.formatUnits(lakAmount, 18)} ${lakSymbol} 给路由合约`);
  } else if (lakAllowance < lakAmount) {
    console.log(`\n[DRY] 需要授权 ${ethers.formatUnits(lakAmount, 18)} ${lakSymbol}（当前 ${ethers.formatUnits(lakAllowance, 18)}）`);
  } else {
    console.log(`已有足够授权 : ${ethers.formatUnits(lakAllowance, 18)} ${lakSymbol}`);
  }

  // ERC-20 路径还需要授权对手代币
  if (!quote.isWrappedNative) {
    const quoteToken = new ethers.Contract(quote.address, ERC20_ABI, deployer);
    const quoteAllowance = await quoteToken.allowance(deployer.address, routerAddress);
    if (quoteAllowance < quoteAmount && !dry) {
      const tx = await quoteToken.approve(routerAddress, quoteAmount);
      console.log(`授权 ${quote.symbol.padEnd(5)} : ${tx.hash}`);
      await tx.wait();
      console.log(`已授权 ${ethers.formatUnits(quoteAmount, quote.decimals)} ${quote.symbol} 给路由合约`);
    } else if (quoteAllowance < quoteAmount) {
      console.log(`[DRY] 需要授权 ${ethers.formatUnits(quoteAmount, quote.decimals)} ${quote.symbol}`);
    } else {
      console.log(`已有足够授权 : ${ethers.formatUnits(quoteAllowance, quote.decimals)} ${quote.symbol}`);
    }
  }

  /* ---------------------------- 3. 注入流动性 ---------------------------- */

  const slippageBps = 9500n; // 允许 5% 滑点（建池瞬间由比例决定，留余量防抢跑）
  const lakMin = (lakAmount * slippageBps) / 10000n;
  const quoteMin = (quoteAmount * slippageBps) / 10000n;
  const deadline = Math.floor(Date.now() / 1000) + 1200;

  console.log();
  console.log("--- 注入流动性 ---");
  console.log(`  比例       : ${ethers.formatUnits(lakAmount, 18)} ${lakSymbol}  +  ${ethers.formatUnits(quoteAmount, quote.decimals)} ${quote.symbol}`);
  if (quoteAmount > 0n) {
    const implied = Number(ethers.formatUnits(quoteAmount, quote.decimals)) / Number(ethers.formatUnits(lakAmount, 18));
    console.log(`  隐含初始价 : 1 ${lakSymbol} = ${implied.toFixed(8)} ${quote.symbol}（仅由本次比例决定，不构成任何定价）`);
  }
  console.log(`  滑点保护   : 最少 ${ethers.formatUnits(lakMin, 18)} ${lakSymbol} / ${ethers.formatUnits(quoteMin, quote.decimals)} ${quote.symbol}`);

  if (dry) {
    console.log();
    console.log("DRY=1 —— 未发送任何交易。去掉 DRY=1 即为真实建池。");
    return;
  }

  let tx;
  if (quote.isWrappedNative) {
    tx = await router.addLiquidityETH(
      tokenAddress,
      lakAmount,
      lakMin,
      quoteMin,
      lpTo,
      deadline,
      { value: quoteAmount }
    );
  } else {
    tx = await router.addLiquidity(
      tokenAddress,
      quote.address,
      lakAmount,
      quoteAmount,
      lakMin,
      quoteMin,
      lpTo,
      deadline
    );
  }
  console.log(`交易         : ${tx.hash}`);
  console.log(`               ${cfg.explorer}/tx/${tx.hash}`);
  const receipt = await tx.wait();
  console.log(`已上链       : 区块 ${receipt.blockNumber}，gas ${receipt.gasUsed}`);

  /* ------------------------------ 4. 结果核验 ------------------------------ */

  const pairAddress = await factory.getPair(tokenAddress, quote.address);
  const pair = new ethers.Contract(pairAddress, PAIR_ABI, deployer);
  const [token0, reserves, lpSupply] = await Promise.all([
    pair.token0(),
    pair.getReserves(),
    pair.totalSupply(),
  ]);
  const lakIsToken0 = token0.toLowerCase() === tokenAddress.toLowerCase();
  const reserveLak = lakIsToken0 ? reserves[0] : reserves[1];
  const reserveQuote = lakIsToken0 ? reserves[1] : reserves[0];
  const lpBalance = await pair.balanceOf(lpTo);

  const spot = Number(ethers.formatUnits(reserveQuote, quote.decimals)) / Number(ethers.formatUnits(reserveLak, 18));

  console.log();
  console.log("--- 池子核验 ---");
  console.log(`交易对地址   : ${pairAddress}`);
  console.log(`token0       : ${token0}  ${lakIsToken0 ? "（LAK）" : `（${quote.symbol}）`}`);
  console.log(`储备         : ${ethers.formatUnits(reserveLak, 18)} ${lakSymbol}  +  ${ethers.formatUnits(reserveQuote, quote.decimals)} ${quote.symbol}`);
  console.log(`LP 总供应    : ${ethers.formatEther(lpSupply)}`);
  console.log(`LP 持有者    : ${lpTo} 持有 ${ethers.formatEther(lpBalance)} LP`);
  console.log(`现货价       : 1 ${lakSymbol} = ${spot.toFixed(8)} ${quote.symbol}`);
  console.log(`池子总值     : ≈ ${(Number(ethers.formatUnits(reserveQuote, quote.decimals)) * 2).toFixed(2)} ${quote.symbol}`);

  // 操纵成本提示（恒定乘积：价格提高 k 倍需买 (sqrt(k)-1) × 储备）
  const quoteReserve = Number(ethers.formatUnits(reserveQuote, quote.decimals));
  console.log();
  console.log("--- 操纵成本提示（池子越浅越危险）---");
  for (const k of [2, 5, 10]) {
    console.log(`  把价格拉 ${String(k).padStart(2)} 倍 → 约需买入 ${((Math.sqrt(k) - 1) * quoteReserve).toFixed(2)} ${quote.symbol}`);
  }

  const record = {
    network: network.name,
    chainId: cfg.chainId,
    protocol: cfg.dex,
    router: routerAddress,
    factory: factoryAddress,
    wrapped: routerWrapped,
    pair: pairAddress,
    lpToken: pairAddress,
    lpHolder: lpTo,
    lpHolderIsSafe: lpIsSafe,
    baseSymbol: lakSymbol,
    baseAddress: tokenAddress,
    quoteSymbol: quote.symbol,
    quoteAddress: quote.address,
    quoteDecimals: quote.decimals,
    initialBase: ethers.formatUnits(lakAmount, 18),
    initialQuote: ethers.formatUnits(quoteAmount, quote.decimals),
    feeBps: Number(cfg.feeDenominator - cfg.feeNumerator) === 25 ? 25 : 30,
    txHash: tx.hash,
    blockNumber: receipt.blockNumber,
    createdAt: new Date().toISOString(),
    note:
      "初始比例仅由本次注入决定，不构成任何定价、参考价或价格承诺。" +
      "LP 若由多签持有，对外**不可**表述为「已锁定」。",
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
