'use strict';

const { spawn } = require('child_process');
const http = require('http');
const { ethers } = require('ethers');

const HARDHAT_PORT = 8546;
const PROXY_PORT = 8545;
const TARGET_URL = `http://127.0.0.1:${HARDHAT_PORT}`;

console.log(`[Examledger] Starting Hardhat node on port ${HARDHAT_PORT}...`);
const isWindows = process.platform === 'win32';
const npxCmd = isWindows ? 'npx.cmd' : 'npx';
const hardhatProcess = spawn(npxCmd, ['hardhat', 'node', '--port', String(HARDHAT_PORT)], {
  stdio: 'inherit',
  shell: isWindows,
});

hardhatProcess.on('error', (err) => {
  console.error('[Examledger] Failed to start Hardhat node:', err.message);
  process.exit(1);
});

hardhatProcess.on('exit', (code) => {
  console.log(`[Examledger] Hardhat node exited with code ${code}`);
  process.exit(code || 0);
});

async function handleSendRawTransaction(params) {
  const rawTx = Array.isArray(params) ? params[0] : null;
  if (!rawTx || typeof rawTx !== 'string') return;

  try {
    const tx = ethers.Transaction.from(rawTx);
    if (!tx.from || tx.nonce === undefined) return;

    // Fetch current on-chain nonce from Hardhat
    const countRes = await fetch(TARGET_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_getTransactionCount',
        params: [tx.from, 'latest'],
      }),
    });
    const countData = await countRes.json();
    const currentNonce = Number(countData.result);

    if (tx.nonce > currentNonce) {
      const hexNonce = '0x' + tx.nonce.toString(16);
      console.log(`[RPC Proxy] Nonce mismatch for ${tx.from}: on-chain ${currentNonce} < metamask ${tx.nonce}. Auto-syncing to ${hexNonce}...`);

      const syncRes = await fetch(TARGET_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'hardhat_setNonce',
          params: [tx.from, hexNonce],
        }),
      });
      const syncData = await syncRes.json();
      console.log(`[RPC Proxy] Nonce synced:`, syncData.result ? 'SUCCESS' : syncData.error);
    }
  } catch (err) {
    console.warn(`[RPC Proxy] Transaction inspect failed:`, err.message);
  }
}

// Start Proxy Server
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE');
  res.setHeader('Access-Control-Allow-Headers', '*');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('Examledger RPC Auto-Sync Proxy Active');
    return;
  }

  let bodyChunks = [];
  req.on('data', (chunk) => bodyChunks.push(chunk));
  req.on('end', async () => {
    try {
      const rawBody = Buffer.concat(bodyChunks).toString();
      let parsed;
      try {
        parsed = JSON.parse(rawBody);
      } catch {}

      if (parsed) {
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && item.method === 'eth_sendRawTransaction') {
              await handleSendRawTransaction(item.params);
            }
          }
        } else if (parsed.method === 'eth_sendRawTransaction') {
          await handleSendRawTransaction(parsed.params);
        }
      }

      // Forward request to Hardhat node
      const forwardRes = await fetch(TARGET_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: rawBody,
      });

      const forwardData = await forwardRes.text();
      res.writeHead(forwardRes.status, { 'Content-Type': 'application/json' });
      res.end(forwardData);
    } catch (err) {
      console.error(`[RPC Proxy] Forwarding error:`, err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32603, message: err.message } }));
    }
  });
});

server.listen(PROXY_PORT, '127.0.0.1', () => {
  console.log(`[RPC Proxy] Listening on port ${PROXY_PORT} -> Auto-syncing nonces with Hardhat on ${HARDHAT_PORT}`);
});
