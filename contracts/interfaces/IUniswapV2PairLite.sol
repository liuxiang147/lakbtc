// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title IUniswapV2PairLite
 * @notice 仅用于脚本侧的链上只读调用与事件解析（不是产品合约的一部分）。
 *
 * 存在的意义：`scripts/export-pool.js` 需要用 ethers 读取交易对的储备与 LP 数据，
 * 并解析 `Sync` / `Swap` / `Mint` 三个事件。事件签名必须与 Uniswap V2 完全一致，
 * 否则 topic 哈希不匹配、日志会查不到。
 */
interface IUniswapV2PairLite {
    event Mint(address indexed sender, uint256 amount0, uint256 amount1);
    event Swap(
        address indexed sender,
        uint256 amount0In,
        uint256 amount1In,
        uint256 amount0Out,
        uint256 amount1Out,
        address indexed to
    );
    event Sync(uint112 reserve0, uint112 reserve1);

    function token0() external view returns (address);

    function token1() external view returns (address);

    function getReserves() external view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast);

    function totalSupply() external view returns (uint256);

    function balanceOf(address owner) external view returns (uint256);
}
