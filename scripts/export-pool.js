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

  const points = [];
  const trades = [];
  let reserve = null;
  let pending = null;

  for (const l of logs) {
    const base = { bn: l.bn, t: timeMap[l.bn], tx: l.transactionHash };
    const d = (l.data || "0x").slice(2);
    const w = [];
    for (let i = 0; i < d.length; i += 64) w.push("0x" + d.slice(i, i + 64));

    if (l.topics[0] === TOPIC.Sync) {
      const r0 = BigInt(w[0]), r1 = BigInt(w[1]);
      if (!r0 || !r1) continue;
      reserve = { r0, r1 };
      points.push({
        t: base.t,
        bn: base.bn,
        tx: base.tx,
        price: Number(r0) / Number(r1), // 1 WETH = ? LAK
        volQuote: pending ? pending.volQuote : 0,
        trades: pending ? pending.trades : 0,
      });
      pending = null;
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
        to: "0x" + l.topics[2].slice(26),
        side: isBuy ? "buy" : isSell ? "sell" : "swap",
        lakIn: dec18(a0in),
        lakOut: dec18(a0out),
        wethIn: dec18(a1in),
        wethOut: dec18(a1out),
        lak,
        weth,
        price: reserve ? Number(reserve.r0) / Number(reserve.r1) : null,
      });
      if (!pending) pending = { volQuote: 0, trades: 0 };
      pending.volQuote += weth;
      pending.trades += 1;
    }
  }

  /* ---------------------------- 3. LP 数据 ---------------------------- */

  const lp = new ethers.Contract(pairAddress, ERC20_LP, new ethers.JsonRpcProvider(DEFAULT_RPCS[0]));
  const lpSupply = await tryAll("totalSupply", (p) =>
    new ethers.Contract(pairAddress, ERC20_LP, p).totalSupply()
  );
  const lpBalance = await tryAll("balanceOf", (p) =>
    new ethers.Contract(pairAddress, ERC20_LP, p).balanceOf(pool.lpHolder)
  );

  /* ---------------------------- 4. 写出 ---------------------------- */

  const out = {
    network,
    chainId: pool.chainId,
    pair: pairAddress,
    token: deployment.address,
    tokenSymbol: deployment.symbol || "LAK",
    quoteSymbol: "WETH",
    protocol: "Uniswap V2",
    createBlock: fromBlock,
    latestBlock,
    exportedAt: new Date().toISOString(),
    reserves: { r0: reserve ? reserve.r0.toString() : null, r1: reserve ? reserve.r1.toString() : null },
    lpSupply: lpSupply.toString(),
    lpHolder: pool.lpHolder,
    lpBalance: lpBalance.toString(),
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
  console.log(`最新储备     : ${dec18(reserve.r0).toFixed(4)} LAK + ${dec18(reserve.r1).toFixed(6)} WETH`);
  console.log(`LP 总供应    : ${dec18(lpSupply).toFixed(6)}（持有 ${dec18(lpBalance).toFixed(6)}）`);
  console.log(`已写入       : ${outRel}  (${(fs.statSync(outPath).size / 1024).toFixed(1)} KB)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
