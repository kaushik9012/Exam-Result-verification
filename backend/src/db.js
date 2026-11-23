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

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id              TEXT PRIMARY KEY,
    password_hash   TEXT NOT NULL,
    role            TEXT NOT NULL CHECK(role IN ('admin', 'faculty', 'student')),
    wallet          TEXT,
    must_change_password INTEGER NOT NULL DEFAULT 1,
    locked_until    INTEGER NOT NULL DEFAULT 0,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    nonce           TEXT,
    nonce_expires   INTEGER
  );
`);

module.exports = db;
