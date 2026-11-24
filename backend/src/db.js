'use strict';

const path = require('path');
const fs = require('fs');

const DATA_DIR = path.resolve(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'auth.db');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

let db;
try {
  const BetterSqlite3 = require('better-sqlite3');
  db = new BetterSqlite3(DB_PATH);
} catch (e) {
  // Seamless fallback to node:sqlite (DatabaseSync) built into Node 22+
  const { DatabaseSync } = require('node:sqlite');
  db = new DatabaseSync(DB_PATH);
  if (!db.pragma) {
    db.pragma = (str) => db.exec('PRAGMA ' + str);
  }
}

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Check if users table needs migration for email-based activation or examiner role
try {
  const usersMeta = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'users'").get();
  if (usersMeta && usersMeta.sql && !usersMeta.sql.includes("'examiner'")) {
    db.pragma('foreign_keys = OFF');
    db.exec(`
      CREATE TABLE users_new (
        id              TEXT PRIMARY KEY,
        role            TEXT NOT NULL CHECK(role IN ('admin', 'faculty', 'student', 'examiner')),
        email           TEXT UNIQUE,
        wallet          TEXT,
        password_hash   TEXT,
        status          TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'Sent', 'Failed', 'Activated', 'Not activated')),
        token_version   INTEGER NOT NULL DEFAULT 1,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until    INTEGER NOT NULL DEFAULT 0,
        invitation_failure_reason TEXT,
        last_invited_at INTEGER,
        nonce           TEXT,
        nonce_expires   INTEGER,
        created_at      INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
      );
      INSERT INTO users_new SELECT * FROM users;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;
      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
      CREATE INDEX IF NOT EXISTS idx_users_wallet ON users(wallet);
    `);
    db.pragma('foreign_keys = ON');
  }
} catch {
  // Fresh install will create table below
}

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id              TEXT PRIMARY KEY,
    role            TEXT NOT NULL CHECK(role IN ('admin', 'faculty', 'student', 'examiner')),
    email           TEXT UNIQUE,
    wallet          TEXT,
    password_hash   TEXT,
    status          TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'Sent', 'Failed', 'Activated', 'Not activated')),
    token_version   INTEGER NOT NULL DEFAULT 1,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until    INTEGER NOT NULL DEFAULT 0,
    invitation_failure_reason TEXT,
    last_invited_at INTEGER,
    nonce           TEXT,
    nonce_expires   INTEGER,
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
  );

  CREATE TABLE IF NOT EXISTS activation_tokens (
    id              TEXT NOT NULL,
    token_hash      TEXT PRIMARY KEY,
    expires_at      INTEGER NOT NULL,
    used            INTEGER NOT NULL DEFAULT 0,
    created_at      INTEGER NOT NULL,
    FOREIGN KEY(id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL,
    request_id INTEGER NOT NULL,
    type       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    read_at    INTEGER
  );

  CREATE TABLE IF NOT EXISTS event_sync_state (
    key        TEXT PRIMARY KEY,
    last_block INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS processed_events (
    event_id     TEXT PRIMARY KEY,
    processed_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_tokens_id ON activation_tokens(id);
  CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
  CREATE INDEX IF NOT EXISTS idx_users_wallet ON users(wallet);
  CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);
`);

module.exports = db;
