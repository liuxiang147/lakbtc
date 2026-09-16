/**
 * 治理时间锁操作（提案 / 查询 / 执行 / 取消）
 *
 * 时间锁的标准流程分三步：
 *   1. schedule —— 由**提议者（Gnosis Safe 多签）**把操作放进队列
 *   2. 等待 minDelay（当前 48 小时），期间全网可查、可取消
 *   3. execute  —— 到期后由**任何人**执行（EXECUTOR_ROLE 授予了 address(0)，
 *                  执行者只是代为支付 gas，无需任何权限）
 *
 * 用法：
 *   # 查看状态
 *   ACTION=status PRESET=setFeeRecipient-safe npx hardhat run scripts/timelock-ops.js --network sepolia
 *
 *   # 生成 schedule 调用（输出 TO/DATA，交给 scripts/safe-exec.js 由多签执行）
 *   ACTION=plan PRESET=setFeeRecipient-safe npx hardhat run scripts/timelock-ops.js --network sepolia
 *
 *   # 到期后执行（用任意账户即可，含部署账户）
 *   ACTION=execute PRESET=setFeeRecipient-safe npx hardhat run scripts/timelock-ops.js --network sepolia
 *
 *   # 生成取消调用（只有多签能取消）
 *   ACTION=cancel PRESET=setFeeRecipient-safe npx hardhat run scripts/timelock-ops.js --network sepolia
 *
 * 环境变量：
 *   TIMELOCK  时间锁地址；缺省读 deployments/timelock-<network>.json
 *   TOKEN     LAK 合约地址；缺省读 deployments/<network>.json
 *   SAFE      多签地址；缺省读 deployments/safe-<network>.json
 *   PRESET    预设操作；目前支持 setFeeRecipient-safe（把手续费接收方改为多签金库）
 *   TARGET    自定义目标合约；缺省为 TOKEN
 *   DATA      自定义调用数据（与 PRESET 二选一）
 *   SALT      可选；缺省由 target+data 推导，保证同一操作可复现、salt 无需记忆
 *
 * 说明：operationId = keccak256(abi.encode(target, value, data, predecessor, salt))，
 *       同一组参数永远得到同一个 id，因此查询/执行无需额外记录。
 */
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

const STATE_NAMES = ["未设置 Unset", "排队中 Waiting", "可执行 Ready", "已完成 Done"];

function readJson(rel) {
  const f = path.join(__dirname, "..", rel);
  if (!fs.existsSync(f)) throw new Error("缺少文件: " + rel);
  return JSON.parse(fs.readFileSync(f, "utf8"));
}

async function main() {
  const { ethers, network } = hre;

  const timelockAddress = process.env.TIMELOCK || readJson(`deployments/timelock-${network.name}.json`).address;
  const tokenAddress = process.env.TOKEN || readJson(`deployments/${network.name}.json`).address;
  const safeAddress = process.env.SAFE || readJson(`deployments/safe-${network.name}.json`).safeAddress;

  const timelock = await ethers.getContractAt("LAKTimelock", timelockAddress);
  const token = await ethers.getContractAt("LAK", tokenAddress);

  const action = (process.env.ACTION || "status").toLowerCase();

  /* ------------------------------ 构造目标调用 ------------------------------ */

  let target = process.env.TARGET || tokenAddress;
  let data = process.env.DATA;
  let label = "自定义调用";

  if (!data && process.env.PRESET === "setFeeRecipient-safe") {
    target = tokenAddress;
    data = token.interface.encodeFunctionData("setFeeRecipient", [safeAddress]);
    label = `setFeeRecipient(${safeAddress}) —— 手续费接收方改为多签金库`;
  }

  if (!data) throw new Error("需要 DATA，或 PRESET=setFeeRecipient-safe");
  if (!ethers.isAddress(target)) throw new Error("TARGET 地址非法: " + target);

  const PREDECESSOR = ethers.ZeroHash;
  const salt =
    process.env.SALT || ethers.keccak256(ethers.solidityPacked(["address", "bytes"], [target, data]));
  const id = await timelock.hashOperation(target, 0, data, PREDECESSOR, salt);

  console.log("=".repeat(72));
  console.log(`网络         : ${network.name}`);
  console.log(`时间锁       : ${timelockAddress}`);
  console.log(`操作         : ${label}`);
  console.log(`目标合约     : ${target}`);
  console.log(`调用数据     : ${data}`);
  console.log(`salt         : ${salt}`);
  console.log(`operationId  : ${id}`);
  console.log("=".repeat(72));

  async function report() {
    const state = Number(await timelock.getOperationState(id));
    const ts = await timelock.getTimestamp(id);
    console.log(`当前状态     : ${STATE_NAMES[state]}`);
    if (ts > 0n) {
      const left = Number(ts) - Math.floor(Date.now() / 1000);
      console.log(`可执行时间   : ${new Date(Number(ts) * 1000).toISOString()}`);
      console.log(
        `距离可执行   : ${left > 0 ? `还需 ${Math.ceil(left / 3600)} 小时（${left} 秒）` : "已到期，可立即执行"}`
      );
    }
  }

  /* --------------------------------- 各动作 --------------------------------- */

  if (action === "status") {
    await report();
    return;
  }

  if (action === "plan") {
    const delay = await timelock.getMinDelay();
    const calldata = timelock.interface.encodeFunctionData("schedule", [
      target,
      0,
      data,
      PREDECESSOR,
      salt,
      delay,
    ]);
    console.log();
    console.log("【第一步：由多签（提议者）调用时间锁的 schedule】");
    console.log(`  TO   = ${timelockAddress}`);
    console.log(`  DATA = ${calldata}`);
    console.log();
    console.log("等价命令：");
    console.log(
      `  $env:TO="${timelockAddress}"; $env:DATA="${calldata}"; npx hardhat run scripts/safe-exec.js --network ${network.name}`
    );
    console.log();
    await report();
    return;
  }

  if (action === "execute") {
    const state = Number(await timelock.getOperationState(id));
    if (state !== 2) {
      await report();
      throw new Error("当前状态不是 Ready，无法执行");
    }
    const tx = await timelock.execute(target, 0, data, PREDECESSOR, salt);
    console.log();
    console.log(`执行交易     : ${tx.hash}`);
    const receipt = await tx.wait();
    console.log(`已上链       : 区块 ${receipt.blockNumber}，gas ${receipt.gasUsed}`);
    console.log();
    await report();
    return;
  }

  if (action === "cancel") {
    const calldata = timelock.interface.encodeFunctionData("cancel", [id]);
    console.log();
    console.log("【取消：只有提议者（多签）可以执行】");
    console.log(`  TO   = ${timelockAddress}`);
    console.log(`  DATA = ${calldata}`);
    return;
  }

  throw new Error("ACTION 仅支持 status / plan / execute / cancel");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
