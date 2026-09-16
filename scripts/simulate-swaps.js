/**
 * 测试网流动性演练：批量产生真实的链上兑换
 *
 * ⚠️ 用途与边界（务必先读）
 *   - 本脚本**仅用于验证池子功能与前端 K 线渲染**，在 Sepolia 测试网产生**真实但无价值**的交易
 *   - 测试网资产**没有市场价值**。由此产生的"K 线"**不得用于任何宣传、定价或对外展示**，
 *     页面已显著标注「测试网演练数据」
 *   - 每笔都是真实的链上交易，可在区块浏览器逐笔复核
 *
 * 用法：
 *   npx hardhat run scripts/simulate-swaps.js --network sepolia
 *   ROUNDS=16 DELAY_MS=3000 npx hardhat run scripts/simulate-swaps.js --network sepolia
 *
 * 环境变量：
 *   ROUNDS    轮数（默认 12）
 *   MIN_ETH   单笔最小 ETH（默认 0.0004）
 *   MAX_ETH   单笔最大 ETH（默认 0.0016）
 *   DELAY_MS  每轮间隔毫秒（默认 4000，避免节点限流）
 *   BUY_RATIO 买入概率（默认 0.55）
 */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

const ROUTER = "0xeE567Fe1712Faf6149d80dA1E6934E354124CfE3";
const WETH = "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14";

const ROUTER_ABI = [
  "function swapExactETHForTokens(uint amountOutMin, address[] path, address to, uint deadline) payable returns (uint[] amounts)",
  "function swapExactTokensForETH(uint amountIn, uint amountOutMin, address[] path, address to, uint deadline) returns (uint[] amounts)",
];

function readJson(rel) {
  const f = path.join(__dirname, "..", rel);
  if (!fs.existsSync(f)) throw new Error("缺少文件: " + rel);
  return JSON.parse(fs.readFileSync(f, "utf8"));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);

async function main() {
  const { ethers, network } = hre;
  const [signer] = await ethers.getSigners();

  const deployment = readJson(`deployments/${network.name}.json`);
  const pool = readJson(`deployments/pool-${network.name}.json`);
  const tokenAddress = deployment.address;
  const pairAddress = pool.pair;

  const token = await ethers.getContractAt("LAK", tokenAddress);
  const router = new ethers.Contract(ROUTER, ROUTER_ABI, signer);

  const rounds = Number(process.env.ROUNDS || 12);
  const minEth = ethers.parseEther(process.env.MIN_ETH || "0.0004");
  const maxEth = ethers.parseEther(process.env.MAX_ETH || "0.0016");
  const delay = Number(process.env.DELAY_MS || 4000);
  const buyRatio = Number(process.env.BUY_RATIO || 0.55);

  const ethBal = await ethers.provider.getBalance(signer.address);
  const lakBal = await token.balanceOf(signer.address);

  console.log("=".repeat(72));
  console.log(`⚠️  测试网演练 —— 产生的交易无市场价值，K 线不得用于宣传或定价`);
  console.log(`网络         : ${network.name}`);
  console.log(`账户         : ${signer.address}`);
  console.log(`账户 ETH     : ${ethers.formatEther(ethBal)}`);
  console.log(`账户 LAK     : ${ethers.formatUnits(lakBal, 18)}`);
  console.log(`计划轮数     : ${rounds}（买入概率 ${Math.round(buyRatio * 100)}%，间隔 ${delay}ms）`);
  console.log("=".repeat(72));

  if (ethBal < ethers.parseEther("0.005")) throw new Error("ETH 余额过低，无法完成演练");

  let buyCount = 0, sellCount = 0, failed = 0;
  const hashes = [];

  for (let i = 1; i <= rounds; i++) {
    const isBuy = Math.random() < buyRatio;
    const deadline = Math.floor(Date.now() / 1000) + 600;
    try {
      let tx;
      if (isBuy) {
        const value = minEth + (maxEth - minEth) * BigInt(Math.floor(Math.random() * 1000)) / 1000n;
        tx = await router.swapExactETHForTokens(0, [WETH, tokenAddress], signer.address, deadline, { value });
        buyCount++;
        console.log(`[${i}/${rounds}] 买入 LAK  ← ${ethers.formatEther(value)} ETH`);
      } else {
        // 卖出数量按池子储备的百分比估算，避免价格被瞬间打穿
        // 注意：ethers v6 里合约对象没有 .provider，要用 runner.provider（或直接用 ethers.provider）
        const raw = await ethers.provider.call({ to: pairAddress, data: "0x0902f1ac" });
        const hh = raw.slice(2);
        const pairRes = { r0: BigInt("0x" + hh.slice(0, 64)), r1: BigInt("0x" + hh.slice(64, 128)) };
        const pct = rand(2, 6) / 100;
        const lakIn = (pairRes.r0 * BigInt(Math.round(pct * 1000))) / 100000n;
        const allowance = await token.allowance(signer.address, ROUTER);
        if (allowance < lakIn) {
          const ap = await token.approve(ROUTER, ethers.MaxUint256);
          await ap.wait();
        }
        tx = await router.swapExactTokensForETH(lakIn, 0, [tokenAddress, WETH], signer.address, deadline);
        sellCount++;
        console.log(`[${i}/${rounds}] 卖出 LAK  → ${ethers.formatUnits(lakIn, 18)} LAK`);
      }
      const rc = await tx.wait();
      hashes.push({ hash: tx.hash, block: rc.blockNumber, gas: rc.gasUsed.toString() });
      console.log(`            ✔ 区块 ${rc.blockNumber}`);
    } catch (e) {
      failed++;
      console.log(`            ✖ 失败：${(e.shortMessage || e.message || "").slice(0, 90)}`);
    }
    if (i < rounds) await sleep(delay);
  }

  console.log();
  console.log("=".repeat(72));
  console.log(`完成：买入 ${buyCount} 笔 / 卖出 ${sellCount} 笔 / 失败 ${failed} 笔`);
  console.log(`账户 ETH     : ${ethers.formatEther(await ethers.provider.getBalance(signer.address))}`);
  console.log(`账户 LAK     : ${ethers.formatUnits(await token.balanceOf(signer.address), 18)}`);
  console.log();
  console.log("下一步：重新导出数据并部署");
  console.log("  npx hardhat run scripts/export-pool.js --network sepolia");
  console.log("  node scripts/build.js && (部署)");

  const out = path.join(__dirname, "..", "deployments", `simulation-${network.name}.json`);
  fs.writeFileSync(out, JSON.stringify({
    network: network.name,
    at: new Date().toISOString(),
    rounds, buyCount, sellCount, failed,
    txs: hashes,
    warning: "测试网演练交易，无市场价值，不得用于宣传或定价",
  }, null, 2));
  console.log(`记录已保存   : deployments/simulation-${network.name}.json`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
