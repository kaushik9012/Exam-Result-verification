const http = require('http');
const path = require('path');
const { ethers } = require('ethers');
const hre = require('hardhat');

async function runAuthE2ETest() {
  console.log("Starting Backend Auth End-to-End Test against blockchain...");

  // 1. Deploy fresh contract on hardhat network
  const [deployer, facultySigner, studentSigner] = await hre.ethers.getSigners();
  console.log("Deployer:", deployer.address);
  console.log("Faculty:", facultySigner.address);

  const Factory = await hre.ethers.getContractFactory("ExamResultRegistry");
  const contract = await Factory.deploy();
  await contract.waitForDeployment();
  const contractAddress = await contract.getAddress();
  console.log("Deployed ExamResultRegistry to:", contractAddress);

  // Write config
  const fs = require('fs');
  const artifact = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "..", "artifacts", "contracts", "ExamResultRegistry.sol", "ExamResultRegistry.json"),
      "utf8"
    )
  );

  const config = {
    address: contractAddress,
    chainId: 31337,
    abi: artifact.abi,
  };
  fs.writeFileSync(path.join(__dirname, "..", "backend", "src", "contracts", "ExamResultRegistry.json"), JSON.stringify(config, null, 2));

  // Register faculty on-chain
  const regTx = await contract.registerFaculty(facultySigner.address, "FAC001", "Dr. Sharma", ["SE-COMP"]);
  await regTx.wait();
  console.log("Faculty FAC001 registered on-chain");

  // Inject contract into backend contract module for in-process test
  const backendContractModule = require('../backend/src/contract');
  backendContractModule.setContract(contract);
  backendContractModule.setProvider(hre.ethers.provider);
  const backendDb = require('../backend/src/db');
  let bcrypt;
  try {
    bcrypt = require('../backend/node_modules/bcrypt');
  } catch (e) {
    bcrypt = require('../backend/node_modules/bcryptjs');
  }

  // Seed admin in backend DB
  const adminId = "ADMIN001";
  const adminPassword = "Admin@1234";
  const existing = backendDb.prepare('SELECT id FROM users WHERE id = ?').get(adminId);
  if (!existing) {
    const hash = bcrypt.hashSync(adminPassword, 10);
    backendDb.prepare(`
      INSERT INTO users (id, password_hash, role, wallet, must_change_password)
      VALUES (?, ?, 'admin', ?, 0)
    `).run(adminId, hash, deployer.address);
  }

  // Start Express server on test port 3099
  process.env.PORT = "3099";
  process.env.JWT_SECRET = "test-jwt-secret-key-123456";
  const express = require('../backend/node_modules/express');
  const app = express();
  app.use(express.json());
  app.use('/api/auth', require('../backend/src/routes/auth'));
  app.use('/api/admin', require('../backend/src/routes/admin'));

  const server = app.listen(3099);
  console.log("Test backend listening on port 3099");

  const baseUrl = "http://127.0.0.1:3099";

  async function postJson(endpoint, data, token = null) {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(data),
    });
    const json = await res.json();
    return { status: res.status, data: json };
  }

  try {
    // Step A: Admin login
    console.log("\n[1] Testing Admin Login (Phase 1: Credentials)...");
    const loginRes = await postJson('/api/auth/login', { id: adminId, password: adminPassword });
    if (loginRes.status !== 200 || !loginRes.data.nonce) {
      throw new Error(`Admin login failed: ${JSON.stringify(loginRes.data)}`);
    }
    const nonceMessage = loginRes.data.nonce;
    console.log("  Nonce received:", nonceMessage);

    // Step B: Sign with Deployer wallet
    console.log("[2] Signing challenge with Deployer wallet...");
    const signature = await deployer.signMessage(nonceMessage);

    // Step C: Verify signature
    console.log("[3] Testing Admin Verification (Phase 2: On-chain signature check)...");
    const verifyRes = await postJson('/api/auth/verify', { id: adminId, signature });
    if (verifyRes.status !== 200 || !verifyRes.data.token) {
      throw new Error(`Admin verify failed: ${JSON.stringify(verifyRes.data)}`);
    }
    const adminToken = verifyRes.data.token;
    console.log("  Admin JWT issued successfully! Role:", verifyRes.data.role);

    // Step D: Admin issues credentials for faculty
    console.log("\n[4] Testing Admin Issue Credentials (POST /api/admin/credentials)...");
    const credRes = await postJson('/api/admin/credentials', {
      users: [{ id: "FAC001", wallet: facultySigner.address, role: "faculty" }],
    }, adminToken);
    if (credRes.status !== 200 || !credRes.data.credentials) {
      throw new Error(`Issue credentials failed: ${JSON.stringify(credRes.data)}`);
    }
    const facultyTempPassword = credRes.data.credentials[0].temporaryPassword;
    console.log("  Faculty temporary password issued:", facultyTempPassword);

    // Step E: Faculty logs in with temporary credentials
    console.log("\n[5] Testing Faculty Login with Temporary Password...");
    const facLoginRes = await postJson('/api/auth/login', { id: "FAC001", password: facultyTempPassword });
    if (facLoginRes.status !== 200) {
      throw new Error(`Faculty login failed: ${JSON.stringify(facLoginRes.data)}`);
    }
    const facNonceMsg = facLoginRes.data.nonce;
    const facSignature = await facultySigner.signMessage(facNonceMsg);

    const facVerifyRes = await postJson('/api/auth/verify', { id: "FAC001", signature: facSignature });
    if (facVerifyRes.status !== 200) {
      throw new Error(`Faculty verify failed: ${JSON.stringify(facVerifyRes.data)}`);
    }
    const facultyToken = facVerifyRes.data.token;
    console.log("  Faculty JWT issued! mustChangePassword:", facVerifyRes.data.mustChangePassword);

    // Step F: Faculty changes password
    console.log("\n[6] Testing Faculty Password Change (POST /api/auth/change-password)...");
    const newPass = "Faculty@NewPassword2026";
    const changePassRes = await postJson('/api/auth/change-password', {
      currentPassword: facultyTempPassword,
      newPassword: newPass,
    }, facultyToken);
    if (changePassRes.status !== 200) {
      throw new Error(`Change password failed: ${JSON.stringify(changePassRes.data)}`);
    }
    console.log("  Password changed successfully!");

    // Step G: Faculty logs in with new password
    console.log("\n[7] Testing Faculty Login with Updated Password...");
    const reLogin = await postJson('/api/auth/login', { id: "FAC001", password: newPass });
    if (reLogin.status !== 200) {
      throw new Error(`Re-login failed: ${JSON.stringify(reLogin.data)}`);
    }
    console.log("  Re-login successful! requirePasswordChange:", reLogin.data.requirePasswordChange);

    console.log("\n=======================================================");
    console.log("ALL BACKEND AUTH END-TO-END TESTS PASSED SUCCESSFULLY!");
    console.log("=======================================================");
  } finally {
    server.close();
  }
}

runAuthE2ETest()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Auth E2E Error:", err);
    process.exit(1);
  });
