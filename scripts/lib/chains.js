/**
 * 多链 DEX 配置（router / factory / wrapped-native / 稳定币 / 手续费率）
 *
 * ─────────────────────────────────────────────────────────────────────
 * ⚠️ 两条硬规则，违反了会算错钱
 *
 * ① **手续费率不是处处 0.30%**
 *    Uniswap V2  = 0.30%（997 / 1000）
 *    PancakeSwap = 0.25%（9975 / 10000）
 *    恒定乘积报价必须用对应链的 feeNumerator / feeDenominator。
 *    若拿 Uniswap 的 0.30% 去算 PancakeSwap，算出的成交价会**系统性偏乐观**。
 *
 * ② **稳定币小数位不是处处 6**
 *    BNB Chain 的 USDT / USDC 是 **18 位**（不是常见的 6 位）；
 *    Ethereum / Arbitrum 的 USDT 是 6 位。写死 6 会差 10^12 倍。
 *    故本文件同时记录 stablesDecimals —— 用前必须读，不要猜。
 * ─────────────────────────────────────────────────────────────────────
 *
 * 地址来源：全部于 2026-09-17 做过**链上探针核验**
 *   （调用 Router.factory() 与 Router.WETH()，与表中 factory / wrapped 比对一致）。
 *   不是照抄文档。改动前请重新跑一遍探针。
 */
const { ethers } = require("ethers");

const CHAINS = {
  /* ------------------------------ 测试网 ------------------------------ */
  sepolia: {
    chainId: 11155111,
    label: "Sepolia 测试网",
    native: "ETH",
    wrappedSymbol: "WETH",
    dex: "Uniswap V2",
    rpc: "https://ethereum-sepolia-rpc.publicnode.com",
    explorer: "https://sepolia.etherscan.io",
    router: "0xeE567Fe1712Faf6149d80dA1E6934E354124CfE3",
    factory: "0xF62c03E08ada871A0bEb309762E260a7a6a880E6",
    wrapped: "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14",
    feeNumerator: 997n,
    feeDenominator: 1000n,
    stables: {
      USDC: { address: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", decimals: 6 },
      USDT: { address: "0xaA8E23Fb1079EA71e0a56F48a2aA51851D8433D0", decimals: 6 },
    },
  },
  bscTestnet: {
    chainId: 97,
    label: "BSC 测试网",
    native: "tBNB",
    wrappedSymbol: "WBNB",
    dex: "PancakeSwap V2",
    rpc: "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
    explorer: "https://testnet.bscscan.com",
    router: "0xD99D1c33F9fC3444f8101754aBC46c52416550D1",
    factory: "0x6725F303b657a9451d8BA641348b6761A6CC7a17",
    wrapped: "0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd",
    feeNumerator: 9975n,
    feeDenominator: 10000n,
    stables: {
      BUSD: { address: "0xeD24FC36d5Ee211Ea25A80239Fb8C4Cfd80f12Ee", decimals: 18 },
      USDC: { address: "0x64544969ed7EBf5f083679233325356EbE738930", decimals: 18 },
    },
  },

  /* ------------------------------ 主网 ------------------------------ */
  ethereum: {
    chainId: 1,
    label: "Ethereum 主网",
    native: "ETH",
    wrappedSymbol: "WETH",
    dex: "Uniswap V2",
    rpc: "https://ethereum-rpc.publicnode.com",
    explorer: "https://etherscan.io",
    router: "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D",
    factory: "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f",
    wrapped: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
    feeNumerator: 997n,
    feeDenominator: 1000n,
    stables: {
      USDT: { address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", decimals: 6 },
      USDC: { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6 },
    },
  },
  bsc: {
    chainId: 56,
    label: "BNB Chain",
    native: "BNB",
    wrappedSymbol: "WBNB",
    dex: "PancakeSwap V2",
    rpc: "https://bsc-dataseed.binance.org",
    explorer: "https://bscscan.com",
    router: "0x10ED43C718714eb63d5aA57B78B54704E256024E",
    factory: "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73",
    wrapped: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
    feeNumerator: 9975n,
    feeDenominator: 10000n,
    stables: {
      USDT: { address: "0x55d398326f99059fF775485246999027B3197955", decimals: 18 },
      USDC: { address: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", decimals: 18 },
    },
  },
  base: {
    chainId: 8453,
    label: "Base",
    native: "ETH",
    wrappedSymbol: "WETH",
    dex: "Uniswap V2",
    rpc: "https://mainnet.base.org",
    explorer: "https://basescan.org",
    router: "0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24",
    factory: "0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6",
    wrapped: "0x4200000000000000000000000000000000000006",
    feeNumerator: 997n,
    feeDenominator: 1000n,
    stables: {
      USDC: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 },
    },
  },
  arbitrum: {
    chainId: 42161,
    label: "Arbitrum One",
    native: "ETH",
    wrappedSymbol: "WETH",
    dex: "Uniswap V2",
    rpc: "https://arb1.arbitrum.io/rpc",
    explorer: "https://arbiscan.io",
    router: "0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24",
    factory: "0xf1D7CC64Fb4452F05c498126312eBE29f30Fbcf9",
    wrapped: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
    feeNumerator: 997n,
    feeDenominator: 1000n,
    stables: {
      USDT: { address: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", decimals: 6 },
    },
  },

  /* --------------------------- X Layer（OKX）--------------------------- */
  xlayer: {
    chainId: 196,
    label: "X Layer（OKX）",
    native: "OKB",
    wrappedSymbol: "WOKB",
    dex: "Uniswap V3",
    // 🔴 dexType = "v3" —— 本链**没有 V2 部署**，create-pool.js / trade.js 这类 V2 脚本不适用。
    //    （以下 V2 路由地址在 X Layer 上均无合约，2026-09-17 已探针确认：
    //      UniswapV2 Router02 老地址/新地址、PancakeSwap V2 Router02 —— 全部 "无合约代码"）
    dexType: "v3",
    rpc: "https://rpc.xlayer.tech",
    explorer: "https://web3.okx.com/explorer/xlayer",
    router: null,
    factory: null,
    wrapped: "0xe538905cf8410324e03A5A23C1c177a474D59b2b", // WOKB（已验：symbol=WOKB，18 位）
    // V3 手续费不是固定值，而是按费率档（500 = 0.05% / 3000 = 0.30% / 10000 = 1%）
    feeNumerator: null,
    feeDenominator: null,
    v3: {
      factory: "0x4B2ab38DBF28D31D467aA8993f6c2585981D6804",
      swapRouter02: "0x4f0c28f5926afda16bf2506d5d9e57ea190f9bca",
      quoterV2: "0xd1b797d92d87b688193a2b976efc8d577d204343",
      positionManager: "0x315e413A11AB0df498eF83873012430ca36638Ae",
      universalRouter: "0xda00ae15d3a71466517129255255db7c0c0956d3", // v2.1
      // 常用费率档（建池时要显式选一个）
      feeTiers: { "0.05%": 500, "0.30%": 3000, "1%": 10000 },
      tickSpacing: { 500: 10, 3000: 60, 10000: 200 },
    },
    stables: {
      USDT: { address: "0x1E4a5963aBFD975d8c9021ce480b42188849D41d", decimals: 6 },
      USDC: { address: "0x74b7F16337b8972027F6196A17a631aC6dE26d22", decimals: 6 },
    },
  },
};

const KNOWN = Object.keys(CHAINS).join(" / ");

/** 取链配置；找不到就抛错并列出已知链（避免静默回退到错误的路由） */
function getChain(name) {
  const c = CHAINS[name];
  if (!c) throw new Error(`scripts/lib/chains.js 未配置链「${name}」；已配置：${KNOWN}`);
  return c;
}

/** 宽松版：找不到返回 null，供可选的展示逻辑使用 */
function tryGetChain(name) {
  return CHAINS[name] || null;
}

/** 解析 QUOTE 参数：返回 { symbol, address, decimals, isWrappedNative } */
function resolveQuote(chain, quote) {
  const raw = (quote || chain.wrappedSymbol).trim();

  if (raw === chain.wrappedSymbol || raw.toUpperCase() === chain.wrappedSymbol.toUpperCase()) {
    return {
      symbol: chain.wrappedSymbol,
      address: chain.wrapped,
      decimals: 18,
      isWrappedNative: true,
    };
  }
  if (/^0x[a-fA-F0-9]{40}$/.test(raw)) {
    return { symbol: raw.slice(0, 10) + "…", address: raw, decimals: 18, isWrappedNative: false };
  }
  const s = chain.stables[raw.toUpperCase()];
  if (!s) {
    throw new Error(
      `${chain.label} 未配置稳定币「${raw}」；可用：${chain.wrappedSymbol} / ` +
        Object.keys(chain.stables).join(" / ") +
        " / 或直接给 42 位地址"
    );
  }
  return { symbol: raw.toUpperCase(), address: s.address, decimals: s.decimals, isWrappedNative: false };
}

/**
 * Uniswap V2 恒定乘积报价（含手续费）。
 *   amountOut = reserveOut × (amountIn × feeNum) / (reserveIn × feeDen + amountIn × feeNum)
 *
 * ⚠️ 分子分母量纲必须一致（都以 feeDen 为基准）。
 *    写成 `inAfterFee = amountIn*feeNum/feeDen` 再塞进分母，会让两边量纲不同 → 报价偏小约 1000 倍。
 */
function quoteOut(amountIn, reserveIn, reserveOut, chain) {
  const num = chain.feeNumerator;
  const den = chain.feeDenominator;
  const amountInWithFee = amountIn * num;
  const out = (reserveOut * amountInWithFee) / (reserveIn * den + amountInWithFee);
  return { amountInWithFee, out };
}

/** 从储备反推「1 base 值多少 quote」（恒定乘积的现货价） */
function spotPrice(reserveBase, reserveQuote, baseDecimals = 18, quoteDecimals = 18) {
  const b = Number(ethers.formatUnits(reserveBase, baseDecimals));
  const q = Number(ethers.formatUnits(reserveQuote, quoteDecimals));
  return b > 0 ? q / b : null;
}

module.exports = { CHAINS, KNOWN, getChain, tryGetChain, resolveQuote, quoteOut, spotPrice };
