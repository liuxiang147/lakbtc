/**
 * 资产移交：把部署账户持有的 LAK 转入 Gnosis Safe 多签
 *
 * 背景：**治理角色移交 ≠ 代币资产移交**。部署完成时创世发行的 LAK 铸造在部署账户，
 *       随后移交的只是七类管理角色。要让「管理权」与「资产」同处一个受多签保护的位置，
 *       必须另行把代币转过去。
 *
 * 用法：
 *   npx hardhat run scripts/fund-safe.js --network sepolia
 *   AMOUNT=1000000 npx hardhat run scripts/fund-safe.js --network sepolia   # 只转指定数量
 *
 * 环境变量：
 *   SAFE   目标多签地址；缺省读取 deployments/safe-<network>.json
 *   TOKEN  LAK 合约地址；缺省读取 deployments/<network>.json
 *   AMOUNT 转账数量（人类可读单位，如 6300000）；缺省为部署账户的全部余额
 *
 * 说明：
 *   - 这是标准 ERC-20 转账，**不受合约角色限制、也不经过时间锁**
 *   - 部署账户在合约内被设为 `feeExempt`，且当前 `feeBps = 0`、销毁率 `0`，
 *     因此转账为零损耗；脚本会在转账前后核对总供应与双方余额，确认没有销毁或抽费
 */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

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

  if (!ethers.isAddress(safeAddress)) throw new Error("多签地址非法: " + safeAddress);
  if ((await ethers.provider.getCode(safeAddress)) === "0x") throw new Error("多签地址上没有合约代码");
  if (safeAddress.toLowerCase() === deployer.address.toLowerCase()) throw new Error("目标与部署账户相同");

  const token = await ethers.getContractAt("LAK", tokenAddress);

  const balanceBefore = await token.balanceOf(deployer.address);
  const safeBefore = await token.balanceOf(safeAddress);
  const supplyBefore = await token.totalSupply();

  const amount = process.env.AMOUNT ? ethers.parseUnits(process.env.AMOUNT, 18) : balanceBefore;

  console.log("=".repeat(72));
  console.log(`网络         : ${network.name}`);
  console.log(`代币         : ${tokenAddress}`);
  console.log(`部署账户     : ${deployer.address}`);
  console.log(`多签         : ${safeAddress}`);
  console.log(`链上总供应   : ${ethers.formatUnits(supplyBefore, 18)} LAK`);
  console.log(`部署账户余额 : ${ethers.formatUnits(balanceBefore, 18)} LAK`);
  console.log(`多签余额     : ${ethers.formatUnits(safeBefore, 18)} LAK`);
  console.log(`本次转账     : ${ethers.formatUnits(amount, 18)} LAK`);
  console.log("=".repeat(72));

  if (amount > balanceBefore) throw new Error("转账数量超过部署账户余额");
  if (amount === 0n) {
    console.log("余额为 0，无需转账。");
    return;
  }

  const feeBps = await token.feeBps();
  const burnBps = await token.currentBurnBps();
  const exempt = await token.isFeeExempt(deployer.address);
  console.log(`费率 ${feeBps} bps / 当前销毁率 ${burnBps} bps / 部署账户豁免: ${exempt}`);
  console.log("→ 预期零损耗" + (feeBps === 0n && burnBps === 0n ? "（费率与销毁率均为 0）" : "⚠️ 存在扣减，请核对"));
  console.log();

  const tx = await token.transfer(safeAddress, amount);
  console.log(`转账交易     : ${tx.hash}`);
  const receipt = await tx.wait();
  console.log(`已上链       : 区块 ${receipt.blockNumber}，gas ${receipt.gasUsed}`);

  const balanceAfter = await token.balanceOf(deployer.address);
  const safeAfter = await token.balanceOf(safeAddress);
  const supplyAfter = await token.totalSupply();

  console.log();
  console.log("--- 转账后核对 ---");
  const gained = safeAfter - safeBefore;
  console.log(`多签余额     : ${ethers.formatUnits(safeBefore, 18)} → ${ethers.formatUnits(safeAfter, 18)}（+${ethers.formatUnits(gained, 18)}）`);
  console.log(`部署账户余额 : ${ethers.formatUnits(balanceBefore, 18)} → ${ethers.formatUnits(balanceAfter, 18)}`);
  console.log(`链上总供应   : ${ethers.formatUnits(supplyBefore, 18)} → ${ethers.formatUnits(supplyAfter, 18)}`);
  console.log(`到账完整性   : ${gained === amount ? "✅ 全额到账，零损耗" : `⚠️ 差额 ${ethers.formatUnits(amount - gained, 18)}`}`);
  console.log(`总供应变化   : ${supplyBefore === supplyAfter ? "✅ 无销毁" : "⚠️ 发生销毁"}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
