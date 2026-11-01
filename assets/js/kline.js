/* LAK/WBNB K 线（OKX 风格）· TradingView Lightweight Charts v4.2.3（Apache-2.0，自托管）
 * 数据：GeckoTerminal 公共 API（OHLCV / 成交）+ DexScreener（实时价格、流动性、24h 统计）
 * ─────────────────────────────────────────────
 * 涨跌配色一行切换："red-up" = 红涨绿跌（默认，用户选择）；"green-up" = 绿涨红跌
 */
const COLOR_MODE = "red-up";

const POOL = "0x309c6530f8950996b8bd1b6b1889fffe7d8c1a4b";
const TOKEN = "0x53f6d1fa3cc384b150037ec8d3c3576f6b780fb6";
const SUPPLY = 21_000_000; // 总量 = 流通量（硬顶已全部铸出），市值口径 = FDV
const GT = "https://api.geckoterminal.com/api/v2/networks/bsc/pools/" + POOL;
const DS = "https://api.dexscreener.com/latest/dex/pairs/bsc/" + POOL;
const EN = document.documentElement.lang === "en";
const T = EN
  ? { o: "O", h: "H", l: "L", c: "C", chg: "Chg", vol: "Vol", noData: "No candles in this timeframe yet (trades are sparse).", fail: "Chart data temporarily unavailable (rate limited). Retrying…", cached: "cached", snap: "snapshot (live API rate-limited)", updated: "Updated", buy: "Buy", sell: "Sell", src: "Data: GeckoTerminal · DexScreener" }
  : { o: "开", h: "高", l: "低", c: "收", chg: "涨跌", vol: "量", noData: "该周期暂无成交 K 线（成交稀少）。", fail: "行情接口暂时限流，正在重试…", cached: "缓存", snap: "快照（实时接口限流）", updated: "更新于", buy: "买入", sell: "卖出", src: "数据来源：GeckoTerminal · DexScreener" };

const css = getComputedStyle(document.documentElement);
const GREEN = "#2ebd85", RED = "#f6465d"; // OKX 配色
const UP = COLOR_MODE === "red-up" ? RED : GREEN;
const DOWN = COLOR_MODE === "red-up" ? GREEN : RED;
document.documentElement.style.setProperty("--k-up", UP);
document.documentElement.style.setProperty("--k-down", DOWN);

const TF = { "1m": ["minute", 1], "5m": ["minute", 5], "15m": ["minute", 15], "1H": ["hour", 1], "4H": ["hour", 4], "1D": ["day", 1] };
const MAS = [[5, "#f0b90b"], [10, "#c77dff"], [30, "#5ab0ff"]];
const state = { tf: localStorage.getItem("lak.tf") || "1H", unit: "price", ma: localStorage.getItem("lak.ma") !== "0", rows: [] };
const $ = (id) => document.getElementById(id);

/* 小数价格按 OKX 样式压缩：0.00002037 → 0.0₄2037 */
const SUB = "₀₁₂₃₄₅₆₇₈₉";
export function fmtPrice(v) {
  if (v == null || !isFinite(v)) return "—";
  if (v === 0 || Math.abs(v) < 1e-15) return "0";
  const a = Math.abs(v);
  if (a >= 1) return v.toLocaleString("en-US", { maximumFractionDigits: a >= 100 ? 2 : 4 });
  const s = a.toFixed(20).slice(2);
  const z = s.match(/^0*/)[0].length;
  const sig = s.slice(z, z + 4).replace(/0+$/, "") || "0";
  const body = z >= 4 ? "0.0" + String(z).split("").map((d) => SUB[d]).join("") + sig : "0." + "0".repeat(z) + sig;
  return (v < 0 ? "-" : "") + body;
}
const fmtNum = (v, d = 2) => (v == null || !isFinite(v) ? "—" : v >= 1e6 ? (v / 1e6).toFixed(d) + "M" : v >= 1e3 ? (v / 1e3).toFixed(d) + "K" : v.toFixed(d));
const fmtUsd = (v) => (v == null || !isFinite(v) ? "—" : "$" + fmtNum(v));

/* 带缓存与退避的 fetch：GeckoTerminal 免费额度约 30 次/分钟，限流时回退到本地缓存 */
async function getJSON(url, ttl) {
  const key = "lak.c." + url;
  try {
    const c = JSON.parse(localStorage.getItem(key) || "null");
    if (c && Date.now() - c.t < ttl) return { data: c.d, cached: true };
  } catch {}
  for (let i = 0; i < 3; i++) {
    try {
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 12000);
      const r = await fetch(url, { headers: { accept: "application/json" }, signal: ctl.signal });
      clearTimeout(to);
      if (r.ok) { const d = await r.json(); try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), d })); } catch {} return { data: d, cached: false }; }
      if (r.status !== 429 && r.status < 500) break;
    } catch {}
    await new Promise((s) => setTimeout(s, 1500 * (i + 1)));
  }
  try { const c = JSON.parse(localStorage.getItem(key) || "null"); if (c) return { data: c.d, cached: true, stale: true }; } catch {}
  throw new Error("fetch failed");
}

const LWC = window.LightweightCharts;
const box = $("kl-box");
const chart = LWC.createChart(box, {
  autoSize: true,
  layout: { background: { type: "solid", color: "transparent" }, textColor: "#8d95a4", fontFamily: css.getPropertyValue("--mono") || "monospace", fontSize: 11, attributionLogo: true },
  grid: { vertLines: { color: "rgba(255,255,255,0.04)" }, horzLines: { color: "rgba(255,255,255,0.04)" } },
  crosshair: { mode: LWC.CrosshairMode.Normal, vertLine: { color: "rgba(255,255,255,.25)", labelBackgroundColor: "#2a2e39" }, horzLine: { color: "rgba(255,255,255,.25)", labelBackgroundColor: "#2a2e39" } },
  rightPriceScale: { borderColor: "rgba(255,255,255,0.08)", scaleMargins: { top: 0.12, bottom: 0.24 } },
  timeScale: { borderColor: "rgba(255,255,255,0.08)", timeVisible: true, secondsVisible: false, rightOffset: 4, barSpacing: 8 },
  localization: { priceFormatter: (v) => (v < 0 ? "" : fmtPrice(v)), locale: EN ? "en-US" : "zh-CN" },
});
/* 每次换数据都重建序列：LWC 4.x 在多个序列共享时间轴、数据长度变化时偶发 "Value is null"，
 * 一旦在绘制阶段抛出，整个 K 线区就空白（只剩网格/坐标轴）。重建序列可彻底避免旧索引残留。 */
const PF = { type: "custom", formatter: (v) => (v < 0 ? "" : fmtPrice(v)), minMove: 1e-12 };
let candles = null, vol = null, maSeries = [];
function resetSeries() {
  [candles, vol, ...maSeries.map((x) => x[1])].forEach((s) => { if (s) try { chart.removeSeries(s); } catch {} });
  candles = chart.addCandlestickSeries({ upColor: UP, downColor: DOWN, borderUpColor: UP, borderDownColor: DOWN, wickUpColor: UP, wickDownColor: DOWN, priceFormat: PF });
  vol = chart.addHistogramSeries({ priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
  chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
  maSeries = MAS.map(([n, color]) => [n, chart.addLineSeries({ color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat: PF })]);
}
/* 数据清洗：秒级时间戳、升序、去重、数值有限且 > 0 */
function clean(list) {
  const m = new Map();
  for (const x of list || []) {
    if (!Array.isArray(x) || x.length < 6) continue;
    let t = Number(x[0]); if (t > 1e12) t = Math.floor(t / 1000);
    const r = { time: t, open: +x[1], high: +x[2], low: +x[3], close: +x[4], volume: +x[5] || 0 };
    if (!Number.isFinite(t) || ![r.open, r.high, r.low, r.close].every((v) => Number.isFinite(v) && v > 0)) continue;
    r.high = Math.max(r.high, r.open, r.close); r.low = Math.min(r.low, r.open, r.close);
    m.set(t, r);
  }
  return [...m.values()].sort((a, b) => a.time - b.time);
}

function ma(rows, n) {
  const out = []; let s = 0;
  rows.forEach((r, i) => { s += r.close; if (i >= n) s -= rows[i - n].close; if (i >= n - 1) out.push({ time: r.time, value: s / n }); });
  return out;
}
function render() {
  const k = state.unit === "mcap" ? SUPPLY : 1;
  const rows = state.rows.map((r) => ({ time: r.time, open: r.open * k, high: r.high * k, low: r.low * k, close: r.close * k, volume: r.volume }));
  resetSeries();
  try {
  candles.setData(rows);
  vol.setData(rows.map((r) => ({ time: r.time, value: r.volume, color: (r.close >= r.open ? UP : DOWN) + "80" })));
  if (state.ma) maSeries.forEach(([n, s]) => s.setData(ma(rows, n)));
  } catch (e) { console.warn("kline render", e); }
  $("kl-ma").style.display = state.ma ? "flex" : "none";
  $("kl-empty").style.display = rows.length ? "none" : "flex";
  chart.timeScale().fitContent();
  state.view = rows;
  legend(rows[rows.length - 1], rows[rows.length - 2]);
}
function legend(r, prev) {
  const L = $("kl-legend");
  if (!r) { L.innerHTML = ""; return; }
  const base = prev ? prev.close : r.open;
  const ch = base ? ((r.close - base) / base) * 100 : 0;
  const cls = r.close >= r.open ? "up" : "down";
  L.innerHTML = `<span>${T.o} <b class="${cls}">${fmtPrice(r.open)}</b></span><span>${T.h} <b class="${cls}">${fmtPrice(r.high)}</b></span><span>${T.l} <b class="${cls}">${fmtPrice(r.low)}</b></span><span>${T.c} <b class="${cls}">${fmtPrice(r.close)}</b></span><span>${T.chg} <b class="${ch >= 0 ? "up" : "down"}">${ch >= 0 ? "+" : ""}${ch.toFixed(2)}%</b></span><span>${T.vol} <b>${fmtUsd(r.volume)}</b></span>`;
  if (state.ma) {
    const i = state.view ? state.view.findIndex((x) => x.time === r.time) : -1;
    $("kl-ma").innerHTML = MAS.map(([n, c]) => { const sl = i >= n - 1 ? state.view.slice(i - n + 1, i + 1) : null; return `<span style="color:${c}">MA${n} ${sl ? fmtPrice(sl.reduce((a, x) => a + x.close, 0) / n) : "—"}</span>`; }).join("");
  }
}
chart.subscribeCrosshairMove((p) => {
  const v = state.view || [];
  if (!p || !p.time) return legend(v[v.length - 1], v[v.length - 2]);
  const i = v.findIndex((x) => x.time === p.time);
  if (i >= 0) legend(v[i], v[i - 1]);
});

/* 快照预取（6 个周期），切换周期时可立即显示，不再残留上一个周期的 K 线 */
const SNAP = {};
function snapRows(tf) {
  if (!SNAP[tf]) SNAP[tf] = fetch(`/data/snapshot/ohlcv-${tf}.json`).then((r) => r.json()).then((d) => clean(d?.data?.attributes?.ohlcv_list)).catch(() => { delete SNAP[tf]; return []; });
  return SNAP[tf];
}
Object.keys(TF).forEach((k) => snapRows(k));
function cachedRows(url) {
  try { const c = JSON.parse(localStorage.getItem("lak.c." + url) || "null"); return c ? clean(c.d?.data?.attributes?.ohlcv_list) : []; } catch { return []; }
}
function show(rows, tf, status) { state.rows = rows; state.rowsTf = tf; render(); $("kl-status").textContent = status; }

let seq = 0, retryTimer = 0;
async function loadCandles() {
  const my = ++seq, myTf = state.tf;
  clearTimeout(retryTimer);
  const [res, agg] = TF[myTf];
  const url = `${GT}/ohlcv/${res}?aggregate=${agg}&limit=300&currency=usd&token=base`;
  const live = () => my === seq && myTf === state.tf;
  /* 1) 周期变了：立刻用本地缓存或快照替换，绝不显示旧周期数据 */
  if (state.rowsTf !== myTf) {
    const c = cachedRows(url);
    if (c.length) show(c, myTf, T.cached + " …");
    else {
      show([], myTf, "…"); $("kl-empty").textContent = EN ? "Loading…" : "加载中…"; $("kl-empty").style.display = "flex";
      const sr = await snapRows(myTf);
      if (live() && state.rowsTf === myTf && !state.rows.length && sr.length) show(sr, myTf, T.snap + " …");
    }
  } else $("kl-status").textContent = $("kl-status").textContent.replace(/ …$/, "") + " …";
  /* 2) 实时数据 */
  try {
    const { data, cached, stale } = await getJSON(url, res === "minute" ? 45e3 : 120e3);
    if (!live()) return;
    const rows = clean(data?.data?.attributes?.ohlcv_list);
    if (rows.length) show(rows, myTf, `${T.updated} ${new Date().toLocaleTimeString(EN ? "en-US" : "zh-CN", { hour12: false })}${cached ? " · " + T.cached : ""}${stale ? " ⚠" : ""}`);
    else { const sr = await snapRows(myTf); if (live()) show(sr, myTf, sr.length ? T.snap : ""); if (!sr.length) $("kl-empty").textContent = T.noData; }
  } catch {
    if (!live()) return;
    const sr = state.rows.length ? state.rows : await snapRows(myTf);
    if (!live()) return;
    show(sr, myTf, sr.length ? T.snap : "⚠");
    if (!sr.length) { $("kl-empty").textContent = T.fail; $("kl-empty").style.display = "flex"; }
    retryTimer = setTimeout(() => { if (live()) loadCandles(); }, 30000);
  }
}

async function loadStats() {
  try {
    const { data } = await getJSON(DS, 30e3);
    const p = data.pair || (data.pairs || [])[0];
    if (!p) return;
    const ch = p.priceChange?.h24 ?? 0;
    $("tk-price").textContent = "$" + fmtPrice(+p.priceUsd);
    const c = $("tk-chg"); c.textContent = (ch >= 0 ? "+" : "") + ch.toFixed(2) + "%"; c.className = "tk-chg " + (ch >= 0 ? "up" : "down");
    $("st-liq").textContent = fmtUsd(p.liquidity?.usd);
    $("st-vol").textContent = fmtUsd(p.volume?.h24);
    $("st-fdv").textContent = fmtUsd(p.fdv);
    $("st-tx").textContent = `${p.txns?.h24?.buys ?? "—"} / ${p.txns?.h24?.sells ?? "—"}`;
    $("st-native").textContent = (+p.priceNative).toExponential(3) + " BNB";
    const lw = $("liq-warn"); if (lw && p.liquidity?.usd != null) lw.querySelector("b").textContent = fmtUsd(p.liquidity.usd);
  } catch {}
}

async function loadTrades() {
  const body = $("trade-body"); if (!body) return;
  try {
    let data;
    if (!body.dataset.filled) { try { const sn = await (await fetch("/data/snapshot/trades.json")).json(); renderTrades(body, sn); } catch {} }
    try { ({ data } = await getJSON(`${GT}/trades?trade_volume_in_usd_greater_than=0`, 60e3)); }
    catch { data = await (await fetch("/data/snapshot/trades.json")).json(); }
    renderTrades(body, data);
  } catch { if (!body.dataset.filled) body.innerHTML = `<tr><td colspan="6" class="empty">${T.fail}</td></tr>`; }
}
function renderTrades(body, data) {
    const rows = (data.data || []).slice(0, 40).map((x) => {
      const a = x.attributes, buy = a.kind === "buy";
      const lak = buy ? +a.to_token_amount : +a.from_token_amount;
      const price = buy ? +a.price_to_in_usd : +a.price_from_in_usd;
      const t = new Date(a.block_timestamp);
      return `<tr><td>${t.toLocaleString(EN ? "en-US" : "zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })}</td><td class="${buy ? "up" : "down"}">${buy ? T.buy : T.sell}</td><td class="r">$${fmtPrice(price)}</td><td class="r">${fmtNum(lak)}</td><td class="r">$${(+a.volume_in_usd).toFixed(2)}</td><td><a class="mono" href="https://bscscan.com/tx/${a.tx_hash}" target="_blank" rel="noopener">${a.tx_hash.slice(0, 8)}…</a></td></tr>`;
    });
    body.innerHTML = rows.join("") || `<tr><td colspan="6" class="empty">—</td></tr>`;
    body.dataset.filled = "1";
}

/* 工具栏 */
const tfBox = $("kl-tfs");
tfBox.innerHTML = Object.keys(TF).map((k) => `<button type="button" data-tf="${k}" class="${k === state.tf ? "active" : ""}">${k}</button>`).join("");
tfBox.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; state.tf = b.dataset.tf; localStorage.setItem("lak.tf", state.tf); tfBox.querySelectorAll("button").forEach((x) => x.classList.toggle("active", x === b)); loadCandles(); });
$("kl-unit").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; state.unit = b.dataset.unit; $("kl-unit").querySelectorAll("button").forEach((x) => x.classList.toggle("active", x === b)); render(); });
const maBtn = $("kl-ma-btn"); maBtn.classList.toggle("active", state.ma);
maBtn.addEventListener("click", () => { state.ma = !state.ma; localStorage.setItem("lak.ma", state.ma ? "1" : "0"); maBtn.classList.toggle("active", state.ma); render(); });

function tick() { if (document.hidden) return; loadStats(); loadCandles(); loadTrades(); }
loadStats(); loadCandles(); setTimeout(loadTrades, 1200);
setInterval(tick, 60000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
