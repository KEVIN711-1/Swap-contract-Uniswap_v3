import { loadFixture } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import { expect } from "chai";
import hre from "hardhat";
import { TickMath, encodeSqrtRatioX96 } from "@uniswap/v3-sdk";

describe("Pool", function () {

  async function deployFixture() {
    console.log("\n部署 Factory / Token / Pool");

    const factory = await hre.viem.deployContract("Factory");
    const tokenA = await hre.viem.deployContract("TestToken");
    const tokenB = await hre.viem.deployContract("TestToken");

    const token0 = tokenA.address < tokenB.address ? tokenA : tokenB;
    const token1 = tokenA.address < tokenB.address ? tokenB : tokenA;

    const tickLower = TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(1, 1));
    const tickUpper = TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(40000, 1));
    const fee = 3000;

    const publicClient = await hre.viem.getPublicClient();

    console.log("创建 Pool");
    await factory.write.createPool([
      token0.address,
      token1.address,
      tickLower,
      tickUpper,
      fee,
    ]);

    const createEvents = await factory.getEvents.PoolCreated();
    const poolAddress: `0x${string}` = createEvents[0].args.pool || "0x";
    console.log("Pool 地址：", poolAddress);

    const pool = await hre.viem.getContractAt("Pool" as string, poolAddress);

    console.log("初始化 Pool 价格");
    const sqrtPriceX96 = encodeSqrtRatioX96(10000, 1);
    await pool.write.initialize([sqrtPriceX96]);

    console.log("Pool 初始化完成");

    return {
      token0,
      token1,
      factory,
      pool,
      publicClient,
      tickLower,
      tickUpper,
      fee,
      sqrtPriceX96: BigInt(sqrtPriceX96.toString()),
    };
  }

  it("pool info", async function () {
    console.log("\n开始测试：pool info");

    const { pool, token0, token1, tickLower, tickUpper, fee, sqrtPriceX96 } =
      await loadFixture(deployFixture);

    console.log("读取 pool 基础参数");

    expect(((await pool.read.token0()) as string).toLocaleLowerCase()).to.equal(
      token0.address
    );
    expect(((await pool.read.token1()) as string).toLocaleLowerCase()).to.equal(
      token1.address
    );
    expect(await pool.read.tickLower()).to.equal(tickLower);
    expect(await pool.read.tickUpper()).to.equal(tickUpper);
    expect(await pool.read.fee()).to.equal(fee);
    expect(await pool.read.sqrtPriceX96()).to.equal(sqrtPriceX96);

    console.log("pool info 校验完成");
  });

  it("mint and burn and collect", async function () {
    console.log("\n开始测试：mint / burn / collect");

    const { pool, token0, token1 } = await loadFixture(deployFixture);
    const testLP = await hre.viem.deployContract("TestLP");

    const initBalanceValue = 1000n * 10n ** 18n;

    console.log("给 LP 打 token");
    await token0.write.mint([testLP.address, initBalanceValue]);
    await token1.write.mint([testLP.address, initBalanceValue]);

    console.log("第一次 mint 流动性");
    await testLP.write.mint([
      testLP.address,
      20000000n,
      pool.address,
      token0.address,
      token1.address,
    ]);

    console.log("校验池子 token 余额");
    expect(await pool.read.liquidity()).to.equal(20000000n);

    console.log("第二次 mint 流动性");
    await testLP.write.mint([
      testLP.address,
      50000n,
      pool.address,
      token0.address,
      token1.address,
    ]);
    expect(await pool.read.liquidity()).to.equal(20050000n);

    console.log("burn 部分流动性");
    await testLP.write.burn([10000n, pool.address]);
    expect(await pool.read.liquidity()).to.equal(20040000n);

    console.log("创建第二个 LP");
    const testLP2 = await hre.viem.deployContract("TestLP");
    await token0.write.mint([testLP2.address, initBalanceValue]);
    await token1.write.mint([testLP2.address, initBalanceValue]);

    await testLP2.write.mint([
      testLP2.address,
      3000n,
      pool.address,
      token0.address,
      token1.address,
    ]);
    expect(await pool.read.liquidity()).to.equal(20043000n);

    console.log("LP1 全部 burn");
    await testLP.write.burn([20040000n, pool.address]);
    expect(await pool.read.liquidity()).to.equal(3000n);

    console.log("LP1 collect");
    await testLP.write.collect([testLP.address, pool.address]);

    console.log("mint / burn / collect 测试结束");
  });

  it("swap", async function () {
    console.log("\n开始测试：swap");

    const { pool, token0, token1, sqrtPriceX96 } = await loadFixture(
      deployFixture
    );

    const testLP = await hre.viem.deployContract("TestLP");

    const initBalanceValue = 100000000000n * 10n ** 18n;
    await token0.write.mint([testLP.address, initBalanceValue]);
    await token1.write.mint([testLP.address, initBalanceValue]);

    console.log("注入大量流动性");
    const liquidityDelta = 1000000000000000000000000000n;
    await testLP.write.mint([
      testLP.address,
      liquidityDelta,
      pool.address,
      token0.address,
      token1.address,
    ]);

    console.log("部署 Swap 合约");
    const testSwap = await hre.viem.deployContract("TestSwap");

    const minSqrtPriceX96 = BigInt(
      encodeSqrtRatioX96(1000, 1).toString()
    );

    console.log("给 swap 合约打 token0");
    await token0.write.mint([testSwap.address, 300n * 10n ** 18n]);

    console.log("simulate swap");
    const result = await testSwap.simulate.testSwap([
      testSwap.address,
      100n * 10n ** 18n,
      minSqrtPriceX96,
      pool.address,
      token0.address,
      token1.address,
    ]);

    console.log("执行 swap");
    await testSwap.write.testSwap([
      testSwap.address,
      100n * 10n ** 18n,
      minSqrtPriceX96,
      pool.address,
      token0.address,
      token1.address,
    ]);

    console.log("校验价格、流动性");
    expect(await pool.read.liquidity()).to.equal(liquidityDelta);

    console.log("swap 测试结束");
  });
});
