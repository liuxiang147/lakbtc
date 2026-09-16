# LAK Whitepaper

**A decentralized utility token for the global entertainment, electronic music and club ecosystem**

| Item | Detail |
| --- | --- |
| Token name | LAK |
| Symbol | LAK |
| Brand domain | LAKBTC.com |
| Standards | ERC-20 + EIP-2612 Permit (all EVM chains); SPL Token-2022 (Solana); BRC-20 (Bitcoin) |
| Fixed hard cap | 21,000,000 LAK |
| Document version | v1.0 Draft |
| Last updated | September 2026 |

> **Disclaimer**: This document is provided for technical and ecosystem description purposes only. It does not constitute investment advice, an offer of securities, a promise of returns, or legal advice. LAK is an ecosystem utility token; it does not represent equity, dividend rights, or any form of investment return. Participants must assess risks independently and comply with the laws and regulations of their own jurisdiction. Appendix D lists the items that must be finalised by the project team and professional advisors.

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Industry Background and Problems](#2-industry-background-and-problems)
3. [The LAK Solution](#3-the-lak-solution)
4. [Tokenomics](#4-tokenomics)
5. [Technical Architecture](#5-technical-architecture)
6. [Multi-Chain Issuance Matrix](#6-multi-chain-issuance-matrix)
7. [Ecosystem Use Cases](#7-ecosystem-use-cases)
8. [Governance and Permission Model](#8-governance-and-permission-model)
9. [Security and Audit](#9-security-and-audit)
10. [Roadmap](#10-roadmap)
11. [Compliance and Risk Disclosure](#11-compliance-and-risk-disclosure)
12. [Appendices](#12-appendices)

---

## 1. Executive Summary

**LAK** is a decentralized utility token built for the global entertainment industry, the electronic music sector, and club venues. Its design draws on the proven practices of three major public blockchains and a leading exchange ecosystem:

| Reference | Core idea borrowed | LAK implementation |
| --- | --- | --- |
| **Bitcoin** | Scarce issuance, fixed ceiling | Hard cap of 21,000,000 LAK enforced as a contract constant; any mint that would exceed the cap reverts on-chain |
| **Ethereum** | Standardisation and composability | ERC-20 + EIP-2612 Permit; deployable on any EVM-compatible chain and natively interoperable with mainstream wallets, exchanges and DeFi protocols |
| **Solana** | Low-friction, high-throughput experience | Batch distribution (hundreds of recipients settled in a single transaction) and offline authorisation, sharply reducing friction for frequent small payments |
| **OKX** | Exchange-grade liquidity rails and a self-custody wallet experience | Standard ERC-20 can be added to the OKX Web3 Wallet directly; the EVM-compatible architecture leaves room for deployment on OKX ecosystem chains (e.g. X Layer) |

LAK does not aim to be another general-purpose blockchain. It aims to provide the entertainment industry with a **settlement, incentive and audit layer** — so that ticketing, music royalties, club memberships, fan tipping and venue settlement all run on one shared on-chain standard.

**Key characteristics at a glance**

- **Fixed hard cap** — The 21,000,000 ceiling is a contract constant; any mint exceeding it reverts
- **Market-linked deflation** — The burn rate is tied to entertainment and electronic music industry indices: the hotter the industry, the stronger the burn, capped at 5%
- **Zero fee by default** — Transfer fee defaults to 0, can be enabled by governance, capped at 5%
- **Seven-role permission governance** — Built on OpenZeppelin `AccessControl`; every role can be handed over to a multisig wallet
- **Three chains in parallel** — EVM, Solana SPL and Bitcoin BRC-20, with a lock/mint mechanism keeping total circulating supply constant
- **Open source and verifiable** — Contracts are deployed with source code verified on a public block explorer; anyone can audit them independently

---

## 2. Industry Background and Problems

The global entertainment and electronic music industry is vast, yet value transfer still suffers from well-known frictions:

### 2.1 Long settlement cycles and many intermediaries

Revenue from a music festival typically flows through organiser → promoter → artist agency → artist → venue. Cross-border settlement can take weeks, and every layer adds fees and foreign-exchange losses.

### 2.2 Opaque royalty distribution

Streaming and performance royalties for electronic music artists depend on centralised collecting societies. Creators cannot readily verify the origin and calculation of each payment in real time.

### 2.3 No programmable relationship between clubs and audiences

Club membership programmes are typically siloed per venue, and membership benefits cannot circulate across venues. Fan support (tipping, cheer campaigns) also lacks a cumulative, verifiable record.

### 2.4 High barriers in cross-border payments

Entertainment is inherently cross-border — touring, international collaborations, overseas fans — yet traditional payment rails are poorly suited to small, high-frequency flows.

### 2.5 Existing token designs misaligned with entertainment use cases

Many tokens in the market either lack stable settlement capability or leave compliance and risk controls unaddressed, making them hard to integrate with real commercial scenarios that require KYC/AML and regulatory responsiveness.

---

## 3. The LAK Solution

LAK addresses these issues through a three-layer structure: standard contracts, multi-chain issuance, and scenario-specific distribution tools.

```
┌─────────────────────────────────────────────────────┐
│  Application : ticketing / royalties / membership /  │
│                tipping / venue settlement            │
├─────────────────────────────────────────────────────┤
│  Tooling     : batch distribution · Permit offline   │
│                authorisation · wallet integration    │
├─────────────────────────────────────────────────────┤
│  Contracts   : ERC-20 + Permit + Pausable +          │
│                blocklist + market-linked burn        │
├─────────────────────────────────────────────────────┤
│  Issuance    : all EVM chains · Solana SPL · BRC-20  │
└─────────────────────────────────────────────────────┘
```

**How the design maps to industry problems:**

| Industry problem | LAK response |
| --- | --- |
| Many settlement layers, long cycles | `batchTransfer` settles many recipients in one transaction; performance splits arrive in real time |
| Opaque royalties | Every distribution leaves an on-chain trace; amounts, addresses and timestamps are publicly verifiable |
| Siloed membership benefits | Holding the token *is* the membership credential; a single address can carry benefits across venues and cities |
| High friction on small payments | EIP-2612 Permit removes the separate gas-paying approve step, and the fee defaults to zero |
| Compliance requirements | Built-in `pause` (emergency stop) and `setBlocked` (address freeze) capabilities that support KYC/AML procedures |

---

## 4. Tokenomics

### 4.1 Base parameters

| Parameter | Value | Notes |
| --- | --- | --- |
| Name / Symbol | LAK / LAK | — |
| Decimals | 18 | Consistent with the ETH ecosystem |
| Hard cap (MAX_SUPPLY) | 21,000,000 LAK | Contract constant, immutable |
| Genesis supply | 6,300,000 LAK (30%) | Minted at deployment; the remainder is released by governance over time |
| Transfer fee | Default 0, max 5% | Configured by `FEE_ROLE` |
| Burn rate | Default 0, max 5% | Configured by `BURNER_ROLE`, may adjust automatically with market indices |

### 4.2 Allocation

| Purpose | Share | Amount (LAK) | Notes |
| --- | --- | --- | --- |
| Ecosystem and performance incentives | 35% | 7,350,000 | Festival, DJ and fan-mission rewards |
| Liquidity | 25% | 5,250,000 | DEX / CEX market making; ensures tradability |
| Clubs and venues | 15% | 3,150,000 | Club membership programmes and ticketing settlement |
| Team | 15% | 3,150,000 | Linear vesting over 4 years |
| Treasury and airdrop | 10% | 2,100,000 | Multisig custody + early-user airdrop |

> The allocation sums to 100% of the 21,000,000 hard cap. Everything beyond the 30% genesis supply is released from the treasury multisig according to the roadmap, and every release leaves an on-chain record.

### 4.3 Market-linked burn mechanism

LAK's deflation model is not a fixed rule; it is tied to the health of the entertainment industry:

```
burnRate = baseBurnBps + weightedIndexDeviation × burnSensitivity      (capped at 5%)
weightedIndexDeviation = entDeviation × (1 − musicWeight) + musicDeviation × musicWeight
indexDeviation = max(0, (industryIndex − target) / target)
```

- **Index source**: reported by `ORACLE_ROLE`; a value of `1e18` represents the baseline 1.0
- **Default weighting**: electronic music / club index 50%, broader entertainment index 50%
- **Hard cap**: regardless of index movement, the burn rate can never exceed `maxBurnBps` (≤5%)
- **Trigger conditions**: applies only to actual transfers; minting, burning, fee-exempt addresses and zero-fee scenarios do not incur burns

**Worked example**: with an entertainment index of 1.15 (+15%) and a music index of 1.08 (+8%), a 50% music weighting yields a weighted deviation of roughly 11.5%. With sensitivity set to 100 (1% deviation → 1 basis point), a base burn of 50 bps plus roughly 115 bps of increment produces a final burn rate of about 165 bps (1.65%).

### 4.4 Fee model

- **Zero fee by default**, suited to everyday payments and performance settlement
- Can be enabled by `FEE_ROLE` when needed, capped at 5%; fees accrue to `feeRecipient` (recommended: the treasury multisig)
- Fee-exemption list: liquidity pools, treasury and club settlement accounts can be exempted to avoid market-making drag and internal transfer leakage
- **Calculation order**: burn is deducted first, the fee is computed on the post-burn amount, and the net amount is credited last — so the amount a user actually receives is transparent and predictable

### 4.5 Transfer settlement flow

```
Transfer request
   │
   ├─ ① Blocklist check (sender / recipient) ── revert if matched
   │
   ├─ ② Market-linked burn: value × currentBurnBps()  → to address(0), total supply falls
   │
   ├─ ③ Fee: (value − burn) × feeBps  → to feeRecipient
   │
   └─ ④ Net credit: value − burn − fee
```

---

## 5. Technical Architecture

### 5.1 Contract composition

The LAK contract is built on OpenZeppelin Contracts v5.0.2 and composes the following standard modules:

| Module | Purpose |
| --- | --- |
| `ERC20` | Standard transfers, approvals, balance queries |
| `ERC20Permit` | EIP-2612 off-chain signed approvals (gasless approve) |
| `ERC20Burnable` | Holder-initiated burning |
| `ERC20Pausable` | Emergency halt of all transfers |
| `AccessControl` | Seven-role permission governance |
| `ReentrancyGuard` | Reentrancy protection (batch transfer, token rescue) |
| `SafeERC20` | Safe external token calls (token rescue) |

**Compiler settings**: Solidity `0.8.24`, optimiser enabled (runs = 200), EVM version `paris`.

### 5.2 Core capabilities

| Capability | Function | Role |
| --- | --- | --- |
| Mint (capped by hard limit) | `mint(to, amount)` | `MINTER_ROLE` |
| Buy-back / recovery burn | `burnFromAccount(account, amount)` | `BURNER_ROLE` |
| Emergency pause / resume | `pause()` / `unpause()` | `PAUSER_ROLE` |
| Address freeze | `setBlocked(account, bool)` | `COMPLIANCE_ROLE` |
| Fee configuration | `setFeeBps` / `setFeeRecipient` / `setFeeExempt` | `FEE_ROLE` |
| Industry index reporting | `setIndustryIndex(entertainment, music)` | `ORACLE_ROLE` |
| Burn policy configuration | `setBurnPolicy(base, sensitivity, max, weight, enabled)` | `BURNER_ROLE` |
| Batch distribution | `batchTransfer(recipients[], amounts[])` | Any holder |
| Token rescue | `rescueToken(token, to, amount)` | `DEFAULT_ADMIN_ROLE` |

### 5.3 Security design highlights

**On-chain hard limits, not trust**

- The hard cap `MAX_SUPPLY`, fee ceiling `MAX_FEE_BPS` and burn ceiling `MAX_BURN_BPS` are all contract constants
- Any operation exceeding a limit reverts at the contract level, rather than relying on governance self-restraint
- `setBurnPolicy` adds further checks: base burn cannot exceed the ceiling, and the weight cannot exceed 100%

**A single settlement entry point**

All balance changes converge on the `_update` hook (the unified entry point in OpenZeppelin v5), guaranteeing that the ordering of blocklist checks, burning and fee charging is identical across **every** transfer path — there is no bypass channel.

**External call safety**

The token rescue function is only permitted to operate on ERC-20 tokens **other than LAK itself** (an explicit `token != address(this)` check), eliminating any possibility of an administrator draining the native token through the rescue path; it also uses `SafeERC20` and `nonReentrant`.

**Complete event logging**

Events such as `FeeUpdated`, `AddressBlocked`, `IndustryIndexUpdated`, `BurnPolicyUpdated`, `BurnFromAccount` and `TokensRescued` cover every governance action and can be tracked in real time by block explorers and third-party monitoring.

**Test coverage**

The project includes **42 unit tests** covering issuance, burning, fees, blocklisting, pausing, market-linked burn policy, batch transfer, permission boundaries and defensive branches, with **100% statement coverage and 96.74% branch coverage**. **Passing tests are not a security guarantee** — a third-party audit is required before mainnet issuance (see Section 9).

---

## 6. Multi-Chain Issuance Matrix

LAK follows a "one economic model, three technical routes" strategy:

| Chain | Technical approach | Decimals | Supply cap | Status |
| --- | --- | --- | --- | --- |
| **All EVM chains** | ERC-20 + Permit contract | 18 | 21,000,000 | Deployed on testnet (Sepolia) with verified source |
| **Solana** | SPL Token-2022 | 9 | 21,000,000 | Issuance tooling and documentation ready |
| **Bitcoin** | BRC-20 inscription | 18 (BRC-20 spec) | 21,000,000 | Inscription JSON prepared |

**Cross-chain consistency principle**

A **lock — mint / burn — unlock** mechanism links the three chains:

- When tokens are locked on the native chain (EVM), an equal amount is minted on the target chain
- When tokens are burned on the target chain, an equal amount is unlocked on the native chain
- At any moment, the **sum of circulating supply across all three chains never exceeds the 21,000,000 hard cap**

> The bridge contracts and their verification mechanisms require an independent audit before launch. This is the highest-risk component of the entire design.

---

## 7. Ecosystem Use Cases

### 7.1 Ticketing and NFT tickets

Concert tickets become on-chain assets with identity binding, transferability and secondary-market royalty flow-back. Organisers can distribute benefits or process refunds to thousands of ticket holders in a single `batchTransfer` call.

### 7.2 Royalty distribution for electronic music artists

Streaming and performance revenue is distributed automatically according to pre-set on-chain shares. Creators can query the source address and amount of every payment in real time, and the distribution rules are publicly verifiable.

### 7.3 Club membership programmes

Token holdings map directly to benefits such as table reservations, beverage discounts and priority access to events. Because the membership credential is an on-chain address, benefits can circulate across venues and cities, forming an alliance-style membership network.

### 7.4 Fan tipping and support

EIP-2612 Permit lets small tips skip the separate approve transaction — one signature completes the authorisation. Combined with a default zero fee, this substantially lowers the cost of high-frequency micro-payments.

### 7.5 Performance and venue settlement

Revenue splits among organisers, venues, artists and suppliers can be settled in a single batch transfer, with the on-chain record serving as the settlement receipt.

### 7.6 Settlement and pricing

Commercial settlement within the ecosystem follows a **priced in USD, settled in LAK** model — prices are anchored to the US dollar while payment is made in LAK, combining familiar fiat pricing with the efficiency of on-chain settlement.

**Core mechanism: settlement discount**

Ecosystem merchants price in **USD**; when a user chooses to pay in LAK, the merchant may apply an **ecosystem discount**. The discount rate is set, published and adjusted by each merchant at its own discretion.

| Element | Approach |
| --- | --- |
| **Unit of account** | USD — merchant menus, ticket prices and revenue-share contracts are all denominated in USD |
| **Settlement asset** | LAK |
| **Discount rate** | Set and published by each merchant; the current ecosystem suggested standard is 50% of the USD list price |
| **Secondary-market reference** | Where a market-based conversion is required, it is calculated at the market reference price read from the on-chain oracle at settlement time (the contract already provides `ORACLE_ROLE` and industry-index reporting) |
| **Fiat on-ramp** | Denominated in USD; the fiat channel will open only after the relevant local payment / money-services licence is obtained |

**Worked examples** (at the suggested ecosystem discount)

| Scenario | USD list price | LAK settlement | On-chain handling |
| --- | --- | --- | --- |
| Festival ticket | 100 USD | 50 LAK | Settled at purchase; resale royalties flow back automatically |
| Club table spend | 500 USD | 250 LAK | Instant settlement; venue and artist splits paid automatically |
| Fan micro-tip | 10 USD | 5 LAK | One Permit signature, zero fee |

> **Settlement principles and qualifications**
>
> 1. **The discount is a commercial pricing decision by the merchant, not a statement by the project about the price of LAK.** Rates are set voluntarily by each merchant, may be changed at any time, and are not required to be consistent across merchants.
> 2. The ecosystem **does not provide any exchange service between LAK and any fiat currency**, and the project assumes no redemption, principal-protection, buy-back or fixed-exchange obligation of any kind.
> 3. The market price of LAK is determined by public supply and demand and may differ from any merchant's settlement discount standard. No one should make an investment decision based on a merchant's settlement discount.
> 4. Where a market-based conversion is required, it follows the market reference price read from the on-chain oracle, not any fixed value.

---

## 8. Governance and Permission Model

### 8.1 Seven-role permission matrix

| Role | Responsibility | Recommended holder |
| --- | --- | --- |
| `DEFAULT_ADMIN_ROLE` | Role management, asset rescue | Gnosis Safe multisig (≥2/3) |
| `MINTER_ROLE` | Minting (capped by hard limit) | Treasury multisig + timelock |
| `BURNER_ROLE` | Burn policy and recovery burns | Economics committee |
| `PAUSER_ROLE` | Emergency pause | Security-response multisig (may include a hot wallet) |
| `COMPLIANCE_ROLE` | Blocklist freezing | Compliance officer |
| `FEE_ROLE` | Fees and exemption list | Operations multisig |
| `ORACLE_ROLE` | Industry index reporting | Market data oracle / data partner |

### 8.2 Principles of permission handover

- **Hand over at deployment** — On mainnet, the `MULTISIG` parameter grants all roles to the multisig wallet and revokes the deployer's permissions directly
- **Least privilege** — Each role goes only to the holders that genuinely need it; avoid a single point of control over all capabilities
- **Auditable** — Every grant and revoke emits an on-chain event
- **Revocable** — `DEFAULT_ADMIN_ROLE` can revoke any role at any time
- **Delayed effect** — Changes to critical parameters are subject to the on-chain governance timelock and take effect only after a **48-hour** queue (see 8.4)

> The project has completed a full governance drill on testnet: create a multisig → grant all seven roles → have the multisig batch-revoke the deployer's permissions → confirm the deployer's calls are rejected by the contract → expand the multisig to **3 holders / threshold 2** → deploy the governance timelock (48 hours) → hand **six roles** to the timelock while keeping `PAUSER_ROLE` on the multisig → verify the multisig execution path (including signature collection and threshold validation).

### 8.3 Governance evolution

| Stage | Governance form | Status |
| --- | --- | --- |
| Launch | Core-team multisig (3–5 holders, threshold 2/3) | ✅ Completed on testnet (3 holders / threshold 2) |
| Growth | Multisig + timelock on critical parameters (minting, fee changes take effect after a delay) | ✅ In place (see 8.4) |
| Maturity | A separate security-response multisig holds `PAUSER_ROLE`; community representatives join the multisig; major changes go through community discussion | Planned |

### 8.4 Governance timelock and permission exception

To reduce the risk of governance powers being misused, the project has introduced an on-chain **governance timelock** (built on OpenZeppelin `TimelockController` with **no custom logic added**). Changes to critical parameters must be proposed by the multisig and remain publicly queued on-chain for **48 hours** before they can be executed:

| Permission subject to the timelock | Queue time before effect |
| --- | --- |
| `MINTER_ROLE` — minting | 48 hours |
| `BURNER_ROLE` — burn policy and recovery burns | 48 hours |
| `FEE_ROLE` — fees and exemption list | 48 hours |
| `COMPLIANCE_ROLE` — address freezing | 48 hours |
| `ORACLE_ROLE` — industry index reporting | 48 hours |
| `DEFAULT_ADMIN_ROLE` — role grants and revocations | 48 hours |

Once a proposal enters the queue, its **full payload becomes publicly visible**, and anyone can inspect the execution time and calldata on a block explorer. The community therefore has ample time to evaluate, discuss and react.

The timelock is **self-administered**: its administrative role belongs to the timelock contract itself, and the deployer retains no privilege. Even changing the delay length must go through the full 48-hour process.

#### Deliberate exception: `PAUSER_ROLE` is not subject to the timelock

**The emergency pause permission is held by the multisig with immediate effect and does not pass through the timelock.** This is a deliberate, considered design choice, for the following reasons:

1. **Low risk profile** — A pause **cannot transfer, mint or burn any asset**; it can only halt all transfers (a recoverable service interruption). Its potential harm is materially lower than permissions that can directly dispose of assets, such as minting, fees and burn rate;
2. **Fully transparent** — On-chain `Paused` / `Unpaused` events are publicly queryable, so any pause is immediately visible;
3. **Reversible** — Calling `unpause` restores the previous state;
4. **Operationally necessary** — Security incidents are often completed within minutes; if pausing also required a 48-hour wait, emergency response would be effectively useless.

> **Technical note on why this cannot be split**: in the LAK contract `pause()` and `unpause()` share the same `PAUSER_ROLE`, so a partial split ("instant pause, timelocked resume") is not possible — the choice is all or nothing. The project chooses to keep immediate response capability and to **disclose this exception proactively** rather than conceal it. Readers should be aware that this is a genuine, but explicitly documented, concentration of permission.
>
> **Long-term plan**: establish a **separate security-response multisig** holding `PAUSER_ROLE` alone, independent of the governance multisig. Then even if the governance multisig misbehaves it cannot pause the network instantly, while the security multisig — even if fully compromised — **can only pause, never move any asset**.

---

## 9. Security and Audit

### 9.1 Measures already in place

| Measure | Status |
| --- | --- |
| Built on OpenZeppelin v5.0.2 standard library | ✅ |
| On-chain enforced parameter ceilings (cap / fee / burn) | ✅ |
| Reentrancy protection (`ReentrancyGuard`) | ✅ |
| Overflow protection (built into Solidity 0.8.24) | ✅ |
| External call safety (`SafeERC20` + native token rescue prohibited) | ✅ |
| Permissions separated into seven roles | ✅ |
| Unit tests (**42 cases**) | ✅ |
| Test coverage — statements/functions/lines **100%**, branches **96.74%** | ✅ |
| Static analysis — Solhint **0 errors**; Slither findings confined to standard-library code | ✅ |
| Testnet deployment with verified source code | ✅ |
| Multisig permission-handover drill (3 holders / threshold 2, with signature collection and threshold validation) | ✅ |
| Governance timelock — six roles take effect only after a 48-hour delay | ✅ |
| Governance flow drill: propose → queue → expire → execute → cancel, including rejection boundaries (unauthorised / premature / duplicate execution) | ✅ |

### 9.2 Outstanding

| Measure | Notes |
| --- | --- |
| **Third-party security audit** | A prerequisite for mainnet issuance; an independent firm issues the audit report |
| **Formal verification** | Mathematical proof of core logic such as burn and fee calculations (optional, budget-dependent) |
| **Bug bounty programme** | Opened after launch to incentivise white-hat discovery |
| **Bridge audit** | Independent audit of the cross-chain component (if enabled) |

> The project has completed a **self-audit** (see `AUDIT-SELF-CHECK.md`): Solhint reports no errors, Slither's only finding against project code has been implemented, and the full report is available to auditors as a pre-audit package.

> Audit reports will be published on the official website and the GitHub repository for community verification.

---

## 10. Roadmap

The roadmap follows one principle: **run the ecosystem on everything that does not depend on compliance filings first, and concentrate compliance spending at the points where it is genuinely required** — namely CEX listing and licensed physical-business operations.

| Phase | Milestones | Prerequisite | Status |
| --- | --- | --- | --- |
| **Phase 1 · Contracts and infrastructure** | Contract development and 42 tests; multi-chain issuance design; brand and website; testnet deployment with verified source; multisig handover drill | — | ✅ Complete |
| **Phase 2 · Mainnet issuance and liquidity** | EVM mainnet deployment; source verification; handover to mainnet multisig (hardware wallets); DEX pair creation and initial liquidity; LP locking and disclosure | Contract self-audit complete | ⏳ Pending |
| **Phase 3 · Ecosystem rollout and settlement** | Club / live-event integrations; USD-priced, LAK-settled pilot; ticketing and royalty modules in pilot; airdrop and early-user incentives; Solana / BRC-20 issuance | Phase 2 live | ⏳ Pending |
| **Phase 4 · Security audit** | Third-party contract audit; publication of the audit report; bug bounty programme | Mainnet running stably | ⏳ Pending |
| **Phase 5 · Compliance and CEX listing** | Laos entity registration and tax compliance; **legal opinion**; CEX listing application and due diligence | **Legal opinion + audit report** | ⏳ Pending |
| **Phase 6 · Governance maturity** | Timelock on critical parameters; community governance; bridge audit and launch | — | ⏳ Pending |

> **On CEX listing prerequisites**: the due-diligence checklists of mainstream centralised exchanges routinely require the issuing entity to provide a **legal opinion** and an **audit report**, together with entity-level KYC/AML checks. This is an industry-wide threshold and **cannot be circumvented by reordering the roadmap**.
>
> This roadmap therefore **concentrates compliance spending in Phase 5**: Phases 2 to 4 (mainnet, DEX liquidity, ecosystem settlement and operations) **do not depend on the legal opinion** and can proceed first; CEX listing must wait until the compliance documents are complete.
>
> The **absolute schedule** for each phase will be published once the audit and compliance timeline is confirmed (see Appendix D).

---

## 11. Compliance and Risk Disclosure

### 11.1 Compliance framework

The project entity is established in the Lao People's Democratic Republic (Lao PDR) and conducts issuance and operations in accordance with applicable local regulations. Compliance work follows a **"build first, trigger compliance at defined gates"** principle, aligned with the roadmap in Section 10:

| Activity | Compliance requirement | Phase |
| --- | --- | --- |
| Mainnet deployment, DEX pair creation | Contract security audit (self-audit completed); truthful project disclosure | Phase 2 |
| Ecosystem settlement (USD pricing, LAK settlement discount) | Merchant agreements and consumer terms; no fiat exchange involved | Phase 3 |
| **Public offering, sale or pre-sale** | ⛔ **Not conducted at any phase** — unless a legal opinion and the required licences are obtained | — |
| **CEX listing application and due diligence** | Legal opinion + audit report | Phase 5 |
| **Fiat on/off-ramp** | Local payment / money-services licence | Phase 5 onward |
| Entity registration and tax compliance | Applicable Lao regulations | Phase 5 |

**Mechanisms in place and planned**

- Implementing KYC / AML procedures and an address blocklist mechanism (the contract already provides `setBlocked`)
- Conducting due diligence on partner exchanges, venues and market makers
- Providing contract-level `pause` and `setBlocked` capabilities to respond to regulatory requirements and judicial assistance requests
- Completing entity registration and tax-compliance procedures
- Commercial settlement uses a discount-based model (see 7.6) and provides **no fiat exchange service**

> **Scope note**: compliance spending is phased according to the roadmap in Section 10.
>
> - Until the legal opinion is obtained, the project will **not conduct any public offering, sale or pre-sale**, and will **not submit CEX listing applications**;
> - Mainnet deployment, DEX liquidity and ecosystem settlement are technical and commercial operations, and proceed according to each phase's prerequisites;
> - Laos approaches digital assets through a pilot / regulatory sandbox / licensing framework, and token issuance is a regulated activity. The specific issuance structure, entity qualifications and compliance path **must be confirmed only after a legal opinion is issued by a professional qualified to practise law in Laos**.

### 11.2 Risk disclosure

Holding and using the token involves a range of risks, disclosed below by category. **Group B (contract and governance risks) describes design features the project discloses proactively** — these capabilities are deliberately retained to meet compliance and risk-control requirements and should be read carefully.

#### A. Token and market risks

| Risk | Description | Project response |
| --- | --- | --- |
| **Market risk** | Price is affected by supply and demand, industry conditions and macro factors; it may fluctuate sharply or fall to zero | No price commitment; no redemption or principal protection (see 7.6) |
| **Liquidity risk** | The token cannot be freely traded before DEX listing; insufficient liquidity may prevent execution at an expected price | 25% of supply is allocated to liquidity; LP locking disclosed after launch |
| **Concentration risk** | Genesis supply is concentrated in a few addresses and may influence market price | Staged release per the roadmap; every step is verifiable on-chain |
| **Discount-change risk** | Settlement discounts are **set and changed at each merchant's discretion** and may differ between merchants; LAK market price movements also change the effective payment cost | Discounts create no stable expectation (see 7.6); merchants should publish their rates |
| **Valuation-gap risk** | LAK's market price is set by public markets and may differ materially from any merchant's discount standard | Participants should judge by market price, not by merchant discounts |

#### B. Contract and governance risks

| Risk | Description | Status |
| --- | --- | --- |
| **Technical risk** | Despite a long-audited standard library (OpenZeppelin v5.0.2) and layered on-chain safeguards, undiscovered defects remain possible | Project self-audit completed (Solhint / Slither / coverage); third-party audit pending |
| **Administrative-power risk** | Seven roles are retained, enabling: **minting** (capped by the 21,000,000 hard limit), **emergency pause of all transfers**, **freezing of specific addresses**, **fee and burn-rate adjustment** (each capped at 5%) and **industry-index reporting** | All roles held by a Gnosis Safe multisig (3 holders / threshold 2); **six of them have been handed to the on-chain governance timelock, so changes must queue for 48 hours**; `PAUSER_ROLE` remains on the multisig with immediate effect for incident response (see 8.4); full handover drill completed on testnet |
| **Blocklist / freeze risk** | Addresses flagged by `COMPLIANCE_ROLE` **cannot transfer out, receive, or be minted to**. Freezing may occur due to compliance determinations or judicial assistance requests | Intentional feature (supporting KYC/AML); governance can lift the flag; **freezing is subject to the 48-hour timelock** |
| **Pause risk** | While an emergency pause is active via `PAUSER_ROLE`, **all transfers and minting are blocked** until resumed | Used for security incidents and regulatory requirements; **this permission is deliberately not subject to the timelock and is held by the multisig with immediate effect** (see 8.4) |
| **Governance-key risk** | Loss or theft of multisig holders' keys may impair or even paralyse governance | Hardware wallets, geographically distributed storage and threshold signing recommended; the threshold should be raised before mainnet |
| **Immutability** | The contract cannot be upgraded or modified; parameter errors or logic defects cannot be fixed by an upgrade | All critical parameters must be finalised before mainnet deployment; known improvements are completed pre-deployment |
| **Cross-chain risk** | Bridge security depends on external implementations and carries materially higher risk than single-chain contracts | Bridges require an independent audit before activation |

#### C. Operational and third-party risks

| Risk | Description |
| --- | --- |
| **Early-stage project risk** | The project is at an early stage; delivery of roadmap phases depends on funding, partners and market conditions, and is **not guaranteed** |
| **Third-party dependency risk** | Services rely on RPC nodes, oracle data sources, wallets, exchanges and bridges; failure, downtime or misconduct by any of them may affect availability and security |
| **Fiat-rail risk** | A fiat on/off-ramp requires a local payment / money-services licence; **the project does not provide this service** until such a licence is obtained |
| **Partner risk** | Merchants, venues and market makers are independent entities; their performance, pricing and service quality are not controlled by the project |

#### D. Legal and tax risks

| Risk | Description |
| --- | --- |
| **Regulatory risk** | Digital-asset regulation continues to evolve and may adversely affect circulation, trading and holding. The classification of crypto assets in major jurisdictions such as the United States, the European Union and mainland China may differ from the project's own jurisdiction |
| **Tax risk** | Tax treatment of crypto assets (acquisition, transfer, settlement) varies considerably across jurisdictions and may be adjusted retroactively; holders should consult their own tax advisers |
| **Jurisdictional restrictions** | The project does not serve residents of jurisdictions where digital-asset trading is prohibited or restricted; participants must confirm the legality of their own participation |

> **Important notices**
>
> - LAK is an **ecosystem utility token**. It does not constitute any security, equity, debt instrument, fund share or promise of return, and represents no form of investment return.
> - This whitepaper **does not constitute investment, financial, legal or tax advice**, nor an offer or solicitation of an offer in any jurisdiction.
> - Digital assets carry extremely high risk and may result in the **total loss of capital**. Consult independent financial, legal and tax advisers and make an independent decision based on your own risk tolerance.
> - The roadmap, parameters and mechanisms described may change with market conditions, regulatory policy and technical constraints; material changes will be announced through official channels.

---

## 12. Appendices

### Appendix A · Deployed contract addresses

| Network | Address | Status |
| --- | --- | --- |
| Sepolia testnet (chainId 11155111) | `0x3856238452d751979C7892B6e9fd51419C52Dcd6` | Deployed, source verified |
| Ethereum mainnet | TBD | Not deployed |
| BNB Chain | TBD | Not deployed |

**Testnet multisig address** (permission holder): `0x61019DaD671064a840666241685E98cd973870D3`

### Appendix B · Key technical parameters

| Parameter | Value |
| --- | --- |
| Solidity version | 0.8.24 |
| Optimiser | Enabled, runs = 200 |
| EVM version | paris |
| OpenZeppelin Contracts | v5.0.2 |
| Hard cap | 21,000,000 × 10¹⁸ |
| Maximum fee | 500 bps (5%) |
| Maximum burn rate | 500 bps (5%) |
| Index baseline | 1e18 (= 1.0) |
| Default music index weight | 5000 bps (50%) |

### Appendix C · Contract interface reference

```
// Read-only
name() / symbol() / decimals() / totalSupply() / balanceOf(address)
allowance(owner, spender) / MAX_SUPPLY() / currentBurnBps() / totalBurned()

// Transfers and approvals
transfer(to, amount) / approve(spender, amount) / transferFrom(from, to, amount)
permit(owner, spender, value, deadline, v, r, s)       // EIP-2612 off-chain approval
batchTransfer(address[] recipients, uint256[] amounts)  // batch distribution

// Governance (role-gated)
mint(to, amount)                          // MINTER_ROLE
burnFromAccount(account, amount)          // BURNER_ROLE
pause() / unpause()                       // PAUSER_ROLE
setBlocked(account, blocked)              // COMPLIANCE_ROLE
setFeeBps(bps) / setFeeRecipient(addr)    // FEE_ROLE
setFeeExempt(account, exempt)             // FEE_ROLE
setIndustryIndex(ent, music)              // ORACLE_ROLE
setBurnPolicy(base, sens, max, weight, enabled)   // BURNER_ROLE
rescueToken(token, to, amount)            // DEFAULT_ADMIN_ROLE
```

### Appendix D · Items to be confirmed

The following must be finalised by the project team together with professional advisors before the official version is published:

1. **Legal opinion** — A written opinion from a law firm qualified to practise in Laos (issuance structure, entity qualifications, tax arrangements)
2. **Audit report** — Third-party smart-contract audit findings and a public link
3. **Team information** — Core members, advisors, engineering team size
4. **Entity details** — Registered name, registration number and registered address in Laos
5. **Vesting details** — Cliff period (if any) and linear-release schedule for the team allocation
6. **Roadmap timing** — Absolute schedule (month / quarter) for each phase
7. **Exchange plan** — Initial DEX choice and whether to pursue CEX listings
8. **Liquidity size** — Amount of capital for initial liquidity and the LP lock-up period
9. **Airdrop rules** — Eligibility, qualification criteria, anti-Sybil mechanism and claim method
10. **Contact channels** — Official announcement channel, community entry points, media contact

### Appendix E · Legal notice

This document does not constitute investment advice, an offer of securities, or a solicitation of an offer in any jurisdiction to any person. The technical plans and roadmap described may change with market conditions, regulatory policy and technical constraints; the project reserves the right to make revisions, and material changes will be announced through official channels.

Investing in digital assets carries extremely high risk and may result in the total loss of your capital. Please consult independent financial, legal and tax advisors before participating.

---

*Document version v1.0 Draft · September 2026 · LAKBTC.com*
