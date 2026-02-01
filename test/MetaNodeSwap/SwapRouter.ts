import { expect } from "chai";
import { viem } from "hardhat";
import hre from "hardhat";
import { encodeSqrtRatioX96, TickMath } from "@uniswap/v3-sdk";

describe("SwapRouter", function () {
  async function deployFixture() {
    console.log("部署两个测试代币 tokenA 和 tokenB");
    const tokenA = await hre.viem.deployContract("TestToken");
    const tokenB = await hre.viem.deployContract("TestToken");
    const token0 = tokenA.address < tokenB.address ? tokenA : tokenB;
    const token1 = tokenA.address < tokenB.address ? tokenB : tokenA;

    console.log("部署 PoolManager 合约");
    const poolManager = await viem.deployContract("PoolManager");

    const tickLower = TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(1, 1));
    const tickUpper = TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(40000, 1));
    const sqrtPriceX96 = BigInt(encodeSqrtRatioX96(10000, 1).toString());

    console.log("创建池子1，费率 0.3%");
    await poolManager.write.createAndInitializePoolIfNecessary([
      {
        token0: token0.address,
        token1: token1.address,
        tickLower,
        tickUpper,
        fee: 3000,
        sqrtPriceX96,
      },
    ]);

    console.log("创建池子2，费率 1%");
    await poolManager.write.createAndInitializePoolIfNecessary([
      {
        token0: token0.address,
        token1: token1.address,
        tickLower,
        tickUpper,
        fee: 10000,
        sqrtPriceX96,
      },
    ]);

    console.log("部署 SwapRouter 合约");
    const swapRouter = await viem.deployContract("SwapRouter", [
      poolManager.address,
    ]);

    console.log("部署 TestLP 合约并初始化流动性");
    const testLP = await viem.deployContract("TestLP");
    const initBalanceValue = 1000000000000n * 10n ** 18n;
    await token0.write.mint([testLP.address, initBalanceValue]);
    await token1.write.mint([testLP.address, initBalanceValue]);

    console.log("获取池子1地址并注入流动性");
    const pool1Address = await poolManager.read.getPool([token0.address, token1.address, 0]);
    await token0.write.approve([pool1Address, initBalanceValue]);
    await token1.write.approve([pool1Address, initBalanceValue]);
    await testLP.write.mint([testLP.address, 50000n * 10n ** 18n, pool1Address, token0.address, token1.address]);

    console.log("获取池子2地址并注入流动性");
    const pool2Address = await poolManager.read.getPool([token0.address, token1.address, 1]);
    await token0.write.approve([pool2Address, initBalanceValue]);
    await token1.write.approve([pool2Address, initBalanceValue]);
    await testLP.write.mint([testLP.address, 50000n * 10n ** 18n, pool2Address, token0.address, token1.address]);

    const [owner] = await hre.viem.getWalletClients();
    const [sender] = await owner.getAddresses();
    console.log("测试账户地址:", sender);

    return {
      swapRouter,
      token0,
      token1,
      sender,
    };
  }

it("exactInput", async function () {
    const { swapRouter, token0, token1, sender } = await deployFixture();
    
    console.log("\n========== exactInput 测试开始 ==========");
    
    // 给用户充值 token0，用于后续 swap 操作
    console.log("1. 准备阶段：给 sender 打入 token0 用于 swap");
    const initialToken0Balance = 1000000000000n * 10n ** 18n;
    await token0.write.mint([sender, initialToken0Balance]);
    
    // 授权 SwapRouter 合约可以动用用户的 token0
    await token0.write.approve([swapRouter.address, 100n * 10n ** 18n]);
    
    console.log("\n✅ 准备完成状态:");
    const beforeToken0 = await token0.read.balanceOf([sender]);
    const beforeToken1 = await token1.read.balanceOf([sender]);
    console.log("  swap前 sender token0 余额:", beforeToken0.toString());
    console.log("  swap前 sender token1 余额:", beforeToken1.toString());
    
    console.log("\n2. 执行 exactInput swap: token0 -> token1, amountIn = 10");
    console.log("  参数说明：");
    console.log("  tokenIn: token0.address - 输入代币");
    console.log("  tokenOut: token1.address - 输出代币");
    console.log("  amountIn: 10个token0 - 固定输入数量");
    console.log("  amountOutMinimum: 0 - 最小输出限制（无限制）");
    console.log("  indexPath: [0, 1] - 交易路径索引");
    console.log("  sqrtPriceLimitX96: 价格限制");
    console.log("  recipient: sender - 接收者");
    
    // 执行 exactInput swap：固定输入数量，输出数量根据市场价格确定
    await swapRouter.write.exactInput([
      {
        tokenIn: token0.address,
        tokenOut: token1.address,
        amountIn: 10n * 10n ** 18n,  // 固定输入10个token0
        amountOutMinimum: 0n,        // 最小输出为0（无限制）
        indexPath: [0, 1],           // 交易路径索引
        sqrtPriceLimitX96: BigInt(encodeSqrtRatioX96(100, 1).toString()),  // 价格限制：1:100
        recipient: sender,           // 输出代币接收者
        deadline: BigInt(Math.floor(Date.now() / 1000) + 1000),  // 交易截止时间
      },
    ]);

    console.log("\n✅ swap完成状态:");
    const afterToken0 = await token0.read.balanceOf([sender]);
    const afterToken1 = await token1.read.balanceOf([sender]);
    console.log("  swap后 sender token0 余额:", afterToken0.toString());
    console.log("  swap后 sender token1 余额:", afterToken1.toString());
    
    console.log("\n📈 变化对比:");
    const token0Used = beforeToken0 - afterToken0;
    const token1Gained = afterToken1 - beforeToken1;
    console.log("  token0 使用量:", token0Used.toString(), "(应为10)");
    console.log("  token1 获得量:", token1Gained.toString());
    
    const token1Amount = await token1.read.balanceOf([sender]);
    console.log("\nexactInput swap 后 sender token1 余额:", token1Amount.toString());
    
    // 验证实际输出是否符合预期（基于初始价格计算）
    // 手续费 = 输入金额 × 手续费率
    // const feeRate = 0.003;  // 0.3%
    // const fee = 10 * 0.003 = 0.03 token0
    // 实际用于交换的金额 = 10 - 0.03 = 9.97 token0
    // 
    expect(token1Amount).to.equal(97750848089103280585132n);
    
    console.log("\n✅ exactInput 测试完成");
  });

  it("exactOutput", async function () {
    const { swapRouter, token0, token1, sender } = await deployFixture();
    
    console.log("\n========== exactOutput 测试开始 ==========");
    
    console.log("1. 准备阶段：给 sender 打入 token0 用于 exactOutput swap");
    const initialToken0Balance = 1000000000000n * 10n ** 18n;
    await token0.write.mint([sender, initialToken0Balance]);
    
    // 授权 SwapRouter 使用用户的 token0（最多100个）
    await token0.write.approve([swapRouter.address, 100n * 10n ** 18n]);
    
    console.log("\n✅ 准备完成状态:");
    const beforeToken0 = await token0.read.balanceOf([sender]);
    const beforeToken1 = await token1.read.balanceOf([sender]);
    console.log("  swap前 sender token0 余额:", beforeToken0.toString());
    console.log("  swap前 sender token1 余额:", beforeToken1.toString());
    
    console.log("\n2. 执行 exactOutput swap: token0 -> token1, amountOut = 10");
    console.log("  参数说明：");
    console.log("  tokenIn: token0.address - 输入代币");
    console.log("  tokenOut: token1.address - 输出代币");
    console.log("  amountOut: 10个token1 - 固定输出数量");
    console.log("  amountInMaximum: 10个token0 - 最大输入限制");
    console.log("  indexPath: [0, 1] - 交易路径索引");
    console.log("  sqrtPriceLimitX96: 价格限制");
    console.log("  recipient: sender - 接收者");
    
    // 执行 exactOutput swap：固定输出数量，输入数量根据市场价格确定（不能超过最大值）
    await swapRouter.write.exactOutput([
      {
        tokenIn: token0.address,
        tokenOut: token1.address,
        amountOut: 10n * 10n ** 18n,       // 固定输出10个token1
        amountInMaximum: 10n * 10n ** 18n, // 最多使用10个token0
        indexPath: [0, 1],
        sqrtPriceLimitX96: BigInt(encodeSqrtRatioX96(100, 1).toString()),
        recipient: sender,
        deadline: BigInt(Math.floor(Date.now() / 1000) + 1000),
      },
    ]);

    console.log("\n✅ swap完成状态:");
    const afterToken0 = await token0.read.balanceOf([sender]);
    const afterToken1 = await token1.read.balanceOf([sender]);
    console.log("  swap后 sender token0 余额:", afterToken0.toString());
    console.log("  swap后 sender token1 余额:", afterToken1.toString());
    
    console.log("\n📈 变化对比:");
    const token0Used = beforeToken0 - afterToken0;
    const token1Gained = afterToken1 - beforeToken1;
    console.log("  token0 实际使用量:", token0Used.toString());
    console.log("  token1 实际获得量:", token1Gained.toString(), "(应为10)");
    console.log("  使用量是否在限制内?", token0Used <= 10n * 10n ** 18n);
    
    const token0Amount = await token0.read.balanceOf([sender]);
    const token1Amount = await token1.read.balanceOf([sender]);
    console.log("\nexactOutput swap 后 sender token0 余额:", token0Amount.toString());
    console.log("exactOutput swap 后 sender token1 余额:", token1Amount.toString());

    // 验证：token0使用量 ≈ 1.003011033103311（包含手续费）
    // token1获得量 = 10（精确输出）
    expect(1000000000000n * 10n ** 18n - token0Amount).to.equal(1003011033103311n);
    expect(token1Amount).to.equal(10000000000000000000n);
    
    console.log("\n✅ exactOutput 测试完成");
  });

  it("quoteExactInput", async function () {
    const { swapRouter, token0, token1 } = await deployFixture();
    
    console.log("\n========== quoteExactInput 测试开始 ==========");
    
    console.log("执行 quoteExactInput（模拟查询，不上链）");
    console.log("  查询：如果用10个token0换token1，能换到多少？");
    
    // 模拟调用：查询固定输入10个token0能换到多少token1
    const data = await swapRouter.simulate.quoteExactInput([
      {
        tokenIn: token0.address,
        tokenOut: token1.address,
        amountIn: 10n * 10n ** 18n,  // 输入10个token0
        indexPath: [0, 1],           // 交易路径
        sqrtPriceLimitX96: BigInt(encodeSqrtRatioX96(100, 1).toString()),  // 价格限制
      },
    ]);
    
    console.log("quoteExactInput 查询结果:", data.result.toString());
    console.log("  含义：10个token0 可兑换约", data.result.toString(), "个token1");
    
    // 验证查询结果与exactInput实际执行结果一致
    expect(data.result).to.equal(97750848089103280585132n);
    
    console.log("\n✅ quoteExactInput 测试完成");
  });
  // exactOutput vs 这个测试的对比表
  // 功能	exactOutput	这个测试的 quoteExactOutput
  // 目的	实际交易	只是查询
  // 价格保护	有 (amountInMax)	有 (sqrtPriceLimitX96)
  // 结果	真的换到代币	只告诉你需要多少
  // 类比	真的下单买手机	先问价，设好最高价
  // 核心	保证买到	保证不买贵
  it("quoteExactOutput", async function () {
    const { swapRouter, token0, token1 } = await deployFixture();
    
    console.log("\n========== quoteExactOutput 测试开始 ==========");
    
    console.log("执行 quoteExactOutput（模拟查询，不上链）");
    console.log("  查询：如果想得到10000个token1，需要多少token0？");
    
    // 模拟调用：查询要得到10000个token1需要多少token0
    const data = await swapRouter.simulate.quoteExactOutput([
      {
        tokenIn: token0.address,
        tokenOut: token1.address,
        amountOut: 10000n * 10n ** 18n,  // 输出10000个token1
        indexPath: [0, 1],               // 交易路径
        sqrtPriceLimitX96: BigInt(encodeSqrtRatioX96(100, 1).toString()),  // 价格限制
      },
    ]);
    
    console.log("quoteExactOutput 查询结果:", data.result.toString());
    console.log("  含义：得到10000个token1 需要约", data.result.toString(), "个token0");
    
    // 验证查询结果
    expect(data.result).to.equal(1005019065211667067n);
    
    console.log("\n✅ quoteExactOutput 测试完成");
  });
});
