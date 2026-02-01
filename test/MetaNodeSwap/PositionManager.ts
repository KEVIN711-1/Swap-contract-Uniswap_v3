import { loadFixture } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import { expect } from "chai";
import hre from "hardhat";
import { TickMath, encodeSqrtRatioX96 } from "@uniswap/v3-sdk";

// 测试套件：PositionManager
describe("PositionManager", function () {
  // 部署测试环境
  async function deployFixture() {
    console.log("部署 PoolManager 和测试代币");
    
    // 部署合约
    const poolManager = await hre.viem.deployContract("PoolManager");
    const tokenA = await hre.viem.deployContract("TestToken");
    const tokenB = await hre.viem.deployContract("TestToken");
    
    // 确定 token0 和 token1（按地址排序，Uniswap V3要求）
    // 获取代币的地址
    const token0 = tokenA.address < tokenB.address ? tokenA : tokenB;
    const token1 = tokenA.address < tokenB.address ? tokenB : tokenA;
    
    // 计算价格区间对应的tick
    const tickLower = TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(1, 1));
    const tickUpper = TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(40000, 1));
    const fee = 3000; // 手续费率 0.3%

    // 获取测试账户
    // hre.viem.getWalletClients()：获取测试环境中所有可用的钱包
    // Hardhat 默认提供 20个测试账户，每个都有 10000 ETH 测试币
    // [owner]：数组解构，取第一个钱包作为 owner
    const [owner] = await hre.viem.getWalletClients();
    const [sender] = await owner.getAddresses();
    console.log("钱包地址:", sender);

    console.log("创建并初始化池子");
    // 创建并初始化Uniswap V3池子
    // 此时创建的池子还是空的，需要往里打钱，添加流动性
    await poolManager.write.createAndInitializePoolIfNecessary([
      {
        token0: token0.address,
        token1: token1.address,
        tickLower: tickLower,      // 价格区间下限
        tickUpper: tickUpper,      // 价格区间上限
        fee,                      // 手续费率
        sqrtPriceX96: BigInt(encodeSqrtRatioX96(10000, 1).toString()), // 初始价格
      },
    ]);

    // 从事件中获取创建的池子地址
    const createEvents = await poolManager.getEvents.PoolCreated();
    // createEvents 实例 ，获取“第一个”Pool创建的事件示例的参数中的pool
    //  获取第二个就是createEvents[1].args.pool
    const poolAddress: `0x${string}` = createEvents[0].args.pool || "0x";

    const pool = await hre.viem.getContractAt("Pool" as string, poolAddress);
    console.log("池子地址:", poolAddress);

    console.log("部署 PositionManager");
    // 部署PositionManager合约
    const manager = await hre.viem.deployContract("PositionManager", [
      poolManager.address,
    ]);
    const publicClient = await hre.viem.getPublicClient();
    
    // 返回测试环境
    return {
      token0,
      token1,
      manager,
      publicClient,
      poolManager,
      sender,
      pool,
    };
  }

  // 测试用例1：铸造、销毁流动性并收集手续费

  // positions[positionId] = PositionInfo({
  //     id: positionId,                     // 仓位ID = NFT tokenId
  //     owner: params.recipient,            // NFT 所有者
  //     token0: params.token0,              // 代币0 地址
  //     token1: params.token1,              // 代币1 地址
  //     index: params.index,                // 池子索引
  //     fee: pool.fee(),                    // 池子手续费率
  //     liquidity: liquidity,               // 流动性数量
  //     tickLower: pool.tickLower(),        // 价格区间下限
  //     tickUpper: pool.tickUpper(),        // 价格区间上限
  //     tokensOwed0: 0,                     // 待收取的 token0 数量（初始0）
  //     tokensOwed1: 0,                     // 待收取的 token1 数量（初始0）
  //     feeGrowthInside0LastX128: feeGrowthInside0LastX128,  // token0 手续费快照
  //     feeGrowthInside1LastX128: feeGrowthInside1LastX128   // token1 手续费快照
  // });

it("mint && burn && collect", async function () {
    const { manager, sender, token0, token1, pool } = await loadFixture(
      deployFixture
    );

    // 初始化余额
    const initBalanceValue = 1000n * 10n ** 18n;
    console.log("给 sender 打钱:", initBalanceValue.toString());
    
    // 铸造测试代币
    // 给当前的测试用户有sender 发放一些token0 和 token1 代币
    await token0.write.mint([sender, initBalanceValue]);
    await token1.write.mint([sender, initBalanceValue]);

    console.log("\n========== mint 前状态 ==========");
    console.log("用户 token0 余额:", (await token0.read.balanceOf([sender])).toString());
    console.log("用户 token1 余额:", (await token1.read.balanceOf([sender])).toString());
    console.log("池子 token0 余额:", (await token0.read.balanceOf([pool.address])).toString());
    console.log("池子 token1 余额:", (await token1.read.balanceOf([pool.address])).toString());
    // 查询池子流动性
    const beforeMintPoolPosition = await pool.read.getPosition([manager.address]);
    console.log("池子流动性 (PositionManager):", beforeMintPoolPosition[0].toString());

    console.log("\nsender approve 给 manager");
    // 授权PositionManager使用代币
    await token0.write.approve([manager.address, initBalanceValue]);
    await token1.write.approve([manager.address, initBalanceValue]);

    console.log("\nmint 流动性");
    // 铸造流动性，创建Uniswap V3头寸
    // 用户输入：设置最多愿意提供的 token0 和 token1 数量
    // 系统计算：基于当前价格和价格区间，计算最多能添加多少流动性
    // 反向推导：根据流动性数量计算实际需要的代币
    // 安全划转：只划转实际需要的代币，多余部分留在用户钱包
    await manager.write.mint([
      {
        token0: token0.address,
        token1: token1.address,
        index: 0,                           // 仓位索引 前端传入，这里模拟为0，表示对那个池子注入流动性
        recipient: sender,                  // 接收者
        amount0Desired: 1000n * 10n ** 18n, // 期望的token0数量 ？？
        amount1Desired: 1000n * 10n ** 18n, // 期望的token1数量 ？？
        deadline: BigInt(Date.now() + 3000), // 交易截止时间 ？？ 
      },
    ]);

    console.log("\n========== mint 后状态 ==========");
    // 检查余额变化
    console.log("用户 token0 余额:", (await token0.read.balanceOf([sender])).toString());
    console.log("用户 token1 余额:", (await token1.read.balanceOf([sender])).toString());
    console.log("池子 token0 余额:", (await token0.read.balanceOf([pool.address])).toString());
    console.log("池子 token1 余额:", (await token1.read.balanceOf([pool.address])).toString());
    console.log("NFT ownerOf 1:", await manager.read.ownerOf([1n]));
    // 查询池子流动性变化
    const afterMintPoolPosition = await pool.read.getPosition([manager.address]);
    console.log("池子流动性 (PositionManager):", afterMintPoolPosition[0].toString());
    console.log("流动性增加:", (afterMintPoolPosition[0] - beforeMintPoolPosition[0]).toString());
    // const array = [BigInt(1)]; == const array = [1n];

    console.log("\n========== burn 前状态 ==========");
    console.log("burn 前用户 token0 余额:", (await token0.read.balanceOf([sender])).toString());
    console.log("burn 前池子 token0 余额:", (await token0.read.balanceOf([pool.address])).toString());
    console.log("burn 前用户 token1 余额:", (await token1.read.balanceOf([sender])).toString());
    console.log("burn 前池子 token1 余额:", (await token1.read.balanceOf([pool.address])).toString());
    const beforeBurnPoolPosition = await pool.read.getPosition([manager.address]);
    console.log("burn 前池子流动性:", beforeBurnPoolPosition[0].toString());

    console.log("\nburn 流动性并 collect");
    // 销毁流动性（移除流动性）
    // burn() 的功能：
    // 1. 从池子中移除你的流动性
    // 2. 冻结你对应的代币资金
    // 3. 计算你应得的本金+手续费
    // 4. 但资金还留在池子里，等待collect()
    await manager.write.burn([1n]);
    
    console.log("\n========== burn 后 collect 前状态 ==========");
    console.log("burn 后用户 token0 余额:", (await token0.read.balanceOf([sender])).toString());
    console.log("burn 后池子 token0 余额:", (await token0.read.balanceOf([pool.address])).toString());
    console.log("burn 后用户 token1 余额:", (await token1.read.balanceOf([sender])).toString());
    console.log("burn 后池子 token1 余额:", (await token1.read.balanceOf([pool.address])).toString());    
    const afterBurnPoolPosition = await pool.read.getPosition([manager.address]);
    console.log("burn 后池子流动性:", afterBurnPoolPosition[0].toString());
    console.log("流动性减少:", (beforeBurnPoolPosition[0] - afterBurnPoolPosition[0]).toString());
    
    // 收集手续费
    await manager.write.collect([1n, sender]);
    
    console.log("\n========== collect 后最终状态 ==========");
    console.log("collect 后用户 token0 余额:", (await token0.read.balanceOf([sender])).toString());
    console.log("collect 后池子 token0 余额:", (await token0.read.balanceOf([pool.address])).toString());
    console.log("collect 后用户 token1 余额:", (await token1.read.balanceOf([sender])).toString());
    console.log("collect 后池子 token1 余额:", (await token1.read.balanceOf([pool.address])).toString());
    const finalPoolPosition = await pool.read.getPosition([manager.address]);
    console.log("最终池子流动性:", finalPoolPosition[0].toString());

    // 断言检查最终余额
    expect(await token0.read.balanceOf([sender])).to.equal(
      999999999999999999999n
    );
  });


  // 测试用例2：测试手续费收集功能
  it("collect with fee", async function () {
    const { pool, token0, token1, manager, sender } = await loadFixture(
      deployFixture
    );

    // ===============================
    // 0. 初始化资金
    // ===============================
    const initBalanceValue = 100000000000n * 10n ** 18n;
    console.log("给 sender 打钱:", initBalanceValue.toString());

    await token0.write.mint([sender, initBalanceValue]);
    await token1.write.mint([sender, initBalanceValue]);

    await token0.write.approve([manager.address, initBalanceValue]);
    await token1.write.approve([manager.address, initBalanceValue]);

    // ===============================
    // 1. 创建两个流动性头寸
    // ===============================
    console.log("\n1. 创建两个流动性头寸");
    console.log("mint前 池子流动性: 0");

    // --- 第一次 mint（大额） ---
    await manager.write.mint([
      {
        token0: token0.address,
        token1: token1.address,
        index: 0,
        recipient: sender,
        amount0Desired: initBalanceValue - 1000n * 10n ** 18n,
        amount1Desired: initBalanceValue - 1000n * 10n ** 18n,
        deadline: BigInt(Date.now() + 3000),
      },
    ]);

    const [afterMint1Liquidity] = await pool.read.getPosition([manager.address]);
    console.log("mint后 池子流动性:", afterMint1Liquidity.toString());

    const nft1 = await manager.read.positions([1n]);
    console.log("NFT #1 id:", nft1[0].toString());
    console.log("NFT #1 流动性:", nft1[6].toString());
    console.log("NFT #1 token 0 手续费快照:", nft1[11].toString());
    console.log("NFT #1 token 1 手续费快照:", nft1[12].toString());

    // --- 第二次 mint（小额） ---
    await manager.write.mint([
      {
        token0: token0.address,
        token1: token1.address,
        index: 0,
        recipient: sender,
        amount0Desired: 1000n * 10n ** 18n,
        amount1Desired: 1000n * 10n ** 18n,
        deadline: BigInt(Date.now() + 3000),
      },
    ]);

    const [afterMint2Liquidity] = await pool.read.getPosition([manager.address]);
    console.log("再mint后 池子总流动性:", afterMint2Liquidity.toString());

    const nft2 = await manager.read.positions([2n]);
    console.log("NFT #2 id:", nft2[0].toString());
    console.log("NFT #2 流动性:", nft2[6].toString());
    console.log("NFT #2 token 0 手续费快照:", nft2[11].toString());
    console.log("NFT #2 token 1 手续费快照:", nft2[12].toString());

    // ===============================
    // 2. 执行 swap 产生手续费
    // ===============================
    console.log("\n2. 执行交易产生手续费");

    const testSwap = await hre.viem.deployContract("TestSwap");

    const minPrice = 1000;
    const minSqrtPriceX96: bigint = BigInt(
      encodeSqrtRatioX96(minPrice, 1).toString()
    );

    await token0.write.mint([testSwap.address, 300n * 10n ** 18n]);

    const beforetk0SwapBalance = await token0.read.balanceOf([pool.address]);
    const beforetk1SwapBalance = await token1.read.balanceOf([pool.address]); // 这里应该是token1，不是token0

    // 关键修复：查询Pool的全局手续费变量，而不是getPosition的内部快照
    let beforeFeeGrowthGlobal0, beforeFeeGrowthGlobal1;
    beforeFeeGrowthGlobal0 = await pool.read.feeGrowthGlobal0X128();
    beforeFeeGrowthGlobal1 = await pool.read.feeGrowthGlobal1X128();


    console.log("✅ swap前状态:");
    console.log("  池子token0余额:", beforetk0SwapBalance.toString());
    console.log("  池子token1余额:", beforetk1SwapBalance.toString());
    console.log("  池子全局手续费累计(token0):", beforeFeeGrowthGlobal0.toString());
    console.log("  池子全局手续费累计(token1):", beforeFeeGrowthGlobal1.toString());

    await testSwap.write.testSwap([
      testSwap.address,
      100n * 10n ** 18n,
      minSqrtPriceX96,
      pool.address,
      token0.address,
      token1.address,
    ]);

    const aftertk0SwapBalance = await token0.read.balanceOf([pool.address]);
    const aftertk1SwapBalance = await token1.read.balanceOf([pool.address]);

    // 关键修复：查询swap后的全局手续费
    let afterFeeGrowthGlobal0, afterFeeGrowthGlobal1;
    afterFeeGrowthGlobal0 = await pool.read.feeGrowthGlobal0X128();
    afterFeeGrowthGlobal1 = await pool.read.feeGrowthGlobal1X128();

    console.log("\n✅ swap后状态:");
    console.log("  池子token0余额:", aftertk0SwapBalance.toString());
    console.log("  池子token1余额:", aftertk1SwapBalance.toString());
    console.log("  池子全局手续费累计(token0):", afterFeeGrowthGlobal0.toString());
    console.log("  池子全局手续费累计(token1):", afterFeeGrowthGlobal1.toString());

    const feeIncrease = aftertk0SwapBalance - beforetk0SwapBalance;
    const feeGrowthIncrease0 = afterFeeGrowthGlobal0 - beforeFeeGrowthGlobal0;
    const feeGrowthIncrease1 = afterFeeGrowthGlobal1 - beforeFeeGrowthGlobal1;
    console.log("\n📈 swap产生的增量:");
    console.log("  池子token0增加:", feeIncrease.toString());
    console.log("  全局手续费累计增加(token0):", feeGrowthIncrease0.toString(), "← 应该>0");
    console.log("  全局手续费累计增加(token1):", feeGrowthIncrease1.toString(), "← 应该=0（token0→token1交易）");

    // ===============================
    // 3. burn 流动性 会将流动性提供者的本金和利息保存在tokensOwed0 中 等待用户提取？
    // ===============================
    console.log("\n3. 销毁流动性 (burn)");

    const beforeBurnBalance = await token0.read.balanceOf([sender]);
    const beforeBurnPoolPosition = await pool.read.getPosition([manager.address]);
    const beforeBurnNft1 = await manager.read.positions([1n]);
    const beforeBurnNft2 = await manager.read.positions([2n]);

    console.log("✅ burn前状态:");
    console.log("  用户token0余额:", beforeBurnBalance.toString());
    console.log("  池子总流动性:", beforeBurnPoolPosition[0].toString());
    console.log("  NFT #1 tokensOwed0:", beforeBurnNft1[9].toString());
    console.log("  NFT #2 tokensOwed0:", beforeBurnNft2[9].toString());
    console.log("  NFT #1 流动性:", beforeBurnNft1[6].toString());
    console.log("  NFT #2 流动性:", beforeBurnNft2[6].toString());

    await manager.write.burn([1n]);
    await manager.write.burn([2n]);

    const afterBurnBalance = await token0.read.balanceOf([sender]);
    const afterBurnPoolPosition = await pool.read.getPosition([manager.address]);
    const afterBurnNft1 = await manager.read.positions([1n]);
    const afterBurnNft2 = await manager.read.positions([2n]);

    console.log("\n✅ burn后状态:");
    console.log("  用户token0余额:", afterBurnBalance.toString());
    console.log("  池子总流动性:", afterBurnPoolPosition[0].toString());
    console.log("  NFT #1 tokensOwed0:", afterBurnNft1[9].toString());
    console.log("  NFT #2 tokensOwed0:", afterBurnNft2[9].toString());
    console.log("  NFT #1 流动性:", afterBurnNft1[6].toString(), "(应为0)");
    console.log("  NFT #2 流动性:", afterBurnNft2[6].toString(), "(应为0)");

    console.log("\n📈 burn产生的增量:");
    console.log("  用户余额变化:", (afterBurnBalance - beforeBurnBalance).toString(), "(应为0，资金冻结)");
    console.log("  池子流动性变化:", (afterBurnPoolPosition[0] - beforeBurnPoolPosition[0]).toString(), "(应为负数)");
    console.log("  NFT #1 tokensOwed增加:", (afterBurnNft1[9] - beforeBurnNft1[9]).toString(), "(应得本金+手续费)");
    console.log("  NFT #2 tokensOwed增加:", (afterBurnNft2[9] - beforeBurnNft2[9]).toString(), "(应得本金+手续费)");

    // ===============================
    // 4. collect 手续费 提取burn 计算出来的本金和收益 然后体现到流动性提供者的账户
    // ===============================
    console.log("\n4. 收集手续费 (collect)");

    const beforeCollect1Balance = await token0.read.balanceOf([sender]);
    const beforeCollect1Nft1 = await manager.read.positions([1n]);
    const beforeCollect1PoolBalance = await token0.read.balanceOf([pool.address]);

    await manager.write.collect([1n, sender]);

    const afterCollect1Balance = await token0.read.balanceOf([sender]);
    const afterCollect1Nft1 = await manager.read.positions([1n]);
    const afterCollect1PoolBalance = await token0.read.balanceOf([pool.address]);

    console.log("\n✅ collect #1后状态:");
    console.log("  用户token0余额:", afterCollect1Balance.toString());
    console.log("  NFT #1 tokensOwed0:", afterCollect1Nft1[9].toString(), "(应为0)");
    console.log("  池子token0余额:", afterCollect1PoolBalance.toString());

    const collect1Increase = afterCollect1Balance - beforeCollect1Balance;
    const poolDecrease1 = beforeCollect1PoolBalance - afterCollect1PoolBalance;
    console.log("\n📈 collect #1提取:");
    console.log("  用户收到token0:", collect1Increase.toString());
    console.log("  池子减少token0:", poolDecrease1.toString());
    console.log("  提取金额 ≈ tokensOwed?", collect1Increase === beforeCollect1Nft1[9]);

    const beforeCollect2Balance = afterCollect1Balance;
    const beforeCollect2Nft2 = await manager.read.positions([2n]);
    const beforeCollect2PoolBalance = afterCollect1PoolBalance;

    await manager.write.collect([2n, sender]);

    const afterCollect2Balance = await token0.read.balanceOf([sender]);
    const afterCollect2Nft2 = await manager.read.positions([2n]);
    const afterCollect2PoolBalance = await token0.read.balanceOf([pool.address]);

    console.log("\n✅ collect #2后状态:");
    console.log("  用户token0余额:", afterCollect2Balance.toString());
    console.log("  NFT #2 tokensOwed0:", afterCollect2Nft2[9].toString(), "(应为0)");
    console.log("  池子token0余额:", afterCollect2PoolBalance.toString());

    const collect2Increase = afterCollect2Balance - beforeCollect2Balance;
    const poolDecrease2 = beforeCollect2PoolBalance - afterCollect2PoolBalance;
    console.log("\n📈 collect #2提取:");
    console.log("  用户收到token0:", collect2Increase.toString());
    console.log("  池子减少token0:", poolDecrease2.toString());
  });

});