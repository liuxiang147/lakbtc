/**
 * 在 DEX 上为 LAK 创建交易对并注入初始流动性（测试网演练）
 *
 * 用法：
 *   npx hardhat run scripts/create-pool.js --network sepolia
 *   LAK_AMOUNT=5000 ETH_AMOUNT=0.02 npx hardhat run scripts/create-pool.js --network sepolia
 *
 * 环境变量：
 *   TOKEN        LAK 合约地址；缺省读 deployments/<network>.json
 *   SAFE         多签地址；缺省读 deployments/safe-<network>.json
 *   LAK_AMOUNT   注入的 LAK 数量（人类可读，默认 1000）
 *   ETH_AMOUNT   注入的 ETH 数量（默认 0.01）
 *   ROUTER       路由合约；缺省用 Sepolia 上的 Uniswap V2 Router02
 *   LP_TO        LP 代币接收地址；缺省为多签（对应白皮书「LP 锁定与公示」）
 *
 * 说明：
 *   - 流动性池的初始比例**仅用于测试网演练**，不构成任何定价、参考价或价格承诺
 *   - 脚本会先校验 Router / Factory / WETH 三者接口自洽，避免把资金注入错误地址
 *   - LP 代币默认发给多签 —— 即把流动性凭证锁进国库，而不是留在运营热钱包
 *   - 建池前需要部署账户已持有足够的 LAK（可从多签拨付，见 README 的运营命令）
 */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

// Sepolia 上的 Uniswap V2（部署前脚本会自行核验接口自洽）
const DEFAULT_ROUTER = "0xeE567Fe1712Faf6149d80dA1E6934E354124CfE3";
const FACTORY = "0xF62c03E08ada871A0bEb309762E260a7a6a880E6";
const WETH = "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14";

const ROUTER_ABI = [
  "function factory() view returns (address)",
  "function WETH() view returns (address)",
  "function addLiquidityETH(address token, uint amountTokenDesired, uint amountTokenMin, uint amountETHMin, address to, uint deadline) payable returns (uint amountToken, uint amountETH, uint liquidity)",
];
const FACTORY_ABI = [
  "function getPair(address,address) view returns (address)",
  "function allPairsLength() view returns (uint256)",
];
const PAIR_ABI = [
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
];

function readJson(rel) {
  const f = path.join(__dirname, "..", rel);
  if (!fs.existsSync(f)) throw new Error("缺少文件: " + rel);
  return JSON.parse(fs.readFileSync(f, "utf8"));
}

async function main() {
  const { ethers, network } = hre;
  const [deployer] = await ethers.getSigners();

  const tokenAddress = process.env.TOKEN || readJson(`deployments/${network.name}.json`).address;
  const safeAddress = process.env.SAFE || readJson(`deployments/safe-${network.name}.json`).safeAddress;
  const routerAddress = process.env.ROUTER || DEFAULT_ROUTER;
  const lpTo = process.env.LP_TO || safeAddress;

  const lakAmount = ethers.parseUnits(process.env.LAK_AMOUNT || "1000", 18);
  const ethAmount = ethers.parseEther(process.env.ETH_AMOUNT || "0.01");

  const token = await ethers.getContractAt("LAK", tokenAddress);
  const router = new ethers.Contract(routerAddress, ROUTER_ABI, deployer);
  const factory = new ethers.Contract(FACTORY, FACTORY_ABI, deployer);

  console.log("=".repeat(74));
  console.log(`网络         : ${network.name}`);
  console.log(`LAK 合约     : ${tokenAddress}`);
  console.log(`路由合约     : ${routerAddress}`);
  console.log(`LP 接收方    : ${lpTo}${lpTo === safeAddress ? "（多签，即流动性凭证锁进国库）" : ""}`);
  console.log(`注入 LAK     : ${ethers.formatUnits(lakAmount, 18)}`);
  console.log(`注入 ETH     : ${ethers.formatEther(ethAmount)}`);
  console.log("=".repeat(74));

  /* ---------------------- 1. 核验 DEX 合约接口自洽 ---------------------- */

  const [routerFactory, routerWeth] = await Promise.all([router.factory(), router.WETH()]);
  const okFactory = routerFactory.toLowerCase() === FACTORY.toLowerCase();
  const okWeth = routerWeth.toLowerCase() === WETH.toLowerCase();
  console.log();
  console.log("--- DEX 接口核验 ---");
  console.log(`Router.factory() = ${routerFactory}  ${okFactory ? "✅" : "❌ 与预期不符"}`);
  console.log(`Router.WETH()    = ${routerWeth}  ${okWeth ? "✅" : "❌ 与预期不符"}`);
  if (!okFactory || !okWeth) throw new Error("路由合约与预期不符，已中止（避免资金注入错误地址）");

  const pairBefore = await factory.getPair(tokenAddress, routerWeth);
  console.log(`LAK/WETH 交易对  = ${pairBefore}${pairBefore === ethers.ZeroAddress ? "（尚未创建，本次将创建）" : "（已存在，本次为其增加流动性）"}`);
  console.log(`Factory 交易对总数: ${(await factory.allPairsLength()).toString()}`);

  /* --------------------------- 2. 余额与授权 --------------------------- */

  const lakBal = await token.balanceOf(deployer.address);
  const ethBal = await ethers.provider.getBalance(deployer.address);
  console.log();
  console.log("--- 资金检查 ---");
  console.log(`部署账户 LAK : ${ethers.formatUnits(lakBal, 18)}（需 ≥ ${ethers.formatUnits(lakAmount, 18)}）`);
  console.log(`部署账户 ETH : ${ethers.formatEther(ethBal)}（需 ≥ ${ethers.formatEther(ethAmount)} + gas）`);
  if (lakBal < lakAmount) throw new Error("LAK 不足 —— 请先从多签拨付到部署账户");
  if (ethBal <= ethAmount) throw new Error("ETH 不足");

  const allowance = await token.allowance(deployer.address, routerAddress);
  if (allowance < lakAmount) {
    const tx = await token.approve(routerAddress, lakAmount);
    console.log(`\n授权路由     : ${tx.hash}`);
    await tx.wait();
    console.log(`已授权 ${ethers.formatUnits(lakAmount, 18)} LAK 给路由合约`);
  } else {
    console.log(`已有足够授权 : ${ethers.formatUnits(allowance, 18)} LAK`);
  }

  /* ---------------------------- 3. 注入流动性 ---------------------------- */

  const slippageBps = 9500n; // 允许 5% 滑点
  const amountTokenMin = (lakAmount * slippageBps) / 10000n;
  const amountEthMin = (ethAmount * slippageBps) / 10000n;
  const now = Math.floor(Date.now() / 1000);

  console.log();
  console.log("--- 注入流动性 ---");
  const tx = await router.addLiquidityETH(
    tokenAddress,
    lakAmount,
    amountTokenMin,
    amountEthMin,
    lpTo,
    now + 1200,
    { value: ethAmount }
  );
  console.log(`交易         : ${tx.hash}`);
  const receipt = await tx.wait();
  console.log(`已上链       : 区块 ${receipt.blockNumber}，gas ${receipt.gasUsed}`);

  /* ------------------------------ 4. 结果核验 ------------------------------ */

  const pairAddress = await factory.getPair(tokenAddress, routerWeth);
  const pair = new ethers.Contract(pairAddress, PAIR_ABI, deployer);
  const [token0, reserves, lpSupply] = await Promise.all([
    pair.token0(),
    pair.getReserves(),
    pair.totalSupply(),
  ]);
  const lakIsToken0 = token0.toLowerCase() === tokenAddress.toLowerCase();
  const reserveLak = lakIsToken0 ? reserves[0] : reserves[1];
  const reserveWeth = lakIsToken0 ? reserves[1] : reserves[0];
  const lpBalance = await pair.balanceOf(lpTo);

  console.log();
  console.log("--- 池子核验 ---");
  console.log(`交易对地址   : ${pairAddress}`);
  console.log(`token0/token1: ${token0} / ${lakIsToken0 ? routerWeth : tokenAddress}`);
  console.log(`储备 LAK     : ${ethers.formatUnits(reserveLak, 18)}`);
  console.log(`储备 WETH    : ${ethers.formatEther(reserveWeth)}`);
  console.log(`LP 总供应    : ${ethers.formatEther(lpSupply)}`);
  console.log(`LP 持有者    : ${lpTo} 持有 ${ethers.formatEther(lpBalance)} LP`);
  console.log(`隐式比价     : 1 LAK ≈ ${ethers.formatEther(reserveWeth * 10n ** 18n / reserveLak)} ETH（仅测试网演练值，不构成任何定价）`);

  const record = {
    network: network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    protocol: "Uniswap V2",
    router: routerAddress,
    factory: FACTORY,
    weth: routerWeth,
    pair: pairAddress,
    lpToken: pairAddress,
    lpHolder: lpTo,
    initialLak: ethers.formatUnits(lakAmount, 18),
    initialEth: ethers.formatEther(ethAmount),
    txHash: tx.hash,
    blockNumber: receipt.blockNumber,
    createdAt: new Date().toISOString(),
    note: "测试网演练用流动性池；初始比例不构成任何定价、参考价或价格承诺",
  };
  const out = path.join(__dirname, "..", "deployments", `pool-${network.name}.json`);
  fs.writeFileSync(out, JSON.stringify(record, null, 2));
  console.log();
  console.log(`记录已保存   : deployments/pool-${network.name}.json`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
