/**
 * 链上交互：查询 / 转账 / 增发 / 销毁 / 行情指数 / 销毁策略 / 手续费
 *
 * 用法：
 *   TOKEN=0x... npx hardhat run scripts/interact.js --network sepolia
 *   TOKEN=0x... ACTION=transfer TO=0x... AMOUNT=100 npx hardhat run scripts/interact.js --network sepolia
 *   TOKEN=0x... ACTION=mint    TO=0x... AMOUNT=1000 npx hardhat run scripts/interact.js --network sepolia
 *   TOKEN=0x... ACTION=burn    TO=0x... AMOUNT=1000 npx hardhat run scripts/interact.js --network sepolia
 *   TOKEN=0x... ACTION=index   ENT=1.15 MUSIC=1.08 npx hardhat run scripts/interact.js --network sepolia
 *   TOKEN=0x... ACTION=policy  BASE=50 SENS=100 MAXBURN=500 WEIGHT=5000 AUTO=true npx hardhat run scripts/interact.js --network sepolia
 *   TOKEN=0x... ACTION=fee     FEE=100 FEETO=0x... npx hardhat run scripts/interact.js --network sepolia
 */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

async function resolve(network) {
  if (process.env.TOKEN) return process.env.TOKEN;
  const f = path.join(__dirname, "..", "deployments", `${network.name}.json`);
  if (!fs.existsSync(f)) throw new Error("请设置 TOKEN 环境变量");
  return JSON.parse(fs.readFileSync(f, "utf8")).address;
}

async function main() {
  const { ethers, network } = hre;
  const [me] = await ethers.getSigners();
  const token = await ethers.getContractAt("LAK", await resolve(network));
  const decimals = Number(await token.decimals());
  const fmt = (v) => ethers.formatUnits(v, decimals);

  console.log("---- LAK 链上信息 ----");
  console.log("合约      :", await token.getAddress());
  console.log("名称      :", await token.name(), `(${await token.symbol()})`);
  console.log("总供应    :", fmt(await token.totalSupply()));
  console.log("硬顶      :", fmt(await token.MAX_SUPPLY()));
  console.log("累计销毁  :", fmt(await token.totalBurned()));
  console.log("手续费    :", (await token.feeBps()).toString(), "bps");
  console.log("当前销毁率:", (await token.currentBurnBps()).toString(), "bps");
  console.log("娱乐指数  :", fmt(await token.entertainmentIndex()), " 电子音乐指数:", fmt(await token.musicIndex()));
  console.log("我的余额  :", fmt(await token.balanceOf(me.address)));

  const action = (process.env.ACTION || "info").toLowerCase();
  const amount = process.env.AMOUNT ? ethers.parseUnits(process.env.AMOUNT, decimals) : 0n;

  if (action === "transfer") {
    const tx = await token.transfer(process.env.TO, amount);
    await tx.wait();
    console.log(`✔ 已转出 ${process.env.AMOUNT} LAK → ${process.env.TO}`);
  } else if (action === "mint") {
    const tx = await token.mint(process.env.TO, amount);
    await tx.wait();
    console.log(`✔ 已增发 ${process.env.AMOUNT} LAK → ${process.env.TO}`);
  } else if (action === "burn") {
    const tx = await token.burnFromAccount(process.env.TO, amount);
    await tx.wait();
    console.log(`✔ 已销毁 ${process.env.TO} 的 ${process.env.AMOUNT} LAK`);
  } else if (action === "index") {
    const ent = ethers.parseUnits(process.env.ENT || "1", 18);
    const music = ethers.parseUnits(process.env.MUSIC || "1", 18);
    const tx = await token.setIndustryIndex(ent, music);
    await tx.wait();
    console.log("✔ 行情指数已更新，当前销毁率:", (await token.currentBurnBps()).toString(), "bps");
  } else if (action === "policy") {
    const tx = await token.setBurnPolicy(
      Number(process.env.BASE || 0),
      Number(process.env.SENS || 0),
      Number(process.env.MAXBURN || 500),
      Number(process.env.WEIGHT || 5000),
      (process.env.AUTO || "false") === "true"
    );
    await tx.wait();
    console.log("✔ 销毁策略已更新，当前销毁率:", (await token.currentBurnBps()).toString(), "bps");
  } else if (action === "fee") {
    if (process.env.FEETO) {
      const t1 = await token.setFeeRecipient(process.env.FEETO);
      await t1.wait();
    }
    const tx = await token.setFeeBps(Number(process.env.FEE || 0));
    await tx.wait();
    console.log("✔ 手续费已设为", process.env.FEE || 0, "bps");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
