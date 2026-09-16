/**
 * 零依赖 Canvas 图表引擎
 * 支持：折线/面积/柱状/蜡烛图/迷你走势/环形/热力图/直方图/仪表盘
 */
import { price as fmtPrice } from './format.js';

export const THEME = {
  text: '#8ea3bd',
  textStrong: '#e6f1ff',
  grid: 'rgba(214,232,255,0.07)',
  axis: 'rgba(214,232,255,0.13)',
  up: '#00ff9d',
  down: '#ff2d95',
  accent: '#00e5ff',
  blue: '#4f86f7',
  purple: '#a855f7',
  cyan: '#22d3ee',
  panel: '#0d1018',
};

const FONT = "12px ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'Microsoft YaHei', sans-serif";
const FONT_SM = "11px ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'Microsoft YaHei', sans-serif";

/* ---------------- 基础设施 ---------------- */

class Surface {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0; this.h = 0;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas.parentElement || canvas);
    this.resize();
  }
  resize() {
    const parent = this.canvas.parentElement || this.canvas;
    const cssW = this.canvas.clientWidth || parent.clientWidth || 600;
    const cssH = this.canvas.clientHeight || parseFloat(getComputedStyle(this.canvas).height) || 240;
    if (!cssW || !cssH) return;
    this.w = cssW; this.h = cssH;
    this.canvas.width = Math.round(cssW * this.dpr);
    this.canvas.height = Math.round(cssH * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.onResize && this.onResize();
  }
  clear() {
    this.ctx.clearRect(0, 0, this.w, this.h);
  }
  destroy() { this.ro.disconnect(); }
}

function niceTicks(min, max, count = 5) {
  if (!isFinite(min) || !isFinite(max) || min === max) return [min];
  const range = max - min;
  const raw = range / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm >= 7.5 ? 10 : norm >= 3.5 ? 5 : norm >= 1.5 ? 2 : 1) * mag;
  const start = Math.ceil(min / step) * step;
  const ticks = [];
  for (let v = start; v <= max + step * 0.001; v += step) ticks.push(+v.toFixed(10));
  return ticks;
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function hexToRgba(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** 通用悬浮层（每个 canvas 容器一个） */
function tipFor(canvas) {
  const host = canvas.parentElement;
  let tip = host.querySelector('.chart-tip');
  if (!tip) {
    tip = document.createElement('div');
    tip.className = 'chart-tip';
    host.style.position = host.style.position || 'relative';
    host.appendChild(tip);
  }
  return tip;
}

function showTip(canvas, x, y, html) {
  const tip = tipFor(canvas);
  tip.innerHTML = html;
  tip.style.display = 'block';
  const host = canvas.parentElement;
  const hw = host.clientWidth;
  const tw = tip.offsetWidth;
  tip.style.left = `${Math.max(4, Math.min(hw - tw - 4, x + 14))}px`;
  tip.style.top = `${Math.max(4, y - tip.offsetHeight - 10)}px`;
}
function hideTip(canvas) { tipFor(canvas).style.display = 'none'; }

function attachHover(canvas, surface, opts) {
  const handler = (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    opts.move(x, y);
  };
  const leave = () => { opts.leave(); hideTip(canvas); };
  canvas.addEventListener('mousemove', handler);
  canvas.addEventListener('mouseleave', leave);
  canvas.addEventListener('touchmove', (e) => {
    const t = e.touches[0]; if (!t) return;
    const rect = canvas.getBoundingClientRect();
    opts.move(t.clientX - rect.left, t.clientY - rect.top);
  }, { passive: true });
  return () => {
    canvas.removeEventListener('mousemove', handler);
    canvas.removeEventListener('mouseleave', leave);
  };
}

/* ---------------- 折线 / 面积 ---------------- */

export function lineChart(canvas, cfg = {}) {
  const s = new Surface(canvas);
  const ctx = s.ctx;
  let hoverIdx = -1;
  let detachers = [];

  function extent() {
    let min = Infinity, max = -Infinity;
    for (const se of cfg.series || []) {
      for (let i = 0; i < se.data.length; i++) {
        const v = se.data[i];
        if (v == null || !isFinite(v)) continue;
        if (i !== undefined) { if (v < min) min = v; if (v > max) max = v; }
      }
    }
    for (const b of cfg.bands || []) {
      for (let i = 0; i < b.lower.length; i++) {
        const lo = b.lower[i], hi = b.upper[i];
        if (lo != null && isFinite(lo)) { if (lo < min) min = lo; }
        if (hi != null && isFinite(hi)) { if (hi > max) max = hi; }
      }
    }
    if (min === Infinity) { min = 0; max = 1; }
    if (min === max) { min *= 0.999; max = max * 1.001 || 1; }
    const pad = (max - min) * 0.08;
    return [min - pad, max + pad];
  }

  function draw() {
    if (!s.w || !s.h) return;
    s.clear();
    const pad = Object.assign({ t: 14, r: 12, b: 24, l: 56 }, cfg.padding);
    const W = s.w - pad.l - pad.r, H = s.h - pad.t - pad.b;
    if (W <= 0 || H <= 0) return;
    const labels = cfg.labels || [];
    const n = labels.length;
    const [min, max] = extent();
    const X = (i) => pad.l + (n <= 1 ? 0 : (i / (n - 1)) * W);
    const Y = (v) => pad.t + H - ((v - min) / (max - min)) * H;

    // 网格 + Y 轴
    ctx.font = FONT_SM; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (const t of niceTicks(min, max, 5)) {
      const y = Y(t);
      if (y < pad.t - 1 || y > pad.t + H + 1) continue;
      ctx.strokeStyle = THEME.grid; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pad.l, Math.round(y) + 0.5); ctx.lineTo(pad.l + W, Math.round(y) + 0.5); ctx.stroke();
      ctx.fillStyle = THEME.text;
      ctx.fillText((cfg.yFormat || fmtPrice)(t), pad.l - 8, y);
    }
    // X 轴标签
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const xTicks = Math.max(2, Math.min(7, Math.floor(W / 90)));
    for (let k = 0; k < xTicks; k++) {
      const i = Math.round((k / (xTicks - 1)) * (n - 1));
      if (i < 0 || i >= n) continue;
      ctx.fillStyle = THEME.text;
      ctx.fillText((cfg.xFormat || String)(labels[i], i), X(i), pad.t + H + 7);
    }

    // 区间带（布林 / 分位数）
    for (const b of cfg.bands || []) {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < n; i++) if (b.upper[i] != null) { const x = X(i), y = Y(b.upper[i]); started ? ctx.lineTo(x, y) : (ctx.moveTo(x, y), started = true); }
      for (let i = n - 1; i >= 0; i--) if (b.lower[i] != null) ctx.lineTo(X(i), Y(b.lower[i]));
      ctx.closePath();
      ctx.fillStyle = b.color || 'rgba(76,141,255,0.10)';
      ctx.fill();
      if (b.stroke) {
        ctx.strokeStyle = b.stroke; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
        for (const arr of [b.upper, b.lower]) {
          ctx.beginPath(); let st = false;
          for (let i = 0; i < n; i++) if (arr[i] != null) { const x = X(i), y = Y(arr[i]); st ? ctx.lineTo(x, y) : (ctx.moveTo(x, y), st = true); }
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
    }

    // 序列
    for (const se of cfg.series || []) {
      const { data, color = THEME.blue, width = 2, fill = false, dash = null } = se;
      ctx.save();
      ctx.beginPath(); ctx.rect(pad.l, pad.t - 2, W, H + 4); ctx.clip();
      if (fill) {
        const grad = ctx.createLinearGradient(0, pad.t, 0, pad.t + H);
        grad.addColorStop(0, hexToRgba(color, 0.28));
        grad.addColorStop(1, hexToRgba(color, 0));
        ctx.beginPath();
        let st = false;
        for (let i = 0; i < data.length; i++) {
          if (data[i] == null) continue;
          const x = X(i), y = Y(data[i]);
          st ? ctx.lineTo(x, y) : (ctx.moveTo(x, y), st = true);
        }
        ctx.lineTo(X(data.length - 1), pad.t + H);
        ctx.lineTo(X(0), pad.t + H);
        ctx.closePath();
        ctx.fillStyle = grad; ctx.fill();
      }
      ctx.beginPath();
      let started = false;
      if (dash) ctx.setLineDash(dash);
      for (let i = 0; i < data.length; i++) {
        if (data[i] == null) continue;
        const x = X(i), y = Y(data[i]);
        started ? ctx.lineTo(x, y) : (ctx.moveTo(x, y), started = true);
      }
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round'; ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // 水平参考线
    for (const m of cfg.markers || []) {
      const y = Y(m.value);
      if (y < pad.t || y > pad.t + H) continue;
      ctx.strokeStyle = m.color || 'rgba(214,232,255,0.28)';
      ctx.setLineDash(m.dash || [4, 4]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pad.l, y + 0.5); ctx.lineTo(pad.l + W, y + 0.5); ctx.stroke();
      ctx.setLineDash([]);
      if (m.label) {
        ctx.fillStyle = m.color || THEME.text; ctx.font = FONT_SM; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
        ctx.fillText(m.label, pad.l + 4, y - 3);
      }
    }

    // 十字准线
    if (hoverIdx >= 0 && hoverIdx < n) {
      const x = X(hoverIdx);
      ctx.strokeStyle = 'rgba(214,232,255,0.18)'; ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x + 0.5, pad.t); ctx.lineTo(x + 0.5, pad.t + H); ctx.stroke();
      ctx.setLineDash([]);
      for (const se of cfg.series || []) {
        const v = se.data[hoverIdx];
        if (v == null) continue;
        const y = Y(v);
        ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fillStyle = se.color || THEME.blue; ctx.fill();
        ctx.strokeStyle = THEME.panel; ctx.lineWidth = 2; ctx.stroke();
      }
    }
  }

  function setHover(x) {
    const pad = Object.assign({ t: 14, r: 12, b: 24, l: 56 }, cfg.padding);
    const W = s.w - pad.l - pad.r;
    const n = (cfg.labels || []).length;
    if (n < 1 || x < pad.l - 6 || x > pad.l + W + 6) { hoverIdx = -1; hideTip(canvas); return; }
    hoverIdx = Math.max(0, Math.min(n - 1, Math.round(((x - pad.l) / W) * (n - 1))));
  }

  detachers.push(attachHover(canvas, s, {
    move(x, y) {
      setHover(x);
      draw();
      if (hoverIdx >= 0 && cfg.onHover) {
        const res = cfg.onHover(hoverIdx);
        if (res) showTip(canvas, x, y, res);
        else hideTip(canvas);
      }
    },
    leave() { hoverIdx = -1; draw(); if (cfg.onLeave) cfg.onLeave(); },
  }));

  s.onResize = draw;
  draw();

  return {
    update(next) { cfg = Object.assign({}, cfg, next); draw(); },
    redraw: draw,
    destroy() { detachers.forEach((f) => f()); s.destroy(); },
  };
}

/* ---------------- 蜡烛图 + 成交量 ---------------- */

export function candleChart(canvas, cfg = {}) {
  const s = new Surface(canvas);
  const ctx = s.ctx;
  let hoverIdx = -1;
  let detachers = [];
  const volRatio = cfg.volRatio ?? 0.22;

  function draw() {
    if (!s.w || !s.h) return;
    s.clear();
    const candles = cfg.candles || [];
    const pad = Object.assign({ t: 14, r: 58, b: 22, l: 8 }, cfg.padding);
    const H = s.h - pad.t - pad.b;
    const W = s.w - pad.l - pad.r;
    if (!candles.length || W <= 0) return;
    const volH = cfg.volume ? H * volRatio : 0;
    const priceH = H - volH - 6;
    const n = candles.length;
    let min = Infinity, max = -Infinity, maxV = 0;
    for (const c of candles) { if (c.l < min) min = c.l; if (c.h > max) max = c.h; if (c.v > maxV) maxV = c.v; }
    for (const m of cfg.overlays || []) for (const v of m.data) if (v != null) { if (v < min) min = v; if (v > max) max = v; }
    for (const b of cfg.bands || []) {
      for (let i = 0; i < b.lower.length; i++) {
        if (b.lower[i] != null && b.lower[i] < min) min = b.lower[i];
        if (b.upper[i] != null && b.upper[i] > max) max = b.upper[i];
      }
    }
    const padv = (max - min) * 0.06 || 1;
    min -= padv; max += padv;
    const bw = W / n;
    const cw = Math.max(1, Math.min(14, bw * 0.68));
    const X = (i) => pad.l + bw * (i + 0.5);
    const Y = (v) => pad.t + priceH - ((v - min) / (max - min)) * priceH;
    const YV = (v) => pad.t + H - (maxV ? v / maxV : 0) * volH;

    ctx.font = FONT_SM; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    for (const t of niceTicks(min, max, 6)) {
      const y = Y(t);
      if (y < pad.t - 1 || y > pad.t + priceH + 1) continue;
      ctx.strokeStyle = THEME.grid; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pad.l, Math.round(y) + 0.5); ctx.lineTo(pad.l + W, Math.round(y) + 0.5); ctx.stroke();
      ctx.fillStyle = THEME.text;
      ctx.fillText((cfg.yFormat || fmtPrice)(t), pad.l + W + 8, y);
    }

    // 布林带
    for (const b of cfg.bands || []) {
      ctx.beginPath(); let st = false;
      for (let i = 0; i < n; i++) if (b.upper[i] != null) { const x = X(i), y = Y(b.upper[i]); st ? ctx.lineTo(x, y) : (ctx.moveTo(x, y), st = true); }
      for (let i = n - 1; i >= 0; i--) if (b.lower[i] != null) ctx.lineTo(X(i), Y(b.lower[i]));
      ctx.closePath();
      ctx.fillStyle = b.color || 'rgba(167,139,250,0.10)'; ctx.fill();
    }

    // 成交量
    if (cfg.volume) {
      for (let i = 0; i < n; i++) {
        const c = candles[i];
        const up = c.c >= c.o;
        ctx.fillStyle = hexToRgba(up ? THEME.up : THEME.down, hoverIdx === i ? 0.85 : 0.42);
        const y = YV(c.v || 0);
        ctx.fillRect(X(i) - cw / 2, y, cw, pad.t + H - y);
      }
      ctx.strokeStyle = THEME.grid; ctx.beginPath();
      ctx.moveTo(pad.l, Math.round(pad.t + H) + 0.5); ctx.lineTo(pad.l + W, Math.round(pad.t + H) + 0.5); ctx.stroke();
    }

    // K 线
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      const up = c.c >= c.o;
      const col = up ? THEME.up : THEME.down;
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
      const x = X(i);
      ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, Y(c.h)); ctx.lineTo(Math.round(x) + 0.5, Y(c.l)); ctx.stroke();
      const yo = Y(c.o), yc = Y(c.c);
      ctx.fillRect(x - cw / 2, Math.min(yo, yc), cw, Math.max(1, Math.abs(yc - yo)));
    }

    // 叠加均线
    for (const m of cfg.overlays || []) {
      ctx.beginPath(); let st = false;
      for (let i = 0; i < m.data.length; i++) {
        if (m.data[i] == null) continue;
        const x = X(i), y = Y(m.data[i]);
        st ? ctx.lineTo(x, y) : (ctx.moveTo(x, y), st = true);
      }
      ctx.strokeStyle = m.color; ctx.lineWidth = m.width || 1.4; ctx.stroke();
    }

    // X 轴
    ctx.fillStyle = THEME.text; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const step = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(W / 80))));
    for (let i = 0; i < n; i += step) {
      ctx.fillText((cfg.xFormat || String)(candles[i].t, i), X(i), pad.t + H + 5);
    }

    if (hoverIdx >= 0 && hoverIdx < n) {
      const x = X(hoverIdx);
      ctx.strokeStyle = 'rgba(214,232,255,0.2)'; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, pad.t); ctx.lineTo(Math.round(x) + 0.5, pad.t + H); ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  detachers.push(attachHover(canvas, s, {
    move(x, y) {
      const pad = Object.assign({ t: 14, r: 58, b: 22, l: 8 }, cfg.padding);
      const W = s.w - pad.l - pad.r;
      const n = (cfg.candles || []).length;
      hoverIdx = n ? Math.max(0, Math.min(n - 1, Math.floor(((x - pad.l) / W) * n))) : -1;
      draw();
      if (hoverIdx >= 0 && cfg.onHover) {
        const res = cfg.onHover(hoverIdx);
        res ? showTip(canvas, x, y, res) : hideTip(canvas);
      }
    },
    leave() { hoverIdx = -1; draw(); },
  }));

  s.onResize = draw;
  draw();
  return {
    update(next) { cfg = Object.assign({}, cfg, next); draw(); },
    destroy() { detachers.forEach((f) => f()); s.destroy(); },
  };
}

/* ---------------- 迷你走势线 ---------------- */

export function sparkline(canvas, data, color, opts = {}) {
  const s = new Surface(canvas);
  const ctx = s.ctx;
  function draw() {
    s.clear();
    if (!data.length || !s.w) return;
    let min = Infinity, max = -Infinity;
    for (const v of data) { if (v < min) min = v; if (v > max) max = v; }
    if (min === max) { min *= 0.999; max *= 1.001; }
    const pad = 3;
    const W = s.w - pad * 2, H = s.h - pad * 2;
    const X = (i) => pad + (i / (data.length - 1 || 1)) * W;
    const Y = (v) => pad + H - ((v - min) / (max - min)) * H;
    ctx.beginPath();
    for (let i = 0; i < data.length; i++) { const x = X(i), y = Y(data[i]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    if (opts.fill !== false) {
      ctx.lineTo(X(data.length - 1), pad + H); ctx.lineTo(X(0), pad + H); ctx.closePath();
      const g = ctx.createLinearGradient(0, pad, 0, pad + H);
      g.addColorStop(0, hexToRgba(color, 0.35)); g.addColorStop(1, hexToRgba(color, 0));
      ctx.fillStyle = g; ctx.fill();
      ctx.beginPath();
      for (let i = 0; i < data.length; i++) { const x = X(i), y = Y(data[i]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    }
    ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.lineJoin = 'round'; ctx.stroke();
    if (opts.dot !== false) {
      ctx.beginPath(); ctx.arc(X(data.length - 1), Y(data[data.length - 1]), 2.2, 0, Math.PI * 2);
      ctx.fillStyle = color; ctx.fill();
    }
  }
  s.onResize = draw;
  draw();
  return { destroy: () => s.destroy(), update: (d, c) => { data = d; color = c || color; draw(); } };
}

/* ---------------- 柱状图 ---------------- */

export function barChart(canvas, cfg = {}) {
  const s = new Surface(canvas);
  const ctx = s.ctx;
  let hoverIdx = -1;
  const items = () => cfg.items || [];
  function draw() {
    s.clear();
    const list = items();
    if (!list.length || !s.w) return;
    const pad = Object.assign({ t: 8, r: 60, b: 8, l: cfg.labelWidth || 62 }, cfg.padding);
    const W = s.w - pad.l - pad.r, H = s.h - pad.t - pad.b;
    const max = Math.max(...list.map((d) => Math.abs(d.value)), 1e-9);
    const gap = cfg.gap ?? 6;
    const bh = (H - gap * (list.length - 1)) / list.length;
    ctx.font = FONT_SM; ctx.textBaseline = 'middle';
    list.forEach((d, i) => {
      const y = pad.t + i * (bh + gap);
      const w = Math.max(2, (Math.abs(d.value) / max) * W);
      const color = d.color || (d.value >= 0 ? THEME.up : THEME.down);
      ctx.textAlign = 'right'; ctx.fillStyle = THEME.text;
      ctx.fillText(d.label, pad.l - 8, y + bh / 2);
      ctx.fillStyle = 'rgba(0,229,255,0.05)';
      roundRect(ctx, pad.l, y, W, bh, 4); ctx.fill();
      const g = ctx.createLinearGradient(pad.l, 0, pad.l + w, 0);
      g.addColorStop(0, hexToRgba(color, 0.55)); g.addColorStop(1, hexToRgba(color, hoverIdx === i ? 1 : 0.9));
      ctx.fillStyle = g;
      roundRect(ctx, pad.l, y, w, bh, 4); ctx.fill();
      ctx.textAlign = 'left'; ctx.fillStyle = THEME.textStrong;
      ctx.fillText((cfg.valueFormat || ((v) => v.toFixed(2)))(d.value), pad.l + w + 8, y + bh / 2);
    });
  }
  s.onResize = draw;
  draw();
  return { update(next) { cfg = Object.assign({}, cfg, next); draw(); }, destroy: () => s.destroy() };
}

/* ---------------- 环形图 ---------------- */

export function donutChart(canvas, cfg = {}) {
  const s = new Surface(canvas);
  const ctx = s.ctx;
  let hoverIdx = -1;
  function draw() {
    s.clear();
    const items = cfg.items || [];
    if (!items.length || !s.w) return;
    const total = items.reduce((a, b) => a + Math.abs(b.value), 0) || 1;
    const cx = s.w / 2, cy = s.h / 2;
    const R = Math.min(s.w, s.h) / 2 - 6;
    const r = R * (cfg.inner ?? 0.62);
    let a0 = -Math.PI / 2;
    items.forEach((d, i) => {
      const ang = (Math.abs(d.value) / total) * Math.PI * 2;
      const grow = hoverIdx === i ? 4 : 0;
      ctx.beginPath();
      ctx.arc(cx, cy, R + grow, a0, a0 + ang);
      ctx.arc(cx, cy, r, a0 + ang, a0, true);
      ctx.closePath();
      ctx.fillStyle = d.color || THEME.blue;
      ctx.globalAlpha = hoverIdx === -1 || hoverIdx === i ? 1 : 0.45;
      ctx.fill();
      ctx.globalAlpha = 1;
      a0 += ang;
    });
    ctx.textAlign = 'center';
    if (cfg.centerValue != null) {
      ctx.fillStyle = THEME.textStrong;
      ctx.font = `600 ${Math.round(R * 0.28)}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(cfg.centerValue, cx, cy + 2);
    }
    if (cfg.centerLabel) {
      ctx.fillStyle = THEME.text; ctx.font = FONT_SM; ctx.textBaseline = 'top';
      ctx.fillText(cfg.centerLabel, cx, cy + 8);
    }
  }
  canvas.addEventListener('mousemove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left - s.w / 2, y = e.clientY - rect.top - s.h / 2;
    const dist = Math.hypot(x, y);
    const R = Math.min(s.w, s.h) / 2 - 6, r = R * (cfg.inner ?? 0.62);
    if (dist < r || dist > R) { if (hoverIdx !== -1) { hoverIdx = -1; draw(); } return; }
    let ang = Math.atan2(y, x) + Math.PI / 2;
    if (ang < 0) ang += Math.PI * 2;
    const items = cfg.items || [];
    const total = items.reduce((a, b) => a + Math.abs(b.value), 0) || 1;
    let acc = 0, idx = -1;
    for (let i = 0; i < items.length; i++) {
      acc += (Math.abs(items[i].value) / total) * Math.PI * 2;
      if (ang <= acc) { idx = i; break; }
    }
    if (idx !== hoverIdx) { hoverIdx = idx; draw(); }
    if (idx >= 0 && cfg.onHover) showTip(canvas, e.clientX - rect.left, e.clientY - rect.top, cfg.onHover(idx));
  });
  canvas.addEventListener('mouseleave', () => { hoverIdx = -1; draw(); hideTip(canvas); });
  s.onResize = draw;
  draw();
  return { update(next) { cfg = Object.assign({}, cfg, next); draw(); }, destroy: () => s.destroy() };
}

/* ---------------- 热力图（相关性 / 月度收益） ---------------- */

export function heatmap(canvas, cfg = {}) {
  const s = new Surface(canvas);
  const ctx = s.ctx;
  function colorFor(v) {
    if (cfg.color) return cfg.color(v);
    const t = Math.max(-1, Math.min(1, v));
    const a = Math.abs(t) * 0.85 + 0.05;
    return t >= 0 ? `rgba(34,201,138,${a})` : `rgba(246,70,93,${a})`;
  }
  function draw() {
    s.clear();
    const labels = cfg.labels || [];
    const m = cfg.matrix || [];
    const n = labels.length;
    if (!n || !s.w) return;
    const pad = Object.assign({ t: 22, r: 6, b: 6, l: 46 }, cfg.padding);
    const W = s.w - pad.l - pad.r, H = s.h - pad.t - pad.b;
    const cw = W / n, ch = H / (cfg.rowLabels ? cfg.rowLabels.length : n);
    const cell = Math.min(cw, ch);
    ctx.font = FONT_SM; ctx.textBaseline = 'middle';
    // 列标签
    ctx.textAlign = 'center'; ctx.fillStyle = THEME.text;
    labels.forEach((l, i) => {
      ctx.save();
      ctx.translate(pad.l + cw * i + cw / 2, pad.t - 8);
      ctx.fillText(l, 0, 0);
      ctx.restore();
    });
    const rows = cfg.rowLabels || labels;
    for (let r = 0; r < rows.length; r++) {
      ctx.textAlign = 'right'; ctx.fillStyle = THEME.text;
      ctx.fillText(rows[r], pad.l - 6, pad.t + ch * r + ch / 2);
      for (let c = 0; c < n; c++) {
        const v = m[r] ? m[r][c] : null;
        if (v == null) continue;
        const x = pad.l + cw * c, y = pad.t + ch * r;
        ctx.fillStyle = colorFor(v);
        roundRect(ctx, x + 1, y + 1, cw - 2, ch - 2, 3); ctx.fill();
        if (cfg.cellText) {
          ctx.fillStyle = Math.abs(v) > 0.45 ? '#ffffff' : THEME.textStrong;
          ctx.textAlign = 'center';
          ctx.fillText(cfg.cellText(v), x + cw / 2, y + ch / 2);
        }
      }
    }
  }
  s.onResize = draw;
  draw();
  return { update(next) { cfg = Object.assign({}, cfg, next); draw(); }, destroy: () => s.destroy() };
}

/* ---------------- 直方图 ---------------- */

export function histogram(canvas, cfg = {}) {
  const s = new Surface(canvas);
  const ctx = s.ctx;
  function draw() {
    s.clear();
    const bins = cfg.bins || [];
    if (!bins.length || !s.w) return;
    const pad = Object.assign({ t: 12, r: 10, b: 24, l: 34 }, cfg.padding);
    const W = s.w - pad.l - pad.r, H = s.h - pad.t - pad.b;
    const maxC = Math.max(...bins.map((b) => b.count), 1);
    const bw = W / bins.length;
    ctx.font = FONT_SM;
    bins.forEach((b, i) => {
      const h = (b.count / maxC) * H;
      const x = pad.l + i * bw, y = pad.t + H - h;
      const g = ctx.createLinearGradient(0, y, 0, pad.t + H);
      const col = (cfg.colorOf ? cfg.colorOf(b) : null) || THEME.blue;
      g.addColorStop(0, hexToRgba(col, 0.95)); g.addColorStop(1, hexToRgba(col, 0.25));
      ctx.fillStyle = g;
      roundRect(ctx, x + 1, y, Math.max(1, bw - 2), h, 2); ctx.fill();
    });
    ctx.strokeStyle = THEME.grid;
    ctx.beginPath(); ctx.moveTo(pad.l, pad.t + H + 0.5); ctx.lineTo(pad.l + W, pad.t + H + 0.5); ctx.stroke();
    ctx.fillStyle = THEME.text; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const tick of cfg.xTicks || []) {
      const x = pad.l + ((tick.v - bins[0].x0) / (bins[bins.length - 1].x1 - bins[0].x0)) * W;
      ctx.fillText(tick.label, Math.min(pad.l + W - 10, Math.max(pad.l + 10, x)), pad.t + H + 6);
    }
  }
  s.onResize = draw;
  draw();
  return { update(next) { cfg = Object.assign({}, cfg, next); draw(); }, destroy: () => s.destroy() };
}

export function makeBins(values, count = 24) {
  if (!values.length) return [];
  const min = Math.min(...values), max = Math.max(...values);
  const w = (max - min) / count || 1;
  const bins = Array.from({ length: count }, (_, i) => ({ x0: min + i * w, x1: min + (i + 1) * w, count: 0 }));
  for (const v of values) {
    const i = Math.min(count - 1, Math.max(0, Math.floor((v - min) / w)));
    bins[i].count++;
  }
  return bins;
}

/* ---------------- 仪表盘（恐惧贪婪） ---------------- */

export function gauge(canvas, cfg = {}) {
  const s = new Surface(canvas);
  const ctx = s.ctx;
  function draw() {
    s.clear();
    const v = Math.max(0, Math.min(100, cfg.value ?? 0));
    const cx = s.w / 2, cy = s.h * 0.78;
    const R = Math.min(s.w / 2 - 8, s.h * 0.7);
    const start = Math.PI, end = Math.PI * 2;
    ctx.lineWidth = Math.max(8, R * 0.16);
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(214,232,255,0.08)';
    ctx.beginPath(); ctx.arc(cx, cy, R, start, end); ctx.stroke();
    const g = ctx.createLinearGradient(cx - R, 0, cx + R, 0);
    g.addColorStop(0, THEME.down); g.addColorStop(0.5, '#f0b90b'); g.addColorStop(1, THEME.up);
    ctx.strokeStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, R, start, start + (v / 100) * Math.PI); ctx.stroke();
    const ang = start + (v / 100) * Math.PI;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(ang) * R, cy + Math.sin(ang) * R, ctx.lineWidth * 0.45, 0, Math.PI * 2);
    ctx.fillStyle = '#fff'; ctx.fill();
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = THEME.textStrong;
    ctx.font = `700 ${Math.round(R * 0.5)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillText(String(Math.round(v)), cx, cy - 6);
    ctx.fillStyle = THEME.text; ctx.font = FONT_SM;
    ctx.fillText(cfg.label || '', cx, cy + 14);
  }
  s.onResize = draw;
  draw();
  return { update(next) { cfg = Object.assign({}, cfg, next); draw(); }, destroy: () => s.destroy() };
}

/* ---------------- 分位数区间带（蒙特卡洛展示） ---------------- */

export function fanChart(canvas, cfg = {}) {
  return lineChart(canvas, Object.assign({
    padding: { t: 14, r: 14, b: 24, l: 58 },
  }, cfg));
}
