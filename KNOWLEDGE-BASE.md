# LAK 项目知识库

**内部文件 · ❌ 不对外发布**

| 项目 | 内容 |
| --- | --- |
| 整理来源 | 2026-09-15 ~ 2026-09-17 全部工作记录（含 `.codebuddy/memory/` 日志与全部对话） |
| 整理日期 | 2026-09-17 |
| 用途 | 一次读完全貌：项目定位、链上事实、已定决策、已知坑、待办 |
| 维护约定 | **任何大改动后回来更新对应章节**；链上数值变动后同步「地址总表」与「状态总览」 |

> ⚠️ 本文件与 `LIQUIDITY-PLAYBOOK.md`、`DECENTRALIZATION-PATHS.md`、`ISSUANCE-STRUCTURE.md`
> 同属内部材料。**凡涉及价格、折让、流动性规模的内容，对外表述前必须过律师。**

---

## 目录

0. [怎么用这份文档](#0-怎么用这份文档)
1. [项目是什么](#1-项目是什么)
2. [状态总览](#2-状态总览)
3. [地址总表](#3-地址总表)
4. [合约：能力 / 风险 / 治理](#4-合约能力--风险--治理)
5. [流动性与 DEX](#5-流动性与-dex)
6. [合规边界](#6-合规边界)
7. [对外文件体系](#7-对外文件体系)
8. [网站与前端](#8-网站与前端)
9. [部署与运维](#9-部署与运维)
10. [踩坑清单](#10-踩坑清单按代价排序)
11. [待办与开放决策](#11-待办与开放决策)
12. [脚本工具清单](#12-脚本工具清单)
13. [常用命令速查](#13-常用命令速查)

---

## 0. 怎么用这份文档

- **想看项目现状** → 第 2 节，一页
- **要找地址 / 参数** → 第 3 节
- **要动合约或做治理** → 第 4 节（含不可逆操作的正确顺序）
- **要碰钱（建池 / 做市）** → 第 5 节，先读「数学约束」再看「成本」
- **要写对外材料** → 第 6 节红线 + 第 7 节文件体系
- **要改网站** → 第 8 节（含"生成的页面改 HTML 是白改"这类坑）
- **要部署** → 第 9 节
- **想少走弯路** → 第 10 节，全部是踩过的坑，按代价排序

---

## 1. 项目是什么

**一句话**：给娱乐 / 电子音乐行业做一套加密生态，**定位偏向「行业指数 / 预言机」**，
Club、演出、商户结算是次要应用，不是目标本身。

**用户背景**：DJ / 个人，非企业团队，**可投入资金极少**（明确说过 50 USDT 量级）。
行业洞察（有分量）：**90% 的资金集中在 10% 的人手里，流动性极差**。

**为什么指数是核心而非装饰**：
- 合约里已有雏形 —— `ORACLE_ROLE` + `entertainmentIndex` / `musicIndex`（双指数，`INDEX_SCALE = 1e18`）
  + `setIndustryIndex()` + `IndustryIndexUpdated` 事件，且它是 **4.3 行情联动销毁**的数据源
- 🔴 **但有两个真问题**：① 指数由项目方**自己上报**，无数据来源定义、无验证、无第三方
  → 中心化预言机对外部人没有意义；② `feeBps = 0` / `baseBurnBps = 0` → **指数当前对代币零影响**
- 🔴 **结论**：难点不是钱，是「**数据从哪来 + 凭什么信你**」。
  指数公信力只来自 **方法论 + 时间 + 被引用**；且应**先让指数与代币解耦**
  （自己发指数又驱动自家代币销毁 = 利益冲突）。路径：公开数据做**纯数据产品** → 定期发布 → 被引用 → 再上链。
- 🔴 **用户的独家优势**：DJ 身份手上就有行业内部数据（演出场次、DJ 收入分布、场地经营数据），
  **外部数据商拿不到** —— 这是护城河。

**行业数据源调研结论**（做指数用）：
- **Beatport** —— DJ / 电子音乐销售与榜单的事实标准，**有官方 API**（`api.beatport.com/v4/docs/`）。最关键的一条。
- IMS Electronic Music Business Report（年度、付费、方法论不公开，2026 版给出全球 $15.1B）
- IFPI（年度，官办）；RA（活动/Club 最权威但**无公开 API**）
- 可编程取数：Spotify（免费）、Chartmetric（付费）、Luminate（付费）、SoundCloud（免费）
- 🔴 **核心结论**：**不存在任何「官方认可」的实时电子音乐行业指数**。
  做第一个**高频、公开、可复核**的指数 = 填空白，且**不需要任何授权**
  （可信度来自「数据可追溯 + 方法论公开 + 长期一致」，不是来自"谁批准"—— 类比 Chainlink 价格 feed 也非官方定价）

---

## 2. 状态总览

| 维度 | 状态 |
| --- | --- |
| 合约 | ✅ Sepolia 已部署并**源码验证**；⚠️ **仓库源码已含 6.3 修复，尚未部署**（见 4.3） |
| 治理 | ✅ 七类角色**全部由 Gnosis Safe 多签持有**（测试网 3 持有人 / 2 签）；部署者权限已全部撤销 |
| 代币分布 | 多签 **6,290,000** + 运营账户 **≈9,393.3154** + 池中 **≈606.6846** = 6,300,000 ✓ |
| 流动性 | ✅ Sepolia 上有 LAK/WETH（Uniswap V2）真实池子，已跑过真实兑换 |
| 主网 | ❌ 未部署。前置以**白皮书第 10 节路线图**为准（第二阶段，只需合约自查；审计属第四阶段） |
| 网站 | ✅ lakbtc.com 已上线，8 个页面 |
| 审计 | ❌ 未做（`AUDIT-SELF-CHECK.md` 是自查，不是审计） |
| 法律意见书 | ❌ 未做（`ISSUANCE-STRUCTURE.md` 是给律师的准备材料，含 24 条问题清单） |
| 下一步 | 用户在推 **BNB Chain + X Layer 实际部署**，预算 **20–50 USDT**；代码侧已就绪，**只差资金** |

**路线图（六阶段，合规后置）**：
① 合约与基础设施 ✅ → ② **主网发行与流动性**（不依赖法律意见书）→ ③ 生态落地与结算
→ ④ 安全审计 → ⑤ **合规与 CEX 上币**（前置：法律意见书 + 审计报告）→ ⑥ 治理成熟

---

## 3. 地址总表

> ✅ 标注的是**链上探针核验过**的（调 `Router.factory()` / `Router.WETH()` 与表中比对），不是照抄文档。

### 3.1 Sepolia 测试网（chainId 11155111）

| 项 | 地址 |
| --- | --- |
| **LAK 合约（现行）** | `0xb25E69F0D1f07A4e473DAdf93Af5f9322AA5DBF6` |
| ⛔ 已废弃合约 | `0x3856238452d751979C7892B6e9fd51419C52Dcd6`（第二轮）、`0x4BFDa740050852c233DBfa0982dC7Ba19C4ffB9D`（更早） |
| **Gnosis Safe 多签** | `0x61019DaD671064a840666241685E98cd973870D3`（Safe 1.4.1，3/2） |
| **流动性池 LAK/WETH** | `0xa948CE83ca05DdED1A1Ad2027c7C5a3eD3b910C2`（**token0 = LAK、token1 = WETH**） |
| ⛔ 已废弃池 | `0xAfd0019f192332DA26F57CaC0bB25Bc7763D9507`（建在旧合约上） |
| Router（Uniswap V2）✅ | `0xeE567Fe1712Faf6149d80dA1E6934E354124CfE3` |
| Factory ✅ | `0xF62c03E08ada871A0bEb309762E260a7a6a880E6` |
| WETH ✅ | `0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14` |
| Chainlink ETH/USD | `0x694AA1769357215DE4FAC081bf1f309aDC325306` |
| 部署/运营钱包 | `0xe642BD6C3b67d417A20fcAFACDE9E5b59039225f`（私钥在 `.env`） |
| 多签其他持有人 | `0xfE3B7269…159f`、`0x1D8DaDa1…bBd8`（私钥在 `.env` 的 `SAFE_OWNER_KEYS`） |

### 3.2 BNB Chain（chainId 56）— **推荐首发**

| 项 | 地址 |
| --- | --- |
| DEX | **PancakeSwap V2**（手续费 **0.25%**，不是 Uniswap 的 0.30%） |
| Router ✅ | `0x10ED43C718714eb63d5aA57B78B54704E256024E` |
| Factory ✅ | `0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73` |
| WBNB ✅ | `0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c` |
| USDT | `0x55d398326f99059fF775485246999027B3197955` ⚠️ **18 位小数**（不是 6 位） |
| USDC | `0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d` ⚠️ 18 位 |

### 3.3 BSC 测试网（chainId 97）— 零成本演练

| 项 | 地址 |
| --- | --- |
| Router ✅ | `0xD99D1c33F9fC3444f8101754aBC46c52416550D1` |
| Factory ✅ | `0x6725F303b657a9451d8BA641348b6761A6CC7a17` |
| WBNB ✅ | `0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd` |
| BUSD / USDC | `0xeD24FC36d5Ee211Ea25A80239Fb8C4Cfd80f12Ee` / `0x64544969ed7EBf5f083679233325356EbE738930` |

### 3.4 X Layer（OKX，chainId 196）⚠️ **只有 V3**

| 项 | 地址 |
| --- | --- |
| 🔴 **V2 不存在** | UniswapV2 Router02 老/新地址、PancakeSwap V2 Router02 在该链上**均无合约代码** |
| V3 Factory ✅ | `0x4B2ab38DBF28D31D467aA8993f6c2585981D6804` |
| SwapRouter02 ✅ | `0x4f0c28f5926afda16bf2506d5d9e57ea190f9bca` |
| PositionManager ✅ | `0x315e413A11AB0df498eF83873012430ca36638Ae` |
| QuoterV2 ✅ | `0xd1b797d92d87b688193a2b976efc8d577d204343` |
| UniversalRouter (v2.1) ✅ | `0xda00ae15d3a71466517129255255db7c0c0956d3` |
| WOKB ✅ | `0xe538905cf8410324e03A5A23C1c177a474D59b2b`（18 位） |
| USDT / USDC ✅ | `0x1E4a5963aBFD975d8c9021ce480b42188849D41d` / `0x74b7F16337b8972027F6196A17a631aC6dE26d22`（均 6 位） |

### 3.5 其他已核验链（备用）

| 链 | V2 Router ✅ | Factory ✅ | Wrapped ✅ | 稳定币 |
| --- | --- | --- | --- | --- |
| Ethereum 主网 | `0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D` | `0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f` | `0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2` | USDT `0xdAC17F958D2ee523a2206206994597C13D831ec7`（6 位） |
| Base | `0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24` | `0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6` | `0x4200000000000000000000000000000000000006` | USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`（6 位） |
| Arbitrum One | `0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24` | `0xf1D7CC64Fb4452F05c498126312eBE29f30Fbcf9` | `0x82aF49447D8a07e3bd95BD0d56f35241523fBab1` | USDT `0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9`（6 位） |

> 全部集中在 `scripts/lib/chains.js`，**单一数据源**，改这里即可。

---

## 4. 合约：能力 / 风险 / 治理

### 4.1 基本参数

```
name/symbol = LAK / LAK      decimals = 18
创世 6,300,000 LAK            硬顶 21,000,000（常量强制）
feeBps = 0                    autoBurnEnabled = false
baseBurnBps = 0               burnSensitivity = 0
```

继承 OZ v5.0.2；**非代理、不可升级**。

### 4.2 七类角色（现全部由多签持有）

`DEFAULT_ADMIN` / `MINTER` / `BURNER` / `PAUSER` / `COMPLIANCE` / `FEE` / `ORACLE`

**能力**：增发（受硬顶）、暂停全部转账、冻结指定地址、改费率与销毁率（各上限 5%）、上报行业指数。

🔴 **三项能力必须在对外材料里主动披露**（暂停 / 冻结 / 增发）—— 不主动说等于埋雷，律师与交易所尽调必问。
披露口径：说明这是**为合规与风控有意保留的设计**，并给出治理约束（多签持有 + 链上上限）。

### 4.3 🔴 已知风险 6.3：治理参数无上限 → 转账全局回滚 —— **已在源码修复，尚未部署**

**问题**：`setIndustryIndex` 对指数仅校验 ≠ 0；`setBurnPolicy` 对 `burnSensitivity` 完全无约束。
极端参数下 `currentBurnBps()` 内 `weightedDev × burnSensitivity` 溢出回滚，
而该函数在**每笔符合计费条件的转账**中被调用 → **全部转账失败，`pause`/`unpause` 救不回来**。

**修复（2026-09-17，双保险）**：
- 写入时拒绝：`MAX_INDUSTRY_INDEX = 10 × INDEX_SCALE`、`MAX_BURN_SENSITIVITY = BPS`
- 计算时封顶：`currentBurnBps()` 对 `dev*` / `weightedDev` 按 `MAX_DEV_BPS` 封顶
- 测试：54 项全通过（含限值边界、「把每个参数推到最大后不溢出且转账可用」）
- 合约体积 14,428 / 24,576 字节

🔴 **副作用必须记住**：改了源码，Sepolia 上已部署的 `0xb25E69…DBF6` **与仓库源码不再逐位一致**。
已记录在两处（`CONTRACT-REVIEW.md` 文首 + `deployments/sepolia.json` 的 `sourceNote`）。
**下次部署必须走完：重新编译 → 重新部署 → 重新验证 → 重做多签交接。**

### 4.4 🔴 不可逆操作的正确顺序（写合约操作前必看）

- `grantRole(MINTER_ROLE, 0x…dEaD)` **单独做无意义** —— 只要 `DEFAULT_ADMIN_ROLE` 还在就能重新授予，
  它只是表态不是硬约束。真正锁死要 renounce admin。
- 彻底弃权顺序 **A1 → A2 → A3**：先 MINTER 授给死地址 → renounce 六个功能角色 →
  **最后** renounce `DEFAULT_ADMIN_ROLE`。**顺序颠倒会使六个角色永久无法撤销。**
- OZ v5 的 `renounceRole` 要求 `account == msg.sender`（只能放弃自己的）；`revokeRole` 由角色管理员执行。
- OZ 5.0.2 已移除 `TIMELOCK_ADMIN_ROLE`（4.x 才有），统一用 `DEFAULT_ADMIN_ROLE`。
- 合约**不含 timelock**；本项目曾部署过 48h 时间锁，后**按用户决定撤除**（撤除方式是重新部署合约，
  因为撤销本身也要等 48h）。**教训：撤除治理约束的成本，往往高于当初引入它的成本。**

### 4.5 去中心化的核心判断（勿再含糊）

🔴 让 BTC 免责的不是它的代码，而是**中本聪的消失 —— 这是人事事实，不是技术事实**。
技术手段最多做到「合约无管理员」，做不到「无发行方」；而后者才是 BTC 无法律义务的真正原因。
**去中心化不是免责牌**：只要官网还在运营、还有路线图承诺、团队仍持份额、仍投入做市，义务就存在。

BTC/ETH 无意见书的五个条件：无发行主体 / 无预挖 / 无团队份额 / 无控制权 / 无商业承诺。
**LAK 现状 0/5**，而且是**定位相反**（有主体、有场景正是它能做 Club 结算与 CEX 的原因，也是它需要合规文件的原因）。

**结论**：走**路径 B（渐进式）+ 档位 2–3**（T1 多签分散 + T2 参数时间锁 + 中期 T3 部分弃权）。
**不建议路径 A**：与商业模型根本冲突、收益是假的、且不可逆。

### 4.6 其他合约观察

- **构造函数把 admin 与合约自身设为手续费豁免** → 部署账户转出的代币**不销毁、不计费**。
  ⚠️ 测试计费逻辑时必须用**双方均未豁免**的地址，否则被短路测不到（踩过一次）。
- **手续费豁免同时免除行情销毁**（条件是"双方都不豁免才计费"）→ 豁免名单过大会显著缩小通缩作用范围。
- **`totalBurned` 只统计协议销毁**，不含持有人自毁 `burn()` → 对外要区分
  「协议销毁量」与「总销毁量（`MAX_SUPPLY − totalSupply()`）」。
- **字节码一致性核验方法**：对比链上 `eth_getCode` 与本地 artifact 的 `deployedBytecode`；
  差异只会来自 **immutable 填充位**（OZ `EIP712` 有 7 个）。归一化后应完全一致 ——
  这是"链上代码 = 仓库源码"的最强证据。
- **自动化工具查不出 6.3 那类问题**：Solhint / Slither / 覆盖率查的是代码缺陷，
  不查「参数组合导致的运行期可用性故障」。

---

## 5. 流动性与 DEX

### 5.1 🔴 数学约束（做市前必须先算清）

- **DEX 建池要同时垫入两种资产**。池子初始价 = **对手资产量 ÷ LAK 量**
  → **价格不是"定"出来的，是"你愿意垫多少钱"除出来的。**
- 价格 ↔ 所需对手资产（配 5,250,000 LAK）：`0.001 USD→$5,250` ｜ `0.01 USD→$52,500`
  ｜ `0.1 USD→$525,000` ｜ `1 USD→$5,250,000`
- 🔴 **想提高价格，不是多投 LAK，而是少投 LAK + 多投对手资产。**
  **把配额一次性全砸进池子 = 亲手把价格压到最低。**
- 🔴 **操纵成本**（恒定乘积 `P'/P = ((U+ΔU)/U)²`）：
  池子对手资产 = U 时，**花 `(√k − 1) × U` 就能把价格拉 k 倍**。
  - U = $20 → 花 **$8.3** 翻倍
  - U = $50 → 花 **$20.7** 翻倍、$108 拉 10 倍

### 5.2 白皮书 7.6 与流动性配额的冲突 —— **已解决**

原示例「门票 100 USD → **50 LAK**」把「折让 50%」**当成了 LAK 数量**，隐含 **1 LAK = 2 USD**；
与 5,250,000 LAK 的配额同时成立需 **$10,500,000** 对手资产 —— 不现实。
商业后果：若实际深度只有 0.01 USD/LAK，商户按示例收 50 LAK **实收 0.5 USD（亏 99.5%）**。

**✅ 已于 2026-09-17 按选项 A 改写**（中英同步）：
- 折让 = **对 USD 标价的百分比减免**，与实际支付数量无关
- LAK 数量 = `P × (1 − D%) ÷ R`（R = 结算时刻链上预言机市场参考价）
- 示例给**同例两果**制造对照：R = 0.05 → 1,000 LAK；**R = 0.01 → 5,000 LAK**
  —— 用「同一个例子两个结果」直接杀死"示例数字 = 价格"的误读

### 5.3 建池后必做（缺一不可）

1. **`setFeeExempt(pair, true)`** —— 否则 `feeBps > 0` 时每笔交易被抽税，做市持续磨损
2. **LP 处置口径**：🔴 **「LP 发给多签」≠「已锁定」**（多签随时可撤池子）。
   要声明锁定须转入锁仓合约或**烧毁 LP**
3. **对外公示**：交易对地址、池内储备、LP 处置方式与链上证据、
   以及「初始比例不作为定价依据」的声明

### 5.4 两条部署路径（机制完全不同，别混用）

| | BNB Chain（V2） | X Layer（V3） |
| --- | --- | --- |
| 建池 | `router.addLiquidity(...)` 全价格区间，一个动作 | `createPool → initialize(价格) → mint(区间)` |
| 脚本 | `scripts/create-pool.js` | `scripts/create-pool-v3.js` |
| 手续费 | 固定 **0.25%**（PancakeSwap） | 按费率档（500 / 3000 / 10000） |
| LP 形态 | **ERC-20** | 🔴 **ERC-721 头寸** —— 多签操作比 V2 麻烦，对外不可混用「LP 锁定」表述 |
| 报价 | 储备比（可与链上逐位对账） | 区间流动性，**「池内储备」不是固定数字**，要用 Quoter 或 OKX DEX 前端 |

### 5.5 成本核算（gas 用量取自 Sepolia 真实回执）

```
全流程 ≈ 7,336,367 gas
  合约部署 2.82M + 建池 2.71M + 多签创建 0.45M + 角色交接 1.2M + 杂项 0.15M

BNB Chain   0.05 gwei  →  0.00036682 BNB  ≈  $0.27（BNB = $727.02）
X Layer     0.04 gwei  →  0.00029345 OKB
Ethereum    0.18 gwei  →  ≈ $3（但 20 gwei 时 ≈ $338，会超过池子本身）
```

⇒ **gas 在 20–50 USDT 的预算里几乎可忽略，钱基本全进池子。**

**BNB 实时价**可从 PancakeSwap 的 WBNB/USDT 池（`0x16b9a82891338f9bA80E2D6970FddA79D1eb0daE`）
储备反推，比查价格源更省事且同样可验证。

### 5.6 当前测试网池子

```
pair   0xa948CE83ca05DdED1A1Ad2027c7C5a3eD3b910C2   （token0 = LAK，token1 = WETH）
储备   约 606.68 LAK  +  0.0165071 WETH              （1 WETH ≈ 36,753 LAK）
```

⚠️ **池子极浅**：0.001 ETH 就占 WETH 储备 6%、价格冲击约 +12%。

🔴 **当前链上不存在 LAK/USDT 交易对** —— 官网显示的 USDT 价是**折算价**：
`LAK/USDT = (LAK/WETH 储备比) × (Chainlink ETH/USD)`。这正是白皮书 7.6「按链上预言机市场参考价折算」的思路。
**在 BNB Chain 建真实 LAK/USDT 池后，官网就能显示真实成交价而非折算价。**

---

## 6. 合规边界

### 🔴 三条不可松动的底线

1. **法律意见书完成前，不募资** —— 任何形式的面向公众的募集 / 销售 / 预售
2. **法律意见书完成前，不提交 CEX 上币申请**
3. 任何对外文件**不得出现**「固定汇率」「生态参考价」「承诺兑换 / 保本 / 回购」这类表述

> 用户最初要求的是「0.5 LAK = 1 USDT 固定汇率」，已改写为**折让式**：
> 商业结果完全一致，但法律性质从「对资产价格的承诺」变为「商户自主定价」，**项目方义务归零**。

### 结算机制（折让式 + 预言机兜底）

商户以 **USD 标价**，用户以 LAK 支付时享**商户自定的生态折让**；需要市场化换算时按
**结算时刻链上预言机市场参考价**折算。白皮书 7.6 四条原则：① 折让是商户商业定价行为，
非项目方对价格的陈述；② 生态不提供法币兑换，不承担兑付/保本/回购/固定兑换义务；
③ 市价由公开市场供需决定；④ 市场化折算以预言机为准。

### 合规框架口径（白皮书 11.1「技术先行、合规分层触发」）

| 业务动作 | 合规要求 | 阶段 |
| --- | --- | --- |
| 主网合约部署、DEX 交易对创建 | 合约安全审计（自查已完成）+ 项目信息真实披露 | 第二阶段 |
| 生态场景结算（USD 计价、折让） | 商户协议与消费者条款；不涉法币兑换 | 第三阶段 |
| **面向公众的募集 / 销售 / 预售** | ⛔ **任何阶段均不进行**（除已取得法律意见书与牌照） | — |
| **CEX 上币申请与尽调** | 法律意见书 + 审计报告 | 第五阶段 |
| 法币出入金通道 | 支付 / 货币服务牌照 | 第五阶段及以后 |

⚠️ **行业事实（勿含糊）**：主流 CEX 尽调普遍要求**法律意见书 + 审计报告**，
无法通过调整路线顺序规避。白皮书已如实写明。用户曾希望"不要法律意见书也能上 CEX"，
处理方式是：把合规投入**后置到 CEX 之前**（主网 / DEX / 生态结算不再以其为前提），
但**不写不实承诺**。

### 风险披露结构（白皮书 11.2，四组 16 项）

A 代币与市场（市场 / 流动性 / 集中度 / 折让变更 / 估值差异）｜B 合约与治理（技术 /
**管理权限** / **黑名单冻结** / **暂停** / 治理密钥 / 不可升级 / 跨链）｜
C 运营与外部依赖（早期项目 / 第三方依赖 / 法币通道 / 合作方）｜D 法律与税务。

---

## 7. 对外文件体系

| 文件 | 给谁看 | 对外 |
| --- | --- | --- |
| `WHITEPAPER.md` / `.en.md`（+ 生成的 html / PDF） | 公众、律师、交易所 | ✅ |
| `README.md` | 开发者 | ✅ |
| `ECOSYSTEM-AND-LIQUIDITY.md` | 链上现状事实说明 | ✅ |
| `ONCHAIN-ACTIVITY.md` | 链上活动总览（转账全记录 + 治理操作 + 复核路径） | ✅ |
| `AUDIT-SELF-CHECK.md` | 审计机构（自查，非审计） | 视情况提供 |
| `CONTRACT-REVIEW.md` | 开发者导向的合约行为说明（**非安全审计**） | 视情况提供 |
| `ISSUANCE-STRUCTURE.md` | 律师（含 **24 条问题清单**） | ❌ |
| `DECENTRALIZATION-PATHS.md` | 内部决策 | ❌ **严禁** |
| `LIQUIDITY-PLAYBOOK.md` | 内部决策（定价推演 + 操纵成本） | ❌ **严禁** |
| **`KNOWLEDGE-BASE.md`（本文件）** | 内部总纲 | ❌ **严禁** |

### 🔴 文档一致性复查方法（踩过多次，务必遵守）

项目经历过「合约两轮重新部署 + 池子重建 + 时间锁引入后撤除」，产生过大量文档漂移。
一次排查找出 **6 处**对外材料与链上事实不符 —— 且多数是**同一问题的不同措辞散落在不同文件**。

- **必须用多组关键词交叉扫描**，只搜一个词一定会漏。
  例："主体登记"实际存在 5 种写法：`项目主体位于老挝` / `完成主体登记与税务合规` /
  `项目主体设于老挝` / `is established in the Lao` / `Completing entity registration`
- **换地址时的固定动作**：全库搜**旧地址**确认清理干净，范围包括
  `*.md`、`*.html`（含生成产物）、`assets/js/*.js`、`scripts/*.js`；
  **生成类页面要重新跑 `npm run build` 才会更新**
- **核对顺序**：链上事实 → `ISSUANCE-STRUCTURE.md` → 白皮书中英 → 官网 `index.html`
  → `README.md` → 生成产物
- ⚠️ **替换前必须先读取当前内容，不能凭记忆**（踩过：记错 `**` 加粗位置导致替换失败，白查一轮）

---

## 8. 网站与前端

### 8.1 页面（8 个，全部线上 ✅）

```
index.html              官网首页（含链上交互）
whitepaper.html         白皮书中英（whitepaper-en.html）
onchain-activity.html   链上活动总览
contract-review.html    合约审查报告
pool.html               流动性池（LAK / USDT K 线）
industry-index.html     行业指数方法论
industry-data.html      指数数据
```

**历史**：曾有 `board.html`（通用加密货币行情看板）+ `analytics.html`，**2026-09-17 整套移除** ——
它们展示的是 BTC/ETH 大盘数据（CoinGecko / CoinCap / OKX / Binance），与 LAK 及娱乐行业无关，
放在品牌站上会让项目看起来像一个通用行情站。**站点 10 页 → 8 页。**

### 8.2 🔴 前端架构的三个关键约定

**① 数据分两条路径（缺一会白屏）**
- 历史事件：由 `scripts/export-pool.js` 在**构建期**导出为同域 `data/pool-sepolia.json`
  （`build.js` 会复制 `data/`）
- 实时值：前端只用 `eth_call` 读储备
- **原因**：公共 RPC 的 `eth_getLogs` 在浏览器侧会缺 CORS 头或超时，而 `eth_call` 稳定
- ⚠️ **`npm run build` 不会触发导出** —— 链上有新成交后要单独跑
  `npx hardhat run scripts/export-pool.js --network sepolia`

**② 报价口径 = 「1 USDT 兑换的 LAK 数量」（LAK per USDT）**
用户明确指定。⚠️ **该口径下数值下降 = LAK 升值**，故「LAK 估值变化」卡片改用 **1 LAK 计价**
（升值为正、显示为绿），并在图注显式写明方向。

**③ 钱包交互已通用化**
`#watchBtn` 现识别 MetaMask / OKX Wallet / Rabby / Coinbase / TokenPocket / Bitget / imToken / Brave，
文案动态为「添加 LAK 到 {钱包名}」，多钱包时列出可切换。
- 🔴 **OKX Wallet 用独立的 `window.okxwallet` 命名空间**，不一定出现在 `window.ethereum.providers` 里
  → 检测必须两处都收
- 🔴 **钱包探测不能阻塞链上数据**：`eth_accounts` 在某些扩展未解锁时既不返回也不抛错
  → 必须加超时（现 1.2s/个），且 `loadToken()` 要排在钱包探测之前
- 🔴 读钱包特征位（`isMetaMask` 等）一律包 `try` —— 有的写成 getter，读它会抛错并打断整轮检测

### 8.3 🔴 前端必守的坑

- **改 `assets/**` 后必须递增引用版本号**，且 **ES module 的 `import` 路径也要带版本号**
  （如 `./core/charts.js?v=3`），否则浏览器继续用缓存的旧模块
- ⚠️ **Cloudflare 会缓存** —— 验证新版本必须带 `?v=N` 请求
- 🔴 **5 个文档页的导航来自 `scripts/build-whitepaper.js` 的 `NAV` 模板，不在 HTML 里**
  → **改这些 HTML 是白改**，必须改模板 + 重新生成
- **白皮书页的样式版本号也要改模板**（不在 HTML 里）。曾因模板写死 `style.css?v=2`
  导致白皮书页长期沿用浅色 nav/footer
- **`board.css` 服务 `pool.html` 与 `industry-data.html`**（改一份两页一起变）
- **canvas 图表的颜色画在画布上，CSS 改不动** —— 必须改 `charts.js` 的 `THEME` 对象；
  但 JS 里仍有硬编码颜色，做主题时要全量搜 `rgba(` 与 `#xxxxxx`

---

## 9. 部署与运维

### 9.1 网站部署流程

```
本机 npm run build
  → tar -a -c -f lakbtc-site.zip -C dist .     （⚠️ 勿用 Compress-Archive）
  → scp 到 /tmp/
  → sudo bash scripts/deploy-server.sh
改 HTTPS 用 scripts/deploy-tls.sh <cert> <key>
```

- 源站：腾讯云 CVM `43.160.222.208`（Ubuntu + nginx），站点根 `/var/www/lakbtc.com`
- 证书：**Cloudflare Origin CA**（有效期至 2041-09-11）；加密模式 **Full (strict)**
- ⚠️ `deploy-server.sh` 原会覆盖 nginx vhost 为「纯 80」，会把 HTTPS 打回原形导致 502 ——
  已改为**只部署文件 + reload**，vhost 一律由 `deploy-tls.sh` 管理
- DNS 在 Cloudflare；日常运维用 `scripts/cf-dns.js`（`list/add/update/delete`，自动读 `.env`）

### 9.2 合约部署

```bash
npm run compile && npm test              # 全量 54 项
npm run deploy:sepolia                   # 或 --network bsc / xlayer
npm run verify:sepolia                   # 需 ETHERSCAN_API_KEY
```

- Etherscan V2 API：**单个 `ETHERSCAN_API_KEY` 即可**，`hardhat.config.js` 无需改
  （插件 2.1.3 检测 apiKey 为字符串就自动走 V2）
- **重新部署后的同步清单**：`assets/js/token.js` 的 `DEPLOYED` 表 → 白皮书中英附录 A →
  递增 `index.html` 里 `token.js?v=N` → 重新生成白皮书页 → 重跑 `build.js` 并部署 →
  **重新 grant 七个角色给多签 + 多签撤销部署者**
- 🔴 **权限已全部交出**：任何治理动作今后都必须经多签执行，不能再用部署者私钥直接操作

### 9.3 多签（Gnosis Safe）

- 脚本：`create-safe.js` / `safe-owners.js`（持有人与阈值管理）/ `safe-exec.js`（执行，含签名收集）
- ⚠️ **必须自行校验签名数** —— protocol-kit 的 `executeTransaction` 内部会在签名不足时
  补一个预验证签名骗过它自己的检查，**链上必然 revert**
- ⚠️ **阈值校验陷阱**：`createChangeThresholdTx` 基于**链上当前人数**校验，
  感知不到同一批 MultiSend 内的 pending 变更 → 报 `Threshold cannot exceed owner count`。
  正解：自行用 `ethers.Interface` 编码 `addOwnerWithThreshold` / `changeThreshold`，**逐笔提升阈值**
- ⚠️ protocol-kit 8.x 是 `getAddress()`（不是 `getSafeAddress()`）
- **MultiSend 语义**（实测）：内层 `to` = `MultiSendCallOnly`，`operation = 1`（DELEGATECALL）。
  Safe delegatecall 到它，它再 call 目标 → 目标看到 `msg.sender` = Safe，且不污染 Safe 存储 ✅

---

## 10. 踩坑清单（按代价排序）

### 🔴 一级：会造成实质性误判或损失

| # | 坑 | 教训 |
| --- | --- | --- |
| 1 | **白皮书 4.3 销毁示例算错**：增量处多乘 10，写成 165 bps（实为 61.5 bps），**高估 2.70 倍** | 对外文件里的示例数字**必须用合约公式实算一遍**，不能凭直觉。这类错误没有任何工具会报，但审计方、分析师、细心的社区成员一定有人会算 |
| 2 | **恒定乘积报价公式量纲混用**：写成 `amountIn*997/1000` 再塞进分母 → 分母一边 ×1000 一边 ÷1000，**报价偏小 1000 倍** | 正确式 `reserveOut × (amountIn × feeNum) / (reserveIn × feeDen + amountIn × feeNum)`，分子分母量纲必须一致 |
| 3 | **价格口径混用**：成交均价用 WETH/LAK、现价用 LAK/WETH → 价格冲击显示 **-100%**（实际 +6%） | **涉及两个方向的价格时，先钉死一个口径再计算**，不要边算边换 |
| 4 | **LAK 小数位写死 18**：对真实 LAK 恰好正确，换成 6 位标的后报价差 **10⁶ 倍** | 🔴 **测试数据要刻意偏离正常值**。写死 18 之所以危险，正因为在生产环境**永远正确** —— 直到有一天不是 |
| 5 | **报价方向与交易对命名相反**：页面标题 LAK/WETH，代码算的是 LAK per WETH → 显示 **-63%**，实际 LAK **升值 +172%** | 命名与数值方向必须一致，否则项目方自己都会判断错 |
| 6 | **Uniswap V2 成交量整体错位一格**：`Pair.swap()` 内部**先 emit `Sync` 再 emit `Swap`**（同区块内 Sync 的 logIndex 更小），边遍历边累积 → 成交量挂到下一根 K 线，**末笔永久丢失** | **用事件重建状态时，先确认合约内事件的 emit 顺序**，不要凭直觉假设 |
| 7 | **声称"已完成主体登记"但实际未办理**（6 处失实，含官网首页） | 不实陈述比"没做"更伤可信度。**写状态性表述前先核对事实** |
| 8 | **白皮书附录 A 挂着作废的合约地址** | 照着发行文件去链上查会发现**合约根本不存在** —— 一份附错地址的正式文件比没有文件更伤 |
| 9 | **`initWallets()` 会 await 每个钱包的 `eth_accounts`** → 某些扩展未解锁时既不返回也不抛错 → **整页链上数据卡成空白** | 任何外部调用都要加超时；**核心内容的加载不要排在非核心的探测之后** |
| 10 | **`deploy-server.sh` 会把 nginx vhost 覆盖为纯 80** → HTTPS 配置被打回原形、Full (strict) 回源 502 | 部署脚本要**只做声明的事**，别顺手重写别人的配置 |

### 🟡 二级：会浪费时间

| # | 坑 | 教训 |
| --- | --- | --- |
| 11 | **改了 `assets/**` 却没递增版本号** → 浏览器一直用旧缓存，新样式根本不生效 | 改资源必须 bump；Cloudflare 缓存同理 |
| 12 | **5 个文档页的导航改 HTML 是白改** —— 它们由 `build-whitepaper.js` 的 `NAV` 模板生成 | **改生成的页面要先找它的模板** |
| 13 | **替换文本凭记忆写 old_str** → 替换失败（记错了 `**` 加粗位置） | **替换前必须重新读取当前内容** |
| 14 | **同一消息内对同一文件发两次 `replace_in_file` 会撞写锁** | 同文件串行，不同文件并行才安全 |
| 15 | **`test/LAK.burn-params.test.js` 原先断言的是"溢出会发生"**，修好合约后这些用例反而失败 | 修缺陷时要**同步改断言方向**（从"记录缺陷"改为"断言拒绝"） |
| 16 | **测试计费逻辑时用了豁免地址** → 被短路测不到 | 构造函数把 admin 与合约自身设为豁免 |
| 17 | **测试假钱包的 `request` 写成 `async(m) => m === 'eth_accounts'`** —— EIP-1193 收的是 `{ method }` **对象**，拿对象比字符串恒为 false | 误报"实现有 bug"，白查一轮。**先怀疑测试代码，再怀疑实现** |
| 18 | **`playwright-cli` 的 `screenshot` 会重新加载页面** → 滚动后截图永远回到顶部 | 改用锚点（`#hash`）定位 |
| 19 | **`playwright-cli` 把代码包成 `() => (…)` 表达式** → 多语句带 `const` 直接语法错误 | 用 IIFE 包起来 |
| 20 | **Slither 首次运行报旧合约残留** | `npx hardhat clean && npx hardhat compile` 后再跑 |

### 🔵 三级：需要知道的事实

- **改了合约源码会立刻让"已验证"声明失真** —— 改完必须同步记录，别让它悄悄失真
- **`npx hardhat run` 的输出走 stderr**，PowerShell 会额外打 `RemoteException` 噪音，别当成脚本报错
- **PowerShell 里 `$env:X=""` 是删除变量**（会让 dotenv 重新从 `.env` 填充），要覆盖成「无」须给一个无效值
- **`npx hardhat run` 传参不便** —— 脚本用环境变量控制（`DRY=1 LAK_AMOUNT=…`）
- **BSC 的 USDT/USDC 是 18 位小数**（不是常见的 6 位），写死 6 会差 10¹² 倍
- **PancakeSwap V2 手续费 0.25%**（9975/10000），不是 Uniswap 的 0.30%

---

## 11. 待办与开放决策

### 需要资金（不是判断问题）

**BNB Chain + X Layer 实际部署**：代码侧已就绪，只差资金。

```
BNB Chain    ~0.001 BNB（gas 有余量）+ 20–50 USDT
X Layer      ~0.001 OKB（gas 有余量）+ USDT
```

部署账户 `0xe642BD6C…9225f` 在两条链上都是空的。

**建议**：**先全投 BNB Chain** —— PancakeSwap 有真实深度与用户；
X Layer 的 DEX 流动性很薄，同样的钱在那边更接近"建了但没人用"。

⚠️ **20–50 USDT 的池子，花 $8.3 就能让价格翻倍** —— 只能当"真实链上跑通流程"用，
**不要对外宣传成"已上 DEX"**。一个别人几十美元就能改的价格，宣传出去是自伤。

### 需要用户拍板

| 项 | 说明 |
| --- | --- |
| **初始价格** | 定了它，对手资金、投放 LAK 数量全部可推导。**「先定资金规模，其余都可推导」** |
| 投放多少 LAK | 配额 5,250,000 是**上限，不是"必须全投"** |
| 自己做市还是找做市商 | 行业现实：多数项目走「有意义的深度 + 做市商」组合 |
| LP 怎么处置 | 决定对外**能否**声明"LP 已锁定"（多签 ≠ 锁定） |
| 是否开启手续费 | 决定 LP 是否有收益；影响"零手续费"叙事 |
| 结算价用现价还是 TWAP | 决定操纵风险等级 |

### 已知未做

- **合约 6.3 修复尚未部署**（源码已改，Sepolia 仍是修复前版本，与仓库源码不一致）
- **账号抽象/多链前端适配**：官网仍指向 Sepolia，
  `token.js` 的 `DEPLOYED` 表、`pool.js` 的 RPC、`export-pool.js` 的链配置都需一并改
- **第三方审计**、**老挝法律意见书**、**空投规则**、**白皮书附录 D 剩余待确认项**

---

## 12. 脚本工具清单

### 合约与治理

| 脚本 | 用途 |
| --- | --- |
| `deploy.js` | 部署（`--network` 选链） |
| `verify.js` | 源码验证（Etherscan V2） |
| `roles.js` | 查角色（`TOKEN= ACCOUNT= ACTION=list`） |
| `handover-roles.js` | 角色交接给多签 |
| `create-safe.js` / `safe-owners.js` / `safe-exec.js` / `fund-safe.js` | 多签创建 / 持有人管理 / 执行 / 拨款 |
| `interact.js` | 管理参数（如 `ACTION=exempt` 设手续费豁免） |
| `airdrop.js` | 批量空投 |

### 流动性

| 脚本 | 用途 |
| --- | --- |
| `create-pool.js` | **V2** 建池（原生币路径 `addLiquidityETH` 或 ERC-20 路径 `addLiquidity`） |
| `create-pool-v3.js` | **V3** 建池（X Layer；`createPool → initialize → mint`） |
| `trade.js` | **个人手动交易**（`price` / `buy <ETH>` / `sell <LAK>`，含预演与滑点保护） |
| `simulate-swaps.js` | ⚠️ **随机批量演练**（造 K 线数据用；`amountOutMin = 0`，**不要拿它手动交易**） |
| `export-pool.js` | 构建期导出链上事件为 `data/pool-<net>.json` |
| `lib/chains.js` | **多链配置单一数据源**（router / factory / wrapped / 稳定币 / 手续费率） |

### 网站与数据

| 脚本 | 用途 |
| --- | --- |
| `build.js` | 复制 html + assets + data 到 dist，并自检死链 |
| `build-whitepaper.js` | md → html（**5 个文档页的导航与样式版本都在这里的模板里**） |
| `collect-index.js` / `collect-beatport.js` / `build-index.js` | 行业指数采集与构建 |
| `cf-dns.js` | Cloudflare DNS 运维 |
| `deploy-server.sh` / `deploy-tls.sh` | 站点部署 / HTTPS 配置 |

---

## 13. 常用命令速查

```powershell
# ── 开发 ──
npm run compile                # 编译
npm test                       # 全量测试
npm run build                  # 生成文档页 + 构建站点（regen docs → dist）
npm run trade -- buy 0.001     # 个人交易（先加 DRY=1 预演）

# ── 建池（务必先 DRY=1）──
# BNB Chain（V2）
DRY=1 LAK_AMOUNT=5000 QUOTE=USDT QUOTE_AMOUNT=50 npx hardhat run scripts/create-pool.js --network bsc
# X Layer（V3）
DRY=1 LAK_AMOUNT=2000 QUOTE=USDT QUOTE_AMOUNT=20 FEE=3000 RANGE_PCT=50 npx hardhat run scripts/create-pool-v3.js --network xlayer

# ── 池子数据导出（链上有新成交后必须跑）──
npx hardhat run scripts/export-pool.js --network sepolia
node scripts/build.js

# ── 查角色 ──
TOKEN=0xb25E69F0D1f07A4e473DAdf93Af5f9322AA5DBF6 ACCOUNT=0xe642… ACTION=list npx hardhat run scripts/roles.js --network sepolia

# ── 部署站点 ──
npm run build
tar -a -c -f lakbtc-site.zip -C dist .
scp lakbtc-site.zip scripts/deploy-server.sh ubuntu@43.160.222.208:/tmp/
ssh ubuntu@43.160.222.208 "sudo bash /tmp/deploy-server.sh"
```

> ⚠️ PowerShell 里环境变量用 `$env:XXX="..."`（不能用 bash 前缀写法）；
> **`$env:X=""` 是删除变量**，会让 dotenv 重新从 `.env` 填充。

---

## 附：本知识库的维护约定

1. **链上数值变动后**，更新第 2 节「状态总览」与第 3 节「地址总表」
2. **每次大改动后**，回来更新第 10 节「踩坑清单」—— 这是本文件最有价值的部分
3. **对外材料变更前**，先看第 6 节的三条底线
4. 新发现的坑**按代价排序插入**（一级 = 会造成实质误判或损失），不要只往末尾追加
