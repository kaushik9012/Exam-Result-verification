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
const rateLimit = require('express-rate-limit');
const db = require('../db');
const { getContract } = require('../contract');
const { authenticate } = require('../middleware/auth');
const { sendActivationEmail } = require('../mailer');
const logger = require('../logger');

const router = Router();

const BCRYPT_COST = 12;
const NONCE_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
const TOKEN_EXPIRY_MS = 48 * 60 * 60 * 1000; // 48 hours
const LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes
const MAX_FAILED = 5;
const JWT_EXPIRY = '1h';

// Rate limiters
const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Too many password reset requests. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// --------------- Zod Schemas ---------------

const loginSchema = z.object({
  id: z.string().min(1),
  password: z.string().min(1),
});

const verifySchema = z.object({
  id: z.string().min(1),
  signature: z.string().min(1),
});

const activateStartSchema = z.object({
  token: z.string().min(1),
});

const activateCompleteSchema = z.object({
  token: z.string().min(1),
  signature: z.string().min(1),
  newPassword: z.string().min(8),
});

const forgotPasswordSchema = z.object({
  id: z.string().min(1),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8),
});

// Helper for password strength: minimum 8 characters, at least one letter and one digit
function isStrongPassword(pwd) {
  return typeof pwd === 'string' && pwd.length >= 8 && /[A-Za-z]/.test(pwd) && /\d/.test(pwd);
}

// --------------- Prepared Statements ---------------

const findUser = db.prepare('SELECT * FROM users WHERE id = ?');
const findUserByEmail = db.prepare('SELECT * FROM users WHERE email = ?');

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

const findValidToken = db.prepare(
  'SELECT * FROM activation_tokens WHERE token_hash = ? AND used = 0 AND expires_at > ?'
);

const markTokenUsed = db.prepare(
  'UPDATE activation_tokens SET used = 1 WHERE token_hash = ?'
);

const invalidateTokensForUser = db.prepare(
  'UPDATE activation_tokens SET used = 1 WHERE id = ?'
);

const insertActivationToken = db.prepare(
  'INSERT INTO activation_tokens (id, token_hash, expires_at, used, created_at) VALUES (?, ?, ?, 0, ?)'
);

const activateUserPassword = db.prepare(
  `UPDATE users
     SET password_hash   = ?,
         status          = 'Activated',
         failed_attempts = 0,
         locked_until    = 0,
         nonce           = NULL,
         nonce_expires   = NULL
   WHERE id = ?`
);

const updatePasswordAndVersion = db.prepare(
  `UPDATE users
     SET password_hash = ?,
         token_version = token_version + 1,
         failed_attempts = 0,
         locked_until = 0
   WHERE id = ?`
);

// --------------- POST /api/auth/login ---------------

router.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request body' });
  }

  const { id, password } = parsed.data;
  const cleanId = id.trim();
  let user = findUser.get(cleanId);
  if (!user) {
    user = db.prepare('SELECT * FROM users WHERE LOWER(id) = LOWER(?)').get(cleanId);
  }

  if (!user) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  // Check account lockout
  if (user.locked_until && user.locked_until > Date.now()) {
    const remainingMins = Math.ceil((user.locked_until - Date.now()) / 60000);
    logger.warn('Login attempt on locked account', { userId: user.id });
    return res.status(401).json({
      error: `Account temporarily locked due to repeated failed attempts. Please try again in ${remainingMins} minute(s).`,
    });
  }

  // User must be activated before logging in
  if (!user.password_hash || user.status === 'Pending' || user.status === 'Not activated') {
    const attempts = (user.failed_attempts || 0) + 1;
    const lockedUntil = attempts >= MAX_FAILED ? Date.now() + LOCKOUT_MS : 0;
    updateFailedAttempts.run(attempts, lockedUntil, user.id);
    return res.status(401).json({ error: 'Account has not been activated. Please check your invitation email.' });
  }

  const passwordValid = bcrypt.compareSync(password, user.password_hash);

  if (!passwordValid) {
    const attempts = (user.failed_attempts || 0) + 1;
    const lockedUntil = attempts >= MAX_FAILED ? Date.now() + LOCKOUT_MS : 0;

    updateFailedAttempts.run(attempts, lockedUntil, user.id);

    if (lockedUntil) {
      logger.warn('Account locked due to repeated failures', { userId: user.id });
      return res.status(401).json({
        error: 'Account locked due to 5 consecutive failed attempts. Locked for 15 minutes.',
      });
    }

    return res.status(401).json({ error: 'Invalid credentials' });
  }

  // Success -- generate single-use nonce for wallet signature
  const nonce = crypto.randomBytes(32).toString('hex');
  const nonceExpires = Date.now() + NONCE_EXPIRY_MS;

  resetAttemptsAndSetNonce.run(nonce, nonceExpires, user.id);

  const nonceMessage = `Sign this message to authenticate: ${nonce}`;

  logger.info('Login phase 1 succeeded, nonce issued', { userId: user.id });

  return res.json({
    nonce: nonceMessage,
    message: nonceMessage,
    id: user.id,
  });
});

// --------------- POST /api/auth/verify ---------------

router.post('/verify', async (req, res) => {
  const parsed = verifySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request body' });
  }

  const { id, signature } = parsed.data;
  const cleanId = id.trim();
  let user = findUser.get(cleanId);
  if (!user) {
    user = db.prepare('SELECT * FROM users WHERE LOWER(id) = LOWER(?)').get(cleanId);
  }

  if (!user || !user.nonce || !user.nonce_expires) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  // Nonce expiry check
  if (user.nonce_expires < Date.now()) {
    clearNonce.run(user.id);
    return res.status(401).json({ error: 'Nonce expired, please login again' });
  }

  try {
    const nonceMessage = `Sign this message to authenticate: ${user.nonce}`;
    const recoveredAddress = ethers.verifyMessage(nonceMessage, signature);

    // Read on-chain wallet for this id
    const contract = getContract();
    let onChainWallet = null;
    try {
      onChainWallet = await contract.getWalletById(user.id);
      if ((!onChainWallet || onChainWallet === ethers.ZeroAddress) && user.role === 'admin') {
        onChainWallet = await contract.admin();
      }
    } catch (readErr) {
      if (user.role === 'admin' && user.wallet) {
        onChainWallet = user.wallet;
      } else {
        throw new Error('Unable to read contract from blockchain node. Please verify the local hardhat node is running at http://127.0.0.1:8545.');
      }
    }

    if (!onChainWallet || onChainWallet === ethers.ZeroAddress) {
      logger.warn('Signature verification failed: user not registered on-chain', {
        userId: user.id,
      });
      clearNonce.run(user.id);
      return res.status(403).json({
        error: `User ID ${user.id} is not registered on the blockchain. Please contact the administrator to complete on-chain registration.`,
      });
    }

    if (recoveredAddress.toLowerCase() !== onChainWallet.toLowerCase()) {
      logger.warn('Signature verification failed: wallet mismatch', {
        userId: user.id,
        recovered: recoveredAddress,
        onChain: onChainWallet,
      });
      clearNonce.run(user.id);
      return res.status(403).json({
        error: `Connected MetaMask account (${recoveredAddress.slice(0, 6)}...${recoveredAddress.slice(-4)}) does not match registered on-chain wallet (${onChainWallet.slice(0, 6)}...${onChainWallet.slice(-4)})`,
      });
    }

    // Verify user is active on-chain
    let onChainUser = null;
    let isUserActive = true;
    try {
      onChainUser = await contract.getUser(onChainWallet);
      isUserActive = onChainUser && (onChainUser.active !== undefined ? onChainUser.active : onChainUser[4]);
    } catch (err) {
      if (user.role !== 'admin') {
        throw err;
      }
    }

    if (!isUserActive) {
      logger.warn('On-chain user is not active', { userId: user.id, wallet: onChainWallet });
      clearNonce.run(user.id);
      return res.status(403).json({ error: 'Account is deactivated on-chain' });
    }

    // Clear nonce (single-use)
    clearNonce.run(user.id);

    // Issue JWT with tokenVersion to enforce immediate revocation on password reset
    const token = jwt.sign(
      { id: user.id, role: user.role, wallet: onChainWallet, tokenVersion: user.token_version },
      process.env.JWT_SECRET,
      { expiresIn: JWT_EXPIRY }
    );

    logger.info('Authentication complete, JWT issued', { userId: user.id });

    return res.json({
      token,
      role: user.role,
      wallet: onChainWallet,
      name: onChainUser?.name || (user.role === 'admin' ? 'System Administrator' : user.id),
      id: user.id,
    });
  } catch (err) {
    logger.error('Verify error', { userId: user.id, error: err.message });
    return res.status(500).json({ error: err.message || 'Authentication failed' });
  }
});

// --------------- POST /api/auth/activate/start ---------------

router.post('/activate/start', async (req, res) => {
  const parsed = activateStartSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Activation link is invalid or expired' });
  }

  const { token } = parsed.data;
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

  const tokenRecord = findValidToken.get(tokenHash, Date.now());
  if (!tokenRecord) {
    return res.status(400).json({ error: 'Activation link is invalid or expired' });
  }

  const user = findUser.get(tokenRecord.id);
  if (!user) {
    return res.status(400).json({ error: 'Activation link is invalid or expired' });
  }

  try {
    const contract = getContract();
    const onChainWallet = await contract.getWalletById(user.id);

    if (!onChainWallet || onChainWallet === ethers.ZeroAddress) {
      return res.status(400).json({ error: 'Activation link is invalid or expired' });
    }

    const onChainUser = await contract.getUser(onChainWallet);
    const isUserActive = onChainUser && (onChainUser.active !== undefined ? onChainUser.active : onChainUser[4]);

    if (!onChainUser || !isUserActive) {
      return res.status(400).json({ error: 'Activation link is invalid or expired' });
    }

    // Generate single-use nonce for wallet signature (5 min expiry)
    const nonce = crypto.randomBytes(32).toString('hex');
    const nonceExpires = Date.now() + NONCE_EXPIRY_MS;

    db.prepare('UPDATE users SET nonce = ?, nonce_expires = ? WHERE id = ?').run(
      nonce,
      nonceExpires,
      user.id
    );

    const nonceMessage = `Sign this message to activate your account: ${nonce}`;

    return res.json({
      message: nonceMessage,
      expectedWallet: onChainWallet,
      id: user.id,
      name: onChainUser.name || user.id,
    });
  } catch (err) {
    logger.error('Activate start error', { error: err.message });
    return res.status(400).json({ error: 'Activation link is invalid or expired' });
  }
});

// --------------- POST /api/auth/activate/complete ---------------

router.post('/activate/complete', async (req, res) => {
  const parsed = activateCompleteSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid activation data' });
  }

  const { token, signature, newPassword } = parsed.data;

  if (!isStrongPassword(newPassword)) {
    return res.status(400).json({
      error: 'Password must be at least 8 characters long and contain at least one letter and one number',
    });
  }

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const tokenRecord = findValidToken.get(tokenHash, Date.now());

  if (!tokenRecord) {
    return res.status(400).json({ error: 'Activation link is invalid or expired' });
  }

  const user = findUser.get(tokenRecord.id);
  if (!user || !user.nonce || !user.nonce_expires) {
    return res.status(400).json({ error: 'Activation session expired. Please open the link again.' });
  }

  if (user.nonce_expires < Date.now()) {
    clearNonce.run(user.id);
    return res.status(400).json({ error: 'Activation session expired. Please open the link again.' });
  }

  try {
    const nonceMessage = `Sign this message to activate your account: ${user.nonce}`;
    const recoveredAddress = ethers.verifyMessage(nonceMessage, signature);

    const contract = getContract();
    const onChainWallet = await contract.getWalletById(user.id);

    if (
      !onChainWallet ||
      onChainWallet === ethers.ZeroAddress ||
      recoveredAddress.toLowerCase() !== onChainWallet.toLowerCase()
    ) {
      clearNonce.run(user.id);
      return res.status(403).json({
        error: `Signature must be created with your registered wallet (${onChainWallet ? onChainWallet.slice(0, 6) + '...' + onChainWallet.slice(-4) : 'none'})`,
      });
    }

    const onChainUser = await contract.getUser(onChainWallet);
    const isUserActive = onChainUser && (onChainUser.active !== undefined ? onChainUser.active : onChainUser[4]);

    if (!onChainUser || !isUserActive) {
      clearNonce.run(user.id);
      return res.status(403).json({ error: 'Account is deactivated on-chain' });
    }

    // Mark token as used
    markTokenUsed.run(tokenHash);

    // Hash password with bcrypt cost 12
    const hash = bcrypt.hashSync(newPassword, BCRYPT_COST);

    // Activate user
    activateUserPassword.run(hash, user.id);

    logger.info('User account successfully activated', { userId: user.id });

    return res.json({ message: 'Account activated successfully. You can now log in.' });
  } catch (err) {
    logger.error('Activate complete error', { error: err.message });
    return res.status(500).json({ error: 'Account activation failed' });
  }
});

// --------------- POST /api/auth/forgot-password ---------------

router.post('/forgot-password', forgotPasswordLimiter, async (req, res) => {
  const parsed = forgotPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request body' });
  }

  const { id } = parsed.data;
  const GENERIC_RESPONSE = {
    message: 'If an account exists with this ID, an activation link has been sent to the registered email address.',
  };

  const user = findUser.get(id);
  if (!user || !user.email) {
    // Return generic response without revealing account existence
    return res.json(GENERIC_RESPONSE);
  }

  try {
    const contract = getContract();
    const onChainWallet = await contract.getWalletById(id);

    if (!onChainWallet || onChainWallet === ethers.ZeroAddress) {
      return res.json(GENERIC_RESPONSE);
    }

    const onChainUser = await contract.getUser(onChainWallet);
    const isUserActive = onChainUser && (onChainUser.active !== undefined ? onChainUser.active : onChainUser[4]);

    if (!onChainUser || !isUserActive) {
      return res.json(GENERIC_RESPONSE);
    }

    // Invalidate previous tokens
    invalidateTokensForUser.run(id);

    // Generate new 32-byte token
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const expiresAt = Date.now() + TOKEN_EXPIRY_MS;

    insertActivationToken.run(id, tokenHash, expiresAt, Date.now());

    // Send email
    await sendActivationEmail({
      email: user.email,
      name: onChainUser.name || id,
      id,
      token,
      wallet: onChainWallet,
    });

    db.prepare('UPDATE users SET last_invited_at = ? WHERE id = ?').run(Date.now(), id);

    return res.json(GENERIC_RESPONSE);
  } catch (err) {
    logger.error('Forgot password error', { error: err.message });
    return res.json(GENERIC_RESPONSE);
  }
});

// --------------- POST /api/auth/change-password ---------------

router.post('/change-password', authenticate, (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'New password must be at least 8 characters long',
    });
  }

  const { currentPassword, newPassword } = parsed.data;
  const user = findUser.get(req.user.id);

  if (!user || !user.password_hash) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const valid = bcrypt.compareSync(currentPassword, user.password_hash);
  if (!valid) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  if (newPassword === currentPassword) {
    return res.status(400).json({ error: 'New password must differ from the old password' });
  }

  if (!isStrongPassword(newPassword)) {
    return res.status(400).json({
      error: 'New password must contain at least one letter and one number',
    });
  }

  const hash = bcrypt.hashSync(newPassword, BCRYPT_COST);
  updatePasswordAndVersion.run(hash, req.user.id);

  logger.info('Password changed by user, tokenVersion incremented', { userId: req.user.id });

  return res.json({ message: 'Password changed successfully' });
});

// --------------- GET /api/auth/faculty ---------------

router.get('/faculty', authenticate, async (req, res) => {
  try {
    const classHash = req.query.classHash;
    const contract = getContract();
    const facultyUsers = db.prepare("SELECT id, wallet, email FROM users WHERE role = 'faculty' AND status = 'Activated'").all();
    const matched = [];
    for (const f of facultyUsers) {
      if (!f.wallet) continue;
      let isAssigned = true;
      if (classHash) {
        try {
          isAssigned = await contract.facultyClasses(f.wallet, classHash);
        } catch {
          isAssigned = false;
        }
      }
      if (isAssigned) {
        let onChainName = f.id;
        try {
          const onChainUser = await contract.getUser(f.wallet);
          if (onChainUser && onChainUser.name) onChainName = onChainUser.name;
        } catch {
          // Fallback
        }
        matched.push({
          id: f.id,
          name: onChainName,
          wallet: f.wallet,
          email: f.email,
        });
      }
    }
    return res.json({ faculty: matched });
  } catch (err) {
    logger.error('Error fetching class faculty', { error: err.message });
    return res.status(500).json({ error: 'Failed to fetch faculty list' });
  }
});

module.exports = router;
