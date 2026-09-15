/**
 * 在区块浏览器上验证合约源码
 * 用法：npx hardhat run scripts/verify.js --network sepolia
 */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

async function main() {
  const { network } = hre;
  const file = path.join(__dirname, "..", "deployments", `${network.name}.json`);
  if (!fs.existsSync(file)) throw new Error(`未找到部署记录: ${file}，请先执行部署`);

  const info = JSON.parse(fs.readFileSync(file, "utf8"));
  const initialSupply = hre.ethers.parseUnits(info.initialSupply, 18);

  console.log(`验证 ${info.address} @ ${network.name} ...`);
  await hre.run("verify:verify", {
    address: info.address,
    constructorArguments: [initialSupply, info.deployer],
  });
  console.log("✔ 验证完成");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
