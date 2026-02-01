// SPDX-License-Identifier: GPL-2.0-or-later
pragma solidity ^0.8.24;
pragma abicoder v2;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import "./libraries/LiquidityAmounts.sol";
import "./libraries/TickMath.sol";
import "./libraries/FixedPoint128.sol";

import "./interfaces/IPositionManager.sol";
import "./interfaces/IPool.sol";
import "./interfaces/IPoolManager.sol";

//2 PositionManager < 1 Pool
contract PositionManager is IPositionManager, ERC721 {
    // 保存 PoolManager 合约地址
    IPoolManager public poolManager;

    /// @dev The ID of the next token that will be minted. Skips 0
    uint176 private _nextId = 1;

    constructor(address _poolManger) ERC721("MetaNodeSwapPosition", "MNSP") {
        poolManager = IPoolManager(_poolManger);
    }

    // 用一个 mapping 来存放所有 Position 的信息
    mapping(uint256 => PositionInfo) public positions;

    // 获取全部的 Position 信息
    function getAllPositions()
        external
        view
        override
        returns (PositionInfo[] memory positionInfo)
    {
        positionInfo = new PositionInfo[](_nextId - 1);
        for (uint32 i = 0; i < _nextId - 1; i++) {
            positionInfo[i] = positions[i + 1];
        }
        return positionInfo;
    }

    function getSender() public view returns (address) {
        return msg.sender;
    }

    function _blockTimestamp() internal view virtual returns (uint256) {
        return block.timestamp;
    }

    modifier checkDeadline(uint256 deadline) {
        require(_blockTimestamp() <= deadline, "Transaction too old");
        _;
    }

    //    /**
    //  * @title PositionManager 的 mint 函数
    //  * @notice 为用户铸造一个流动性头寸 NFT，并向对应池子添加流动性
    //  * @dev 这是 Uniswap V3 流动性提供的主要入口函数
    //  * @param params MintParams 结构体，包含铸造头寸的所有参数
    //  * @return positionId 铸造的 NFT tokenId（也是仓位ID）
    //  * @return liquidity 实际添加的流动性数量
    //  * @return amount0 实际使用的 token0 数量
    //  * @return amount1 实际使用的 token1 数量
    //  */
    function mint(
        MintParams calldata params
    )
        external
        payable  // 可能接收 ETH（如果使用 WETH）
        override  // 实现接口函数
        checkDeadline(params.deadline)  // 修饰器：检查交易截止时间
        returns (
            uint256 positionId,
            uint128 liquidity,
            uint256 amount0,
            uint256 amount1
        )
    {
        // ==============================
        // 第一步：获取目标池子地址
        // ==============================
        // 通过 token0、token1 和 index 三元组唯一确定一个池子
        // PoolManager 是工厂合约，管理所有池子的创建和查找
        address _pool = poolManager.getPool(
            params.token0,    // 代币0 地址
            params.token1,    // 代币1 地址
            params.index      // 池子索引（同一个交易对不同参数的区分）
        );
        IPool pool = IPool(_pool);  // 转换为接口类型以便调用
        // 使用接口调用合约可以避免循环依赖：
        // PositionManager.sol → IPool.sol (接口)
        // Pool.sol → IPool.sol (实现接口)
        // 没有循环依赖

        // ==============================
        // 第二步：计算要添加的流动性数量
        // ==============================
        // 获取池子的当前价格（以 sqrtPriceX96 格式表示）
        uint160 sqrtPriceX96 = pool.sqrtPriceX96();
        
        // 获取池子的价格区间边界
        // tickLower: 价格区间下限对应的 tick
        // tickUpper: 价格区间上限对应的 tick
        uint160 sqrtRatioAX96 = TickMath.getSqrtPriceAtTick(pool.tickLower());
        uint160 sqrtRatioBX96 = TickMath.getSqrtPriceAtTick(pool.tickUpper());

        // 核心计算：根据用户想要提供的代币数量和当前价格，
        // 计算实际可以添加的流动性数量
        // 因为用户可能提供的代币比例与当前价格不匹配，所以需要计算最佳比例
        liquidity = LiquidityAmounts.getLiquidityForAmounts(
            sqrtPriceX96,         // 当前池子价格 价格经过特殊转换是为了提升精度
            sqrtRatioAX96,        // 价格区间下限
            sqrtRatioBX96,        // 价格区间上限
            params.amount0Desired, // 用户愿意提供的最大 token0 数量 代币数量不需要特殊转换
            params.amount1Desired  // 用户愿意提供的最大 token1 数量
        );

        // ==============================
        // 第三步：准备回调数据
        // ==============================
        // Uniswap V3 使用"回调模式"：先调用池子的 mint 函数，
        // 然后池子会回调 PositionManager 的 uniswapV3MintCallback 函数来获取代币
        // 这种模式避免了需要先授权再转移的两次交易

        // abi.encode 将多个参数打包编码成一个 bytes 数据。
        bytes memory data = abi.encode(
            params.token0,   // 代币0地址，用于回调时验证
            params.token1,   // 代币1地址，用于回调时验证
            params.index,    // 池子索引，用于回调时验证
            msg.sender       // 实际提供流动性的用户地址
        );

        // ==============================
        // 第四步：调用池子添加流动性
        // ==============================
        // 调用池子的 mint 函数，池子会：
        // 1. 更新内部状态（增加流动性，更新 tick 等）
        // 2. 回调 PositionManager.uniswapV3MintCallback 获取代币
        // 3. 返回实际使用的代币数量
        (amount0, amount1) = pool.mint(
            address(this),  // 流动性提供者（PositionManager 合约本身）
            liquidity,      // 要添加的流动性数量
            data            // 回调时使用的数据
        );

        // ==============================
        // 第五步：流动性添加成功后，发放凭证给用户 
        // 使用 erc721 铸造 NFT 给用户
        // ==============================
        // 使用 ERC721 的 _mint 函数铸造 NFT
        // NFT 的 tokenId 从 _nextId 递增获取
        _mint(params.recipient, (positionId = _nextId++));
        // 这个nft 包含那些信息 ？ 好像什么入参都没有欸，用户能从nft知晓些什么信息？

        // ==============================
        // 第六步：记录仓位信息
        // ==============================
        // 从池子获取当前仓位的手续费增长数据
        // feeGrowthInside0LastX128: 最后一次更新时 token0 的手续费累计值
        // feeGrowthInside1LastX128: 最后一次更新时 token1 的手续费累计值
        (
            ,  // liquidity（已从参数获取）
            uint256 feeGrowthInside0LastX128,
            uint256 feeGrowthInside1LastX128,
            ,  // tokensOwed0（初始为0）
            // tokensOwed1（初始为0）
        ) = pool.getPosition(address(this));

        // 在 positions 映射中存储完整的仓位信息
        positions[positionId] = PositionInfo({
            id: positionId,                     // 仓位ID = NFT tokenId
            owner: params.recipient,            // NFT 所有者
            token0: params.token0,              // 代币0 地址
            token1: params.token1,              // 代币1 地址
            index: params.index,                // 池子索引
            fee: pool.fee(),                    // 池子手续费率
            liquidity: liquidity,               // 流动性数量
            tickLower: pool.tickLower(),        // 价格区间下限
            tickUpper: pool.tickUpper(),        // 价格区间上限
            tokensOwed0: 0,                     // 待收取的 token0 数量（初始0）
            tokensOwed1: 0,                     // 待收取的 token1 数量（初始0）
            feeGrowthInside0LastX128: feeGrowthInside0LastX128,  // token0 手续费快照
            feeGrowthInside1LastX128: feeGrowthInside1LastX128   // token1 手续费快照
        });
        // 什么时手续费快照
        // 公式：
        // 用户应得手续费 = (当前总手续费 - 用户快照) × 用户流动性比例

        // // 用户A：
        // 应得手续费 = (2000 - 1000) × (用户流动性 / 总流动性)

        // 函数结束，返回结果
        // 注意：实际代币转移发生在池子的回调函数中
    }

    modifier isAuthorizedForToken(uint256 tokenId) {
        address owner = ERC721.ownerOf(tokenId);
        require(_isAuthorized(owner, msg.sender, tokenId), "Not approved");
        _;
    }

    function burn(
        uint256 positionId
    )
        external
        override
        isAuthorizedForToken(positionId)
        returns (uint256 amount0, uint256 amount1)
    {
        PositionInfo storage position = positions[positionId];
        // 通过 isAuthorizedForToken 检查 positionId 是否有权限
        // 移除流动性，但是 token 还是保留在 pool 中，需要再调用 collect 方法才能取回 token
        // 通过 positionId 获取对应 LP 的流动性
        uint128 _liquidity = position.liquidity;
        // 调用 Pool 的方法给 LP 退流动性
        address _pool = poolManager.getPool(
            position.token0,
            position.token1,
            position.index
        );
        IPool pool = IPool(_pool);
        (amount0, amount1) = pool.burn(_liquidity);

        // 计算这部分流动性产生的手续费
        (
            ,
            uint256 feeGrowthInside0LastX128,
            uint256 feeGrowthInside1LastX128,
            ,

        ) = pool.getPosition(address(this));

        position.tokensOwed0 +=
            uint128(amount0) +
            uint128(
                FullMath.mulDiv(
                    feeGrowthInside0LastX128 -
                        position.feeGrowthInside0LastX128,
                    position.liquidity,
                    FixedPoint128.Q128
                )
            );

        position.tokensOwed1 +=
            uint128(amount1) +
            uint128(
                FullMath.mulDiv(
                    feeGrowthInside1LastX128 -
                        position.feeGrowthInside1LastX128,
                    position.liquidity,
                    FixedPoint128.Q128
                )
            );

        // 更新 position 的信息
        position.feeGrowthInside0LastX128 = feeGrowthInside0LastX128;
        position.feeGrowthInside1LastX128 = feeGrowthInside1LastX128;
        position.liquidity = 0;
    }

    function collect(
        uint256 positionId,
        address recipient
    )
        external
        override
        isAuthorizedForToken(positionId)
        returns (uint256 amount0, uint256 amount1)
    {
        // 通过 isAuthorizedForToken 检查 positionId 是否有权限
        // 调用 Pool 的方法给 LP 退流动性
        PositionInfo storage position = positions[positionId];
        address _pool = poolManager.getPool(
            position.token0,
            position.token1,
            position.index
        );
        IPool pool = IPool(_pool);
        (amount0, amount1) = pool.collect(
            recipient,
            position.tokensOwed0,
            position.tokensOwed1
        );

        // position 已经彻底没用了，销毁
        position.tokensOwed0 = 0;
        position.tokensOwed1 = 0;

        if (position.liquidity == 0) {
            _burn(positionId);
        }
    }
    // 在调用pool 的mint 函数后会回调这个函数
    // 通过这个回调函数，pool 会告诉用户需要转多少token0和token1 来铸造流动性
    function mintCallback(
        uint256 amount0,
        uint256 amount1,
        bytes calldata data
    ) external override {
        // 检查 callback 的合约地址是否是 Pool
        (address token0, address token1, uint32 index, address payer) = abi
            .decode(data, (address, address, uint32, address));
        address _pool = poolManager.getPool(token0, token1, index);
        require(_pool == msg.sender, "Invalid callback caller");

        // 在这里给 Pool 打钱，需要用户先 approve 足够的金额，这里才会成功
        if (amount0 > 0) {
            IERC20(token0).transferFrom(payer, msg.sender, amount0);
        }
        if (amount1 > 0) {
            IERC20(token1).transferFrom(payer, msg.sender, amount1);
        }
    }
}
