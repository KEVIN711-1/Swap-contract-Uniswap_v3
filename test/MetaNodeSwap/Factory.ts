import { loadFixture } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import { expect } from "chai";
import hre from "hardhat";

describe("Factory", function () {

  async function deployFixture() {
    console.log("部署 Factory 合约");
    const factory = await hre.viem.deployContract("Factory");
    const publicClient = await hre.viem.getPublicClient();
    console.log("Factory 部署完成");
    return { factory, publicClient };
  }

  it("createPool", async function () {
    console.log("\n开始测试：createPool");

    const { factory, publicClient } = await loadFixture(deployFixture);

    const tokenA: `0x${string}` = "0xEcd0D12E21805803f70de03B72B1C162dB0898d9";
    const tokenB: `0x${string}` = "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984";

    console.log("调用 createPool 创建池子");
    const hash = await factory.write.createPool([
      tokenA,
      tokenB,
      1,
      100000,
      3000,
    ]);

    console.log("等待交易确认");
    await publicClient.waitForTransactionReceipt({ hash });

    console.log("读取 PoolCreated 事件");
    const createEvents = await factory.getEvents.PoolCreated();
    console.log("事件数量：", createEvents.length);

    expect(createEvents).to.have.lengthOf(1);

    const event = createEvents[0];

    console.log("校验事件参数");
    expect(event.args.pool).to.match(/^0x[a-fA-F0-9]{40}$/);
    expect(event.args.token0).to.equal(tokenB); // 自动排序后
    expect(event.args.token1).to.equal(tokenA);
    expect(event.args.tickLower).to.equal(1);
    expect(event.args.tickUpper).to.equal(100000);
    expect(event.args.fee).to.equal(3000);

    console.log("使用 simulate 校验返回的 pool 地址");
    const poolAddress = await factory.simulate.createPool([
      tokenA,
      tokenB,
      1,
      100000,
      3000,
    ]);

    expect(poolAddress.result).to.match(/^0x[a-fA-F0-9]{40}$/);
    expect(poolAddress.result).to.equal(event.args.pool);

    console.log("createPool 测试结束");
  });

  it("createPool with same token", async function () {
    console.log("\n开始测试：相同 token 创建池");

    const { factory } = await loadFixture(deployFixture);

    const tokenA: `0x${string}` = "0xEcd0D12E21805803f70de03B72B1C162dB0898d9";
    const tokenB: `0x${string}` = "0xEcd0D12E21805803f70de03B72B1C162dB0898d9";

    console.log("使用相同 token 调用 createPool，期望 revert");
    await expect(
      factory.write.createPool([tokenA, tokenB, 1, 100000, 3000])
    ).to.be.rejectedWith("IDENTICAL_ADDRESSES");

    console.log("调用 getPool，同样期望 revert");
    await expect(
      factory.read.getPool([tokenA, tokenB, 3])
    ).to.be.rejectedWith("IDENTICAL_ADDRESSES");

    console.log("相同 token revert 校验通过");
  });
});
