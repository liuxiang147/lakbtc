require("dotenv").config();
require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");
require("@nomicfoundation/hardhat-verify");
require("solidity-coverage");

/** 私钥支持逗号分隔多账号 */
const accounts = (process.env.PRIVATE_KEY || "")
  .split(",")
  .map((k) => k.trim())
  .filter(Boolean);

const net = (url, chainId) => ({
  url: url || undefined,
  chainId,
  accounts,
  gasPrice: process.env.GAS_PRICE_GWEI ? Number(process.env.GAS_PRICE_GWEI) * 1e9 : "auto",
});

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "paris",
    },
  },
  defaultNetwork: "hardhat",
  networks: {
    hardhat: { allowUnlimitedContractSize: false, chainId: 31337 },
    localhost: { url: "http://127.0.0.1:8545", chainId: 31337 },
    ethereum: net(process.env.ETH_RPC_URL || "https://ethereum-rpc.publicnode.com", 1),
    sepolia: net(process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com", 11155111),
    holesky: net(process.env.HOLESKY_RPC_URL || "https://ethereum-holesky-rpc.publicnode.com", 17000),
    bsc: net(process.env.BSC_RPC_URL || "https://bsc-dataseed.binance.org", 56),
    bscTestnet: net(process.env.BSCTEST_RPC_URL || "https://data-seed-prebsc-1-s1.bnbchain.org:8545", 97),
    xlayer: net(process.env.XLAYER_RPC_URL || "https://rpc.xlayer.tech", 196),
    polygon: net(process.env.POLYGON_RPC_URL || "https://polygon-bor-rpc.publicnode.com", 137),
    base: net(process.env.BASE_RPC_URL || "https://mainnet.base.org", 8453),
    arbitrum: net(process.env.ARB_RPC_URL || "https://arb1.arbitrum.io/rpc", 42161),
  },
  etherscan: {
    apiKey: process.env.ETHERSCAN_API_KEY || process.env.BSCSCAN_API_KEY || "",
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    scripts: "./scripts",
    artifacts: "./artifacts",
    cache: "./cache",
  },
  mocha: { timeout: 120000 },
};
