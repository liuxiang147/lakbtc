/**
 * LAKBTC 官网链上交互
 *
 * - 写入（转账 / 添加代币）：通过Browser wallet注入的 provider 调用
 *   （MetaMask / OKX Wallet / Rabby / Coinbase Wallet / TokenPocket 等）
 * - 只读（Name / 精度 / 总供应 / 余额）：优先走钱包；未安装或未Connect wallet时，
 *   自动回退到公共 RPC 节点，保证任何访客都能看到真实链上数据。
 * 不依赖任何第三方库。
 *
 * ⚠️ 多钱包共存的两个坑（本文件为此统一走 state.wallet.provider）：
 *   1. OKX Wallet 除了注入 window.ethereum，还提供独立的 window.okxwallet；
 *      多扩展共存时它不一定出现在 window.ethereum.providers 数组里，必须单独收集。
 *   2. 多个扩展会互相抢注 window.ethereum —— 直接读它会出现"点按钮却是另一个钱包弹窗"。
 *      故检测到 2 个以上钱包时，由用户显式切换，而不是猜。
 */

// 网络校验的实现统一放在 core/wallet.js —— 首页与池页**共用同一份**。
// ⚠️ 不要在这里重新实现：此前两份并存已经分叉过一次，症状极难定位（详见 ensureChain 的注释）。
import { ensureChain as coreEnsureChain } from "./core/wallet.en.js";

const $ = (id) => document.getElementById(id);
const STORE_KEY = "lak:token:v2"; // 版本后缀：官方合约地址变更后，旧的本地缓存自动作废
const LOGO_URL = new URL("/assets/img/lak-logo.svg?v=7", location.origin).href;

const NETWORKS = {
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

/* ------------------- 官方部署 / 区块浏览器 / 只读节点 ------------------- */

// 官方已部署合约：chainId -> 地址（每多一条链的部署，在这里登记一行）
const DEPLOYED = {
  56: "0x53f6d1fa3cc384b150037ec8d3c3576f6b780fb6",
  11155111: "0xb25E69F0D1f07A4e473DAdf93Af5f9322AA5DBF6",
};

const EXPLORER = {
  1: "https://etherscan.io",
  11155111: "https://sepolia.etherscan.io",
  56: "https://bscscan.com",
  97: "https://testnet.bscscan.com",
  137: "https://polygonscan.com",
  8453: "https://basescan.org",
  42161: "https://arbiscan.io",
};

// 公共只读节点：均已确认允许浏览器跨域（CORS: *）
const PUBLIC_RPC = {
  1: "https://ethereum-rpc.publicnode.com",
  11155111: "https://ethereum-sepolia-rpc.publicnode.com",
  56: "https://bsc-dataseed.binance.org",
  137: "https://polygon-bor-rpc.publicnode.com",
};

// 页面默认展示的链（当前官方部署在 Sepolia Testnet）
const DEFAULT_CHAIN_ID = 56; // 已上线 BNB Chain 主网，默认展示主网合约

/* ------------------------- Browser wallet识别 ------------------------- */

/**
 * 各钱包的注入特征，按识别优先级排列。
 * ⚠️ 每个 test 都包在 try 里：部分钱包把标志位写成 getter，读它会抛错，
 *    一旦抛出就会打断整轮检测（"装了钱包却提示未检测到"多源于此）。
 */
const WALLET_HINTS = [
  { name: "OKX Wallet", test: (p) => !!(p.isOkxWallet || p.isOKExWallet) },
  { name: "MetaMask", test: (p) => !!p.isMetaMask && !p.isBraveWallet },
  { name: "Rabby", test: (p) => !!p.isRabby },
  { name: "Coinbase Wallet", test: (p) => !!(p.isCoinbaseWallet || p.isCoinbaseBrowser) },
  { name: "TokenPocket", test: (p) => !!p.isTokenPocket },
  { name: "Bitget Wallet", test: (p) => !!(p.isBitKeep || p.isBitgetWallet) },
  { name: "imToken", test: (p) => !!p.isImToken },
  { name: "Brave Wallet", test: (p) => !!p.isBraveWallet },
];

function walletNameOf(provider) {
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
function detectWallets() {
  const out = [];
  const push = (p) => {
    if (!p || typeof p.request !== "function") return;
    if (out.some((w) => w.provider === p)) return;
    out.push({ provider: p, name: walletNameOf(p) });
  };

  // 多扩展共存时，各钱包会被收进 window.ethereum.providers 数组
  const eth = window.ethereum;
  const list = Array.isArray(eth?.providers) && eth.providers.length ? eth.providers : eth ? [eth] : [];
  list.forEach(push);

  // OKX Wallet 的独立命名空间：多扩展共存时不一定出现在上面的数组里，必须单独收集
  push(window.okxwallet);

  return out;
}

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ------------------------- ERC-20 编码工具 ------------------------- */

const SIG = {
  name: "0x06fdde03",
  symbol: "0x95d89b41",
  decimals: "0x313ce567",
  totalSupply: "0x18160ddd",
  balanceOf: "0x70a08231",
  transfer: "0xa9059cbb",
};

const pad = (hex) => hex.replace(/^0x/, "").padStart(64, "0");
const toHex = (v) => BigInt(v).toString(16).padStart(64, "0");

/** 所有写入 / 读取钱包的操作都走当前选中的钱包，而不是盲目用 window.ethereum */
async function rpc(method, params) {
  const provider = state.wallet && state.wallet.provider;
  if (!provider) {
    throw new Error(
      state.wallets.length
        ? "Please pick a wallet on the page and try again"
        : "No browser wallet detected. Install MetaMask, OKX Wallet or similar; on mobile, copy the contract address and use “Import token” in your wallet"
    );
  }
  return provider.request({ method, params });
}

function decodeUint(hex) {
  return BigInt(hex || "0x0");
}

function decodeString(hex) {
  if (!hex || hex === "0x") return "";
  const raw = hex.slice(2);
  const len = parseInt(raw.slice(64, 128), 16) * 2;
  const body = raw.slice(128, 128 + len);
  let out = "";
  for (let i = 0; i < body.length; i += 2) out += String.fromCharCode(parseInt(body.slice(i, i + 2), 16));
  return out;
}

function parseUnits(value, decimals) {
  const [i, f = ""] = String(value).trim().split(".");
  const frac = f.padEnd(decimals, "0").slice(0, decimals);
  return BigInt(i || "0") * 10n ** BigInt(decimals) + BigInt(frac || "0");
}

function formatUnits(value, decimals, digits = 4) {
  const base = 10n ** BigInt(decimals);
  const int = value / base;
  const frac = (value % base).toString().padStart(decimals, "0").slice(0, digits).replace(/0+$/, "");
  const intStr = int.toLocaleString("en-US");
  return frac ? `${intStr}.${frac}` : intStr;
}

/* ------------------------------- 状态 ------------------------------- */

const state = {
  token: "",
  decimals: 18,
  symbol: "LAK",
  account: "",
  chainId: DEFAULT_CHAIN_ID, // 当前查看的合约所在链
  walletChainId: null, // 钱包实际所在链
  wallets: [], // 检测到的全部钱包
  wallet: null, // 当前选中的 { provider, name }
};

const chainLabel = (id) => NETWORKS[id] || `Chain ${id}`;

function setMsg(text, kind = "") {
  const node = $("msg");
  node.textContent = text || "";
  node.className = "msg " + kind;
}

function updateNetworkTag() {
  const node = $("networkTag");
  const walletName = state.wallet ? state.wallet.name : "";
  if (!state.walletChainId) {
    node.textContent = `Not connected · read-only ${chainLabel(state.chainId)}` + (walletName ? ` · ${walletName}` : "");
    return;
  }
  node.textContent =
    state.walletChainId === state.chainId
      ? `${chainLabel(state.walletChainId)}${walletName ? " · " + walletName : ""}`
      : `Wallet on ${chainLabel(state.walletChainId)} · contract on ${chainLabel(state.chainId)}`;
}

/* --------------------------- 钱包列表渲染 --------------------------- */

const boundProviders = new WeakSet(); // 避免对同一 provider 重复绑定事件

function bindWalletEvents(provider) {
  if (!provider || typeof provider.on !== "function" || boundProviders.has(provider)) return;
  boundProviders.add(provider);
  provider.on("accountsChanged", (accs) => {
    state.account = accs[0] || "";
    $("connectBtn").textContent = state.account
      ? state.account.slice(0, 6) + "..." + state.account.slice(-4)
      : "Connect wallet";
    updateNetworkTag();
    refresh();
  });
  provider.on("chainChanged", () => location.reload());
}

function renderWallets() {
  const slot = $("walletSlot");
  const btn = $("watchBtn");
  if (!slot || !btn) return;

  if (!state.wallets.length) {
    slot.textContent =
      "No browser wallet detected. Install MetaMask, OKX Wallet or similar; on mobile, copy the contract address above and use “Import token” in your wallet.";
    btn.textContent = "Add LAK to wallet";
    return;
  }

  const active = state.wallet || state.wallets[0];
  btn.textContent = `Add LAK to ${active.name}`;

  const others = state.wallets.filter((w) => w !== active);
  slot.innerHTML = others.length
    ? `Using <b>${esc(active.name)}</b>. Switch:` +
      others
        .map(
          (w) =>
            `<button type="button" class="btn btn-ghost wallet-pick" data-w="${esc(w.name)}"` +
            ` style="padding:2px 10px;font-size:12.5px;margin:4px 4px 0 0">${esc(w.name)}</button>`
        )
        .join("")
    : `Detected <b>${esc(active.name)}</b>`;

  slot.querySelectorAll(".wallet-pick").forEach((b) => {
    b.addEventListener("click", () => selectWallet(b.dataset.w));
  });
}

async function selectWallet(name) {
  const w = state.wallets.find((x) => x.name === name);
  if (!w || w === state.wallet) return;

  state.wallet = w;
  state.account = ""; // 换了钱包，之前的账户与链状态一律作废
  state.walletChainId = null;
  $("connectBtn").textContent = "Connect wallet";
  bindWalletEvents(w.provider);
  renderWallets();
  updateNetworkTag();
  await refresh();
  setMsg(`Switched to ${w.name}. Click “Connect wallet” again`, "ok");
}

/**
 * ⚠️ 给钱包请求加超时。
 *    某些扩展在「未解锁 / 未初始化」时既不返回结果也不抛错 —— 裸 await 会把调用方永久挂住。
 *    这里每个钱包最多等 1.2 秒，超时按「未授权」处理。
 */
const withTimeout = (promise, ms, label) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms)),
  ]);

async function initWallets() {
  state.wallets = detectWallets();

  // 优先选「已经授权过账号」的那个（eth_accounts 非空），否则取检测到的第一个
  let chosen = null;
  for (const w of state.wallets) {
    try {
      // EIP-1193：request 收的是一个 { method, params } 对象，不是字符串
      const accs = await withTimeout(w.provider.request({ method: "eth_accounts" }), 1200, w.name);
      if (accs && accs.length) {
        chosen = w;
        break;
      }
    } catch {
      /* 钱包抛错或超时 → 当作未授权，继续试下一个 */
    }
  }

  state.wallet = chosen || state.wallets[0] || null;
  if (state.wallet) bindWalletEvents(state.wallet.provider);
  renderWallets();
}

/* ------------------------------ 链上调用 ----------------------------- */

let rpcSeq = 0;

/** 只读调用：走公共节点，无需钱包 */
async function publicCall(sig, data = "") {
  const url = PUBLIC_RPC[state.chainId];
  if (!url) throw new Error(`${chainLabel(state.chainId)}: no public RPC configured; connect a wallet and retry`);
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: ++rpcSeq,
      method: "eth_call",
      params: [{ to: state.token, data: sig + data }, "latest"],
    }),
  }).then((r) => r.json());
  if (res.error) throw new Error(res.error.message || "Public RPC returned an error");
  return res.result && res.result !== "0x" ? res.result : "0x0";
}

/** 钱包已连接且链一致时优先走钱包，否则回退公共节点 */
async function ethCall(sig, data = "") {
  if (state.wallet && state.account && state.walletChainId === state.chainId) {
    const res = await rpc("eth_call", [{ to: state.token, data: sig + data }, "latest"]);
    return res && res !== "0x" ? res : "0x0";
  }
  return publicCall(sig, data);
}

/* ------------------------------ 钱包连接 ----------------------------- */

async function connect() {
  try {
    const accounts = await rpc("eth_requestAccounts", []);
    state.account = accounts[0];
    state.walletChainId = parseInt(await rpc("eth_chainId", []), 16);
    $("connectBtn").textContent = state.account.slice(0, 6) + "..." + state.account.slice(-4);
    updateNetworkTag();
    await refresh();
    setMsg(`Connected ${state.wallet ? state.wallet.name : "wallet"}: ${state.account}`, "ok");
  } catch (e) {
    setMsg(e.message || String(e), "err");
  }
}

/* --------------------------- 确保网络一致 --------------------------- */

/**
 * 确保「钱包所在的链」与「合约所在的链」一致。
 *
 * 🔴 为什么必须有这一步：
 *    `wallet_watchAsset` 会把代币加到**钱包当前所在的链**，而不是合约真正所在的链。
 *    刚装好的 MetaMask 默认停在 Ethereum Mainnet，而 LAK 部署在 Sepolia ——
 *    少了这道校验就点「Add LAK to wallet」，加进去的是一个**主网上并不存在的代币**
 *    （显示 0 余额、可能带问号），用户会以为项目有问题。
 *
 * 流程：未连接先连接 → 读链 → 一致就放行 → 不一致请求切换 →
 *      钱包里没有这条链（4902）则先 addEthereumChain → 最后复核一次。
 */
/* 🔴 实现已统一到 assets/js/core/wallet.js（2026-09-18 合并）
 *
 * 为什么必须只有一份：这类「同类检查只做一半」的 bug 极难定位 ——
 * watch() 曾因为漏了网络校验，把代币加到了**钱包当前所在的链**而不是合约所在的链，
 * 用户在 MetaMask 里看到的是一个 0 余额的空代币，只会以为项目坏了。
 * 首页与池页各留一份 = 迟早出现「一处修了、另一处没修」。
 *
 * 原来的 CHAIN_PARAMS 也一并删除 —— 链参数现在只在 core/wallet.js 里定义一份。
 *
 * 这里只做适配：把全局 state 与页面提示接到那个参数的纯函数上。
 * （core/wallet.js 的 ensureChain(provider, chainId, onNote) 自己读链 → 一致就放行 →
 *   不一致请求切换 → 钱包缺链（4902）则先添加 → 最后复核，不一致就抛错。）
 */
async function ensureChain() {
  if (!state.account) await connect();
  if (!state.account) throw new Error("Please connect your wallet first");

  const provider = state.wallet && state.wallet.provider;
  if (!provider) {
    throw new Error(
      state.wallets.length
        ? "Please pick a wallet on the page and try again"
        : "No browser wallet detected. Install MetaMask, OKX Wallet or similar; on mobile, copy the contract address and use “Import token” in your wallet"
    );
  }

  state.walletChainId = await coreEnsureChain(provider, state.chainId, setMsg);
  updateNetworkTag();
}

/* ------------------------------ 加载合约 ----------------------------- */

async function loadToken(addr) {
  const input = (addr || $("tokenInput").value || "").trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(input)) return setMsg("Invalid contract address", "err");

  // 命中官方部署表 → 自动切到它所在的链；手填地址则沿用钱包所在链
  const knownChain = Object.keys(DEPLOYED).find((c) => DEPLOYED[c].toLowerCase() === input.toLowerCase());
  if (knownChain) state.chainId = Number(knownChain);
  else if (state.walletChainId) state.chainId = state.walletChainId;

  try {
    state.token = input;
    state.decimals = Number(decodeUint(await ethCall(SIG.decimals)));
    const [name, symbol, supply] = await Promise.all([
      ethCall(SIG.name).then(decodeString),
      ethCall(SIG.symbol).then(decodeString),
      ethCall(SIG.totalSupply).then(decodeUint),
    ]);
    state.symbol = symbol || "LAK";

    const explorer = EXPLORER[state.chainId];
    $("tokenMeta").innerHTML =
      `Name ${name} (${symbol}) · decimals ${state.decimals} · network ${chainLabel(state.chainId)}` +
      (knownChain ? " · <b>official deployment</b>" : "") +
      `<br>On-chain total supply ${formatUnits(supply, state.decimals, 2)} ${symbol}` +
      (explorer ? ` · <a href="${explorer}/token/${input}" target="_blank" rel="noopener">Explorer ↗</a>` : "");

    localStorage.setItem(STORE_KEY, input);
    updateNetworkTag();
    setMsg(
      knownChain
        ? "Official contract loaded. Read-only data comes from public RPC; connect a wallet to see your balance and send transfers."
        : "Contract loaded",
      "ok"
    );
    await refresh();
  } catch (e) {
    $("tokenMeta").innerHTML = "";
    setMsg("Failed to read contract: " + (e.message || e), "err");
  }
}

async function refresh() {
  if (!state.token) return;
  if (!state.account) {
    $("balance").textContent = "—";
    return;
  }
  try {
    const bal = decodeUint(await ethCall(SIG.balanceOf, pad(state.account)));
    $("balance").textContent = formatUnits(bal, state.decimals) + " " + state.symbol;
  } catch (e) {
    $("balance").textContent = "—";
  }
}

/* ------------------------------ 转账 / 加币 ----------------------------- */

async function send() {
  try {
    if (!state.account) await connect();
    if (!state.account) return setMsg("Please connect your wallet first", "err");
    if (!state.token) return setMsg("Please load a contract address first", "err");
    // 钱包在别的链上时主动请求切换 —— 只丢一句「请先切换」用户容易卡住
    await ensureChain();

    const to = $("toInput").value.trim();
    const amount = $("amountInput").value.trim();
    if (!/^0x[a-fA-F0-9]{40}$/.test(to)) return setMsg("Invalid recipient address", "err");
    if (!amount || Number(amount) <= 0) return setMsg("Please enter a valid amount", "err");

    const value = parseUnits(amount, state.decimals);
    const data = SIG.transfer + pad(to) + toHex(value);
    const tx = await rpc("eth_sendTransaction", [{ from: state.account, to: state.token, data }]);
    setMsg("Transaction submitted: " + tx + ", waiting for confirmation...", "ok");
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      await refresh();
    }
    setMsg("Transfer complete: " + tx, "ok");
  } catch (e) {
    setMsg(e.message || String(e), "err");
  }
}

async function watch() {
  try {
    if (!state.token) return setMsg("Please load a contract address first", "err");
    // 🔴 必须先确保网络一致：wallet_watchAsset 加的永远是「钱包当前所在的链」，
    //    而不是合约真正所在的链。少了这一步，主网钱包会把 LAK 加成一个空代币。
    await ensureChain();
    const added = await rpc("wallet_watchAsset", [
      {
        type: "ERC20",
        options: { address: state.token, symbol: state.symbol, decimals: state.decimals, image: LOGO_URL },
      },
    ]);
    setMsg(added ? `Added to ${state.wallet.name}` : "Cancelled", added ? "ok" : "");
  } catch (e) {
    // 部分钱包不支持 wallet_watchAsset（或用户拒绝）—— 与其只报错，不如给出可手动添加的地址
    setMsg(
      `Auto-add failed (${e.message || e}). Use “Import token” in your wallet manually. Contract: ${state.token}`,
      "err"
    );
  }
}

/* ------------------------------ 数字动画 ----------------------------- */

function animateCount() {
  document.querySelectorAll("[data-count]").forEach((node) => {
    const target = Number(node.dataset.count);
    const start = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - start) / 1200);
      node.textContent = Math.round(target * (1 - Math.pow(1 - p, 3))).toLocaleString("en-US");
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/* ------------------------------- 初始化 ------------------------------ */

$("connectBtn").addEventListener("click", connect);
$("loadBtn").addEventListener("click", () => loadToken());
$("sendBtn").addEventListener("click", send);
$("watchBtn").addEventListener("click", watch);

(async function boot() {
  // 先加载合约：只读走公共 RPC，不受「是否装了钱包 / 钱包是否卡住」影响。
  // ⚠️ 顺序不能反过来 —— 若先 await initWallets()，某个扩展在未解锁时可能一直不返回，
  //    会把链上数据一起卡成空白。钱包探测只影响写入功能（连接 / 转账 / 添加代币）。
  const saved = localStorage.getItem(STORE_KEY);
  const addr = saved || DEPLOYED[DEFAULT_CHAIN_ID];
  if (addr) {
    $("tokenInput").value = addr;
    if (!saved) setMsg("Official contract loaded automatically; on-chain data is visible without a wallet", "ok");
    loadToken(addr);
  }

  await initWallets();
})();

animateCount();
