/**
 * 导出流动性池的链上事件 → 静态 JSON（供前端免 CORS 读取）
 *
 * 为什么需要这个脚本：
 *   公共 RPC 对 eth_getLogs 的表现**不稳定**，实测两类失败：
 *     1. 浏览器侧被 CORS 拦截（响应缺 Access-Control-Allow-Origin），而 eth_call 却正常；
 *     2. 服务端 HeadersTimeoutError（免费节点对重查询限流/超时）。
 *   因此把「历史事件」在构建期预取为**同域静态 JSON**，「当前价格与储备」
 *   仍由前端实时 eth_call 获取 —— 避开了脆弱环节，又保住实时性。
 *
 *   脚本自身也不再依赖单一 RPC：多节点轮询 + 逐次重试。
 *
 * 用法：
 *   npx hardhat run scripts/export-pool.js --network sepolia
 *
 * 环境变量：
 *   PAIR       交易对地址；缺省读 deployments/pool-<network>.json
 *   OUT        输出路径；缺省 data/pool-<network>.json
 *   RPC_URLS   逗号分隔的候选节点；缺省见下方 DEFAULT_RPCS
 */
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

const DEFAULT_RPCS = [
  "https://sepolia.gateway.tenderly.co",
  "https://ethereum-sepolia-rpc.publicnode.com",
  "https://rpc.sepolia.ethpandaops.io",
];

const TOPIC = {
  Sync: "0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1",
  Swap: "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822",
  Mint: "0x4c209b5fc8ad50758f13e2e1088ba56a560dff690a1c6fef26394f4c03821c4f",
};

const ERC20_LP = ["function totalSupply() view returns (uint256)", "function balanceOf(address) view returns (uint256)"];

/* Chainlink 聚合器 —— 用于把「WETH 计价」折算成「USDT 计价」。
   池子本身是 LAK/WETH（链上不存在 LAK/USDT 交易对），要按 USDT 报价只能
   借用 ETH/USD 市场价折算收益：LAK/USDT = (LAK/WETH) × (ETH/USD)。
   这正是白皮书 7.6 节「按链上预言机市场参考价折算」的同一思路，
   且预言机地址与读数均公开、可在区块浏览器复核。 */
const AGGREGATOR_ABI = [
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  "function decimals() view returns (uint8)",
  "function description() view returns (string)",
];
const CHAINLINK = {
  sepolia: { ethUsd: "0x694AA1769357215DE4FAC081bf1f309aDC325306", label: "Chainlink ETH/USD" },
};

function readJson(rel) {
  const f = path.join(__dirname, "..", rel);
  if (!fs.existsSync(f)) throw new Error("缺少文件: " + rel);
  return JSON.parse(fs.readFileSync(f, "utf8"));
}

const dec18 = (v) => Number(v) / 1e18;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 依次尝试多个节点，对一个操作反复重试 */
async function tryAll(label, fn, tries = 3) {
  const urls = (process.env.RPC_URLS ? process.env.RPC_URLS.split(",") : DEFAULT_RPCS).map((s) => s.trim()).filter(Boolean);
  let last;
  for (let round = 0; round < tries; round++) {
    for (const url of urls) {
      const provider = new ethers.JsonRpcProvider(url);
      try {
        const out = await fn(provider, url);
        return out;
      } catch (e) {
        last = e;
        console.log(`   … ${label} 失败（${url.replace("https://", "")} / ${e.code || e.name}）`);
        await sleep(800);
      }
    }
  }
  throw last;
}

async function main() {
  const network = process.env.HARDHAT_NETWORK || "sepolia";
  const pool = readJson(`deployments/pool-${network}.json`);
  const deployment = readJson(`deployments/${network}.json`);

  const pairAddress = process.env.PAIR || pool.pair;
  const outRel = process.env.OUT || `data/pool-${network}.json`;
  const fromBlock = pool.blockNumber;

  console.log("=".repeat(72));
  console.log(`网络         : ${network}`);
  console.log(`交易对       : ${pairAddress}`);
  console.log(`候选节点     : ${(process.env.RPC_URLS || DEFAULT_RPCS.join(",")).split(",").length} 个`);
  console.log("=".repeat(72));

  /* ------------------------- 1. 读日志 + 时间戳 ------------------------- */

  const raw = await tryAll("getLogs", (p) =>
    p.getLogs({
      address: pairAddress,
      fromBlock,
      toBlock: "latest",
      topics: [[TOPIC.Sync, TOPIC.Swap, TOPIC.Mint]],
    })
  );

  const logs = raw
    .map((l) => ({ ...l, bn: l.blockNumber, logIndex: l.index }))
    .sort((a, b) => a.bn - b.bn || a.logIndex - b.logIndex);

  const latestBlock = logs.length ? logs[logs.length - 1].bn : fromBlock;
  const blockNums = [...new Set(logs.map((l) => l.bn))];
  const timeMap = {};
  for (const bn of blockNums) {
    const b = await tryAll(`getBlock(${bn})`, (p) => p.getBlock(bn));
    timeMap[bn] = b.timestamp * 1000;
  }

  /* --------------------- 2. 还原价格点与成交明细 --------------------- */

  /** 把事件 data 切成 32 字节字（去掉 0x 后每 64 字符一段） */
  const splitWords = (data) => {
    const d = (data || "0x").slice(2);
    const w = [];
    for (let i = 0; i < d.length; i += 64) w.push("0x" + d.slice(i, i + 64));
    return w;
  };

  /* ⚠️ 顺序陷阱（曾致成交量整体错位一格、且最后一笔成交永久丢失）：
     Uniswap V2 的 Pair.swap() 内部**先**调用 _update()（emit Sync），**后** emit Swap，
     所以同一区块内 Sync 的 logIndex **小于** Swap 的 logIndex。
     若边遍历边累积（遇 Swap 攒、遇 Sync 取），成交量就会挂到「下一根」K 线上。
     正确做法：先按区块把 Swap 成交量归集完，再在遇到 Sync 时取用。 */
  const volByBlock = new Map();
  for (const l of logs) {
    if (l.topics[0] !== TOPIC.Swap) continue;
    const w = splitWords(l.data);
    const weth = dec18(BigInt(w[1]) + BigInt(w[3]));
    const cur = volByBlock.get(l.bn) || { volQuote: 0, trades: 0 };
    cur.volQuote += weth;
    cur.trades += 1;
    volByBlock.set(l.bn, cur);
  }

  const points = [];
  const trades = [];
  let reserve = null;

  for (const l of logs) {
    const base = { bn: l.bn, t: timeMap[l.bn], tx: l.transactionHash };
    const w = splitWords(l.data);

    if (l.topics[0] === TOPIC.Sync) {
      const r0 = BigInt(w[0]), r1 = BigInt(w[1]);
      if (!r0 || !r1) continue;
      reserve = { r0, r1 };
      const vol = volByBlock.get(l.bn) || { volQuote: 0, trades: 0 };
      points.push({
        t: base.t,
        bn: base.bn,
        tx: base.tx,
        // 报价方向统一为「1 LAK = ? WETH」（quote-per-base），与交易对命名 LAK/WETH 一致。
        // 这样价格上升 = LAK 升值，避免用储备比 r0/r1 时出现「标题 LAK/WETH、数值却反向」的误读。
        price: Number(r1) / Number(r0),
        volQuote: vol.volQuote,
        trades: vol.trades,
      });
    } else if (l.topics[0] === TOPIC.Swap) {
      const a0in = BigInt(w[0]), a1in = BigInt(w[1]), a0out = BigInt(w[2]), a1out = BigInt(w[3]);
      const isBuy = a1in > 0n && a0out > 0n;   // 用 WETH 买 LAK
      const isSell = a0in > 0n && a1out > 0n;  // 用 LAK 换 WETH
      const lak = dec18(a0in + a0out);
      const weth = dec18(a1in + a1out);
      trades.push({
        t: base.t,
        bn: base.bn,
        tx: base.tx,
        // ⚠️ Swap 的 `to` 是「代币接收方」而非发起人：经 Router 买入时是用户地址，
        //    经 Router 卖出时是 Router 自身（Router 代收后再转给用户）。不可当作交易者展示。
        to: "0x" + l.topics[2].slice(26),
        side: isBuy ? "buy" : isSell ? "sell" : "swap",
        lakIn: dec18(a0in),
        lakOut: dec18(a0out),
        wethIn: dec18(a1in),
        wethOut: dec18(a1out),
        lak,
        weth,
        // 实际成交均价（而非储备比）：统一为「1 LAK = ? WETH」，
        // 如 0.001 WETH / 90.66 LAK ≈ 0.00001103 WETH/LAK
        price: weth > 0 && lak > 0 ? weth / lak : null,
      });
    }
  }

  /* ---------------------------- 3. LP 数据 ---------------------------- */

  const lpSupply = await tryAll("totalSupply", (p) =>
    new ethers.Contract(pairAddress, ERC20_LP, p).totalSupply()
  );
  const lpBalance = await tryAll("balanceOf", (p) =>
    new ethers.Contract(pairAddress, ERC20_LP, p).balanceOf(pool.lpHolder)
  );

  /* ---------------- 3.5 预言机：WETH 计价 → USDT 计价 ---------------- */

  const cl = CHAINLINK[network];
  let oracle = null;
  if (cl) {
    oracle = await tryAll("chainlink", async (p) => {
      const c = new ethers.Contract(cl.ethUsd, AGGREGATOR_ABI, p);
      const [d, r, desc] = await Promise.all([c.decimals(), c.latestRoundData(), c.description()]);
      const px = Number(r[1]) / 10 ** Number(d);
      if (!(px > 0)) throw new Error("预言机返回非正数");
      return {
        label: cl.label,
        address: cl.ethUsd,
        ethUsd: px,
        decimals: Number(d),
        roundId: r[0].toString(),
        updatedAt: new Date(Number(r[3]) * 1000).toISOString(),
        description: desc,
      };
    });
  }

  /* 折算口径（必须与前端保持一致）：
       原生（链上事实）  priceWeth = 1 LAK = ? WETH   ← 池子储备比，可直接复核
       折算（派生）      1 LAK  = ? USDT = priceWeth × ethUsd
                         1 USDT = ? LAK  = 1 / (priceWeth × ethUsd)   ← 页面主口径
     ⚠️ 全量历史点统一用**导出时刻**的 ETH/USD：这样就只是「同一个常数倍缩放」，
        K 线形状与相对变化完全不受影响；但绝对值会随下次导出的汇率整体平移，
        故页面对汇率时点有明确标注。测试网资产无价值，该数字仅用于机制演示。 */
  const ethUsd = oracle ? oracle.ethUsd : null;
  const toQuote = (priceWeth) => {
    if (!(priceWeth > 0) || !(ethUsd > 0)) return null;
    return 1 / (priceWeth * ethUsd); // LAK per USDT
  };

  for (const p of points) {
    p.priceWeth = p.price;          // 保留原生口径备查
    p.price = toQuote(p.priceWeth);
  }
  for (const t of trades) {
    t.priceWeth = t.price;
    t.price = toQuote(t.priceWeth);
  }

  /* ---------------------------- 4. 写出 ---------------------------- */

  const out = {
    network,
    chainId: pool.chainId,
    pair: pairAddress,
    token: deployment.address,
    tokenSymbol: deployment.symbol || "LAK",
    priceUnit: "LAK per USDT",
    nativeQuoteSymbol: "WETH",
    protocol: "Uniswap V2",
    createBlock: fromBlock,
    latestBlock,
    exportedAt: new Date().toISOString(),
    reserves: { r0: reserve ? reserve.r0.toString() : null, r1: reserve ? reserve.r1.toString() : null },
    lpSupply: lpSupply.toString(),
    lpHolder: pool.lpHolder,
    lpBalance: lpBalance.toString(),
    oracle,
    quoteNote: oracle
      ? `链上不存在 LAK/USDT 交易对：本页 USDT 口径由本池 LAK/WETH 储备比 × ${oracle.label}（${oracle.ethUsd.toFixed(2)} USD）折算而来，预言机读数公开可验证`
      : "未配置预言机，页面将回退为 WETH 原生计价",
    points,
    trades,
    note: "测试网演练数据；由 scripts/export-pool.js 于构建期从链上事件导出，不含任何模拟或补齐数据",
  };

  const outPath = path.join(__dirname, "..", outRel);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));

  console.log();
  console.log(`价格点       : ${points.length}`);
  console.log(`成交笔数     : ${trades.length}`);
  console.log(`最新储备     : ${reserve ? `${dec18(reserve.r0).toFixed(4)} LAK + ${dec18(reserve.r1).toFixed(6)} WETH` : "（无 Sync 事件）"}`);
  console.log(`LP 总供应    : ${dec18(lpSupply).toFixed(6)}（持有 ${dec18(lpBalance).toFixed(6)}）`);
  console.log(`已写入       : ${outRel}  (${(fs.statSync(outPath).size / 1024).toFixed(1)} KB)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
