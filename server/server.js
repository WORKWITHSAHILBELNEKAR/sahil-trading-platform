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
  sanitizeUserRow,
  getUserByPhone,
  createUser,
  updateUserPassword,
  updateUserTelegramChatId,
  createOtpCode,
  verifyAndConsumeOtp,
  createSession,
  getSessionUser,
  deleteSession,
  deleteAllUserSessions,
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
import {
  getTelegramConfig,
  checkTelegramBotHealth,
  normalizePhone,
  generateSixDigitOtp,
  hashOtp,
  hashPassword,
  verifyPassword,
  hashSessionToken,
  resolveTelegramChatIdForPhone,
  sendTelegramOtpMessage,
} from './telegramOtp.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

await initDb();

const app = express();
app.use(cors());
app.use(express.json({ limit: '15mb' }));

function extractBearerToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

async function requireAuth(req, res, next) {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      return res.status(401).json({ ok: false, error: 'Authentication required. Please sign in.' });
    }
    const user = await getSessionUser(hashSessionToken(token));
    if (!user) {
      return res.status(401).json({ ok: false, error: 'Session expired. Please sign in again.' });
    }
    req.user = sanitizeUserRow(user);
    req.sessionToken = token;
    return next();
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}

async function issueSession(user) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  await createSession({
    tokenHash: hashSessionToken(rawToken),
    userId: user.id,
    expiresAt,
  });
  return {
    token: rawToken,
    user: sanitizeUserRow(user),
  };
}

// Health check
app.get('/api/health', async (_req, res) => {
  try {
    const accountsCount = await countAccounts();
    const tg = getTelegramConfig();
    res.json({
      ok: true,
      status: 'connected',
      service: 'sahil-trading-platform',
      storage: getDbMode(),
      telegramOtpConfigured: tg.configured,
      timestamp: new Date().toISOString(),
      accountsCount,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

/* ==================== AUTH & TELEGRAM OTP ROUTES ==================== */

app.get('/api/auth/config', (_req, res) => {
  const tg = getTelegramConfig();
  return res.json({
    ok: true,
    telegramConfigured: tg.configured,
    botUsername: tg.botUsername || '',
  });
});

app.get('/api/auth/telegram/check', async (_req, res) => {
  const status = await checkTelegramBotHealth();
  return res.json(status);
});

app.post('/api/auth/otp/send', async (req, res) => {
  try {
    const { countryCode, phone, purpose = 'signup', telegramChatId = '' } = req.body || {};
    const { phone: cleanPhone, phoneE164, digitsOnly } = normalizePhone(countryCode, phone);

    if (cleanPhone.length < 6 || cleanPhone.length > 15) {
      return res.status(400).json({ ok: false, error: 'Enter a valid phone number (6–15 digits).' });
    }

    const tg = getTelegramConfig();
    if (!tg.configured) {
      return res.status(503).json({
        ok: false,
        error:
          'Telegram OTP Bot is not configured on the server yet. Add TELEGRAM_BOT_TOKEN and TELEGRAM_BOT_USERNAME in Render Environment Variables.',
      });
    }

    const existingUser = await getUserByPhone(phoneE164);

    if (purpose === 'signup' && existingUser) {
      return res.status(409).json({
        ok: false,
        error: 'An account with this phone number already exists. Please Sign In instead.',
      });
    }
    if ((purpose === 'login' || purpose === 'reset') && !existingUser) {
      return res.status(404).json({
        ok: false,
        error: 'No account found with this phone number. Please Create Account first.',
      });
    }

    // Resolve Telegram Chat ID: explicit > saved on user > live getUpdates match
    let resolvedChatId = String(telegramChatId || '').trim();
    let resolveReason = 'explicit';
    if (!resolvedChatId && existingUser?.telegram_chat_id) {
      resolvedChatId = String(existingUser.telegram_chat_id).trim();
      resolveReason = 'saved_user';
    }
    if (!resolvedChatId) {
      const lookup = await resolveTelegramChatIdForPhone(digitsOnly);
      resolvedChatId = lookup.chatId || '';
      resolveReason = lookup.reason || 'unknown';
    }

    if (!resolvedChatId) {
      return res.status(400).json({
        ok: false,
        needsTelegramStart: true,
        botDeepLink: `https://t.me/${tg.botUsername}?start=phone_${digitsOnly}`,
        diagnostic: resolveReason,
        error: `Could not detect your Telegram chat (${resolveReason}). Tap "Open Telegram Bot" (@${tg.botUsername}) and press Start, then try again.`,
      });
    }

    // Save chat ID if user exists and didn't have one yet
    if (existingUser && existingUser.telegram_chat_id !== resolvedChatId) {
      await updateUserTelegramChatId(existingUser.id, resolvedChatId, new Date().toISOString());
    }

    const otp = generateSixDigitOtp();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

    await sendTelegramOtpMessage({
      chatId: resolvedChatId,
      otp,
      purpose,
      phoneE164,
    });

    await createOtpCode({
      phoneE164,
      purpose,
      codeHash: hashOtp(phoneE164, purpose, otp),
      telegramChatId: resolvedChatId,
      expiresAt,
    });

    return res.json({
      ok: true,
      message: `6-digit OTP sent to your Telegram via @${tg.botUsername}. Valid for 5 minutes.`,
      botUsername: tg.botUsername,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || 'Could not send Telegram OTP.' });
  }
});

app.post('/api/auth/signup', async (req, res) => {
  try {
    const { fullName, countryCode, phone, password, otp } = req.body || {};
    const cleanName = String(fullName || '').trim();
    const { countryCode: cleanCode, phone: cleanPhone, phoneE164 } = normalizePhone(
      countryCode,
      phone
    );

    if (!cleanName) {
      return res.status(400).json({ ok: false, error: 'Full Name is required.' });
    }
    if (cleanPhone.length < 6 || cleanPhone.length > 15) {
      return res.status(400).json({ ok: false, error: 'Enter a valid phone number.' });
    }
    if (!password || String(password).length < 6) {
      return res.status(400).json({ ok: false, error: 'Password must be at least 6 characters.' });
    }
    if (!otp || String(otp).trim().length !== 6) {
      return res.status(400).json({ ok: false, error: 'Enter the 6-digit OTP sent to your Telegram.' });
    }

    const existing = await getUserByPhone(phoneE164);
    if (existing) {
      return res.status(409).json({
        ok: false,
        error: 'This phone number is already registered. Please sign in.',
      });
    }

    const otpRow = await verifyAndConsumeOtp({
      phoneE164,
      purpose: 'signup',
      codeHash: hashOtp(phoneE164, 'signup', otp),
    });
    if (!otpRow) {
      return res.status(400).json({
        ok: false,
        error: 'Invalid or expired Telegram OTP. Please request a new OTP.',
      });
    }

    const now = new Date().toISOString();
    const userObj = {
      id: crypto.randomUUID(),
      full_name: cleanName,
      country_code: cleanCode,
      phone: cleanPhone,
      phone_e164: phoneE164,
      password_hash: hashPassword(password),
      telegram_chat_id: otpRow.telegram_chat_id || '',
      created_at: now,
      updated_at: now,
    };

    await createUser(userObj);
    const session = await issueSession(userObj);
    return res.status(201).json({ ok: true, ...session });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || 'Signup failed.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { countryCode, phone, password, otp, method = 'password' } = req.body || {};
    const { phone: cleanPhone, phoneE164 } = normalizePhone(countryCode, phone);

    if (cleanPhone.length < 6) {
      return res.status(400).json({ ok: false, error: 'Enter a valid phone number.' });
    }

    const user = await getUserByPhone(phoneE164);
    if (!user) {
      return res.status(401).json({ ok: false, error: 'Invalid phone number or credentials.' });
    }

    if (method === 'otp') {
      if (!otp || String(otp).trim().length !== 6) {
        return res.status(400).json({ ok: false, error: 'Enter the 6-digit OTP from Telegram.' });
      }
      const otpRow = await verifyAndConsumeOtp({
        phoneE164,
        purpose: 'login',
        codeHash: hashOtp(phoneE164, 'login', otp),
      });
      if (!otpRow) {
        return res.status(401).json({ ok: false, error: 'Invalid or expired Telegram OTP.' });
      }
    } else {
      if (!password || !verifyPassword(password, user.password_hash)) {
        return res.status(401).json({ ok: false, error: 'Invalid phone number or password.' });
      }
    }

    const session = await issueSession(user);
    return res.json({ ok: true, ...session });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || 'Login failed.' });
  }
});

app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const { countryCode, phone, otp, newPassword } = req.body || {};
    const { phone: cleanPhone, phoneE164 } = normalizePhone(countryCode, phone);

    if (cleanPhone.length < 6) {
      return res.status(400).json({ ok: false, error: 'Enter a valid phone number.' });
    }
    if (!newPassword || String(newPassword).length < 6) {
      return res
        .status(400)
        .json({ ok: false, error: 'New password must be at least 6 characters.' });
    }
    if (!otp || String(otp).trim().length !== 6) {
      return res.status(400).json({ ok: false, error: 'Enter the 6-digit OTP from Telegram.' });
    }

    const user = await getUserByPhone(phoneE164);
    if (!user) {
      return res.status(404).json({ ok: false, error: 'Account not found for this phone number.' });
    }

    const otpRow = await verifyAndConsumeOtp({
      phoneE164,
      purpose: 'reset',
      codeHash: hashOtp(phoneE164, 'reset', otp),
    });
    if (!otpRow) {
      return res.status(400).json({ ok: false, error: 'Invalid or expired Telegram OTP.' });
    }

    await updateUserPassword(user.id, hashPassword(newPassword), new Date().toISOString());
    await deleteAllUserSessions(user.id);

    return res.json({
      ok: true,
      message: 'Password updated successfully. You can now sign in with your new password.',
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || 'Password reset failed.' });
  }
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  return res.json({ ok: true, user: req.user });
});

app.post('/api/auth/logout', async (req, res) => {
  try {
    const token = extractBearerToken(req);
    if (token) {
      await deleteSession(hashSessionToken(token));
    }
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

/* ==================== PROTECTED BROKER & ACCOUNT ROUTES ==================== */

app.get('/api/accounts', requireAuth, async (req, res) => {
  try {
    const accounts = await getAccountsWithCounts(req.user.id);
    res.json({ ok: true, accounts });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/accounts/:id', requireAuth, async (req, res) => {
  try {
    const payload = await getAccountFull(req.params.id, req.user.id);
    if (!payload) {
      return res.status(404).json({ ok: false, error: 'Account not found' });
    }
    return res.json({ ok: true, ...payload });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/accounts', requireAuth, async (req, res) => {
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
      user_id: req.user.id,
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

    const full = await getAccountFull(id, req.user.id);
    return res.status(201).json({ ok: true, ...full });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.delete('/api/accounts/:id', requireAuth, async (req, res) => {
  try {
    const deleted = await deleteAccountById(req.params.id, req.user.id);
    if (!deleted) {
      return res.status(404).json({ ok: false, error: 'Account not found' });
    }
    return res.json({ ok: true, deletedId: req.params.id });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.post('/api/brokers/exness/connect', requireAuth, async (req, res) => {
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
      user_id: req.user.id,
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

    const full = await getAccountFull(id, req.user.id);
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

app.post('/api/accounts/:id/sync', requireAuth, async (req, res) => {
  try {
    const account = await getAccountRaw(req.params.id, req.user.id);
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

    const full = await getAccountFull(account.id, req.user.id);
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

app.post('/api/accounts/:id/import', requireAuth, async (req, res) => {
  try {
    const account = await getAccountRaw(req.params.id, req.user.id);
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
    const full = await getAccountFull(account.id, req.user.id);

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

/* ==================== OAUTH PARTNER ROUTES ==================== */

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

app.get('/api/brokers/exness/oauth/status', requireAuth, (_req, res) => {
  const cfg = getOAuthConfig();
  return res.json({
    ok: true,
    configured: cfg.configured,
    authUrl: cfg.authUrl,
    tokenUrl: cfg.tokenUrl,
    scope: cfg.scope,
  });
});

app.get('/api/brokers/exness/oauth/authorize', requireAuth, (req, res) => {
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
    userId: req.user.id,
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

app.post('/api/brokers/exness/oauth/callback', requireAuth, async (req, res) => {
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
      user_id: req.user.id,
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

    const full = await getAccountFull(id, req.user.id);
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
