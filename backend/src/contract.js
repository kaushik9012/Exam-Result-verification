'use strict';

const { ethers } = require('ethers');
const path = require('path');
const fs = require('fs');
const logger = require('./logger');

const CONFIG_PATH = path.resolve(__dirname, 'contracts', 'ExamResultRegistry.json');

let contract = null;
let provider = null;

/**
 * Lazily initialise and return the contract instance.
 * The config file (address + abi) is expected at runtime once the contract has been deployed.
 */
function getContract() {
  if (contract) {
    return contract;
  }

  if (!fs.existsSync(CONFIG_PATH)) {
    throw new Error(
      'Contract config not found at ' + CONFIG_PATH +
      '. Deploy the contract and place ExamResultRegistry.json there.'
    );
  }

  const contractConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
  const rpcUrl = process.env.RPC_URL || 'http://127.0.0.1:8545';

  provider = new ethers.JsonRpcProvider(rpcUrl);
  contract = new ethers.Contract(contractConfig.address, contractConfig.abi, provider);

  logger.info('Contract instance created', {
    address: contractConfig.address,
    rpcUrl,
  });

  return contract;
}

function getProvider() {
  if (!provider) {
    getContract(); // triggers provider init as a side-effect
  }
  return provider;
}

function setContract(instance) {
  contract = instance;
}

function setProvider(p) {
  provider = p;
}

function getAdminContract() {
  const p = getProvider();
  const privateKey = process.env.DEPLOYER_PRIVATE_KEY || '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
  const signer = new ethers.Wallet(privateKey, p);
  const contractConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
  return new ethers.Contract(contractConfig.address, contractConfig.abi, signer);
}

module.exports = { getContract, getProvider, getAdminContract, setContract, setProvider };
