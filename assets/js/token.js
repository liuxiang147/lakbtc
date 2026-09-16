/**
 * LAKBTC 官网链上交互
 *
 * - 写入（转账 / 添加代币）：通过 window.ethereum 调用（MetaMask 等）
 * - 只读（名称 / 精度 / 总供应 / 余额）：优先走钱包；未安装或未连接钱包时，
 *   自动回退到公共 RPC 节点，保证任何访客都能看到真实链上数据。
 * 不依赖任何第三方库。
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

async function rpc(method, params) {
  if (!window.ethereum) throw new Error("未检测到钱包，请先安装 MetaMask");
  return window.ethereum.request({ method, params });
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
};

const chainLabel = (id) => NETWORKS[id] || `Chain ${id}`;

function setMsg(text, kind = "") {
  const node = $("msg");
  node.textContent = text || "";
  node.className = "msg " + kind;
}

function updateNetworkTag() {
  const node = $("networkTag");
  if (!state.walletChainId) {
    node.textContent = `未连接 · 只读 ${chainLabel(state.chainId)}`;
    return;
  }
  node.textContent =
    state.walletChainId === state.chainId
      ? chainLabel(state.walletChainId)
      : `钱包在 ${chainLabel(state.walletChainId)} · 合约在 ${chainLabel(state.chainId)}`;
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
  if (window.ethereum && state.account && state.walletChainId === state.chainId) {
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
  } catch (e) {
    setMsg(e.message || String(e), "err");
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
    if (state.walletChainId !== state.chainId) {
      return setMsg(
        `钱包当前在 ${chainLabel(state.walletChainId)}，请先切换到 ${chainLabel(state.chainId)} 再转账`,
        "err"
      );
    }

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
    if (!state.account) await connect();
    if (!state.token) return setMsg("请先加载合约地址", "err");
    const added = await rpc("wallet_watchAsset", [
      {
        type: "ERC20",
        options: { address: state.token, symbol: state.symbol, decimals: state.decimals, image: LOGO_URL },
      },
    ]);
    setMsg(added ? "已添加到钱包" : "已取消", added ? "ok" : "");
  } catch (e) {
    setMsg(e.message || String(e), "err");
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

(function boot() {
  const saved = localStorage.getItem(STORE_KEY);
  const addr = saved || DEPLOYED[DEFAULT_CHAIN_ID];
  if (!addr) return;
  $("tokenInput").value = addr;
  if (!saved) setMsg("已自动载入官方合约，无需连接钱包即可查看链上数据", "ok");
  loadToken(addr);
})();

if (window.ethereum) {
  window.ethereum.on?.("accountsChanged", (accs) => {
    state.account = accs[0] || "";
    $("connectBtn").textContent = state.account
      ? state.account.slice(0, 6) + "..." + state.account.slice(-4)
      : "连接钱包";
    updateNetworkTag();
    refresh();
  });
  window.ethereum.on?.("chainChanged", () => location.reload());
}

animateCount();
