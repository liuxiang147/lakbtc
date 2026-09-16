/**
 * 行情销毁参数的**边界行为**测试
 *
 * 目的：把 `CONTRACT-REVIEW.md` 第 6.3 / 6.4 节的推演变成**可复现的实证**。
 *
 * 背景：`setIndustryIndex` 与 `setBurnPolicy` 对 `entertainmentIndex` / `musicIndex` /
 *      `burnSensitivity` **没有上限校验**（只校验了 `maxBurnBps` / `baseBurnBps` / `musicWeightBps`）。
 *      由于 `currentBurnBps()` 会在**符合计费条件的每一笔转账**中被调用，一旦其内部算术溢出，
 *      这些转账将全部 revert —— 链上等价于一次 `unpause` 无法恢复的冻结。
 *
 * ⚠️ 关键前提：构造函数会执行 `isFeeExempt[admin] = true` 与 `isFeeExempt[address(this)] = true`，
 *    因此**部署账户的一切转账都不走计费分支、不产生销毁与手续费**。
 *    测试计费逻辑时必须使用**双方均未豁免**的地址，否则会被短路而测不到。
 *
 * 本测试**不修改合约源码**，只记录当前实现的实际行为，
 * 供主网版本决定是否补加上限校验时作为回归基线。
 */
const { expect } = require("chai");
const { ethers } = require("hardhat");

const E = ethers.parseUnits;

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

  /* --------------------- 🔴 6.3：参数无上限 → 算术溢出 --------------------- */

  it("🔴 极端指数 + 极端敏感度 → currentBurnBps 算术溢出并回滚", async function () {
    await lak.setBurnPolicy(0, 10n ** 40n, 500, 5000, true); // burnSensitivity 无上限约束
    await lak.setIndustryIndex(2n ** 200n, 2n ** 200n);      // 指数同样无上限

    // 内部 (weightedDev * burnSensitivity) 超过 2^256 → Solidity 0.8 溢出检查回滚
    await expect(lak.currentBurnBps()).to.be.reverted;
  });

  it("🔴 溢出后果：符合计费条件的普通转账也会一并回滚", async function () {
    await lak.setBurnPolicy(0, 10n ** 40n, 500, 5000, true);
    await lak.setIndustryIndex(2n ** 200n, 2n ** 200n);

    // alice → bob：双方均未豁免 → 走计费分支 → 调用 currentBurnBps → 溢出 → 回滚
    await expect(lak.connect(alice).transfer(bob.address, E("1", 18))).to.be.reverted;

    // pause / unpause 无法解救（问题在计算本身，不在暂停状态）
    await lak.pause();
    await lak.unpause();
    await expect(lak.connect(alice).transfer(bob.address, E("1", 18))).to.be.reverted;

    // 恢复方式：治理方把参数调回合理区间
    await lak.setIndustryIndex(E("1", 18), E("1", 18));
    await lak.setBurnPolicy(0, 0, 500, 5000, false);
    await expect(lak.connect(alice).transfer(bob.address, E("1", 18))).to.not.be.reverted;
  });

  /* --------------------------- 参数校验覆盖面 --------------------------- */

  it("指数仅校验非零，零值被拒", async function () {
    await expect(lak.setIndustryIndex(0, E("1", 18))).to.be.revertedWithCustomError(lak, "InvalidIndex");
    await expect(lak.setIndustryIndex(E("1", 18), 0)).to.be.revertedWithCustomError(lak, "InvalidIndex");
  });

  it("setBurnPolicy 校验三项，但 burnSensitivity 不受任何限制", async function () {
    await expect(lak.setBurnPolicy(0, 0, 501, 5000, true)).to.be.revertedWithCustomError(lak, "BurnTooHigh");
    await expect(lak.setBurnPolicy(501, 0, 500, 5000, true)).to.be.revertedWithCustomError(lak, "BurnTooHigh");
    await expect(lak.setBurnPolicy(0, 0, 500, 10001, true)).to.be.revertedWithCustomError(lak, "WeightTooHigh");

    // 这正是 6.3 的成因：任意大的敏感度都会被接受
    await expect(lak.setBurnPolicy(0, 10n ** 60n, 500, 5000, true)).to.not.be.reverted;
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
