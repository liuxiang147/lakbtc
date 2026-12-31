/**
 * LAK / WBNB 流动性池 · 9/20 看板 + 当前主网数据源
 *
 * 储备：BNB Chain 公共 RPC 的 eth_call（getReserves）
 * 价格 / 流动性 / 24h：DexScreener
 * K 线 / 成交：GeckoTerminal；失败时回退 data/snapshot/
 * 交易对元数据：data/pool-bsc.json
 */
import { candleChart } from './core/charts.js';
import { price as fmtPrice, compact, dateMD, timeHM, dateTime } from './core/format.js';

const $ = (id) => document.getElementById(id);

const CFG = {
  chainName: 'BNB Chain 主网',
  rpcs: [
    'https://bsc-dataseed.binance.org',
    'https://bsc-dataseed.bnbchain.org',
    'https://bsc-rpc.publicnode.com',
  ],
  explorer: 'https://bscscan.com',
  dataUrl: '/data/pool-bsc.json',
  pair: '0x309c6530f8950996b8bd1b6b1889fffe7d8c1a4b',
  token: '0x53f6d1fa3cc384b150037ec8d3c3576f6b780fb6',
  gt: 'https://api.geckoterminal.com/api/v2/networks/bsc/pools/0x309c6530f8950996b8bd1b6b1889fffe7d8c1a4b',
  ds: 'https://api.dexscreener.com/latest/dex/pairs/bsc/0x309c6530f8950996b8bd1b6b1889fffe7d8c1a4b',
};

const SEL = { getReserves: '0x0902f1ac', totalSupply: '0x18160ddd' };

let seq = 0;

async function rpcOnce(url, method, params, timeoutMs = 8000) {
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

function decodeReserves(hexStr) {
  const d = (hexStr || '').slice(2);
  if (d.length < 192) return null;
  const r0 = BigInt('0x' + d.slice(0, 64));
  const r1 = BigInt('0x' + d.slice(64, 128));
  return { r0, r1 };
}

async function getJSON(url, timeoutMs = 12000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { cache: 'no-store', signal: ctl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function pointsFromOhlcv(payload) {
  const rows = payload?.data?.attributes?.ohlcv_list || [];
  return rows
    .map((r) => ({ t: Number(r[0]) * 1000, price: Number(r[4]), volQuote: Number(r[5]) || 0, trades: 1 }))
    .filter((p) => p.t && p.price > 0)
    .sort((a, b) => a.t - b.t);
}

async function loadStatic() {
  const d = await getJSON(CFG.dataUrl + '?t=' + Date.now());
  d.trades = d.trades || [];
  d.points = d.points || [];
  d.nativeQuoteSymbol = d.nativeQuoteSymbol || 'WBNB';
  d.tokenSymbol = d.tokenSymbol || 'LAK';
  d.protocol = d.protocol || 'PancakeSwap V2';
  return d;
}

function mapGtTrade(x) {
  const a = x.attributes || {};
  const buy = a.kind === 'buy';
  const wbnb = buy ? Number(a.from_token_amount) : Number(a.to_token_amount);
  const lak = buy ? Number(a.to_token_amount) : Number(a.from_token_amount);
  const price = buy ? Number(a.price_to_in_usd) : Number(a.price_from_in_usd);
  return {
    t: Date.parse(a.block_timestamp),
    bn: a.block_number,
    tx: a.tx_hash,
    side: buy ? 'buy' : a.kind === 'sell' ? 'sell' : 'swap',
    lakIn: buy ? 0 : lak,
    lakOut: buy ? lak : 0,
    wethIn: buy ? wbnb : 0,
    wethOut: buy ? 0 : wbnb,
    lak,
    weth: wbnb,
    price,
  };
}

async function loadMarket() {
  const out = { stats: null, trades: [], points: [], source: '' };
  try {
    const ds = await getJSON(CFG.ds);
    out.stats = ds.pair || (ds.pairs || [])[0] || null;
  } catch {
    /* DexScreener 失败时价格回退到链上储备 × 不编造美元价 */
  }
  try {
    const snap = await getJSON('/data/snapshot/trades.json');
    out.trades = (snap.data || []).map(mapGtTrade).filter((t) => t.tx);
    out.source = '本地快照';
  } catch {
    out.trades = [];
  }
  try {
    out.points = pointsFromOhlcv(await getJSON('/data/snapshot/ohlcv-1H.json'));
  } catch {
    out.points = [];
  }
  // 实时接口放在快照之后，并错开请求，降低 GeckoTerminal 免费额度触发限流（限流响应常缺 CORS 头）
  await new Promise((r) => setTimeout(r, 400));
  try {
    const gt = await getJSON(CFG.gt + '/trades?trade_volume_in_usd_greater_than=0');
    const live = (gt.data || []).map(mapGtTrade).filter((t) => t.tx);
    if (live.length) {
      out.trades = live;
      out.source = 'GeckoTerminal';
    }
  } catch {
    /* 保留快照成交 */
  }
  await new Promise((r) => setTimeout(r, 400));
  try {
    const livePts = pointsFromOhlcv(await getJSON(CFG.gt + '/ohlcv/hour?aggregate=1&limit=168'));
    // 实时窗口只有 1 根时，改用本地 1H 快照，避免看板空白；不补造任何价格点
    if (livePts.length >= 2) {
      out.points = livePts;
      out.source = out.source === 'GeckoTerminal' ? 'GeckoTerminal' : out.source + ' + GeckoTerminal K线';
    } else if (out.points.length < 2 && livePts.length) {
      out.points = livePts;
    }
  } catch {
    /* 保留快照 K 线 */
  }
  return out;
}

async function loadLive() {
  const reservesHex = await rpc('eth_call', [{ to: CFG.pair, data: SEL.getReserves }, 'latest']);
  const r = decodeReserves(reservesHex);
  let supplyHex = null;
  try {
    supplyHex = await rpc('eth_call', [{ to: CFG.pair, data: SEL.totalSupply }, 'latest']);
  } catch {
    /* LP 供应量非关键路径 */
  }
  const priceNative = r && r.r0 > 0n ? Number(r.r1) / Number(r.r0) : null;
  return {
    reserves: r ? { r0: r.r0.toString(), r1: r.r1.toString() } : null,
    lpSupply: supplyHex ? BigInt(supplyHex).toString() : null,
    priceNative,
  };
}

function toCandles(points, bucketMs) {
  const map = new Map();
  for (const p of points || []) {
    if (p.price == null) continue;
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

const state = { data: null, live: null, market: null, bucketMs: 0, chart: null };
const MIN = 60e3;

function xLabel(t, points) {
  const span = (points.at(-1)?.t || 0) - (points[0]?.t || 0);
  if (span < 36e5 * 26) return timeHM(t);
  return dateMD(t);
}

function effectiveBucket() {
  if (state.bucketMs) return state.bucketMs;
  const pts = (state.data?.points || []).filter((p) => p.price != null);
  const span = (pts.at(-1)?.t || 0) - (pts[0]?.t || 0);
  if (span <= 36e5 * 2) return MIN;
  if (span <= 36e5 * 12) return 5 * MIN;
  if (span <= 864e5) return 36e5;
  if (span <= 864e5 * 7) return 4 * 36e5;
  return 864e5;
}

function fmtBucket(ms) {
  if (ms < 36e5) return `${Math.round(ms / MIN)} 分钟`;
  if (ms < 864e5) return `${Math.round(ms / 36e5)} 小时`;
  return `${Math.round(ms / 864e5)} 天`;
}

function renderKpis() {
  const d = state.data;
  const stats = state.market?.stats;
  const res = state.live?.reserves || d.reserves;
  const usd = stats && stats.priceUsd != null ? Number(stats.priceUsd) : null;
  const native = stats && stats.priceNative != null ? Number(stats.priceNative) : state.live?.priceNative;

  $('kpi-price').textContent = usd != null ? '$' + fmtPrice(usd) : native != null ? fmtPrice(native, 8) + ' BNB' : '—';
  $('kpi-price-foot').textContent = native != null ? `1 LAK ≈ ${fmtPrice(native, 8)} WBNB` : '—';

  const change = stats && stats.priceChange && stats.priceChange.h24 != null ? Number(stats.priceChange.h24) : null;
  const chg = $('kpi-change');
  chg.textContent = change == null ? '—' : (change >= 0 ? '+' : '') + change.toFixed(2) + '%';
  chg.className = 'kpi-value ' + (change > 0 ? 'up' : change < 0 ? 'down' : '');

  $('kpi-res-lak').textContent = res ? compact(Number(res.r0) / 1e18, 2) + ' LAK' : '—';
  $('kpi-res-weth').textContent = res ? fmtPrice(Number(res.r1) / 1e18, 6) + ' ' + (d.nativeQuoteSymbol || 'WBNB') : '—';

  $('kpi-trades').textContent = (d.trades || []).length;
  const liq = stats && stats.liquidity && stats.liquidity.usd != null ? Number(stats.liquidity.usd) : null;
  $('kpi-volume').textContent = liq == null ? '—' : '$' + fmtPrice(liq, 2);
}

function renderChart() {
  const pts = (state.data.points || []).filter((p) => p.price != null);
  const bucket = effectiveBucket();
  const candles = toCandles(pts, bucket);

  const empty = candles.length < 2;
  $('chart-empty').style.display = empty ? '' : 'none';
  if (empty) {
    $('chart-empty-text').innerHTML =
      `当前只有 <b>${pts.length}</b> 个价格点、<b>${(state.data.trades || []).length}</b> 笔成交。` +
      `K 线至少需要 2 个时间桶才能成形 —— <b>本页面不会用模拟数据填补</b>。`;
  }

  const cfg = {
    candles,
    volume: true,
    padding: { t: 14, r: 62, b: 22, l: 8 },
    yFormat: (v) => '$' + fmtPrice(v),
    xFormat: (t) => xLabel(t, pts),
    onHover: (i) => {
      const c = candles[i];
      if (!c) return null;
      return `<b>${dateTime(c.t)}</b><br>` +
        `开 $${fmtPrice(c.o)}<br>高 $${fmtPrice(c.h)}<br>低 $${fmtPrice(c.l)}<br>收 $${fmtPrice(c.c)}<br>` +
        `成交额 $${fmtPrice(c.v, 2)}`;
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
      const pay = t.wethIn > 0 ? `${fmtPrice(t.wethIn, 6)} WBNB` : `${fmtPrice(t.lakIn, 4)} LAK`;
      const got = t.lakOut > 0 ? `${fmtPrice(t.lakOut, 4)} LAK` : `${fmtPrice(t.wethOut, 6)} WBNB`;
      return `<tr>
        <td class="mono">${t.t ? dateTime(t.t) : '—'}</td>
        <td><span class="pill ${cls}">${txt}</span></td>
        <td class="mono">${pay}</td>
        <td class="mono">${got}</td>
        <td class="mono">${t.price != null ? '$' + fmtPrice(t.price) : '—'}</td>
        <td class="mono">${t.bn || '—'}</td>
        <td><a class="btn icon" href="${CFG.explorer}/tx/${t.tx}" target="_blank" rel="noopener" title="区块浏览器查看">↗</a></td>
      </tr>`;
    })
    .join('');
}

function renderPoolInfo() {
  const d = state.data;
  const res = state.live?.reserves || d.reserves;
  const supply = state.live?.lpSupply || d.lpSupply;
  const nat = d.nativeQuoteSymbol || 'WBNB';
  $('pool-info').innerHTML = `
    <tr><td>交易对</td><td class="mono"><a href="${CFG.explorer}/address/${d.pair}" target="_blank" rel="noopener">${d.pair.slice(0, 10)}…${d.pair.slice(-8)} ↗</a></td></tr>
    <tr><td>LAK 合约</td><td class="mono"><a href="${CFG.explorer}/token/${d.token}" target="_blank" rel="noopener">${d.token.slice(0, 10)}…${d.token.slice(-8)} ↗</a></td></tr>
    <tr><td>协议</td><td>${d.protocol}（${CFG.chainName}）</td></tr>
    <tr><td>储备 ${d.tokenSymbol}</td><td class="mono">${res ? fmtPrice(Number(res.r0) / 1e18, 4) : '—'}</td></tr>
    <tr><td>储备 ${nat}</td><td class="mono">${res ? fmtPrice(Number(res.r1) / 1e18, 6) : '—'}</td></tr>
    <tr><td>LP 总供应</td><td class="mono">${supply ? fmtPrice(Number(supply) / 1e18, 6) : '—'}</td></tr>
    <tr><td>LP 持有者</td><td class="mono">${d.lpNote || '以链上为准'}</td></tr>
    <tr><td>总量 / 税</td><td class="mono">21,000,000 LAK · 0%</td></tr>`;
}

function renderAll() {
  renderKpis();
  renderChart();
  renderTrades();
  renderPoolInfo();
}

async function load({ silent } = {}) {
  const btn = $('btn-refresh');
  if (!silent) {
    btn.disabled = true;
    btn.textContent = '↻ 读取中…';
  }
  try {
    if (!state.data) state.data = await loadStatic();
    state.market = await loadMarket();
    state.data.trades = state.market.trades;
    state.data.points = state.market.points;
    renderAll();
    $('status-slot').innerHTML = `<span class="pill flat">${CFG.chainName} · 行情读取中</span>`;

    loadLive()
      .then((live) => {
        state.live = live;
        $('status-slot').innerHTML = `<span class="pill flat">${CFG.chainName} · 链上只读</span>`;
        renderKpis();
        renderPoolInfo();
        document.dispatchEvent(
          new CustomEvent('lak:pool', { detail: { reserves: live.reserves, price: live.priceNative } })
        );
      })
      .catch(() => {
        $('status-slot').innerHTML = `<span class="pill flat">${CFG.chainName} · 储备快照</span>`;
      });

    $('foot-src').textContent =
      `储备：BNB Chain eth_call · 价格/流动性：DexScreener · K 线与成交：${state.market.source || 'GeckoTerminal'} · 池 ${CFG.pair}`;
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

$('gran-seg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  [...e.currentTarget.children].forEach((x) => x.classList.toggle('active', x === b));
  state.bucketMs = Number(b.dataset.ms);
  if (state.chart) {
    state.chart.destroy();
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
