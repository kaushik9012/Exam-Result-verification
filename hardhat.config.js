require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
      viaIR: true,
    },
  },
  networks: {
    hardhat: {
      chainId: 31337,
      allowUnlimitedContractSize: true,
    },
    localhost: {
      url: "http://127.0.0.1:8545",
      chainId: 31337,
      allowUnlimitedContractSize: true,
    },
    sepolia: {
      url: process.env.SEPOLIA_RPC_URL || "",
      accounts:
        process.env.SEPOLIA_PRIVATE_KEY &&
        process.env.SEPOLIA_PRIVATE_KEY.length === 66 &&
        !process.env.SEPOLIA_PRIVATE_KEY.includes("YOUR")
          ? [process.env.SEPOLIA_PRIVATE_KEY]
          : [],
    },
  },
  gasReporter: {
    enabled: true,
    currency: "USD",
  },
};
