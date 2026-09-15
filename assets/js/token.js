/**
 * LAKBTC 官网链上交互
 * 不依赖任何第三方库：直接通过 window.ethereum 调用以太坊 JSON-RPC。
 */

const $ = (id) => document.getElementById(id);
const STORE_KEY = "lak:token";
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

async function ethCall(token, sig, data = "") {
  const res = await rpc("eth_call", [{ to: token, data: sig + data }, "latest"]);
  return res && res !== "0x" ? res : "0x0";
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

const state = { token: "", decimals: 18, symbol: "LAK", account: "", chainId: null };

function setMsg(text, kind = "") {
  const node = $("msg");
  node.textContent = text || "";
  node.className = "msg " + kind;
}

/* ------------------------------ 钱包连接 ----------------------------- */

async function connect() {
  try {
    const accounts = await rpc("eth_requestAccounts", []);
    state.account = accounts[0];
    state.chainId = parseInt(await rpc("eth_chainId", []), 16);
    $("connectBtn").textContent = state.account.slice(0, 6) + "..." + state.account.slice(-4);
    $("networkTag").textContent = NETWORKS[state.chainId] || `Chain ${state.chainId}`;
    await refresh();
  } catch (e) {
    setMsg(e.message || String(e), "err");
  }
}

async function loadToken() {
  const addr = $("tokenInput").value.trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(addr)) return setMsg("合约地址格式不正确", "err");
  try {
    state.token = addr;
    state.decimals = Number(decodeUint(await ethCall(addr, SIG.decimals)));
    const [name, symbol, supply] = await Promise.all([
      ethCall(addr, SIG.name).then(decodeString),
      ethCall(addr, SIG.symbol).then(decodeString),
      ethCall(addr, SIG.totalSupply).then(decodeUint),
    ]);
    state.symbol = symbol || "LAK";
    $("tokenMeta").innerHTML =
      `名称 ${name} (${symbol}) · 精度 ${state.decimals}<br>总供应 ${formatUnits(supply, state.decimals, 2)} ${symbol}`;
    localStorage.setItem(STORE_KEY, addr);
    setMsg("合约加载成功", "ok");
    await refresh();
  } catch (e) {
    setMsg("读取合约失败：" + (e.message || e), "err");
  }
}

async function refresh() {
  if (!state.token || !state.account) return;
  try {
    const bal = decodeUint(await ethCall(state.token, SIG.balanceOf, pad(state.account)));
    $("balance").textContent = formatUnits(bal, state.decimals) + " " + state.symbol;
  } catch (e) {
    $("balance").textContent = "—";
  }
}

async function send() {
  try {
    if (!state.account) await connect();
    if (!state.token) return setMsg("请先加载合约地址", "err");

    const to = $("toInput").value.trim();
    const amount = $("amountInput").value.trim();
    if (!/^0x[a-fA-F0-9]{40}$/.test(to)) return setMsg("收款地址格式不正确", "err");
    if (!amount || Number(amount) <= 0) return setMsg("请输入正确的转账数量", "err");

    const value = parseUnits(amount, state.decimals);
    const data = SIG.transfer + pad(to) + toHex(value);
    const tx = await rpc("eth_sendTransaction", [
      { from: state.account, to: state.token, data },
    ]);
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
$("loadBtn").addEventListener("click", loadToken);
$("sendBtn").addEventListener("click", send);
$("watchBtn").addEventListener("click", watch);

const saved = localStorage.getItem(STORE_KEY);
if (saved) {
  $("tokenInput").value = saved;
  loadToken();
}
if (window.ethereum) {
  window.ethereum.on?.("accountsChanged", (accs) => {
    state.account = accs[0] || "";
    $("connectBtn").textContent = state.account ? state.account.slice(0, 6) + "..." + state.account.slice(-4) : "连接钱包";
    refresh();
  });
  window.ethereum.on?.("chainChanged", () => location.reload());
}
animateCount();
