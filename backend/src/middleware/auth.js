'use strict';

const jwt = require('jsonwebtoken');
const db = require('../db');
const logger = require('../logger');

const JWT_SECRET = process.env.JWT_SECRET;

const findUserVersion = db.prepare('SELECT id, role, token_version FROM users WHERE id = ?');

/**
 * Middleware: verify JWT from Authorization: Bearer <token> header.
 * Attaches decoded payload ({ id, role, wallet, tokenVersion }) to req.user.
 * Also verifies that tokenVersion matches the user's current token_version in SQLite
 * so that password resets and password changes immediately invalidate older JWTs.
 */
function authenticate(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const token = header.slice(7);

  try {
    const secret = process.env.JWT_SECRET || JWT_SECRET;
    const decoded = jwt.verify(token, secret);

    const user = findUserVersion.get(decoded.id);
    if (!user || (decoded.tokenVersion !== undefined && user.token_version !== decoded.tokenVersion)) {
      logger.warn('JWT rejected: tokenVersion mismatch or user deleted', { userId: decoded.id });
      return res.status(401).json({ error: 'Session expired or invalidated' });
    }

    req.user = {
      id: decoded.id,
      role: decoded.role,
      wallet: decoded.wallet,
      tokenVersion: user.token_version,
    };
    return next();
  } catch (err) {
    logger.warn('JWT verification failed', { reason: err.message });
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

/**
 * Factory: returns middleware that checks req.user.role against allowed roles.
 * Usage: requireRole('admin')  or  requireRole('admin', 'faculty')
 */
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    return next();
  };
}

module.exports = { authenticate, requireRole };
