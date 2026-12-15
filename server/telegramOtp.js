import crypto from 'node:crypto';
import https from 'node:https';

function telegramApiRequest(method, path, bodyObj = null) {
  return new Promise((resolve, reject) => {
    const bodyStr = bodyObj ? JSON.stringify(bodyObj) : null;
    const req = https.request(
      {
        hostname: 'api.telegram.org',
        port: 443,
        path,
        method,
        family: 4, // Force IPv4 to avoid Render IPv6 fetch failures
        timeout: 12000,
        headers: {
          Accept: 'application/json',
          ...(bodyStr
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(bodyStr),
              }
            : {}),
        },
      },
      (res) => {
        let chunks = '';
        res.on('data', (d) => {
          chunks += d;
        });
        res.on('end', () => {
          let data = {};
          try {
            data = chunks ? JSON.parse(chunks) : {};
          } catch {
            data = {};
          }
          resolve({ status: res.statusCode || 0, ok: (res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300, data });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Telegram API request timed out'));
    });
    req.on('error', (err) => reject(err));
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

export function getTelegramConfig() {
  const raw = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  // Automatically extract clean Telegram Bot Token (digits:alphanumeric) even if extra text/prefix was pasted
  const match = raw.match(/\d{6,15}:[A-Za-z0-9_-]{20,}/);
  const token = match ? match[0] : raw.replace(/^bot(?=\d+:)/i, '');
  const botUsername = (process.env.TELEGRAM_BOT_USERNAME || '')
    .trim()
    .replace(/^@/, '')
    .replace(/^https?:\/\/t\.me\//i, '')
    .split(/[/?\s]/)[0];
  return {
    configured: Boolean(token && botUsername),
    tokenFormatValid: Boolean(match),
    token,
    botUsername,
  };
}

export function normalizePhone(countryCode, phone) {
  const cleanCode = '+' + String(countryCode || '+91').replace(/[^0-9]/g, '');
  const cleanDigits = String(phone || '').replace(/[^0-9]/g, '');
  const e164 = `${cleanCode}${cleanDigits}`;
  const digitsOnly = e164.replace(/[^0-9]/g, '');
  return {
    countryCode: cleanCode,
    phone: cleanDigits,
    phoneE164: e164,
    digitsOnly,
  };
}

export function generateSixDigitOtp() {
  const num = crypto.randomInt(100000, 1000000);
  return String(num);
}

export function hashOtp(phoneE164, purpose, otp) {
  return crypto
    .createHash('sha256')
    .update(`${phoneE164}:${purpose}:${String(otp).trim()}`)
    .digest('hex');
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.startsWith('scrypt$')) return false;
  const [, salt, keyHex] = storedHash.split('$');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(keyHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashSessionToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

export async function checkTelegramBotHealth() {
  const cfg = getTelegramConfig();
  if (!cfg.configured) {
    return { ok: false, configured: false, error: 'TELEGRAM_BOT_TOKEN or TELEGRAM_BOT_USERNAME not set' };
  }
  if (!cfg.tokenFormatValid) {
    return {
      ok: false,
      configured: true,
      tokenFormatValid: false,
      error: 'TELEGRAM_BOT_TOKEN format is invalid. Expected format like 1234567890:AAH...',
    };
  }
  try {
    const meRes = await telegramApiRequest('GET', `/bot${cfg.token}/getMe`);
    const meData = meRes.data;
    if (!meRes.ok || !meData.ok) {
      return {
        ok: false,
        configured: true,
        tokenFormatValid: true,
        httpStatus: meRes.status,
        error: meData.description || `Telegram getMe failed (HTTP ${meRes.status})`,
      };
    }

    const updRes = await telegramApiRequest('GET', `/bot${cfg.token}/getUpdates?limit=100`);
    const updData = updRes.data;
    return {
      ok: Boolean(updRes.ok && updData.ok),
      configured: true,
      tokenFormatValid: true,
      configuredUsername: cfg.botUsername,
      actualBotUsername: meData.result?.username || '',
      usernameMatches:
        String(meData.result?.username || '').toLowerCase() === cfg.botUsername.toLowerCase(),
      updatesCount: Array.isArray(updData.result) ? updData.result.length : 0,
      updatesError: updData.ok ? null : updData.description || `HTTP ${updRes.status}`,
    };
  } catch (err) {
    return { ok: false, configured: true, error: `${err.code || ''} ${err.message}`.trim() };
  }
}

/**
 * Checks Telegram Bot getUpdates for a user who tapped Start via deep link:
 * https://t.me/<BOT_USERNAME>?start=phone_<digitsOnly>
 * OR sent their phone number / shared contact / sent plain "/start" recently.
 */
export async function resolveTelegramChatIdForPhone(digitsOnly) {
  const cfg = getTelegramConfig();
  if (!cfg.configured) return { chatId: null, reason: 'not_configured' };
  if (!cfg.tokenFormatValid) {
    return { chatId: null, reason: 'invalid_token_format (expected 1234567890:AAH...)' };
  }

  try {
    const res = await telegramApiRequest('GET', `/bot${cfg.token}/getUpdates?limit=100`);
    const data = res.data;
    if (!res.ok || !data.ok || !Array.isArray(data.result)) {
      return {
        chatId: null,
        reason: data.description || `Telegram getUpdates failed (HTTP ${res.status})`,
      };
    }

    const targetPayload = `phone_${digitsOnly}`;
    const last10 = digitsOnly.length >= 10 ? digitsOnly.slice(-10) : digitsOnly;
    let recentPlainStartChatId = null;
    let anyRecentChatId = null;
    const nowSec = Math.floor(Date.now() / 1000);

    // Search newest messages first (include both message and edited_message)
    for (let i = data.result.length - 1; i >= 0; i--) {
      const msg = data.result[i]?.message || data.result[i]?.edited_message;
      if (!msg?.chat?.id) continue;

      const text = String(msg.text || '').trim();
      const textDigits = text.replace(/[^0-9]/g, '');

      // Priority 1: Exact deep-link payload match (/start phone_91...)
      if (text === `/start ${targetPayload}` || text.includes(targetPayload)) {
        return { chatId: String(msg.chat.id), reason: 'deep_link_match' };
      }

      // Priority 2: User sent their phone number (full or last 10 digits)
      if (
        textDigits &&
        (textDigits === digitsOnly || (last10.length >= 10 && textDigits.endsWith(last10)))
      ) {
        return { chatId: String(msg.chat.id), reason: 'phone_text_match' };
      }

      // Priority 3: User shared Telegram contact
      const contactPhone = String(msg.contact?.phone_number || '').replace(/[^0-9]/g, '');
      if (
        contactPhone &&
        (contactPhone === digitsOnly || (last10.length >= 10 && contactPhone.endsWith(last10)))
      ) {
        return { chatId: String(msg.chat.id), reason: 'contact_match' };
      }

      // Priority 4: Fallback to most recent /start (within 24h)
      if (!recentPlainStartChatId && text.startsWith('/start')) {
        const msgAgeSec = nowSec - (Number(msg.date) || 0);
        if (msgAgeSec <= 86400) {
          recentPlainStartChatId = String(msg.chat.id);
        }
      }

      if (!anyRecentChatId) {
        const msgAgeSec = nowSec - (Number(msg.date) || 0);
        if (msgAgeSec <= 86400) {
          anyRecentChatId = String(msg.chat.id);
        }
      }
    }

    const fallbackId = recentPlainStartChatId || anyRecentChatId;
    return {
      chatId: fallbackId,
      reason: fallbackId ? 'recent_start_fallback' : `no_matching_updates (total=${data.result.length})`,
    };
  } catch (err) {
    return { chatId: null, reason: err.message };
  }
}

export async function sendTelegramOtpMessage({ chatId, otp, purpose, phoneE164 }) {
  const cfg = getTelegramConfig();
  if (!cfg.configured) {
    throw new Error(
      'Telegram OTP Bot is not configured on this server. Set TELEGRAM_BOT_TOKEN and TELEGRAM_BOT_USERNAME in environment variables.'
    );
  }

  const actionLabel =
    purpose === 'signup'
      ? 'Create Account'
      : purpose === 'reset'
      ? 'Reset Password'
      : 'Sign In';

  const text = [
    `🔐 Sahil Trading Platform — ${actionLabel}`,
    ``,
    `Your 6-digit OTP for ${phoneE164} is:`,
    `${otp}`,
    ``,
    `Valid for 5 minutes. Never share this code with anyone.`,
  ].join('\n');

  const res = await telegramApiRequest('POST', `/bot${cfg.token}/sendMessage`, {
    chat_id: String(chatId),
    text,
  });

  const data = res.data;
  if (!res.ok || !data.ok) {
    throw new Error(
      data.description || `Failed to send Telegram OTP (HTTP ${res.status}). Make sure you clicked Start in @${cfg.botUsername}.`
    );
  }
  return true;
}
