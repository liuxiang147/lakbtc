/**
 * LAKBTC 官网链上交互
 *
 * - 写入（转账 / 添加代币）：通过浏览器钱包注入的 provider 调用
 *   （MetaMask / OKX Wallet / Rabby / Coinbase Wallet / TokenPocket 等）
 * - 只读（名称 / 精度 / 总供应 / 余额）：优先走钱包；未安装或未连接钱包时，
 *   自动回退到公共 RPC 节点，保证任何访客都能看到真实链上数据。
 * 不依赖任何第三方库。
 *
 * ⚠️ 多钱包共存的两个坑（本文件为此统一走 state.wallet.provider）：
 *   1. OKX Wallet 除了注入 window.ethereum，还提供独立的 window.okxwallet；
 *      多扩展共存时它不一定出现在 window.ethereum.providers 数组里，必须单独收集。
 *   2. 多个扩展会互相抢注 window.ethereum —— 直接读它会出现"点按钮却是另一个钱包弹窗"。
 *      故检测到 2 个以上钱包时，由用户显式切换，而不是猜。
 */

const $ = (id) => document.getElementById(id);
const STORE_KEY = "lak:token:v2"; // 版本后缀：官方合约地址变更后，旧的本地缓存自动作废
const LOGO_URL = new URL("/assets/img/lak-logo.svg", location.origin).href;

const NETWORKS = {
  1: "Ethereum 主网",
  11155111: "Sepolia 测试网",
  17000: "Holesky 测试网",
  56: "BNB Chain",
  97: "BSC 测试网",
  137: "Polygon",
  8453: "Base",
  42161: "Arbitrum One",
  31337: "本地 Hardhat 链",
};

/* ------------------- 官方部署 / 区块浏览器 / 只读节点 ------------------- */

// 官方已部署合约：chainId -> 地址（每多一条链的部署，在这里登记一行）
const DEPLOYED = {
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

// 页面默认展示的链（当前官方部署在 Sepolia 测试网）
const DEFAULT_CHAIN_ID = 11155111;

/* ------------------------- 浏览器钱包识别 ------------------------- */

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
  return "浏览器钱包";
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
        ? "请在页面上选择一个钱包后再试"
        : "未检测到浏览器钱包 —— 可安装 MetaMask / OKX Wallet 等扩展；手机钱包请复制合约地址手动「导入代币」"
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
    node.textContent = `未连接 · 只读 ${chainLabel(state.chainId)}` + (walletName ? ` · ${walletName}` : "");
    return;
  }
  node.textContent =
    state.walletChainId === state.chainId
      ? `${chainLabel(state.walletChainId)}${walletName ? " · " + walletName : ""}`
      : `钱包在 ${chainLabel(state.walletChainId)} · 合约在 ${chainLabel(state.chainId)}`;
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
      : "连接钱包";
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
      "未检测到浏览器钱包 —— 可安装 MetaMask、OKX Wallet 等扩展；手机钱包请复制上方合约地址手动「导入代币」。";
    btn.textContent = "添加 LAK 到钱包";
    return;
  }

  const active = state.wallet || state.wallets[0];
  btn.textContent = `添加 LAK 到 ${active.name}`;

  const others = state.wallets.filter((w) => w !== active);
  slot.innerHTML = others.length
    ? `已选用 <b>${esc(active.name)}</b>，可切换：` +
      others
        .map(
          (w) =>
            `<button type="button" class="btn btn-ghost wallet-pick" data-w="${esc(w.name)}"` +
            ` style="padding:2px 10px;font-size:12.5px;margin:4px 4px 0 0">${esc(w.name)}</button>`
        )
        .join("")
    : `已检测到 <b>${esc(active.name)}</b>`;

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
  $("connectBtn").textContent = "连接钱包";
  bindWalletEvents(w.provider);
  renderWallets();
  updateNetworkTag();
  await refresh();
  setMsg(`已切换到 ${w.name}，请重新点击「连接钱包」`, "ok");
}

/**
 * ⚠️ 给钱包请求加超时。
 *    某些扩展在「未解锁 / 未初始化」时既不返回结果也不抛错 —— 裸 await 会把调用方永久挂住。
 *    这里每个钱包最多等 1.2 秒，超时按「未授权」处理。
 */
const withTimeout = (promise, ms, label) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} 超时`)), ms)),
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
  if (!url) throw new Error(`${chainLabel(state.chainId)} 未配置公共读节点，请连接钱包后重试`);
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
  if (res.error) throw new Error(res.error.message || "公共节点返回错误");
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
    setMsg(`已连接 ${state.wallet ? state.wallet.name : "钱包"}：${state.account}`, "ok");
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
 *    刚装好的 MetaMask 默认停在 Ethereum 主网，而 LAK 部署在 Sepolia ——
 *    少了这道校验就点「添加 LAK 到钱包」，加进去的是一个**主网上并不存在的代币**
 *    （显示 0 余额、可能带问号），用户会以为项目有问题。
 *
 * 流程：未连接先连接 → 读链 → 一致就放行 → 不一致请求切换 →
 *      钱包里没有这条链（4902）则先 addEthereumChain → 最后复核一次。
 */
const CHAIN_PARAMS = {
  11155111: {
    chainId: "0xaa36a7",
    chainName: "Sepolia 测试网",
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

async function ensureChain() {
  if (!state.account) await connect();
  if (!state.account) throw new Error("请先连接钱包");

  state.walletChainId = parseInt(await rpc("eth_chainId", []), 16);
  if (state.walletChainId === state.chainId) return;

  const target = chainLabel(state.chainId);
  setMsg(`钱包当前在 ${chainLabel(state.walletChainId)}，正在请求切换到 ${target}…`);

  try {
    await rpc("wallet_switchEthereumChain", [{ chainId: "0x" + state.chainId.toString(16) }]);
  } catch (e) {
    // 4902 = 钱包里没有这条链，需要先添加
    const missing = e?.code === 4902 || /4902|Unrecognized chain|not added/i.test(e?.message || "");
    const params = CHAIN_PARAMS[state.chainId];
    if (missing && params) await rpc("wallet_addEthereumChain", [params]);
    else if (missing) throw new Error(`${target} 不在你的钱包里，请先手动添加该网络`);
    else throw e;
  }

  state.walletChainId = parseInt(await rpc("eth_chainId", []), 16);
  updateNetworkTag();
  if (state.walletChainId !== state.chainId) {
    throw new Error(`钱包仍不在 ${target}，请手动切换网络后重试`);
  }
}

/* ------------------------------ 加载合约 ----------------------------- */

async function loadToken(addr) {
  const input = (addr || $("tokenInput").value || "").trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(input)) return setMsg("合约地址格式不正确", "err");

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
      `名称 ${name} (${symbol}) · 精度 ${state.decimals} · 网络 ${chainLabel(state.chainId)}` +
      (knownChain ? " · <b>官方部署</b>" : "") +
      `<br>链上总供应 ${formatUnits(supply, state.decimals, 2)} ${symbol}` +
      (explorer ? ` · <a href="${explorer}/token/${input}" target="_blank" rel="noopener">区块浏览器 ↗</a>` : "");

    localStorage.setItem(STORE_KEY, input);
    updateNetworkTag();
    setMsg(
      knownChain
        ? "已载入官方合约。只读数据来自公共节点；连接钱包后可查询个人余额并发起转账。"
        : "合约加载成功",
      "ok"
    );
    await refresh();
  } catch (e) {
    $("tokenMeta").innerHTML = "";
    setMsg("读取合约失败：" + (e.message || e), "err");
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
    if (!state.account) return setMsg("请先连接钱包", "err");
    if (!state.token) return setMsg("请先加载合约地址", "err");
    // 钱包在别的链上时主动请求切换 —— 只丢一句「请先切换」用户容易卡住
    await ensureChain();

    const to = $("toInput").value.trim();
    const amount = $("amountInput").value.trim();
    if (!/^0x[a-fA-F0-9]{40}$/.test(to)) return setMsg("收款地址格式不正确", "err");
    if (!amount || Number(amount) <= 0) return setMsg("请输入正确的转账数量", "err");

    const value = parseUnits(amount, state.decimals);
    const data = SIG.transfer + pad(to) + toHex(value);
    const tx = await rpc("eth_sendTransaction", [{ from: state.account, to: state.token, data }]);
    setMsg("交易已提交：" + tx + "，等待确认...", "ok");
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      await refresh();
    }
    setMsg("转账完成：" + tx, "ok");
  } catch (e) {
    setMsg(e.message || String(e), "err");
  }
}

async function watch() {
  try {
    if (!state.token) return setMsg("请先加载合约地址", "err");
    // 🔴 必须先确保网络一致：wallet_watchAsset 加的永远是「钱包当前所在的链」，
    //    而不是合约真正所在的链。少了这一步，主网钱包会把 LAK 加成一个空代币。
    await ensureChain();
    const added = await rpc("wallet_watchAsset", [
      {
        type: "ERC20",
        options: { address: state.token, symbol: state.symbol, decimals: state.decimals, image: LOGO_URL },
      },
    ]);
    setMsg(added ? `已添加到 ${state.wallet.name}` : "已取消", added ? "ok" : "");
  } catch (e) {
    // 部分钱包不支持 wallet_watchAsset（或用户拒绝）—— 与其只报错，不如给出可手动添加的地址
    setMsg(
      `自动添加失败（${e.message || e}）。可在钱包里手动「导入代币」，合约地址：${state.token}`,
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
    if (!saved) setMsg("已自动载入官方合约，无需连接钱包即可查看链上数据", "ok");
    loadToken(addr);
  }

  await initWallets();
})();

animateCount();
