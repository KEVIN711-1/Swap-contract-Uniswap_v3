import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox-viem";
import "@nomicfoundation/hardhat-verify";
import "hardhat-gas-reporter"

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  defaultNetwork: "hardhat",
  networks: {
    hardhat: {
    },
    sepolia: {
      url: "wss://sepolia.infura.io/ws/v3/c5daace64d64444790a8d4bdd7c027a6",
      accounts: ["2a18c62db90c2e2120d3a4a87ac4ea6574fcc476009792e29a9fb8e7b9d99e2f"], // 替换为你的钱包私钥
    },
  },
  etherscan: {
    apiKey: {
      sepolia: "",
    },
  },
};

module.exports = {
  default: config,
  gasReporter: {
    enable : true,
    currency: '$'
  }
}
