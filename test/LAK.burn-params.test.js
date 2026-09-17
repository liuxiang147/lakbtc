/**
 * 行情销毁参数的**边界行为**测试
 *
 * 目的：把 `CONTRACT-REVIEW.md` 第 6.3 / 6.4 节的推演变成**可复现的实证**。
 *
 * ── 历史背景与本次修复 ──────────────────────────────────────────────
 * 修复前：`setIndustryIndex` 与 `setBurnPolicy` 对 `entertainmentIndex` / `musicIndex` /
 *        `burnSensitivity` **没有上限校验**（只校验了 `maxBurnBps` / `baseBurnBps` / `musicWeightBps`）。
 *        而 `currentBurnBps()` 会在**符合计费条件的每一笔转账**中被调用，
 *        一旦其内部算术溢出，这些转账将全部 revert —— 链上等价于一次 `unpause` 无法恢复的冻结。
 *
 * 修复后（本文件当前断言的行为，双保险）：
 *        ① 写入时拒绝：`MAX_INDUSTRY_INDEX`（≤ 基准 10 倍）、`MAX_BURN_SENSITIVITY`（≤ BPS）
 *        ② 计算时封顶：`currentBurnBps()` 对 `dev*` 与 `weightedDev` 做防御性上限
 *        ⇒ 溢出在**入口就进不来**，即便绕过入口**也计算不出来**
 *
 * ⚠️ 关键前提：构造函数会执行 `isFeeExempt[admin] = true` 与 `isFeeExempt[address(this)] = true`，
 *    因此**部署账户的一切转账都不走计费分支、不产生销毁与手续费**。
 *    测试计费逻辑时必须使用**双方均未豁免**的地址，否则会被短路而测不到。
 */
const { expect } = require("chai");
const { ethers } = require("hardhat");

const E = ethers.parseUnits;
const BPS = 10_000n;
const INDEX_SCALE = E("1", 18);
const MAX_INDUSTRY_INDEX = 10n * INDEX_SCALE;
const MAX_DEV_BPS = 100n * BPS;
const MAX_BURN_SENSITIVITY = BPS;

describe("LAK · 行情销毁参数边界", function () {
  let lak, admin, alice, bob;

  beforeEach(async function () {
    [admin, alice, bob] = await ethers.getSigners();
    const LAK = await ethers.getContractFactory("LAK");
    lak = await LAK.deploy(E("1000000", 18), admin.address);
    await lak.transfer(alice.address, E("1000", 18));
    await lak.transfer(bob.address, E("1000", 18));
  });

  /* ------------------------- 基线：默认与正常参数 ------------------------- */

  it("默认状态下销毁率为 0，转账不受影响", async function () {
    expect(await lak.currentBurnBps()).to.equal(0n);
    await expect(lak.connect(alice).transfer(bob.address, E("1", 18))).to.not.be.reverted;
  });

  it("启用联动但参数正常时，销毁率被 maxBurnBps 封顶", async function () {
    await lak.setBurnPolicy(50, 100, 500, 5000, true);
    await lak.setIndustryIndex(E("2", 18), E("2", 18));

    const rate = await lak.currentBurnBps();
    expect(rate).to.be.gt(0n);
    expect(rate).to.be.lte(500n); // 常量上限生效
  });

  it("三个新增常量取值符合预期", async function () {
    expect(await lak.MAX_INDUSTRY_INDEX()).to.equal(MAX_INDUSTRY_INDEX);
    expect(await lak.MAX_DEV_BPS()).to.equal(MAX_DEV_BPS);
    expect(await lak.MAX_BURN_SENSITIVITY()).to.equal(MAX_BURN_SENSITIVITY);
  });

  /* ---------------- 🔴 6.3 修复：极端参数在写入时即被拒绝 ---------------- */

  it("🔴 天文数字指数被拒（修复前会被接受，随后导致溢出）", async function () {
    await expect(lak.setIndustryIndex(2n ** 200n, E("1", 18))).to.be.revertedWithCustomError(
      lak,
      "InvalidIndex"
    );
    await expect(lak.setIndustryIndex(E("1", 18), 2n ** 200n)).to.be.revertedWithCustomError(
      lak,
      "InvalidIndex"
    );
  });

  it("🔴 超大 burnSensitivity 被拒（修复前会被接受）", async function () {
    await expect(lak.setBurnPolicy(0, 10n ** 40n, 500, 5000, true)).to.be.revertedWithCustomError(
      lak,
      "SensitivityTooHigh"
    );
    await expect(lak.setBurnPolicy(0, 10n ** 60n, 500, 5000, true)).to.be.revertedWithCustomError(
      lak,
      "SensitivityTooHigh"
    );
  });

  it("限值边界：恰好等于上限放行，多一个单位即拒绝", async function () {
    await expect(lak.setIndustryIndex(MAX_INDUSTRY_INDEX, MAX_INDUSTRY_INDEX)).to.not.be.reverted;
    await expect(
      lak.setIndustryIndex(MAX_INDUSTRY_INDEX + 1n, E("1", 18))
    ).to.be.revertedWithCustomError(lak, "InvalidIndex");

    await expect(lak.setBurnPolicy(0, MAX_BURN_SENSITIVITY, 500, 5000, true)).to.not.be.reverted;
    await expect(
      lak.setBurnPolicy(0, MAX_BURN_SENSITIVITY + 1n, 500, 5000, true)
    ).to.be.revertedWithCustomError(lak, "SensitivityTooHigh");
  });

  it("🔴 修复后：把每个参数都推到允许的最大值，currentBurnBps 不溢出、转账始终可用", async function () {
    await lak.setBurnPolicy(500, MAX_BURN_SENSITIVITY, 500, BPS, true); // 全拉满
    await lak.setIndustryIndex(MAX_INDUSTRY_INDEX, MAX_INDUSTRY_INDEX);

    const rate = await lak.currentBurnBps();
    expect(rate).to.be.lte(500n); // 既没回滚，也被 maxBurnBps 封顶

    // alice → bob：双方均未豁免 → 走计费分支 → 修复前这里会 revert
    await expect(lak.connect(alice).transfer(bob.address, E("1", 18))).to.not.be.reverted;
  });

  /* --------------------------- 参数校验覆盖面 --------------------------- */

  it("指数校验非零与上限，零值被拒", async function () {
    await expect(lak.setIndustryIndex(0, E("1", 18))).to.be.revertedWithCustomError(lak, "InvalidIndex");
    await expect(lak.setIndustryIndex(E("1", 18), 0)).to.be.revertedWithCustomError(lak, "InvalidIndex");
  });

  it("setBurnPolicy 四项校验均生效", async function () {
    await expect(lak.setBurnPolicy(0, 0, 501, 5000, true)).to.be.revertedWithCustomError(lak, "BurnTooHigh");
    await expect(lak.setBurnPolicy(501, 0, 500, 5000, true)).to.be.revertedWithCustomError(lak, "BurnTooHigh");
    await expect(lak.setBurnPolicy(0, 0, 500, 10001, true)).to.be.revertedWithCustomError(lak, "WeightTooHigh");
    await expect(lak.setBurnPolicy(0, 10n ** 60n, 500, 5000, true)).to.be.revertedWithCustomError(
      lak,
      "SensitivityTooHigh"
    );
  });

  /* ------------------------ 6.4：豁免同时免除销毁 ------------------------ */

  it("🔴 构造函数把部署账户与合约自身设为豁免 → 它们转出的代币不销毁、不计费", async function () {
    await lak.setBurnPolicy(50, 0, 500, 5000, true); // 固定 50bps 销毁
    expect(await lak.currentBurnBps()).to.equal(50n);

    expect(await lak.isFeeExempt(admin.address)).to.equal(true);
    expect(await lak.isFeeExempt(await lak.getAddress())).to.equal(true);

    const before = await lak.totalSupply();
    await lak.transfer(alice.address, E("100", 18)); // admin 豁免 → 短路
    expect(await lak.totalSupply()).to.equal(before);
  });

  it("🔴 手续费豁免同时免除行情销毁（任一豁免即短路）", async function () {
    await lak.setBurnPolicy(50, 0, 500, 5000, true);

    // 场景 A：收款方豁免 → 不销毁
    await lak.setFeeExempt(bob.address, true);
    let before = await lak.totalSupply();
    await lak.connect(alice).transfer(bob.address, E("10", 18));
    expect(await lak.totalSupply()).to.equal(before);

    // 场景 B：全新非豁免地址 → 产生销毁
    const carol = ethers.Wallet.createRandom().address;
    before = await lak.totalSupply();
    await lak.connect(alice).transfer(carol, E("10", 18));
    expect(await lak.totalSupply()).to.be.lt(before);
  });

  /* -------------------------- 6.2：totalBurned 口径 -------------------------- */

  it("totalBurned 只统计协议销毁，不含持有人自毁 burn()", async function () {
    const before = await lak.totalBurned();

    // 持有人自毁：不计入 totalBurned
    await lak.connect(alice).burn(E("10", 18));
    expect(await lak.totalBurned()).to.equal(before);

    // 协议强制销毁：计入
    await lak.burnFromAccount(alice.address, E("10", 18));
    expect(await lak.totalBurned()).to.equal(before + E("10", 18));

    // 两者都减少 totalSupply
    expect(await lak.totalSupply()).to.be.lt(E("1000000", 18));
  });
});
