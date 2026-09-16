/**
 * 行业指数 · 数据页
 *
 * 数据来源：`data/index-latest.json`
 *   —— 由 `scripts/build-index.js` 生成（每期同时归档为 index-values-<日期>.json）
 *   —— 原始数据：`data/beatport-charts-<日期>.json`（Beatport 公开流派页解析）
 *
 * 🔴 口径（与 INDUSTRY-INDEX.md v0.3 §3 一致，页面必须原样呈现，不得简化掉）：
 *   D1 集中度 —— 基于「榜单在榜曲目数」，是**曝光集中度**，不是销量集中度
 *   A1 内容供给 —— 是「**榜单新鲜度**」这一**代理指标**，不是新发行量
 *   本期未计算 A2（换手率）与 D3（固化度）—— 需两期快照对比
 */
import { barChart } from './core/charts.js';
import { dateTime, timeHM } from './core/format.js';

const $ = (id) => document.getElementById(id);

const CFG = { dataUrl: 'data/index-latest.json' };

const state = { data: null, charts: [] };

const pct1 = (v) => (v == null ? '—' : (v * 100).toFixed(1) + '%');
const fix = (v, d = 4) => (v == null ? '—' : v.toFixed(d));

async function load() {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  try {
    const res = await fetch(CFG.dataUrl + '?t=' + Date.now(), { cache: 'no-store', signal: ctl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------ KPI ------------------------------ */

function renderKpis() {
  const d = state.data;
  const fams = (d.families || []).filter((f) => f.tracks);
  const genres = (d.genres || []).filter((g) => g.tracks);

  const tracks = fams.reduce((s, f) => s + f.tracks, 0);
  $('kpi-families').textContent = fams.length;
  $('kpi-genres').textContent = genres.length;
  $('kpi-tracks').textContent = tracks.toLocaleString('en-US');

  // 最集中 / 最分散（按厂牌 Top10% 份额）
  const byShare = [...fams].sort((a, b) => b.D1.labelTop10Share - a.D1.labelTop10Share);
  if (byShare.length) {
    const hi = byShare[0];
    const lo = byShare[byShare.length - 1];
    $('kpi-conc-high').textContent = pct1(hi.D1.labelTop10Share);
    $('kpi-conc-high-foot').textContent = hi.label;
    $('kpi-conc-low').textContent = pct1(lo.D1.labelTop10Share);
    $('kpi-conc-low-foot').textContent = lo.label;
  }

  // 最活跃（中位年龄最小）
  const byAge = fams.filter((f) => f.A1.medianAgeDays != null).sort((a, b) => a.A1.medianAgeDays - b.A1.medianAgeDays);
  if (byAge.length) {
    $('kpi-fresh').textContent = byAge[0].A1.medianAgeDays + ' 天';
    $('kpi-fresh-foot').textContent = byAge[0].label;
  }
}

/* ------------------------------ 图表 ------------------------------ */

function drawBars() {
  const fams = (state.data.families || []).filter((f) => f.tracks);

  state.charts.forEach((c) => c.destroy && c.destroy());
  state.charts = [];

  // ⚠️ 切勿在 padding 里指定 `l`：charts.js 的 barChart 用
  //    `Object.assign({ l: cfg.labelWidth }, cfg.padding)` 计算左侧留白，
  //    传入 padding.l 会把它覆盖掉，导致系列名被画到画布外（实测踩过）。
  const common = { labelWidth: 108, padding: { t: 8, r: 78, b: 8 }, gap: 7 };

  // 每张图各自按自己的指标排序 —— 混用同一顺序会让读者误判「上长下短」
  const sortBy = (pick, asc = false) =>
    [...fams].sort((a, b) => (asc ? pick(a) - pick(b) : pick(b) - pick(a)));

  const mk = (canvasId, sorted, pick, color, fmt) =>
    barChart($(canvasId), {
      ...common,
      items: sorted.map((f) => ({ label: f.label, value: pick(f) ?? 0, color })),
      valueFormat: fmt,
    });

  state.charts.push(
    mk('chart-share', sortBy((f) => f.D1.labelTop10Share ?? 0), (f) => f.D1.labelTop10Share, '#00e5ff', (v) => pct1(v))
  );
  state.charts.push(
    mk('chart-gini', sortBy((f) => f.D1.labelGini ?? 0), (f) => f.D1.labelGini, '#a855f7', (v) => fix(v))
  );
  // 新鲜度：数值越小越新，故**升序**，这样最活跃的排在最上面
  state.charts.push(
    mk('chart-fresh', sortBy((f) => f.A1.medianAgeDays ?? 1e9, true), (f) => f.A1.medianAgeDays, '#00ff9d', (v) => Math.round(v) + ' 天')
  );
}

/* ---------------------------- 流派明细 ---------------------------- */

let sortKey = 'labelTop10Share';

function renderGenres() {
  const rows = (state.data.genres || []).filter((g) => g.tracks).slice();

  const pick = (g) => {
    switch (sortKey) {
      case 'name': return g.name;
      case 'tracks': return -g.tracks;
      case 'labels': return -g.labels;
      case 'gini': return -(g.D1.labelGini ?? 0);
      case 'artistShare': return -(g.D1.artistTop10Share ?? 0);
      case 'medianAge': return g.A1.medianAgeDays ?? 1e9;
      case 'fresh30': return -(g.A1.freshShare30d ?? 0);
      default: return -(g.D1.labelTop10Share ?? 0);
    }
  };
  rows.sort((a, b) => {
    const x = pick(a);
    const y = pick(b);
    if (typeof x === 'string') return x.localeCompare(y);
    return x - y;
  });

  $('genre-body').innerHTML = rows
    .map((g) => {
      const top = g.D1.topLabels?.[0];
      const share = g.D1.labelTop10Share ?? 0;
      // 集中度越高越偏品红，越低越偏青 —— 仅作视觉提示，数值仍是唯一依据
      const tone = share >= 0.4 ? 'down' : share >= 0.3 ? '' : 'up';
      return `<tr>
        <td>${g.name}${g.name.includes('DJ Tools') ? ' <span class="mono" style="color:var(--muted);font-size:11px">(工具类)</span>' : ''}</td>
        <td class="mono">${g.tracks}</td>
        <td class="mono">${g.labels}</td>
        <td class="mono"><span class="pill ${tone}">${pct1(share)}</span></td>
        <td class="mono">${fix(g.D1.labelGini)}</td>
        <td class="mono">${pct1(g.D1.artistTop10Share)}</td>
        <td class="mono">${g.A1.medianAgeDays ?? '—'} 天</td>
        <td class="mono">${pct1(g.A1.freshShare30d)}</td>
        <td class="mono" style="color:var(--muted)">${top ? top[0] + ' (' + top[1] + ')' : '—'}</td>
      </tr>`;
    })
    .join('');
}

/* ---------------------------- 洞察 ---------------------------- */

/** 洞察**由数据推出**，不写死结论 —— 每期数据变化时文字自动跟着变 */
function renderInsights() {
  const fams = (state.data.families || []).filter((f) => f.tracks);
  const genres = (state.data.genres || []).filter((g) => g.tracks);
  const items = [];

  const byShare = [...fams].sort((a, b) => b.D1.labelTop10Share - a.D1.labelTop10Share);
  const byShareAsc = [...fams].sort((a, b) => a.D1.labelTop10Share - b.D1.labelTop10Share);
  const byGenreShare = [...genres].sort((a, b) => b.D1.labelTop10Share - a.D1.labelTop10Share);
  const byGenreShareAsc = [...genres].sort((a, b) => a.D1.labelTop10Share - b.D1.labelTop10Share);
  const byAge = [...genres].filter((g) => g.A1.medianAgeDays != null).sort((a, b) => a.A1.medianAgeDays - b.A1.medianAgeDays);
  const byAgeDesc = [...byAge].reverse();

  if (byGenreShare.length) {
    const g = byGenreShare[0];
    const top = g.D1.topLabels?.[0];
    items.push(
      `<b>最集中的流派：${g.name}</b> —— 前 10% 厂牌占据 <b>${pct1(g.D1.labelTop10Share)}</b> 的在榜曲目` +
      `${top ? `，其中「${top[0]}」一家就占 ${(top[1] / g.tracks * 100).toFixed(1)}%` : ''}。` +
      `该流派仅 ${g.labels} 个厂牌上榜，属于<b>小池子被少数玩家主导</b>的结构。`
    );
    const g2 = byGenreShareAsc[0];
    items.push(
      `<b>最分散的流派：${g2.name}</b> —— 前 10% 厂牌只占 <b>${pct1(g2.D1.labelTop10Share)}</b>（Gini ${fix(g2.D1.labelGini)}），` +
      `${g2.labels} 个厂牌共同上榜。这是<b>新厂牌最容易进入</b>的流派。`
    );
  }

  if (byAge.length) {
    const f = byAge[0];
    const l = byAgeDesc.filter((g) => !g.name.includes('DJ Tools'))[0];
    items.push(
      `<b>更新最快的流派：${f.name}</b> —— 在榜曲目发布时间的<b>中位数仅 ${f.A1.medianAgeDays} 天</b>，` +
      `${pct1(f.A1.freshShare30d)} 的曲目在最近 30 天内发布。` +
      (l ? `与之相对，<b>${l.name}</b> 的中位年龄达 <b>${l.A1.medianAgeDays} 天</b>。` : '')
    );
  }

  if (byShare.length) {
    const hi = byShare[0];
    const lo = byShareAsc[0];
    items.push(
      `<b>家族层面的分化</b>：${hi.label} 的厂牌集中度最高（${pct1(hi.D1.labelTop10Share)}，Gini ${fix(hi.D1.labelGini)}），` +
      `${lo.label} 最低（${pct1(lo.D1.labelTop10Share)}，Gini ${fix(lo.D1.labelGini)}）。` +
      `⚠️ 若把这两个家族合并成一个「电子音乐总指数」，<b>这个差异会被完全抹掉</b> —— 这就是方法论坚持分子流派的原因。`
    );
  }

  const tools = genres.find((g) => g.name.includes('DJ Tools'));
  if (tools) {
    items.push(
      `<b>需要说明的异常值</b>：<span class="mono">${tools.name}</span> 的中位年龄为 <b>${tools.A1.medianAgeDays} 天</b>，` +
      `远高于其他流派 —— 因为它收录的是 <b>loops / acapellas 等制作工具</b>，本就不按新曲节奏更新。` +
      `<b>这不是「流派老化」，是口径差异</b>，会拉高所属家族（Electronic / 其他）的数值。`
    );
  }

  $('insight-list').innerHTML = items.map((t) => `<li>${t}</li>`).join('');
}

/* ------------------------------ 渲染 ------------------------------ */

function renderAll() {
  renderKpis();
  drawBars();
  renderGenres();
  renderInsights();

  const d = state.data;
  $('foot-src').textContent =
    `指标生成于 ${dateTime(new Date(d.generatedAt).getTime())} · 原始数据抓取于 ${timeHM(new Date(d.sourceFetchedAt || d.asOf).getTime())} · ` +
    `来源：${d.sourceFile}（Beatport 公开流派页）· 方法论：${d.methodology}`;
  // ⚠️ 用**本地日期**显示：asOf 是 UTC 的 ISO 时间戳，直接 slice(0,10) 会出现
  //    「本地已是 17 日、页面却显示 16 日」的错位（与采集脚本的文件命名口径保持一致）。
  const asOfLocal = new Date(d.asOf).toLocaleDateString('zh-CN');
  $('status-slot').innerHTML = `<span class="pill flat">数据时点 ${asOfLocal}</span>`;
}

$('sort-slot').addEventListener('change', (e) => {
  sortKey = e.currentTarget.value;
  renderGenres();
});

load()
  .then((d) => {
    state.data = d;
    renderAll();
  })
  .catch((e) => {
    $('status-slot').innerHTML = '<span class="pill down">读取失败</span>';
    $('foot-src').textContent = '读取指数数据失败：' + (e.message || e);
  });
