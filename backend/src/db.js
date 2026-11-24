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

// Check if users table needs migration to support new email-based activation columns
let migrateNeeded = false;
try {
  const tableInfo = db.prepare('PRAGMA table_info(users)').all();
  if (tableInfo.length > 0) {
    const colNames = tableInfo.map((c) => c.name);
    if (!colNames.includes('email') || !colNames.includes('status') || !colNames.includes('token_version')) {
      migrateNeeded = true;
    }
  }
} catch {
  migrateNeeded = false;
}

if (migrateNeeded) {
  // Recreate users table cleanly for new email-based activation model
  db.exec(`DROP TABLE IF EXISTS activation_tokens;`);
  db.exec(`DROP TABLE IF EXISTS users;`);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id              TEXT PRIMARY KEY,
    role            TEXT NOT NULL CHECK(role IN ('admin', 'faculty', 'student')),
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

  CREATE INDEX IF NOT EXISTS idx_tokens_id ON activation_tokens(id);
  CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
  CREATE INDEX IF NOT EXISTS idx_users_wallet ON users(wallet);
`);

module.exports = db;
