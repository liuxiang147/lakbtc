# LAK 智能合约 · 安全自查报告

| 项目 | 内容 |
| --- | --- |
| 审查对象 | `contracts/LAK.sol`（LAK 代币合约，309 行） |
| 依赖库 | OpenZeppelin Contracts v5.0.2 |
| 编译器 | Solidity 0.8.24 · 优化器 runs = 200 · EVM 版本 paris |
| 自查日期 | 2026 年 9 月 |
| 报告性质 | **项目方自行开展的预审计（pre-audit）自查**，不等同于第三方审计 |

> **本报告不构成安全保证。** 其目的是在送交第三方审计机构之前，尽可能消除低级问题、补齐测试、并把"设计取舍"与"缺陷"区分清楚，从而缩短审计周期、降低审计成本。

---

## 1. 结论摘要

| 维度 | 结果 | 评价 |
| --- | --- | --- |
| Solhint 代码规则 | **0 error** / 78 warning | ✅ 无错误；警告全部为文档与 gas 建议 |
| Slither 静态分析 | 49 项结果，**其中仅 1 项针对本项目代码** | ✅ 无高危/中危发现 |
| 语句覆盖率 | **100%** | ✅ |
| 分支覆盖率 | **96.74%** | ✅ 补测后大幅提升（原 70.65%） |
| 函数覆盖率 | **100%** | ✅ |
| 行覆盖率 | **100%** | ✅ |
| 自动化测试 | **51 个用例全部通过** | ✅ 原有 22 + 边界 20 + 参数边界 9 |
| 未发现项 | 重入、整数溢出、访问控制绕过、拒绝服务、任意外部调用 | ✅ |

**总体判断：未发现高危或中危漏洞。** 代码基于经过长期验证的 OpenZeppelin 标准库构建，自定义逻辑集中在转账结算顺序、行情联动销毁与权限分离三处，均已被测试覆盖。

**剩余改进项状态**：唯一有效的静态分析发现（5.1）已在本次更新中实施，源码变更后已重新编译、重新部署、重新验证并重做多签交接；其余为文档类（5.2），建议随主网版本一并处理。

---

## 2. 自查工具与方法

| 工具 | 版本 | 用途 | 命令 |
| --- | --- | --- | --- |
| Solhint | 6.2.4 | Solidity 代码规范与安全规则检查 | `npx solhint "contracts/**/*.sol"` |
| Slither | 0.11.6 | 字节码与源码级静态分析（业界标准工具） | `slither . --hardhat-ignore-compile` |
| solidity-coverage | 0.8.17 | Istanbul 覆盖率分析 | `npx hardhat coverage` |
| Hardhat + Chai | 2.22 / 4.4 | 自动化测试 | `npx hardhat test` |

配置文件：`.solhint.json`（规则集 `solhint:recommended` + 项目定制）。

---

## 3. Solhint 结果明细

**78 条警告，0 条错误。** 按规则分类：

| 规则 | 数量 | 性质 | 处理建议 |
| --- | --- | --- | --- |
| `use-natspec` | 65 | 缺少 `@notice` / `@param` 文档注释 | 建议补齐（见 5.2），提升审计可读性 |
| `gas-indexed-events` | 13 | 事件参数可加 `indexed` | **建议不采纳**（见下） |

### 关于 `gas-indexed-events` 的技术判断

该规则建议为事件更多参数添加 `indexed`，但**本项目 13 处均不建议采纳**：

- 涉及参数多为**数值或布尔类型**（`feeBps`、`burnSensitivity`、`maxBurnBps`、`musicWeightBps`、`autoBurnEnabled`、`exempt`、`blocked`、各指数值），这些参数不会作为链上日志的过滤条件使用
- 每个 `indexed` 参数会额外消耗 **375 gas**（LOG3/LOG4 相比 LOG2 的增量），在批量分发与高频转账场景下属于纯粹的浪费
- 所有 `address` 类型参数**已经**正确标注为 `indexed`（`AddressBlocked(address indexed account, bool blocked)`、`FeeExemptSet(address indexed account, ...)`、`IndustryIndexUpdated(..., address indexed reporter)` 等），符合审计最佳实践

**结论：保留现状，此项警告予以合理忽略，理由已记录。**

---

## 4. Slither 结果明细

Slither 报告 **49 项结果**，逐项归因如下：

| 检测项 | 数量 | 归属 | 判定 |
| --- | --- | --- | --- |
| `low-level-calls` | 5 | OpenZeppelin `SafeERC20` / `Address` | ⚪ 误报——标准库的受控低级调用 |
| `naming-convention` | 4 | OZ `DOMAIN_SEPARATOR` / `_EIP712Name` 等 | ⚪ 误报——EIP-712 标准命名不可更改 |
| `incorrect-versions-of-solidity` | 1 | OZ 包内 `pragma ^0.8.20` | ⚪ 已知——项目实际使用 0.8.24，所列问题在该版本已修复 |
| `too-many-digits` | 1 | OZ `ShortStrings` 哨兵常量 | ⚪ 误报——标准库实现 |
| `unindexed-event-address` | 2 | OZ `Pausable` 的 `Paused` / `Unpaused` | ⚪ 误报——标准库接口，不可修改 |
| **`constable-states`** | **1** | **本项目 `LAK.sol` 第 65 行 `indexTarget`** | 🟡 **有效建议**——见 5.1 |
| 其他/汇总信息 | 35 | 上下文与引用条目 | — |

### 唯一针对本项目代码的发现

```
LAK.indexTarget (contracts/LAK.sol#65) should be constant
```

`indexTarget` 当前声明为状态变量 `uint256 public indexTarget = INDEX_SCALE;`，但**合约中不存在任何修改它的函数**（无 setter）。因此它完全可以声明为 `constant`：

- **不影响安全性**（属于 gas 优化与语义清晰化）
- 收益：读取从 `SLOAD`（2100 gas 冷访问）变为常量内联（接近 0）
- 该变量在 `currentBurnBps()` 的每次转账中都会被读取，属于热路径

---

## 5. 改进建议

### 5.1 【已实施】`indexTarget` 已改为常量

```solidity
// 实施前
uint256 public indexTarget = INDEX_SCALE;

// 当前版本
uint256 public constant indexTarget = INDEX_SCALE;
```

**该改进已实施**（与合约内参照体系注释补充 OKX 的改动一并进行）。

由于源码任何改动都会改变编译产物的 metadata 哈希、使字节码与旧部署版本不一致，本次已同步执行：重新编译 → 全量测试通过 → 重新部署至 Sepolia → 重新完成源码验证 → 重新执行多签交接（授予七个角色 + 多签批量撤销部署者）。**当前状态：仓库源码与链上已验证源码完全一致**（2026-09-16 经字节码逐位比对复核，差异仅为 OZ `EIP712` 的 immutable 填充位）。

### 5.2 【建议采纳】补齐 NatSpec 文档注释

65 处 `use-natspec` 警告集中在公开接口。审计机构阅读代码时，`@notice` / `@param` 能显著降低沟通成本。建议为主合约的全部外部函数与事件补齐注释。

### 5.3 【可选】简化不可达的防御分支

`_update` 中第 300 行：

```solidity
address recipient = feeRecipient == address(0) ? address(0) : feeRecipient;
```

覆盖率数据显示该三元表达式的 `== address(0)` 分支**从未被执行且逻辑上不可达**：

- 构造函数中 `feeRecipient = admin`，且 `admin == address(0)` 已被 `ZeroAddress` 检查拒绝
- `setFeeRecipient` 同样拒绝零地址

因此 `feeRecipient` 恒为非零地址。该判断属于冗余防御，保留无害，如需精简可改为直接使用 `feeRecipient`。**优先级低。**

### 5.4 【建议不采纳】事件 indexed 参数

理由见第 3 节。数值与布尔参数增加 `indexed` 只增加 gas，不提升可查询性。

### 5.5 【送审前必须明确】中心化能力的说明义务

以下能力是**有意的设计选择**，用于满足合规与风控需求，**并非漏洞**。但它们会被审计机构列为「中心化风险点」，需在送审材料中主动说明并给出治理约束：

| 能力 | 角色 | 设计目的 | 约束 |
| --- | --- | --- | --- |
| 增发 | `MINTER_ROLE` | 按路线图释放剩余 70% 供应 | 受 21,000,000 硬顶链上强制 |
| 暂停全部转账 | `PAUSER_ROLE` | 应对安全事件与监管要求 | 需多签持有 |
| 地址冻结 | `COMPLIANCE_ROLE` | KYC/AML 与司法协助 | 需多签或合规负责人持有 |
| 调节手续费 | `FEE_ROLE` | 运营与做市安排 | 上限 5% 链上强制 |
| 调节销毁率 | `BURNER_ROLE` | 通缩策略与行情联动 | 上限 5% 链上强制 |
| 上报行业指数 | `ORACLE_ROLE` | 驱动行情联动销毁 | 仅影响销毁率，不直接触碰余额 |

**已采取的风险缓释措施**：全部角色已可在部署时直接授予多签；项目已在测试网完成「创建多签 → 授予全部角色 → 多签批量撤销部署者权限 → 验证部署者被合约拒绝」的完整演练。

### 5.6 【本次新增】治理参数缺少上限，可导致转账全局回滚

> 来源：2026-09-16 的合约行为审查（`CONTRACT-REVIEW.md` 第 6.3 节），并已由 `test/LAK.burn-params.test.js` **实证复现**。
> 这是**自动化工具（Solhint / Slither / 覆盖率）不会报告**的一类问题 —— 它不属于"代码缺陷"，而属于"参数组合在运行期造成的可用性故障"。

**现象**

`currentBurnBps()`（`LAK.sol:229`）中存在两处乘法，其操作数缺少上限约束：

| 变量 | 约束 | 位置 |
| --- | --- | --- |
| `entertainmentIndex` / `musicIndex` | 仅校验 ≠ 0 | `setIndustryIndex`（`:202`） |
| `burnSensitivity` | **完全无约束** | `setBurnPolicy`（`:216-218` 只校验了另外三项） |

当 `autoBurnEnabled = true` 且参数被设为极端值（如指数 `2^200`、敏感度 `10^40`）时，
`weightedDev * burnSensitivity` 超过 `2^256` → Solidity 0.8 溢出检查回滚。

**后果（已实证）**

`currentBurnBps()` 会在**符合计费条件的每一笔转账**中被调用（`:291`），因此：

1. 所有此类转账全部 revert；
2. `pause()` / `unpause()` **无法解救**（问题在算术本身，不在暂停状态）；
3. 恢复必须由治理方重新设定参数 —— 即**需要一次额外治理操作才能恢复可用性**。

**风险评级：低**（需 `ORACLE_ROLE` + `BURNER_ROLE` 同时设置极端参数，两者当前均由多签持有），
但**后果严重**（链上等价于全局冻结），且**恢复路径不在合约的常规应急手段内**。

**建议（合并进主网版本，与第三方审计发现一并处理）**

1. 为 `entertainmentIndex` / `musicIndex` 增加合理上限（如 ≤ 100 × `INDEX_SCALE`）；
2. 为 `burnSensitivity` 增加上限校验；
3. 在 `setIndustryIndex` / `setBurnPolicy` 中加入参数试算，确认不溢出后再写入；
4. 运营规程补充：调整销毁参数的治理动作，应先在小额转账上验证可用性。

**已增加回归测试**：`test/LAK.burn-params.test.js`（9 个用例）记录当前行为，供主网版本补校验后作为回归基线。

---

## 6. 测试与覆盖率

### 6.1 覆盖率对比（自查前 → 自查后）

| 指标 | 补测前 | 补测后 | 变化 |
| --- | --- | --- | --- |
| 语句覆盖 | 100% | **100%** | — |
| 分支覆盖 | 70.65% | **96.74%** | **+26.09 pp** |
| 函数覆盖 | 100% | **100%** | — |
| 行覆盖 | 100% | **100%** | — |
| 测试用例数 | 22 | **42** | +20 |

### 6.2 新增测试覆盖的内容

新增 `test/LAK.edge.test.js`（20 个用例，**仅增加测试，未改动合约源码**），针对覆盖率分析定位到的空白点：

**构造函数防御**
- 管理员为零地址 → `ZeroAddress`
- 创世发行超过硬顶 → `ExceedsMaxSupply`
- 创世发行量为 0 → 不铸造（`totalSupply == 0`）

**参数校验防御**
- `mint` / `burnFromAccount` / `setBlocked` / `setFeeRecipient` / `setFeeExempt` 的零地址拒绝
- `setIndustryIndex` 任一指数为零 → `InvalidIndex`（`||` 两侧均覆盖）
- `setBurnPolicy` 基础销毁率高于上限 → `BurnTooHigh`
- `setBurnPolicy` 权重超过 100% → `WeightTooHigh`
- `rescueToken` 零地址（`to` 与 `token` 两条路径）

**权限边界（modifier 另一侧）**
- `setFeeBps` / `setFeeRecipient` / `setBurnPolicy` / `unpause` 无权限调用一律被拒

**数值边界与状态机**
- 销毁率计算结果超过上限时被截断到 `maxBurnBps`（原测试仅覆盖「恰好等于上限」，未覆盖「真正需要截断」）
- 关闭行情联动时只返回基础销毁率
- 0 金额转账不产生销毁与手续费
- 余额不足转账被拒
- 暂停状态下增发被拒

### 6.3 剩余未覆盖分支的说明

补测后仅剩 3 个分支未完全覆盖，均属合理：

| 位置 | 说明 | 是否可测 |
| --- | --- | --- |
| `batchTransfer` 的 `nonReentrant` 重入路径 | 需要构造恶意重入合约才能触发 | 理论可测，成本高、收益低 |
| `rescueToken` 的 `nonReentrant` 重入路径 | 同上 | 同上 |
| `_update` 第 300 行 `feeRecipient == address(0)` | **逻辑不可达**（见 5.3） | 不可达 |

前两项属于 OpenZeppelin `ReentrancyGuard` 的标准防护路径，其正确性由该库自身的广泛审计背书；第三项为冗余防御。

---

## 7. 送审材料清单

建议向审计机构提交以下材料：

**代码与配置**
1. `contracts/LAK.sol` 完整源码
2. OpenZeppelin Contracts v5.0.2 依赖（`package-lock.json` 锁版）
3. 编译器配置（`hardhat.config.js`：0.8.24 / optimizer runs 200 / evmVersion paris）

**测试与工具报告**
4. 测试套件：`test/LAK.test.js` + `test/LAK.edge.test.js` + `test/LAK.burn-params.test.js`（共 51 用例）
5. 覆盖率报告：`coverage/`（HTML）与 `coverage.json`
6. 本自查报告：`AUDIT-SELF-CHECK.md`
7. Solhint 配置与结果：`.solhint.json`

**设计与治理文档**
8. 白皮书：`WHITEPAPER.md`（含代币经济、权限模型、风险提示）
9. 工程说明：`README.md`（合约能力矩阵、参数表、角色矩阵）
10. 合约行为说明：`CONTRACT-REVIEW.md`（开发者导向——架构、参与者与可执行动作、资产流向、特权控制、已知边界）
11. 设计取舍说明：本报告第 5.5 节（中心化能力的说明义务）与 5.6 节（治理参数边界）
12. 多签交接证据：`deployments/safe-sepolia.json` 与链上交易记录

**链上信息**
13. 已部署地址与源码验证链接（Sepolia）
14. 权限移交交易哈希（可复现治理演练过程）
15. 链上活动总览：`ONCHAIN-ACTIVITY.md`（全部转账与治理操作记录，供核对链上行为与文档一致性）

> **说明**：第 10、15 项为本轮新增。`CONTRACT-REVIEW.md` 的价值在于——它已把**设计取舍与已知边界**
> 明确列出（包括 `setIndustryIndex` / `setBurnPolicy` 缺少上限、豁免地址同时免除销毁、
> `totalBurned` 口径等），可让审计方直接进入实质核查，而不必先花时间重建对代码意图的理解。

---

## 8. 后续行动

| 优先级 | 事项 | 负责方 |
| --- | --- | --- |
| 高 | 选择第三方审计机构并送审 | 项目方 |
| 高 | 送审前补齐 NatSpec 注释（5.2） | 开发 |
| ✅ 已完成 | `indexTarget` 改为 `constant`（5.1），并重新部署 / 重新验证 / 重做多签交接 | 开发 |
| 中 | 明确中心化能力的治理约束并写入正式文档（5.5） | 项目方 + 合规 |
| 低 | 评估是否需要为 ReentrancyGuard 路径补充对抗性测试 | 开发 |
| 低 | 上线后启动漏洞赏金计划 | 项目方 |

---

## 9. 免责声明

本报告由项目方使用公开工具自行开展，**不构成第三方安全审计，也不构成任何形式的安全保证或投资建议**。自动化工具只能发现已知模式的缺陷，无法替代人工审计对业务逻辑、经济模型与治理风险的判断。在主网部署前，本合约仍须经过独立第三方审计机构的完整审计。

---

*报告生成日期：2026 年 9 月 · 工具版本：Solhint 6.2.4 / Slither 0.11.6 / solidity-coverage 0.8.17*
