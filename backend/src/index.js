'use strict';

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '..', '.env') });

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
let bcrypt;
try {
  bcrypt = require('bcrypt');
} catch (e) {
  bcrypt = require('bcryptjs');
}
const db = require('./db');
const logger = require('./logger');

const authRoutes = require('./routes/auth');
const adminRoutes = require('./routes/admin');
const notificationsRoutes = require('./routes/notifications');
const { startEventListener } = require('./eventListener');

// --------------- Validate required env vars ---------------

const REQUIRED_ENV = ['JWT_SECRET', 'ADMIN_ID', 'ADMIN_PASSWORD'];
for (const key of REQUIRED_ENV) {
  if (!process.env[key]) {
    logger.error(`Missing required environment variable: ${key}`);
    process.exit(1);
  }
}

// --------------- App setup ---------------

const app = express();

app.use(helmet());

app.use(cors({
  origin: 'http://localhost:5173',
  credentials: true,
}));

app.use(express.json({ limit: '1mb' }));

// Global rate limiter
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later' },
});
app.use(limiter);

// Stricter rate limit for auth endpoints
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts, please try again later' },
});
app.use('/api/auth', authLimiter);

// --------------- Routes ---------------

app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/notifications', notificationsRoutes);

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Global error handler
app.use((err, _req, res, _next) => {
  logger.error('Unhandled error', { error: err.message, stack: err.stack });
  res.status(500).json({ error: 'Internal server error' });
});

// --------------- Seed admin ---------------

function seedAdmin() {
  const adminId = process.env.ADMIN_ID || 'ADMIN001';
  const adminPassword = process.env.ADMIN_PASSWORD || 'Admin@1234';
  const deployerWallet = process.env.DEPLOYER_WALLET || '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';

  const hash = bcrypt.hashSync(adminPassword, 12);

  const existing = db.prepare('SELECT id FROM users WHERE id = ?').get(adminId);
  if (existing) {
    db.prepare(`
      UPDATE users
      SET password_hash = ?,
          wallet = ?,
          status = 'Activated',
          failed_attempts = 0,
          locked_until = 0
      WHERE id = ?
    `).run(hash, deployerWallet, adminId);
    logger.info('Admin account refreshed and unlocked', { adminId });
    return;
  }

  db.prepare(`
    INSERT INTO users (id, password_hash, role, wallet, status, token_version, failed_attempts, locked_until)
    VALUES (?, ?, 'admin', ?, 'Activated', 1, 0, 0)
  `).run(adminId, hash, deployerWallet);

  logger.info('Admin account seeded', { adminId });
}

seedAdmin();

// --------------- Start server ---------------

const PORT = parseInt(process.env.PORT, 10) || 3001;

app.listen(PORT, () => {
  logger.info('Server started', { port: PORT });
  startEventListener();
});
