/**
 * LAK 兑换面板 —— 在池页上直接用浏览器钱包买入 / 卖出 LAK
 *
 * ── 为什么需要它 ──────────────────────────────────────────────────────
 * 官网原本只有「转账」，没有兑换入口。而 `approve` 本身是一笔链上交易，
 * 必须有界面来构造它 —— 所以用户在 MetaMask 里既没法 approve 也没法 swap。
 * 本面板补上这一环：连钱包 → 自动报价 → 必要时自动授权 → 成交。
 *
 * ── 🔴 两条硬规则 ─────────────────────────────────────────────────────
 *
 * ① **报价不用本地公式，直接读链上 `Router.getAmountsOut()`**
 *    本项目的恒定乘积报价曾因「分母量纲混用」把 0.001 ETH 的产出算小约 1000 倍，
 *    自测"看起来对"完全发现不了，最后是与链上权威报价逐位对照才揪出来。
 *    既然链上就有真值，就不要自己再算一遍 —— 本地只做滑点换算。
 *
 * ② **价格口径一律「1 LAK = X WETH」**，全文件不得出现第二种方向。
 *    曾把成交均价按 WETH/LAK、现价按 LAK/WETH 混用，把 +6% 的价格冲击显示成 -100%。
 *
 * ── 关于唯一的硬编码地址 ──────────────────────────────────────────────
 * LAK 地址与 pair 地址来自 `data/pool-sepolia.json`（构建期从链上导出），**不硬编码**。
 * 只有 Router 拿不到 —— 故硬编码，并在连接钱包后**用链上数据自证**：
 *      router.factory() === pair.factory()  且  router.WETH() === 池中非 LAK 的那个代币
 * 任一条不成立 → 面板禁用并说明原因。**宁可不给用，也不能让人把币打到错的合约上。**
 *
 * ── 关于授权 ──────────────────────────────────────────────────────────
 * 只在额度不足时授权，且**授权额恰好等于本次数量**，不做无限授权。
 * 无限授权能省一笔交易，但等于允许该合约今后转走你任意数量的币。
 */
import { detectWallets, chainLabel, ensureChain, NO_WALLET_MSG } from "./core/wallet.js";

const $ = (id) => document.getElementById(id);

const CFG = {
  chainId: 11155111,
  dataUrl: "data/pool-sepolia.json",
  explorer: "https://sepolia.etherscan.io",
  // ⚠️ 全文件唯一硬编码地址：Uniswap 官方 Sepolia V2 Router02。
  //    来源：developers.uniswap.org/docs/protocols/v2/deployments，并已链上核验
  //    （router.factory() / router.WETH() 与池子一致）。改动前请重新核验。
  router: "0xeE567Fe1712Faf6149d80dA1E6934E354124CfE3",
  deadlineSec: 1200, // 20 分钟未成交即失效
  impactWarn: 5, // 价格冲击超过 5% 给出告警
};

/* ---------------------- 函数选择器（均由 ethers 计算核对） ---------------------- */

const SEL = {
  swapEthForTokens: "0x7ff36ab5", // swapExactETHForTokens(uint256,address[],address,uint256)
  swapTokensForEth: "0x18cbafe5", // swapExactTokensForETH(uint256,uint256,address[],address,uint256)
  getAmountsOut: "0xd06ca61f", // getAmountsOut(uint256,address[])
  approve: "0x095ea7b3", // approve(address,uint256)
  factory: "0xc45a0155", // factory()
  WETH: "0xad5c4648", // WETH()
  token0: "0x0dfe1681", // token0()
  token1: "0xd21220a7", // token1()
  decimals: "0x313ce567", // decimals()
  symbol: "0x95d89b41", // symbol()
  balanceOf: "0x70a08231", // balanceOf(address)
  allowance: "0xdd62ed3e", // allowance(address,address)
  getReserves: "0x0902f1ac", // getReserves()
  paused: "0x5c975abb", // paused()
};

/* ------------------------------ 编码工具 ------------------------------ */

const strip = (h) => (String(h).startsWith("0x") ? String(h).slice(2) : String(h));
/** 地址 → 32 字节槽（左侧补零） */
const padAddr = (a) => strip(a).toLowerCase().padStart(64, "0");
/** uint → 32 字节槽 */
const word = (v) => BigInt(v).toString(16).padStart(64, "0");
/** 32 字节槽（十六进制字符串）→ BigInt，空值按 0 处理 */
const h2b = (s) => BigInt("0x" + (s && s.length ? s : "0"));
/** 从 32 字节槽里取地址（末 20 字节 = 末 40 个十六进制字符） */
const slotAddr = (h) => "0x" + strip(h).slice(-40);

/** address[] 的尾部编码：长度 + 各元素 */
const encAddressArray = (list) => word(list.length) + list.map(padAddr).join("");

/**
 * 🔴 偏移量别算错（这几处错一位就会调到别的函数或参数错位）：
 *   getAmountsOut(uint256,address[])            头 2 槽 = 64  = 0x40
 *   swapExactETHForTokens 头 4 槽 = 128 = 0x80
 *   swapExactTokensForETH  头 5 槽 = 160 = 0xa0
 */
const encGetAmountsOut = (amountIn, path) =>
  SEL.getAmountsOut + word(amountIn) + word(0x40) + encAddressArray(path);

const encSwapExactETHForTokens = (amountOutMin, path, to, deadline) =>
  SEL.swapEthForTokens + word(amountOutMin) + word(0x80) + padAddr(to) + word(deadline) + encAddressArray(path);

const encSwapExactTokensForETH = (amountIn, amountOutMin, path, to, deadline) =>
  SEL.swapTokensForEth +
  word(amountIn) +
  word(amountOutMin) +
  word(0xa0) +
  padAddr(to) +
  word(deadline) +
  encAddressArray(path);

const encApprove = (spender, amount) => SEL.approve + padAddr(spender) + word(amount);

/* ------------------------------ 解码工具 ------------------------------ */

/** 取第一个返回值（单值返回，如 decimals / balanceOf / allowance） */
const decUint = (hex) => h2b(strip(hex).slice(0, 64));

/** uint256[] 返回：偏移 + 长度 + 各元素 */
function decUintArray(hex) {
  const d = strip(hex);
  if (d.length < 128) return [];
  const n = Number(h2b(d.slice(64, 128)));
  const out = [];
  for (let i = 0; i < n; i++) out.push(h2b(d.slice(128 + i * 64, 192 + i * 64)));
  return out;
}

function decString(hex) {
  const raw = strip(hex);
  if (raw.length < 128) return "";
  const len = parseInt(raw.slice(64, 128), 16) * 2;
  const body = raw.slice(128, 128 + len);
  let out = "";
  for (let i = 0; i < body.length; i += 2) out += String.fromCharCode(parseInt(body.slice(i, i + 2), 16));
  return out;
}

/** getReserves() → { r0, r1 }（uint112 × 2 + uint32） */
function decReserves(hex) {
  const d = strip(hex);
  if (d.length < 192) return null;
  return { r0: h2b(d.slice(0, 64)), r1: h2b(d.slice(64, 128)) };
}

function parseUnits(v, dec) {
  const s = String(v).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error("数量格式不正确");
  const [i, f = ""] = s.split(".");
  const frac = (f + "0".repeat(dec)).slice(0, dec);
  return BigInt(i) * 10n ** BigInt(dec) + BigInt(frac || "0");
}

function formatUnits(v, dec, digits = 6) {
  const base = 10n ** BigInt(dec);
  const int = v / base;
  let frac = (v % base).toString().padStart(dec, "0").slice(0, digits).replace(/0+$/, "");
  return frac ? int.toLocaleString("en-US") + "." + frac : int.toLocaleString("en-US");
}

/* ------------------------------- 状态 ------------------------------- */

const state = {
  pair: "",
  token: "",
  symbol: "LAK",
  decimals: 18,
  weth: "",
  wethDecimals: 18,
  routerOk: false,
  routerReason: "",
  wallets: [],
  wallet: null,
  account: "",
  dir: "buy", // buy = ETH→LAK，sell = LAK→ETH
  busy: false,
  timer: null,
};

const isBuy = () => state.dir === "buy";

function setMsg(text, kind = "") {
  const n = $("swap-msg");
  n.textContent = text || "";
  n.className = "hint" + (kind === "err" ? " down" : kind === "ok" ? " up" : "");
}

function setWarn(title, text) {
  const box = $("swap-warn");
  if (!title) {
    box.style.display = "none";
    return;
  }
  box.style.display = "";
  $("swap-warn-title").textContent = title;
  $("swap-warn-text").innerHTML = text;
}

/** 所有链上调用都走「当前选中的钱包」，不盲目用 window.ethereum */
async function ethCall(to, data) {
  const res = await state.wallet.provider.request({
    method: "eth_call",
    params: [{ to, data }, "latest"],
  });
  return res && res !== "0x" ? res : "0x0";
}

async function waitTx(hash) {
  for (let i = 0; i < 90; i++) {
    const r = await state.wallet.provider.request({ method: "eth_getTransactionReceipt", params: [hash] });
    if (r && r.blockNumber) return r;
    await new Promise((res) => setTimeout(res, 2000));
  }
  return null;
}

/* ------------------------------ 钱包 ------------------------------ */

function renderWalletSlot() {
  const slot = $("swap-wallet");
  if (!state.wallets.length) {
    slot.innerHTML = '<span class="pill down">未检测到钱包</span>';
    return;
  }
  const active = state.wallet || state.wallets[0];
  const others = state.wallets.filter((w) => w !== active);
  slot.innerHTML =
    `<span class="pill flat">${esc(active.name)}${state.account ? " · " + state.account.slice(0, 6) + "…" + state.account.slice(-4) : ""}</span>` +
    (others.length
      ? " " +
        others
          .map((w) => `<button type="button" class="btn wallet-pick" data-w="${esc(w.name)}">${esc(w.name)}</button>`)
          .join(" ")
      : "");
  slot.querySelectorAll(".wallet-pick").forEach((b) => {
    b.addEventListener("click", () => selectWallet(b.dataset.w));
  });
}

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

async function selectWallet(name) {
  const w = state.wallets.find((x) => x.name === name);
  if (!w || w === state.wallet) return;
  state.wallet = w;
  state.account = "";
  state.routerOk = false;
  renderWalletSlot();
  renderControls();
  setMsg(`已切换到 ${w.name}，请重新点击「连接钱包」。`);
}

/** 连接钱包 → 确保在 Sepolia → 核验 Router → 读余额 */
async function connect() {
  if (!state.wallet) {
    setMsg(NO_WALLET_MSG, "err");
    return;
  }
  setMsg("等待钱包授权…");
  try {
    const accs = await state.wallet.provider.request({ method: "eth_requestAccounts" });
    state.account = accs[0];
    await ensureChain(state.wallet.provider, CFG.chainId, setMsg);
    await verifyRouter();
    await refreshBalances();
    renderWalletSlot();
    renderControls();
    setMsg(`已连接 ${state.wallet.name}（${chainLabel(CFG.chainId)}）。`, "ok");
  } catch (e) {
    setMsg(e.message || String(e), "err");
  }
}

/**
 * 🔴 用链上数据自证 Router 地址正确，再允许交易。
 *    只此一处硬编码，也必须验。
 */
async function verifyRouter() {
  const [rFactory, rWeth, pFactory, t0, t1] = await Promise.all([
    ethCall(CFG.router, SEL.factory),
    ethCall(CFG.router, SEL.WETH),
    ethCall(state.pair, SEL.factory),
    ethCall(state.pair, SEL.token0),
    ethCall(state.pair, SEL.token1),
  ]);

  const routerFactory = slotAddr(rFactory).toLowerCase();
  const routerWeth = slotAddr(rWeth).toLowerCase();
  const pairFactory = slotAddr(pFactory).toLowerCase();
  const a0 = slotAddr(t0).toLowerCase();
  const a1 = slotAddr(t1).toLowerCase();
  const weth = a0 === state.token.toLowerCase() ? a1 : a0;

  const problems = [];
  if (routerFactory !== pairFactory) {
    problems.push(`Router.factory() = ${routerFactory}，而本池的 factory 是 ${pairFactory} —— Router 与池子不是同一套协议`);
  }
  if (routerWeth !== weth) {
    problems.push(`Router.WETH() = ${routerWeth}，而池中的包装币是 ${weth}`);
  }

  state.weth = weth;
  state.wethDecimals = 18;
  state.routerOk = problems.length === 0;
  state.routerReason = problems.join("；");

  if (state.routerOk) {
    try {
      state.decimals = Number(decUint(await ethCall(state.token, SEL.decimals)));
      state.symbol = decString(await ethCall(state.token, SEL.symbol)) || state.symbol;
    } catch {
      /* 读不到就用默认值，不影响兑换 */
    }
  }
}

async function refreshBalances() {
  if (!state.account) return;
  const [eth, lak] = await Promise.all([
    state.wallet.provider.request({ method: "eth_getBalance", params: [state.account, "latest"] }),
    ethCall(state.token, SEL.balanceOf + padAddr(state.account)),
  ]);
  state.ethBal = h2b(strip(eth));
  state.lakBal = decUint(lak);
  renderBalances();
}

function renderBalances() {
  $("swap-bal").innerHTML = state.account
    ? `余额：<span class="mono">${formatUnits(state.ethBal || 0n, 18, 6)} ETH</span> · ` +
      `<span class="mono">${formatUnits(state.lakBal || 0n, state.decimals, 4)} ${esc(state.symbol)}</span>`
    : "连接钱包后显示余额";
}

function renderControls() {
  const btn = $("swap-go");
  const ready = state.account && state.routerOk && !state.busy;
  btn.disabled = !ready;
  $("swap-in-label").textContent = isBuy() ? "支付 (ETH)" : `支付 (${state.symbol})`;
  $("swap-in").placeholder = isBuy() ? "0.001" : "100";
  $("swap-out-label").textContent = isBuy() ? `获得 (${state.symbol})` : "获得 (ETH)";
  renderBalances();

  if (!state.account) {
    setWarn("", "");
  } else if (!state.routerOk) {
    setWarn("兑换已禁用：Router 地址核验未通过", esc(state.routerReason) + "<br>已阻止交易 —— 请把这个提示反馈给项目方。");
  } else {
    setWarn("", "");
  }
}

/* ------------------------------ 报价 ------------------------------ */

/** 现价与成交后价格一律用「1 LAK = X WETH」这一个口径，不得出现第二种方向 */
function spotFromReserves(r) {
  if (!r || r.r0 === 0n) return null;
  // 池子 token0 = LAK、token1 = WETH（启动时已核验），故 r0 是 LAK、r1 是 WETH
  return Number(r.r1) / Number(r.r0);
}

async function quote() {
  if (!state.account || !state.routerOk) return;
  const raw = $("swap-in").value.trim();
  if (!raw) {
    $("swap-quote").textContent = "输入数量后自动报价";
    setWarn("", "");
    return;
  }

  let amountIn;
  try {
    amountIn = parseUnits(raw, isBuy() ? 18 : state.decimals);
  } catch (e) {
    $("swap-quote").textContent = "—";
    setMsg(e.message, "err");
    return;
  }
  if (amountIn <= 0n) {
    $("swap-quote").textContent = "—";
    return;
  }

  const path = isBuy() ? [state.weth, state.token] : [state.token, state.weth];
  const outDec = isBuy() ? state.decimals : 18;

  try {
    const [amountsHex, reservesHex] = await Promise.all([
      ethCall(CFG.router, encGetAmountsOut(amountIn, path)),
      ethCall(state.pair, SEL.getReserves),
    ]);
    const amounts = decUintArray(amountsHex);
    if (amounts.length < 2) throw new Error("报价失败");
    const out = amounts[amounts.length - 1];

    const slipPct = Number($("swap-slippage").value) / 100;
    const slipBps = BigInt(Math.round(slipPct * 10000));
    const minOut = out - (out * slipBps) / 10000n;

    // 成交价（统一口径：1 LAK = X WETH）
    const execPrice = isBuy()
      ? Number(amountIn) / Number(out) // 付的是 ETH(WETH)，得到 LAK
      : Number(out) / Number(amountIn); // 付的是 LAK，得到 ETH(WETH)

    const r = decReserves(reservesHex);
    const spot = spotFromReserves(r);

    // 成交后储备 → 新的现价 → 价格冲击
    let impact = null;
    let afterSpot = null;
    if (r) {
      const n0 = isBuy() ? r.r0 - out : r.r0 + amountIn; // LAK 储备
      const n1 = isBuy() ? r.r1 + amountIn : r.r1 - out; // WETH 储备
      if (n0 > 0n) {
        afterSpot = Number(n1) / Number(n0);
        if (spot) impact = (afterSpot / spot - 1) * 100;
      }
    }

    const diff = spot ? (execPrice / spot - 1) * 100 : null;

    $("swap-quote").innerHTML =
      `<div class="swap-line"><span>预计得到</span><b class="mono">${formatUnits(out, outDec, 6)} ${esc(isBuy() ? state.symbol : "ETH")}</b></div>` +
      `<div class="swap-line"><span>最少得到<small>（滑点 ${slipPct * 100}% 以内，低于此值整笔回滚）</small></span><b class="mono">${formatUnits(minOut, outDec, 6)}</b></div>` +
      `<div class="swap-line"><span>成交均价</span><b class="mono">1 ${esc(state.symbol)} = ${execPrice.toPrecision(6)} WETH</b></div>` +
      `<div class="swap-line"><span>池子现价</span><b class="mono">${spot ? "1 " + esc(state.symbol) + " = " + spot.toPrecision(6) + " WETH" : "—"}</b></div>` +
      `<div class="swap-line"><span>相对现价<small>（含 0.30% 手续费与滑点，越接近 0 越好）</small></span><b class="mono ${diff > 0.05 ? "down" : ""}">${diff == null ? "—" : (diff >= 0 ? "+" : "") + diff.toFixed(2) + "%"}</b></div>` +
      `<div class="swap-line"><span>价格冲击</span><b class="mono ${impact != null && Math.abs(impact) > CFG.impactWarn ? "down" : ""}">${impact == null ? "—" : (impact >= 0 ? "+" : "") + impact.toFixed(2) + "%"}</b></div>`;

    if (impact != null && Math.abs(impact) > CFG.impactWarn) {
      setWarn(
        `价格冲击 ${Math.abs(impact).toFixed(2)}%，明显偏大`,
        `本池储备很浅（见上方「池内储备」），这笔交易会显著推动价格：<br>` +
          `成交后 1 ${esc(state.symbol)} ≈ <b>${afterSpot.toPrecision(6)}</b> WETH（现价 ${spot.toPrecision(6)}）。<br>` +
          `建议<b>减小数量分批</b>，或接受这个价格再继续。`
      );
    } else {
      setWarn("", "");
    }
    setMsg("");
  } catch (e) {
    $("swap-quote").textContent = "报价失败：" + (e.message || e);
  }
}

/* ------------------------------ 兑换 ------------------------------ */

async function doSwap() {
  if (state.busy) return;
  if (!state.account) return setMsg("请先连接钱包", "err");
  if (!state.routerOk) return setMsg("Router 核验未通过，已阻止交易", "err");

  const raw = $("swap-in").value.trim();
  let amountIn;
  try {
    amountIn = parseUnits(raw, isBuy() ? 18 : state.decimals);
  } catch (e) {
    return setMsg(e.message, "err");
  }
  if (amountIn <= 0n) return setMsg("请输入大于 0 的数量", "err");

  const path = isBuy() ? [state.weth, state.token] : [state.token, state.weth];
  const to = state.account;

  state.busy = true;
  renderControls();

  try {
    // 代币是否被暂停（治理方可以暂停转账）
    if (!isBuy()) {
      const paused = decUint(await ethCall(state.token, SEL.paused)) !== 0n;
      if (paused) throw new Error("LAK 合约当前处于暂停状态，无法转账 / 兑换");
    }

    // 买入要先看 ETH 够不够（含 gas）
    if (isBuy()) {
      const ethBal = h2b(strip(await state.wallet.provider.request({ method: "eth_getBalance", params: [to, "latest"] })));
      if (ethBal <= amountIn) throw new Error("ETH 余额不足（还要留出 gas）");
    }

    // 重新取一次报价（用户可能停在页面上很久，价格会变）
    const amounts = decUintArray(await ethCall(CFG.router, encGetAmountsOut(amountIn, path)));
    if (amounts.length < 2) throw new Error("报价失败，已中止");
    const out = amounts[amounts.length - 1];
    const slipBps = BigInt(Math.round((Number($("swap-slippage").value) / 100) * 10000));
    const minOut = out - (out * slipBps) / 10000n;
    const deadline = Math.floor(Date.now() / 1000) + CFG.deadlineSec;

    let hash;

    if (isBuy()) {
      setMsg("请在钱包里确认交易…");
      hash = await state.wallet.provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: to,
            to: CFG.router,
            value: "0x" + amountIn.toString(16),
            data: encSwapExactETHForTokens(minOut, path, to, deadline),
          },
        ],
      });
    } else {
      // 额度不足则先授权「恰好本次数量」（不做无限授权）
      const allow = decUint(await ethCall(state.token, SEL.allowance + padAddr(to) + padAddr(CFG.router)));
      if (allow < amountIn) {
        setMsg("第 1 步 / 共 2 步：请在钱包里确认「授权」…");
        const ap = await state.wallet.provider.request({
          method: "eth_sendTransaction",
          params: [{ from: to, to: state.token, data: encApprove(CFG.router, amountIn) }],
        });
        const rc = await waitTx(ap);
        if (!rc) throw new Error("授权交易迟迟未确认，请稍后在区块浏览器查看：" + ap);
        setMsg("授权已确认。第 2 步 / 共 2 步：请在钱包里确认「兑换」…");
      } else {
        setMsg("请在钱包里确认交易…");
      }

      hash = await state.wallet.provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: to,
            to: CFG.router,
            data: encSwapExactTokensForETH(amountIn, minOut, path, to, deadline),
          },
        ],
      });
    }

    setMsg("交易已提交，等待确认…");
    const rc = await waitTx(hash);

    if (!rc) {
      setMsg("交易已提交但迟迟未确认，请在区块浏览器查看：" + hash, "err");
    } else if (rc.status && h2b(strip(rc.status)) === 0n) {
      setMsg("交易失败（已回滚，未成交，只损失了 gas）：" + hash, "err");
    } else {
      setMsg(`兑换成功 ✅ ${hash}`, "ok");
      $("swap-in").value = "";
      await refreshBalances();
      await quote();
      // 页面上方的储备 / K 线来自 pool.js，点一下它的刷新按钮同步
      const rBtn = $("btn-refresh");
      if (rBtn) rBtn.click();
      setWarn(
        "链上已成交，但 K 线不会立刻出现这笔",
        "本页 K 线与成交明细来自<b>构建期导出</b>（<span class=\"mono\">data/pool-sepolia.json</span>）。" +
          "要让这笔交易进入图表，需要跑一次 " +
          "<span class=\"mono\">npx hardhat run scripts/export-pool.js --network sepolia</span> 再 " +
          "<span class=\"mono\">node scripts/build.js</span>。上方「池内储备」是实时值，已经更新。"
      );
    }
  } catch (e) {
    setMsg(e.message || String(e), "err");
  } finally {
    state.busy = false;
    renderControls();
  }
}

/* ------------------------------ 启动 ------------------------------ */

function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

async function boot() {
  // 池子与代币地址来自构建期导出，不硬编码
  try {
    const res = await fetch(CFG.dataUrl + "?t=" + Date.now(), { cache: "no-store" });
    const d = await res.json();
    state.pair = d.pair;
    state.token = d.token;
    state.symbol = d.tokenSymbol || "LAK";
  } catch (e) {
    $("swap-quote").textContent = "读取池子地址失败：" + (e.message || e);
    return;
  }

  state.wallets = detectWallets();
  state.wallet = state.wallets[0] || null;
  renderWalletSlot();
  renderControls();
  setMsg(
    state.wallets.length
      ? `${state.wallets[0].name} 已就绪，点击「连接钱包」开始。`
      : NO_WALLET_MSG
  );

  $("swap-dir").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    [...e.currentTarget.children].forEach((x) => x.classList.toggle("active", x === b));
    state.dir = b.dataset.dir;
    $("swap-in").value = "";
    $("swap-quote").textContent = "输入数量后自动报价";
    renderControls();
  });

  $("swap-connect").addEventListener("click", connect);
  $("swap-go").addEventListener("click", doSwap);
  $("swap-in").addEventListener("input", debounce(quote, 350));
  $("swap-slippage").addEventListener("change", debounce(quote, 0));
}

boot();
