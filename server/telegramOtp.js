import crypto from 'node:crypto';

export function getTelegramConfig() {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const botUsername = (process.env.TELEGRAM_BOT_USERNAME || '')
    .trim()
    .replace(/^@/, '');
  return {
    configured: Boolean(token && botUsername),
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

/**
 * Checks Telegram Bot getUpdates for a user who tapped Start via deep link:
 * https://t.me/<BOT_USERNAME>?start=phone_<digitsOnly>
 * OR sent their phone number / shared contact / sent plain "/start" recently.
 */
export async function resolveTelegramChatIdForPhone(digitsOnly) {
  const cfg = getTelegramConfig();
  if (!cfg.configured) return null;

  try {
    const res = await fetch(
      `https://api.telegram.org/bot${cfg.token}/getUpdates?limit=100&allowed_updates=["message"]`
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (!data.ok || !Array.isArray(data.result)) return null;

    const targetPayload = `phone_${digitsOnly}`;
    const last10 = digitsOnly.length >= 10 ? digitsOnly.slice(-10) : digitsOnly;
    let recentPlainStartChatId = null;
    const nowSec = Math.floor(Date.now() / 1000);

    // Search newest messages first
    for (let i = data.result.length - 1; i >= 0; i--) {
      const msg = data.result[i]?.message;
      if (!msg?.chat?.id) continue;

      const text = String(msg.text || '').trim();
      const textDigits = text.replace(/[^0-9]/g, '');

      // Priority 1: Exact deep-link payload match (/start phone_91...)
      if (text === `/start ${targetPayload}` || text.includes(targetPayload)) {
        return String(msg.chat.id);
      }

      // Priority 2: User sent their phone number (full or last 10 digits)
      if (
        textDigits &&
        (textDigits === digitsOnly || (last10.length >= 10 && textDigits.endsWith(last10)))
      ) {
        return String(msg.chat.id);
      }

      // Priority 3: User shared Telegram contact
      const contactPhone = String(msg.contact?.phone_number || '').replace(/[^0-9]/g, '');
      if (
        contactPhone &&
        (contactPhone === digitsOnly || (last10.length >= 10 && contactPhone.endsWith(last10)))
      ) {
        return String(msg.chat.id);
      }

      // Priority 4: Fallback to most recent plain /start (Telegram Desktop often strips ?start= payload)
      if (!recentPlainStartChatId && text.startsWith('/start')) {
        const msgAgeSec = nowSec - (Number(msg.date) || 0);
        if (msgAgeSec <= 86400) {
          recentPlainStartChatId = String(msg.chat.id);
        }
      }
    }

    return recentPlainStartChatId;
  } catch {
    return null;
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

  const res = await fetch(`https://api.telegram.org/bot${cfg.token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: String(chatId),
      text,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(
      data.description || `Failed to send Telegram OTP (HTTP ${res.status}). Make sure you clicked Start in @${cfg.botUsername}.`
    );
  }
  return true;
}
