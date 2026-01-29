// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "../interfaces/IPool.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title TestSwap
/// @notice 一个用于测试 Uniswap 核心 Pool swap 逻辑的辅助合约
/// @dev 实现 ISwapCallback 接口，用于模拟链上交易者行为和 swap 回调
contract TestSwap is ISwapCallback {

    /// @notice 执行一次 swap 测试
    /// @param recipient 接收输出代币的地址
    /// @param amount 要交换的数量（这里固定是正数，表示输入 token 的数量）
    /// @param sqrtPriceLimitX96 交易价格限制，用于 Uniswap v3 池子 swap 的价格保护
    /// @param pool 要操作的池子地址
    /// @param token0 池子的 token0
    /// @param token1 池子的 token1
    /// @return amount0 池子内 token0 的变化量
    /// @return amount1 池子内 token1 的变化量
    function testSwap(
        address recipient,
        int256 amount,
        uint160 sqrtPriceLimitX96,
        address pool,
        address token0,
        address token1
    ) external returns (int256 amount0, int256 amount1) {
        // 调用池子的 swap 方法
        // 注意：这里假设 token0 -> token1
        // pool 会在内部调用 swapCallback 回调给 msg.sender（也就是本合约）
        (amount0, amount1) = IPool(pool).swap(
            recipient,      // 输出 token 接收者
            true,           // zeroForOne = true 表示 token0 -> token1
            amount,         // 输入数量
            sqrtPriceLimitX96, // 价格限制
            abi.encode(token0, token1) // 回调数据，swapCallback 中会用到
        );
    }

    /// @notice swap 回调函数，由池子调用
    /// @dev 必须实现 ISwapCallback 接口
    /// @param amount0Delta token0 的变化量
    /// @param amount1Delta token1 的变化量
    /// @param data 回调时传入的数据，包含 token0 和 token1
    function swapCallback(
        int256 amount0Delta,
        int256 amount1Delta,
        bytes calldata data
    ) external {
        // 解码回调数据，得到池子中的 token0 和 token1
        (address token0, address token1) = abi.decode(data, (address, address));

        // 根据 delta 转账 token 给池子
        // 如果 delta > 0，说明我们需要支付给池子
        if (amount0Delta > 0) {
            IERC20(token0).transfer(msg.sender, uint(amount0Delta));
        }
        if (amount1Delta > 0) {
            IERC20(token1).transfer(msg.sender, uint(amount1Delta));
        }
    }
}
