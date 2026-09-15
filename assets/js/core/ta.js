/**
 * 技术指标 & 量化分析（纯函数，输入 number[] 输出 number[] | object）
 */

const sum = (a) => a.reduce((x, y) => x + y, 0);
export const mean = (a) => (a.length ? sum(a) / a.length : 0);

export function std(arr, sample = true) {
  const n = arr.length;
  if (n < 2) return 0;
  const m = mean(arr);
  const v = sum(arr.map((x) => (x - m) ** 2)) / (sample ? n - 1 : n);
  return Math.sqrt(v);
}

/* ---------------- 趋势 / 震荡指标 ---------------- */

export function sma(values, period) {
  const out = new Array(values.length).fill(null);
  let acc = 0;
  for (let i = 0; i < values.length; i++) {
    acc += values[i];
    if (i >= period) acc -= values[i - period];
    if (i >= period - 1) out[i] = acc / period;
  }
  return out;
}

export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  if (!values.length) return out;
  const k = 2 / (period + 1);
  let prev = values[0];
  out[0] = prev;
  for (let i = 1; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder RSI */
export function rsi(values, period = 14) {
  const out = new Array(values.length).fill(null);
  if (values.length <= period) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  gain /= period; loss /= period;
  out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

export function macd(values, fast = 12, slow = 26, signal = 9) {
  const ef = ema(values, fast);
  const es = ema(values, slow);
  const line = values.map((_, i) => (ef[i] != null && es[i] != null ? ef[i] - es[i] : null));
  const valid = line.map((v) => (v == null ? 0 : v));
  const sigRaw = ema(valid, signal);
  const signalLine = line.map((v, i) => (v == null ? null : sigRaw[i]));
  const hist = line.map((v, i) => (v == null || signalLine[i] == null ? null : v - signalLine[i]));
  return { line, signal: signalLine, hist };
}

export function bollinger(values, period = 20, mult = 2) {
  const mid = sma(values, period);
  const upper = new Array(values.length).fill(null);
  const lower = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i++) {
    const slice = values.slice(i - period + 1, i + 1);
    const sd = std(slice, false);
    upper[i] = mid[i] + mult * sd;
    lower[i] = mid[i] - mult * sd;
  }
  return { mid, upper, lower };
}

/** 真实波幅（candles: {h,l,c}[]） */
export function atr(candles, period = 14) {
  const tr = candles.map((c, i) => (i === 0 ? c.h - c.l : Math.max(c.h - c.l, Math.abs(c.h - candles[i - 1].c), Math.abs(c.l - candles[i - 1].c))));
  return sma(tr, period);
}

/* ---------------- 收益与风险 ---------------- */

/** 简单收益率序列 */
export function returns(prices) {
  const r = [];
  for (let i = 1; i < prices.length; i++) {
    const p = prices[i - 1];
    if (p) r.push(prices[i] / p - 1);
  }
  return r;
}

export function logReturns(prices) {
  const r = [];
  for (let i = 1; i < prices.length; i++) {
    if (prices[i - 1] > 0 && prices[i] > 0) r.push(Math.log(prices[i] / prices[i - 1]));
  }
  return r;
}

/** 年化波动率，ppy = 每年周期数（日线 365、小时线 365*24） */
export function annualVol(rets, ppy = 365) {
  return std(rets) * Math.sqrt(ppy);
}

/** 年化收益（几何） */
export function annualReturn(rets, ppy = 365) {
  if (!rets.length) return 0;
  const total = rets.reduce((a, b) => a * (1 + b), 1);
  const years = rets.length / ppy;
  return years > 0 ? Math.pow(total, 1 / years) - 1 : 0;
}

export function sharpe(rets, rf = 0, ppy = 365) {
  const sd = std(rets);
  if (!sd) return 0;
  return ((mean(rets) - rf / ppy) / sd) * Math.sqrt(ppy);
}

export function sortino(rets, rf = 0, ppy = 365) {
  const downside = rets.filter((r) => r < rf / ppy);
  const dd = Math.sqrt(mean(downside.map((r) => r ** 2)));
  if (!dd) return 0;
  return ((mean(rets) - rf / ppy) / dd) * Math.sqrt(ppy);
}

/** 最大回撤与回撤序列（0~1） */
export function maxDrawdown(prices) {
  let peak = prices[0] ?? 0, peakIdx = 0, mdd = 0, troughIdx = 0, curPeakIdx = 0;
  const series = new Array(prices.length).fill(0);
  for (let i = 0; i < prices.length; i++) {
    if (prices[i] > peak) { peak = prices[i]; curPeakIdx = i; }
    const dd = peak > 0 ? (peak - prices[i]) / peak : 0;
    series[i] = -dd;
    if (dd > mdd) { mdd = dd; troughIdx = i; peakIdx = curPeakIdx; }
  }
  return { mdd, peakIdx, troughIdx, peak: prices[peakIdx], trough: prices[troughIdx], series };
}

/** 相对基准的 Beta 与 Alpha（年化） */
export function betaAlpha(assetRets, benchRets, rf = 0, ppy = 365) {
  const n = Math.min(assetRets.length, benchRets.length);
  if (n < 2) return { beta: 0, alpha: 0, r2: 0 };
  const a = assetRets.slice(-n), b = benchRets.slice(-n);
  const ma = mean(a), mb = mean(b);
  let cov = 0, vb = 0, va = 0;
  for (let i = 0; i < n; i++) {
    cov += (a[i] - ma) * (b[i] - mb);
    vb += (b[i] - mb) ** 2;
    va += (a[i] - ma) ** 2;
  }
  cov /= n - 1; vb /= n - 1; va /= n - 1;
  const beta = vb ? cov / vb : 0;
  const corr = vb && va ? cov / Math.sqrt(vb * va) : 0;
  const alpha = (annualReturn(a, ppy) - rf) - beta * (annualReturn(b, ppy) - rf);
  return { beta, alpha, r2: corr * corr, corr };
}

export function correlation(a, b) {
  const n = Math.min(a.length, b.length);
  if (n < 2) return 0;
  const x = a.slice(-n), y = b.slice(-n);
  const mx = mean(x), my = mean(y);
  let cov = 0, vx = 0, vy = 0;
  for (let i = 0; i < n; i++) {
    cov += (x[i] - mx) * (y[i] - my);
    vx += (x[i] - mx) ** 2;
    vy += (y[i] - my) ** 2;
  }
  return vx && vy ? cov / Math.sqrt(vx * vy) : 0;
}

/** 相关性矩阵：seriesList = [{name, values}]，按日收益对齐 */
export function correlationMatrix(seriesList) {
  const rets = seriesList.map((s) => ({ name: s.name, r: returns(s.values) }));
  const n = seriesList.length;
  const m = Array.from({ length: n }, () => new Array(n).fill(1));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const c = correlation(rets[i].r, rets[j].r);
      m[i][j] = c; m[j][i] = c;
    }
  }
  return m;
}

export function quantile(sortedArr, p) {
  if (!sortedArr.length) return 0;
  const idx = (sortedArr.length - 1) * p;
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return lo === hi ? sortedArr[lo] : sortedArr[lo] + (sortedArr[hi] - sortedArr[lo]) * (idx - lo);
}

export function skewness(a) {
  const m = mean(a), s = std(a);
  if (!s) return 0;
  return mean(a.map((x) => ((x - m) / s) ** 3));
}

export function kurtosis(a) {
  const m = mean(a), s = std(a);
  if (!s) return 0;
  return mean(a.map((x) => ((x - m) / s) ** 4)) - 3;
}

/** 在险价值 / 条件在险价值（历史法，返回正数表示损失比例） */
export function varCvar(rets, level = 0.95) {
  const s = [...rets].sort((a, b) => a - b);
  const cut = quantile(s, 1 - level);
  const tail = s.filter((r) => r <= cut);
  return { var: Math.abs(cut), cvar: Math.abs(tail.length ? mean(tail) : cut) };
}

/** 历史波动率锥（滚动年化波动率） */
export function rollingVol(rets, window = 30, ppy = 365) {
  const out = new Array(rets.length).fill(null);
  for (let i = window - 1; i < rets.length; i++) out[i] = std(rets.slice(i - window + 1, i + 1)) * Math.sqrt(ppy);
  return out;
}

/* ---------------- 蒙特卡洛（GBM） ---------------- */

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 基于历史日收益的均值/波动率做 GBM 模拟。
 * 返回 p05/p25/p50/p75/p95 路径 + 终值分布
 */
export function monteCarlo(prices, { days = 30, sims = 400, seed = 20240915, ppy = 365 } = {}) {
  const rets = logReturns(prices);
  if (rets.length < 2) return null;
  const mu = mean(rets), sigma = std(rets);
  const rnd = mulberry32(seed);
  const gauss = () => {
    let u = 0, v = 0;
    while (u === 0) u = rnd();
    while (v === 0) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const s0 = prices[prices.length - 1];
  const paths = [];
  const finals = [];
  for (let s = 0; s < sims; s++) {
    let p = s0;
    const path = [p];
    for (let d = 0; d < days; d++) {
      p *= Math.exp(mu - 0.5 * sigma * sigma + sigma * gauss());
      path.push(p);
    }
    paths.push(path);
    finals.push(p);
  }
  const bands = (p) => paths[0].map((_, i) => {
    const col = paths.map((pp) => pp[i]).sort((a, b) => a - b);
    return quantile(col, p);
  });
  finals.sort((a, b) => a - b);
  return {
    days, sims, s0,
    p05: bands(0.05), p25: bands(0.25), p50: bands(0.5), p75: bands(0.75), p95: bands(0.95),
    finals,
    summary: {
      p05: quantile(finals, 0.05), p25: quantile(finals, 0.25), p50: quantile(finals, 0.5),
      p75: quantile(finals, 0.75), p95: quantile(finals, 0.95),
      mean: mean(finals),
      probUp: finals.filter((f) => f > s0).length / finals.length,
    },
    muAnnual: mu * ppy, sigmaAnnual: sigma * Math.sqrt(ppy),
  };
}

/* ---------------- 重采样 ---------------- */

/** [[ts, price]] → 日线 OHLC */
export function toDailyOHLC(series) {
  const map = new Map();
  for (const [ts, p] of series) {
    const key = new Date(ts).toDateString();
    const cur = map.get(key);
    if (!cur) map.set(key, { t: new Date(new Date(ts).setHours(0, 0, 0, 0)).getTime(), o: p, h: p, l: p, c: p, v: 0 });
    else { cur.h = Math.max(cur.h, p); cur.l = Math.min(cur.l, p); cur.c = p; }
  }
  return [...map.values()].sort((a, b) => a.t - b.t);
}

/** 按目标点数降采样（保持首尾） */
export function downsample(series, max = 400) {
  if (series.length <= max) return series;
  const step = (series.length - 1) / (max - 1);
  const out = [];
  for (let i = 0; i < max; i++) out.push(series[Math.round(i * step)]);
  return out;
}

/** 月度收益：{year, month, ret}[] */
export function monthlyReturns(ohlc) {
  const buckets = new Map();
  for (let i = 1; i < ohlc.length; i++) {
    const d = new Date(ohlc[i].t);
    const open = buckets.get(`${d.getFullYear()}-${d.getMonth()}`);
    const prev = ohlc[i - 1].c;
    if (!open) buckets.set(`${d.getFullYear()}-${d.getMonth()}`, { year: d.getFullYear(), month: d.getMonth(), open: prev, close: ohlc[i].c });
    else open.close = ohlc[i].c;
  }
  return [...buckets.values()].map((b) => ({ year: b.year, month: b.month, ret: b.open ? b.close / b.open - 1 : 0 }));
}
