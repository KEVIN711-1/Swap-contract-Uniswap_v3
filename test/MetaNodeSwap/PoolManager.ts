import { loadFixture } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import { expect } from "chai";
import hre from "hardhat";
import { TickMath, encodeSqrtRatioX96 } from "@uniswap/v3-sdk";

describe("PoolManager", function () {

  async function deployFixture() {
    console.log("部署 PoolManager 合约");
    const manager = await hre.viem.deployContract("PoolManager");
    console.log("部署完成");
    return { manager };
  }

  it("getPairs & getAllPools", async function () {
    console.log("\n开始测试：getPairs & getAllPools");

    const { manager } = await loadFixture(deployFixture);

    const tokenA: `0x${string}` = "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984";
    const tokenB: `0x${string}` = "0xEcd0D12E21805803f70de03B72B1C162dB0898d9";
    const tokenC: `0x${string}` = "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599";
    const tokenD: `0x${string}` = "0x6B175474E89094C44Da98b954EedeAC495271d0F";

    console.log("创建 A-B 池");
    await manager.write.createAndInitializePoolIfNecessary([{
      token0: tokenA,
      token1: tokenB,
      fee: 3000,
      tickLower: TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(1, 1)),
      tickUpper: TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(10000, 1)),
      sqrtPriceX96: BigInt(encodeSqrtRatioX96(100, 1).toString()),
    }]);
    console.log("A-B 池创建完成");

    let pools = await manager.read.getAllPools();
    console.log("当前 pool 数量：", pools.length);
    expect(pools.length).to.equal(1);

    console.log("重复创建 A-B 池");
    await manager.write.createAndInitializePoolIfNecessary([{
      token0: tokenA,
      token1: tokenB,
      fee: 3000,
      tickLower: TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(1, 1)),
      tickUpper: TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(10000, 1)),
      sqrtPriceX96: BigInt(encodeSqrtRatioX96(100, 1).toString()),
    }]);
    console.log("重复创建完成");

    pools = await manager.read.getAllPools();
    console.log("重复创建后 pool 数量：", pools.length);
    expect(pools.length).to.equal(1);

    console.log("创建 C-D 池");
    await manager.write.createAndInitializePoolIfNecessary([{
      token0: tokenC,
      token1: tokenD,
      fee: 2000,
      tickLower: TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(100, 1)),
      tickUpper: TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(5000, 1)),
      sqrtPriceX96: BigInt(encodeSqrtRatioX96(200, 1).toString()),
    }]);
    console.log("C-D 池创建完成");

    pools = await manager.read.getAllPools();
    console.log("最终 pool 数量：", pools.length);
    expect(pools.length).to.equal(2);

    const pairs = await manager.read.getPairs();
    console.log("pair 数量：", pairs.length);
    expect(pairs.length).to.equal(2);

    console.log("getPairs & getAllPools 测试结束");
  });

  it("token0 必须小于 token1", async function () {
    console.log("\n开始测试：token0 顺序校验");

    const { manager } = await loadFixture(deployFixture);

    const tokenA: `0x${string}` = "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984";
    const tokenB: `0x${string}` = "0xEcd0D12E21805803f70de03B72B1C162dB0898d9";

    console.log("使用错误顺序创建池，期望 revert");

    await expect(
      manager.write.createAndInitializePoolIfNecessary([{
        token0: tokenB,
        token1: tokenA,
        fee: 3000,
        tickLower: TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(1, 1)),
        tickUpper: TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(10000, 1)),
        sqrtPriceX96: BigInt(encodeSqrtRatioX96(100, 1).toString()),
      }])
    ).to.be.rejectedWith("token0 must be less than token1");

    console.log("revert 校验通过");
  });
});
