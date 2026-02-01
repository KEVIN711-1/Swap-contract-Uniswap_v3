// SPDX-License-Identifier: GPL-2.0-or-later
pragma solidity ^0.8.24;

import "./interfaces/IFactory.sol";
import "./Pool.sol";

contract Factory is IFactory {
    // pools[WETH][USDC][0] = "0x...3000"  // 第一个元素：0.3%费率池地址
    // pools[WETH][USDC][1] = "0x...10000" // 第二个元素：1%费率池地址
    // 第三个 address[] 不是费率，而是资金池合约的地址数组！
    // 实际存储结构：
    // 三层mapping
    // pools = {
    //     "0xWETH": {  // token0（较小地址）
    //         "0xUSDC": ["池1地址", "池2地址", "池3地址"],  // token1（较大地址）
    //         "0xUSDT": ["池4地址", "池5地址"],
    //         "0xDAI":  ["池6地址"]
    //     },
    //     "0xUSDC": {
    //         "0xUSDT": ["池7地址"],  // USDC < USDT
    //         "0xDAI":  ["池8地址"]   // USDC < DAI
    //     }
    //     // ... 其他代币对
    // }
    mapping(address => mapping(address => address[])) public pools;

    Parameters public override parameters;

    function sortToken(
        address tokenA,
        address tokenB
    ) private pure returns (address, address) {
        return tokenA < tokenB ? (tokenA, tokenB) : (tokenB, tokenA);
    }
    // return pools[token0][token1];  // 这实际上是可行的！但...
    // 问题：如果数组很大，会消耗大量 Gas
    // 而且前端可能只需要其中一个池
    // ✅ 所以设计成通过索引获取单个元素
    function getPool(
        address tokenA,
        address tokenB,
        uint32 index
    ) external view override returns (address) {
        require(tokenA != tokenB, "IDENTICAL_ADDRESSES");
        require(tokenA != address(0) && tokenB != address(0), "ZERO_ADDRESS");

        // Declare token0 and token1
        address token0;
        address token1;

        (token0, token1) = sortToken(tokenA, tokenB);

        return pools[token0][token1][index];
    }

    function createPool(
        address tokenA,
        address tokenB,
        int24 tickLower,
        int24 tickUpper,
        uint24 fee
    ) external override returns (address pool) {
        // validate token's individuality
        require(tokenA != tokenB, "IDENTICAL_ADDRESSES");

        // Declare token0 and token1
        address token0;
        address token1;

        // 3. 对代币进行排序，确保token0 < token1
        (token0, token1) = sortToken(tokenA, tokenB);

        // 4. 获取该代币对现有的所有池地址
        // existingPools 数组里存储的全都是已经部署在区块链上的 Pool 合约地址。
        // 每个地址都对应一个已经存在的、完全初始化好的流动性池合约
        address[] memory existingPools = pools[token0][token1];

        // check if the pool already exists
        for (uint256 i = 0; i < existingPools.length; i++) {
            IPool currentPool = IPool(existingPools[i]);

            if (
                currentPool.tickLower() == tickLower &&
                currentPool.tickUpper() == tickUpper &&
                currentPool.fee() == fee
            ) {
                return existingPools[i];
            }
        }

        // save pool info
        // Parameters  类似于全局变量
        // new Pool 的时候会回调factory 里的Paramters 的参数来初始化
        parameters = Parameters(
            address(this),
            token0,
            token1,
            tickLower,
            tickUpper,
            fee
        );

        // generate create2 salt
        // 此处提前拿pool 的初始化参数 打包生成盐值
        // 时为了new pool 返回的地址值在没有调用new pool 的时候就已经提前预测
        bytes32 salt = keccak256(
            abi.encode(token0, token1, tickLower, tickUpper, fee)
        );

        // create pool
        // new pool 为什么传递salt ,为什么没有构造函数的入参传递salt？ 
        pool = address(new Pool{salt: salt}());
        // 在执行 new 之前，EVM 先用 salt 计算地址：
        // address = keccak256(0xFF + Factory地址 + salt + Pool字节码哈希)
        // factory 地址 和 pool 合约的字节码哈希都是固定的不变的，
        // 导致计算地址的入参都变就能得出固定的pool地址池，做到提前预测

        // 为什么要提前预测pool 的地址呢？这样做有什么意义？
        // 1：防止重复创建，节省 Gas
        // 2：其他协议可以预先集成
        // 3：跨链操作成为可能 所有区块链 的地址池一样
        // 4：透明用户输入参数就知道自己的资金池的地址
        
        // created pool
        pools[token0][token1].push(pool);

        // delete pool info
        delete parameters;

        // pool mananger 创建合约成功会发送一个事件，
        // 外界可以通过pool mananger 地址来监听这个事件
        
        emit PoolCreated(
            token0,
            token1,
            uint32(existingPools.length),
            tickLower,
            tickUpper,
            fee,
            pool
        );
    }
}
