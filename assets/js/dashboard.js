/** 实时看板首页 */
import * as api from './core/api.js';
import { lineChart, donutChart, barChart, gauge, sparkline, THEME } from './core/charts.js?v=3';
import { compact, usd, price as fmtPrice, pct, num, tone, el, esc, relTime, downloadCSV, debounce } from './core/format.js';
import { statusChip, bindNav, toast, banner } from './ui.js';

bindNav();

const $ = (s) => document.querySelector(s);
const chip = statusChip();
$('#status-slot').appendChild(chip);

const PALETTE = [THEME.accent, THEME.blue, THEME.purple, THEME.cyan, '#22c98a', '#f6465d', '#f0b90b', '#7dd3fc', '#fb923c', '#c084fc'];

const store = {
  coins: [],
  byId: new Map(),
  global: null,
  fng: null,
  hero: null,
  range: 7,
  sort: { key: 'marketCap', dir: -1 },
  query: '',
  limit: 100,
  movers: 'gainers',
  lastUpdate: 0,
  status: 'idle',
  provider: '—',
};

let heroChart = null;
let fngGauge = null;
let domChart = null;
let volChart = null;
const sparkCache = new Map();

/* ================= 状态 ================= */

function setStatus(status, provider) {
  store.status = status;
  if (provider) store.provider = provider;
  chip.setProvider(store.provider);
  chip.update(status, store.provider, store.lastUpdate);
}
setInterval(() => chip.update(store.status, store.provider, store.lastUpdate), 3000);

/* ================= KPI ================= */

function renderKpis() {
  const g = store.global || {};
  const btc = store.byId.get('bitcoin');
  const cards = [
    {
      label: '总市值',
      value: g.totalMarketCap ? `$${compact(g.totalMarketCap)}` : '—',
      foot: g.marketCapChange24h != null
        ? `<span class="pill ${tone(g.marketCapChange24h)}">${pct(g.marketCapChange24h)}</span><span class="dim">24H</span>`
        : '<span class="dim">全球加密市场</span>',
    },
    {
      label: '24H 成交量',
      value: g.totalVolume ? `$${compact(g.totalVolume)}` : '—',
      foot: g.totalMarketCap && g.totalVolume
        ? `<span class="dim">换手率 ${(g.totalVolume / g.totalMarketCap * 100).toFixed(2)}%</span>`
        : '<span class="dim">—</span>',
    },
    {
      label: 'BTC 市值占比',
      value: g.btcDominance != null ? `${g.btcDominance.toFixed(2)}%` : '—',
      foot: btc ? `<span class="dim">BTC ${usd(btc.price)}</span>` : '<span class="dim">—</span>',
    },
    {
      label: 'ETH 市值占比',
      value: g.ethDominance != null ? `${g.ethDominance.toFixed(2)}%` : '—',
      foot: '<span class="dim">山寨季参考指标</span>',
    },
    {
      label: '市场情绪',
      value: store.fng ? String(Math.round(store.fng.value)) : '—',
      foot: store.fng
        ? `<span class="pill ${store.fng.value >= 50 ? 'up' : 'down'}">${esc(store.fng.label || '')}</span>`
        : '<span class="dim">恐惧贪婪指数</span>',
    },
    {
      label: '追踪币种',
      value: String(store.coins.length || '—'),
      foot: g.activeCoins ? `<span class="dim">全网 ${g.activeCoins.toLocaleString()} 种</span>` : '<span class="dim">按市值排序</span>',
    },
  ];
  $('#kpis').innerHTML = cards.map((c) => `
    <div class="card kpi">
      <div class="kpi-label">${c.label}</div>
      <div class="kpi-value">${c.value}</div>
      <div class="kpi-foot">${c.foot}</div>
    </div>`).join('');
}

function renderFng() {
  const box = $('#fng-chart').parentElement;
  if (!store.fng) { $('#fng-label').textContent = '暂不可用'; box.innerHTML = '<div class="empty"><div class="big">—</div><div>情绪指数获取失败</div></div>'; return; }
  const v = store.fng.value;
  const label = v < 25 ? '极度恐惧' : v < 45 ? '恐惧' : v < 55 ? '中性' : v < 75 ? '贪婪' : '极度贪婪';
  if (fngGauge) fngGauge.destroy();
  fngGauge = gauge($('#fng-chart'), { value: v, label: label });
  $('#fng-label').innerHTML = `<b>${esc(store.fng.label || label)}</b> · 更新于 ${relTime(store.fng.ts)}`;
}

/* ================= 主图 ================= */

function setHero(coin) {
  store.hero = coin;
  $('#hero-icon').src = coin.image || '';
  $('#hero-name').textContent = coin.name;
  $('#hero-symbol').textContent = `${coin.symbol} / USD`;
  updateHeroPrice(coin);
  loadHeroChart();
}

function updateHeroPrice(coin) {
  const old = parseFloat($('#hero-price').dataset.v || '0');
  const node = $('#hero-price');
  node.textContent = usd(coin.price);
  node.dataset.v = coin.price;
  if (old && Math.abs(coin.price - old) > 1e-9) {
    node.classList.remove('flash-up', 'flash-down');
    void node.offsetWidth;
    node.classList.add(coin.price > old ? 'flash-up' : 'flash-down');
  }
  const c24 = coin.change24h;
  $('#hero-change').innerHTML = c24 != null
    ? `<span class="pill ${tone(c24)}">${pct(c24)}</span><span class="dim">24H</span>`
    : '<span class="dim">—</span>';
  const stats = [
    ['市值', `$${compact(coin.marketCap)}`],
    ['24H 成交额', `$${compact(coin.volume)}`],
    ['24H 高', coin.high24h ? usd(coin.high24h) : '—'],
    ['24H 低', coin.low24h ? usd(coin.low24h) : '—'],
    ['历史最高', coin.ath ? usd(coin.ath) : '—'],
    ['距高点', coin.athChange != null ? `<span class="${tone(coin.athChange)}">${pct(coin.athChange)}</span>` : '—'],
  ];
  $('#hero-stats').innerHTML = stats.map(([k, v]) => `<div class="hero-stat"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
}

async function loadHeroChart() {
  const coin = store.hero;
  if (!coin) return;
  const box = $('#hero-chart').parentElement;
  box.querySelector('.chart-tip')?.remove();
  const tip = el('div', { class: 'chart-tip' });
  box.appendChild(tip);

  let series = [];
  let src = '';
  try {
    const r = await api.getHistory(coin.id, store.range);
    series = r.data.series; src = r.data.source;
  } catch (e) {
    series = (coin.sparkline || []).map((p, i) => [Date.now() - (coin.sparkline.length - i) * 36e5, p]);
    src = '缓存';
  }
  if (!series.length) { box.innerHTML = '<div class="empty">暂无走势数据</div>'; return; }

  const data = series.map((p) => p[1]);
  const first = data[0], last = data[data.length - 1];
  const chg = first ? (last / first - 1) * 100 : 0;
  const lo = Math.min(...data), hi = Math.max(...data);
  const color = chg >= 0 ? THEME.up : THEME.down;

  $('#hero-legend').innerHTML = `
    <span><i style="background:${color}"></i>区间涨跌 <b class="${tone(chg)}">${pct(chg)}</b></span>
    <span class="dim">低 ${fmtPrice(lo)} · 高 ${fmtPrice(hi)}</span>
    <span class="dim">数据源 ${esc(src)}</span>`;

  if (!heroChart) {
    heroChart = lineChart($('#hero-chart'), {
      labels: series.map((p) => p[0]),
      series: [{ data, color, fill: true, width: 2 }],
      yFormat: (v) => (v >= 1000 ? compact(v, 1) : fmtPrice(v)),
      xFormat: (ts) => (store.range <= 1 ? new Date(ts).toTimeString().slice(0, 5) : `${new Date(ts).getMonth() + 1}/${new Date(ts).getDate()}`),
      onHover: (i) => `
        <div class="row"><span class="k">时间</span><b>${new Date(series[i][0]).toLocaleString('zh-CN', { hour12: false })}</b></div>
        <div class="row"><span class="k">价格</span><b>${usd(series[i][1])}</b></div>
        <div class="row"><span class="k">区间</span><b class="${tone((series[i][1] / first - 1) * 100)}">${pct((series[i][1] / first - 1) * 100)}</b></div>`,
    });
  } else {
    heroChart.update({
      labels: series.map((p) => p[0]),
      series: [{ data, color, fill: true, width: 2 }],
      xFormat: (ts) => (store.range <= 1 ? new Date(ts).toTimeString().slice(0, 5) : `${new Date(ts).getMonth() + 1}/${new Date(ts).getDate()}`),
      onHover: (i) => `
        <div class="row"><span class="k">时间</span><b>${new Date(series[i][0]).toLocaleString('zh-CN', { hour12: false })}</b></div>
        <div class="row"><span class="k">价格</span><b>${usd(series[i][1])}</b></div>
        <div class="row"><span class="k">区间</span><b class="${tone((series[i][1] / first - 1) * 100)}">${pct((series[i][1] / first - 1) * 100)}</b></div>`,
    });
  }
}

/* ================= 表格 ================= */

function filtered() {
  const q = store.query.trim().toLowerCase();
  let rows = store.coins.slice(0, store.limit);
  if (q) rows = store.coins.filter((c) => c.name.toLowerCase().includes(q) || c.symbol.toLowerCase().includes(q) || c.id.includes(q));
  const { key, dir } = store.sort;
  rows.sort((a, b) => {
    const va = a[key], vb = b[key];
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === 'string') return va.localeCompare(vb) * dir;
    return (va - vb) * dir;
  });
  return rows;
}

function renderTable() {
  const rows = filtered();
  const maxCap = Math.max(...store.coins.map((c) => c.marketCap || 0), 1);
  $('#table-count').textContent = `${rows.length} 个币种`;
  $('#market-body').innerHTML = rows.map((c, i) => {
    const t24 = tone(c.change24h);
    return `
      <tr data-id="${esc(c.id)}" data-symbol="${esc(c.symbol)}">
        <td><span class="rank">${c.rank || i + 1}</span></td>
        <td>
          <div class="coin-cell">
            <img src="${esc(c.image || '')}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
            <div>
              <div class="coin-name">${esc(c.name)}</div>
              <div class="coin-sym">${esc(c.symbol)}</div>
            </div>
          </div>
        </td>
        <td class="js-price mono">${fmtPrice(c.price)}</td>
        <td class="js-c1h ${tone(c.change1h)}">${c.change1h != null ? pct(c.change1h) : '—'}</td>
        <td class="js-c24 ${t24}"><b>${c.change24h != null ? pct(c.change24h) : '—'}</b></td>
        <td class="js-c7d ${tone(c.change7d)}">${c.change7d != null ? pct(c.change7d) : '—'}</td>
        <td class="mono">$${compact(c.marketCap)}</td>
        <td class="mono">$${compact(c.volume)}</td>
        <td class="mono dim">${c.supply ? `${compact(c.supply)} ${esc(c.symbol)}` : '—'}</td>
        <td><canvas class="spark js-spark" data-id="${esc(c.id)}"></canvas></td>
        <td><button class="btn icon js-detail" title="深度分析">↗</button></td>
      </tr>`;
  }).join('');
  drawSparks(rows);
}

function drawSparks(rows) {
  for (const c of rows) {
    const cv = document.querySelector(`.js-spark[data-id="${CSS.escape(c.id)}"]`);
    if (!cv || !c.sparkline?.length) continue;
    const data = c.sparkline.filter((v) => v != null);
    if (data.length < 2) continue;
    const up = data[data.length - 1] >= data[0];
    const inst = sparkline(cv, data, up ? THEME.up : THEME.down, { fill: true });
    sparkCache.set(c.id, inst);
  }
}

function updatePrices(map) {
  // map: { SYMBOL: {price, change24h, ...} }
  const touched = new Set();
  for (const [symbol, t] of Object.entries(map)) {
    if (!t || t.price == null) continue;
    const rows = document.querySelectorAll(`tr[data-symbol="${CSS.escape(symbol)}"]`);
    rows.forEach((tr) => {
      const coin = store.byId.get(tr.dataset.id);
      if (!coin) return;
      const old = coin.price;
      coin.price = t.price;
      if (t.change24h != null) coin.change24h = t.change24h;
      if (t.high24h != null) coin.high24h = t.high24h;
      if (t.low24h != null) coin.low24h = t.low24h;
      if (t.volume != null) coin.volume = t.volume;
      const cell = tr.querySelector('.js-price');
      if (cell) {
        cell.textContent = fmtPrice(t.price);
        cell.classList.remove('flash-up', 'flash-down');
        void cell.offsetWidth;
        cell.classList.add(t.price > old ? 'flash-up' : 'flash-down');
      }
      const c24 = tr.querySelector('.js-c24');
      if (c24 && t.change24h != null) {
        c24.className = `js-c24 ${tone(t.change24h)}`;
        c24.innerHTML = `<b>${pct(t.change24h)}</b>`;
      }
      touched.add(coin.id);
    });
    const coin = [...store.byId.values()].find((c) => c.symbol === symbol);
    if (coin && store.hero && coin.id === store.hero.id) updateHeroPrice(coin);
  }
  if (store.hero && touched.has(store.hero.id)) updateHeroPrice(store.hero);
  if (touched.size) {
    store.lastUpdate = Date.now();
    chip.update(store.status, store.provider, store.lastUpdate);
  }
  return touched;
}

/* ================= 榜单 / 结构图 ================= */

function renderMovers() {
  const list = store.coins.filter((c) => c.change24h != null && c.marketCap > 5e8);
  const sorted = [...list].sort((a, b) => (store.movers === 'gainers' ? b.change24h - a.change24h : a.change24h - b.change24h)).slice(0, 6);
  $('#movers').innerHTML = sorted.map((c) => `
    <div class="rank-item" data-id="${esc(c.id)}">
      <span class="dim">${store.movers === 'gainers' ? '▲' : '▼'}</span>
      <div class="r-name"><img src="${esc(c.image || '')}" alt="" onerror="this.style.visibility='hidden'"><span>${esc(c.symbol)}</span><span class="dim">${esc(c.name)}</span></div>
      <span class="mono dim">${fmtPrice(c.price)}</span>
      <span class="pill ${tone(c.change24h)}">${pct(c.change24h)}</span>
    </div>`).join('') || '<div class="empty">暂无数据</div>';
}

function renderStructure() {
  const top = store.coins.slice(0, 8);
  const restCap = store.coins.slice(8).reduce((a, c) => a + (c.marketCap || 0), 0);
  const items = top.map((c, i) => ({ label: c.symbol, value: c.marketCap || 0, color: PALETTE[i % PALETTE.length] }));
  if (restCap > 0) items.push({ label: '其他', value: restCap, color: 'rgba(214,232,255,0.18)' });
  const total = items.reduce((a, b) => a + b.value, 0);
  if (domChart) domChart.destroy();
  domChart = donutChart($('#dom-chart'), {
    items,
    centerValue: `$${compact(total)}`,
    centerLabel: '总市值 Top 100',
    onHover: (i) => `<div><b>${esc(items[i].label)}</b></div><div class="row"><span class="k">市值</span><b>$${compact(items[i].value)}</b></div><div class="row"><span class="k">占比</span><b>${(items[i].value / total * 100).toFixed(2)}%</b></div>`,
  });
  $('#dom-legend').innerHTML = top.map((c, i) => `<span><i style="background:${PALETTE[i % PALETTE.length]}"></i>${esc(c.symbol)} ${((c.marketCap || 0) / total * 100).toFixed(1)}%</span>`).join('');

  const vol = [...store.coins].sort((a, b) => (b.volume || 0) - (a.volume || 0)).slice(0, 10)
    .map((c, i) => ({ label: c.symbol, value: c.volume || 0, color: PALETTE[i % PALETTE.length] }));
  if (volChart) volChart.destroy();
  volChart = barChart($('#vol-chart'), {
    items: vol,
    horizontal: true,
    gap: 7,
    labelWidth: 52,
    valueFormat: (v) => `$${compact(v)}`,
  });
}

/* ================= 数据加载 ================= */

async function loadAll({ silent = false } = {}) {
  try {
    const mr = await api.getMarkets({ limit: store.limit });
    store.coins = mr.data.coins;
    store.byId = new Map(store.coins.map((c) => [c.id, c]));
    store.lastUpdate = Date.now();
    if (mr.stale) {
      $('#banner-slot').innerHTML = '';
      $('#banner-slot').appendChild(banner(`行情接口暂时不可用（${api.state.lastError || '网络错误'}），当前展示最近一次缓存数据。`));
    } else {
      $('#banner-slot').innerHTML = '';
    }
    api.state.usingMock = false;
    if (!store.hero) setHero(store.byId.get('bitcoin') || store.coins[0]);
    else if (store.byId.has(store.hero.id)) updateHeroPrice(store.byId.get(store.hero.id));
    renderKpis();
    renderTable();
    renderMovers();
    renderStructure();
    $('#footer-src').textContent = `数据源 ${mr.data.source} · ${new Date(mr.data.ts).toLocaleTimeString('zh-CN', { hour12: false })}`;
    startFeed();
  } catch (e) {
    $('#banner-slot').innerHTML = '';
    $('#banner-slot').appendChild(banner(`无法获取行情数据：${e.message}。请检查网络或稍后重试。`));
    if (!silent) toast('数据加载失败：' + e.message);
    setStatus('offline', '—');
  }

  try {
    const gr = await api.getGlobal();
    store.global = gr.data;
    renderKpis();
  } catch { /* 忽略 */ }

  try {
    const fr = await api.getFearGreed();
    store.fng = fr.data;
    renderFng();
    renderKpis();
  } catch { renderFng(); }
}

/* ================= 实时推送 ================= */

let feed = null;
function startFeed() {
  if (feed) return;
  feed = new api.RealtimeFeed(store.coins.slice(0, 60), (map, meta) => {
    if (meta?.meta) { setStatus(meta.status, meta.provider); return; }
    updatePrices(map);
    setStatus(meta.status, meta.provider);
  });
  feed.start();
}

/* ================= 交互 ================= */

$('#range-seg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  $('#range-seg').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
  store.range = +b.dataset.days;
  loadHeroChart();
});

$('#mover-seg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  $('#mover-seg').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
  store.movers = b.dataset.kind;
  renderMovers();
});

$('#market-table').querySelector('thead').addEventListener('click', (e) => {
  const th = e.target.closest('th[data-sort]');
  if (!th) return;
  const key = th.dataset.sort;
  store.sort = { key, dir: store.sort.key === key ? -store.sort.dir : -1 };
  document.querySelectorAll('#market-table th').forEach((x) => x.classList.remove('sorted'));
  th.classList.add('sorted');
  renderTable();
});

$('#market-body').addEventListener('click', (e) => {
  const tr = e.target.closest('tr');
  if (!tr) return;
  const coin = store.byId.get(tr.dataset.id);
  if (!coin) return;
  if (e.target.closest('.js-detail')) {
    location.href = `analytics.html?id=${encodeURIComponent(coin.id)}`;
    return;
  }
  setHero(coin);
  window.scrollTo({ top: Math.max(0, $('#hero-chart').getBoundingClientRect().top + window.scrollY - 120), behavior: 'smooth' });
});

$('#movers').addEventListener('click', (e) => {
  const item = e.target.closest('.rank-item');
  if (!item) return;
  location.href = `analytics.html?id=${encodeURIComponent(item.dataset.id)}`;
});

$('#search').addEventListener('input', debounce((e) => {
  store.query = e.target.value;
  renderTable();
}, 220));

$('#limit-sel').addEventListener('change', (e) => {
  store.limit = +e.target.value;
  loadAll({ silent: true });
});

$('#btn-refresh').addEventListener('click', () => {
  Object.keys(localStorage).filter((k) => k.startsWith('lak.cache.markets')).forEach((k) => localStorage.removeItem(k));
  loadAll({ silent: true });
  toast('已强制刷新行情');
});

let autoOn = true;
let autoTimer = setInterval(() => loadAll({ silent: true }), 60000);
$('#btn-auto').addEventListener('click', () => {
  autoOn = !autoOn;
  if (autoOn) autoTimer = setInterval(() => loadAll({ silent: true }), 60000);
  else clearInterval(autoTimer);
  $('#btn-auto').textContent = `自动 60s：${autoOn ? '开' : '关'}`;
});

$('#btn-export').addEventListener('click', () => {
  const rows = [['#', '名称', '代号', '价格(USD)', '1H%', '24H%', '7D%', '市值', '24H成交额', '流通量']];
  filtered().forEach((c, i) => rows.push([
    c.rank || i + 1, c.name, c.symbol, c.price,
    c.change1h != null ? c.change1h.toFixed(2) : '', c.change24h != null ? c.change24h.toFixed(2) : '',
    c.change7d != null ? c.change7d.toFixed(2) : '', Math.round(c.marketCap || 0), Math.round(c.volume || 0), Math.round(c.supply || 0),
  ]));
  downloadCSV(`lakbtc-market-${Date.now()}.csv`, rows);
  toast('已导出当前列表');
});

/* ================= 启动 ================= */

renderKpis();
loadAll();
