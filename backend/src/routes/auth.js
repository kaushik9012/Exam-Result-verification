'use strict';

const { Router } = require('express');
const crypto = require('crypto');
let bcrypt;
try {
  bcrypt = require('bcrypt');
} catch (e) {
  bcrypt = require('bcryptjs');
}
const jwt = require('jsonwebtoken');
const { ethers } = require('ethers');
const { z } = require('zod');
const db = require('../db');
const { getContract } = require('../contract');
const { authenticate } = require('../middleware/auth');
const logger = require('../logger');

const router = Router();

const SALT_ROUNDS = 10;
const NONCE_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
const LOCKOUT_MS = 15 * 60 * 1000;     // 15 minutes
const MAX_FAILED = 5;
const JWT_EXPIRY = '1h';

// --------------- Zod Schemas ---------------

const loginSchema = z.object({
  id: z.string().min(1),
  password: z.string().min(1),
});

const verifySchema = z.object({
  id: z.string().min(1),
  signature: z.string().min(1),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8),
});

// --------------- Prepared Statements ---------------

const findUser = db.prepare('SELECT * FROM users WHERE id = ?');

const updateFailedAttempts = db.prepare(
  'UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?'
);

const resetAttemptsAndSetNonce = db.prepare(
  `UPDATE users
     SET failed_attempts = 0,
         locked_until    = 0,
         nonce           = ?,
         nonce_expires   = ?
   WHERE id = ?`
);

const clearNonce = db.prepare(
  'UPDATE users SET nonce = NULL, nonce_expires = NULL WHERE id = ?'
);

const updatePassword = db.prepare(
  'UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?'
);

// --------------- POST /api/auth/login ---------------

router.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request body' });
  }

  const { id, password } = parsed.data;
  const user = findUser.get(id);

  if (!user) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  // Check account lockout
  if (user.locked_until && user.locked_until > Date.now()) {
    logger.warn('Login attempt on locked account', { userId: id });
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const passwordValid = bcrypt.compareSync(password, user.password_hash);

  if (!passwordValid) {
    const attempts = (user.failed_attempts || 0) + 1;
    const lockedUntil = attempts >= MAX_FAILED ? Date.now() + LOCKOUT_MS : 0;

    updateFailedAttempts.run(attempts, lockedUntil, id);

    if (lockedUntil) {
      logger.warn('Account locked due to repeated failures', { userId: id });
    }

    return res.status(401).json({ error: 'Invalid credentials' });
  }

  // Success -- generate nonce
  const nonce = crypto.randomBytes(32).toString('hex');
  const nonceExpires = Date.now() + NONCE_EXPIRY_MS;

  resetAttemptsAndSetNonce.run(nonce, nonceExpires, id);

  const nonceMessage = `Sign this message to authenticate: ${nonce}`;

  logger.info('Login phase 1 succeeded, nonce issued', { userId: id });

  return res.json({
    nonce: nonceMessage,
    message: nonceMessage,
    requirePasswordChange: Boolean(user.must_change_password),
  });
});

// --------------- POST /api/auth/verify ---------------

router.post('/verify', async (req, res) => {
  const parsed = verifySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request body' });
  }

  const { id, signature } = parsed.data;
  const user = findUser.get(id);

  if (!user || !user.nonce || !user.nonce_expires) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  // Nonce expiry check
  if (user.nonce_expires < Date.now()) {
    clearNonce.run(id);
    return res.status(401).json({ error: 'Nonce expired, please login again' });
  }

  try {
    const nonceMessage = `Sign this message to authenticate: ${user.nonce}`;
    const recoveredAddress = ethers.verifyMessage(nonceMessage, signature);

    // Read on-chain wallet for this id
    const contract = getContract();
    let onChainWallet = await contract.getWalletById(id);
    if ((!onChainWallet || onChainWallet === ethers.ZeroAddress) && user.role === 'admin') {
      onChainWallet = await contract.admin();
    }

    if (
      !onChainWallet ||
      onChainWallet === ethers.ZeroAddress ||
      recoveredAddress.toLowerCase() !== onChainWallet.toLowerCase()
    ) {
      logger.warn('Signature verification failed: wallet mismatch', {
        userId: id,
        recovered: recoveredAddress,
        onChain: onChainWallet,
      });
      clearNonce.run(id);
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Verify user is active on-chain
    const onChainUser = await contract.getUser(onChainWallet);
    const isUserActive = onChainUser && (onChainUser.active !== undefined ? onChainUser.active : onChainUser[4]);
    if (!onChainUser || !isUserActive) {
      logger.warn('On-chain user is not active', { userId: id, wallet: onChainWallet });
      clearNonce.run(id);
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Clear nonce (single-use)
    clearNonce.run(id);

    // Issue JWT
    const token = jwt.sign(
      { id: user.id, role: user.role, wallet: onChainWallet },
      process.env.JWT_SECRET,
      { expiresIn: JWT_EXPIRY }
    );

    logger.info('Authentication complete, JWT issued', { userId: id });

    return res.json({
      token,
      role: user.role,
      wallet: onChainWallet,
      name: onChainUser.name || id,
      mustChangePassword: Boolean(user.must_change_password),
    });
  } catch (err) {
    logger.error('Verify error', { userId: id, error: err.message });
    return res.status(500).json({ error: 'Authentication failed' });
  }
});

// --------------- POST /api/auth/change-password ---------------

router.post('/change-password', authenticate, (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'New password must be at least 8 characters',
    });
  }

  const { currentPassword, newPassword } = parsed.data;
  const user = findUser.get(req.user.id);

  if (!user) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const valid = bcrypt.compareSync(currentPassword, user.password_hash);
  if (!valid) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const hash = bcrypt.hashSync(newPassword, SALT_ROUNDS);
  updatePassword.run(hash, req.user.id);

  logger.info('Password changed', { userId: req.user.id });

  return res.json({ message: 'Password changed successfully' });
});

module.exports = router;
