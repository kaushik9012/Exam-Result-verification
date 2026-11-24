'use strict';

const { Router } = require('express');
const db = require('../db');
const { authenticate } = require('../middleware/auth');
const logger = require('../logger');

const router = Router();
router.use(authenticate);

const getNotificationsStmt = db.prepare(`
  SELECT id, user_id, request_id, type, created_at, read_at
  FROM notifications
  WHERE user_id = ?
  ORDER BY created_at DESC
  LIMIT 50
`);

const getUnreadCountStmt = db.prepare(`
  SELECT COUNT(*) as count
  FROM notifications
  WHERE user_id = ? AND read_at IS NULL
`);

const markNotificationReadStmt = db.prepare(`
  UPDATE notifications
  SET read_at = ?
  WHERE id = ? AND user_id = ?
`);

const markAllReadStmt = db.prepare(`
  UPDATE notifications
  SET read_at = ?
  WHERE user_id = ? AND read_at IS NULL
`);

// GET /api/notifications
router.get('/', (req, res) => {
  try {
    const rows = getNotificationsStmt.all(req.user.id);
    const unread = getUnreadCountStmt.get(req.user.id);

    const notifications = rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      requestId: r.request_id,
      type: r.type,
      createdAt: r.created_at,
      readAt: r.read_at,
    }));

    res.json({
      notifications,
      unreadCount: unread ? unread.count : 0,
    });
  } catch (err) {
    logger.error('Failed to fetch notifications', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to fetch notifications' });
  }
});

// POST /api/notifications/:id/read
router.post('/:id/read', (req, res) => {
  const notifId = parseInt(req.params.id, 10);
  if (isNaN(notifId)) {
    return res.status(400).json({ error: 'Invalid notification ID' });
  }

  try {
    const now = Math.floor(Date.now() / 1000);
    markNotificationReadStmt.run(now, notifId, req.user.id);
    res.json({ success: true, id: notifId, readAt: now });
  } catch (err) {
    logger.error('Failed to mark notification read', { error: err.message, notifId, userId: req.user.id });
    res.status(500).json({ error: 'Failed to mark notification read' });
  }
});

// POST /api/notifications/read-all
router.post('/read-all', (req, res) => {
  try {
    const now = Math.floor(Date.now() / 1000);
    markAllReadStmt.run(now, req.user.id);
    res.json({ success: true, readAt: now });
  } catch (err) {
    logger.error('Failed to mark all notifications read', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to mark all notifications read' });
  }
});

module.exports = router;
