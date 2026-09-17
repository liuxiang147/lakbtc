/**
 * LAK / USDT 流动性池 · 链上 K 线
 *
 * 数据来源（两条互补路径，缺一会白屏）：
 *   ① 历史事件 → `data/pool-<network>.json`
 *      由 `scripts/export-pool.js` 在构建期从链上事件（Sync / Swap / Mint）导出为**同域静态文件**。
 *      为什么不直接在浏览器里读日志：公共 RPC 对 `eth_getLogs` 会返回**缺少 CORS 头**的响应
 *      或直接超时，而 `eth_call` 一直稳定 —— 实测结论，见 memory 记录。
 *   ② 当前储备 → 实时 `eth_call`（单次轻量调用，公共 RPC 可靠支持）
 *
 * 🔴 报价口径（**链上不存在 LAK/USDT 交易对**，详见下方「关于 USDT 口径」）：
 *   页面主口径 = **1 USDT 兑换的 LAK 数量**（LAK per USDT）。
 *   ⚠️ 因此曲线**数值下降 = LAK 相对 USDT 升值**（同样的 USDT 能换到的 LAK 变少）。
 *   而「LAK 估值变化」卡片改用 1 LAK 计价，涨跌与颜色符合直觉（升值为正、显示为绿）。
 *
 * 关于 USDT 口径：池子本身是 LAK/WETH。USDT 价 = (LAK/WETH) × (ETH/USD)，
 *   其中 ETH/USD 取自**链上预言机**（Chainlink ETH/USD，读数公开可复核），
 *   汇率在**构建期固定**（见 `oracle.ethUsd` / `oracle.updatedAt`）。
 *   这与白皮书 7.6 节「按链上预言机市场参考价折算」是同一条思路。
 *   测试网资产无价值，该数字**仅供机制演示**，不构成任何定价或估值依据。
 *
 * 原则：**不使用任何模拟或补齐数据**。测试网成交稀少时 K 线就稀疏，页面直白提示。
 */
import { candleChart } from './core/charts.js';
import { price as fmtPrice, compact, dateMD, timeHM, dateTime, relTime } from './core/format.js';

const $ = (id) => document.getElementById(id);

/** 1 USDT ≈ 15~42 LAK，2 位小数足够 */
const PD = 2;
const fmtQ = (v) => (v == null || Number.isNaN(v) ? '—' : fmtPrice(v, PD));

const CFG = {
  chainName: 'Sepolia 测试网',
  // 单节点会偶发失败（免费公共 RPC 限流），按顺序轮询
  rpcs: [
    'https://ethereum-sepolia-rpc.publicnode.com',
    'https://sepolia.gateway.tenderly.co',
    'https://rpc.sepolia.ethpandaops.io',
  ],
  explorer: 'https://sepolia.etherscan.io',
  dataUrl: 'data/pool-sepolia.json',
};

const SEL = { getReserves: '0x0902f1ac', totalSupply: '0x18160ddd' };

/* ------------------------------- RPC ------------------------------- */

let seq = 0;

/** 单次 JSON-RPC 调用（指定节点） */
async function rpcOnce(url, method, params, timeoutMs = 8000) {
  // 公共节点偶发"挂起"（既不响应也不关闭连接），必须自己设超时，
  // 否则 fetch 会一直 pending，页面就永远停在"加载中"
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method, params }),
      signal: ctl.signal,
    }).then((r) => r.json());
    if (res.error) throw new Error(res.error.message || '节点返回错误');
    return res.result;
  } finally {
    clearTimeout(timer);
  }
}

/** 多节点轮询 + 重试：公共 RPC 的可用性会抖动，单节点会偶发失败 */
async function rpc(method, params, tries = 1) {
  let last;
  for (let i = 0; i < tries; i++) {
    for (const url of CFG.rpcs) {
      try {
        return await rpcOnce(url, method, params);
      } catch (e) {
        last = e;
      }
    }
  }
  throw last || new Error('所有节点均不可用');
}

/** 解析 getReserves() 返回：uint112 reserve0, uint112 reserve1, uint32 ts */
function decodeReserves(hexStr) {
  const d = (hexStr || '').slice(2);
  if (d.length < 192) return null;
  const r0 = BigInt('0x' + d.slice(0, 64));
  const r1 = BigInt('0x' + d.slice(64, 128));
  return { r0, r1 };
}

/* ---------------------------- 数据加载 ---------------------------- */

async function loadStatic() {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  try {
    const res = await fetch(CFG.dataUrl + '?t=' + Date.now(), { cache: 'no-store', signal: ctl.signal });
    if (!res.ok) throw new Error(`读取池子数据失败（HTTP ${res.status}）`);
    return res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** WETH 计价 → LAK per USDT（与导出脚本同一口径，汇率取构建期固定的值） */
function wethToQuote(priceWeth) {
  const ethUsd = state.data?.oracle?.ethUsd;
  if (!(priceWeth > 0) || !(ethUsd > 0)) return null;
  return 1 / (priceWeth * ethUsd);
}

async function loadLive() {
  // 顺序请求（并发容易触发免费节点限流）；任一失败都会回退到导出快照
  const reservesHex = await rpc('eth_call', [{ to: state.data.pair, data: SEL.getReserves }, 'latest']);
  const r = decodeReserves(reservesHex);
  const priceWeth = r && r.r0 > 0n ? Number(r.r1) / Number(r.r0) : null;

  let supplyHex = null;
  try {
    supplyHex = await rpc('eth_call', [{ to: state.data.pair, data: SEL.totalSupply }, 'latest']);
  } catch {
    /* LP 供应量非关键路径，失败即回退快照 */
  }

  return {
    reserves: r ? { r0: r.r0.toString(), r1: r.r1.toString() } : null,
    lpSupply: supplyHex ? BigInt(supplyHex).toString() : null,
    price: wethToQuote(priceWeth), // LAK per USDT
  };
}

/* ------------------------------ 聚合 ------------------------------ */

function toCandles(points, bucketMs) {
  const map = new Map();
  for (const p of points || []) {
    if (p.price == null) continue; // 无预言机时该字段为空，跳过而非补零
    const k = Math.floor(p.t / bucketMs) * bucketMs;
    let c = map.get(k);
    if (!c) {
      c = { t: k + bucketMs, o: p.price, h: p.price, l: p.price, c: p.price, v: p.volQuote || 0, trades: p.trades || 0 };
      map.set(k, c);
    }
    c.h = Math.max(c.h, p.price);
    c.l = Math.min(c.l, p.price);
    c.c = p.price;
    c.v += p.volQuote || 0;
    c.trades += p.trades || 0;
  }
  return [...map.values()].sort((a, b) => a.t - b.t);
}

/* ------------------------------ 状态 ------------------------------ */

const state = { data: null, live: null, bucketMs: 0, chart: null }; // bucketMs = 0 表示自动

const MIN = 60e3;

function xLabel(t, points) {
  const span = (points.at(-1)?.t || 0) - (points[0]?.t || 0);
  if (span < 36e5 * 26) return timeHM(t);
  return dateMD(t);
}

/** 自动粒度：按数据的实际时间跨度选桶，避免"整个区间只有 1 根 K 线" */
function effectiveBucket() {
  if (state.bucketMs) return state.bucketMs;
  const pts = (state.data?.points || []).filter((p) => p.price != null);
  const span = (pts.at(-1)?.t || 0) - (pts[0]?.t || 0);
  if (span <= 36e5 * 2) return MIN;        // ≤ 2 小时  → 1 分钟
  if (span <= 36e5 * 12) return 5 * MIN;   // ≤ 12 小时 → 5 分钟
  if (span <= 864e5) return 36e5;          // ≤ 1 天    → 1 小时
  if (span <= 864e5 * 7) return 4 * 36e5;  // ≤ 7 天    → 4 小时
  return 864e5;
}

function fmtBucket(ms) {
  if (ms < 36e5) return `${Math.round(ms / MIN)} 分钟`;
  if (ms < 864e5) return `${Math.round(ms / 36e5)} 小时`;
  return `${Math.round(ms / 864e5)} 天`;
}

/* ------------------------------ 渲染 ------------------------------ */

function renderKpis() {
  const d = state.data;
  const pts = (d.points || []).filter((p) => p.price != null);
  const last = pts.at(-1);
  const first = pts[0];

  // 价格优先用实时链上值，回退到导出快照
  const price = state.live?.price ?? (last ? last.price : null);
  const res = state.live?.reserves || d.reserves;

  // 主口径：1 USDT 兑换的 LAK 数量
  $('kpi-price').textContent = price ? fmtQ(price) + ' LAK' : '—';
  $('kpi-price-foot').textContent = price ? `1 LAK ≈ ${fmtPrice(1 / price, 6)} USDT` : '—';

  // 涨跌改用「1 LAK 计价」：升值为正，颜色符合直觉。
  // （若直接用 LAK per USDT 的数值变化，LAK 升值会显示成负值，容易被读反。）
  const change = first && last && first.price ? (first.price / last.price - 1) * 100 : 0;
  const chg = $('kpi-change');
  chg.textContent = last ? (change >= 0 ? '+' : '') + change.toFixed(2) + '%' : '—';
  chg.className = 'kpi-value ' + (change > 0 ? 'up' : change < 0 ? 'down' : '');
  $('kpi-change-foot').textContent = first ? `自建池以来 · 以 1 LAK 计价` : '—';

  $('kpi-res-lak').textContent = res ? compact(Number(res.r0) / 1e18, 2) + ' LAK' : '—';
  $('kpi-res-weth').textContent = res ? fmtPrice(Number(res.r1) / 1e18, 6) + ' ' + (d.nativeQuoteSymbol || 'WETH') : '—';

  $('kpi-trades').textContent = d.trades.length;
  $('kpi-volume').textContent = fmtPrice(d.trades.reduce((a, b) => a + b.weth, 0), 6) + ' WETH';
}

function renderChart() {
  const pts = (state.data.points || []).filter((p) => p.price != null);
  const bucket = effectiveBucket();
  const candles = toCandles(pts, bucket);

  const empty = candles.length < 2;
  $('chart-empty').style.display = empty ? '' : 'none';
  if (empty) {
    $('chart-empty-text').innerHTML =
      `链上目前只有 <b>${pts.length}</b> 个价格点、<b>${state.data.trades.length}</b> 笔成交。` +
      `K 线至少需要 2 个时间桶才能成形 —— <b>本页面不会用模拟数据填补</b>，请等待池子产生更多真实成交。`;
  }

  const cfg = {
    candles,
    volume: true,
    padding: { t: 14, r: 62, b: 22, l: 8 },
    yFormat: (v) => fmtQ(v),
    xFormat: (t) => xLabel(t, pts),
    onHover: (i) => {
      const c = candles[i];
      if (!c) return null;
      return `<b>${dateTime(c.t)}</b><br>` +
        `开 ${fmtQ(c.o)}<br>高 ${fmtQ(c.h)}<br>低 ${fmtQ(c.l)}<br>收 ${fmtQ(c.c)}<br>` +
        `成交 ${c.trades} 笔 · ${fmtPrice(c.v, 6)} WETH`;
    },
  };

  if (state.chart) state.chart.update(cfg);
  else state.chart = candleChart($('pool-chart'), cfg);

  $('chart-count').textContent = `${candles.length} 根 · 每根 ${fmtBucket(bucket)}${state.bucketMs ? '' : '（自动）'}`;
}

function renderTrades() {
  const trades = state.data.trades || [];
  const body = $('trade-body');
  if (!trades.length) {
    body.innerHTML = '<tr><td colspan="7" class="empty">尚无成交记录</td></tr>';
    return;
  }
  body.innerHTML = trades
    .slice()
    .reverse()
    .map((t) => {
      const cls = t.side === 'buy' ? 'up' : t.side === 'sell' ? 'down' : '';
      const txt = t.side === 'buy' ? '买入 LAK' : t.side === 'sell' ? '卖出 LAK' : '兑换';
      const pay = t.wethIn > 0 ? `${fmtPrice(t.wethIn, 6)} WETH` : `${fmtPrice(t.lakIn, 4)} LAK`;
      const got = t.lakOut > 0 ? `${fmtPrice(t.lakOut, 4)} LAK` : `${fmtPrice(t.wethOut, 6)} WETH`;
      return `<tr>
        <td class="mono">${dateTime(t.t)}</td>
        <td><span class="pill ${cls}">${txt}</span></td>
        <td class="mono">${pay}</td>
        <td class="mono">${got}</td>
        <td class="mono">${fmtQ(t.price)}</td>
        <td class="mono">${t.bn}</td>
        <td><a class="btn icon" href="${CFG.explorer}/tx/${t.tx}" target="_blank" rel="noopener" title="区块浏览器查看">↗</a></td>
      </tr>`;
    })
    .join('');
}

function renderPoolInfo() {
  const d = state.data;
  const res = state.live?.reserves || d.reserves;
  const supply = state.live?.lpSupply || d.lpSupply;
  const nat = d.nativeQuoteSymbol || 'WETH';
  const rate = d.oracle && d.oracle.ethUsd ? fmtPrice(d.oracle.ethUsd, 2) : null;
  $('pool-info').innerHTML = `
    <tr><td>交易对</td><td class="mono"><a href="${CFG.explorer}/address/${d.pair}" target="_blank" rel="noopener">${d.pair.slice(0, 10)}…${d.pair.slice(-8)} ↗</a></td></tr>
    <tr><td>协议</td><td>${d.protocol}（${CFG.chainName}）</td></tr>
    <tr><td>储备 ${d.tokenSymbol}</td><td class="mono">${res ? fmtPrice(Number(res.r0) / 1e18, 4) : '—'}</td></tr>
    <tr><td>储备 ${nat}</td><td class="mono">${res ? fmtPrice(Number(res.r1) / 1e18, 6) : '—'}</td></tr>
    <tr><td>LP 总供应</td><td class="mono">${supply ? fmtPrice(Number(supply) / 1e18, 6) : '—'}</td></tr>
    <tr><td>LP 持有者</td><td class="mono">国库多签（凭证锁进国库）</td></tr>
    <tr><td>折算汇率</td><td class="mono">${rate ? `1 ETH = ${rate} USD` : '—'}</td></tr>
    <tr><td>汇率来源</td><td class="mono">${d.oracle ? `<a href="${CFG.explorer}/address/${d.oracle.address}" target="_blank" rel="noopener">${d.oracle.label} ↗</a>` : '—'}</td></tr>
    <tr><td>建池区块</td><td class="mono">${d.createBlock}</td></tr>
    <tr><td>数据导出块</td><td class="mono">${d.latestBlock}</td></tr>`;
}

function renderAll() {
  renderKpis();
  renderChart();
  renderTrades();
  renderPoolInfo();
}

/* ------------------------------ 启动 ------------------------------ */

async function load({ silent } = {}) {
  const btn = $('btn-refresh');
  if (!silent) {
    btn.disabled = true;
    btn.textContent = '↻ 读取中…';
  }
  try {
    if (!state.data) state.data = await loadStatic();

    // 先用导出快照渲染 —— 页面立即可用；实时值随后异步补上，不阻塞首屏
    renderAll();
    $('status-slot').innerHTML = `<span class="pill flat">${CFG.chainName} · 快照数据</span>`;

    loadLive()
      .then((live) => {
        state.live = live;
        $('status-slot').innerHTML = `<span class="pill flat">${CFG.chainName} · 链上只读</span>`;
        renderKpis();
        renderPoolInfo();
        // 通知可视化层（pool-flow.js）：链上实时储备已更新。
        // ⚠️ 用它而不是让可视化自己去拉一次 RPC —— 同一个页面上两个数字必须来自同一次读取，
        //    否则「池内储备」与「分子结构」会对不上，而访客只会觉得页面在骗人。
        document.dispatchEvent(
          new CustomEvent('lak:pool', { detail: { reserves: live.reserves, price: live.price } })
        );
      })
      .catch(() => {
        /* 实时读取失败不致命：页面继续使用导出快照 */
      });
    const d = state.data;
    const seen = d.oracle ? ` · USDT 口径按 ${d.oracle.label} ${fmtPrice(d.oracle.ethUsd, 2)} USD 折算（${timeHM(new Date(d.oracle.updatedAt).getTime())}）` : '';
    $('foot-src').textContent =
      `历史事件：${d.pair.slice(0, 10)}… 的链上日志（区块 ${d.createBlock}–${d.latestBlock}），由 export-pool.js 于 ${timeHM(new Date(d.exportedAt).getTime())} 导出 · ` +
      `当前储备：实时 eth_call${seen}`;
  } catch (e) {
    $('status-slot').innerHTML = '<span class="pill down">读取失败</span>';
    $('foot-src').textContent = '读取数据失败：' + (e.message || e);
  } finally {
    if (!silent) {
      btn.disabled = false;
      btn.textContent = '↻ 刷新';
    }
  }
}

/* ---------------------------- 交互绑定 ---------------------------- */

$('gran-seg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  [...e.currentTarget.children].forEach((x) => x.classList.toggle('active', x === b));
  state.bucketMs = Number(b.dataset.ms);
  if (state.chart) {
    state.chart.destroy(); // 断开旧实例的 ResizeObserver，避免叠加
    state.chart = null;
  }
  renderChart();
});

$('btn-refresh').addEventListener('click', () => load());

$('btn-auto').addEventListener('click', (e) => {
  const on = e.currentTarget.dataset.on !== '1';
  e.currentTarget.dataset.on = on ? '1' : '0';
  e.currentTarget.textContent = '自动 60s：' + (on ? '开' : '关');
  e.currentTarget.classList.toggle('primary', on);
  if (state.timer) clearInterval(state.timer);
  state.timer = on ? setInterval(() => load({ silent: true }), 60000) : null;
});

load();
