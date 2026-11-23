'use strict';

const jwt = require('jsonwebtoken');
const logger = require('../logger');

const JWT_SECRET = process.env.JWT_SECRET;

/**
 * Middleware: verify JWT from Authorization: Bearer <token> header.
 * Attaches decoded payload ({ id, role, wallet }) to req.user.
 */
function authenticate(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const token = header.slice(7);

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = {
      id: decoded.id,
      role: decoded.role,
      wallet: decoded.wallet,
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
