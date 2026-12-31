/**
 * 流动性分子结构 —— 把池子画成一张会呼吸、会传导的分子网络
 *
 * ── 📌 数据与视觉的边界（本项目不做"看起来像数据的装饰"）────────────────
 *
 * **由链上数据真正决定的部分：**
 *   ① 粒子总数        ← 池子总价值（两侧储备按现价折算）
 *   ② 每个粒子的价值   ← 由上一步反推出的"单位"，会打印在页面上
 *   ③ 流动速度 / 流动密度 ← 近 24h 成交活跃度
 *   ④ 脉冲方向与幅度   ← 最近一笔真实成交（买/卖、金额）
 *
 * **属于固有性质、不是"实时数据"的部分：**
 *   - 两种粒子数量各占一半。这**不是**数据，而是恒定乘积池的数学必然：
 *     `x·price = x·(y/x) = y` —— 两侧储备的价值永远相等。页面上如实这么写。
 *
 * **纯视觉表现（不代表任何数据）：**
 *   - 粒子的布朗漂移、键的呼吸闪烁
 *
 * ── 为什么粒子数要按"价值"而不是"数量" ─────────────────────────────
 * 池内是 616 LAK + 0.0162 WETH —— 数量相差约 3.8 万倍。
 * 若按数量映射，WETH 连一颗都分不到。按**价值**映射才能两者都出现在画面里。
 *
 * ── 配色 ─────────────────────────────────────────────────────────────
 * LAK = 青（--accent）、WETH = 紫（--purple）。
 * ⚠️ 刻意避开绿 / 品红：那两个在本项目里是"涨 / 跌"的语义色，拿来区分资产会被误读。
 */
const $ = (id) => document.getElementById(id);

const CFG = {
  dataUrl: "/data/pool-bsc.json",
  explorer: "https://bscscan.com",
  /** 每颗粒子代表多少 ETH 的池子价值；从"阶梯"里挑一个使粒子数落在 [min,max] 的档位 */
  unitLadder: [0.00005, 0.0001, 0.00025, 0.0005, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05],
  minParticles: 18,
  maxParticles: 84,
  bondMaxDist: 0.34, // 相对画布短边
  bondPerNode: 4,
  pulsesPerTrade: 1,
};

const SPECIES = {
  lak: { label: "LAK", rgb: "0,229,255" },
  weth: { label: "WBNB", rgb: "168,85,247" },
};

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* ------------------------------- 状态 ------------------------------- */

const state = {
  dat: null,          // 链上导出数据
  reserves: null,     // 当前储备（优先实时，回退快照）
  particles: [],
  bonds: [],
  pulses: [],
  activity: 0.6,      // 流动速度倍率（来自近期成交活跃度）
  w: 0,
  h: 0,
  dpr: 1,
  raf: 0,
  last: 0,
  bondTimer: 0,
  unitEth: null,
  counts: { lak: 0, weth: 0 },
};

/* --------------------------- 读取链上数据 --------------------------- */

/** 把 0x 十六进制串（可带符号）安全转 BigInt */
const h2b = (h) => {
  const s = String(h || "").replace(/^0x/, "");
  return s ? BigInt("0x" + s) : 0n;
};

async function loadData() {
  const res = await fetch(CFG.dataUrl + "?t=" + Date.now(), { cache: "no-store" });
  if (!res.ok) throw new Error(`读取池子数据失败（HTTP ${res.status}）`);
  const dat = await res.json();
  dat.trades = dat.trades || [];
  if (!dat.trades.length) {
    try {
      const gt = await fetch(
        "https://api.geckoterminal.com/api/v2/networks/bsc/pools/" + dat.pair + "/trades?trade_volume_in_usd_greater_than=0"
      ).then((r) => r.json());
      dat.trades = (gt.data || []).map((x) => {
        const a = x.attributes || {};
        const buy = a.kind === "buy";
        const wbnb = buy ? Number(a.from_token_amount) : Number(a.to_token_amount);
        const lak = buy ? Number(a.to_token_amount) : Number(a.from_token_amount);
        return {
          t: Date.parse(a.block_timestamp),
          bn: a.block_number,
          tx: a.tx_hash,
          side: buy ? "buy" : "sell",
          wethIn: buy ? wbnb : 0,
          wethOut: buy ? 0 : wbnb,
          lak,
          weth: wbnb,
        };
      }).filter((t) => t.tx);
    } catch {
      /* 分子结构在没有成交列表时仍可用储备绘制 */
    }
  }
  return dat;
}

/** 近 24h 成交活跃度 → 流动速度倍率（0.45 静到 1.6 快）*/
function activityOf(trades) {
  if (!trades || !trades.length) return 0.45;
  const newest = Math.max(...trades.map((t) => t.t || 0));
  const since = newest - 24 * 3600 * 1000;
  const recent = trades.filter((t) => (t.t || 0) >= since);
  return clamp(0.45 + recent.length * 0.16, 0.45, 1.6);
}

/* --------------------------- 粒子规模换算 --------------------------- */

/**
 * 从池子价值推出"每颗粒子值多少"。
 * 用阶梯档位而非连续值 —— 为的是让页面上的图注能写成一个好读的数字。
 */
function pickUnit(poolValueEth) {
  for (const u of CFG.unitLadder) {
    const n = poolValueEth / u;
    if (n >= CFG.minParticles && n <= CFG.maxParticles) return u;
  }
  const target = (CFG.minParticles + CFG.maxParticles) / 2;
  return poolValueEth / target;
}

/**
 * 依据储备重建粒子集合。
 *
 * 🔴 两侧各占一半 —— 这不是"实时数据"，而是恒定乘积池的必然：
 *    LAK 侧价值 = lakReserve × price = lakReserve × (wethReserve/lakReserve) = wethReserve
 *    与 WETH 侧价值恒等。故按价值分配必然 50/50。页面上如实说明。
 */
function rebuildParticles() {
  const r = state.reserves;
  if (!r) return;
  const lakRes = Number(r.r0) / 1e18;
  const wethRes = Number(r.r1) / 1e18;
  if (!(lakRes > 0) || !(wethRes > 0)) return;

  const poolValueEth = 2 * wethRes; // 两侧价值相等，合计即 2×WETH 侧
  const unit = pickUnit(poolValueEth);
  const total = clamp(Math.round(poolValueEth / unit), CFG.minParticles, CFG.maxParticles);

  state.unitEth = poolValueEth / total;
  const half = Math.round(total / 2);

  // 只在"数量变化"时重建，避免实时储备微调导致每次闪一下
  if (state.particles.length !== total) {
    state.particles = [];
    for (let i = 0; i < total; i++) {
      state.particles.push({
        species: i < half ? "lak" : "weth",
        // 极坐标撒点，sqrt 保证面积均匀（否则会挤在圆心）
        r: Math.sqrt(Math.random()) * 0.46,
        a: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.006,
        va: (Math.random() - 0.5) * 0.006,
        size: 0.6 + Math.random() * 0.5,
        phase: Math.random() * Math.PI * 2,
      });
    }
    state.counts = { lak: half, weth: total - half };
    state.bondTimer = 0; // 立刻重算键
  }
}

/* ------------------------------ 键的构建 ------------------------------ */

/** 每个粒子只连最近的几根键 —— 全连会糊成一团，看不出"分子" */
function rebuildBonds() {
  const P = state.particles;
  const n = P.length;
  const maxD = CFG.bondMaxDist;
  const bonds = [];

  for (let i = 0; i < n; i++) {
    const pi = P[i];
    const cand = [];
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const pj = P[j];
      const dx = pi.x - pj.x;
      const dy = pi.y - pj.y;
      const d = Math.hypot(dx, dy);
      if (d < maxD) cand.push({ j, d });
    }
    cand.sort((a, b) => a.d - b.d);
    for (const c of cand.slice(0, CFG.bondPerNode)) {
      if (i < c.j) bonds.push({ a: i, b: c.j, len: c.d, t: Math.random(), dir: 1 });
    }
  }
  state.bonds = bonds;
}

/* ------------------------------ 脉冲 ------------------------------ */

/**
 * 一笔真实成交 = 一次脉冲。
 *
 * 画法直接对应链上实际发生的事：
 *   买入 LAK → WETH 进池（向内）、LAK 出池（向外）
 *   卖出 LAK → LAK 进池（向内）、WETH 出池（向外）
 * 幅度按成交金额折算成"占池子的比例"，故大额成交的脉冲明显更大。
 */
function spawnPulse(side, valueEth) {
  const r = state.reserves;
  if (!r) return;
  const wethRes = Math.max(Number(r.r1) / 1e18, 1e-12);
  const mag = clamp(valueEth / wethRes, 0.08, 1);
  state.pulses.push({
    life: 0,
    ttl: 1500 + mag * 1400,
    mag,
    // 进池 / 出池 的两种粒子
    inbound: side === "buy" ? "weth" : "lak",
    outbound: side === "buy" ? "lak" : "weth",
  });
  if (state.pulses.length > 6) state.pulses.shift();
}

function latestTrade() {
  const tr = state.dat?.trades || [];
  return tr.length ? tr[tr.length - 1] : null;
}

function replayLatest() {
  const t = latestTrade();
  if (!t) return;
  const wethIn = Number(t.wethIn || 0);
  const wethOut = Number(t.wethOut || 0);
  spawnPulse(t.side, wethIn > 0 ? wethIn : wethOut);
  if (state.pulses.length === 1) flashNote(`重放最近一笔 ${t.side === "buy" ? "买入" : "卖出"} · ${t.tx.slice(0, 10)}…`);
}

let noteTimer = 0;
function flashNote(text) {
  const n = $("flow-msg");
  if (!n) return;
  n.dataset.base = n.dataset.base || n.innerHTML;
  n.innerHTML = `<b>${text}</b>` + " " + n.dataset.base;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => {
    n.innerHTML = n.dataset.base;
  }, 4000);
}

/* ------------------------------ 画布尺寸 ------------------------------ */

function fit() {
  const cv = $("flow-canvas");
  if (!cv) return false;
  const box = cv.parentElement.getBoundingClientRect();
  const dpr = clamp(window.devicePixelRatio || 1, 1, 2); // 上限 2：再高只是白烧算力
  state.dpr = dpr;
  state.w = box.width;
  state.h = box.height;
  cv.width = Math.max(1, Math.round(box.width * dpr));
  cv.height = Math.max(1, Math.round(box.height * dpr));
  return state.w > 0 && state.h > 0;
}

/* ------------------------------- 绘制 ------------------------------- */

function step(dt) {
  const P = state.particles;
  const speed = state.activity;

  for (const p of P) {
    p.a += p.va * dt * 0.001 * speed;
    p.r += p.vr * dt * 0.001 * speed;
    // 轻推回圆盘内部，保持"一团"
    if (p.r > 0.47) p.vr = -Math.abs(p.vr);
    if (p.r < 0.05) p.vr = Math.abs(p.vr);
    p.r = clamp(p.r, 0.05, 0.47);
    p.phase += dt * 0.0012 * speed;
    p.x = 0.5 + Math.cos(p.a) * p.r;
    p.y = 0.5 + Math.sin(p.a) * p.r;
  }

  // 键上流动的小点：方向由"进池/出池"脉冲决定，平时只是缓慢呼吸
  for (const b of state.bonds) {
    b.t += b.dir * dt * 0.00016 * speed;
    if (b.t > 1) (b.t = 1), (b.dir = -1);
    if (b.t < 0) (b.t = 0), (b.dir = 1);
  }

  for (const pu of state.pulses) pu.life += dt;
  state.pulses = state.pulses.filter((p) => p.life < p.ttl);
}

function seg(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1 * state.w, y1 * state.h);
  ctx.lineTo(x2 * state.w, y2 * state.h);
  ctx.stroke();
}

function draw() {
  const cv = $("flow-canvas");
  if (!cv) return;
  const ctx = cv.getContext("2d");
  ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
  ctx.clearRect(0, 0, state.w, state.h);

  const S = Math.min(state.w, state.h);
  const P = state.particles;
  const pulseMag = state.pulses.reduce((m, p) => Math.max(m, 1 - p.life / p.ttl), 0);

  // 中心辉光：脉冲时变亮，像"池子被搅动了一下"
  const g = ctx.createRadialGradient(state.w / 2, state.h / 2, 0, state.w / 2, state.h / 2, S * 0.5);
  g.addColorStop(0, `rgba(0,229,255,${0.05 + pulseMag * 0.1})`);
  g.addColorStop(1, "rgba(0,229,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, state.w, state.h);

  // 键
  ctx.lineWidth = 1;
  for (const b of state.bonds) {
    const A = P[b.a];
    const B = P[b.b];
    if (!A || !B) continue;
    const fade = 1 - b.len / CFG.bondMaxDist;
    ctx.strokeStyle = `rgba(${SPECIES[A.species].rgb},${0.05 + fade * 0.16})`;
    seg(ctx, A.x, A.y, B.x, B.y);

    // 键上流动的点 —— "币在里面流动"的那一层
    const mx = A.x + (B.x - A.x) * b.t;
    const my = A.y + (B.y - A.y) * b.t;
    ctx.fillStyle = `rgba(${SPECIES[B.species].rgb},${0.5 + pulseMag * 0.4})`;
    ctx.beginPath();
    ctx.arc(mx * state.w, my * state.h, 1.1 + pulseMag * 1.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // 粒子（原子）
  for (const p of P) {
    const rgb = SPECIES[p.species].rgb;
    const breathe = 1 + Math.sin(p.phase) * 0.14;
    const rad = Math.max(1.6, S * 0.011 * p.size * breathe);

    ctx.shadowColor = `rgba(${rgb},0.75)`;
    ctx.shadowBlur = 12 + pulseMag * 12;
    ctx.fillStyle = `rgba(${rgb},0.95)`;
    ctx.beginPath();
    ctx.arc(p.x * state.w, p.y * state.h, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    // 内核：让粒子看起来是"球"而不是"点"
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.beginPath();
    ctx.arc(p.x * state.w - rad * 0.3, p.y * state.h - rad * 0.3, rad * 0.3, 0, Math.PI * 2);
    ctx.fill();
  }

  // 脉冲：两种粒子分别向内 / 向外飞
  for (const pu of state.pulses) {
    const k = pu.life / pu.ttl;
    const ease = k < 0.5 ? k * 2 : (1 - k) * 2;
    const R = S * 0.46;
    for (const [sp, inward] of [
      [pu.inbound, true],
      [pu.outbound, false],
    ]) {
      const rgb = SPECIES[sp].rgb;
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + pu.life * 0.0012;
        const rad = inward ? R * (1 - ease * 0.85) : R * (0.15 + ease * 0.85);
        const x = state.w / 2 + Math.cos(a) * rad;
        const y = state.h / 2 + Math.sin(a) * rad;
        ctx.fillStyle = `rgba(${rgb},${0.85 * ease})`;
        ctx.shadowColor = `rgba(${rgb},0.8)`;
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.arc(x, y, 2.6 + pu.mag * 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    }
  }
}

/* ------------------------------- 主循环 ------------------------------- */

function frame(now) {
  state.raf = requestAnimationFrame(frame);
  const dt = Math.min(64, now - (state.last || now));
  state.last = now;

  step(dt);
  state.bondTimer -= dt;
  if (state.bondTimer <= 0) {
    rebuildBonds();
    state.bondTimer = 900; // 每 0.9s 重算一次键；每帧重算是白烧 CPU
  }
  draw();
}

function start() {
  cancelAnimationFrame(state.raf);
  if (reduceMotion) {
    // 尊重系统设置：只画一帧静态图，不做任何动画
    if (fit()) {
      rebuildParticles();
      for (const p of state.particles) {
        p.x = 0.5 + Math.cos(p.a) * p.r;
        p.y = 0.5 + Math.sin(p.a) * p.r;
      }
      rebuildBonds();
      draw();
    }
    return;
  }
  state.last = 0;
  state.raf = requestAnimationFrame(frame);
}

/* ------------------------------- 图注 ------------------------------- */

function renderCaption() {
  const el = $("flow-msg");
  const unit = $("flow-unit");
  if (!el || !state.reserves) return;

  const lakRes = Number(state.reserves.r0) / 1e18;
  const wethRes = Number(state.reserves.r1) / 1e18;
  const total = state.particles.length;

  if (unit) {
    // ⚠️ 别缩写成 mETH —— 那是真实存在的代币名（Mantle ETH 等），
    //    写在池页上会让访客以为池子里有这个资产。一律用普通 ETH 记法。
    const u = state.unitEth >= 0.001 ? state.unitEth.toFixed(4) : state.unitEth.toFixed(5);
    unit.textContent = `共 ${total} 颗粒子 · 每颗 ≈ ${u} BNB 的池子价值`;
  }

  el.dataset.base =
    `<b>哪些是真的：</b>粒子总数与单颗代表的金额来自池子当前价值（LAK ${lakRes.toFixed(2)} + WBNB ${wethRes.toFixed(6)}，` +
    `两侧按现价合计）；流动速度来自近 24h 成交活跃度；脉冲方向与幅度来自最近一笔真实成交。` +
    `<br><b>哪些不是数据：</b>两类粒子各占一半是恒定乘积池的数学必然` +
    `（<span class="mono">x·price = y</span>，两侧价值永远相等），不是实时读数；粒子的漂移与闪烁为视觉效果。` +
    `<br><b>操作：</b>点击画面重放最近一笔成交的方向脉冲。`;
  el.innerHTML = el.dataset.base;
}

/* --------------------------- 实时增量接入 --------------------------- */

/**
 * 让分子结构「长出来」，而不是等下一次构建部署。
 *
 * 分工（重要）：
 *   - **历史**成交：仍然读构建期导出的 pool-sepolia.json（可靠、快、免 CORS）
 *   - **增量**成交：由 core/live-trades.js 只查「导出区块之后」的新日志
 *     （范围极小，躲开公共 RPC 的大范围查询超时）
 *
 * 🔴 两条不可妥协的原则：
 *   ① 前端**不编造任何一笔成交** —— 每条都来自链上真实 Swap 事件，带 tx 可复核
 *   ② 同步失败**只降级、不伪造** —— 拿不到就停在旧数据，界面如实说明
 *
 * ⚠️ import 放在文件中部是**合法**的：ES module 的 import 声明会被提升到模块顶部，
 *    不要求写在第一行。
 */
import { startLiveFeed } from "./core/live-trades.js";

let liveFeed = null;

function startLive() {
  if (liveFeed || !state.dat) return;
  try {
    liveFeed = startLiveFeed({
      pair: state.dat.pair,
      fromBlock: Number(state.dat.latestBlock || 0) + 1,
      intervalMs: 8000,
      onTrades(tr) {
        state.dat.trades.push(...tr);
        state.activity = activityOf(state.dat.trades);
        renderCaption();
        // 每笔新成交播一次粒子脉冲 —— 视觉上的「分子结构长出来」就来自这里
        tr.forEach((t) => {
          const amt = Number(t.wethIn || 0) || Number(t.wethOut || 0);
          spawnPulse(t.side, amt);
        });
        flashNote(`实时 · 新增成交 ${tr.length} 笔（区块 ${tr[0].bn}）`);
      },
      onStatus(s) {
        if (s === "error") flashNote("实时同步暂时受阻（公共 RPC 限流），已自动退避重试");
      },
    });
  } catch (e) {
    // 实时是增强项：起不来就保持静态行为，不影响页面任何已有功能
    flashNote("实时同步不可用，已回退到导出数据");
  }
}

/* ------------------------------- 启动 ------------------------------- */

async function boot() {
  const cv = $("flow-canvas");
  if (!cv) return; // 页面上没有这个区块（例如别的页面复用了本文件）→ 直接退出

  try {
    state.dat = await loadData();
    state.reserves = state.dat.reserves || null;
    state.activity = activityOf(state.dat.trades);
  } catch (e) {
    const n = $("flow-msg");
    if (n) n.textContent = "读取池子数据失败：" + (e.message || e);
    return;
  }

  if (!fit()) return;
  rebuildParticles();
  renderCaption();
  start();

  // 静态数据渲染完再开始实时增量（顺序：先有历史，再往上长）
  startLive();

  // 页面尺寸变化 → 重新适配（移动端旋转、窗口拉伸）
  if (window.ResizeObserver) {
    new ResizeObserver(() => {
      if (fit() && reduceMotion) start();
    }).observe(cv.parentElement);
  }

  // 切到后台就停，别白烧电池
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) cancelAnimationFrame(state.raf);
    else if (!reduceMotion) start();
  });

  // 页面上的「池内储备」是实时读的 → 跟随它更新，避免同一页两个数字对不上
  document.addEventListener("lak:pool", (ev) => {
    const r = ev.detail?.reserves;
    if (!r) return;
    state.reserves = r;
    rebuildParticles();
    renderCaption();
  });

  // 点击重放最近一笔成交
  cv.addEventListener("click", replayLatest);

  // 首屏就演示一次最近一笔成交（真实方向、真实金额）
  const t = latestTrade();
  if (t && !reduceMotion) setTimeout(replayLatest, 900);
}

boot();
