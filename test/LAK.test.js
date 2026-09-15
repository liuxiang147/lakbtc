const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("LAK —— 娱乐 / 电子音乐 / Club 生态代币", function () {
  let token;
  let admin, alice, bob, carol, feeTo, oracle;

  const INITIAL = ethers.parseUnits("6300000", 18); // 创世 30%
  const CAP = ethers.parseUnits("21000000", 18); // 硬顶
  const INDEX = ethers.parseUnits("1", 18); // 1.0 基准
  const fmt = (v) => ethers.formatUnits(v, 18);

  const MINTER_ROLE = ethers.id("MINTER_ROLE");
  const BURNER_ROLE = ethers.id("BURNER_ROLE");
  const PAUSER_ROLE = ethers.id("PAUSER_ROLE");
  const COMPLIANCE_ROLE = ethers.id("COMPLIANCE_ROLE");
  const FEE_ROLE = ethers.id("FEE_ROLE");
  const ORACLE_ROLE = ethers.id("ORACLE_ROLE");

  beforeEach(async function () {
    [admin, alice, bob, carol, feeTo, oracle] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("LAK");
    token = await Factory.deploy(INITIAL, admin.address);
    await token.waitForDeployment();
  });

  /* ------------------------------- 元数据与角色 ------------------------------- */

  it("元数据与硬顶正确", async function () {
    expect(await token.name()).to.equal("LAK");
    expect(await token.symbol()).to.equal("LAK");
    expect(await token.decimals()).to.equal(18);
    expect(await token.MAX_SUPPLY()).to.equal(CAP);
    expect(await token.totalSupply()).to.equal(INITIAL);
  });

  it("部署时管理员获得全部角色", async function () {
    const adminRole = await token.DEFAULT_ADMIN_ROLE();
    for (const role of [adminRole, MINTER_ROLE, BURNER_ROLE, PAUSER_ROLE, COMPLIANCE_ROLE, FEE_ROLE, ORACLE_ROLE]) {
      expect(await token.hasRole(role, admin.address)).to.equal(true);
    }
    expect(await token.hasRole(MINTER_ROLE, alice.address)).to.equal(false);
  });

  /* --------------------------------- 标准接口 -------------------------------- */

  it("transfer / approve / transferFrom / allowance", async function () {
    await token.transfer(alice.address, ethers.parseUnits("1000", 18));
    expect(fmt(await token.balanceOf(alice.address))).to.equal("1000.0");
    expect(await token.allowance(alice.address, bob.address)).to.equal(0n);

    await token.connect(alice).approve(bob.address, ethers.parseUnits("400", 18));
    expect(fmt(await token.allowance(alice.address, bob.address))).to.equal("400.0");

    await token.connect(bob).transferFrom(alice.address, carol.address, ethers.parseUnits("400", 18));
    expect(fmt(await token.balanceOf(carol.address))).to.equal("400.0");
    expect(fmt(await token.balanceOf(alice.address))).to.equal("600.0");
  });

  it("EIP-2612 Permit 离线授权", async function () {
    const chainId = (await ethers.provider.getNetwork()).chainId;
    const value = ethers.parseUnits("500", 18);
    const deadline = ethers.MaxUint256;

    const sig = await alice.signTypedData(
      { name: "LAK", version: "1", chainId, verifyingContract: await token.getAddress() },
      {
        Permit: [
          { name: "owner", type: "address" },
          { name: "spender", type: "address" },
          { name: "value", type: "uint256" },
          { name: "nonce", type: "uint256" },
          { name: "deadline", type: "uint256" },
        ],
      },
      { owner: alice.address, spender: bob.address, value, nonce: 0n, deadline }
    );

    const { v, r, s } = ethers.Signature.from(sig);
    await token.permit(alice.address, bob.address, value, deadline, v, r, s);
    expect(await token.allowance(alice.address, bob.address)).to.equal(value);
    expect(await token.nonces(alice.address)).to.equal(1n);
  });

  /* -------------------------------- 增发与硬顶 ------------------------------- */

  it("MINTER_ROLE 可增发，无权限者被拒", async function () {
    await token.mint(alice.address, ethers.parseUnits("100", 18));
    expect(fmt(await token.balanceOf(alice.address))).to.equal("100.0");

    await expect(token.connect(alice).mint(alice.address, 1n))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(alice.address, MINTER_ROLE);
  });

  it("增发无法突破 21,000,000 硬顶", async function () {
    await token.mint(alice.address, CAP - INITIAL);
    expect(await token.totalSupply()).to.equal(CAP);
    await expect(token.mint(alice.address, 1n)).to.be.revertedWithCustomError(token, "ExceedsMaxSupply");
  });

  /* ---------------------------------- 销毁 ---------------------------------- */

  it("持有人可自行销毁（通缩）", async function () {
    const before = await token.totalSupply();
    await token.burn(ethers.parseUnits("100000", 18));
    expect(await token.totalSupply()).to.equal(before - ethers.parseUnits("100000", 18));
  });

  it("BURNER_ROLE 可按行情回收销毁并累计 totalBurned", async function () {
    await token.transfer(alice.address, ethers.parseUnits("1000", 18));
    const before = await token.totalSupply();

    await token.burnFromAccount(alice.address, ethers.parseUnits("250", 18));
    expect(fmt(await token.balanceOf(alice.address))).to.equal("750.0");
    expect(await token.totalSupply()).to.equal(before - ethers.parseUnits("250", 18));
    expect(fmt(await token.totalBurned())).to.equal("250.0");
  });

  it("行情联动销毁：指数高于基准线时自动提高销毁率", async function () {
    await token.grantRole(ORACLE_ROLE, oracle.address);
    await token.connect(oracle).setIndustryIndex(ethers.parseUnits("1.2", 18), INDEX); // 娱乐 +20%
    await token.setBurnPolicy(100, 100, 500, 5000, true);

    // 偏离 2000bps × 权重 50% = 1000bps × 敏感度 100 / 10000 = 10bps → 合计 110bps
    expect(await token.currentBurnBps()).to.equal(110n);

    await token.transfer(alice.address, ethers.parseUnits("1000", 18)); // admin 豁免
    await token.connect(alice).transfer(bob.address, ethers.parseUnits("1000", 18));

    expect(fmt(await token.balanceOf(bob.address))).to.equal("989.0");
    expect(fmt(await token.balanceOf(alice.address))).to.equal("0.0");
    expect(fmt(await token.totalBurned())).to.equal("11.0");
  });

  it("销毁率封顶 maxBurnBps，超限配置被拒", async function () {
    await token.grantRole(ORACLE_ROLE, oracle.address);
    await token.connect(oracle).setIndustryIndex(ethers.parseUnits("5", 18), ethers.parseUnits("5", 18));
    await token.setBurnPolicy(100, 100, 500, 5000, true);
    expect(await token.currentBurnBps()).to.equal(500n);

    await expect(token.setBurnPolicy(100, 100, 501, 5000, true))
      .to.be.revertedWithCustomError(token, "BurnTooHigh");
  });

  it("未授权者无法上报行情指数", async function () {
    await expect(token.connect(alice).setIndustryIndex(INDEX, INDEX))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(alice.address, ORACLE_ROLE);
  });

  /* --------------------------------- 手续费 --------------------------------- */

  it("手续费默认 0，开启后按基点收取", async function () {
    expect(await token.feeBps()).to.equal(0n);

    await token.setFeeRecipient(feeTo.address);
    await token.setFeeBps(100); // 1%
    await token.transfer(alice.address, ethers.parseUnits("1000", 18)); // admin 豁免

    await token.connect(alice).transfer(bob.address, ethers.parseUnits("1000", 18));
    expect(fmt(await token.balanceOf(bob.address))).to.equal("990.0");
    expect(fmt(await token.balanceOf(feeTo.address))).to.equal("10.0");
  });

  it("手续费 + 销毁同时生效：先销毁再按余额计费", async function () {
    await token.setFeeRecipient(feeTo.address);
    await token.setFeeBps(100); // 1%
    await token.setBurnPolicy(100, 0, 500, 5000, true); // 销毁固定 1%
    await token.transfer(alice.address, ethers.parseUnits("1000", 18));

    await token.connect(alice).transfer(bob.address, ethers.parseUnits("1000", 18));
    // 销毁 10 → 余额 990 → 手续费 9.9 → 到账 980.1
    expect(fmt(await token.balanceOf(bob.address))).to.equal("980.1");
    expect(fmt(await token.balanceOf(feeTo.address))).to.equal("9.9");
    expect(fmt(await token.totalBurned())).to.equal("10.0");
  });

  it("费率上限 5%，超限拒绝", async function () {
    await expect(token.setFeeBps(501)).to.be.revertedWithCustomError(token, "FeeTooHigh");
    await token.setFeeBps(500);
    expect(await token.feeBps()).to.equal(500n);
  });

  it("豁免名单不收手续费也不销毁", async function () {
    await token.setFeeRecipient(feeTo.address);
    await token.setFeeBps(300);
    await token.setBurnPolicy(300, 0, 500, 5000, true);
    await token.setFeeExempt(alice.address, true);
    await token.transfer(alice.address, ethers.parseUnits("1000", 18));

    await token.connect(alice).transfer(bob.address, ethers.parseUnits("1000", 18));
    expect(fmt(await token.balanceOf(bob.address))).to.equal("1000.0");
    expect(await token.balanceOf(feeTo.address)).to.equal(0n);
    expect(await token.totalBurned()).to.equal(0n);
  });

  /* ----------------------------- 暂停与黑名单 ------------------------------ */

  it("暂停期间禁止转账", async function () {
    await token.transfer(alice.address, ethers.parseUnits("100", 18));
    await token.pause();

    await expect(token.connect(alice).transfer(bob.address, 1n))
      .to.be.revertedWithCustomError(token, "EnforcedPause");

    await token.unpause();
    await token.connect(alice).transfer(bob.address, ethers.parseUnits("10", 18));
    expect(fmt(await token.balanceOf(bob.address))).to.equal("10.0");
  });

  it("无 PAUSER_ROLE 不能暂停", async function () {
    await expect(token.connect(alice).pause())
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(alice.address, PAUSER_ROLE);
  });

  it("黑名单地址无法转出、接收或被增发", async function () {
    await token.transfer(alice.address, ethers.parseUnits("100", 18));
    await token.setBlocked(alice.address, true);

    await expect(token.connect(alice).transfer(bob.address, 1n))
      .to.be.revertedWithCustomError(token, "AccountBlocked")
      .withArgs(alice.address);
    await expect(token.transfer(alice.address, 1n))
      .to.be.revertedWithCustomError(token, "AccountBlocked")
      .withArgs(alice.address);
    await expect(token.mint(alice.address, 1n))
      .to.be.revertedWithCustomError(token, "AccountBlocked")
      .withArgs(alice.address);

    await expect(token.connect(alice).setBlocked(bob.address, true))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(alice.address, COMPLIANCE_ROLE);
  });

  /* -------------------------------- 批量转账 ------------------------------- */

  it("批量转账（空投 / club 分成）", async function () {
    await token.transfer(alice.address, ethers.parseUnits("300", 18));
    await token.connect(alice).batchTransfer(
      [bob.address, carol.address, feeTo.address],
      [ethers.parseUnits("100", 18), ethers.parseUnits("150", 18), ethers.parseUnits("50", 18)]
    );
    expect(fmt(await token.balanceOf(bob.address))).to.equal("100.0");
    expect(fmt(await token.balanceOf(carol.address))).to.equal("150.0");
    expect(fmt(await token.balanceOf(feeTo.address))).to.equal("50.0");
    expect(await token.balanceOf(alice.address)).to.equal(0n);
  });

  it("批量转账参数校验：长度一致且地址非零", async function () {
    await expect(token.batchTransfer([bob.address], [1n, 2n]))
      .to.be.revertedWithCustomError(token, "ArrayLengthMismatch");
    await expect(token.batchTransfer([ethers.ZeroAddress], [1n]))
      .to.be.revertedWithCustomError(token, "ZeroAddress");
  });

  /* -------------------------------- 资产救援 ------------------------------- */

  it("可归集误转入的其他代币，但禁止操作 LAK 自身", async function () {
    const Other = await ethers.getContractFactory("LAK");
    const other = await Other.deploy(ethers.parseUnits("1000", 18), admin.address);
    await other.waitForDeployment();

    await other.transfer(await token.getAddress(), ethers.parseUnits("100", 18));
    await token.rescueToken(await other.getAddress(), carol.address, ethers.parseUnits("100", 18));
    expect(fmt(await other.balanceOf(carol.address))).to.equal("100.0");

    await expect(token.rescueToken(await token.getAddress(), carol.address, 1n))
      .to.be.revertedWithCustomError(token, "RescueNotAllowed");
  });

  /* --------------------------------- 权限交接 ------------------------------- */

  it("管理员可将角色交接给多签并自我撤销", async function () {
    const adminRole = await token.DEFAULT_ADMIN_ROLE();
    await token.grantRole(adminRole, bob.address);
    await token.grantRole(MINTER_ROLE, bob.address);
    await token.revokeRole(MINTER_ROLE, admin.address);

    expect(await token.hasRole(MINTER_ROLE, bob.address)).to.equal(true);
    expect(await token.hasRole(MINTER_ROLE, admin.address)).to.equal(false);
    await token.connect(bob).mint(carol.address, ethers.parseUnits("1", 18));
    expect(fmt(await token.balanceOf(carol.address))).to.equal("1.0");
  });
});
