/**
 * Browser wallet通用层
 *
 * 使用方：
 *   - assets/js/swap.js    池页「兑换」面板（买入 / 卖出 LAK）—— 已改用本模块
 *   - assets/js/token.js   首页「链上交互」（转账 / 添加代币）
 *
 * ⚠️ **遗留：token.js 目前仍保留一份内联实现**（钱包检测 / 切链 / timed out），尚未切到本模块。
 *    两份逻辑现在都能正常工作，但已经分叉 —— 下次改动 token.js 时请一并合并过来，
 *    否则下面列的那些坑就会「一处修了、另一处没修」，而症状极难定位。
 *
 * ── ⚠️ 为什么必须共用，而不是各写一份 ────────────────────────────────
 * 下面每一件事都是踩出来的，复制成两份迟早走偏 —— 一处修了、另一处没修，
 * 而症状是"某个页面上某个钱包不好使"，极难定位：
 *
 *   ① OKX Wallet 除了注入 window.ethereum，还提供独立的 window.okxwallet；
 *      多扩展共存时它**不一定**出现在 window.ethereum.providers 数组里。
 *   ② 多个扩展会互相抢注 window.ethereum —— 直接读它会出现
 *      "点按钮却弹出另一个钱包"。故检测到 2 个以上必须让用户显式切换，不要猜。
 *   ③ 某些扩展在「未解锁 / 未初始化」时**既不返回也不抛错**，
 *      裸 await 会把调用方永久挂住（首页整块链上数据曾因此一起空白）。
 *   ④ `wallet_watchAsset` 加的永远是「钱包当前所在的链」，
 *      不是合约真正所在的链 —— 不先切链就会加出一个空代币。
 *   ⑤ 部分钱包把识别标志位写成 getter，读它会抛错，
 *      一旦抛出就会打断整轮检测（"装了钱包却提示未检测到"多源于此）。
 */

/* ------------------------------ 链名 ------------------------------ */

export const NETWORKS = {
  1: "Ethereum Mainnet",
  11155111: "Sepolia Testnet",
  17000: "Holesky Testnet",
  56: "BNB Chain",
  97: "BSC Testnet",
  137: "Polygon",
  8453: "Base",
  42161: "Arbitrum One",
  31337: "Local Hardhat",
};

export const chainLabel = (id) => NETWORKS[id] || `Chain ${id}`;

/**
 * 需要时可直接喂给 `wallet_addEthereumChain` 的链参数。
 * 只有在钱包自己也没有这条链（错误码 4902）时才会用到。
 */
export const CHAIN_PARAMS = {
  11155111: {
    chainId: "0xaa36a7",
    chainName: "Sepolia Testnet",
    nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 },
    rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com"],
    blockExplorerUrls: ["https://sepolia.etherscan.io"],
  },
  56: {
    chainId: "0x38",
    chainName: "BNB Chain",
    nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
    rpcUrls: ["https://bsc-dataseed.binance.org"],
    blockExplorerUrls: ["https://bscscan.com"],
  },
};

/* --------------------------- 钱包识别 --------------------------- */

/** 各钱包的注入特征，按识别优先级排列。⚠️ 每个 test 都必须包在 try 里（见顶部 ⑤） */
export const WALLET_HINTS = [
  { name: "OKX Wallet", test: (p) => !!(p.isOkxWallet || p.isOKExWallet) },
  { name: "MetaMask", test: (p) => !!p.isMetaMask && !p.isBraveWallet },
  { name: "Rabby", test: (p) => !!p.isRabby },
  { name: "Coinbase Wallet", test: (p) => !!(p.isCoinbaseWallet || p.isCoinbaseBrowser) },
  { name: "TokenPocket", test: (p) => !!p.isTokenPocket },
  { name: "Bitget Wallet", test: (p) => !!(p.isBitKeep || p.isBitgetWallet) },
  { name: "imToken", test: (p) => !!p.isImToken },
  { name: "Brave Wallet", test: (p) => !!p.isBraveWallet },
];

export function walletNameOf(provider) {
  for (const h of WALLET_HINTS) {
    try {
      if (h.test(provider)) return h.name;
    } catch {
      /* 标志位读取失败 → 继续试下一个特征 */
    }
  }
  return "Browser wallet";
}

/** 收集页面里所有可用的钱包 provider（按对象引用去重） */
export function detectWallets() {
  const out = [];
  const push = (p) => {
    if (!p || typeof p.request !== "function") return;
    if (out.some((w) => w.provider === p)) return;
    out.push({ provider: p, name: walletNameOf(p) });
  };

  const eth = window.ethereum;
  const list = Array.isArray(eth?.providers) && eth.providers.length ? eth.providers : eth ? [eth] : [];
  list.forEach(push);

  // OKX Wallet 的独立命名空间（见顶部 ①）
  push(window.okxwallet);

  return out;
}

/** 找不到钱包时统一用这句提示，避免两个页面各说各话 */
export const NO_WALLET_MSG =
  "No browser wallet detected. Install MetaMask, OKX Wallet or similar; on mobile, copy the contract address and use “Import token” in your wallet。";

/* ---------------------------- timed out保护 ---------------------------- */

/**
 * 给钱包请求加超时（见顶部 ③）。
 * 某些扩展在「未解锁 / 未初始化」时既不返回结果也不抛错 —— 裸 await 会把调用方永久挂住。
 * 这里每个请求最多等 1.2 秒，超时按「未授权 / 不可用」处理。
 */
export const withTimeout = (promise, ms, label) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms)),
  ]);

/* ---------------------------- 切链 ---------------------------- */

/**
 * 确保「钱包所在的链」与目标链一致，返回最终链 id。
 *
 * 🔴 为什么必须有这一步（见顶部 ④）：
 *    `wallet_watchAsset` 会把代币加到**钱包当前所在的链**，而不是合约真正所在的链。
 *    刚装好的 MetaMask 默认停在 Ethereum Mainnet —— 少了这道校验，用户加进钱包的是
 *    一个**主网上并不存在的代币**（0 余额、带问号），会以为项目有问题。
 *
 * 流程：读链 → 一致就放行 → 不一致请求切换 → 钱包没有这条链（4902）则先添加 → 最后复核。
 *
 * @param {object}   provider  EIP-1193 provider
 * @param {number}   chainId   目标链 id
 * @param {function} onNote    进度回调（可选），用于把提示写到页面上
 */
export async function ensureChain(provider, chainId, onNote = () => {}) {
  const hex = "0x" + chainId.toString(16);

  const before = parseInt(await provider.request({ method: "eth_chainId" }), 16);
  if (before === chainId) return chainId;

  onNote(`Wallet is on ${chainLabel(before)}, requesting switch to ${chainLabel(chainId)}…`);

  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
  } catch (e) {
    // 4902 = 钱包里没有这条链，需要先添加
    const missing = e?.code === 4902 || /4902|Unrecognized chain|not added/i.test(e?.message || "");
    const params = CHAIN_PARAMS[chainId];
    if (missing && params) await provider.request({ method: "wallet_addEthereumChain", params: [params] });
    else if (missing) throw new Error(`${chainLabel(chainId)} is not in your wallet; please add the network manually`);
    else throw e;
  }

  const after = parseInt(await provider.request({ method: "eth_chainId" }), 16);
  if (after !== chainId) throw new Error(`Wallet is still not on ${chainLabel(chainId)}. Please switch network manually and retry`);
  return after;
}
