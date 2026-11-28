'use strict';

const { Router } = require('express');
const crypto = require('crypto');
const { z } = require('zod');
const db = require('../db');
const { getContract, getAdminContract, getProvider } = require('../contract');
const { authenticate, requireRole } = require('../middleware/auth');
const { sendActivationEmail, isSmtpConfigured } = require('../mailer');
const logger = require('../logger');

const router = Router();

const TOKEN_EXPIRY_MS = 48 * 60 * 60 * 1000; // 48 hours

// --------------- Zod Schemas ---------------

const invitationsSchema = z.object({
  users: z
    .array(
      z.object({
        id: z.string().min(1),
        email: z.string().email(),
      })
    )
    .min(1),
});

const resendSchema = z.object({
  id: z.string().min(1),
});

const resetPasswordSchema = z.object({
  id: z.string().min(1),
});

// --------------- Prepared Statements ---------------

const findUser = db.prepare('SELECT * FROM users WHERE id = ?');
const findUserByEmail = db.prepare('SELECT * FROM users WHERE email = ?');

const upsertUser = db.prepare(`
  INSERT INTO users (id, role, email, wallet, status, token_version, failed_attempts, locked_until)
  VALUES (?, ?, ?, ?, 'Pending', 1, 0, 0)
  ON CONFLICT(id) DO UPDATE SET
    role   = excluded.role,
    email  = excluded.email,
    wallet = excluded.wallet
`);

const updateUserStatus = db.prepare(`
  UPDATE users
     SET status = ?,
         invitation_failure_reason = ?,
         last_invited_at = ?
   WHERE id = ?
`);

const insertActivationToken = db.prepare(
  'INSERT INTO activation_tokens (id, token_hash, expires_at, used, created_at) VALUES (?, ?, ?, 0, ?)'
);

const invalidateTokensForUser = db.prepare(
  'UPDATE activation_tokens SET used = 1 WHERE id = ?'
);

const clearPasswordAndIncrementVersion = db.prepare(`
  UPDATE users
     SET password_hash = NULL,
         status        = 'Not activated',
         token_version = token_version + 1,
         failed_attempts = 0,
         locked_until    = 0
   WHERE id = ?
`);

// --------------- Middleware ---------------

router.use(authenticate);
router.use(requireRole('admin'));

// Helper: send invitation token to one user
async function processUserInvitation(entry, contract) {
  const onChainWallet = await contract.getWalletById(entry.id);

  if (!onChainWallet || onChainWallet === '0x0000000000000000000000000000000000000000') {
    throw new Error(`ID ${entry.id} is not registered on the blockchain`);
  }

  const onChainUser = await contract.getUser(onChainWallet);
  const isUserActive = onChainUser && (onChainUser.active !== undefined ? onChainUser.active : onChainUser[4]);

  if (!onChainUser || !isUserActive) {
    throw new Error(`User ${entry.id} is deactivated or not found on-chain`);
  }

  const roleNum = Number(onChainUser.role !== undefined ? onChainUser.role : onChainUser[3]);
  const roleStr = roleNum === 2 ? 'faculty' : roleNum === 3 ? 'student' : roleNum === 4 ? 'examiner' : 'admin';

  // Check if email is already taken by another user
  const existingEmailUser = findUserByEmail.get(entry.email);
  if (existingEmailUser && existingEmailUser.id !== entry.id) {
    throw new Error(`Email ${entry.email} is already associated with user ${existingEmailUser.id}`);
  }

  // Check if user already has an active password set
  const existingUser = findUser.get(entry.id);
  if (existingUser && existingUser.password_hash && existingUser.status === 'Activated') {
    throw new Error(`User ${entry.id} is already activated. Use password reset instead.`);
  }

  // Upsert user record
  upsertUser.run(entry.id, roleStr, entry.email, onChainWallet);

  // Invalidate older tokens for this ID
  invalidateTokensForUser.run(entry.id);

  // Generate 32-byte cryptographic token
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = Date.now() + TOKEN_EXPIRY_MS;

  insertActivationToken.run(entry.id, tokenHash, expiresAt, Date.now());

  // Send activation email
  await sendActivationEmail({
    email: entry.email,
    name: onChainUser.name || entry.id,
    id: entry.id,
    token: rawToken,
    wallet: onChainWallet,
  });

  updateUserStatus.run('Sent', null, Date.now(), entry.id);

  return { id: entry.id, email: entry.email, status: 'Sent', failureReason: null };
}

// --------------- POST /api/admin/invitations ---------------

router.post('/invitations', async (req, res) => {
  const parsed = invitationsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request body', details: parsed.error.issues });
  }

  if (!isSmtpConfigured()) {
    return res.status(400).json({
      error: 'SMTP is not configured. Please set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and MAIL_FROM in .env.',
    });
  }

  const { users } = parsed.data;

  // Check intra-batch duplicate emails
  const seenEmails = new Set();
  for (const u of users) {
    const emailNorm = u.email.toLowerCase();
    if (seenEmails.has(emailNorm)) {
      return res.status(400).json({ error: `Duplicate email detected in batch: ${u.email}` });
    }
    seenEmails.add(emailNorm);
  }

  try {
    const contract = getContract();
    const results = [];

    for (let i = 0; i < users.length; i++) {
      const entry = users[i];
      try {
        const result = await processUserInvitation(entry, contract);
        results.push(result);
      } catch (err) {
        logger.error('Failed to send invitation to user', { userId: entry.id, error: err.message });
        updateUserStatus.run('Failed', err.message, Date.now(), entry.id);
        results.push({
          id: entry.id,
          email: entry.email,
          status: 'Failed',
          failureReason: err.message,
        });
      }

      // Sequential delay between sends for rate limits
      if (i < users.length - 1) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }

    logger.info('Invitation batch processed', { total: users.length, adminId: req.user.id });
    return res.json({ results });
  } catch (err) {
    logger.error('Batch invitation error', { error: err.message });
    return res.status(500).json({ error: 'Failed to process invitations' });
  }
});

// --------------- POST /api/admin/resend-invitation ---------------

router.post('/resend-invitation', async (req, res) => {
  const parsed = resendSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request body' });
  }

  if (!isSmtpConfigured()) {
    return res.status(400).json({
      error: 'SMTP is not configured. Please set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and MAIL_FROM in .env.',
    });
  }

  const { id } = parsed.data;
  const user = findUser.get(id);

  if (!user || !user.email) {
    return res.status(404).json({ error: `User ${id} does not have an email on record. Please invite them first.` });
  }

  try {
    const contract = getContract();
    const onChainWallet = await contract.getWalletById(id);

    if (!onChainWallet || onChainWallet === '0x0000000000000000000000000000000000000000') {
      return res.status(400).json({ error: `User ${id} is not registered on the blockchain` });
    }

    const onChainUser = await contract.getUser(onChainWallet);
    const isUserActive = onChainUser && (onChainUser.active !== undefined ? onChainUser.active : onChainUser[4]);

    if (!onChainUser || !isUserActive) {
      return res.status(400).json({ error: `User ${id} is deactivated on-chain` });
    }

    // Invalidate previous tokens
    invalidateTokensForUser.run(id);

    // Generate new token
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = Date.now() + TOKEN_EXPIRY_MS;

    insertActivationToken.run(id, tokenHash, expiresAt, Date.now());

    // Send email
    await sendActivationEmail({
      email: user.email,
      name: onChainUser.name || id,
      id,
      token: rawToken,
      wallet: onChainWallet,
    });

    updateUserStatus.run('Sent', null, Date.now(), id);

    return res.json({ id, status: 'Sent', failureReason: null });
  } catch (err) {
    logger.error('Resend invitation failed', { userId: id, error: err.message });
    updateUserStatus.run('Failed', err.message, Date.now(), id);
    return res.status(500).json({ error: err.message || 'Failed to resend invitation' });
  }
});

// --------------- POST /api/admin/send-all-pending ---------------

router.post('/send-all-pending', async (req, res) => {
  if (!isSmtpConfigured()) {
    return res.status(400).json({
      error: 'SMTP is not configured. Please set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and MAIL_FROM in .env.',
    });
  }

  const pendingUsers = db
    .prepare("SELECT * FROM users WHERE email IS NOT NULL AND status IN ('Pending', 'Failed', 'Not activated')")
    .all();

  if (pendingUsers.length === 0) {
    return res.json({ message: 'No pending invitations to send', results: [] });
  }

  try {
    const contract = getContract();
    const results = [];

    for (let i = 0; i < pendingUsers.length; i++) {
      const u = pendingUsers[i];
      try {
        const onChainWallet = await contract.getWalletById(u.id);
        const onChainUser = await contract.getUser(onChainWallet);
        const isUserActive = onChainUser && (onChainUser.active !== undefined ? onChainUser.active : onChainUser[4]);

        if (!onChainUser || !isUserActive) {
          throw new Error('User is deactivated on-chain');
        }

        invalidateTokensForUser.run(u.id);

        const rawToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
        const expiresAt = Date.now() + TOKEN_EXPIRY_MS;

        insertActivationToken.run(u.id, tokenHash, expiresAt, Date.now());

        await sendActivationEmail({
          email: u.email,
          name: onChainUser.name || u.id,
          id: u.id,
          token: rawToken,
          wallet: onChainWallet,
        });

        updateUserStatus.run('Sent', null, Date.now(), u.id);
        results.push({ id: u.id, status: 'Sent', failureReason: null });
      } catch (err) {
        updateUserStatus.run('Failed', err.message, Date.now(), u.id);
        results.push({ id: u.id, status: 'Failed', failureReason: err.message });
      }

      if (i < pendingUsers.length - 1) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }

    return res.json({ results });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to send pending invitations' });
  }
});

// --------------- GET /api/admin/invitations ---------------

router.get('/invitations', (_req, res) => {
  const users = db
    .prepare(
      'SELECT id, role, email, wallet, status, invitation_failure_reason, last_invited_at FROM users WHERE role != "admin"'
    )
    .all();
  return res.json({ invitations: users });
});

// --------------- POST /api/admin/reset-password ---------------

router.post('/reset-password', async (req, res) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request body' });
  }

  if (!isSmtpConfigured()) {
    return res.status(400).json({
      error: 'SMTP is not configured. Please set SMTP_HOST, SMTP_USER, SMTP_PASS, and MAIL_FROM in .env.',
    });
  }

  const { id } = parsed.data;
  let user = findUser.get(id);

  try {
    const contract = getContract();
    const onChainWallet = await contract.getWalletById(id);

    if (!onChainWallet || onChainWallet === '0x0000000000000000000000000000000000000000') {
      return res.status(404).json({ error: `User ${id} not found on blockchain` });
    }

    const onChainUser = await contract.getUser(onChainWallet);
    const isUserActive = onChainUser && (onChainUser.active !== undefined ? onChainUser.active : onChainUser[4]);

    if (!onChainUser || !isUserActive) {
      return res.status(400).json({ error: `User ${id} is deactivated on-chain` });
    }

    if (!user || !user.email) {
      return res.status(400).json({
        error: `User ${id} does not have an email registered. Please send an initial invitation first.`,
      });
    }

    // Clear password hash, set status to 'Not activated', and increment tokenVersion (invalidating old JWTs)
    clearPasswordAndIncrementVersion.run(id);

    // Invalidate existing tokens
    invalidateTokensForUser.run(id);

    // Generate new activation token
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = Date.now() + TOKEN_EXPIRY_MS;

    insertActivationToken.run(id, tokenHash, expiresAt, Date.now());

    // Send email
    await sendActivationEmail({
      email: user.email,
      name: onChainUser.name || id,
      id,
      token: rawToken,
      wallet: onChainWallet,
    });

    updateUserStatus.run('Sent', null, Date.now(), id);

    logger.info('Password reset: hash cleared, tokenVersion incremented, invitation email sent', {
      userId: id,
      adminId: req.user.id,
    });

    return res.json({ message: 'Password reset and activation invitation email sent', id, status: 'Sent' });
  } catch (err) {
    logger.error('Reset password error', { userId: id, error: err.message });
    return res.status(500).json({ error: err.message || 'Failed to reset password' });
  }
});

// --------------- GET /api/admin/check-email ---------------

router.get('/check-email', (req, res) => {
  const email = (req.query.email || '').trim().toLowerCase();
  const excludeId = (req.query.excludeId || '').trim();

  if (!email) {
    return res.status(400).json({ error: 'Email parameter required' });
  }

  const existing = findUserByEmail.get(email);
  const isDuplicate = existing && (!excludeId || existing.id !== excludeId);

  return res.json({ exists: Boolean(isDuplicate), user: isDuplicate ? { id: existing.id } : null });
});

// --------------- Registration & Management Endpoints (Bypasses MetaMask nonce drift) ---------------

async function sendUserInvitationSafe(entry, role, onChainWallet, onChainName) {
  upsertUser.run(entry.id, role, entry.email, onChainWallet);
  invalidateTokensForUser.run(entry.id);

  if (!isSmtpConfigured()) {
    updateUserStatus.run('Pending', 'SMTP not configured', Date.now(), entry.id);
    return { id: entry.id, email: entry.email, status: 'Pending', failureReason: 'SMTP not configured' };
  }

  try {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = Date.now() + TOKEN_EXPIRY_MS;

    insertActivationToken.run(entry.id, tokenHash, expiresAt, Date.now());

    await sendActivationEmail({
      email: entry.email,
      name: onChainName || entry.id,
      id: entry.id,
      token: rawToken,
      wallet: onChainWallet,
    });

    updateUserStatus.run('Sent', null, Date.now(), entry.id);
    return { id: entry.id, email: entry.email, status: 'Sent', failureReason: null };
  } catch (err) {
    updateUserStatus.run('Failed', err.message, Date.now(), entry.id);
    return { id: entry.id, email: entry.email, status: 'Failed', failureReason: err.message };
  }
}

// POST /api/admin/register-faculty
router.post('/register-faculty', async (req, res) => {
  try {
    const p = getProvider();
    const adminContract = getAdminContract();
    const adminAddr = await adminContract.runner.getAddress();
    const nonce = await p.getTransactionCount(adminAddr, 'latest');

    const isBatch = Array.isArray(req.body.users);
    const users = isBatch ? req.body.users : [req.body];

    if (users.length === 0) {
      return res.status(400).json({ error: 'No users provided' });
    }

    // Check duplicate emails
    for (const u of users) {
      const existing = findUserByEmail.get(u.email.toLowerCase());
      if (existing && existing.id !== u.id) {
        return res.status(400).json({ error: `Email ${u.email} is already taken by ${existing.id}` });
      }
    }

    let receipt;
    if (isBatch && users.length > 1) {
      const wallets = users.map((u) => u.wallet.trim());
      const ids = users.map((u) => u.id.trim());
      const names = users.map((u) => u.name.trim());
      const classes = users.map((u) =>
        u.classes
          .split(';')
          .map((c) => c.trim().toUpperCase())
          .filter(Boolean)
      );
      const tx = await adminContract.registerFacultyBatch(wallets, ids, names, classes, { nonce });
      receipt = await tx.wait();
    } else {
      const u = users[0];
      const classList = u.classes
        .split(';')
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);
      const tx = await adminContract.registerFaculty(u.wallet.trim(), u.id.trim(), u.name.trim(), classList, { nonce });
      receipt = await tx.wait();
    }

    const invitationResults = [];
    for (const u of users) {
      const resInv = await sendUserInvitationSafe(u, 'faculty', u.wallet.trim(), u.name.trim());
      invitationResults.push({
        ...resInv,
        name: u.name,
        classes: u.classes,
        wallet: u.wallet,
      });
    }

    return res.json({
      success: true,
      hash: receipt.hash,
      blockNumber: receipt.blockNumber,
      gasUsed: receipt.gasUsed ? receipt.gasUsed.toString() : '0',
      results: invitationResults,
    });
  } catch (err) {
    logger.error('register-faculty error', { error: err.message });
    return res.status(400).json({ error: err.reason || err.shortMessage || err.message });
  }
});

// POST /api/admin/register-student
router.post('/register-student', async (req, res) => {
  try {
    const p = getProvider();
    const adminContract = getAdminContract();
    const adminAddr = await adminContract.runner.getAddress();
    const nonce = await p.getTransactionCount(adminAddr, 'latest');

    const isBatch = Array.isArray(req.body.users);
    const users = isBatch ? req.body.users : [req.body];

    if (users.length === 0) {
      return res.status(400).json({ error: 'No users provided' });
    }

    // Check duplicate emails
    for (const u of users) {
      const existing = findUserByEmail.get(u.email.toLowerCase());
      if (existing && existing.id !== (u.id || u.rollNo)) {
        return res.status(400).json({ error: `Email ${u.email} is already taken by ${existing.id}` });
      }
    }

    let receipt;
    if (isBatch && users.length > 1) {
      const wallets = users.map((u) => u.wallet.trim());
      const rolls = users.map((u) => (u.rollNo || u.id).trim());
      const names = users.map((u) => u.name.trim());
      const classes = users.map((u) => (u.classCode || u.class).trim().toUpperCase());
      const tx = await adminContract.registerStudentBatch(wallets, rolls, names, classes, { nonce });
      receipt = await tx.wait();
    } else {
      const u = users[0];
      const roll = (u.rollNo || u.id).trim();
      const cls = (u.classCode || u.class).trim().toUpperCase();
      const tx = await adminContract.registerStudent(u.wallet.trim(), roll, u.name.trim(), cls, { nonce });
      receipt = await tx.wait();
    }

    const invitationResults = [];
    for (const u of users) {
      const roll = (u.rollNo || u.id).trim();
      const resInv = await sendUserInvitationSafe({ id: roll, email: u.email }, 'student', u.wallet.trim(), u.name.trim());
      invitationResults.push({
        ...resInv,
        name: u.name,
        classes: u.classCode || u.class,
        wallet: u.wallet,
      });
    }

    return res.json({
      success: true,
      hash: receipt.hash,
      blockNumber: receipt.blockNumber,
      gasUsed: receipt.gasUsed ? receipt.gasUsed.toString() : '0',
      results: invitationResults,
    });
  } catch (err) {
    logger.error('register-student error', { error: err.message });
    return res.status(400).json({ error: err.reason || err.shortMessage || err.message });
  }
});

// POST /api/admin/register-examiner
router.post('/register-examiner', async (req, res) => {
  try {
    const p = getProvider();
    const adminContract = getAdminContract();
    const adminAddr = await adminContract.runner.getAddress();
    const nonce = await p.getTransactionCount(adminAddr, 'latest');

    const isBatch = Array.isArray(req.body.users);
    const users = isBatch ? req.body.users : [req.body];

    if (users.length === 0) {
      return res.status(400).json({ error: 'No users provided' });
    }

    // Check duplicate emails
    for (const u of users) {
      const existing = findUserByEmail.get(u.email.toLowerCase());
      if (existing && existing.id !== u.id) {
        return res.status(400).json({ error: `Email ${u.email} is already taken by ${existing.id}` });
      }
    }

    let receipt;
    if (isBatch && users.length > 1) {
      const wallets = users.map((u) => u.wallet.trim());
      const ids = users.map((u) => u.id.trim());
      const names = users.map((u) => u.name.trim());
      const classes = users.map((u) =>
        u.classes
          .split(';')
          .map((c) => c.trim().toUpperCase())
          .filter(Boolean)
      );
      const tx = await adminContract.registerExaminerBatch(wallets, ids, names, classes, { nonce });
      receipt = await tx.wait();
    } else {
      const u = users[0];
      const classList = u.classes
        .split(';')
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);
      const tx = await adminContract.registerExaminer(u.wallet.trim(), u.id.trim(), u.name.trim(), classList, { nonce });
      receipt = await tx.wait();
    }

    const invitationResults = [];
    for (const u of users) {
      const resInv = await sendUserInvitationSafe(u, 'examiner', u.wallet.trim(), u.name.trim());
      invitationResults.push({
        ...resInv,
        name: u.name,
        classes: u.classes,
        wallet: u.wallet,
      });
    }

    return res.json({
      success: true,
      hash: receipt.hash,
      blockNumber: receipt.blockNumber,
      gasUsed: receipt.gasUsed ? receipt.gasUsed.toString() : '0',
      results: invitationResults,
    });
  } catch (err) {
    logger.error('register-examiner error', { error: err.message });
    return res.status(400).json({ error: err.reason || err.shortMessage || err.message });
  }
});

// POST /api/admin/toggle-user-active
router.post('/toggle-user-active', async (req, res) => {
  try {
    const { wallet, active } = req.body;
    if (!wallet) return res.status(400).json({ error: 'Wallet address required' });

    const p = getProvider();
    const adminContract = getAdminContract();
    const adminAddr = await adminContract.runner.getAddress();
    const nonce = await p.getTransactionCount(adminAddr, 'latest');

    const tx = await adminContract.setUserActive(wallet.trim(), Boolean(active), { nonce });
    const receipt = await tx.wait();

    return res.json({
      success: true,
      hash: receipt.hash,
      blockNumber: receipt.blockNumber,
      gasUsed: receipt.gasUsed ? receipt.gasUsed.toString() : '0',
    });
  } catch (err) {
    logger.error('toggle-user-active error', { error: err.message });
    return res.status(400).json({ error: err.reason || err.shortMessage || err.message });
  }
});

// POST /api/admin/assign-class
router.post('/assign-class', async (req, res) => {
  try {
    const { wallet, classCode, role } = req.body;
    if (!wallet || !classCode) return res.status(400).json({ error: 'Wallet and classCode required' });

    const p = getProvider();
    const adminContract = getAdminContract();
    const adminAddr = await adminContract.runner.getAddress();
    const nonce = await p.getTransactionCount(adminAddr, 'latest');

    const cleanClass = classCode.trim().toUpperCase();
    let tx;
    if (role === 'Examiner') {
      tx = await adminContract.assignClassToExaminer(wallet.trim(), cleanClass, { nonce });
    } else {
      tx = await adminContract.assignClassToFaculty(wallet.trim(), cleanClass, { nonce });
    }
    const receipt = await tx.wait();

    return res.json({
      success: true,
      hash: receipt.hash,
      blockNumber: receipt.blockNumber,
      gasUsed: receipt.gasUsed ? receipt.gasUsed.toString() : '0',
    });
  } catch (err) {
    logger.error('assign-class error', { error: err.message });
    return res.status(400).json({ error: err.reason || err.shortMessage || err.message });
  }
});

// POST /api/admin/remove-class
router.post('/remove-class', async (req, res) => {
  try {
    const { wallet, classCode, role } = req.body;
    if (!wallet || !classCode) return res.status(400).json({ error: 'Wallet and classCode required' });

    const p = getProvider();
    const adminContract = getAdminContract();
    const adminAddr = await adminContract.runner.getAddress();
    const nonce = await p.getTransactionCount(adminAddr, 'latest');

    const cleanClass = classCode.trim().toUpperCase();
    let tx;
    if (role === 'Examiner') {
      tx = await adminContract.removeClassFromExaminer(wallet.trim(), cleanClass, { nonce });
    } else {
      tx = await adminContract.removeClassFromFaculty(wallet.trim(), cleanClass, { nonce });
    }
    const receipt = await tx.wait();

    return res.json({
      success: true,
      hash: receipt.hash,
      blockNumber: receipt.blockNumber,
      gasUsed: receipt.gasUsed ? receipt.gasUsed.toString() : '0',
    });
  } catch (err) {
    logger.error('remove-class error', { error: err.message });
    return res.status(400).json({ error: err.reason || err.shortMessage || err.message });
  }
});

module.exports = router;
