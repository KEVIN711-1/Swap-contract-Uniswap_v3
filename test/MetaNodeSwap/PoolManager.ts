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

    console.log("重复创建 A-B 池 不应该创建成功");
    await manager.write.createAndInitializePoolIfNecessary([{
      token0: tokenA,
      token1: tokenB,
      fee: 3000,
      tickLower: TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(1, 1)),
      tickUpper: TickMath.getTickAtSqrtRatio(encodeSqrtRatioX96(10000, 1)),
      sqrtPriceX96: BigInt(encodeSqrtRatioX96(100, 1).toString()),
      // 注释：设置池的初始价格为 1 token1 = 100 token0，使用 Uniswap V3 特有的 Q64.96 平方根价格格式
      // 计算过程：
      // 1. 价格比率：100/1 = 100（表示 1 个 token1 价值 100 个 token0）
      // 2. 取平方根：√100 = 10
      // 3. 转换为 Q64.96 格式：10 × 2^96 = 792281625142643375935439503360
      // 4. 使用 BigInt 避免 JavaScript 精度损失
      // 最终值将作为 createAndInitializePoolIfNecessary 的初始价格参数
      // 注意：sqrtPriceX96 必须是 token1/token0 价格的平方根

    }]);
    console.log("重复创建完成");

    pools = await manager.read.getAllPools();
    console.log("重复创建后 pool 数量：", pools.length);
    // 重复创建后pool 的数量不应该增加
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
    // 最终pool 数量加一 = 2 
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
