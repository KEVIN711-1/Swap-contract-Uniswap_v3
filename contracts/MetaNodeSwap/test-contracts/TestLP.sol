// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "../interfaces/IPool.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title TestLP
/// @notice 一个用于测试 Uniswap 核心 Pool 流动性增减（mint/burn/collect）的辅助合约
/// @dev 实现 IMintCallback 接口，用于模拟 LP 行为和 mint 回调
contract TestLP is IMintCallback {

    /// @notice 对两个 token 地址进行排序，确保 token0 < token1
    /// @param tokenA token 地址 A
    /// @param tokenB token 地址 B
    /// @return token0 排序后的 token0
    /// @return token1 排序后的 token1
    function sortToken(
        address tokenA,
        address tokenB
    ) private pure returns (address, address) {
        return tokenA < tokenB ? (tokenA, tokenB) : (tokenB, tokenA);
    }

    /// @notice 给池子注入流动性（mint）
    /// @param recipient 流动性份额的接收者
    /// @param amount 流动性数量（单位 LP）
    /// @param pool 池子地址
    /// @param tokenA tokenA 地址
    /// @param tokenB tokenB 地址
    /// @return amount0 实际支付的 token0 数量
    /// @return amount1 实际支付的 token1 数量
    function mint(
        address recipient,
        uint128 amount,
        address pool,
        address tokenA,
        address tokenB
    ) external returns (uint256 amount0, uint256 amount1) {
        // 排序 token0 和 token1
        (address token0, address token1) = sortToken(tokenA, tokenB);

        // 调用 Pool 的 mint 方法，池子会回调 mintCallback
        (amount0, amount1) = IPool(pool).mint(
            recipient,
            amount,
            abi.encode(token0, token1) // 回调数据，供 mintCallback 支付 token 用
        );
    }

    /// @notice 从池子取回流动性（burn）
    /// @param amount 要减少的流动性数量
    /// @param pool 池子地址
    /// @return amount0 返回的 token0 数量
    /// @return amount1 返回的 token1 数量
    function burn(
        uint128 amount,
        address pool
    ) external returns (uint256 amount0, uint256 amount1) {
        (amount0, amount1) = IPool(pool).burn(amount);
    }

    /// @notice 提取池子中 LP 已赚取的手续费
    /// @param recipient 收取手续费的地址
    /// @param pool 池子地址
    /// @return amount0 提取的 token0 数量
    /// @return amount1 提取的 token1 数量
    function collect(
        address recipient,
        address pool
    ) external returns (uint256 amount0, uint256 amount1) {
        // 获取 LP 在池子里的 position 数据
        (, , , uint128 tokensOwed0, uint128 tokensOwed1) = IPool(pool)
            .getPosition(address(this));

        // 调用池子 collect 方法，将累积的手续费发送给 recipient
        (amount0, amount1) = IPool(pool).collect(
            recipient,
            tokensOwed0,
            tokensOwed1
        );
    }

    /// @notice mint 回调函数，由 Pool 调用
    /// @param amount0Owed Pool 要求支付的 token0 数量
    /// @param amount1Owed Pool 要求支付的 token1 数量
    /// @param data 回调时传入的数据，包含 token0 和 token1
    function mintCallback(
        uint256 amount0Owed,
        uint256 amount1Owed,
        bytes calldata data
    ) external override {
        // 解码回调数据，得到池子 token0 和 token1
        (address token0, address token1) = abi.decode(data, (address, address));

        // 根据 delta 转账 token 给池子
        if (amount0Owed > 0) {
            IERC20(token0).transfer(msg.sender, amount0Owed);
        }
        if (amount1Owed > 0) {
            IERC20(token1).transfer(msg.sender, amount1Owed);
        }
    }
}
