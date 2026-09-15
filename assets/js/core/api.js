/**
 * 行情数据层：CoinGecko / CoinCap / OKX / Binance 多源自动容灾
 * - markets: 全市场列表（市值、涨跌、成交量、走势线）
 * - history: 历史价格 / K 线
 * - realtime: WebSocket 实时推送，失败降级为轮询
 */

const CG = 'https://api.coingecko.com/api/v3';
const CC = 'https://api.coincap.io/v2';
const OKX = 'https://www.okx.com/api/v5';
const BN = 'https://api.binance.com/api/v3';

const memCache = new Map();
const inflight = new Map();

export const state = {
  marketSource: 'coingecko',
  historySource: 'coingecko',
  realtimeSource: 'ws',
  lastError: null,
  usingMock: false,
};

function lsGet(k, fallback = null) {
  try { const v = localStorage.getItem(k); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
}
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } }

export function getApiKey() { return lsGet('lak.apiKey', '') || ''; }
export function setApiKey(k) { lsSet('lak.apiKey', k); }

async function request(url, { timeout = 12000, headers = {}, retries = 1 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal, cache: 'no-store' });
    if (res.status === 429) throw new Error('RATE_LIMIT');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** 带内存 + localStorage 缓存的取数，支持过期后先返回旧值再刷新 */
export async function cached(key, ttlMs, producer, { persist = false } = {}) {
  const now = Date.now();
  const hit = memCache.get(key);
  if (hit && now - hit.t < ttlMs) return { data: hit.v, stale: false, age: now - hit.t };
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    try {
      const v = await producer();
      memCache.set(key, { t: Date.now(), v });
      if (persist) lsSet('lak.cache.' + key, { t: Date.now(), v });
      return { data: v, stale: false, age: 0 };
    } catch (err) {
      state.lastError = err.message || String(err);
      if (hit) return { data: hit.v, stale: true, age: now - hit.t };
      const disk = persist ? lsGet('lak.cache.' + key) : null;
      if (disk) {
        memCache.set(key, disk);
        return { data: disk.v, stale: true, age: now - disk.t };
      }
      throw err;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}

/* ================= CoinGecko ================= */

const cg = {
  id: 'coingecko',
  label: 'CoinGecko',
  async markets(limit = 100, vs = 'usd') {
    const key = getApiKey();
    const url = `${CG}/coins/markets?vs_currency=${vs}&order=market_cap_desc&per_page=${limit}&page=1&sparkline=true&price_change_percentage=1h%2C24h%2C7d`;
    const rows = await request(url, { headers: key ? { 'x-cg-demo-api-key': key } : {} });
    return rows.map((r) => ({
      id: r.id,
      symbol: (r.symbol || '').toUpperCase(),
      name: r.name,
      image: r.image,
      price: r.current_price,
      change1h: r.price_change_percentage_1h_in_currency ?? null,
      change24h: r.price_change_percentage_24h_in_currency ?? null,
      change7d: r.price_change_percentage_7d_in_currency ?? null,
      marketCap: r.market_cap,
      volume: r.total_volume,
      high24h: r.high_24h,
      low24h: r.low_24h,
      ath: r.ath,
      athChange: r.ath_change_percentage,
      atl: r.atl,
      supply: r.circulating_supply,
      totalSupply: r.total_supply,
      rank: r.market_cap_rank,
      sparkline: r.sparkline_in_7d?.price || [],
    }));
  },
  async global() {
    const g = (await request(`${CG}/global`)).data;
    return {
      totalMarketCap: g.total_market_cap?.usd,
      totalVolume: g.total_volume?.usd,
      btcDominance: g.market_cap_percentage?.btc,
      ethDominance: g.market_cap_percentage?.eth,
      marketCapChange24h: g.market_cap_change_percentage_24h_usd,
      activeCoins: g.active_cryptocurrencies,
    };
  },
  async history(id, days) {
    const url = `${CG}/coins/${id}/market_chart?vs_currency=usd&days=${days}`;
    const d = await request(url, { timeout: 15000 });
    return (d.prices || []).map(([t, p]) => [t, p]);
  },
  async candles(id, days) {
    const map = { 1: 'daily', 7: 'hourly', 30: 'daily', 90: 'daily', 365: 'daily' };
    const interval = map[days] || 'daily';
    const rows = await request(`${CG}/coins/${id}/ohlc?vs_currency=usd&days=${days}&interval=${interval}`, { timeout: 15000 });
    return (rows || []).map(([t, o, h, l, c]) => ({ t, o, h, l, c, v: 0 }));
  },
  async prices(ids) {
    const url = `${CG}/simple/price?ids=${ids.join(',')}&vs_currencies=usd&include_24hr_change=true`;
    const d = await request(url);
    return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, { price: v.usd, change24h: v.usd_24h_change }]));
  },
};

/* ================= CoinCap ================= */

const cc = {
  id: 'coincap',
  label: 'CoinCap',
  async markets(limit = 100) {
    const rows = (await request(`${CC}/assets?limit=${Math.min(limit, 200)}`)).data || [];
    const ranked = rows.map((r, i) => ({
      id: r.id,
      symbol: (r.symbol || '').toUpperCase(),
      name: r.name,
      image: `https://assets.coincap.io/assets/icons/${(r.symbol || '').toLowerCase()}@2x.png`,
      price: +r.priceUsd || 0,
      change1h: null,
      change24h: +r.changePercent24Hr || 0,
      change7d: null,
      marketCap: +r.marketCapUsd || 0,
      volume: +r.volumeUsd24Hr || 0,
      high24h: null, low24h: null,
      ath: null, athChange: null, atl: null,
      supply: +r.supply || 0,
      totalSupply: +r.maxSupply || null,
      rank: r.rank ? +r.rank : i + 1,
      sparkline: [],
    })).sort((a, b) => b.marketCap - a.marketCap);
    // 补齐 7 日走势线（仅前 10 名，避免限流）
    const top = ranked.slice(0, 10);
    await Promise.all(top.map(async (c) => {
      try {
        const h = await cc.history(c.id, 7);
        c.sparkline = h.map((p) => p[1]);
      } catch { /* 忽略 */ }
    }));
    return ranked;
  },
  async global() {
    const rows = (await request(`${CC}/assets?limit=200`)).data || [];
    const total = rows.reduce((a, r) => a + (+r.marketCapUsd || 0), 0);
    const vol = rows.reduce((a, r) => a + (+r.volumeUsd24Hr || 0), 0);
    const btc = rows.find((r) => r.id === 'bitcoin');
    const eth = rows.find((r) => r.id === 'ethereum');
    return {
      totalMarketCap: total,
      totalVolume: vol,
      btcDominance: btc && total ? ((+btc.marketCapUsd || 0) / total) * 100 : null,
      ethDominance: eth && total ? ((+eth.marketCapUsd || 0) / total) * 100 : null,
      marketCapChange24h: null,
      activeCoins: rows.length,
    };
  },
  async history(id, days) {
    const interval = days <= 1 ? 'm15' : days <= 7 ? 'h1' : 'd1';
    const d = await request(`${CC}/assets/${id}/history?interval=${interval}&limit=500`, { timeout: 15000 });
    return (d.data || []).map((r) => [r.time, +r.priceUsd]);
  },
  async prices(ids) {
    const rows = (await request(`${CC}/assets?limit=200`)).data || [];
    const out = {};
    for (const r of rows) if (ids.includes(r.id)) out[r.id] = { price: +r.priceUsd, change24h: +r.changePercent24Hr };
    return out;
  },
};

/* ================= OKX（现货行情 / K 线） ================= */

const okx = {
  id: 'okx',
  label: 'OKX',
  inst(symbol) { return `${symbol}-USDT`; },
  async tickers(symbols) {
    const d = await request(`${OKX}/market/tickers?instType=SPOT`);
    const map = new Map((d.data || []).map((r) => [r.instId, r]));
    const out = {};
    for (const s of symbols) {
      const r = map.get(this.inst(s));
      if (!r) continue;
      out[s] = {
        price: +r.last,
        change24h: r.open24h ? (+r.last / +r.open24h - 1) * 100 : null,
        high24h: +r.high24h, low24h: +r.low24h,
        volume: +r.volCcy24h, ts: +r.ts,
      };
    }
    return out;
  },
  async candles(symbol, days, bar = '1D') {
    const rows = await request(`${OKX}/market/candles?instId=${this.inst(symbol)}&bar=${bar}&limit=${Math.min(days, 300)}`);
    return (rows.data || []).map((r) => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] })).sort((a, b) => a.t - b.t);
  },
};

/* ================= Binance ================= */

const binance = {
  id: 'binance',
  label: 'Binance',
  sym(symbol) { return `${symbol}USDT`; },
  async tickers(symbols) {
    const q = encodeURIComponent(JSON.stringify(symbols.map((s) => this.sym(s))));
    const rows = await request(`${BN}/ticker/24hr?symbols=${q}`);
    const out = {};
    for (const r of rows) {
      const s = r.symbol.replace(/USDT$/, '');
      out[s] = {
        price: +r.lastPrice,
        change24h: +r.priceChangePercent,
        high24h: +r.highPrice, low24h: +r.lowPrice,
        volume: +r.quoteVolume, ts: r.closeTime,
      };
    }
    return out;
  },
  async candles(symbol, days, interval = '1d') {
    const rows = await request(`${BN}/klines?symbol=${this.sym(symbol)}&interval=${interval}&limit=${Math.min(days, 500)}`);
    return rows.map((r) => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] }));
  },
};

/* ================= 对外统一接口 ================= */

const MARKET_SOURCES = [cg, cc];
const HISTORY_SOURCES = [cg, cc];
const TICKER_SOURCES = [okx, binance];

async function withFallback(sources, fn, label) {
  let lastErr;
  for (const src of sources) {
    try {
      const v = await fn(src);
      return { data: v, source: src.id, sourceLabel: src.label };
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error(`${label} 全部数据源不可用`);
}

export async function getMarkets({ limit = 100, vs = 'usd', ttl = 45000 } = {}) {
  const r = await cached(`markets.${limit}.${vs}`, ttl, async () => {
    const { data, source, sourceLabel } = await withFallback(MARKET_SOURCES, (s) => s.markets(limit, vs), 'markets');
    state.marketSource = sourceLabel;
    return { coins: data, source: sourceLabel, ts: Date.now() };
  }, { persist: true });
  return r;
}

export async function getGlobal({ ttl = 120000 } = {}) {
  return cached('global', ttl, async () => {
    const { data, sourceLabel } = await withFallback(MARKET_SOURCES, (s) => s.global(), 'global');
    return { ...data, source: sourceLabel, ts: Date.now() };
  }, { persist: true });
}

export async function getHistory(id, days, { ttl = 300000 } = {}) {
  return cached(`hist.${id}.${days}`, ttl, async () => {
    const { data, sourceLabel } = await withFallback(HISTORY_SOURCES, (s) => s.history(id, days), 'history');
    state.historySource = sourceLabel;
    return { series: data, source: sourceLabel, ts: Date.now() };
  }, { persist: true });
}

/** K 线：优先用交易所（含成交量），失败回退到 CoinGecko OHLC */
export async function getCandles(coin, days) {
  if (!coin) return { candles: [], source: '—' };
  return cached(`kline.${coin.id}.${days}`, 300000, async () => {
    try {
      const { data, sourceLabel } = await withFallback(TICKER_SOURCES, (s) => s.candles(coin.symbol, days), 'candles');
      if (data && data.length) return { candles: data, source: sourceLabel };
    } catch { /* 回退 */ }
    const rows = await cg.candles(coin.id, days);
    return { candles: rows, source: 'CoinGecko' };
  }, { persist: true });
}

export async function getFearGreed() {
  return cached('fng', 30 * 60 * 1000, async () => {
    const d = await request('https://api.alternative.me/fng/?limit=1');
    const item = d?.data?.[0];
    return item ? { value: +item.value, label: item.value_classification, ts: Date.now() } : null;
  }, { persist: true });
}

/* ================= 实时推送 ================= */

export class RealtimeFeed {
  /**
   * @param {Array<{id:string,symbol:string}>} coins
   * @param {(map:Object, meta:Object)=>void} onTick
   */
  constructor(coins, onTick) {
    this.coins = coins;
    this.onTick = onTick;
    this.status = 'idle';
    this.provider = '—';
    this.ws = null;
    this.timer = null;
    this.ping = null;
    this.attempt = 0;
    this.stopped = false;
    this.lastTs = 0;
  }

  start() {
    if (this.stopped) this.stopped = false;
    this.#connectWs(0);
    return this;
  }

  stop() {
    this.stopped = true;
    if (this.ws) { try { this.ws.close(); } catch { /* noop */ } this.ws = null; }
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (this.ping) { clearInterval(this.ping); this.ping = null; }
    this.status = 'idle';
  }

  #setStatus(status, provider) {
    if (status !== this.status) {
      this.status = status;
      this.provider = provider || this.provider;
      this.onTick({}, { status: this.status, provider: this.provider, meta: true });
    }
  }

  #connectWs(providerIndex) {
    if (this.stopped) return;
    const providers = ['coincap', 'okx', 'binance'];
    const name = providers[providerIndex];
    if (!name) { this.#startPolling(); return; }
    let ws;
    try {
      if (name === 'coincap') {
        const assets = this.coins.slice(0, 40).map((c) => c.id).join(',');
        ws = new WebSocket(`wss://ws.coincap.io/prices?assets=${assets}`);
        // 直接推送 { bitcoin: "62000.1", ... }
        ws.onmessage = (e) => {
          const d = JSON.parse(e.data);
          const map = {};
          const byId = new Map(this.coins.map((c) => [c.id, c]));
          for (const [k, v] of Object.entries(d)) {
            const coin = byId.get(k);
            if (!coin) continue;
            map[coin.symbol] = { price: +v, ts: Date.now() };
          }
          if (Object.keys(map).length) this.#emit(map, 'CoinCap WS');
        };
      } else if (name === 'okx') {
        ws = new WebSocket('wss://ws.okx.com:8443/ws/v5/public');
        const args = this.coins.slice(0, 40).map((c) => ({ channel: 'tickers', instId: `${c.symbol}-USDT` }));
        ws.onopen = () => ws.send(JSON.stringify({ op: 'subscribe', args }));
        this.ping = setInterval(() => ws?.readyState === 1 && ws.send('ping'), 20000);
        ws.onmessage = (e) => {
          if (e.data === 'pong') return;
          let msg; try { msg = JSON.parse(e.data); } catch { return; }
          if (!msg.data) return;
          const map = {};
          for (const r of msg.data) {
            const sym = (r.instId || '').replace('-USDT', '');
            if (!sym) continue;
            map[sym] = {
              price: +r.last,
              change24h: r.open24h ? (+r.last / +r.open24h - 1) * 100 : null,
              high24h: +r.high24h, low24h: +r.low24h, volume: +r.volCcy24h,
              ts: +r.ts || Date.now(),
            };
          }
          if (Object.keys(map).length) this.#emit(map, 'OKX WS');
        };
      } else {
        const streams = this.coins.slice(0, 40).map((c) => `${c.symbol.toLowerCase()}usdt@ticker`).join('/');
        ws = new WebSocket(`wss://stream.binance.com:9443/stream?streams=${streams}`);
        ws.onmessage = (e) => {
          const msg = JSON.parse(e.data);
          const d = msg.data; if (!d) return;
          const sym = (d.s || '').replace('USDT', '');
          this.#emit({ [sym]: { price: +d.c, change24h: +d.P, high24h: +d.h, low24h: +d.l, volume: +d.q, ts: d.E } }, 'Binance WS');
        };
      }
    } catch {
      this.#connectWs(providerIndex + 1);
      return;
    }

    let settled = false;
    const t = setTimeout(() => {
      if (!settled && ws.readyState !== 1) { try { ws.close(); } catch { /* noop */ } }
    }, 6000);

    ws.onopen = ws.onopen || (() => {});
    const originalOpen = ws.onopen;
    ws.onopen = (e) => { settled = true; clearTimeout(t); this.attempt = 0; originalOpen && originalOpen(e); };
    ws.onerror = () => { /* 由 onclose 处理 */ };
    ws.onclose = () => {
      clearTimeout(t);
      if (this.stopped) return;
      if (this.ping) { clearInterval(this.ping); this.ping = null; }
      this.attempt++;
      if (!settled || this.attempt > 1) this.#connectWs(providerIndex + 1);
      else setTimeout(() => this.#connectWs(providerIndex), 2000);
    };
    this.ws = ws;
  }

  #emit(map, provider) {
    this.lastTs = Date.now();
    this.#setStatus('live', provider);
    this.onTick(map, { status: 'live', provider });
  }

  #startPolling() {
    this.#setStatus('polling', '轮询 (REST)');
    const tick = async () => {
      if (this.stopped) return;
      try {
        const { data } = await withFallback([cg, cc], (s) => s.prices(this.coins.slice(0, 60).map((c) => c.id)), 'prices');
        const byId = new Map(this.coins.map((c) => [c.id, c]));
        const map = {};
        for (const [id, v] of Object.entries(data)) {
          const coin = byId.get(id);
          if (coin) map[coin.symbol] = { price: v.price, change24h: v.change24h, ts: Date.now() };
        }
        this.lastTs = Date.now();
        this.onTick(map, { status: 'polling', provider: '轮询 (REST)' });
      } catch { this.#setStatus('offline', '—'); }
    };
    tick();
    this.timer = setInterval(tick, 20000);
  }
}

export const sources = { coingecko: cg, coincap: cc, okx, binance };
export const labels = { coingecko: 'CoinGecko', coincap: 'CoinCap', okx: 'OKX', binance: 'Binance' };
