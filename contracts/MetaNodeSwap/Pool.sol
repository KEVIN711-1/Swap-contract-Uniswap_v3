// SPDX-License-Identifier: GPL-2.0-or-later
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import "./libraries/SqrtPriceMath.sol";
import "./libraries/TickMath.sol";
import "./libraries/LiquidityMath.sol";
import "./libraries/LowGasSafeMath.sol";
import "./libraries/SafeCast.sol";
import "./libraries/TransferHelper.sol";
import "./libraries/SwapMath.sol";
import "./libraries/FixedPoint128.sol";

import "./interfaces/IPool.sol";
import "./interfaces/IFactory.sol";

contract Pool is IPool {
    using SafeCast for uint256;
    using LowGasSafeMath for int256;
    using LowGasSafeMath for uint256;

    // immutable 只初始化一次？
    // 可是每次部署合约的时候就只会初始化一次啊，还有多次初始化的情况吗? 
    // 使用这个关键字不多余吗？
    
    /// @inheritdoc IPool
    address public immutable override factory;
    /// @inheritdoc IPool
    address public immutable override token0;
    /// @inheritdoc IPool
    address public immutable override token1;
    /// @inheritdoc IPool
    uint24 public immutable override fee;
    /// @inheritdoc IPool
    int24 public immutable override tickLower;
    /// @inheritdoc IPool
    int24 public immutable override tickUpper;

    /// @inheritdoc IPool
    uint160 public override sqrtPriceX96;
    /// @inheritdoc IPool
    int24 public override tick;
    /// @inheritdoc IPool
    uint128 public override liquidity;

    /// @inheritdoc IPool
    uint256 public override feeGrowthGlobal0X128;
    /// @inheritdoc IPool
    uint256 public override feeGrowthGlobal1X128;

    struct Position {
        // 该 Position 拥有的流动性
        uint128 liquidity;
        // 可提取的 token0 数量
        uint128 tokensOwed0;
        // 可提取的 token1 数量
        uint128 tokensOwed1;
        // 上次提取手续费时的 feeGrowthGlobal0X128
        uint256 feeGrowthInside0LastX128;
        // 上次提取手续费是的 feeGrowthGlobal1X128
        uint256 feeGrowthInside1LastX128;
    }

    // 用一个 mapping 来存放所有 Position 的信息
    mapping(address => Position) public positions;

    function getPosition(
        address owner
    )
        external
        view
        override
        returns (
            uint128 _liquidity,
            uint256 feeGrowthInside0LastX128,
            uint256 feeGrowthInside1LastX128,
            uint128 tokensOwed0,
            uint128 tokensOwed1
        )
    {
        return (
            positions[owner].liquidity,
            positions[owner].feeGrowthInside0LastX128,
            positions[owner].feeGrowthInside1LastX128,
            positions[owner].tokensOwed0,
            positions[owner].tokensOwed1
        );
    }

    constructor() {
        // constructor 中初始化 immutable 的常量
        // Factory 创建 Pool 时会通 new Pool{salt: salt}() 的方式创建 Pool 合约，通过 salt 指定 Pool 的地址，这样其他地方也可以推算出 Pool 的地址
        // 参数通过读取 Factory 合约的 parameters 获取
        // 不通过构造函数传入，因为 CREATE2 会根据 initcode 计算出新地址（new_address = hash(0xFF, sender, salt, bytecode)），带上参数就不能计算出稳定的地址了
        (factory, token0, token1, tickLower, tickUpper, fee) = IFactory(
            msg.sender
        ).parameters();
    }

    function initialize(uint160 sqrtPriceX96_) external override {
        require(sqrtPriceX96 == 0, "INITIALIZED");
        // 通过价格获取 tick，判断 tick 是否在 tickLower 和 tickUpper 之间
        tick = TickMath.getTickAtSqrtPrice(sqrtPriceX96_);
        require(
            tick >= tickLower && tick < tickUpper,
            "sqrtPriceX96 should be within the range of [tickLower, tickUpper)"
        );
        // 初始化 Pool 的 sqrtPriceX96
        sqrtPriceX96 = sqrtPriceX96_;
    }

    struct ModifyPositionParams {
        // the address that owns the position
        address owner;
        // any change in liquidity
        int128 liquidityDelta;
    }

    function _modifyPosition(
        ModifyPositionParams memory params
    ) private returns (int256 amount0, int256 amount1) {
        // 通过新增的流动性计算 amount0 和 amount1
        // 参考 UniswapV3 的代码

        amount0 = SqrtPriceMath.getAmount0Delta(
            sqrtPriceX96,
            TickMath.getSqrtPriceAtTick(tickUpper),
            params.liquidityDelta
        );

        amount1 = SqrtPriceMath.getAmount1Delta(
            TickMath.getSqrtPriceAtTick(tickLower),
            sqrtPriceX96,
            params.liquidityDelta
        );
        Position storage position = positions[params.owner];

        // 提取手续费，计算从上一次提取到当前的手续费
        uint128 tokensOwed0 = uint128(
            FullMath.mulDiv(
                feeGrowthGlobal0X128 - position.feeGrowthInside0LastX128,
                position.liquidity,
                FixedPoint128.Q128
            )
        );
        uint128 tokensOwed1 = uint128(
            FullMath.mulDiv(
                feeGrowthGlobal1X128 - position.feeGrowthInside1LastX128,
                position.liquidity,
                FixedPoint128.Q128
            )
        );

        // 更新提取手续费的记录，同步到当前最新的 feeGrowthGlobal0X128，代表都提取完了
        position.feeGrowthInside0LastX128 = feeGrowthGlobal0X128;
        position.feeGrowthInside1LastX128 = feeGrowthGlobal1X128;
        // 把可以提取的手续费记录到 tokensOwed0 和 tokensOwed1 中
        // LP 可以通过 collect 来最终提取到用户自己账户上
        if (tokensOwed0 > 0 || tokensOwed1 > 0) {
            position.tokensOwed0 += tokensOwed0;
            position.tokensOwed1 += tokensOwed1;
        }

        // 修改 liquidity
        liquidity = LiquidityMath.addDelta(liquidity, params.liquidityDelta);
        position.liquidity = LiquidityMath.addDelta(
            position.liquidity,
            params.liquidityDelta
        );
    }

    /// @dev Get the pool's balance of token0
    /// @dev This function is gas optimized to avoid a redundant extcodesize check in addition to the returndatasize
    /// check
    function balance0() private view returns (uint256) {
        (bool success, bytes memory data) = token0.staticcall(
            abi.encodeWithSelector(IERC20.balanceOf.selector, address(this))
        );
        require(success && data.length >= 32);
        return abi.decode(data, (uint256));
    }

    /**
     * @notice 获取代币1的余额
     * @dev 使用低级别的staticcall直接查询ERC20代币余额，避免依赖外部库
     * @return 当前合约持有的代币1数量
     */
    function balance1() private view returns (uint256) {
        // 使用staticcall进行只读调用，不消耗Gas（因为是view函数）
        // staticcall是EVM的低级调用，不会修改状态，比直接调用balanceOf更底层
        (bool success, bytes memory data) = token1.staticcall(
            // 编码函数调用：IERC20.balanceOf(address(this))
            // balanceOf.selector 是函数选择器（0x70a08231）
            abi.encodeWithSelector(IERC20.balanceOf.selector, address(this))
        );
        
        // 安全检查：
        // 1. 确保调用成功（代币合约存在且函数正常执行）
        // 2. 确保返回数据至少有32字节（一个uint256的长度）
        require(success && data.length >= 32, "Balance query failed");
        
        // 解码返回数据：将bytes解码为uint256类型
        return abi.decode(data, (uint256));
    }

    /**
     * @notice 向池子中添加流动性（铸造流动性代币）
     * @dev 这是Uniswap V3核心的流动性添加函数，采用"先计算，后回调，再验证"的安全模式
     * @param recipient 流动性接收者地址（通常是PositionManager合约）
     * @param amount 要添加的流动性数量（流动性单位，不是代币数量）
     * @param data 回调数据，包含代币地址、池子索引和支付者信息
     * @return amount0 实际使用的token0数量
     * @return amount1 实际使用的token1数量
     */
    function mint(
        address recipient,
        uint128 amount,      // 流动性数量（基于当前价格和区间计算的抽象单位）
        bytes calldata data  // 编码的回调数据：用于在回调中验证和转移代币
    ) external override returns (uint256 amount0, uint256 amount1) {
        // ============================================
        // 第一步：基本参数验证
        // ============================================
        // 防止添加0流动性，避免无效交易浪费Gas
        require(amount > 0, "Mint amount must be greater than 0");
        
        // ============================================
        // 第二步：计算需要的代币数量
        // ============================================
        // 核心计算：根据要添加的流动性数量，计算需要多少token0和token1
        // 考虑因素：当前价格、价格区间、流动性Delta（正数表示增加）
        (int256 amount0Int, int256 amount1Int) = _modifyPosition(
            ModifyPositionParams({
                owner: recipient,           // 流动性所有者（在Pool中记录为PositionManager）
                liquidityDelta: int128(amount)  // 流动性变化量：正值表示添加
            })
        );
        
        // 将int256转换为uint256（因为计算结果可能是负数，但在mint场景下应该是正数）
        // 这里的amount0/amount1表示池子需要从用户那里收取的代币数量
        amount0 = uint256(amount0Int);
        amount1 = uint256(amount1Int);
        
        // ============================================
        // 第三步：记录当前余额基准（用于后续验证）
        // ============================================
        uint256 balance0Before;
        uint256 balance1Before;
        
        // 只有当某种代币需要时，才记录当前余额
        // 如果当前价格在区间外，可能只需要一种代币
        if (amount0 > 0) balance0Before = balance0();  // 记录添加前的token0余额
        if (amount1 > 0) balance1Before = balance1();  // 记录添加前的token1余额
        
        // ============================================
        // 第四步：回调调用者获取代币（关键步骤！）
        // ============================================
        // 这是Uniswap V3的核心设计模式 - "回调模式"
        // 执行顺序：先调用回调函数获取代币，再验证代币是否到账
        // msg.sender 应该是 PositionManager 合约地址
        IMintCallback(msg.sender).mintCallback(amount0, amount1, data);
        // mintCallback 内部会：
        // 1. 解码data获取代币地址和支付者
        // 2. 从支付者转移代币到本合约（Pool）
        // 3. 验证调用者身份防止攻击
        
        // ============================================
        // 第五步：验证代币已正确到账
        // ============================================
        // 安全验证：检查池子余额是否按要求增加
        // 使用 <= 而不是 ==，允许用户多转一些代币（多余的会增加其流动性份额）
        
        // 验证token0到账情况
        if (amount0 > 0)
            // 公式：之前的余额 + 应收金额 ≤ 当前余额
            require(balance0Before.add(amount0) <= balance0(), "M0");
            // 错误代码"M0"表示Mint token0不足（简短错误码节省Gas）
        
        // 验证token1到账情况  
        if (amount1 > 0)
            // 公式：之前的余额 + 应收金额 ≤ 当前余额
            require(balance1Before.add(amount1) <= balance1(), "M1");
            // 错误代码"M1"表示Mint token1不足
        
        // ============================================
        // 第六步：记录事件（用于链下监控和前端展示）
        // ============================================
        // 事件参数：
        // msg.sender - 调用者（PositionManager）
        // recipient - 流动性接收者（也是PositionManager）
        // amount - 添加的流动性数量
        // amount0 - 实际使用的token0数量
        // amount1 - 实际使用的token1数量
        emit Mint(msg.sender, recipient, amount, amount0, amount1);
        
        // 函数返回实际使用的代币数量
        // 这些数量可能小于用户授权的数量（如果价格变动或超出范围）
    }

    function collect(
        address recipient,
        uint128 amount0Requested,
        uint128 amount1Requested
    ) external override returns (uint128 amount0, uint128 amount1) {
        // 获取当前用户的 position
        Position storage position = positions[msg.sender];

        // 把钱退给用户 recipient
        amount0 = amount0Requested > position.tokensOwed0
            ? position.tokensOwed0
            : amount0Requested;
        amount1 = amount1Requested > position.tokensOwed1
            ? position.tokensOwed1
            : amount1Requested;

        if (amount0 > 0) {
            position.tokensOwed0 -= amount0;
            TransferHelper.safeTransfer(token0, recipient, amount0);
        }
        if (amount1 > 0) {
            position.tokensOwed1 -= amount1;
            TransferHelper.safeTransfer(token1, recipient, amount1);
        }

        emit Collect(msg.sender, recipient, amount0, amount1);
    }

    function burn(
        uint128 amount
    ) external override returns (uint256 amount0, uint256 amount1) {
        require(amount > 0, "Burn amount must be greater than 0");
        require(
            amount <= positions[msg.sender].liquidity,
            "Burn amount exceeds liquidity"
        );
        // 修改 positions 中的信息
        (int256 amount0Int, int256 amount1Int) = _modifyPosition(
            ModifyPositionParams({
                owner: msg.sender,
                liquidityDelta: -int128(amount)
            })
        );
        // 获取燃烧后的 amount0 和 amount1
        amount0 = uint256(-amount0Int);
        amount1 = uint256(-amount1Int);

        if (amount0 > 0 || amount1 > 0) {
            (
                positions[msg.sender].tokensOwed0,
                positions[msg.sender].tokensOwed1
            ) = (
                positions[msg.sender].tokensOwed0 + uint128(amount0),
                positions[msg.sender].tokensOwed1 + uint128(amount1)
            );
        }

        emit Burn(msg.sender, amount, amount0, amount1);
    }

    // 交易中需要临时存储的变量
    struct SwapState {
        // the amount remaining to be swapped in/out of the input/output asset
        int256 amountSpecifiedRemaining;
        // the amount already swapped out/in of the output/input asset
        int256 amountCalculated;
        // current sqrt(price)
        uint160 sqrtPriceX96;
        // the global fee growth of the input token
        uint256 feeGrowthGlobalX128;
        // 该交易中用户转入的 token0 的数量
        uint256 amountIn;
        // 该交易中用户转出的 token1 的数量
        uint256 amountOut;
        // 该交易中的手续费，如果 zeroForOne 是 ture，则是用户转入 token0，单位是 token0 的数量，反正是 token1 的数量
        uint256 feeAmount;
    }

    function swap(
        address recipient,
        bool zeroForOne,
        int256 amountSpecified,
        uint160 sqrtPriceLimitX96,
        bytes calldata data
    ) external override returns (int256 amount0, int256 amount1) {
        // amountSpecified 不能为 0
        // > 0 表示 exactInput（用户指定输入数量）
        // < 0 表示 exactOutput（用户指定输出数量）
        require(amountSpecified != 0, "AS");

        /**
         * zeroForOne 的含义：
         * true  : token0 -> token1
         * false : token1 -> token0
         *
         * 数学视角（以 zeroForOne == true 为例）：
         * 用户增加 token0（Δx > 0）
         * 池子减少 token1（Δy < 0）
         * 价格 P = token1 / token0 下降
         * sqrt(P) 下降
         */
        require(
            zeroForOne
                ? sqrtPriceLimitX96 < sqrtPriceX96 &&
                    sqrtPriceLimitX96 > TickMath.MIN_SQRT_PRICE
                : sqrtPriceLimitX96 > sqrtPriceX96 &&
                    sqrtPriceLimitX96 < TickMath.MAX_SQRT_PRICE,
            "SPL"
        );

        // exactInput: 用户是否指定的是“输入数量”
        bool exactInput = amountSpecified > 0;

        /**
         * SwapState 保存 swap 过程中间态
         *
         * sqrtPriceX96:
         *   当前价格的平方根 √P（Q96 定点数）
         *
         * liquidity:
         *   L，流动性强度
         *
         * v3 中不直接维护 x、y
         * 而是通过：
         *   x = L / √P
         *   y = L * √P
         */
        SwapState memory state = SwapState({
            amountSpecifiedRemaining: amountSpecified,
            amountCalculated: 0,
            sqrtPriceX96: sqrtPriceX96,
            feeGrowthGlobalX128: zeroForOne
                ? feeGrowthGlobal0X128
                : feeGrowthGlobal1X128,
            amountIn: 0,
            amountOut: 0,
            feeAmount: 0
        });

        /**
         * 计算当前 tick 区间的价格边界
         *
         * tickLower / tickUpper
         * 对应一个“价格区间”
         *
         * 在 Uniswap v3 中：
         *   L 只在当前 tick 区间内恒定
         *   一旦价格触碰边界，就要切换 tick
         */
        uint160 sqrtPriceX96Lower = TickMath.getSqrtPriceAtTick(tickLower);
        uint160 sqrtPriceX96Upper = TickMath.getSqrtPriceAtTick(tickUpper);

        /**
         * 计算池子允许到达的极限价格
         *
         * zeroForOne == true:
         *   √P 只能下降，最低不能低于 tickLower
         *
         * zeroForOne == false:
         *   √P 只能上升，最高不能超过 tickUpper
         */
        uint160 sqrtPriceX96PoolLimit = zeroForOne
            ? sqrtPriceX96Lower
            : sqrtPriceX96Upper;

        /**
         * === 核心数学逻辑 ===
         *
         * computeSwapStep 实际解的是：
         *
         * 对于 zeroForOne（token0 -> token1）：
         *
         *   Δx = L * (1/√P' - 1/√P)
         *   Δy = L * (√P - √P')
         *
         * 并保证：
         *   (L / √P') * (L * √P') = L²
         *
         * 对应你最初的类比公式：
         *   x * y = (x + Δx) * (y - Δy) = k
         *
         * 其中：
         *   x = L / √P
         *   y = L * √P
         *   k = L²
         */
        (
            state.sqrtPriceX96,
            state.amountIn,
            state.amountOut,
            state.feeAmount
        ) = SwapMath.computeSwapStep(
            sqrtPriceX96,
            (
                zeroForOne
                    ? sqrtPriceX96PoolLimit < sqrtPriceLimitX96
                    : sqrtPriceX96PoolLimit > sqrtPriceLimitX96
            )
                ? sqrtPriceLimitX96
                : sqrtPriceX96PoolLimit,
            liquidity,
            amountSpecified,
            fee
        );

        // 更新池子的价格（√P）
        sqrtPriceX96 = state.sqrtPriceX96;

        // 根据新的 √P 反推出 tick
        tick = TickMath.getTickAtSqrtPrice(state.sqrtPriceX96);

        /**
         * 手续费的处理：
         *
         * feeAmount 是从 amountIn 中切出来的
         * 不影响 L² 的恒定关系
         *
         * 本质：
         *   用户实际推动价格的 Δx = amountIn - fee
         */
        state.feeGrowthGlobalX128 += FullMath.mulDiv(
            state.feeAmount,
            FixedPoint128.Q128,
            liquidity
        );

        // 更新全局手续费累积值
        if (zeroForOne) {
            feeGrowthGlobal0X128 = state.feeGrowthGlobalX128;
        } else {
            feeGrowthGlobal1X128 = state.feeGrowthGlobalX128;
        }

        /**
         * 根据 exactInput / exactOutput
         * 结算用户还剩多少未消耗的 amount
         */
        if (exactInput) {
            state.amountSpecifiedRemaining -= (state.amountIn + state.feeAmount)
                .toInt256();
            state.amountCalculated = state.amountCalculated.sub(
                state.amountOut.toInt256()
            );
        } else {
            state.amountSpecifiedRemaining += state.amountOut.toInt256();
            state.amountCalculated = state.amountCalculated.add(
                (state.amountIn + state.feeAmount).toInt256()
            );
        }

        /**
         * 最终输出：
         *
         * 正数：用户转入池子
         * 负数：池子转给用户
         */
        (amount0, amount1) = zeroForOne == exactInput
            ? (
                amountSpecified - state.amountSpecifiedRemaining,
                state.amountCalculated
            )
            : (
                state.amountCalculated,
                amountSpecified - state.amountSpecifiedRemaining
            );

        /**
         * 回调 + 资产结算
         */
        if (zeroForOne) {
            uint256 balance0Before = balance0();
            ISwapCallback(msg.sender).swapCallback(amount0, amount1, data);
            require(balance0Before.add(uint256(amount0)) <= balance0(), "IIA");

            // 池子向用户转出 token1
            if (amount1 < 0)
                TransferHelper.safeTransfer(
                    token1,
                    recipient,
                    uint256(-amount1)
                );
        } else {
            uint256 balance1Before = balance1();
            ISwapCallback(msg.sender).swapCallback(amount0, amount1, data);
            require(balance1Before.add(uint256(amount1)) <= balance1(), "IIA");

            // 池子向用户转出 token0
            if (amount0 < 0)
                TransferHelper.safeTransfer(
                    token0,
                    recipient,
                    uint256(-amount0)
                );
        }

        // 事件：记录 swap 结果
        emit Swap(
            msg.sender,
            recipient,
            amount0,
            amount1,
            sqrtPriceX96,
            liquidity,
            tick
        );
    }

}
