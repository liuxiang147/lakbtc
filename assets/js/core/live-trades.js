/**
 * 链上成交「增量」同步 —— 让「流动性分子结构」与 K 线实时长出来
 *
 * ── 为什么不干脆在浏览器里扫全部历史 ────────────────────────────────
 *   scripts/export-pool.js 头部记录过实测结论：公共 RPC 的 eth_getLogs
 *   在浏览器侧有两类失败 ——
 *     ① CORS：响应缺 Access-Control-Allow-Origin，而 eth_call 却正常；
 *     ② HeadersTimeoutError：免费节点对「大范围重查询」限流、超时。
 *   所以历史部分必须留在**构建期导出的静态 JSON** 里。
 *
 * ── 本模块的做法（关键：只查「很小的一段」）──────────────────────────
 *   ① 起点 = 静态 JSON 的 latestBlock + 1（历史已经在里面了）
 *   ② 每次只查 [上次查到的区块 + 1, 最新区块] —— 通常只有几个块，
 *      数据量极小，既躲开超时、也基本不触发限流
 *   ③ 解析规则与 scripts/export-pool.js **逐字一致**（见下），
 *      否则前端拿到的字段会和静态数据对不上
 *   ④ 定时轮询；页面切到后台时自动暂停，回到前台立刻补一次
 *
 * ── 🔴 数据可信度原则（不得妥协）────────────────────────────────────
 *   前端**不编造任何一笔成交**。每条都来自链上真实 Swap 事件，
 *   带 tx 哈希与区块号，可在区块浏览器逐笔复核。拿不到就是拿不到，
 *   宁可停在旧数据，也不做假数据填充。
 */

/* Uniswap V2 Pair 的事件签名（与 export-pool.js 的 TOPIC 完全一致） */
const TOPIC = {
  Sync: "0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1",
  Swap: "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822",
};

/**
 * 公共 RPC 候选。单点失败是常态（限流 / 超时 / 个别节点不同步），
 * 所以每次都按顺序试，谁先给结果用谁。
 */
const RPC_URLS = [
  "https://ethereum-sepolia-rpc.publicnode.com",
  "https://sepolia.gateway.tenderly.co",
  "https://rpc.sepolia.ethpandaops.io",
];

const dec18 = (v) => Number(v) / 1e18;

/** 把事件 data 切成 32 字节字（与 export-pool.js 的 splitWords 相同） */
function splitWords(data) {
  const d = (data || "0x").slice(2);
  const w = [];
  for (let i = 0; i < d.length; i += 64) w.push("0x" + d.slice(i, i + 64));
  return w;
}

/** 原生 fetch 调 RPC —— 本项目前端不引第三方库 */
async function rpc(url, method, params) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
  });
  const j = await res.json();
  if (j.error) throw new Error(j.error.message || "rpc error");
  return j.result;
}

/** 依次尝试各节点，第一个成功即返回 */
async function rpcAny(method, params) {
  let lastErr = null;
  for (const url of RPC_URLS) {
    try {
      return await rpc(url, method, params);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("所有 RPC 节点均不可用");
}

/**
 * 启动增量同步。
 *
 * @param {object}   opts
 * @param {string}   opts.pair       交易对地址
 * @param {number}   opts.fromBlock  起始区块（静态 JSON 的 latestBlock + 1）
 * @param {number}   opts.intervalMs 轮询间隔，默认 12000（Sepolia 出块约 12 秒）
 * @param {function} opts.onTrades   收到新成交时回调，参数是 trade 对象数组
 * @param {function} opts.onPoints   收到新价格点时回调（可选）
 * @param {function} opts.onStatus   状态变化回调：'ok' | 'paused' | 'error'（可选）
 * @returns {{ stop: function, poke: function }}
 */
export function startLiveFeed(opts) {
  const { pair, onTrades, onPoints, onStatus = () => {} } = opts;
  const intervalMs = opts.intervalMs || 12000;

  let cursor = Number(opts.fromBlock || 0); // 已同步到的区块
  let timer = null;
  let stopped = false;
  let busy = false;
  let fails = 0;

  async function tick() {
    if (stopped || busy) return;
    busy = true;
    try {
      const latestHex = await rpcAny("eth_blockNumber", []);
      const latest = parseInt(latestHex, 16);
      if (!Number.isFinite(latest) || latest < cursor) return;

      const from = cursor;
      const to = latest;
      // 单次查询范围设上限：万一页面长时间没开（比如隔了一天），
      // 一次性查几千个块会超时 —— 那就分多次，慢慢追上来，不硬扛。
      const MAX_SPAN = 800;
      const to2 = Math.min(to, from + MAX_SPAN);

      const logs = await rpcAny("eth_getLogs", [
        {
          address: pair,
          fromBlock: "0x" + from.toString(16),
          toBlock: "0x" + to2.toString(16),
          topics: [[TOPIC.Sync, TOPIC.Swap]],
        },
      ]);

      if (logs && logs.length) {
        // 时间戳：只查「真的产生过事件的区块」，而不是每个块都查
        const bns = [...new Set(logs.map((l) => parseInt(l.blockNumber, 16)))];
        const timeMap = {};
        await Promise.all(
          bns.map(async (bn) => {
            try {
              const b = await rpcAny("eth_getBlockByNumber", ["0x" + bn.toString(16), false]);
              timeMap[bn] = b && b.timestamp ? parseInt(b.timestamp, 16) * 1000 : null;
            } catch (e) {
              timeMap[bn] = null;
            }
          })
        );

        // ⚠️ 与 export-pool.js 相同的顺序规则：一个区块内 Sync 在 Swap 之前。
        //    先把成交量按区块归集，再在 Sync 时取用 —— 否则成交量会错位一格。
        const volByBlock = new Map();
        for (const l of logs) {
          if (l.topics[0] !== TOPIC.Swap) continue;
          const w = splitWords(l.data);
          const weth = dec18(BigInt(w[1]) + BigInt(w[3]));
          const cur = volByBlock.get(parseInt(l.blockNumber, 16)) || { volQuote: 0, trades: 0 };
          cur.volQuote += weth;
          cur.trades += 1;
          volByBlock.set(parseInt(l.blockNumber, 16), cur);
        }

        const newTrades = [];
        const newPoints = [];

        for (const l of logs) {
          const bn = parseInt(l.blockNumber, 16);
          const base = { bn, t: timeMap[bn], tx: l.transactionHash };
          const w = splitWords(l.data);

          if (l.topics[0] === TOPIC.Sync) {
            const r0 = BigInt(w[0]);
            const r1 = BigInt(w[1]);
            if (!r0 || !r1) continue;
            const vol = volByBlock.get(bn) || { volQuote: 0, trades: 0 };
            newPoints.push({
              t: base.t,
              bn,
              tx: base.tx,
              price: Number(r1) / Number(r0),
              volQuote: vol.volQuote,
              trades: vol.trades,
            });
          } else if (l.topics[0] === TOPIC.Swap) {
            const a0in = BigInt(w[0]);
            const a1in = BigInt(w[1]);
            const a0out = BigInt(w[2]);
            const a1out = BigInt(w[3]);
            const isBuy = a1in > 0n && a0out > 0n; // 用 WETH 买 LAK
            const isSell = a0in > 0n && a1out > 0n; // 用 LAK 换 WETH
            const lak = dec18(a0in + a0out);
            const weth = dec18(a1in + a1out);
            newTrades.push({
              t: base.t,
              bn,
              tx: base.tx,
              // ⚠️ Swap 的 `to` 是「代币接收方」而非发起人；卖出时是 Router 自身。
              //    保留它是为了与静态数据字段一致，不可当作交易者展示。
              to: "0x" + l.topics[2].slice(26),
              side: isBuy ? "buy" : isSell ? "sell" : "swap",
              lakIn: dec18(a0in),
              lakOut: dec18(a0out),
              wethIn: dec18(a1in),
              wethOut: dec18(a1out),
              lak,
              weth,
              price: weth > 0 && lak > 0 ? weth / lak : null,
            });
          }
        }

        if (newTrades.length) onTrades(newTrades);
        if (newPoints.length && onPoints) onPoints(newPoints);
      }

      cursor = to2 + 1;
      fails = 0;
      onStatus(to2 >= latest ? "ok" : "syncing");
    } catch (e) {
      fails += 1;
      onStatus("error");
      // 退避：失败越多等越久，但上限 2 分钟 —— 不要变成持续打节点
      if (timer) clearTimeout(timer);
      const backoff = Math.min(intervalMs * Math.pow(2, Math.min(fails, 4)), 120000);
      timer = setTimeout(tick, backoff);
      busy = false;
      return;
    }
    busy = false;
    if (!stopped) schedule();
  }

  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(tick, intervalMs);
  }

  // 页面切到后台时暂停轮询 —— 没人看的时候不该持续打 RPC
  function onVis() {
    if (document.hidden) {
      if (timer) clearTimeout(timer);
      timer = null;
      onStatus("paused");
    } else {
      tick(); // 回到前台立刻补一次，而不是等下一个周期
    }
  }

  document.addEventListener("visibilitychange", onVis);
  tick();

  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    },
    poke: tick,
  };
}
