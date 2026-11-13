# LAK

**LAK** —— 面向全球娱乐行业、电子音乐与 Club（夜店）场景的去中心化代币，品牌域名 **LAKBTC.com**。
项目主体**拟设于**老挝人民民主共和国（Lao PDR）；主体登记与税务合规属路线图第五阶段，**尚未办理**。

设计上 99% 参照三大公链与头部交易平台生态：

| 参照 | 借鉴点 | LAK 实现 |
| --- | --- | --- |
| **BTC** | 稀缺发行、恒定上限 | 硬顶 21,000,000，合约常量强制，增发超限必回滚 |
| **ETH** | ERC-20 / EIP-2612 合约标准 | 标准 ERC-20 + Permit + 暂停 + 销毁，任意 EVM 链可部署 |
| **SOL** | 低摩擦、高并发体验 | 批量分发、离线授权（免 gas approve）、单笔完成多地址结算 |
| **OKX** | 流动性通道、自托管钱包体验 | 标准 ERC-20 兼容 OKX Web3 钱包；EVM 架构可部署 OKX 生态链 |

> 技术演示与生态工具，不构成投资建议；请遵守所在司法辖区法律法规。

---

## 当前部署状态（2026-09-16）

| 项目 | 状态 |
| --- | --- |
| Sepolia 测试网合约 | `0xb25E69F0D1f07A4e473DAdf93Af5f9322AA5DBF6`（源码已验证） |
| 治理角色 | 七类角色**全部由 Gnosis Safe 多签持有**（3 持有人 / 2 签）；部署者权限已全部撤销 |
| 代币持仓 | 创世 6,300,000 LAK **全额由多签持有** |
| 流动性池 | Uniswap V2 · LAK/WETH `0xa948CE83ca05DdED1A1Ad2027c7C5a3eD3b910C2`（测试网演练用，不构成定价） |
| 主网 | ❌ 未部署。前置以**白皮书第 10 节路线图**为准：第二阶段（主网发行与流动性）的前置是「合约自查已完成」，第三方审计属**第四阶段**（前置为主网稳定运行）。⚠️ 本行原写作「前置：第三方合约审计」，与白皮书互为矛盾，已于 2026-09-17 修正 |
| 网站 | [lakbtc.com](https://lakbtc.com) —— 白皮书（中英）、流动性池 K 线、行业指数方法论与数据 |

---

## 一、合约能力（对应需求）

| 需求 | 实现 | 位置 |
| --- | --- | --- |
| 标准 ERC-20 | `transfer` / `approve` / `transferFrom` / `allowance` / `balanceOf` | `ERC20` |
| EIP-2612 Permit | `permit(owner, spender, value, deadline, v, r, s)`，离线签名授权 | `ERC20Permit` |
| 可增发 + 21,000,000 硬顶 | `mint(to, amount)`，超限回滚 `ExceedsMaxSupply` | `MINTER_ROLE` |
| 可销毁（通缩） | `burn(amount)` 持有人自毁；`burnFromAccount` 行情回收销毁；转账时按 `currentBurnBps()` 自动销毁 | `BURNER_ROLE` |
| 行情联动销毁策略 | `setIndustryIndex(娱乐指数, 电子音乐指数)` + `setBurnPolicy(...)`，销毁率 = 基础值 + 加权偏离 × 敏感度，封顶 5% | `ORACLE_ROLE` / `BURNER_ROLE` |
| 紧急暂停 | `pause()` / `unpause()` | `PAUSER_ROLE` |
| 地址黑名单 | `setBlocked(account, bool)`，冻结转出/转入/增发 | `COMPLIANCE_ROLE` |
| 可配置手续费（默认 0，上限 5%） | `setFeeBps` / `setFeeRecipient` / `setFeeExempt` | `FEE_ROLE` |
| 批量转账（空投） | `batchTransfer(recipients[], amounts[])` | 任意持币人 |
| 权限管理 | OpenZeppelin `AccessControl` 七类角色，可移交多签 | — |
| 事件日志 | `FeeUpdated` / `AddressBlocked` / `IndustryIndexUpdated` / `BurnPolicyUpdated` / `BurnFromAccount` / `TokensRescued` … | — |
| 重入 / 溢出防护 | `ReentrancyGuard`（批量转账、资产救援）+ Solidity 0.8.24 内建溢出检查 + 费率/销毁率链上封顶 + `SafeERC20` | — |

### 转账结算顺序（`_update` 唯一入口）

```
黑名单校验 → 行情销毁（burnAmount，进入 0 地址，总供应下降）
          → 手续费（feeAmount，按销毁后余额计算）→ 净额到账
```

铸造 / 销毁 / 豁免地址 / 零费率场景不产生销毁与手续费。

---

## 二、代币参数

| 项目 | 值 |
| --- | --- |
| 名称 / 符号 | LAK / LAK |
| 精度 | 18 |
| 硬顶 | 21,000,000 LAK |
| 创世发行 | 6,300,000（30%，可用 `INITIAL_SUPPLY` 调整） |
| 转账手续费 | 默认 0，上限 5% |
| 销毁率 | 默认 0，上限 5%，随行业指数动态调整 |

分配：

| 用途 | 比例 | 数量 |
| --- | --- | --- |
| 生态与演出激励 | 35% | 7,350,000 |
| 流动性 | 25% | 5,250,000 |
| Club 与场地方 | 15% | 3,150,000 |
| 团队（4 年线性解锁） | 15% | 3,150,000 |
| 国库与空投 | 10% | 2,100,000 |

## 三、角色权限矩阵

| 角色 | 职责 | 建议持有者 |
| --- | --- | --- |
| `DEFAULT_ADMIN_ROLE` | 角色管理、资产救援 | Gnosis Safe 多签 |
| `MINTER_ROLE` | 增发（受硬顶限制） | 金库多签 |
| `BURNER_ROLE` | 销毁策略、回收销毁 | 经济模型委员会 |
| `PAUSER_ROLE` | 紧急暂停 | 多签（应急响应；建议与治理多签分离） |
| `COMPLIANCE_ROLE` | 黑名单冻结 | 合规负责人 |
| `FEE_ROLE` | 手续费与豁免名单 | 运营多签 |
| `ORACLE_ROLE` | 上报行业景气指数 | 行情预言机 / 数据方 |

```bash
# 查询地址角色
TOKEN=0x... ACTION=list ACCOUNT=0x... npx hardhat run scripts/roles.js --network sepolia
# 授权 / 撤销
TOKEN=0x... ACTION=grant ROLE=MINTER_ROLE ACCOUNT=0x... npx hardhat run scripts/roles.js --network sepolia
```

## 四、目录结构

```
contracts/LAK.sol              # 主合约（ERC-20 + Permit + 角色治理 + 行情销毁）
test/LAK.test.js               # 22 项核心单元测试
test/LAK.edge.test.js          # 20 项边界与防御分支测试
test/LAK.burn-params.test.js   #  9 项行情销毁参数边界（含治理参数溢出实证）
scripts/
  deploy.js                    # 部署（支持多签交接）
  verify.js                    # 区块浏览器源码验证
  interact.js                  # 查询/转账/增发/销毁/指数/策略/费率
  roles.js                     # 角色授权与撤销
  airdrop.js                   # 批量空投
chains/
  solana/                      # SPL Token-2022 发行（CLI + Node 脚本）
  bitcoin/                     # BRC-20 铭文（deploy / mint JSON）
assets/
  img/lak-logo.svg             # 现行官方标志（几何菱形）。尺寸稿在 assets/brand/ 与 listing-assets/
  css/  js/kline.js            # 官网样式；池页 K 线
index.html  pool.html  en/     # 中英官网（与线上页面一致）
listing-assets/                # CoinGecko / BscScan / 钱包上架素材
docs/CHANGES-v2.md             # 官网 v2 变更说明（不部署）
```

## 五、快速开始

```bash
npm install
copy .env.example .env     # 填 PRIVATE_KEY 与 RPC（macOS/Linux: cp）
npm run compile
npm test                   # 51 passing（语句覆盖 100% / 分支 96.74%）
```

本地链：

```bash
npm run node               # 另开终端，http://127.0.0.1:8545
npm run deploy:local
```

### 官网（与 https://lakbtc.com 同步）

官网在仓库根目录，没有单独的 `frontend/` 目录。线上文件放在 `/var/www/lakbtc.com`，由 nginx 直接提供。`scripts/deploy-server.sh` 把 `dist/` 解到该目录并 reload nginx，不改 vhost（vhost 与 TLS 仍由 `scripts/deploy-tls.sh` 管理）。

| 路径 | 说明 |
| --- | --- |
| 根目录 12 个 HTML（含 `en/`） | 与线上一致的页面：首页、池、购买、白皮书、合约审查、行业指数、咨询 |
| `assets/` | 样式、脚本、K 线（`assets/js/kline.js`）、官方标志 |
| `data/index-latest.json`、`data/pool-bsc.json`、`data/snapshot/` | 站点数据 |
| `robots.txt`、`sitemap.xml`、`favicon.ico`、`apple-touch-icon.png` | 部署到网站根 |
| `docs/CHANGES-v2.md` | v2 变更说明，不部署 |
| `_headers` | 响应头草稿，nginx 部署不包含 |
| `listing-assets/` | CoinGecko、BscScan、Trust Wallet、DexScreener 等上架素材（`logo.svg`、各尺寸 PNG、`info.json`、文案）。与 `assets/brand/`、`assets/img/` 是同一套标志 |

```bash
npm run build              # 按线上清单打包到 dist/，不改写 HTML
```

`data/airdrop.example.csv`、Beatport 原始榜、`data/pool-sepolia.json` 留给合约与采集脚本，不打进站点包。

已发布的 HTML 就是源文件。`npm run build:docs` 仍会用旧模板覆盖白皮书等页面，不要用来更新线上站点。

### 部署到服务器

```bash
npm run build
tar -a -c -f site.zip -C dist .
scp site.zip scripts/deploy-server.sh <user>@<host>:/tmp/
ssh <user>@<host> "sudo bash /tmp/deploy-server.sh"
```

## 六、部署上链（EVM）

内置网络：`ethereum`、`sepolia`、`holesky`、`bsc`、`bscTestnet`、`polygon`、`base`、`arbitrum`、`localhost`。

```bash
npm run deploy:sepolia     # 以太坊测试网
npm run verify:sepolia     # 需 ETHERSCAN_API_KEY
npm run deploy:eth         # 主网
npx hardhat run scripts/deploy.js --network bsc
npx hardhat run scripts/deploy.js --network base
```

多签交接（强烈建议主网执行）：

```bash
MULTISIG=0xSafe... RENOUNCE=true npm run deploy:eth
```

## 七、部署后运营

```bash
# 链上信息
TOKEN=0x... npx hardhat run scripts/interact.js --network sepolia

# 开启 1% 手续费并指定金库
TOKEN=0x... ACTION=fee FEE=100 FEETO=0xTreasury npx hardhat run scripts/interact.js --network sepolia

# 上报行业指数（娱乐 1.15 / 电子音乐 1.08，1.0 为基准）
TOKEN=0x... ACTION=index ENT=1.15 MUSIC=1.08 npx hardhat run scripts/interact.js --network sepolia

# 设置销毁策略：基础 50bps，敏感度 100，上限 500bps，音乐权重 50%，启用联动
TOKEN=0x... ACTION=policy BASE=50 SENS=100 MAXBURN=500 WEIGHT=5000 AUTO=true \
  npx hardhat run scripts/interact.js --network sepolia

# 按行情回收销毁
TOKEN=0x... ACTION=burn TO=0x... AMOUNT=10000 npx hardhat run scripts/interact.js --network sepolia

# 空投 / 演出分成
cp data/airdrop.example.csv data/airdrop.csv
npm run airdrop:sepolia
```

## 八、Solana 与 Bitcoin

- **Solana**：`chains/solana/README.md` —— SPL Token-2022，9 位精度（SPL 上限），CLI 与 `npm run solana:mint` 两种发行方式，权限建议移交 Squads 多签。
- **Bitcoin**：`chains/bitcoin/README.md` —— BRC-20 铭文，`lak-deploy.json`（max 21000000）与 `lak-mint.json`，通过 UniSat / OKX 等钱包铭刻。
- **跨链**：采用「锁定 + 铸造 / 销毁 + 解锁」，保证三链总流通量恒定不超过硬顶。

## 九、上架 DEX

1. 部署后建立 `WETH/LAK`（或 `USDT/LAK`）交易对并注入初始流动性；
2. 对流动性池执行 `setFeeExempt(pair, true)`，避免做市磨损；
3. 需要交易税时 `setFeeBps(100)`（1%）并将 `feeRecipient` 指向金库；
4. 在 Uniswap / PancakeSwap 界面导入合约地址即可交易。

## 十、合规

- 项目主体**拟设于**老挝人民民主共和国（Lao PDR）；**主体登记与税务合规流程尚待办理**（属路线图第五阶段）；
- 在取得法律意见书之前，项目**不进行任何形式的公众募集、销售或预售**，也**不提交 CEX 上币申请**；
- 不提供任何 LAK 与法币之间的兑换服务；
- 合约提供暂停（`pause`）与冻结（`setBlocked`）能力，以响应监管要求与司法协助请求；
- LAK 为生态实用型代币，**不代表股权、收益权，也不构成任何投资回报或价格承诺**。

> 详见白皮书第 11 节与 `ISSUANCE-STRUCTURE.md`。本仓库为技术文档，不构成法律意见。

## 十一、许可证

MIT

## License

This project is released under the [MIT License](LICENSE).
