/** 深度数据分析页 */
import * as api from './core/api.js';
import { lineChart, candleChart, histogram, heatmap, makeBins, THEME } from './core/charts.js?v=3';
import * as ta from './core/ta.js';
import { compact, usd, price as fmtPrice, pct, num, tone, esc, el, dateMD, dateYMD, downloadCSV } from './core/format.js';
import { toast, banner, bindNav, statusChip } from './ui.js';

bindNav();

const $ = (s) => document.querySelector(s);
const chip = statusChip();
$('#status-slot').appendChild(chip);

const PALETTE = [THEME.accent, THEME.blue, THEME.purple, THEME.cyan, THEME.up, '#f0b90b', '#fb923c', '#7dd3fc', '#c084fc', THEME.down];

const store = {
  coins: [],
  byId: new Map(),
  coin: null,
  days: 90,
  candles: [],
  source: '',
  bench: null,
  chartType: 'candle',
  compare: ['bitcoin', 'ethereum', 'solana'],
  mcDays: 30,
  charts: {},
  lastUpdate: 0,
};

const charts = {};
function mount(key, canvasId, factory, cfg) {
  if (charts[key]) { try { charts[key].destroy(); } catch { /* noop */ } }
  const box = $(canvasId).parentElement;
  box.querySelector('.chart-tip')?.remove();
  charts[key] = factory($(canvasId), cfg);
  return charts[key];
}

/* ================= 初始化 ================= */

async function init() {
  const url = new URLSearchParams(location.search);
  const wanted = url.get('id');
  try {
    const r = await api.getMarkets({ limit: 100 });
    store.coins = r.data.coins;
    store.byId = new Map(store.coins.map((c) => [c.id, c]));
    fillSelects(wanted);
  } catch (e) {
    $('#banner-slot').appendChild(banner(`行情列表加载失败：${e.message}`));
    fillSelects(wanted);
  }
  store.coin = store.byId.get(wanted) || store.byId.get('bitcoin') || store.coins[0];
  if (store.coin) $('#coin-sel').value = store.coin.id;
  await run();
}

function fillSelects(wanted) {
  const opts = store.coins.map((c) => `<option value="${esc(c.id)}"${c.id === wanted ? ' selected' : ''}>${esc(c.name)} (${esc(c.symbol)})</option>`).join('');
  $('#coin-sel').innerHTML = opts || '<option value="bitcoin">Bitcoin (BTC)</option>';
  const cmp = $('#compare-sel');
  const selected = new Set(['bitcoin', 'ethereum', 'solana']);
  cmp.innerHTML = store.coins.slice(0, 30).map((c) => `<option value="${esc(c.id)}"${selected.has(c.id) ? ' selected' : ''}>${esc(c.symbol)}</option>`).join('');
}

/* ================= 主流程 ================= */

async function run() {
  const coin = store.coin;
  if (!coin) return;
  const days = store.days;
  $('#ov-title').innerHTML = `<img src="${esc(coin.image || '')}" style="width:22px;height:22px;border-radius:50%;vertical-align:-4px;margin-right:8px" onerror="this.style.display='none'">${esc(coin.name)} · ${esc(coin.symbol)}/USD 深度分析`;
  $('#meta-line').textContent = '正在获取历史数据…';
  chip.update('idle', '加载中', 0);

  let candles = [];
  let source = '';
  try {
    const kr = await api.getCandles(coin, days);
    candles = kr.data.candles || [];
    source = kr.data.source;
  } catch { /* 回退 */ }

  if (!candles.length || candles.length < Math.max(10, Math.min(days, 180) * 0.4)) {
    try {
      const hr = await api.getHistory(coin.id, days);
      candles = ta.toDailyOHLC(hr.data.series);
      source = hr.data.source;
    } catch (e) {
      $('#banner-slot').innerHTML = '';
      $('#banner-slot').appendChild(banner(`历史数据获取失败：${e.message}`));
      return;
    }
  }

  if (!candles.length) { toast('未获取到历史数据'); return; }
  store.candles = candles;
  store.source = source;
  store.lastUpdate = Date.now();

  const hasVol = candles.some((c) => c.v > 0);
  $('#meta-line').innerHTML = `区间 ${dateYMD(candles[0].t)} ~ ${dateYMD(candles[candles.length - 1].t)} · ${candles.length} 根日线 · 数据源 <b>${esc(source)}</b>${hasVol ? '' : ' · 该源不含成交量'}`;
  $('#footer-src').textContent = `${source} · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;

  renderOverview(candles, coin);
  renderMain(candles, coin, hasVol);
  renderOscillators(candles);
  renderDistribution(candles);
  renderRollingVol(candles);
  renderMonthly(candles);
  renderDetail(candles);
  runMonteCarlo(candles);

  // 基准（BTC）与进阶分析异步进行
  loadBench(candles, coin, days);
  loadCorrelation();
  loadCompare();
}

/* ================= 概览指标 ================= */

function renderOverview(candles, coin) {
  const closes = candles.map((c) => c.c);
  const rets = ta.returns(closes);
  const last = closes[closes.length - 1];
  const first = closes[0];
  const rangeRet = (last / first - 1) * 100;
  const vol = ta.annualVol(rets, 365) * 100;
  const ann = ta.annualReturn(rets, 365) * 100;
  const mdd = ta.maxDrawdown(closes);
  const sh = ta.sharpe(rets, 0, 365);
  const so = ta.sortino(rets, 0, 365);
  const { var: v95, cvar: cv95 } = ta.varCvar(rets, 0.95);
  const hi = Math.max(...closes), lo = Math.min(...closes);
  const rsiArr = ta.rsi(closes, 14);
  const rsiNow = rsiArr[rsiArr.length - 1];
  const sma20 = ta.sma(closes, 20), sma50 = ta.sma(closes, 50);
  const days = candles.length;

  $('#ov-legend').innerHTML = `
    <span class="dim">${days} 日区间</span>
    <span>区间涨跌 <b class="${tone(rangeRet)}">${pct(rangeRet)}</b></span>
    <span>年化 <b class="${tone(ann)}">${pct(ann)}</b></span>`;

  const stats = [
    { k: '最新价格', v: usd(last), sub: `${esc(coin.symbol)} / USD` },
    { k: '区间收益', v: `<span class="${tone(rangeRet)}">${pct(rangeRet)}</span>`, sub: `${days} 天` },
    { k: '年化收益', v: `<span class="${tone(ann)}">${pct(ann)}</span>`, sub: '几何年化' },
    { k: '年化波动率', v: `${vol.toFixed(1)}%`, sub: vol > 100 ? '极高波动' : vol > 60 ? '高波动' : vol > 35 ? '中波动' : '低波动' },
    { k: '夏普比率', v: `<span class="${tone(sh)}">${num(sh, 2)}</span>`, sub: '无风险利率 0' },
    { k: '索提诺比率', v: `<span class="${tone(so)}">${num(so, 2)}</span>`, sub: '仅计下行风险' },
    { k: '最大回撤', v: `<span class="down">-${(mdd.mdd * 100).toFixed(2)}%</span>`, sub: `${dateMD(mdd.peak ? candles[mdd.peakIdx].t : Date.now())} → ${dateMD(candles[mdd.troughIdx].t)}` },
    { k: '当前回撤', v: `<span class="down">-${(((hi - last) / hi) * 100).toFixed(2)}%</span>`, sub: `距区间高点 ${fmtPrice(hi)}` },
    { k: 'VaR 95%', v: `<span class="down">-${(v95 * 100).toFixed(2)}%</span>`, sub: `CVaR -${(cv95 * 100).toFixed(2)}%` },
    { k: 'RSI(14)', v: rsiNow == null ? '—' : `<span class="${rsiNow > 70 ? 'down' : rsiNow < 30 ? 'up' : ''}">${rsiNow.toFixed(1)}</span>`, sub: rsiNow > 70 ? '超买区' : rsiNow < 30 ? '超卖区' : '中性区' },
    { k: '区间振幅', v: `${(((hi - lo) / lo) * 100).toFixed(1)}%`, sub: `低 ${fmtPrice(lo)}` },
    { k: '偏度 / 峰度', v: `${num(ta.skewness(rets), 2)} / ${num(ta.kurtosis(rets), 2)}`, sub: '日收益分布形态' },
    { k: '上涨天数', v: `${((rets.filter((r) => r > 0).length / rets.length) * 100).toFixed(1)}%`, sub: `${rets.filter((r) => r > 0).length} / ${rets.length} 天` },
    { k: 'MA20 / MA50', v: `${sma20[sma20.length - 1] ? fmtPrice(sma20[sma20.length - 1]) : '—'}`, sub: `MA50 ${sma50[sma50.length - 1] ? fmtPrice(sma50[sma50.length - 1]) : '—'}` },
    { k: '市值', v: `$${compact(coin.marketCap)}`, sub: `排名 #${coin.rank || '—'}` },
    { k: '24H 成交额', v: `$${compact(coin.volume)}`, sub: `占市值 ${coin.marketCap ? ((coin.volume / coin.marketCap) * 100).toFixed(2) : '—'}%` },
  ];
  $('#stats').innerHTML = stats.map((s) => `<div class="stat"><div class="k">${s.k}</div><div class="v">${s.v}</div><div class="sub">${s.sub}</div></div>`).join('');

  renderInsights({ closes, rets, last, mdd, vol, sh, so, rsiNow, sma20, sma50, rangeRet, v95, cvar: cv95, coin });
}

function renderInsights(s) {
  const items = [];
  const ma20 = s.sma20[s.sma20.length - 1];
  const ma50 = s.sma50[s.sma50.length - 1];
  const last = s.last;

  if (ma20 && ma50) {
    if (last > ma20 && ma20 > ma50) items.push({ tone: 'up', title: '趋势：多头排列', text: `价格 ${usd(last)} 位于 MA20（${fmtPrice(ma20)}）与 MA50（${fmtPrice(ma50)}）之上，且 MA20 > MA50，中期趋势偏强。` });
    else if (last < ma20 && ma20 < ma50) items.push({ tone: 'down', title: '趋势：空头排列', text: `价格低于 MA20 与 MA50，且 MA20 < MA50，中期趋势偏弱，反弹需先收复均线。` });
    else items.push({ tone: 'flat', title: '趋势：均线纠缠', text: `价格在均线上下反复，MA20 / MA50 未形成明确排列，趋势处于震荡阶段。` });
  }

  if (s.rsiNow != null) {
    if (s.rsiNow >= 70) items.push({ tone: 'down', title: `RSI 超买（${s.rsiNow.toFixed(0)}）`, text: '短期买盘过热，历史上该区域常伴随回撤或横盘消化，追高性价比下降。' });
    else if (s.rsiNow <= 30) items.push({ tone: 'up', title: `RSI 超卖（${s.rsiNow.toFixed(0)}）`, text: '短期卖压集中释放，若配合放量长下影，易出现技术性反弹。' });
    else items.push({ tone: 'flat', title: `RSI 中性（${s.rsiNow.toFixed(0)}）`, text: '动量未进入极端区域，方向更多由资金与大盘环境决定。' });
  }

  items.push({
    tone: s.vol > 90 ? 'down' : 'flat',
    title: `波动率：年化 ${s.vol.toFixed(0)}%`,
    text: s.vol > 90 ? '波动处于极高位，仓位管理应显著低于常态，止损区间需放宽以免被噪音扫出。'
      : s.vol > 50 ? '波动偏高，适合波段而非高杠杆持仓，注意单日跳空风险。'
        : '波动相对温和，趋势策略的信号质量通常优于高波动阶段。',
  });

  items.push({
    tone: s.mdd.mdd > 0.4 ? 'down' : 'flat',
    title: `回撤风险：区间最大回撤 ${(s.mdd.mdd * 100).toFixed(1)}%`,
    text: `当前距区间高点回撤 ${(((Math.max(...s.closes) - s.last) / Math.max(...s.closes)) * 100).toFixed(1)}%。历史极端回撤提示该标的在逆风期可能承受的最大账面损失。`,
  });

  items.push({
    tone: s.sh > 1 ? 'up' : s.sh < 0 ? 'down' : 'flat',
    title: `风险调整收益：夏普 ${num(s.sh, 2)}`,
    text: s.sh > 1 ? '单位波动获得的回报较优，风险收益比处于可接受区间。'
      : s.sh > 0 ? '收益为正但不足以完全补偿所承担的波动，需结合持有周期判断。'
        : '区间内风险调整后收益为负，波动未转化为正向回报。',
  });

  items.push({
    tone: 'flat',
    title: `尾部风险：单日 VaR95 -${(s.v95 * 100).toFixed(2)}%`,
    text: `在 95% 置信度下，单日损失通常不超过 ${(s.v95 * 100).toFixed(2)}%；一旦突破该阈值，平均损失（CVaR）约 ${(s.cvar * 100).toFixed(2)}%。`,
  });

  $('#insights').innerHTML = items.map((i) => `
    <div class="stat" style="border-left:3px solid var(--${i.tone === 'up' ? 'up' : i.tone === 'down' ? 'down' : 'dim'})">
      <div class="k" style="color:var(--text);font-weight:600;font-size:12.5px">${esc(i.title)}</div>
      <div class="sub" style="color:var(--muted);font-size:12px;line-height:1.6;margin-top:6px">${esc(i.text)}</div>
    </div>`).join('');
}

/* ================= 主图 ================= */

function renderMain(candles, coin, hasVol) {
  const closes = candles.map((c) => c.c);
  const sma20 = ta.sma(closes, 20);
  const sma50 = ta.sma(closes, 50);
  const bb = ta.bollinger(closes, 20, 2);
  const labels = candles.map((c) => c.t);
  const xFormat = (t) => dateMD(t);
  const yFormat = (v) => fmtPrice(v);

  const legend = `
    <span><i style="background:${THEME.blue}"></i>MA20</span>
    <span><i style="background:${THEME.accent}"></i>MA50</span>
    <span><i style="background:${THEME.purple}"></i>布林带(20,2)</span>
    <span class="dim">${candles.length} 根日线</span>`;
  $('#main-legend').innerHTML = legend;

  if (store.chartType === 'candle') {
    mount('main', '#main-chart', candleChart, {
      candles,
      overlays: [{ data: sma20, color: THEME.blue }, { data: sma50, color: THEME.accent }],
      bands: [{ lower: bb.lower, upper: bb.upper, color: 'rgba(167,139,250,0.09)' }],
      volume: hasVol,
      xFormat, yFormat,
      onHover: (i) => {
        const c = candles[i];
        const up = c.c >= c.o;
        const chg = ((c.c - c.o) / c.o) * 100;
        return `<div><b>${dateYMD(c.t)}</b></div>
          <div class="row"><span class="k">开</span><b>${fmtPrice(c.o)}</b></div>
          <div class="row"><span class="k">高</span><b>${fmtPrice(c.h)}</b></div>
          <div class="row"><span class="k">低</span><b>${fmtPrice(c.l)}</b></div>
          <div class="row"><span class="k">收</span><b class="${up ? 'up' : 'down'}">${fmtPrice(c.c)}</b></div>
          <div class="row"><span class="k">涨跌</span><b class="${tone(chg)}">${pct(chg)}</b></div>
          ${c.v ? `<div class="row"><span class="k">量</span><b>${compact(c.v)}</b></div>` : ''}`;
      },
    });
  } else {
    const first = closes[0];
    mount('main', '#main-chart', lineChart, {
      labels,
      series: [{ data: closes, color: closes[closes.length - 1] >= first ? THEME.up : THEME.down, fill: true, width: 2 }],
      bands: [{ lower: bb.lower, upper: bb.upper, color: 'rgba(167,139,250,0.10)', stroke: 'rgba(167,139,250,0.45)' }],
      yFormat, xFormat,
      onHover: (i) => `<div><b>${dateYMD(labels[i])}</b></div>
        <div class="row"><span class="k">收盘</span><b>${usd(closes[i])}</b></div>
        <div class="row"><span class="k">区间</span><b class="${tone((closes[i] / first - 1) * 100)}">${pct((closes[i] / first - 1) * 100)}</b></div>`,
    });
  }
}

/* ================= 震荡指标 ================= */

function renderOscillators(candles) {
  const closes = candles.map((c) => c.c);
  const labels = candles.map((c) => c.t);
  const xFormat = (t) => dateMD(t);

  const rsiArr = ta.rsi(closes, 14);
  const now = rsiArr[rsiArr.length - 1];
  const badge = $('#rsi-now');
  badge.className = `pill ${now > 70 ? 'down' : now < 30 ? 'up' : 'flat'}`;
  badge.textContent = now == null ? '—' : `${now.toFixed(1)} ${now > 70 ? '超买' : now < 30 ? '超卖' : '中性'}`;
  mount('rsi', '#rsi-chart', lineChart, {
    labels,
    series: [{ data: rsiArr, color: THEME.purple, width: 1.8 }],
    markers: [{ value: 70, color: 'rgba(246,70,93,0.5)' }, { value: 30, color: 'rgba(34,201,138,0.5)' }, { value: 50, color: 'rgba(214,232,255,0.12)' }],
    padding: { t: 10, r: 12, b: 22, l: 38 },
    yFormat: (v) => v.toFixed(0),
    xFormat,
    onHover: (i) => `<div><b>${dateYMD(labels[i])}</b></div><div class="row"><span class="k">RSI</span><b>${rsiArr[i]?.toFixed(1) ?? '—'}</b></div>`,
  });

  const m = ta.macd(closes, 12, 26, 9);
  const hist = m.hist[m.hist.length - 1];
  const mbadge = $('#macd-now');
  mbadge.className = `pill ${hist > 0 ? 'up' : 'down'}`;
  mbadge.textContent = hist == null ? '—' : `${hist > 0 ? '多头' : '空头'} 柱 ${hist >= 0 ? '+' : ''}${fmtPrice(hist)}`;
  mount('macd', '#macd-chart', lineChart, {
    labels,
    series: [
      { data: m.hist, color: 'rgba(167,139,250,0.85)', width: 1.2 },
      { data: m.line, color: THEME.blue, width: 1.8 },
      { data: m.signal, color: THEME.accent, width: 1.6 },
    ],
    markers: [{ value: 0, color: 'rgba(214,232,255,0.16)' }],
    padding: { t: 10, r: 12, b: 22, l: 52 },
    yFormat: (v) => fmtPrice(v),
    xFormat,
    onHover: (i) => `<div><b>${dateYMD(labels[i])}</b></div>
      <div class="row"><span class="k">MACD</span><b>${m.line[i] != null ? fmtPrice(m.line[i]) : '—'}</b></div>
      <div class="row"><span class="k">Signal</span><b>${m.signal[i] != null ? fmtPrice(m.signal[i]) : '—'}</b></div>
      <div class="row"><span class="k">柱</span><b class="${tone(m.hist[i])}">${m.hist[i] != null ? fmtPrice(m.hist[i]) : '—'}</b></div>`,
  });
}

/* ================= 分布 / 波动率 ================= */

function renderDistribution(candles) {
  const rets = ta.returns(candles.map((c) => c.c)).map((r) => r * 100);
  const bins = makeBins(rets, 26);
  const meanR = ta.mean(rets), sd = ta.std(rets);
  $('#dist-hint').innerHTML = `均值 ${meanR.toFixed(2)}% · 标准差 ${sd.toFixed(2)}% · 样本 ${rets.length} 天`;
  mount('dist', '#dist-chart', histogram, {
    bins,
    colorOf: (b) => ((b.x0 + b.x1) / 2 >= 0 ? THEME.up : THEME.down),
    xTicks: [
      { v: bins[0].x0, label: `${bins[0].x0.toFixed(1)}%` },
      { v: 0, label: '0%' },
      { v: bins[bins.length - 1].x1, label: `${bins[bins.length - 1].x1.toFixed(1)}%` },
    ],
  });
}

function renderRollingVol(candles) {
  const rets = ta.returns(candles.map((c) => c.c));
  const rv = ta.rollingVol(rets, 30, 365).map((v) => (v == null ? null : v * 100));
  const labels = candles.slice(1).map((c) => c.t);
  const valid = rv.filter((v) => v != null);
  const cur = valid[valid.length - 1] || 0;
  const max = valid.length ? Math.max(...valid) : 0;
  $('#vol-hint').innerHTML = `当前 ${cur.toFixed(1)}% · 区间峰值 ${max.toFixed(1)}% · 分位 ${max ? ((cur / max) * 100).toFixed(0) : 0}%`;
  mount('vol', '#vol-chart', lineChart, {
    labels,
    series: [{ data: rv, color: THEME.cyan, fill: true, width: 1.8 }],
    padding: { t: 10, r: 12, b: 22, l: 44 },
    yFormat: (v) => `${v.toFixed(0)}%`,
    xFormat: (t) => dateMD(t),
    onHover: (i) => `<div><b>${dateYMD(labels[i])}</b></div><div class="row"><span class="k">30 日年化波动率</span><b>${rv[i] != null ? rv[i].toFixed(1) + '%' : '—'}</b></div>`,
  });
}

/* ================= 月度热力图 ================= */

function renderMonthly(candles) {
  const monthly = ta.monthlyReturns(candles);
  const years = [...new Set(monthly.map((m) => m.year))].sort();
  const matrix = years.map((y) => {
    const row = new Array(12).fill(null);
    for (const m of monthly) if (m.year === y) row[m.month] = m.ret;
    return row;
  });
  const labels = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
  const win = monthly.filter((m) => m.ret > 0).length;
  $('#month-hint').textContent = monthly.length ? `${monthly.length} 个月 · 上涨 ${win} 个月（${((win / monthly.length) * 100).toFixed(0)}%）` : '';
  mount('month', '#month-chart', heatmap, {
    labels,
    rowLabels: years.map(String),
    matrix,
    padding: { t: 20, r: 6, b: 6, l: 40 },
    color: (v) => {
      const t = Math.max(-0.3, Math.min(0.3, v)) / 0.3;
      const a = Math.abs(t) * 0.85 + 0.06;
      return t >= 0 ? `rgba(34,201,138,${a})` : `rgba(246,70,93,${a})`;
    },
    cellText: (v) => `${(v * 100).toFixed(0)}`,
  });
}

/* ================= 明细表 ================= */

function renderDetail(candles) {
  const rows = candles.slice(-30).reverse();
  $('#detail-body').innerHTML = rows.map((c) => {
    const chg = ((c.c - c.o) / c.o) * 100;
    const amp = c.l ? ((c.h - c.l) / c.l) * 100 : 0;
    return `<tr>
      <td>${dateYMD(c.t)}</td>
      <td class="mono">${fmtPrice(c.o)}</td>
      <td class="mono">${fmtPrice(c.h)}</td>
      <td class="mono">${fmtPrice(c.l)}</td>
      <td class="mono"><b>${fmtPrice(c.c)}</b></td>
      <td class="${tone(chg)}">${pct(chg)}</td>
      <td class="mono dim">${amp.toFixed(2)}%</td>
      <td class="mono dim">${c.v ? compact(c.v) : '—'}</td>
    </tr>`;
  }).join('');
  store.detail = candles;
}

/* ================= 基准对比（BTC） ================= */

async function loadBench(candles, coin, days) {
  if (coin.id === 'bitcoin') { store.bench = null; return; }
  try {
    const r = await api.getHistory('bitcoin', days);
    const benchCandles = ta.toDailyOHLC(r.data.series);
    const a = ta.returns(candles.map((c) => c.c));
    const b = ta.returns(benchCandles.map((c) => c.c));
    const { beta, alpha, corr } = ta.betaAlpha(a, b, 0, 365);
    store.bench = { beta, alpha, corr };
    const box = $('#stats');
    const add = (k, v, sub) => {
      const d = document.createElement('div');
      d.className = 'stat';
      d.innerHTML = `<div class="k">${k}</div><div class="v">${v}</div><div class="sub">${sub}</div>`;
      box.appendChild(d);
    };
    add('Beta (vs BTC)', num(beta, 2), beta > 1 ? '放大大盘波动' : beta > 0 ? '弱于大盘波动' : '与大盘反向');
    add('Alpha (年化)', `<span class="${tone(alpha * 100)}">${pct(alpha * 100)}</span>`, '相对 BTC 超额');
    add('与 BTC 相关性', num(corr, 2), corr > 0.8 ? '高度同步' : corr > 0.5 ? '中度相关' : '相对独立');
  } catch { /* 忽略 */ }
}

/* ================= 相关性矩阵 ================= */

async function loadCorrelation() {
  const bar = $('#corr-progress');
  const top = store.coins.slice(0, 10);
  if (top.length < 2) return;
  const series = [];
  for (let i = 0; i < top.length; i++) {
    bar.style.width = `${((i) / top.length) * 100}%`;
    try {
      const r = await api.getHistory(top[i].id, 30);
      const daily = ta.toDailyOHLC(r.data.series).map((c) => c.c);
      if (daily.length > 5) series.push({ name: top[i].symbol, values: daily });
    } catch { /* 跳过 */ }
    await new Promise((res) => setTimeout(res, 250));
  }
  bar.style.width = '100%';
  if (series.length < 2) return;
  const matrix = ta.correlationMatrix(series);
  mount('corr', '#corr-chart', heatmap, {
    labels: series.map((s) => s.name),
    matrix,
    padding: { t: 22, r: 6, b: 6, l: 42 },
    cellText: (v) => v.toFixed(2),
  });
}

/* ================= 多标的对比 ================= */

async function loadCompare() {
  const ids = [...new Set([store.coin?.id, ...store.compare].filter(Boolean))].slice(0, 8);
  const series = [];
  for (const id of ids) {
    try {
      const r = await api.getHistory(id, store.days);
      const daily = ta.toDailyOHLC(r.data.series);
      if (daily.length < 2) continue;
      series.push({ id, name: (store.byId.get(id)?.symbol) || id.toUpperCase(), values: daily.map((c) => c.c), ts: daily.map((c) => c.t) });
    } catch { /* 跳过 */ }
    await new Promise((res) => setTimeout(res, 220));
  }
  if (!series.length) return;
  const len = Math.min(...series.map((s) => s.values.length));
  const labels = series[0].ts.slice(0, len);
  const data = series.map((s, i) => {
    const v = s.values.slice(0, len);
    const base = v[0] || 1;
    return { name: s.name, data: v.map((x) => (x / base) * 100), color: PALETTE[i % PALETTE.length] };
  });
  $('#cmp-legend').innerHTML = data.map((d, i) => `<span><i style="background:${d.color}"></i>${esc(d.name)} <b class="${tone(d.data[d.data.length - 1] - 100)}">${pct(d.data[d.data.length - 1] - 100)}</b></span>`).join('');
  mount('cmp', '#cmp-chart', lineChart, {
    labels,
    series: data,
    padding: { t: 12, r: 14, b: 24, l: 46 },
    yFormat: (v) => v.toFixed(0),
    xFormat: (t) => dateMD(t),
    onHover: (i) => `<div><b>${dateYMD(labels[i])}</b></div>` + data.map((d) => `<div class="row"><span class="k" style="color:${d.color}">${esc(d.name)}</span><b class="${tone(d.data[i] - 100)}">${pct(d.data[i] - 100)}</b></div>`).join(''),
  });
}

/* ================= 蒙特卡洛 ================= */

function runMonteCarlo(candles) {
  const closes = candles.map((c) => c.c);
  const mc = ta.monteCarlo(closes, { days: store.mcDays, sims: 500, seed: 20240915 });
  if (!mc) return;
  const start = Date.now();
  const labels = Array.from({ length: mc.days + 1 }, (_, i) => start + i * 86400000);
  $('#mc-hint').innerHTML = `${mc.sims} 条路径 · 年化漂移 ${(mc.muAnnual * 100).toFixed(1)}% · 年化波动 ${(mc.sigmaAnnual * 100).toFixed(1)}%`;
  mount('mc', '#mc-chart', lineChart, {
    labels,
    series: [{ data: mc.p50, color: THEME.accent, width: 2.2 }],
    bands: [
      { lower: mc.p05, upper: mc.p95, color: 'rgba(76,141,255,0.10)', stroke: 'rgba(76,141,255,0.35)' },
      { lower: mc.p25, upper: mc.p75, color: 'rgba(247,147,26,0.16)' },
    ],
    markers: [{ value: mc.s0, color: 'rgba(214,232,255,0.24)', label: '当前价' }],
    padding: { t: 12, r: 14, b: 24, l: 56 },
    yFormat: (v) => fmtPrice(v),
    xFormat: (t) => dateMD(t),
    onHover: (i) => `<div><b>${i === 0 ? '当前' : `第 ${i} 天`}</b></div>
      <div class="row"><span class="k">P95</span><b>${usd(mc.p95[i])}</b></div>
      <div class="row"><span class="k">P75</span><b>${usd(mc.p75[i])}</b></div>
      <div class="row"><span class="k">中位</span><b>${usd(mc.p50[i])}</b></div>
      <div class="row"><span class="k">P25</span><b>${usd(mc.p25[i])}</b></div>
      <div class="row"><span class="k">P05</span><b>${usd(mc.p05[i])}</b></div>`,
  });
  const s = mc.summary;
  const upProb = s.probUp * 100;
  $('#mc-stats').innerHTML = [
    { k: '当前价格', v: usd(mc.s0), sub: `模拟 ${mc.days} 天 / ${mc.sims} 次` },
    { k: '中位预期价', v: usd(s.p50), sub: `相对当前 ${pct((s.p50 / mc.s0 - 1) * 100)}` },
    { k: '期望价格', v: usd(s.mean), sub: `相对当前 ${pct((s.mean / mc.s0 - 1) * 100)}` },
    { k: '乐观情形 P95', v: `<span class="up">${usd(s.p95)}</span>`, sub: `+${((s.p95 / mc.s0 - 1) * 100).toFixed(1)}%` },
    { k: '悲观情形 P05', v: `<span class="down">${usd(s.p05)}</span>`, sub: `${((s.p05 / mc.s0 - 1) * 100).toFixed(1)}%` },
    { k: '上涨概率', v: `<span class="${upProb >= 50 ? 'up' : 'down'}">${upProb.toFixed(1)}%</span>`, sub: '终值高于当前价' },
    { k: '80% 置信区间', v: `${fmtPrice(s.p05)} ~ ${fmtPrice(s.p95)}`, sub: 'P05 ~ P95' },
    { k: '年内波动假设', v: `${(mc.sigmaAnnual * 100).toFixed(1)}%`, sub: '由历史收益估计' },
  ].map((x) => `<div class="stat"><div class="k">${x.k}</div><div class="v">${x.v}</div><div class="sub">${x.sub}</div></div>`).join('');
}

/* ================= 交互 ================= */

$('#coin-sel').addEventListener('change', (e) => {
  store.coin = store.byId.get(e.target.value) || { id: e.target.value, symbol: e.target.value.toUpperCase(), name: e.target.value };
  run();
});
$('#days-sel').addEventListener('change', (e) => { store.days = +e.target.value; run(); });
$('#chart-type').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  $('#chart-type').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
  store.chartType = b.dataset.type;
  const hasVol = store.candles.some((c) => c.v > 0);
  renderMain(store.candles, store.coin, hasVol);
});
$('#compare-sel').addEventListener('change', (e) => {
  store.compare = [...e.target.selectedOptions].map((o) => o.value);
  loadCompare();
});
$('#btn-run').addEventListener('click', () => run());
$('#btn-corr').addEventListener('click', () => loadCorrelation());
$('#btn-mc').addEventListener('click', () => runMonteCarlo(store.candles));
$('#mc-days').addEventListener('change', (e) => { store.mcDays = +e.target.value; runMonteCarlo(store.candles); });
$('#btn-back').addEventListener('click', () => { location.href = 'board.html'; });
$('#btn-export').addEventListener('click', () => {
  const rows = [['日期', '开盘', '最高', '最低', '收盘', '涨跌%', '振幅%', '成交量']];
  for (const c of store.detail || []) rows.push([
    dateYMD(c.t), c.o, c.h, c.l, c.c, (((c.c - c.o) / c.o) * 100).toFixed(2),
    (c.l ? ((c.h - c.l) / c.l) * 100 : 0).toFixed(2), c.v || '',
  ]);
  downloadCSV(`lakbtc-${store.coin?.id || 'coin'}-${store.days}d.csv`, rows);
  toast('已导出日线明细');
});

init();
