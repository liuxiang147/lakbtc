// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";

/**
 * @title LAKTimelock —— LAK 治理时间锁
 * @notice 纯透传 OpenZeppelin TimelockController，**不添加也不修改任何逻辑**，
 *         行为与上游实现完全一致。单独命名仅为在区块浏览器上能明确识别为本项目的
 *         治理时间锁，并为未来可能的扩展（如按角色设置不同延迟）预留落点。
 *
 *  ---------------------------------------------------------------------------
 *  用途
 *  ---------------------------------------------------------------------------
 *  LAK 代币合约的关键参数变更，须先由治理多签提议、在本合约排队 minDelay 秒之后，
 *  方可执行：
 *    - 增发（MINTER_ROLE）
 *    - 回收销毁（BURNER_ROLE）
 *    - 调整手续费与销毁策略（FEE_ROLE / BURNER_ROLE）
 *    - 地址冻结（COMPLIANCE_ROLE）
 *    - 上报行业指数（ORACLE_ROLE）
 *    - 角色授予与撤销（DEFAULT_ADMIN_ROLE）
 *
 *  这样社区有充分时间观测、评估并作出反应，项目方无法在不被察觉的情况下
 *  单方面改变代币经济规则。
 *
 *  ---------------------------------------------------------------------------
 *  有意保留的例外：PAUSER_ROLE 不纳入本时间锁
 *  ---------------------------------------------------------------------------
 *  紧急暂停（pause / unpause）仍由治理多签**即时**持有，不经过本合约。
 *  这是经过权衡的有意设计，已在白皮书主动披露，理由：
 *
 *    1. 风险等级低 —— 暂停**无法转移、铸造或销毁任何资产**，只能冻结全部转账
 *       （属可恢复的拒绝服务），危害远低于增发、改费率等能直接动钱的权限；
 *    2. 完全透明 —— 链上 Paused / Unpaused 事件公开可查，任何暂停都会立即被察觉；
 *    3. 效果可逆 —— unpause 一调即恢复原状；
 *    4. 应急必需 —— 安全事件往往在数分钟内完成，若暂停也需等待 minDelay，
 *       急救能力将形同虚设。
 *
 *  注意：LAK 合约中 pause() 与 unpause() 共用同一个 PAUSER_ROLE，因此无法实现
 *  「暂停即时、恢复走时间锁」的部分拆分，只能整体取舍。
 *  长期方案是另建独立的安全多签单独持有 PAUSER_ROLE，与治理多签分离。
 */
contract LAKTimelock is TimelockController {
    /**
     * @param minDelay   提案通过后需等待的秒数（建议主网 172800 = 48 小时）
     * @param proposers  提议者地址（应为 Gnosis Safe 多签）
     * @param executors  执行者地址；传入 address(0) 表示「任何人均可执行」——
     *                   提案内容在排队时已完全公开，执行者只是代为支付 gas，无需设限
     * @param admin      初始管理员；建议部署后立即放弃权限，改为时间锁自我管理
     */
    constructor(uint256 minDelay, address[] memory proposers, address[] memory executors, address admin)
        TimelockController(minDelay, proposers, executors, admin)
    {}
}
