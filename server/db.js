import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

let dbInstance = null;

export function getDbPath() {
  if (process.env.DB_PATH && process.env.DB_PATH.trim()) {
    return path.resolve(process.env.DB_PATH.trim());
  }
  return path.join(ROOT_DIR, 'data', 'journal.db');
}

export function initDb(customPath = null) {
  if (dbInstance && !customPath) return dbInstance;

  const dbPath = customPath || getDbPath();
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      nickname TEXT NOT NULL,
      broker TEXT NOT NULL DEFAULT 'Exness',
      account_number TEXT NOT NULL,
      environment TEXT NOT NULL DEFAULT 'Real',
      server TEXT DEFAULT '',
      api_host TEXT DEFAULT 'https://api.exness.com',
      discovered_host TEXT DEFAULT '',
      api_key_masked TEXT DEFAULT '',
      api_key_enc TEXT DEFAULT '',
      api_secret_enc TEXT DEFAULT '',
      connection_type TEXT NOT NULL DEFAULT 'api_key',
      currency TEXT DEFAULT 'USD',
      balance REAL DEFAULT 0,
      equity REAL DEFAULT 0,
      margin REAL DEFAULT 0,
      free_margin REAL DEFAULT 0,
      floating_pnl REAL DEFAULT 0,
      last_synced_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trades (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      external_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      lots REAL NOT NULL DEFAULT 0,
      open_time TEXT NOT NULL,
      close_time TEXT NOT NULL,
      open_price REAL DEFAULT 0,
      close_price REAL DEFAULT 0,
      commission REAL DEFAULT 0,
      swap REAL DEFAULT 0,
      gross_profit REAL DEFAULT 0,
      profit REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Closed',
      source TEXT DEFAULT 'exness_api',
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE,
      UNIQUE(account_id, external_id)
    );

    CREATE TABLE IF NOT EXISTS positions (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      external_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      lots REAL NOT NULL DEFAULT 0,
      open_time TEXT NOT NULL,
      open_price REAL DEFAULT 0,
      current_price REAL DEFAULT 0,
      swap REAL DEFAULT 0,
      profit REAL NOT NULL DEFAULT 0,
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE,
      UNIQUE(account_id, external_id)
    );

    CREATE INDEX IF NOT EXISTS idx_trades_account_close ON trades(account_id, close_time DESC);
    CREATE INDEX IF NOT EXISTS idx_positions_account ON positions(account_id);
  `);

  if (!customPath) {
    dbInstance = db;
  }
  return db;
}

export function getDb() {
  if (!dbInstance) {
    return initDb();
  }
  return dbInstance;
}

export function sanitizeAccountRow(row) {
  if (!row) return null;
  const {
    api_key_enc: _k,
    api_secret_enc: _s,
    ...safe
  } = row;
  return safe;
}
