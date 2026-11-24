const { expect } = require('chai');
const hre = require('hardhat');

describe('Backend Revaluation Listener & Notifications Tests', function () {
  this.timeout(60000);

  let deployer, facultySigner, studentSigner, examinerSigner;
  let contract;
  let server, baseUrl;
  let sentMails = [];
  let adminToken = '';
  let examinerToken = '';

  const adminId = 'ADMIN001';
  const adminPassword = 'Admin@1234';
  const examinerId = 'EXM-TEST-001';
  const studentId = 'STU-TEST-001';
  const facultyId = 'FAC-TEST-001';
  const CLASS_TEST = 'CS-TEST';

  before(async function () {
    [deployer, facultySigner, studentSigner, examinerSigner] = await hre.ethers.getSigners();

    // 1. Deploy fresh contract
    const Factory = await hre.ethers.getContractFactory('ExamResultRegistry');
    contract = await Factory.deploy();
    await contract.waitForDeployment();

    // Register faculty, examiner, student on-chain
    await contract.registerFaculty(facultySigner.address, facultyId, 'Test Faculty', [CLASS_TEST]);
    await contract.registerExaminer(examinerSigner.address, examinerId, 'Test Examiner', [CLASS_TEST]);
    await contract.registerStudent(studentSigner.address, studentId, 'Test Student', CLASS_TEST);

    // 2. Setup contract in backend
    const backendContractModule = require('../backend/src/contract');
    backendContractModule.setContract(contract);
    backendContractModule.setProvider(hre.ethers.provider);

    // 3. Setup mock mailer
    const mailer = require('../backend/src/mailer');
    const mockTransporter = {
      sendMail: async (options) => {
        sentMails.push(options);
        return { messageId: 'mock-reval-mail-id' };
      },
    };
    mailer.setTransporter(mockTransporter);

    // 4. Setup admin in DB and clear test users
    const backendDb = require('../backend/src/db');
    backendDb.prepare("DELETE FROM users WHERE id IN (?, ?, ?)").run(examinerId, studentId, facultyId);
    backendDb.prepare("DELETE FROM activation_tokens WHERE id IN (?, ?, ?)").run(examinerId, studentId, facultyId);
    backendDb.prepare("DELETE FROM notifications WHERE user_id IN (?, ?, ?)").run(examinerId, studentId, facultyId);
    backendDb.prepare("DELETE FROM processed_events").run();

    let bcrypt;
    try {
      bcrypt = require('bcryptjs');
    } catch {
      bcrypt = require('bcrypt');
    }

    const existingAdmin = backendDb.prepare('SELECT id FROM users WHERE id = ?').get(adminId);
    if (!existingAdmin) {
      const hash = bcrypt.hashSync(adminPassword, 12);
      backendDb.prepare(`
        INSERT INTO users (id, password_hash, role, wallet, status, token_version)
        VALUES (?, ?, 'admin', ?, 'Activated', 1)
      `).run(adminId, hash, deployer.address);
    }

    // 5. Start express server with auth, admin, notifications
    process.env.PORT = '3099';
    process.env.JWT_SECRET = 'test-revaluation-secret-key-888';
    const express = require('../backend/node_modules/express');
    const app = express();
    app.use(express.json());
    app.use('/api/auth', require('../backend/src/routes/auth'));
    app.use('/api/admin', require('../backend/src/routes/admin'));
    app.use('/api/notifications', require('../backend/src/routes/notifications'));

    await new Promise((resolve) => {
      server = app.listen(3099, () => {
        baseUrl = 'http://127.0.0.1:3099';
        resolve();
      });
    });

    // 6. Login as Admin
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

  it('1. Admin invites examiner, examiner activates account with wallet signature and sets password', async function () {
    sentMails = [];

    // Admin sends invitation for examiner
    const invRes = await fetch(`${baseUrl}/api/admin/invitations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        users: [{ id: examinerId, email: 'examiner.test@example.com' }],
      }),
    });
    const invData = await invRes.json();
    expect(invRes.status).to.equal(200);
    expect(invData.results[0].status).to.equal('Sent');
    expect(sentMails.length).to.equal(1);

    // Extract token from mail
    const mailBody = sentMails[0].text;
    const match = mailBody.match(/#token=([a-f0-9]{64})/);
    expect(match).to.not.be.null;
    const rawToken = match[1];

    // Examiner starts activation
    const startRes = await fetch(`${baseUrl}/api/auth/activate/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: rawToken }),
    });
    const startData = await startRes.json();
    expect(startRes.status).to.equal(200);
    expect(startData.id).to.equal(examinerId);

    // Examiner signs message
    const sig = await examinerSigner.signMessage(startData.message);

    // Examiner completes activation
    const compRes = await fetch(`${baseUrl}/api/auth/activate/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: rawToken,
        signature: sig,
        newPassword: 'Examiner@Password1',
      }),
    });
    const compData = await compRes.json();
    expect(compRes.status).to.equal(200);
    expect(compData.message).to.include('Account activated successfully');

    // Examiner logs in
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: examinerId, password: 'Examiner@Password1' }),
    });
    const loginData = await loginRes.json();
    const loginSig = await examinerSigner.signMessage(loginData.message || loginData.nonce);

    const verifyRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: examinerId, signature: loginSig }),
    });
    const verifyData = await verifyRes.json();
    expect(verifyRes.status).to.equal(200);
    expect(verifyData.role).to.equal('examiner');
    examinerToken = verifyData.token;
  });

  it('2. Event listener processes RevaluationRequested idempotently and sends privacy-compliant emails', async function () {
    sentMails = [];
    const eventListener = require('../backend/src/eventListener');

    // Simulate RevaluationRequested event
    const fakeLog = {
      transactionHash: '0xabc1234567890123456789012345678901234567890123456789012345678901',
      index: 0,
      blockNumber: 100,
    };

    await eventListener.processEvent(
      'RevaluationRequested',
      [0n, hre.ethers.ZeroHash, studentSigner.address, 1],
      fakeLog
    );

    // Examiner should have received a notification in DB and an email
    expect(sentMails.length).to.be.greaterThan(0);
    const emailText = sentMails[0].text;
    expect(emailText).to.include('Status: Submitted');
    expect(emailText).to.not.include('marks');
    expect(emailText).to.not.include('reason');

    // Re-processing the exact same event must be idempotent (zero duplicate mails)
    const prevCount = sentMails.length;
    await eventListener.processEvent(
      'RevaluationRequested',
      [0n, hre.ethers.ZeroHash, studentSigner.address, 1],
      fakeLog
    );
    expect(sentMails.length).to.equal(prevCount);
  });

  it('3. In-portal notifications endpoint returns list, unread count, and marks read', async function () {
    // Examiner fetches notifications
    const notifRes = await fetch(`${baseUrl}/api/notifications`, {
      headers: { Authorization: `Bearer ${examinerToken}` },
    });
    const notifData = await notifRes.json();
    expect(notifRes.status).to.equal(200);
    expect(notifData.notifications.length).to.be.greaterThan(0);
    expect(notifData.unreadCount).to.be.greaterThan(0);

    const firstId = notifData.notifications[0].id;

    // Mark as read
    const readRes = await fetch(`${baseUrl}/api/notifications/${firstId}/read`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${examinerToken}` },
    });
    expect(readRes.status).to.equal(200);

    // Check unread count decreased
    const updatedRes = await fetch(`${baseUrl}/api/notifications`, {
      headers: { Authorization: `Bearer ${examinerToken}` },
    });
    const updatedData = await updatedRes.json();
    expect(updatedData.unreadCount).to.equal(notifData.unreadCount - 1);
  });
});
