/**
 * 创建 Gnosis Safe 多签（用于接收 LAK 合约的全部管理角色）
 *
 * 用法：
 *   npx hardhat run scripts/create-safe.js --network sepolia
 *   OWNERS=0xaaa,0xbbb THRESHOLD=2 npx hardhat run scripts/create-safe.js --network sepolia
 *   SALT=12345 npx hardhat run scripts/create-safe.js --network sepolia
 *
 * 环境变量：
 *   OWNERS     多签持有人地址，逗号分隔；缺省为当前部署账户
 *   THRESHOLD  执行所需签名数，缺省 1（必须 <= OWNERS 数量）
 *   SALT       部署盐值，决定最终地址；缺省为时间戳，重复使用同一 SALT+OWNERS 可得到同一地址
 *   SAFE_VERSION  Safe 合约版本，缺省 1.4.1
 *
 * 说明：地址由 OWNERS/THRESHOLD/SALT 唯一决定（CREATE2），可先预测再部署。
 */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

async function main() {
  const { ethers, network } = hre;
  const [deployer] = await ethers.getSigners();

  const owners = (process.env.OWNERS || deployer.address)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const threshold = Number(process.env.THRESHOLD || 1);
  const salt = process.env.SALT || String(Date.now());
  const safeVersion = process.env.SAFE_VERSION || "1.4.1";

  for (const o of owners) {
    if (!ethers.isAddress(o)) throw new Error("OWNERS 中存在非法地址: " + o);
  }
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > owners.length) {
    throw new Error(`THRESHOLD 必须在 1..${owners.length} 之间`);
  }

  const pk = (process.env.PRIVATE_KEY || "").split(",")[0].trim();
  const signer = pk.startsWith("0x") ? pk : "0x" + pk;
  if (!signer || signer.length !== 66) throw new Error("请先在 .env 配置 PRIVATE_KEY");

  console.log("=".repeat(66));
  console.log(`网络        : ${network.name} (chainId ${(await ethers.provider.getNetwork()).chainId})`);
  console.log(`创建账户    : ${deployer.address}`);
  console.log(`余额        : ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} ETH`);
  console.log(`持有人      : ${owners.join(", ")}`);
  console.log(`签名阈值    : ${threshold} / ${owners.length}`);
  console.log(`Safe 版本   : ${safeVersion}  salt=${salt}`);
  console.log("=".repeat(66));

  const Safe = require("@safe-global/protocol-kit").default || require("@safe-global/protocol-kit");

  const protocolKit = await Safe.init({
    provider: hre.network.config.url,
    signer,
    predictedSafe: {
      safeAccountConfig: { owners, threshold },
      safeDeploymentConfig: { saltNonce: salt, safeVersion },
    },
  });

  // protocol-kit 8.x 的方法名是 getAddress（旧版为 getSafeAddress）
  const safeAddress = await protocolKit.getAddress();
  console.log(`预测地址    : ${safeAddress}`);

  if (await protocolKit.isSafeDeployed()) {
    console.log("该地址已部署，无需重复创建。");
  } else {
    const deployTx = await protocolKit.createSafeDeploymentTransaction();
    const tx = await deployer.sendTransaction({ to: deployTx.to, value: BigInt(deployTx.value), data: deployTx.data });
    console.log(`部署交易    : ${tx.hash}`);
    const receipt = await tx.wait();
    console.log(`已上链      : 区块 ${receipt.blockNumber}，gas ${receipt.gasUsed}`);
  }

  const info = {
    network: network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    safeAddress,
    owners,
    threshold,
    safeVersion,
    salt,
    createdAt: new Date().toISOString(),
  };
  const dir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `safe-${network.name}.json`), JSON.stringify(info, null, 2));
  console.log(`保存记录    : deployments/safe-${network.name}.json`);
  console.log();
  console.log("下一步：把 LAK 的角色交接到该多签地址（脚本已备好）");
  console.log(`  TOKEN=<合约地址> ACCOUNT=${safeAddress} ACTION=grant ROLE=DEFAULT_ADMIN_ROLE npx hardhat run scripts/roles.js --network ${network.name}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
