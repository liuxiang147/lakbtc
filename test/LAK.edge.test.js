/**
 * 边界与防御分支补充测试
 *
 * 目的：把覆盖率分析中未被触达的 revert 分支与条件表达式另一侧补齐，
 *       使审计方能确认"每一个防御性检查都真的会拦住非法输入"。
 * 说明：本文件只增加测试，不改动 contracts/LAK.sol。
 */
const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("LAK —— 边界与防御分支", function () {
  let token;
  let admin, alice, bob, carol;

  const INITIAL = ethers.parseUnits("6300000", 18);
  const CAP = ethers.parseUnits("21000000", 18);
  const INDEX = ethers.parseUnits("1", 18);
  const fmt = (v) => ethers.formatUnits(v, 18);

  const BURNER_ROLE = ethers.id("BURNER_ROLE");
  const COMPLIANCE_ROLE = ethers.id("COMPLIANCE_ROLE");
  const FEE_ROLE = ethers.id("FEE_ROLE");
  const ORACLE_ROLE = ethers.id("ORACLE_ROLE");
  const PAUSER_ROLE = ethers.id("PAUSER_ROLE");

  const deploy = async (supply, adm) => {
    const Factory = await ethers.getContractFactory("LAK");
    const t = await Factory.deploy(supply, adm);
    await t.waitForDeployment();
    return t;
  };

  beforeEach(async function () {
    [admin, alice, bob, carol] = await ethers.getSigners();
    token = await deploy(INITIAL, admin.address);
  });

  /* ------------------------------- 构造函数防御 ------------------------------- */

  it("构造函数：管理员不能是零地址", async function () {
    const Factory = await ethers.getContractFactory("LAK");
    await expect(Factory.deploy(INITIAL, ethers.ZeroAddress)).to.be.revertedWithCustomError(token, "ZeroAddress");
  });

  it("构造函数：创世发行不得超过硬顶", async function () {
    const Factory = await ethers.getContractFactory("LAK");
    await expect(Factory.deploy(CAP + 1n, admin.address)).to.be.revertedWithCustomError(token, "ExceedsMaxSupply");
  });

  it("构造函数：创世发行可为 0（不铸造任何代币）", async function () {
    const empty = await deploy(0n, admin.address);
    expect(await empty.totalSupply()).to.equal(0n);
    expect(await empty.balanceOf(admin.address)).to.equal(0n);
    expect(await empty.feeRecipient()).to.equal(admin.address);
  });

  /* --------------------------------- 增发防御 -------------------------------- */

  it("mint：禁止铸造到零地址", async function () {
    await expect(token.mint(ethers.ZeroAddress, 1n)).to.be.revertedWithCustomError(token, "ZeroAddress");
  });

  /* --------------------------------- 销毁防御 -------------------------------- */

  it("burnFromAccount：禁止零地址，且需要 BURNER_ROLE", async function () {
    await expect(token.burnFromAccount(ethers.ZeroAddress, 1n)).to.be.revertedWithCustomError(token, "ZeroAddress");
    await expect(token.connect(alice).burnFromAccount(alice.address, 1n))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(alice.address, BURNER_ROLE);
  });

  /* ------------------------------- 管理与配置防御 ------------------------------ */

  it("setBlocked：禁止零地址，且需要 COMPLIANCE_ROLE", async function () {
    await expect(token.setBlocked(ethers.ZeroAddress, true)).to.be.revertedWithCustomError(token, "ZeroAddress");
    await expect(token.connect(alice).setBlocked(bob.address, true))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(alice.address, COMPLIANCE_ROLE);
  });

  it("setFeeRecipient：禁止零地址", async function () {
    await expect(token.setFeeRecipient(ethers.ZeroAddress)).to.be.revertedWithCustomError(token, "ZeroAddress");
  });

  it("setFeeExempt：禁止零地址，且需要 FEE_ROLE", async function () {
    await expect(token.setFeeExempt(ethers.ZeroAddress, true)).to.be.revertedWithCustomError(token, "ZeroAddress");
    await expect(token.connect(alice).setFeeExempt(alice.address, true))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(alice.address, FEE_ROLE);
  });

  it("敏感配置接口：无对应角色的调用一律被拒（modifier 另一侧）", async function () {
    await expect(token.connect(alice).setFeeBps(100))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(alice.address, FEE_ROLE);
    await expect(token.connect(alice).setFeeRecipient(bob.address))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(alice.address, FEE_ROLE);
    await expect(token.connect(alice).setBurnPolicy(1, 1, 500, 5000, true))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(alice.address, BURNER_ROLE);
    await expect(token.connect(alice).unpause())
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(alice.address, PAUSER_ROLE);
  });

  it("setIndustryIndex：任一指数为零都会被拒", async function () {
    await token.grantRole(ORACLE_ROLE, alice.address);
    await expect(token.connect(alice).setIndustryIndex(0, INDEX)).to.be.revertedWithCustomError(token, "InvalidIndex");
    await expect(token.connect(alice).setIndustryIndex(INDEX, 0)).to.be.revertedWithCustomError(token, "InvalidIndex");
  });

  /* -------------------------------- 销毁策略防御 ------------------------------- */

  it("setBurnPolicy：基础销毁率不得高于上限", async function () {
    await expect(token.setBurnPolicy(600, 100, 500, 5000, true)).to.be.revertedWithCustomError(token, "BurnTooHigh");
  });

  it("setBurnPolicy：行业权重不得超过 100%", async function () {
    await expect(token.setBurnPolicy(100, 100, 500, 10001, true)).to.be.revertedWithCustomError(
      token,
      "WeightTooHigh"
    );
  });

  it("currentBurnBps：计算结果超过上限时被截断到 maxBurnBps", async function () {
    await token.grantRole(ORACLE_ROLE, alice.address);
    // 指数 10.0（偏离 900%），敏感度 200 → 100 + 90000*200/10000 = 1900bps，必须被截断为 500
    await token.connect(alice).setIndustryIndex(ethers.parseUnits("10", 18), ethers.parseUnits("10", 18));
    await token.setBurnPolicy(100, 200, 500, 5000, true);
    expect(await token.currentBurnBps()).to.equal(500n);
  });

  it("currentBurnBps：关闭联动时只返回基础销毁率", async function () {
    await token.setBurnPolicy(77, 999, 500, 5000, false);
    expect(await token.currentBurnBps()).to.equal(77n);
  });

  /* -------------------------------- 资产救援防御 ------------------------------- */

  it("rescueToken：零地址参数被拒（to 与 token 两条路径）", async function () {
    await expect(token.rescueToken(alice.address, ethers.ZeroAddress, 1n)).to.be.revertedWithCustomError(
      token,
      "ZeroAddress"
    );
    await expect(token.rescueToken(ethers.ZeroAddress, alice.address, 1n)).to.be.revertedWithCustomError(
      token,
      "ZeroAddress"
    );
  });

  it("rescueToken：无 DEFAULT_ADMIN_ROLE 者不能救援", async function () {
    await expect(token.connect(alice).rescueToken(bob.address, carol.address, 1n)).to.be.revertedWithCustomError(
      token,
      "AccessControlUnauthorizedAccount"
    );
  });

  /* ---------------------------- 费用接收方恒为有效地址 --------------------------- */

  it("feeRecipient 始终是有效地址（构造时指向管理员）", async function () {
    expect(await token.feeRecipient()).to.equal(admin.address);
    await token.setFeeRecipient(bob.address);
    expect(await token.feeRecipient()).to.equal(bob.address);
  });

  /* ------------------------------- 转账边界金额 ------------------------------- */

  it("转账边界：0 金额不产生销毁与手续费", async function () {
    await token.setFeeRecipient(bob.address);
    await token.setFeeBps(100);
    await token.setBurnPolicy(100, 0, 500, 5000, true);
    await token.transfer(alice.address, ethers.parseUnits("100", 18));

    const burnedBefore = await token.totalBurned();
    await token.connect(alice).transfer(carol.address, 0n);
    expect(await token.totalBurned()).to.equal(burnedBefore);
    expect(fmt(await token.balanceOf(alice.address))).to.equal("100.0");
  });

  it("余额不足时转账被拒", async function () {
    await expect(token.connect(alice).transfer(bob.address, 1n)).to.be.revertedWithCustomError(
      token,
      "ERC20InsufficientBalance"
    );
  });

  it("暂停状态下增发被拒（Pausable 覆盖铸造路径）", async function () {
    await token.pause();
    await expect(token.mint(alice.address, 1n)).to.be.revertedWithCustomError(token, "EnforcedPause");
  });
});
