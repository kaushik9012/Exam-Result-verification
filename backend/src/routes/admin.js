'use strict';

const { Router } = require('express');
const crypto = require('crypto');
let bcrypt;
try {
  bcrypt = require('bcrypt');
} catch (e) {
  bcrypt = require('bcryptjs');
}
const { z } = require('zod');
const db = require('../db');
const { getContract } = require('../contract');
const { authenticate, requireRole } = require('../middleware/auth');
const logger = require('../logger');

const router = Router();

const SALT_ROUNDS = 10;
const TEMP_PASSWORD_LENGTH = 12;

// --------------- Zod Schemas ---------------

const credentialsSchema = z.object({
  users: z.array(
    z.object({
      id: z.string().min(1),
      wallet: z.string().min(1),
      role: z.enum(['faculty', 'student']),
    })
  ).min(1),
});

const resetPasswordSchema = z.object({
  id: z.string().min(1),
});

// --------------- Helpers ---------------

function generateTempPassword() {
  return crypto.randomBytes(TEMP_PASSWORD_LENGTH)
    .toString('base64url')
    .slice(0, TEMP_PASSWORD_LENGTH);
}

// --------------- Prepared Statements ---------------

const upsertUser = db.prepare(`
  INSERT INTO users (id, password_hash, role, wallet, must_change_password, locked_until, failed_attempts)
  VALUES (?, ?, ?, ?, 1, 0, 0)
  ON CONFLICT(id) DO UPDATE SET
    password_hash        = excluded.password_hash,
    role                 = excluded.role,
    wallet               = excluded.wallet,
    must_change_password = 1,
    locked_until         = 0,
    failed_attempts      = 0
`);

const updatePasswordReset = db.prepare(
  'UPDATE users SET password_hash = ?, must_change_password = 1, locked_until = 0, failed_attempts = 0 WHERE id = ?'
);

const findUser = db.prepare('SELECT * FROM users WHERE id = ?');

// --------------- Middleware ---------------

router.use(authenticate);
router.use(requireRole('admin'));

// --------------- POST /api/admin/credentials ---------------

router.post('/credentials', async (req, res) => {
  const parsed = credentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request body', details: parsed.error.issues });
  }

  const { users } = parsed.data;

  try {
    const contract = getContract();
    const credentials = [];

    for (const entry of users) {
      // Verify on-chain: the id must map to the stated wallet
      const onChainWallet = await contract.getWalletById(entry.id);

      if (
        !onChainWallet ||
        onChainWallet.toLowerCase() !== entry.wallet.toLowerCase()
      ) {
        logger.warn('On-chain wallet mismatch during credential creation', {
          userId: entry.id,
          expected: entry.wallet,
          onChain: onChainWallet,
        });
        return res.status(400).json({
          error: `On-chain verification failed for user ${entry.id}`,
        });
      }

      const tempPassword = generateTempPassword();
      const hash = bcrypt.hashSync(tempPassword, SALT_ROUNDS);

      upsertUser.run(entry.id, hash, entry.role, entry.wallet);

      credentials.push({
        id: entry.id,
        temporaryPassword: tempPassword,
        role: entry.role,
      });
    }

    logger.info('Credentials created', { count: credentials.length, adminId: req.user.id });

    return res.json({ credentials });
  } catch (err) {
    logger.error('Credential creation failed', { error: err.message });
    return res.status(500).json({ error: 'Failed to create credentials' });
  }
});

// --------------- POST /api/admin/reset-password ---------------

router.post('/reset-password', (req, res) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request body' });
  }

  const { id } = parsed.data;
  const user = findUser.get(id);

  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  const tempPassword = generateTempPassword();
  const hash = bcrypt.hashSync(tempPassword, SALT_ROUNDS);

  updatePasswordReset.run(hash, id);

  logger.info('Password reset by admin', { userId: id, adminId: req.user.id });

  return res.json({ id, temporaryPassword: tempPassword });
});

module.exports = router;
