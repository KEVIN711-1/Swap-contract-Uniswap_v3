import { loadFixture } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import { expect } from "chai";
import hre from "hardhat";
import { TickMath, encodeSqrtRatioX96 } from "@uniswap/v3-sdk";

describe("PositionManager", function () {
  async function deployFixture() {
    console.log("部署 PoolManager 和测试代币");
    const poolManager = await hre.viem.deployContract("PoolManager");
    const tokenA = await hre.viem.deployContract("TestToken");
    const tokenB = await hre.viem.deployContract("TestToken");
    const token0 = tokenA.address < tokenB.address ? tokenA : tokenB;
    const token1 = tokenA.address < tokenB.address ? tokenB : tokenA;
    const tickLower = TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(1, 1));
    const tickUpper = TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(40000, 1));
    const fee = 3000;

    const [owner] = await hre.viem.getWalletClients();
    const [sender] = await owner.getAddresses();
    console.log("钱包地址:", sender);

    console.log("创建并初始化池子");
    await poolManager.write.createAndInitializePoolIfNecessary([
      {
        token0: token0.address,
        token1: token1.address,
        tickLower: tickLower,
        tickUpper: tickUpper,
        fee,
        sqrtPriceX96: BigInt(encodeSqrtRatioX96(10000, 1).toString()),
      },
    ]);

    const createEvents = await poolManager.getEvents.PoolCreated();
    const poolAddress: `0x${string}` = createEvents[0].args.pool || "0x";
    const pool = await hre.viem.getContractAt("Pool" as string, poolAddress);
    console.log("池子地址:", poolAddress);

    console.log("部署 PositionManager");
    const manager = await hre.viem.deployContract("PositionManager", [
      poolManager.address,
    ]);
    const publicClient = await hre.viem.getPublicClient();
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

  it("mint && burn && collect", async function () {
    const { manager, sender, token0, token1, pool } = await loadFixture(
      deployFixture
    );

    const initBalanceValue = 1000n * 10n ** 18n;
    console.log("给 sender 打钱:", initBalanceValue.toString());
    await token0.write.mint([sender, initBalanceValue]);
    await token1.write.mint([sender, initBalanceValue]);

    console.log("sender approve 给 manager");
    await token0.write.approve([manager.address, initBalanceValue]);
    await token1.write.approve([manager.address, initBalanceValue]);

    console.log("mint 流动性");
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

    console.log("检查余额和 NFT 所有权");
    console.log("sender token0 余额:", (await token0.read.balanceOf([sender])).toString());
    console.log("池子 token0 余额:", (await token0.read.balanceOf([pool.address])).toString());
    console.log("NFT ownerOf 1:", await manager.read.ownerOf([1n]));

    console.log("burn 流动性并 collect");
    await manager.write.burn([1n]);
    await manager.write.collect([1n, sender]);
    console.log("burn 后 sender token0 余额:", (await token0.read.balanceOf([sender])).toString());

    expect(await token0.read.balanceOf([sender])).to.equal(
      999999999999999999999n
    );
  });

  it("collect with fee", async function () {
    const { pool, token0, token1, manager, sender } = await loadFixture(
      deployFixture
    );

    const initBalanceValue = 100000000000n * 10n ** 18n;
    console.log("给 sender 打钱:", initBalanceValue.toString());
    await token0.write.mint([sender, initBalanceValue]);
    await token1.write.mint([sender, initBalanceValue]);

    await token0.write.approve([manager.address, initBalanceValue]);
    await token1.write.approve([manager.address, initBalanceValue]);

    console.log("mint 多一些流动性");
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

    console.log("mint another 1000");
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

    console.log("部署 TestSwap 并交易");
    const testSwap = await hre.viem.deployContract("TestSwap");
    const minPrice = 1000;
    const minSqrtPriceX96: bigint = BigInt(
      encodeSqrtRatioX96(minPrice, 1).toString()
    );
    await token0.write.mint([testSwap.address, 300n * 10n ** 18n]);
    await testSwap.write.testSwap([
      testSwap.address,
      100n * 10n ** 18n,
      minSqrtPriceX96,
      pool.address,
      token0.address,
      token1.address,
    ]);

    console.log("burn 并 collect 流动性");
    await manager.write.burn([1n]);
    await manager.write.burn([2n]);
    console.log("burn 后 sender token0 余额:", (await token0.read.balanceOf([sender])).toString());

    await manager.write.collect([1n, sender]);
    console.log("collect 1 后 sender token0 余额:", (await token0.read.balanceOf([sender])).toString());

    await manager.write.collect([2n, sender]);
    console.log("collect 2 后 sender token0 余额:", (await token0.read.balanceOf([sender])).toString());
  });
});
