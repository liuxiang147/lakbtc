// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {ERC20Pausable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Pausable.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/**
 * @title LAK —— 全球娱乐 / 电子音乐 / Club 生态去中心化代币
 * @notice 品牌域名 LAKBTC.com；项目主体位于老挝，遵循当地代币发行法规。
 *
 *  设计参照三大公链与头部交易平台生态：
 *   - BTC  ：21,000,000 恒定硬顶、稀缺发行模型
 *   - ETH  ：ERC-20 + EIP-2612 Permit 标准，任意 EVM 链可部署
 *   - SOL  ：低摩擦体验（批量转账、离线授权、单笔完成多笔分发）
 *   - OKX  ：交易所级流动性通道与自托管钱包体验（标准 ERC-20 可直接加入 OKX Web3 钱包）
 *
 *  安全：
 *   - 基于角色的权限治理（AccessControl，可交接给多签）
 *   - ReentrancyGuard 防护重入（批量转账 / 代币救援）
 *   - Solidity 0.8 内建溢出检查，硬顶 / 费率 / 销毁率均在链上强制上限
 */
contract LAK is ERC20, ERC20Burnable, ERC20Pausable, ERC20Permit, AccessControl, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /* ---------------------------------- 角色 ---------------------------------- */

    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");
    bytes32 public constant BURNER_ROLE = keccak256("BURNER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");
    bytes32 public constant COMPLIANCE_ROLE = keccak256("COMPLIANCE_ROLE");
    bytes32 public constant FEE_ROLE = keccak256("FEE_ROLE");
    bytes32 public constant ORACLE_ROLE = keccak256("ORACLE_ROLE");

    /* ---------------------------------- 常量 ---------------------------------- */

    uint8 private constant DECIMALS = 18;
    uint256 public constant MAX_SUPPLY = 21_000_000 * 10 ** 18;
    uint256 public constant BPS = 10_000;
    uint256 public constant MAX_FEE_BPS = 500; // 5%
    uint256 public constant MAX_BURN_BPS = 500; // 5%
    uint256 public constant INDEX_SCALE = 1e18; // 行情指数基准 1.0
    /// @notice 景气指数上限：基准的 10 倍（基准 100 → 上限 1000）。
    ///         缺了它，`setIndustryIndex` 可写入天文数字，令 currentBurnBps() 内的乘法溢出。
    uint256 public constant MAX_INDUSTRY_INDEX = 10 * INDEX_SCALE;
    /// @notice 单侧偏离度上限（10000%）。纯防御性封顶：正常指数下偏离最多 90000 bps，永远触不到。
    uint256 public constant MAX_DEV_BPS = 100 * BPS;
    /// @notice 销毁灵敏度上限。与 MAX_DEV_BPS 相乘后仍远小于 2^256，从根本上消除溢出可能。
    uint256 public constant MAX_BURN_SENSITIVITY = BPS;

    /* --------------------------------- 手续费 --------------------------------- */

    uint256 public feeBps; // 默认 0
    address public feeRecipient;
    mapping(address => bool) public isFeeExempt;

    /* --------------------------------- 风控 ---------------------------------- */

    mapping(address => bool) public isBlocked;

    /* ------------------------------ 行情联动销毁 ------------------------------ */

    /// @notice 娱乐行业综合景气指数（1e18 = 100）
    uint256 public entertainmentIndex = INDEX_SCALE;
    /// @notice 电子音乐 / Club 行业景气指数（1e18 = 100）
    uint256 public musicIndex = INDEX_SCALE;
    /// @notice 指数基准线，超过基准线才触发额外销毁（常量，合约内无任何 setter）
    uint256 public constant indexTarget = INDEX_SCALE;
    /// @notice 电子音乐指数在综合指数中的权重（基点，默认 50%）
    uint256 public musicWeightBps = 5_000;
    /// @notice 基础销毁率（基点）
    uint256 public baseBurnBps;
    /// @notice 指数每偏离 1 个基点所增加的销毁基点
    uint256 public burnSensitivity;
    /// @notice 销毁率上限（≤5%）
    uint256 public maxBurnBps = MAX_BURN_BPS;
    /// @notice 是否启用行情联动销毁
    bool public autoBurnEnabled;
    /// @notice 累计销毁量
    uint256 public totalBurned;

    /* ---------------------------------- 事件 ---------------------------------- */

    event FeeUpdated(uint256 oldFeeBps, uint256 newFeeBps);
    event FeeRecipientUpdated(address indexed oldRecipient, address indexed newRecipient);
    event FeeExemptSet(address indexed account, bool exempt);
    event AddressBlocked(address indexed account, bool blocked);
    event IndustryIndexUpdated(uint256 entertainmentIndex, uint256 musicIndex, address indexed reporter);
    event BurnPolicyUpdated(
        uint256 baseBurnBps, uint256 burnSensitivity, uint256 maxBurnBps, uint256 musicWeightBps, bool autoBurnEnabled
    );
    event BurnFromAccount(address indexed account, uint256 amount);
    event TokensRescued(address indexed token, address indexed to, uint256 amount);

    /* ---------------------------------- 错误 ---------------------------------- */

    error ZeroAddress();
    error ExceedsMaxSupply(uint256 requested, uint256 maxSupply);
    error AccountBlocked(address account);
    error FeeTooHigh(uint256 feeBps, uint256 maxFeeBps);
    error BurnTooHigh(uint256 burnBps, uint256 maxBurnBps);
    error WeightTooHigh(uint256 weightBps);
    error ArrayLengthMismatch(uint256 recipients, uint256 amounts);
    error RescueNotAllowed();
    error InvalidIndex(uint256 value);
    error SensitivityTooHigh(uint256 sensitivity, uint256 maxSensitivity);

    /* -------------------------------- 构造函数 -------------------------------- */

    /**
     * @param initialSupply 创世发行量（最小单位）
     * @param admin         管理员地址（建议直接使用 Gnosis Safe 多签）
     */
    constructor(uint256 initialSupply, address admin) ERC20("LAK", "LAK") ERC20Permit("LAK") {
        if (admin == address(0)) revert ZeroAddress();
        if (initialSupply > MAX_SUPPLY) revert ExceedsMaxSupply(initialSupply, MAX_SUPPLY);

        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(MINTER_ROLE, admin);
        _grantRole(BURNER_ROLE, admin);
        _grantRole(PAUSER_ROLE, admin);
        _grantRole(COMPLIANCE_ROLE, admin);
        _grantRole(FEE_ROLE, admin);
        _grantRole(ORACLE_ROLE, admin);

        feeRecipient = admin;
        isFeeExempt[admin] = true;
        isFeeExempt[address(this)] = true;

        if (initialSupply > 0) _mint(admin, initialSupply);
    }

    /* --------------------------------- 元数据 --------------------------------- */

    function decimals() public pure virtual override returns (uint8) {
        return DECIMALS;
    }

    /* --------------------------------- 发行/销毁 ------------------------------- */

    /// @notice 增发（受 21,000,000 硬顶限制）
    function mint(address to, uint256 amount) external onlyRole(MINTER_ROLE) {
        if (to == address(0)) revert ZeroAddress();
        if (isBlocked[to]) revert AccountBlocked(to);
        if (totalSupply() + amount > MAX_SUPPLY) revert ExceedsMaxSupply(totalSupply() + amount, MAX_SUPPLY);
        _mint(to, amount);
    }

    /// @notice 依据行业行情对指定账户执行回购/回收销毁（通缩）
    function burnFromAccount(address account, uint256 amount) external onlyRole(BURNER_ROLE) {
        if (account == address(0)) revert ZeroAddress();
        _burn(account, amount);
        totalBurned += amount;
        emit BurnFromAccount(account, amount);
    }

    /* --------------------------------- 风控管理 ------------------------------- */

    function pause() external onlyRole(PAUSER_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(PAUSER_ROLE) {
        _unpause();
    }

    /// @notice 黑名单（冻结黑客 / 制裁地址）
    function setBlocked(address account, bool blocked) external onlyRole(COMPLIANCE_ROLE) {
        if (account == address(0)) revert ZeroAddress();
        isBlocked[account] = blocked;
        emit AddressBlocked(account, blocked);
    }

    /* --------------------------------- 手续费管理 ------------------------------ */

    function setFeeBps(uint256 newFeeBps) external onlyRole(FEE_ROLE) {
        if (newFeeBps > MAX_FEE_BPS) revert FeeTooHigh(newFeeBps, MAX_FEE_BPS);
        emit FeeUpdated(feeBps, newFeeBps);
        feeBps = newFeeBps;
    }

    function setFeeRecipient(address newRecipient) external onlyRole(FEE_ROLE) {
        if (newRecipient == address(0)) revert ZeroAddress();
        emit FeeRecipientUpdated(feeRecipient, newRecipient);
        feeRecipient = newRecipient;
    }

    function setFeeExempt(address account, bool exempt) external onlyRole(FEE_ROLE) {
        if (account == address(0)) revert ZeroAddress();
        isFeeExempt[account] = exempt;
        emit FeeExemptSet(account, exempt);
    }

    /* ------------------------------ 销毁策略（行情） ---------------------------- */

    /**
     * @notice 上报行业景气指数（链下行情源 → 链上）
     * @param newEntertainmentIndex 娱乐行业综合指数（1e18 = 100）
     * @param newMusicIndex         电子音乐 / Club 指数（1e18 = 100）
     */
    function setIndustryIndex(uint256 newEntertainmentIndex, uint256 newMusicIndex)
        external
        onlyRole(ORACLE_ROLE)
    {
        // 🔴 上限校验（CONTRACT-REVIEW 6.3）：指数不设上限时，(index − target) × BPS
        //    及后续乘法可被推到溢出，导致**所有符合计费条件的转账永久回滚**。
        if (newEntertainmentIndex == 0 || newEntertainmentIndex > MAX_INDUSTRY_INDEX) {
            revert InvalidIndex(newEntertainmentIndex);
        }
        if (newMusicIndex == 0 || newMusicIndex > MAX_INDUSTRY_INDEX) revert InvalidIndex(newMusicIndex);
        entertainmentIndex = newEntertainmentIndex;
        musicIndex = newMusicIndex;
        emit IndustryIndexUpdated(newEntertainmentIndex, newMusicIndex, msg.sender);
    }

    /// @notice 配置销毁策略
    function setBurnPolicy(
        uint256 newBaseBurnBps,
        uint256 newBurnSensitivity,
        uint256 newMaxBurnBps,
        uint256 newMusicWeightBps,
        bool enabled
    ) external onlyRole(BURNER_ROLE) {
        if (newMaxBurnBps > MAX_BURN_BPS) revert BurnTooHigh(newMaxBurnBps, MAX_BURN_BPS);
        if (newBaseBurnBps > newMaxBurnBps) revert BurnTooHigh(newBaseBurnBps, newMaxBurnBps);
        if (newMusicWeightBps > BPS) revert WeightTooHigh(newMusicWeightBps);
        // 🔴 上限校验（CONTRACT-REVIEW 6.3）：原实现对 burnSensitivity 完全无约束
        if (newBurnSensitivity > MAX_BURN_SENSITIVITY) {
            revert SensitivityTooHigh(newBurnSensitivity, MAX_BURN_SENSITIVITY);
        }

        baseBurnBps = newBaseBurnBps;
        burnSensitivity = newBurnSensitivity;
        maxBurnBps = newMaxBurnBps;
        musicWeightBps = newMusicWeightBps;
        autoBurnEnabled = enabled;
        emit BurnPolicyUpdated(newBaseBurnBps, newBurnSensitivity, newMaxBurnBps, newMusicWeightBps, enabled);
    }

    /// @notice 当前生效的销毁率（基点）：基础值 + 行业景气偏离带来的增量，封顶 maxBurnBps
    function currentBurnBps() public view returns (uint256) {
        if (!autoBurnEnabled) return baseBurnBps;

        uint256 devEntertainment =
            entertainmentIndex > indexTarget ? ((entertainmentIndex - indexTarget) * BPS) / indexTarget : 0;
        uint256 devMusic = musicIndex > indexTarget ? ((musicIndex - indexTarget) * BPS) / indexTarget : 0;

        // 防御性封顶：即使上面的写入校验被绕过（例如未来新增写入路径），后续乘法也不可能溢出。
        // 与合约其他位置一致 —— 上限在链上强制，而不是靠"预期不会被设成那样"。
        if (devEntertainment > MAX_DEV_BPS) devEntertainment = MAX_DEV_BPS;
        if (devMusic > MAX_DEV_BPS) devMusic = MAX_DEV_BPS;

        uint256 weightedDev = (devEntertainment * (BPS - musicWeightBps) + devMusic * musicWeightBps) / BPS;
        if (weightedDev > MAX_DEV_BPS) weightedDev = MAX_DEV_BPS;

        uint256 sensitivity = burnSensitivity > MAX_BURN_SENSITIVITY ? MAX_BURN_SENSITIVITY : burnSensitivity;
        uint256 total = baseBurnBps + (weightedDev * sensitivity) / BPS;

        return total > maxBurnBps ? maxBurnBps : total;
    }

    /* --------------------------------- 业务函数 -------------------------------- */

    /// @notice 批量转账（空投 / 演出分成 / club 结算）
    function batchTransfer(address[] calldata recipients, uint256[] calldata amounts)
        external
        nonReentrant
        returns (bool)
    {
        if (recipients.length != amounts.length) {
            revert ArrayLengthMismatch(recipients.length, amounts.length);
        }
        for (uint256 i = 0; i < recipients.length; ++i) {
            if (recipients[i] == address(0)) revert ZeroAddress();
            _transfer(msg.sender, recipients[i], amounts[i]);
        }
        return true;
    }

    /// @notice 归集误转入本合约的其他资产（禁止操作 LAK 自身）
    function rescueToken(address token, address to, uint256 amount)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
        nonReentrant
    {
        if (to == address(0) || token == address(0)) revert ZeroAddress();
        if (token == address(this)) revert RescueNotAllowed();
        IERC20(token).safeTransfer(to, amount);
        emit TokensRescued(token, to, amount);
    }

    /* --------------------------------- 核心钩子 -------------------------------- */

    /**
     * @dev 所有余额变更的唯一入口：黑名单 → 行情销毁 → 手续费 → 净额到账
     *      铸造 / 销毁 / 豁免地址 / 零费率场景不收取手续费与销毁。
     */
    function _update(address from, address to, uint256 value)
        internal
        virtual
        override(ERC20, ERC20Pausable)
    {
        if (from != address(0) && isBlocked[from]) revert AccountBlocked(from);
        if (to != address(0) && isBlocked[to]) revert AccountBlocked(to);

        bool isTransfer = from != address(0) && to != address(0) && value > 0;
        uint256 burnAmount;
        uint256 feeAmount;

        if (isTransfer && !isFeeExempt[from] && !isFeeExempt[to]) {
            uint256 burnRate = currentBurnBps();
            if (burnRate > 0) burnAmount = (value * burnRate) / BPS;
            if (feeBps > 0) feeAmount = ((value - burnAmount) * feeBps) / BPS;
        }

        if (burnAmount > 0) {
            super._update(from, address(0), burnAmount); // 销毁：总供应量下降
            totalBurned += burnAmount;
        }

        address recipient = feeRecipient == address(0) ? address(0) : feeRecipient;
        if (feeAmount > 0 && recipient != address(0)) {
            super._update(from, recipient, feeAmount);
        } else {
            feeAmount = 0;
        }

        super._update(from, to, value - burnAmount - feeAmount);
    }
}
