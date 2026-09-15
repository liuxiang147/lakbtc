/**
 * 空投 / 批量分发（演出分成、club 会员奖励、DJ 打赏）
 * 用法：npm run airdrop:sepolia
 *
 * 数据源：data/airdrop.csv，格式（首行可为表头）：
 *   address,amount
 *   0xAbC...,100
 *
 * 环境变量：TOKEN 合约地址（缺省读取 deployments/<network>.json）
 */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

function loadRecipients() {
  const file = path.join(__dirname, "..", "data", "airdrop.csv");
  if (!fs.existsSync(file)) throw new Error(`缺少空投名单: ${file}（可参考 data/airdrop.example.csv）`);
  return fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !l.toLowerCase().startsWith("address"))
    .map((line) => {
      const [addr, amount] = line.split(",");
      return { to: addr.trim(), amount: amount.trim() };
    });
}

async function main() {
  const { ethers, network } = hre;
  const [sender] = await ethers.getSigners();

  let address = process.env.TOKEN;
  if (!address) {
    const f = path.join(__dirname, "..", "deployments", `${network.name}.json`);
    if (!fs.existsSync(f)) throw new Error("未指定 TOKEN 且无部署记录");
    address = JSON.parse(fs.readFileSync(f, "utf8")).address;
  }

  const token = await ethers.getContractAt("LAK", address);
  const decimals = Number(await token.decimals());
  const list = loadRecipients();

  const recipients = list.map((x) => x.to);
  const amounts = list.map((x) => ethers.parseUnits(x.amount, decimals));
  const total = amounts.reduce((a, b) => a + b, 0n);

  console.log(`合约: ${address}  空投 ${recipients.length} 个地址，合计 ${ethers.formatUnits(total, decimals)} LAK`);

  const balance = await token.balanceOf(sender.address);
  if (balance < total) throw new Error(`余额不足: ${ethers.formatUnits(balance, decimals)} LAK`);

  const tx = await token.batchTransfer(recipients, amounts);
  console.log(`交易已发送: ${tx.hash}`);
  await tx.wait();
  console.log("✔ 空投完成");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
