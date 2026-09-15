# LAK on Bitcoin（BRC-20 / Runes）

比特币主链没有智能合约虚拟机，LAK 在 BTC 侧以 **BRC-20（Ordinals 铭文）** 形式发行，
并通过跨链桥映射为 EVM / Solana 上的可交易余额，总量与 21,000,000 硬顶保持一致。

## 1. 部署铭文（deploy）

使用 `chains/bitcoin/lak-deploy.json` 作为铭文内容：

```json
{"p":"brc-20","op":"deploy","tick":"LAK","max":"21000000","lim":"1000"}
```

- `tick`：LAK（BRC-20 为 4 字母，与本品牌缩写一致）
- `max`：21,000,000，与 EVM 侧硬顶一致
- `lim`：单次铸造上限 1000

操作步骤（UniSat / Ordinals Wallet / OKX Wallet）：

1. 钱包切换到 Bitcoin 主网，准备铭刻用的 BTC；
2. 选择「铭刻 / Inscribe」→ 上传 `lak-deploy.json`（类型选择 `text/plain;charset=utf-8`）；
3. 支付矿工费并确认，待铭文上链后 LAK 即完成部署（以首个 deploy 铭文为准）。

## 2. 铸造铭文（mint）

```json
{"p":"brc-20","op":"mint","tick":"LAK","amt":"1000"}
```

## 3. 转账铭文（transfer）

```json
{"p":"brc-20","op":"transfer","tick":"LAK","amt":"100"}
```

transfer 铭文需先铭刻、再发送到接收地址，接收方花费该铭文即完成余额转移。

## 4. 与 EVM / Solana 的互通

| 侧 | 形态 | 说明 |
| --- | --- | --- |
| Bitcoin | BRC-20 铭文 LAK | 原生发行，总量 21,000,000 |
| EVM | ERC-20 LAK | 桥合约锁定 BTC 侧后可释放 |
| Solana | SPL Token-2022 LAK | 同硬顶，9 位精度 |

推荐采用「锁定 + 铸造 / 销毁 + 解锁」模型：BTC 侧余额锁入多签托管地址后，
由桥在目标链铸造等量 LAK；反向则销毁目标链 LAK 并解锁 BTC 侧余额，确保总流通量恒定。

## 风险提示

- BRC-20 依赖索引器共识，务必使用主流索引器（UniSat / OKX）核对余额；
- Runes 协议为可选替代方案，若后续迁移需先停止 BRC-20 铸造；
- 跨链桥为高价值攻击目标，上线前必须完成审计并设置铸造速率上限。
