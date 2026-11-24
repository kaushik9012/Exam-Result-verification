import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { ethers } from 'ethers';
import contractConfig from '../contracts/ExamResultRegistry.json';

const Web3Context = createContext(null);

const EXPECTED_CHAIN_ID = contractConfig?.chainId || 31337;

export function Web3Provider({ children }) {
  const [provider, setProvider] = useState(null);
  const [signer, setSigner] = useState(null);
  const [account, setAccount] = useState(null);
  const [chainId, setChainId] = useState(null);
  const [contract, setContract] = useState(null);
  const [wrongNetwork, setWrongNetwork] = useState(false);

  const initFromSigner = useCallback(async (walletSigner, browserProvider) => {
    const network = await browserProvider.getNetwork();
    const currentChainId = Number(network.chainId);
    const address = await walletSigner.getAddress();

    setProvider(browserProvider);
    setSigner(walletSigner);
    setAccount(address);
    setChainId(currentChainId);
    setWrongNetwork(currentChainId !== EXPECTED_CHAIN_ID);

    if (currentChainId === EXPECTED_CHAIN_ID && contractConfig?.address) {
      const c = new ethers.Contract(contractConfig.address, contractConfig.abi, walletSigner);
      setContract(c);
      return c;
    }
    return null;
  }, []);

  const connectWallet = useCallback(async () => {
    if (!window.ethereum) {
      throw new Error('MetaMask is not installed');
    }

    const browserProvider = new ethers.BrowserProvider(window.ethereum);
    const accounts = await browserProvider.send('eth_requestAccounts', []);
    const walletSigner = await browserProvider.getSigner();
    await initFromSigner(walletSigner, browserProvider);

    return accounts[0];
  }, [initFromSigner]);

  const getWriteContract = useCallback(async () => {
    if (contract) return contract;
    if (!window.ethereum) throw new Error('MetaMask is not installed');

    const browserProvider = new ethers.BrowserProvider(window.ethereum);
    const walletSigner = await browserProvider.getSigner();
    const c = await initFromSigner(walletSigner, browserProvider);
    if (!c) {
      throw new Error(`Please switch MetaMask to the expected network (Chain ID: ${EXPECTED_CHAIN_ID}).`);
    }
    return c;
  }, [contract, initFromSigner]);

  // Auto-connect on mount if MetaMask already has an authorized account
  useEffect(() => {
    if (!window.ethereum) return;

    let isMounted = true;
    const checkConnection = async () => {
      try {
        const browserProvider = new ethers.BrowserProvider(window.ethereum);
        const accounts = await browserProvider.send('eth_accounts', []);
        if (accounts && accounts.length > 0 && isMounted) {
          const walletSigner = await browserProvider.getSigner();
          await initFromSigner(walletSigner, browserProvider);
        }
      } catch (err) {
        console.warn('Initial connection check:', err);
      }
    };

    checkConnection();

    return () => {
      isMounted = false;
    };
  }, [initFromSigner]);

  const switchNetwork = useCallback(async () => {
    if (!window.ethereum) return;
    try {
      await window.ethereum.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: '0x' + EXPECTED_CHAIN_ID.toString(16) }],
      });
    } catch (switchError) {
      if (switchError.code === 4902) {
        await window.ethereum.request({
          method: 'wallet_addEthereumChain',
          params: [{
            chainId: '0x' + EXPECTED_CHAIN_ID.toString(16),
            chainName: 'Hardhat Local',
            nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
            rpcUrls: ['http://127.0.0.1:8545'],
          }],
        });
      }
    }
  }, []);

  const signMessage = useCallback(async (message) => {
    if (!signer) {
      if (window.ethereum) {
        const browserProvider = new ethers.BrowserProvider(window.ethereum);
        const walletSigner = await browserProvider.getSigner();
        return await walletSigner.signMessage(message);
      }
      throw new Error('Wallet not connected');
    }
    return await signer.signMessage(message);
  }, [signer]);

  useEffect(() => {
    if (!window.ethereum) return;

    const handleAccountsChanged = (accounts) => {
      if (accounts.length === 0) {
        setAccount(null);
        setSigner(null);
        setContract(null);
      } else {
        window.location.reload();
      }
    };

    const handleChainChanged = () => {
      window.location.reload();
    };

    window.ethereum.on('accountsChanged', handleAccountsChanged);
    window.ethereum.on('chainChanged', handleChainChanged);

    return () => {
      window.ethereum.removeListener('accountsChanged', handleAccountsChanged);
      window.ethereum.removeListener('chainChanged', handleChainChanged);
    };
  }, []);

  const getReadContract = useCallback(() => {
    if (!contractConfig?.address) return null;
    const rpcProvider = new ethers.JsonRpcProvider('http://127.0.0.1:8545');
    return new ethers.Contract(contractConfig.address, contractConfig.abi, rpcProvider);
  }, []);

  return (
    <Web3Context.Provider value={{
      provider, signer, account, chainId, contract,
      wrongNetwork, connectWallet, getWriteContract, switchNetwork, signMessage,
      getReadContract, expectedChainId: EXPECTED_CHAIN_ID,
    }}>
      {children}
    </Web3Context.Provider>
  );
}

export function useWeb3() {
  const ctx = useContext(Web3Context);
  if (!ctx) throw new Error('useWeb3 must be used within Web3Provider');
  return ctx;
}
