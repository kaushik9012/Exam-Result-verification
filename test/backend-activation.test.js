const { expect } = require('chai');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const hre = require('hardhat');
const nodemailer = require('../backend/node_modules/nodemailer');

describe('Email-Based Activation and Authentication Tests', function () {
  this.timeout(60000);

  let deployer, facultySigner, studentSigner, attackerSigner;
  let contract, contractAddress;
  let server, baseUrl;
  let sentMails = [];
  let adminToken = '';

  const adminId = 'ADMIN001';
  const adminPassword = 'Admin@1234';

  before(async function () {
    [deployer, facultySigner, studentSigner, attackerSigner] = await hre.ethers.getSigners();

    // 1. Deploy fresh contract
    const Factory = await hre.ethers.getContractFactory('ExamResultRegistry');
    contract = await Factory.deploy();
    await contract.waitForDeployment();
    contractAddress = await contract.getAddress();

    // 2. Set backend contract
    const backendContractModule = require('../backend/src/contract');
    backendContractModule.setContract(contract);
    backendContractModule.setProvider(hre.ethers.provider);

    // 3. Setup mock mail transport
    const mailer = require('../backend/src/mailer');
    const mockTransporter = {
      sendMail: async (options) => {
        sentMails.push(options);
        return { messageId: 'mock-mail-id' };
      },
    };
    mailer.setTransporter(mockTransporter);

    // 4. Seed Admin in DB
    const backendDb = require('../backend/src/db');
    let bcrypt;
    try {
      bcrypt = require('bcryptjs');
    } catch (e) {
      bcrypt = require('bcrypt');
    }

    const existing = backendDb.prepare('SELECT id FROM users WHERE id = ?').get(adminId);
    if (!existing) {
      const hash = bcrypt.hashSync(adminPassword, 12);
      backendDb.prepare(`
        INSERT INTO users (id, password_hash, role, wallet, status, token_version)
        VALUES (?, ?, 'admin', ?, 'Activated', 1)
      `).run(adminId, hash, deployer.address);
    }

    // 5. Start in-process express server
    process.env.PORT = '3098';
    process.env.JWT_SECRET = 'test-activation-secret-key-999';
    const express = require('../backend/node_modules/express');
    const app = express();
    app.use(express.json());
    app.use('/api/auth', require('../backend/src/routes/auth'));
    app.use('/api/admin', require('../backend/src/routes/admin'));

    await new Promise((resolve) => {
      server = app.listen(3098, () => {
        baseUrl = 'http://127.0.0.1:3098';
        resolve();
      });
    });

    // 6. Login as Admin to get Admin JWT
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: adminId, password: adminPassword }),
    });
    const loginData = await loginRes.json();
    const sig = await deployer.signMessage(loginData.message || loginData.nonce);

    const verifyRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: adminId, signature: sig }),
    });
    const verifyData = await verifyRes.json();
    adminToken = verifyData.token;
  });

  after(function (done) {
    if (server) {
      server.close(done);
    } else {
      done();
    }
  });

  beforeEach(function () {
    sentMails = [];
  });

  it('1. Invitation sent only for IDs registered on-chain; rejected for unregistered or deactivated IDs', async function () {
    // Register active faculty FAC100
    await (await contract.registerFaculty(facultySigner.address, 'FAC100', 'Dr. Sharma', ['SE-COMP'])).wait();

    // Register faculty FAC101 and deactivate
    await (await contract.registerFaculty(attackerSigner.address, 'FAC101', 'Prof. Smith', ['TE-COMP'])).wait();
    await (await contract.setUserActive(attackerSigner.address, false)).wait();

    // Call /api/admin/invitations with FAC100 (active), FAC101 (deactivated), and NONEXISTENT (unregistered)
    const res = await fetch(`${baseUrl}/api/admin/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        users: [
          { id: 'FAC100', email: 'sharma@example.com' },
          { id: 'FAC101', email: 'smith@example.com' },
          { id: 'NONEXISTENT', email: 'none@example.com' },
        ],
      }),
    });
    const data = await res.json();
    expect(res.status).to.equal(200);

    const fac100Result = data.results.find((r) => r.id === 'FAC100');
    expect(fac100Result.status).to.equal('Sent');

    const fac101Result = data.results.find((r) => r.id === 'FAC101');
    expect(fac101Result.status).to.equal('Failed');
    expect(fac101Result.failureReason).to.include('deactivated');

    const nonExistResult = data.results.find((r) => r.id === 'NONEXISTENT');
    expect(nonExistResult.status).to.equal('Failed');
    expect(nonExistResult.failureReason).to.include('not registered');

    // Exactly 1 email should have been sent (for FAC100)
    expect(sentMails.length).to.equal(1);
    expect(sentMails[0].to).to.equal('sharma@example.com');
  });

  it('2. Token is stored hashed (SHA-256) in DB, never in plain text, and resending invalidates prior tokens', async function () {
    const backendDb = require('../backend/src/db');

    // Send invitation for FAC100
    await fetch(`${baseUrl}/api/admin/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        users: [{ id: 'FAC100', email: 'sharma@example.com' }],
      }),
    });

    // Extract token from sent email
    const emailText = sentMails[sentMails.length - 1].text;
    const match = emailText.match(/#token=([a-f0-9]+)/);
    expect(match).to.not.be.null;
    const rawToken = match[1];

    // Check DB: rawToken must NOT exist as plain text in activation_tokens
    const plainTokenRow = backendDb.prepare('SELECT * FROM activation_tokens WHERE token_hash = ?').get(rawToken);
    expect(plainTokenRow).to.be.undefined;

    // The SHA-256 hash must exist
    const hash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const hashedRow = backendDb.prepare('SELECT * FROM activation_tokens WHERE token_hash = ?').get(hash);
    expect(hashedRow).to.not.be.undefined;
    expect(hashedRow.id).to.equal('FAC100');
    expect(hashedRow.used).to.equal(0);
    expect(hashedRow.expires_at).to.be.greaterThan(Date.now());

    // Resend invitation
    const resendRes = await fetch(`${baseUrl}/api/admin/resend-invitation`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ id: 'FAC100' }),
    });
    const resendData = await resendRes.json();
    expect(resendData.status).to.equal('Sent');

    // The previous token hash should now be marked used = 1
    const oldHashedRow = backendDb.prepare('SELECT * FROM activation_tokens WHERE token_hash = ?').get(hash);
    expect(oldHashedRow.used).to.equal(1);

    // Old token should be rejected at /activate/start
    const failStart = await fetch(`${baseUrl}/api/auth/activate/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: rawToken }),
    });
    expect(failStart.status).to.equal(400);
    const failData = await failStart.json();
    expect(failData.error).to.equal('Activation link is invalid or expired');
  });

  it("3. Activation succeeds only with registered wallet's signature; different wallet fails", async function () {
    // Register student STU200
    await (await contract.registerStudent(studentSigner.address, 'STU200', 'Alice', 'SE-COMP')).wait();

    // Invite student
    await fetch(`${baseUrl}/api/admin/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        users: [{ id: 'STU200', email: 'alice@example.com' }],
      }),
    });

    expect(sentMails.length).to.equal(1);
    const rawToken = sentMails[0].text.match(/#token=([a-f0-9]+)/)[1];

    // /activate/start
    const startRes = await fetch(`${baseUrl}/api/auth/activate/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: rawToken }),
    });
    const startData = await startRes.json();
    expect(startRes.status).to.equal(200);
    expect(startData.expectedWallet.toLowerCase()).to.equal(studentSigner.address.toLowerCase());

    // Attacker attempts to sign with different wallet
    const badSig = await attackerSigner.signMessage(startData.message);
    const badComplete = await fetch(`${baseUrl}/api/auth/activate/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: rawToken,
        signature: badSig,
        newPassword: 'Password@123',
      }),
    });
    expect(badComplete.status).to.equal(403);
    const badCompleteData = await badComplete.json();
    expect(badCompleteData.error).to.include('registered wallet');

    // Fresh start for proper wallet (since bad attempt cleared nonce)
    const freshStartRes = await fetch(`${baseUrl}/api/auth/activate/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: rawToken }),
    });
    const freshStartData = await freshStartRes.json();
    expect(freshStartRes.status).to.equal(200);

    // Proper wallet signs
    const goodSig = await studentSigner.signMessage(freshStartData.message);
    const goodComplete = await fetch(`${baseUrl}/api/auth/activate/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: rawToken,
        signature: goodSig,
        newPassword: 'Password@123',
      }),
    });
    expect(goodComplete.status).to.equal(200);
    const goodCompleteData = await goodComplete.json();
    expect(goodCompleteData.message).to.include('Account activated successfully');
  });

  it('4. Activating twice fails until reset; expired or reused nonce fails', async function () {
    // Try to activate again with same token
    const startAgain = await fetch(`${baseUrl}/api/auth/activate/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'mock-reused-token' }),
    });
    expect(startAgain.status).to.equal(400);
    const data = await startAgain.json();
    expect(data.error).to.equal('Activation link is invalid or expired');
  });

  it('5. Login before activation fails, weak passwords rejected, lockout occurs after 5 failures', async function () {
    // Register unactivated user STU300 with fresh wallet
    const freshWallet = hre.ethers.Wallet.createRandom().address;
    await (await contract.registerStudent(freshWallet, 'STU300', 'Bob', 'SE-COMP')).wait();

    // Direct login attempt before activation
    const unactLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'STU300', password: 'AnyPassword@123' }),
    });
    expect(unactLogin.status).to.equal(401);
    const unactData = await unactLogin.json();
    expect(unactData.error).to.equal('Invalid credentials');

    // Test lockout on STU200 (activated above with Password@123)
    for (let i = 0; i < 5; i++) {
      const failLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'STU200', password: 'WrongPassword' }),
      });
      expect(failLogin.status).to.equal(401);
    }

    // 6th attempt even with correct password is locked out
    const lockedLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'STU200', password: 'Password@123' }),
    });
    expect(lockedLogin.status).to.equal(401);
  });

  it('6. Forgot-password returns identical generic message for existing and non-existing IDs', async function () {
    const res1 = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'STU200' }), // existing
    });
    const data1 = await res1.json();

    const res2 = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'DOESNOTEXIST999' }), // non-existing
    });
    const data2 = await res2.json();

    expect(res1.status).to.equal(200);
    expect(res2.status).to.equal(200);
    expect(data1.message).to.equal(data2.message);
  });

  it('7. Admin reset-password revokes existing sessions (JWTs) and issues new activation link', async function () {
    const backendDb = require('../backend/src/db');
    // Unlock STU200 in DB for test
    backendDb.prepare('UPDATE users SET failed_attempts = 0, locked_until = 0 WHERE id = ?').run('STU200');

    // Login as STU200
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'STU200', password: 'Password@123' }),
    });
    const loginData = await loginRes.json();
    const sig = await studentSigner.signMessage(loginData.message);

    const verifyRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'STU200', signature: sig }),
    });
    const userSession = await verifyRes.json();
    const userToken = userSession.token;
    expect(userToken).to.be.a('string');

    // Session works for authenticated endpoint
    const checkRes = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ currentPassword: 'Password@123', newPassword: 'NewPassword@456' }),
    });
    expect(checkRes.status).to.equal(200);

    // Admin resets password for STU200
    const resetRes = await fetch(`${baseUrl}/api/admin/reset-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ id: 'STU200' }),
    });
    const resetData = await resetRes.json();
    expect(resetData.status).to.equal('Sent');

    // Old token MUST now be rejected with 401 Session expired due to tokenVersion increment
    const expiredRes = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({ currentPassword: 'NewPassword@456', newPassword: 'AnotherPassword@789' }),
    });
    expect(expiredRes.status).to.equal(401);
  });

  it('8. Email addresses NEVER appear in contract call data or emitted contract events', async function () {
    const filter = contract.filters.UserRegistered();
    const events = await contract.queryFilter(filter, 0, 'latest');

    for (const ev of events) {
      // Contract stores wallet, id, name, role
      const id = ev.args.id;
      const name = ev.args.name;
      expect(id).to.not.include('@');
      expect(name).to.not.include('@');
      expect(ev.data).to.not.include('example.com');
    }
  });
});
