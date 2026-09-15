# LAK on Solana（SPL / Token-2022）

Solana 不支持 Solidity 字节码，LAK 在 Solana 上以 **SPL Token-2022** 形式发行，与 EVM 侧 1:1 映射（桥接锁定 / 铸造）。

## 参数对照

| 项 | EVM (LAK) | Solana (LAK) |
| --- | --- | --- |
| 标准 | ERC-20 + Permit | SPL Token-2022 + Metadata |
| 精度 | 18 | 9（SPL 上限，跨链桥自动换算） |
| 硬顶 | 21,000,000 | 同一硬顶，由桥合约/多签保证 |
| 权限 | AccessControl 角色 | Mint Authority / Freeze Authority |

## 方式一：命令行（推荐，最快）

```bash
# 安装 Solana CLI 与 SPL Token CLI
sh -c "$(curl -sSfL https://release.anza.xyz/stable/install)"
cargo install spl-token-cli

solana config set --url https://api.mainnet-beta.solana.com
solana-keygen new -o ~/.config/solana/lak-authority.json

# 1) 创建 Token-2022 铸造（9 位精度）
spl-token create-token --program-id TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb --decimals 9

# 2) 写入链上元数据（名称 LAK / 符号 LAK）
spl-token initialize-metadata <MINT_ADDRESS> LAK LAK https://lakbtc.com/assets/img/lak-logo.svg

# 3) 创建金库账户并铸造创世发行量（30%）
spl-token create-account <MINT_ADDRESS>
spl-token mint <MINT_ADDRESS> 6300000 <TREASURY_ATA>

# 4) 把 Mint Authority 交给多签（Squads）
spl-token authorize <MINT_ADDRESS> mint <SQUADS_MULTISIG>
```

## 方式二：Node 脚本

```bash
npm i @solana/web3.js @solana/spl-token
export SOLANA_RPC_URL=https://api.mainnet-beta.solana.com
export SOLANA_KEYPAIR=/path/to/authority.json     # 私钥数组 JSON
export SPL_DECIMALS=9
export SPL_INITIAL_SUPPLY=6300000
node chains/solana/createMint.mjs
```

脚本会输出 Mint 地址、金库 ATA 与交易签名。

## 说明

- 9 位精度是 SPL 规范上限；跨链桥在 EVM ↔ Solana 之间按 `amount / 10^9` 与 `amount * 10^9` 换算，保证总量一致。
- 建议把 **Mint Authority / Freeze Authority / Metadata Authority** 全部移交 Squads 多签，与 EVM 侧角色治理保持一致。
- 需要合规冻结能力时启用 Token-2022 的 `Permanent Delegate` 或 `Freeze Authority`，对应 EVM 侧 `COMPLIANCE_ROLE` 黑名单。
