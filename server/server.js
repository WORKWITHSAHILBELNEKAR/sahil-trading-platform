import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  initDb,
  getDbMode,
  countAccounts,
  getAccountsWithCounts,
  getAccountRaw,
  getAccountFull,
  insertAccount,
  updateAccountAfterSync,
  updateAccountBalanceAfterImport,
  deleteAccountById,
  getClosedSummary,
  upsertTradesAndPositions,
} from './db.js';
import { encryptSecret, decryptSecret, maskApiKey } from './crypto.js';
import { pullExnessAccountData } from './exnessClient.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

await initDb();

const app = express();
app.use(cors());
app.use(express.json({ limit: '15mb' }));

// Health check
app.get('/api/health', async (_req, res) => {
  try {
    const accountsCount = await countAccounts();
    res.json({
      ok: true,
      status: 'connected',
      service: 'sahil-trading-platform',
      storage: getDbMode(),
      timestamp: new Date().toISOString(),
      accountsCount,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// List all connected accounts (never returns encrypted secrets)
app.get('/api/accounts', async (_req, res) => {
  try {
    const accounts = await getAccountsWithCounts();
    res.json({ ok: true, accounts });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Get single account + trades + open positions
app.get('/api/accounts/:id', async (req, res) => {
  try {
    const payload = await getAccountFull(req.params.id);
    if (!payload) {
      return res.status(404).json({ ok: false, error: 'Account not found' });
    }
    return res.json({ ok: true, ...payload });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// Create an import-only account (for CSV / MT5 HTML statement upload)
app.post('/api/accounts', async (req, res) => {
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

  try {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    await insertAccount({
      id,
      nickname: cleanNickname,
      broker: 'Exness',
      account_number: String(accountNumber).trim() || 'IMPORT',
      environment: environment === 'Demo' ? 'Demo' : 'Real',
      server: String(server || '').trim(),
      connection_type: 'import',
      currency: String(currency || 'USD').trim(),
      created_at: now,
      updated_at: now,
    });

    const full = await getAccountFull(id);
    return res.status(201).json({ ok: true, ...full });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// Delete account (cascades trades and positions)
app.delete('/api/accounts/:id', async (req, res) => {
  try {
    const deleted = await deleteAccountById(req.params.id);
    if (!deleted) {
      return res.status(404).json({ ok: false, error: 'Account not found' });
    }
    return res.json({ ok: true, deletedId: req.params.id });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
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

    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const meta = result.accountMeta;

    await insertAccount({
      id,
      nickname: String(nickname).trim(),
      broker: 'Exness',
      account_number: String(accountNumber).trim(),
      environment: environment === 'Demo' ? 'Demo' : 'Real',
      server: meta.server || String(server || '').trim(),
      api_host: String(apiHost || 'https://api.exness.com').trim(),
      discovered_host: meta.discovered_host || '',
      api_key_masked: maskApiKey(apiKey),
      api_key_enc: encryptSecret(String(apiKey).trim()),
      api_secret_enc: encryptSecret(String(apiSecret).trim()),
      connection_type: 'api_key',
      currency: meta.currency || 'USD',
      balance: meta.balance || 0,
      equity: meta.equity || 0,
      margin: meta.margin || 0,
      free_margin: meta.free_margin || 0,
      floating_pnl: meta.floating_pnl || 0,
      last_synced_at: now,
      created_at: now,
      updated_at: now,
    });

    await upsertTradesAndPositions(id, result.trades, result.positions, true);

    const full = await getAccountFull(id);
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
  try {
    const account = await getAccountRaw(req.params.id);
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
    await updateAccountAfterSync(account.id, result.accountMeta, now);
    await upsertTradesAndPositions(account.id, result.trades, result.positions, true);

    const full = await getAccountFull(account.id);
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

// Import parsed trades (from CSV / MT5 HTML / TSV / JSON) into DB
app.post('/api/accounts/:id/import', async (req, res) => {
  try {
    const account = await getAccountRaw(req.params.id);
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

    await upsertTradesAndPositions(
      account.id,
      normalizedTrades,
      Array.isArray(positions) ? positions : [],
      false
    );

    const now = new Date().toISOString();
    const summary = await getClosedSummary(account.id);

    const newBalance =
      accountMeta && typeof accountMeta.balance === 'number'
        ? accountMeta.balance
        : Number(account.balance) || summary.net_pnl;
    const newEquity =
      accountMeta && typeof accountMeta.equity === 'number'
        ? accountMeta.equity
        : Number(account.equity) || newBalance;

    await updateAccountBalanceAfterImport(account.id, newBalance, newEquity, now);

    const importedNetPnl = Number(
      normalizedTrades.reduce((sum, t) => sum + (Number(t.profit) || 0), 0).toFixed(2)
    );
    const full = await getAccountFull(account.id);

    return res.json({
      ok: true,
      importedCount: normalizedTrades.length,
      importedNetPnl,
      totalTrades: summary.cnt,
      ...full,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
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

    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const accountNumber = String(
      tokenData.account_id || tokenData.sub || `OAUTH-${id.slice(0, 6).toUpperCase()}`
    );

    await insertAccount({
      id,
      nickname: `Exness OAuth (${accountNumber})`,
      broker: 'Exness',
      account_number: accountNumber,
      environment: 'Real',
      server: 'Exness OAuth Partner',
      api_key_masked: maskApiKey(tokenData.access_token),
      api_key_enc: encryptSecret(tokenData.access_token),
      api_secret_enc: encryptSecret(tokenData.refresh_token || ''),
      connection_type: 'oauth',
      currency: 'USD',
      last_synced_at: now,
      created_at: now,
      updated_at: now,
    });

    const full = await getAccountFull(id);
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
  console.log(
    `[Sahil Trading Platform] API server running at http://${HOST}:${PORT} (storage: ${getDbMode()})`
  );
});
