import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { initDb, getDb, sanitizeAccountRow } from './db.js';
import { encryptSecret, decryptSecret, maskApiKey } from './crypto.js';
import { pullExnessAccountData } from './exnessClient.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

initDb();

const app = express();
app.use(cors());
app.use(express.json({ limit: '15mb' }));

function getAccountsWithCounts(db) {
  const rows = db
    .prepare(
      `
      SELECT a.*,
        (SELECT COUNT(*) FROM trades t WHERE t.account_id = a.id AND t.status = 'Closed') AS closed_count,
        (SELECT COUNT(*) FROM positions p WHERE p.account_id = a.id) AS open_count,
        (SELECT COALESCE(SUM(t.profit), 0) FROM trades t WHERE t.account_id = a.id AND t.status = 'Closed') AS total_realized_pnl
      FROM accounts a
      ORDER BY a.created_at DESC
    `
    )
    .all();
  return rows.map(sanitizeAccountRow);
}

function getAccountFull(db, accountId) {
  const row = db
    .prepare(
      `
      SELECT a.*,
        (SELECT COUNT(*) FROM trades t WHERE t.account_id = a.id AND t.status = 'Closed') AS closed_count,
        (SELECT COUNT(*) FROM positions p WHERE p.account_id = a.id) AS open_count,
        (SELECT COALESCE(SUM(t.profit), 0) FROM trades t WHERE t.account_id = a.id AND t.status = 'Closed') AS total_realized_pnl
      FROM accounts a
      WHERE a.id = ?
    `
    )
    .get(accountId);
  if (!row) return null;
  const trades = db
    .prepare('SELECT * FROM trades WHERE account_id = ? ORDER BY close_time DESC')
    .all(accountId);
  const positions = db
    .prepare('SELECT * FROM positions WHERE account_id = ? ORDER BY open_time DESC')
    .all(accountId);
  return {
    account: sanitizeAccountRow(row),
    trades,
    positions,
  };
}

function upsertTradesAndPositions(db, accountId, trades = [], positions = [], replacePositions = false) {
  const upsertTrade = db.prepare(`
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

  const upsertPos = db.prepare(`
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

  const tx = db.transaction(() => {
    for (const t of trades) {
      upsertTrade.run({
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
      });
    }

    if (replacePositions) {
      db.prepare('DELETE FROM positions WHERE account_id = ?').run(accountId);
    }

    for (const p of positions) {
      upsertPos.run({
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
      });
    }
  });

  tx();
}

// Health check
app.get('/api/health', (_req, res) => {
  const db = getDb();
  const row = db.prepare('SELECT COUNT(*) AS count FROM accounts').get();
  res.json({
    ok: true,
    status: 'connected',
    service: 'sahil-trading-platform',
    timestamp: new Date().toISOString(),
    accountsCount: row?.count ?? 0,
  });
});

// List all connected accounts (never returns encrypted secrets)
app.get('/api/accounts', (_req, res) => {
  const db = getDb();
  res.json({ ok: true, accounts: getAccountsWithCounts(db) });
});

// Get single account + trades + open positions
app.get('/api/accounts/:id', (req, res) => {
  const db = getDb();
  const payload = getAccountFull(db, req.params.id);
  if (!payload) {
    return res.status(404).json({ ok: false, error: 'Account not found' });
  }
  return res.json({ ok: true, ...payload });
});

// Create an import-only account (for CSV / MT5 HTML statement upload)
app.post('/api/accounts', (req, res) => {
  const db = getDb();
  const {
    nickname,
    accountNumber = 'IMPORT',
    environment = 'Real',
    server = 'Statement Import',
    currency = 'USD',
  } = req.body || {};

  const cleanNickname = String(nickname || '').trim();
  if (!cleanNickname) {
    return res.status(400).json({ ok: false, error: 'Account nickname is required' });
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO accounts (
      id, nickname, broker, account_number, environment, server,
      connection_type, currency, created_at, updated_at
    ) VALUES (?, ?, 'Exness', ?, ?, ?, 'import', ?, ?, ?)
  `).run(
    id,
    cleanNickname,
    String(accountNumber).trim() || 'IMPORT',
    environment === 'Demo' ? 'Demo' : 'Real',
    String(server || '').trim(),
    String(currency || 'USD').trim(),
    now,
    now
  );

  const full = getAccountFull(db, id);
  return res.status(201).json({ ok: true, ...full });
});

// Delete account (cascades trades and positions)
app.delete('/api/accounts/:id', (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT id FROM accounts WHERE id = ?').get(req.params.id);
  if (!existing) {
    return res.status(404).json({ ok: false, error: 'Account not found' });
  }
  db.prepare('DELETE FROM accounts WHERE id = ?').run(req.params.id);
  return res.json({ ok: true, deletedId: req.params.id });
});

// Connect Exness account via official API Key + Ed25519 Secret
app.post('/api/brokers/exness/connect', async (req, res) => {
  const {
    nickname,
    environment = 'Real',
    accountNumber,
    apiHost = 'https://api.exness.com',
    server = '',
    apiKey,
    apiSecret,
  } = req.body || {};

  if (!String(nickname || '').trim()) {
    return res.status(400).json({ ok: false, error: 'Connection Nickname is required.' });
  }
  if (!String(accountNumber || '').trim()) {
    return res.status(400).json({ ok: false, error: 'Exness Account ID / Login is required.' });
  }
  if (!String(apiKey || '').trim()) {
    return res.status(400).json({ ok: false, error: 'Exness API Key (exnsk-...) is required.' });
  }
  if (!String(apiSecret || '').trim()) {
    return res
      .status(400)
      .json({ ok: false, error: 'Exness API Secret / Ed25519 Private Key is required.' });
  }

  try {
    const result = await pullExnessAccountData({
      apiKey: String(apiKey).trim(),
      apiSecret: String(apiSecret).trim(),
      accountNumber: String(accountNumber).trim(),
      apiHost: String(apiHost || 'https://api.exness.com').trim(),
    });

    if (!result.ok) {
      const httpStatus = result.status >= 400 && result.status < 600 ? result.status : 401;
      return res.status(httpStatus).json({
        ok: false,
        error: result.error,
        hint: result.hint,
        diagnostics: result.diagnostics,
      });
    }

    const db = getDb();
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const meta = result.accountMeta;

    db.prepare(`
      INSERT INTO accounts (
        id, nickname, broker, account_number, environment, server,
        api_host, discovered_host, api_key_masked, api_key_enc, api_secret_enc,
        connection_type, currency, balance, equity, margin, free_margin, floating_pnl,
        last_synced_at, created_at, updated_at
      ) VALUES (
        ?, ?, 'Exness', ?, ?, ?,
        ?, ?, ?, ?, ?,
        'api_key', ?, ?, ?, ?, ?, ?,
        ?, ?, ?
      )
    `).run(
      id,
      String(nickname).trim(),
      String(accountNumber).trim(),
      environment === 'Demo' ? 'Demo' : 'Real',
      meta.server || String(server || '').trim(),
      String(apiHost || 'https://api.exness.com').trim(),
      meta.discovered_host || '',
      maskApiKey(apiKey),
      encryptSecret(String(apiKey).trim()),
      encryptSecret(String(apiSecret).trim()),
      meta.currency || 'USD',
      meta.balance || 0,
      meta.equity || 0,
      meta.margin || 0,
      meta.free_margin || 0,
      meta.floating_pnl || 0,
      now,
      now,
      now
    );

    upsertTradesAndPositions(db, id, result.trades, result.positions, true);

    const full = getAccountFull(db, id);
    return res.status(201).json({
      ok: true,
      ...full,
      diagnostics: result.diagnostics,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err.message || 'Failed to connect to Exness API.',
      diagnostics: [],
    });
  }
});

// Manual Resync for an active account
app.post('/api/accounts/:id/sync', async (req, res) => {
  const db = getDb();
  const account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(req.params.id);
  if (!account) {
    return res.status(404).json({ ok: false, error: 'Account not found.' });
  }

  if (!account.api_key_enc || !account.api_secret_enc) {
    return res.status(400).json({
      ok: false,
      error:
        'This account was created via Statement Import and has no stored Exness API key. Import a new statement or connect via API Key.',
      diagnostics: [],
    });
  }

  try {
    const apiKey = decryptSecret(account.api_key_enc);
    const apiSecret = decryptSecret(account.api_secret_enc);

    const result = await pullExnessAccountData({
      apiKey,
      apiSecret,
      accountNumber: account.account_number,
      apiHost: account.api_host || 'https://api.exness.com',
    });

    if (!result.ok) {
      const httpStatus = result.status >= 400 && result.status < 600 ? result.status : 502;
      return res.status(httpStatus).json({
        ok: false,
        error: result.error,
        hint: result.hint,
        diagnostics: result.diagnostics,
      });
    }

    const now = new Date().toISOString();
    const meta = result.accountMeta;

    db.prepare(`
      UPDATE accounts SET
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
      WHERE id = ?
    `).run(
      meta.server || '',
      meta.discovered_host || '',
      meta.currency || '',
      meta.balance || 0,
      meta.equity || 0,
      meta.margin || 0,
      meta.free_margin || 0,
      meta.floating_pnl || 0,
      now,
      now,
      account.id
    );

    upsertTradesAndPositions(db, account.id, result.trades, result.positions, true);

    const full = getAccountFull(db, account.id);
    return res.json({
      ok: true,
      ...full,
      diagnostics: result.diagnostics,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err.message || 'Resync failed.',
      diagnostics: [],
    });
  }
});

// Import parsed trades (from CSV / MT5 HTML / TSV / JSON) into SQLite
app.post('/api/accounts/:id/import', (req, res) => {
  const db = getDb();
  const account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(req.params.id);
  if (!account) {
    return res.status(404).json({ ok: false, error: 'Account not found.' });
  }

  const { trades = [], positions = [], accountMeta = null } = req.body || {};
  if (!Array.isArray(trades) || trades.length === 0) {
    return res.status(400).json({ ok: false, error: 'No valid trades provided for import.' });
  }

  const normalizedTrades = trades.map((t, idx) => ({
    ...t,
    external_id: String(t.external_id || `imp-${idx}-${t.symbol}-${t.close_time}-${t.profit}`),
    source: t.source || 'statement_import',
  }));

  upsertTradesAndPositions(db, account.id, normalizedTrades, Array.isArray(positions) ? positions : [], false);

  const now = new Date().toISOString();
  const netPnlRow = db
    .prepare("SELECT COALESCE(SUM(profit), 0) AS net_pnl, COUNT(*) AS cnt FROM trades WHERE account_id = ? AND status = 'Closed'")
    .get(account.id);

  const newBalance =
    accountMeta && typeof accountMeta.balance === 'number'
      ? accountMeta.balance
      : account.balance || netPnlRow.net_pnl;
  const newEquity =
    accountMeta && typeof accountMeta.equity === 'number'
      ? accountMeta.equity
      : account.equity || newBalance;

  db.prepare(`
    UPDATE accounts SET
      balance = ?,
      equity = ?,
      last_synced_at = ?,
      updated_at = ?
    WHERE id = ?
  `).run(newBalance, newEquity, now, now, account.id);

  const importedNetPnl = Number(
    normalizedTrades.reduce((sum, t) => sum + (Number(t.profit) || 0), 0).toFixed(2)
  );
  const full = getAccountFull(db, account.id);

  return res.json({
    ok: true,
    importedCount: normalizedTrades.length,
    importedNetPnl,
    totalTrades: netPnlRow.cnt,
    ...full,
  });
});

// OAuth2 PKCE pending state store (10-minute TTL)
const oauthPendingStates = new Map();
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

function cleanupExpiredOAuthStates() {
  const now = Date.now();
  for (const [k, v] of oauthPendingStates.entries()) {
    if (now - v.createdAt > OAUTH_STATE_TTL_MS) {
      oauthPendingStates.delete(k);
    }
  }
}

function getOAuthConfig() {
  const clientId = (process.env.EXNESS_OAUTH_CLIENT_ID || '').trim();
  const clientSecret = (process.env.EXNESS_OAUTH_CLIENT_SECRET || '').trim();
  const authUrl = (
    process.env.EXNESS_OAUTH_AUTH_URL || 'https://auth.exness.com/oauth2/authorize'
  ).trim();
  const tokenUrl = (
    process.env.EXNESS_OAUTH_TOKEN_URL || 'https://auth.exness.com/oauth2/token'
  ).trim();
  const scope = (process.env.EXNESS_OAUTH_SCOPE || 'account:read history:read').trim();
  return {
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    authUrl,
    tokenUrl,
    scope,
  };
}

// OAuth Partner status endpoint
app.get('/api/brokers/exness/oauth/status', (_req, res) => {
  const cfg = getOAuthConfig();
  return res.json({
    ok: true,
    configured: cfg.configured,
    authUrl: cfg.authUrl,
    tokenUrl: cfg.tokenUrl,
    scope: cfg.scope,
  });
});

// OAuth Partner authorize endpoint (PKCE S256 + CSRF state)
app.get('/api/brokers/exness/oauth/authorize', (req, res) => {
  cleanupExpiredOAuthStates();
  const cfg = getOAuthConfig();
  if (!cfg.configured) {
    return res.json({
      ok: false,
      configured: false,
      message:
        'Exness OAuth Partner credentials (EXNESS_OAUTH_CLIENT_ID / EXNESS_OAUTH_CLIENT_SECRET) are not configured on this server. Add them to .env (or Render Environment Variables) once approved by Exness, or use Tab 1 (API Key & Secret) for instant personal access.',
    });
  }

  const redirectUri = String(
    req.query.redirect_uri || `${req.protocol}://${req.get('host')}/oauth/exness/callback`
  );
  const state = crypto.randomBytes(24).toString('hex');
  const codeVerifier = crypto
    .randomBytes(32)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');

  oauthPendingStates.set(state, {
    codeVerifier,
    redirectUri,
    createdAt: Date.now(),
  });

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    scope: cfg.scope,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });

  return res.json({
    ok: true,
    configured: true,
    authorizeUrl: `${cfg.authUrl}?${params.toString()}`,
    state,
  });
});

// OAuth Partner callback — verifies state, exchanges authorization code + PKCE verifier for tokens
app.post('/api/brokers/exness/oauth/callback', async (req, res) => {
  cleanupExpiredOAuthStates();
  const cfg = getOAuthConfig();
  if (!cfg.configured) {
    return res.status(400).json({
      ok: false,
      configured: false,
      error:
        'Exness OAuth Partner credentials are not configured on this server. Add EXNESS_OAUTH_CLIENT_ID and EXNESS_OAUTH_CLIENT_SECRET to .env, or switch to Tab 1 (API Key & Secret).',
    });
  }

  const { code, state, redirect_uri: reqRedirectUri } = req.body || {};
  if (!code) {
    return res.status(400).json({ ok: false, error: 'Missing OAuth authorization code.' });
  }

  const pending = state ? oauthPendingStates.get(String(state)) : null;
  if (!pending) {
    return res.status(400).json({
      ok: false,
      error: 'Invalid or expired OAuth state parameter. Please restart the OAuth authorization flow.',
    });
  }
  oauthPendingStates.delete(String(state));

  try {
    const bodyParams = new URLSearchParams({
      grant_type: 'authorization_code',
      code: String(code),
      redirect_uri: String(reqRedirectUri || pending.redirectUri),
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      code_verifier: pending.codeVerifier,
    });

    const tokenRes = await fetch(cfg.tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: bodyParams.toString(),
    });

    const rawText = await tokenRes.text();
    let tokenData = null;
    try {
      tokenData = rawText ? JSON.parse(rawText) : null;
    } catch {
      tokenData = null;
    }

    if (!tokenRes.ok || !tokenData?.access_token) {
      return res.status(tokenRes.status >= 400 ? tokenRes.status : 502).json({
        ok: false,
        configured: true,
        error:
          tokenData?.error_description ||
          tokenData?.error ||
          `Exness OAuth token exchange failed (HTTP ${tokenRes.status}).`,
      });
    }

    const db = getDb();
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const accountNumber = String(
      tokenData.account_id || tokenData.sub || `OAUTH-${id.slice(0, 6).toUpperCase()}`
    );

    db.prepare(`
      INSERT INTO accounts (
        id, nickname, broker, account_number, environment, server,
        api_key_masked, api_key_enc, api_secret_enc,
        connection_type, currency, last_synced_at, created_at, updated_at
      ) VALUES (?, ?, 'Exness', ?, 'Real', 'Exness OAuth Partner', ?, ?, ?, 'oauth', 'USD', ?, ?, ?)
    `).run(
      id,
      `Exness OAuth (${accountNumber})`,
      accountNumber,
      maskApiKey(tokenData.access_token),
      encryptSecret(tokenData.access_token),
      encryptSecret(tokenData.refresh_token || ''),
      now,
      now,
      now
    );

    const full = getAccountFull(db, id);
    return res.status(201).json({
      ok: true,
      configured: true,
      ...full,
    });
  } catch (err) {
    return res.status(502).json({
      ok: false,
      configured: true,
      error: err.message || 'Network error exchanging OAuth authorization code.',
    });
  }
});

// Serve production Vite build when dist/index.html exists
if (fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  app.use(express.static(DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    return res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

const PORT = Number(process.env.PORT) || 4000;
const HOST = process.env.PORT ? '0.0.0.0' : '127.0.0.1';

app.listen(PORT, HOST, () => {
  console.log(`[Sahil Trading Platform] API server running at http://${HOST}:${PORT}`);
});
