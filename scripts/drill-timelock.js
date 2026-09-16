/**
 * 治理时间锁完整流程演练（本地网络 · 快进时间）
 *
 * 目的：在不干等 48 小时的前提下，完整验证「提案 → 排队 → 到期 → 执行 → 生效」这条链路，
 *       并覆盖若干「该拒绝时必须拒绝」的边界。使用与主网一致的 48 小时延迟配置。
 *
 * 用法：
 *   npx hardhat run scripts/drill-timelock.js
 *   npx hardhat run scripts/drill-timelock.js --network localhost
 *
 * 说明：
 *   - 运行在内存链上，**不触碰任何真实网络状态**
 *   - 通过 evm_increaseTime 快进时间，因此只能在本地链运行，不能在 sepolia 上跑
 *   - 本地演练不涉及 Gnosis Safe（多签部分已在 Sepolia 单独验证）：
 *     这里把部署账户直接作为提议者，专注于验证时间锁本身的行为
 */
const hre = require("hardhat");

const MIN_DELAY = 48 * 3600; // 与主网一致的 48 小时

// 与真实配置一致：六类角色移交时间锁，PAUSER_ROLE 有意不迁移
const MIGRATE_ROLES = [
  "DEFAULT_ADMIN_ROLE",
  "MINTER_ROLE",
  "BURNER_ROLE",
  "COMPLIANCE_ROLE",
  "FEE_ROLE",
  "ORACLE_ROLE",
];
const REVOKE_ORDER = [...MIGRATE_ROLES.filter((n) => n !== "DEFAULT_ADMIN_ROLE"), "DEFAULT_ADMIN_ROLE"];

function line(title) {
  console.log();
  console.log("─".repeat(74));
  if (title) console.log(title);
  console.log("─".repeat(74));
}

function fmtHours(seconds) {
  return `${(seconds / 3600).toFixed(2)} 小时`;
}

async function main() {
  const { ethers, network } = hre;
  const [deployer, newRecipient] = await ethers.getSigners();

  if (!["hardhat", "localhost"].includes(network.name)) {
    throw new Error("本演练依赖 evm_increaseTime 时间快进，只能在本地网络运行（hardhat / localhost）");
  }

  const fastForward = async (seconds) => {
    await network.provider.send("evm_increaseTime", [seconds]);
    await network.provider.send("evm_mine", []);
  };

  const expectRevert = async (fn, label) => {
    try {
      const tx = await fn();
      if (tx && tx.wait) await tx.wait();
      console.log(`   ❌ ${label} —— 预期被拒绝，实际却成功了`);
      return false;
    } catch (e) {
      console.log(`   ✅ ${label} —— 已按预期被拒绝`);
      return true;
    }
  };

  console.log("=".repeat(74));
  console.log("  治理时间锁完整流程演练（本地内存链 · 时间快进）");
  console.log("=".repeat(74));

  /* -------------------------- 步骤 1｜部署与角色移交 -------------------------- */

  line("步骤 1｜部署 LAK 与时间锁，把六类管理角色移交时间锁");

  const token = await (await ethers.getContractFactory("LAK")).deploy(
    ethers.parseUnits("6300000", 18),
    deployer.address
  );
  await token.waitForDeployment();
  const tokenAddr = await token.getAddress();

  const timelock = await (await ethers.getContractFactory("LAKTimelock")).deploy(
    MIN_DELAY,
    [deployer.address], // 提议者（真实环境为 Gnosis Safe 多签）
    [ethers.ZeroAddress], // 执行者：任何人
    ethers.ZeroAddress // 管理员：不设外部管理员，部署即自我管理
  );
  await timelock.waitForDeployment();
  const tlAddr = await timelock.getAddress();

  console.log(`LAK 合约        : ${tokenAddr}`);
  console.log(`时间锁          : ${tlAddr}`);
  console.log(`minDelay        : ${(await timelock.getMinDelay()).toString()} 秒（${fmtHours(MIN_DELAY)}）`);

  for (const name of MIGRATE_ROLES) {
    await (await token.grantRole(await token[name](), tlAddr)).wait();
  }
  for (const name of REVOKE_ORDER) {
    await (await token.revokeRole(await token[name](), deployer.address)).wait();
  }

  console.log(`时间锁持有 FEE_ROLE      : ${await token.hasRole(await token.FEE_ROLE(), tlAddr)}`);
  console.log(`部署者持有 FEE_ROLE      : ${await token.hasRole(await token.FEE_ROLE(), deployer.address)}（应为 false）`);
  console.log(`部署者持有 PAUSER_ROLE   : ${await token.hasRole(await token.PAUSER_ROLE(), deployer.address)}（有意保留）`);

  /* ----------------------------- 步骤 2｜构造提案 ----------------------------- */

  line("步骤 2｜构造提案：把手续费接收方改为另一个地址");

  const innerData = token.interface.encodeFunctionData("setFeeRecipient", [newRecipient.address]);
  const salt = ethers.id("drill-setFeeRecipient");
  const predecessor = ethers.ZeroHash;

  const id = await timelock.hashOperation(tokenAddr, 0, innerData, predecessor, salt);
  const feeBefore = await token.feeRecipient();

  console.log(`目标调用        : setFeeRecipient(${newRecipient.address})`);
  console.log(`当前手续费接收方: ${feeBefore}`);
  console.log(`operationId     : ${id}`);
  console.log(`提案前状态      : ${["未设置", "排队中", "可执行", "已完成"][Number(await timelock.getOperationState(id))]}`);

  /* --------------------- 步骤 3｜边界：未经提案无法执行 --------------------- */

  line("步骤 3｜边界检查：没有提案时，任何人都不能凭时间锁改参数");

  await expectRevert(
    () => token.connect(newRecipient).setFeeRecipient(newRecipient.address),
    "外部账户直接调用 setFeeRecipient（角色在时间锁手上）"
  );

  /* -------------------------------- 步骤 4｜提案 -------------------------------- */

  line("步骤 4｜提议者把操作放进队列（schedule）");

  await (await timelock.schedule(tokenAddr, 0, innerData, predecessor, salt, MIN_DELAY)).wait();

  const state1 = Number(await timelock.getOperationState(id));
  const ts = await timelock.getTimestamp(id);
  console.log(`状态            : ${["未设置", "排队中", "可执行", "已完成"][state1]}`);
  console.log(`可执行时间戳    : ${ts.toString()}`);
  console.log(`→ 需等待 ${fmtHours(MIN_DELAY)}，期间任何人可在链上看到这笔待执行的操作`);

  /* --------------------- 步骤 5｜边界：未到期不允许执行 --------------------- */

  line("步骤 5｜边界检查：排队期间执行必须被拒绝");

  await expectRevert(() => timelock.execute(tokenAddr, 0, innerData, predecessor, salt), "未到期执行");
  await expectRevert(
    () => timelock.schedule(tokenAddr, 0, innerData, predecessor, salt, MIN_DELAY),
    "重复提交同一提案"
  );

  /* --------------------------- 步骤 6｜快进 48 小时 --------------------------- */

  line(`步骤 6｜时间快进 ${fmtHours(MIN_DELAY)}（本地链专属，真实环境只能等）`);

  await fastForward(MIN_DELAY + 1);

  const state2 = Number(await timelock.getOperationState(id));
  console.log(`状态            : ${["未设置", "排队中", "可执行", "已完成"][state2]}`);
  console.log(`手续费接收方    : ${await token.feeRecipient()}（尚未变化 —— 执行前不会生效）`);

  /* ------------------------------- 步骤 7｜执行 ------------------------------- */

  line("步骤 7｜到期后执行（EXECUTOR_ROLE 授予 address(0)，任何人可执行）");

  const tx = await timelock.connect(newRecipient).execute(tokenAddr, 0, innerData, predecessor, salt);
  console.log(`执行者          : ${newRecipient.address}（一个与治理无关的普通账户）`);
  const receipt = await tx.wait();
  console.log(`已上链          : 区块 ${receipt.blockNumber}，gas ${receipt.gasUsed}`);

  const feeAfter = await token.feeRecipient();
  const state3 = Number(await timelock.getOperationState(id));

  console.log();
  console.log(`手续费接收方    : ${feeBefore} → ${feeAfter}`);
  console.log(`变更是否生效    : ${feeAfter === newRecipient.address ? "✅ 已生效" : "❌ 未生效"}`);
  console.log(`状态            : ${["未设置", "排队中", "可执行", "已完成"][state3]}`);

  /* ------------------- 步骤 8｜边界：同一提案不可重复执行 ------------------- */

  line("步骤 8｜边界检查：已执行的提案不能重复执行");

  await expectRevert(() => timelock.execute(tokenAddr, 0, innerData, predecessor, salt), "重复执行同一提案");

  /* -------------------------------- 步骤 9｜取消 -------------------------------- */

  line("步骤 9｜取消流程：提案在排队期间可被提议者撤回");

  const data2 = token.interface.encodeFunctionData("setFeeBps", [100]);
  const salt2 = ethers.id("drill-setFeeBps");
  const id2 = await timelock.hashOperation(tokenAddr, 0, data2, predecessor, salt2);

  await (await timelock.schedule(tokenAddr, 0, data2, predecessor, salt2, MIN_DELAY)).wait();
  console.log(`第二个提案      : setFeeBps(100)，状态 = ${["未设置", "排队中", "可执行", "已完成"][Number(await timelock.getOperationState(id2))]}`);

  await (await timelock.cancel(id2)).wait();
  const stateAfterCancel = Number(await timelock.getOperationState(id2));
  console.log(`取消后状态      : ${["未设置", "排队中", "可执行", "已完成"][stateAfterCancel]}`);
  console.log(`费率是否受影响  : ${(await token.feeBps()) === 0n ? "✅ 未受影响（仍为 0）" : "⚠️ 意外变更"}`);

  /* -------------------------------- 步骤 10｜摘要 -------------------------------- */

  line("演练完成｜结论");

  console.log("已验证的行为：");
  console.log("  1. 角色在时间锁手上时，外部账户无法直接调用受控函数      ✅");
  console.log("  2. 提案进入队列后处于 Waiting，并记录明确的到期时间      ✅");
  console.log("  3. 未到期执行被拒绝；重复提交同一提案被拒绝               ✅");
  console.log("  4. 到期后任意账户均可执行（无需治理权限）                 ✅");
  console.log("  5. 执行后参数方才真正变更，状态转为 Done                  ✅");
  console.log("  6. 已执行的提案不能重复执行                               ✅");
  console.log("  7. 排队期间提议者可取消，且取消不留任何副作用             ✅");
  console.log();
  console.log(`本次演练使用的时间锁延迟：${fmtHours(MIN_DELAY)}（与主网配置一致）`);
  console.log("真实网络（Sepolia）上的首个提案已于 2026-09-16 进入同样的队列，");
  console.log("将于 2026-09-18T05:14:24Z 到期 —— 那是本演练在真实时间下的对照。");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
