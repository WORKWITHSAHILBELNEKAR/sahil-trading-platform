import Database from 'better-sqlite3';
import pg from 'pg';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { Pool } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

let sqliteDb = null;
let pgPool = null;
let dbMode = 'sqlite';

export function getDbMode() {
  return dbMode;
}

export function getDbPath() {
  if (process.env.DB_PATH && process.env.DB_PATH.trim()) {
    return path.resolve(process.env.DB_PATH.trim());
  }
  return path.join(ROOT_DIR, 'data', 'journal.db');
}

export function sanitizeUserRow(row) {
  if (!row) return null;
  const { password_hash: _p, ...safe } = row;
  return safe;
}

export function sanitizeAccountRow(row) {
  if (!row) return null;
  const { api_key_enc: _k, api_secret_enc: _s, ...safe } = row;
  return {
    ...safe,
    balance: Number(safe.balance ?? 0),
    equity: Number(safe.equity ?? 0),
    margin: Number(safe.margin ?? 0),
    free_margin: Number(safe.free_margin ?? 0),
    floating_pnl: Number(safe.floating_pnl ?? 0),
    closed_count: safe.closed_count !== undefined ? Number(safe.closed_count) : undefined,
    open_count: safe.open_count !== undefined ? Number(safe.open_count) : undefined,
    total_realized_pnl:
      safe.total_realized_pnl !== undefined ? Number(safe.total_realized_pnl) : undefined,
  };
}

function normalizeTradeRow(row) {
  return {
    ...row,
    lots: Number(row.lots ?? 0),
    open_price: Number(row.open_price ?? 0),
    close_price: Number(row.close_price ?? 0),
    commission: Number(row.commission ?? 0),
    swap: Number(row.swap ?? 0),
    gross_profit: Number(row.gross_profit ?? 0),
    profit: Number(row.profit ?? 0),
  };
}

function normalizePositionRow(row) {
  return {
    ...row,
    lots: Number(row.lots ?? 0),
    open_price: Number(row.open_price ?? 0),
    current_price: Number(row.current_price ?? 0),
    swap: Number(row.swap ?? 0),
    profit: Number(row.profit ?? 0),
  };
}

export async function initDb() {
  const databaseUrl = (process.env.DATABASE_URL || '').trim();

  if (databaseUrl) {
    dbMode = 'postgres';
    pgPool = new Pool({
      connectionString: databaseUrl,
      ssl:
        databaseUrl.includes('localhost') || databaseUrl.includes('127.0.0.1')
          ? false
          : { rejectUnauthorized: false },
    });

    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        full_name TEXT NOT NULL,
        country_code TEXT NOT NULL,
        phone TEXT NOT NULL,
        phone_e164 TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        telegram_chat_id TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS otp_codes (
        id TEXT PRIMARY KEY,
        phone_e164 TEXT NOT NULL,
        purpose TEXT NOT NULL,
        code_hash TEXT NOT NULL,
        telegram_chat_id TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        used INTEGER DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        user_id TEXT DEFAULT NULL,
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
        balance DOUBLE PRECISION DEFAULT 0,
        equity DOUBLE PRECISION DEFAULT 0,
        margin DOUBLE PRECISION DEFAULT 0,
        free_margin DOUBLE PRECISION DEFAULT 0,
        floating_pnl DOUBLE PRECISION DEFAULT 0,
        last_synced_at TEXT DEFAULT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      ALTER TABLE accounts ADD COLUMN IF NOT EXISTS user_id TEXT DEFAULT NULL;

      CREATE TABLE IF NOT EXISTS trades (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        external_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        lots DOUBLE PRECISION NOT NULL DEFAULT 0,
        open_time TEXT NOT NULL,
        close_time TEXT NOT NULL,
        open_price DOUBLE PRECISION DEFAULT 0,
        close_price DOUBLE PRECISION DEFAULT 0,
        commission DOUBLE PRECISION DEFAULT 0,
        swap DOUBLE PRECISION DEFAULT 0,
        gross_profit DOUBLE PRECISION DEFAULT 0,
        profit DOUBLE PRECISION NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'Closed',
        source TEXT DEFAULT 'exness_api',
        UNIQUE(account_id, external_id)
      );

      CREATE TABLE IF NOT EXISTS positions (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        external_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        lots DOUBLE PRECISION NOT NULL DEFAULT 0,
        open_time TEXT NOT NULL,
        open_price DOUBLE PRECISION DEFAULT 0,
        current_price DOUBLE PRECISION DEFAULT 0,
        swap DOUBLE PRECISION DEFAULT 0,
        profit DOUBLE PRECISION NOT NULL DEFAULT 0,
        UNIQUE(account_id, external_id)
      );

      CREATE INDEX IF NOT EXISTS idx_trades_account_close ON trades(account_id, close_time DESC);
      CREATE INDEX IF NOT EXISTS idx_positions_account ON positions(account_id);
      CREATE INDEX IF NOT EXISTS idx_accounts_user ON accounts(user_id);
      CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_codes(phone_e164, purpose, created_at DESC);
    `);

    console.log('[Sahil Trading Platform] Connected to permanent PostgreSQL database.');
    return;
  }

  dbMode = 'sqlite';
  const dbPath = getDbPath();
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  sqliteDb = new Database(dbPath);
  sqliteDb.pragma('journal_mode = WAL');
  sqliteDb.pragma('foreign_keys = ON');

  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      country_code TEXT NOT NULL,
      phone TEXT NOT NULL,
      phone_e164 TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      telegram_chat_id TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS otp_codes (
      id TEXT PRIMARY KEY,
      phone_e164 TEXT NOT NULL,
      purpose TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      telegram_chat_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      user_id TEXT DEFAULT NULL,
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

  // Ensure user_id column exists on pre-existing SQLite DBs
  const cols = sqliteDb.prepare("PRAGMA table_info(accounts)").all();
  if (!cols.some((c) => c.name === 'user_id')) {
    sqliteDb.exec('ALTER TABLE accounts ADD COLUMN user_id TEXT DEFAULT NULL');
  }
}

/* ==================== USERS, OTP & SESSIONS ==================== */

export async function getUserByPhone(phoneE164) {
  if (dbMode === 'postgres') {
    const r = await pgPool.query('SELECT * FROM users WHERE phone_e164 = $1', [phoneE164]);
    return r.rows[0] || null;
  }
  return sqliteDb.prepare('SELECT * FROM users WHERE phone_e164 = ?').get(phoneE164) || null;
}

export async function getUserById(id) {
  if (dbMode === 'postgres') {
    const r = await pgPool.query('SELECT * FROM users WHERE id = $1', [id]);
    return r.rows[0] || null;
  }
  return sqliteDb.prepare('SELECT * FROM users WHERE id = ?').get(id) || null;
}

export async function createUser(u) {
  const params = [
    u.id,
    u.full_name,
    u.country_code,
    u.phone,
    u.phone_e164,
    u.password_hash,
    u.telegram_chat_id || '',
    u.created_at,
    u.updated_at,
  ];
  if (dbMode === 'postgres') {
    await pgPool.query(
      `INSERT INTO users (id, full_name, country_code, phone, phone_e164, password_hash, telegram_chat_id, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      params
    );
    return;
  }
  sqliteDb
    .prepare(
      `INSERT INTO users (id, full_name, country_code, phone, phone_e164, password_hash, telegram_chat_id, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    )
    .run(...params);
}

export async function updateUserPassword(userId, passwordHash, now) {
  if (dbMode === 'postgres') {
    await pgPool.query('UPDATE users SET password_hash = $1, updated_at = $2 WHERE id = $3', [
      passwordHash,
      now,
      userId,
    ]);
    return;
  }
  sqliteDb
    .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
    .run(passwordHash, now, userId);
}

export async function updateUserTelegramChatId(userId, chatId, now) {
  if (dbMode === 'postgres') {
    await pgPool.query('UPDATE users SET telegram_chat_id = $1, updated_at = $2 WHERE id = $3', [
      String(chatId),
      now,
      userId,
    ]);
    return;
  }
  sqliteDb
    .prepare('UPDATE users SET telegram_chat_id = ?, updated_at = ? WHERE id = ?')
    .run(String(chatId), now, userId);
}

export async function createOtpCode({ phoneE164, purpose, codeHash, telegramChatId, expiresAt }) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  if (dbMode === 'postgres') {
    await pgPool.query(
      `INSERT INTO otp_codes (id, phone_e164, purpose, code_hash, telegram_chat_id, expires_at, used, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,0,$7)`,
      [id, phoneE164, purpose, codeHash, String(telegramChatId), expiresAt, now]
    );
    return id;
  }
  sqliteDb
    .prepare(
      `INSERT INTO otp_codes (id, phone_e164, purpose, code_hash, telegram_chat_id, expires_at, used, created_at)
       VALUES (?,?,?,?,?,?,0,?)`
    )
    .run(id, phoneE164, purpose, codeHash, String(telegramChatId), expiresAt, now);
  return id;
}

export async function verifyAndConsumeOtp({ phoneE164, purpose, codeHash }) {
  const nowIso = new Date().toISOString();
  if (dbMode === 'postgres') {
    const r = await pgPool.query(
      `SELECT * FROM otp_codes
       WHERE phone_e164 = $1 AND purpose = $2 AND code_hash = $3 AND used = 0 AND expires_at > $4
       ORDER BY created_at DESC LIMIT 1`,
      [phoneE164, purpose, codeHash, nowIso]
    );
    const row = r.rows[0];
    if (!row) return null;
    await pgPool.query('UPDATE otp_codes SET used = 1 WHERE id = $1', [row.id]);
    return row;
  }
  const row = sqliteDb
    .prepare(
      `SELECT * FROM otp_codes
       WHERE phone_e164 = ? AND purpose = ? AND code_hash = ? AND used = 0 AND expires_at > ?
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(phoneE164, purpose, codeHash, nowIso);
  if (!row) return null;
  sqliteDb.prepare('UPDATE otp_codes SET used = 1 WHERE id = ?').run(row.id);
  return row;
}

export async function createSession({ tokenHash, userId, expiresAt }) {
  const now = new Date().toISOString();
  if (dbMode === 'postgres') {
    await pgPool.query(
      'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES ($1,$2,$3,$4)',
      [tokenHash, userId, expiresAt, now]
    );
    return;
  }
  sqliteDb
    .prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?,?,?,?)')
    .run(tokenHash, userId, expiresAt, now);
}

export async function getSessionUser(tokenHash) {
  const nowIso = new Date().toISOString();
  if (dbMode === 'postgres') {
    const r = await pgPool.query(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > $2`,
      [tokenHash, nowIso]
    );
    return r.rows[0] || null;
  }
  return (
    sqliteDb
      .prepare(
        `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`
      )
      .get(tokenHash, nowIso) || null
  );
}

export async function deleteSession(tokenHash) {
  if (dbMode === 'postgres') {
    await pgPool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
    return;
  }
  sqliteDb.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export async function deleteAllUserSessions(userId) {
  if (dbMode === 'postgres') {
    await pgPool.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
    return;
  }
  sqliteDb.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

/* ==================== ACCOUNTS, TRADES & POSITIONS ==================== */

export async function countAccounts() {
  if (dbMode === 'postgres') {
    const r = await pgPool.query('SELECT COUNT(*)::int AS count FROM accounts');
    return r.rows[0]?.count ?? 0;
  }
  const r = sqliteDb.prepare('SELECT COUNT(*) AS count FROM accounts').get();
  return r?.count ?? 0;
}

export async function getAccountsWithCounts(userId = null) {
  if (userId) {
    const sqlPg = `
      SELECT a.*,
        (SELECT COUNT(*) FROM trades t WHERE t.account_id = a.id AND t.status = 'Closed') AS closed_count,
        (SELECT COUNT(*) FROM positions p WHERE p.account_id = a.id) AS open_count,
        (SELECT COALESCE(SUM(t.profit), 0) FROM trades t WHERE t.account_id = a.id AND t.status = 'Closed') AS total_realized_pnl
      FROM accounts a
      WHERE a.user_id = $1 OR a.user_id IS NULL
      ORDER BY a.created_at DESC
    `;
    if (dbMode === 'postgres') {
      const r = await pgPool.query(sqlPg, [userId]);
      return r.rows.map(sanitizeAccountRow);
    }
    return sqliteDb.prepare(sqlPg.replace('$1', '?')).all(userId).map(sanitizeAccountRow);
  }

  const sql = `
    SELECT a.*,
      (SELECT COUNT(*) FROM trades t WHERE t.account_id = a.id AND t.status = 'Closed') AS closed_count,
      (SELECT COUNT(*) FROM positions p WHERE p.account_id = a.id) AS open_count,
      (SELECT COALESCE(SUM(t.profit), 0) FROM trades t WHERE t.account_id = a.id AND t.status = 'Closed') AS total_realized_pnl
    FROM accounts a
    ORDER BY a.created_at DESC
  `;
  if (dbMode === 'postgres') {
    const r = await pgPool.query(sql);
    return r.rows.map(sanitizeAccountRow);
  }
  return sqliteDb.prepare(sql).all().map(sanitizeAccountRow);
}

export async function getAccountRaw(id, userId = null) {
  if (userId) {
    if (dbMode === 'postgres') {
      const r = await pgPool.query(
        'SELECT * FROM accounts WHERE id = $1 AND (user_id = $2 OR user_id IS NULL)',
        [id, userId]
      );
      return r.rows[0] || null;
    }
    return (
      sqliteDb
        .prepare('SELECT * FROM accounts WHERE id = ? AND (user_id = ? OR user_id IS NULL)')
        .get(id, userId) || null
    );
  }
  if (dbMode === 'postgres') {
    const r = await pgPool.query('SELECT * FROM accounts WHERE id = $1', [id]);
    return r.rows[0] || null;
  }
  return sqliteDb.prepare('SELECT * FROM accounts WHERE id = ?').get(id) || null;
}

export async function getAccountFull(id, userId = null) {
  const whereClausePg = userId
    ? 'WHERE a.id = $1 AND (a.user_id = $2 OR a.user_id IS NULL)'
    : 'WHERE a.id = $1';
  const whereClauseSqlite = userId
    ? 'WHERE a.id = ? AND (a.user_id = ? OR a.user_id IS NULL)'
    : 'WHERE a.id = ?';

  const accSqlPg = `
    SELECT a.*,
      (SELECT COUNT(*) FROM trades t WHERE t.account_id = a.id AND t.status = 'Closed') AS closed_count,
      (SELECT COUNT(*) FROM positions p WHERE p.account_id = a.id) AS open_count,
      (SELECT COALESCE(SUM(t.profit), 0) FROM trades t WHERE t.account_id = a.id AND t.status = 'Closed') AS total_realized_pnl
    FROM accounts a
    ${whereClausePg}
  `;

  if (dbMode === 'postgres') {
    const r = await pgPool.query(accSqlPg, userId ? [id, userId] : [id]);
    if (!r.rows[0]) return null;
    const tradesRes = await pgPool.query(
      'SELECT * FROM trades WHERE account_id = $1 ORDER BY close_time DESC',
      [id]
    );
    const posRes = await pgPool.query(
      'SELECT * FROM positions WHERE account_id = $1 ORDER BY open_time DESC',
      [id]
    );
    return {
      account: sanitizeAccountRow(r.rows[0]),
      trades: tradesRes.rows.map(normalizeTradeRow),
      positions: posRes.rows.map(normalizePositionRow),
    };
  }

  const accSqlSqlite = `
    SELECT a.*,
      (SELECT COUNT(*) FROM trades t WHERE t.account_id = a.id AND t.status = 'Closed') AS closed_count,
      (SELECT COUNT(*) FROM positions p WHERE p.account_id = a.id) AS open_count,
      (SELECT COALESCE(SUM(t.profit), 0) FROM trades t WHERE t.account_id = a.id AND t.status = 'Closed') AS total_realized_pnl
    FROM accounts a
    ${whereClauseSqlite}
  `;
  const row = userId
    ? sqliteDb.prepare(accSqlSqlite).get(id, userId)
    : sqliteDb.prepare(accSqlSqlite).get(id);
  if (!row) return null;
  const trades = sqliteDb
    .prepare('SELECT * FROM trades WHERE account_id = ? ORDER BY close_time DESC')
    .all(id)
    .map(normalizeTradeRow);
  const positions = sqliteDb
    .prepare('SELECT * FROM positions WHERE account_id = ? ORDER BY open_time DESC')
    .all(id)
    .map(normalizePositionRow);
  return {
    account: sanitizeAccountRow(row),
    trades,
    positions,
  };
}

export async function insertAccount(acc) {
  const values = [
    acc.id,
    acc.user_id ?? null,
    acc.nickname,
    acc.broker || 'Exness',
    acc.account_number,
    acc.environment || 'Real',
    acc.server || '',
    acc.api_host || 'https://api.exness.com',
    acc.discovered_host || '',
    acc.api_key_masked || '',
    acc.api_key_enc || '',
    acc.api_secret_enc || '',
    acc.connection_type || 'api_key',
    acc.currency || 'USD',
    Number(acc.balance) || 0,
    Number(acc.equity) || 0,
    Number(acc.margin) || 0,
    Number(acc.free_margin) || 0,
    Number(acc.floating_pnl) || 0,
    acc.last_synced_at ?? null,
    acc.created_at,
    acc.updated_at,
  ];

  if (dbMode === 'postgres') {
    await pgPool.query(
      `INSERT INTO accounts (
        id, user_id, nickname, broker, account_number, environment, server,
        api_host, discovered_host, api_key_masked, api_key_enc, api_secret_enc,
        connection_type, currency, balance, equity, margin, free_margin, floating_pnl,
        last_synced_at, created_at, updated_at
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22
      )`,
      values
    );
    return;
  }

  sqliteDb
    .prepare(
      `INSERT INTO accounts (
        id, user_id, nickname, broker, account_number, environment, server,
        api_host, discovered_host, api_key_masked, api_key_enc, api_secret_enc,
        connection_type, currency, balance, equity, margin, free_margin, floating_pnl,
        last_synced_at, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(...values);
}

export async function updateAccountAfterSync(id, meta, now) {
  const params = [
    meta.server || '',
    meta.discovered_host || '',
    meta.currency || '',
    Number(meta.balance) || 0,
    Number(meta.equity) || 0,
    Number(meta.margin) || 0,
    Number(meta.free_margin) || 0,
    Number(meta.floating_pnl) || 0,
    now,
    now,
    id,
  ];

  if (dbMode === 'postgres') {
    await pgPool.query(
      `UPDATE accounts SET
        server = COALESCE(NULLIF($1, ''), server),
        discovered_host = COALESCE(NULLIF($2, ''), discovered_host),
        currency = COALESCE(NULLIF($3, ''), currency),
        balance = $4,
        equity = $5,
        margin = $6,
        free_margin = $7,
        floating_pnl = $8,
        last_synced_at = $9,
        updated_at = $10
      WHERE id = $11`,
      params
    );
    return;
  }

  sqliteDb
    .prepare(
      `UPDATE accounts SET
        server = COALESCE(NULLIF(?, ''), server),
        discovered_host = COALESCE(NULLIF(?, ''), discovered_host),
        currency = COALESCE(NULLIF(?, ''), currency),
        balance = ?,
        equity = ?,
        margin = ?,
        free_margin = ?,
        floating_pnl = ?,
        last_synced_at = ?,
        updated_at = ?
      WHERE id = ?`
    )
    .run(...params);
}

export async function updateAccountBalanceAfterImport(id, balance, equity, now) {
  if (dbMode === 'postgres') {
    await pgPool.query(
      `UPDATE accounts SET balance = $1, equity = $2, last_synced_at = $3, updated_at = $4 WHERE id = $5`,
      [Number(balance) || 0, Number(equity) || 0, now, now, id]
    );
    return;
  }
  sqliteDb
    .prepare(
      `UPDATE accounts SET balance = ?, equity = ?, last_synced_at = ?, updated_at = ? WHERE id = ?`
    )
    .run(Number(balance) || 0, Number(equity) || 0, now, now, id);
}

export async function deleteAccountById(id, userId = null) {
  if (userId) {
    if (dbMode === 'postgres') {
      const r = await pgPool.query(
        'DELETE FROM accounts WHERE id = $1 AND (user_id = $2 OR user_id IS NULL)',
        [id, userId]
      );
      return r.rowCount > 0;
    }
    const r = sqliteDb
      .prepare('DELETE FROM accounts WHERE id = ? AND (user_id = ? OR user_id IS NULL)')
      .run(id, userId);
    return r.changes > 0;
  }
  if (dbMode === 'postgres') {
    const r = await pgPool.query('DELETE FROM accounts WHERE id = $1', [id]);
    return r.rowCount > 0;
  }
  const r = sqliteDb.prepare('DELETE FROM accounts WHERE id = ?').run(id);
  return r.changes > 0;
}

export async function getClosedSummary(accountId) {
  if (dbMode === 'postgres') {
    const r = await pgPool.query(
      "SELECT COALESCE(SUM(profit), 0)::double precision AS net_pnl, COUNT(*)::int AS cnt FROM trades WHERE account_id = $1 AND status = 'Closed'",
      [accountId]
    );
    return { net_pnl: Number(r.rows[0]?.net_pnl ?? 0), cnt: Number(r.rows[0]?.cnt ?? 0) };
  }
  const r = sqliteDb
    .prepare(
      "SELECT COALESCE(SUM(profit), 0) AS net_pnl, COUNT(*) AS cnt FROM trades WHERE account_id = ? AND status = 'Closed'"
    )
    .get(accountId);
  return { net_pnl: Number(r?.net_pnl ?? 0), cnt: Number(r?.cnt ?? 0) };
}

export async function upsertTradesAndPositions(
  accountId,
  trades = [],
  positions = [],
  replacePositions = false
) {
  const normTrades = trades.map((t) => ({
    id: crypto.randomUUID(),
    account_id: accountId,
    external_id: String(t.external_id || crypto.randomUUID()),
    symbol: String(t.symbol || 'UNKNOWN').toUpperCase(),
    side: t.side === 'Sell' ? 'Sell' : 'Buy',
    lots: Number(t.lots) || 0,
    open_time: String(t.open_time || t.close_time || new Date().toISOString()),
    close_time: String(t.close_time || t.open_time || new Date().toISOString()),
    open_price: Number(t.open_price) || 0,
    close_price: Number(t.close_price) || 0,
    commission: Number(t.commission) || 0,
    swap: Number(t.swap) || 0,
    gross_profit: Number(t.gross_profit ?? t.profit) || 0,
    profit: Number(t.profit) || 0,
    status: t.status || 'Closed',
    source: t.source || 'exness_api',
  }));

  const normPositions = positions.map((p) => ({
    id: crypto.randomUUID(),
    account_id: accountId,
    external_id: String(p.external_id || crypto.randomUUID()),
    symbol: String(p.symbol || 'UNKNOWN').toUpperCase(),
    side: p.side === 'Sell' ? 'Sell' : 'Buy',
    lots: Number(p.lots) || 0,
    open_time: String(p.open_time || new Date().toISOString()),
    open_price: Number(p.open_price) || 0,
    current_price: Number(p.current_price) || 0,
    swap: Number(p.swap) || 0,
    profit: Number(p.profit) || 0,
  }));

  if (dbMode === 'postgres') {
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');
      for (const t of normTrades) {
        await client.query(
          `INSERT INTO trades (
            id, account_id, external_id, symbol, side, lots,
            open_time, close_time, open_price, close_price,
            commission, swap, gross_profit, profit, status, source
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
          ON CONFLICT(account_id, external_id) DO UPDATE SET
            symbol = EXCLUDED.symbol,
            side = EXCLUDED.side,
            lots = EXCLUDED.lots,
            open_time = EXCLUDED.open_time,
            close_time = EXCLUDED.close_time,
            open_price = EXCLUDED.open_price,
            close_price = EXCLUDED.close_price,
            commission = EXCLUDED.commission,
            swap = EXCLUDED.swap,
            gross_profit = EXCLUDED.gross_profit,
            profit = EXCLUDED.profit,
            status = EXCLUDED.status,
            source = EXCLUDED.source`,
          [
            t.id,
            t.account_id,
            t.external_id,
            t.symbol,
            t.side,
            t.lots,
            t.open_time,
            t.close_time,
            t.open_price,
            t.close_price,
            t.commission,
            t.swap,
            t.gross_profit,
            t.profit,
            t.status,
            t.source,
          ]
        );
      }

      if (replacePositions) {
        await client.query('DELETE FROM positions WHERE account_id = $1', [accountId]);
      }

      for (const p of normPositions) {
        await client.query(
          `INSERT INTO positions (
            id, account_id, external_id, symbol, side, lots,
            open_time, open_price, current_price, swap, profit
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
          ON CONFLICT(account_id, external_id) DO UPDATE SET
            symbol = EXCLUDED.symbol,
            side = EXCLUDED.side,
            lots = EXCLUDED.lots,
            open_time = EXCLUDED.open_time,
            open_price = EXCLUDED.open_price,
            current_price = EXCLUDED.current_price,
            swap = EXCLUDED.swap,
            profit = EXCLUDED.profit`,
          [
            p.id,
            p.account_id,
            p.external_id,
            p.symbol,
            p.side,
            p.lots,
            p.open_time,
            p.open_price,
            p.current_price,
            p.swap,
            p.profit,
          ]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    return;
  }

  const upsertTrade = sqliteDb.prepare(`
    INSERT INTO trades (
      id, account_id, external_id, symbol, side, lots,
      open_time, close_time, open_price, close_price,
      commission, swap, gross_profit, profit, status, source
    ) VALUES (
      @id, @account_id, @external_id, @symbol, @side, @lots,
      @open_time, @close_time, @open_price, @close_price,
      @commission, @swap, @gross_profit, @profit, @status, @source
    )
    ON CONFLICT(account_id, external_id) DO UPDATE SET
      symbol = excluded.symbol,
      side = excluded.side,
      lots = excluded.lots,
      open_time = excluded.open_time,
      close_time = excluded.close_time,
      open_price = excluded.open_price,
      close_price = excluded.close_price,
      commission = excluded.commission,
      swap = excluded.swap,
      gross_profit = excluded.gross_profit,
      profit = excluded.profit,
      status = excluded.status,
      source = excluded.source
  `);

  const upsertPos = sqliteDb.prepare(`
    INSERT INTO positions (
      id, account_id, external_id, symbol, side, lots,
      open_time, open_price, current_price, swap, profit
    ) VALUES (
      @id, @account_id, @external_id, @symbol, @side, @lots,
      @open_time, @open_price, @current_price, @swap, @profit
    )
    ON CONFLICT(account_id, external_id) DO UPDATE SET
      symbol = excluded.symbol,
      side = excluded.side,
      lots = excluded.lots,
      open_time = excluded.open_time,
      open_price = excluded.open_price,
      current_price = excluded.current_price,
      swap = excluded.swap,
      profit = excluded.profit
  `);

  const tx = sqliteDb.transaction(() => {
    for (const t of normTrades) upsertTrade.run(t);
    if (replacePositions) {
      sqliteDb.prepare('DELETE FROM positions WHERE account_id = ?').run(accountId);
    }
    for (const p of normPositions) upsertPos.run(p);
  });
  tx();
}
