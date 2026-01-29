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
    console.log("给 sender 打入 token0 用于 swap");
    await token0.write.mint([sender, 1000000000000n * 10n ** 18n]);
    await token0.write.approve([swapRouter.address, 100n * 10n ** 18n]);

    console.log("执行 exactInput swap: token0 -> token1, amountIn = 10");
    await swapRouter.write.exactInput([
      {
        tokenIn: token0.address,
        tokenOut: token1.address,
        amountIn: 10n * 10n ** 18n,
        amountOutMinimum: 0n,
        indexPath: [0, 1],
        sqrtPriceLimitX96: BigInt(encodeSqrtRatioX96(100, 1).toString()),
        recipient: sender,
        deadline: BigInt(Math.floor(Date.now() / 1000) + 1000),
      },
    ]);

    const token1Amount = await token1.read.balanceOf([sender]);
    console.log("exactInput swap 后 sender token1 余额:", token1Amount.toString());
    expect(token1Amount).to.equal(97750848089103280585132n);
  });

  it("exactOutput", async function () {
    const { swapRouter, token0, token1, sender } = await deployFixture();
    console.log("给 sender 打入 token0 用于 exactOutput swap");
    await token0.write.mint([sender, 1000000000000n * 10n ** 18n]);
    await token0.write.approve([swapRouter.address, 100n * 10n ** 18n]);

    console.log("执行 exactOutput swap: token0 -> token1, amountOut = 10");
    await swapRouter.write.exactOutput([
      {
        tokenIn: token0.address,
        tokenOut: token1.address,
        amountOut: 10n * 10n ** 18n,
        amountInMaximum: 10n * 10n ** 18n,
        indexPath: [0, 1],
        sqrtPriceLimitX96: BigInt(encodeSqrtRatioX96(100, 1).toString()),
        recipient: sender,
        deadline: BigInt(Math.floor(Date.now() / 1000) + 1000),
      },
    ]);

    const token0Amount = await token0.read.balanceOf([sender]);
    const token1Amount = await token1.read.balanceOf([sender]);
    console.log("exactOutput swap 后 sender token0 余额:", token0Amount.toString());
    console.log("exactOutput swap 后 sender token1 余额:", token1Amount.toString());

    expect(1000000000000n * 10n ** 18n - token0Amount).to.equal(1003011033103311n);
    expect(token1Amount).to.equal(10000000000000000000n);
  });

  it("quoteExactInput", async function () {
    const { swapRouter, token0, token1 } = await deployFixture();
    console.log("执行 quoteExactInput");
    const data = await swapRouter.simulate.quoteExactInput([
      {
        tokenIn: token0.address,
        tokenOut: token1.address,
        amountIn: 10n * 10n ** 18n,
        indexPath: [0, 1],
        sqrtPriceLimitX96: BigInt(encodeSqrtRatioX96(100, 1).toString()),
      },
    ]);
    console.log("quoteExactInput result:", data.result.toString());
    expect(data.result).to.equal(97750848089103280585132n);
  });

  it("quoteExactOutput", async function () {
    const { swapRouter, token0, token1 } = await deployFixture();
    console.log("执行 quoteExactOutput");
    const data = await swapRouter.simulate.quoteExactOutput([
      {
        tokenIn: token0.address,
        tokenOut: token1.address,
        amountOut: 10000n * 10n ** 18n,
        indexPath: [0, 1],
        sqrtPriceLimitX96: BigInt(encodeSqrtRatioX96(100, 1).toString()),
      },
    ]);
    console.log("quoteExactOutput result:", data.result.toString());
    expect(data.result).to.equal(1005019065211667067n);
  });
});
