import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// PKCS#8 DER prefix for a raw 32-byte Ed25519 private seed (RFC 8410)
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

let cachedKeyBuffer = null;

export function base64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function decodeBase64Flexible(str) {
  const cleaned = String(str || '')
    .trim()
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .replace(/\s+/g, '');
  const pad = cleaned.length % 4 === 0 ? '' : '='.repeat(4 - (cleaned.length % 4));
  return Buffer.from(cleaned + pad, 'base64');
}

function getEncryptionKeyBuffer(overrideSecret = null) {
  if (overrideSecret) {
    return crypto.createHash('sha256').update(String(overrideSecret), 'utf8').digest();
  }
  if (cachedKeyBuffer) return cachedKeyBuffer;

  const envKey = process.env.ENCRYPTION_KEY && process.env.ENCRYPTION_KEY.trim();
  if (envKey) {
    cachedKeyBuffer = crypto.createHash('sha256').update(envKey, 'utf8').digest();
    return cachedKeyBuffer;
  }

  const keyFile = path.join(ROOT_DIR, 'data', '.enc.key');
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  let localSecret = '';
  if (fs.existsSync(keyFile)) {
    localSecret = fs.readFileSync(keyFile, 'utf8').trim();
  }
  if (!localSecret) {
    localSecret = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyFile, localSecret, { mode: 0o600 });
  }
  cachedKeyBuffer = crypto.createHash('sha256').update(localSecret, 'utf8').digest();
  return cachedKeyBuffer;
}

export function encryptSecret(plaintext, overrideSecret = null) {
  if (plaintext === null || plaintext === undefined || plaintext === '') return '';
  const key = getEncryptionKeyBuffer(overrideSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(ciphertext, overrideSecret = null) {
  if (!ciphertext) return '';
  const parts = String(ciphertext).split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted secret format');
  }
  const key = getEncryptionKeyBuffer(overrideSecret);
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const data = Buffer.from(parts[3], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString('utf8');
}

export function maskApiKey(apiKey) {
  const s = String(apiKey || '').trim();
  if (!s) return '';
  if (s.length <= 10) return `${s.slice(0, 3)}•••${s.slice(-2)}`;
  return `${s.slice(0, 8)}•••${s.slice(-4)}`;
}

/**
 * Parses an Exness API Secret / Ed25519 Private Key in any of the supported formats:
 * 1. Full PEM PKCS#8 (including escaped \n)
 * 2. 48-byte PKCS#8 DER (base64 or base64url)
 * 3. Raw 32-byte Ed25519 seed (64-char hex or base64/base64url)
 * 4. Fallback to HMAC-SHA256 only for non-Ed25519 symmetric secrets
 */
export function parsePrivateKey(rawSecret) {
  const trimmed = String(rawSecret || '').trim();
  if (!trimmed) {
    throw new Error('API secret / private key is required');
  }

  // Normalize literal "\n" sequences into actual newlines
  const normalized = trimmed.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n');

  // 1. Full PEM format
  if (normalized.includes('-----BEGIN')) {
    try {
      const keyObject = crypto.createPrivateKey({
        key: normalized,
        format: 'pem',
      });
      return { type: 'ed25519', keyObject, format: 'pem' };
    } catch {
      // Try reconstructing PEM line wraps if pasted on one line
      const match = normalized.match(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]+?)-----END \1-----/);
      if (match) {
        const header = match[1];
        const body = match[2].replace(/\s+/g, '');
        const wrapped = body.match(/.{1,64}/g)?.join('\n') || body;
        const reconstructed = `-----BEGIN ${header}-----\n${wrapped}\n-----END ${header}-----\n`;
        const keyObject = crypto.createPrivateKey({ key: reconstructed, format: 'pem' });
        return { type: 'ed25519', keyObject, format: 'pem-reconstructed' };
      }
    }
  }

  // 2. 64-char hex raw 32-byte Ed25519 seed OR 128-char hex 64-byte Ed25519 keypair (seed + pubkey)
  const compact = normalized.replace(/\s+/g, '');
  if (/^[0-9a-fA-F]{64}$/.test(compact)) {
    const seed = Buffer.from(compact, 'hex');
    const der = Buffer.concat([ED25519_PKCS8_PREFIX, seed]);
    const keyObject = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
    return { type: 'ed25519', keyObject, format: 'hex-seed-32' };
  }
  if (/^[0-9a-fA-F]{128}$/.test(compact)) {
    const seed = Buffer.from(compact.slice(0, 64), 'hex');
    const der = Buffer.concat([ED25519_PKCS8_PREFIX, seed]);
    const keyObject = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
    return { type: 'ed25519', keyObject, format: 'hex-keypair-64' };
  }

  // 3. Base64 / base64url encoded 48-byte PKCS#8 DER or 32-byte raw seed
  if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(compact) && compact.length >= 40) {
    try {
      const buf = decodeBase64Flexible(compact);
      if (buf.length === 48) {
        const keyObject = crypto.createPrivateKey({ key: buf, format: 'der', type: 'pkcs8' });
        return { type: 'ed25519', keyObject, format: 'der-pkcs8-48' };
      }
      if (buf.length === 32) {
        const der = Buffer.concat([ED25519_PKCS8_PREFIX, buf]);
        const keyObject = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
        return { type: 'ed25519', keyObject, format: 'b64-seed-32' };
      }
      if (buf.length === 64) {
        // Some libraries export 64-byte Ed25519 secret (32-byte seed + 32-byte pubkey)
        const der = Buffer.concat([ED25519_PKCS8_PREFIX, buf.subarray(0, 32)]);
        const keyObject = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
        return { type: 'ed25519', keyObject, format: 'b64-keypair-64' };
      }
    } catch {
      // Fall through to HMAC fallback
    }
  }

  // 4. Fallback to HMAC-SHA256 only if a non-Ed25519 symmetric secret is provided
  return { type: 'hmac', secret: trimmed, format: 'hmac-fallback' };
}

/**
 * Generates official Exness API v1 signed headers per exness-api.com/authentication/request-signing.
 */
export function signExnessRequest({
  apiKey,
  apiSecret,
  method = 'GET',
  path: reqPath,
  body = '',
  idempotencyKey = '',
  timestamp = Date.now(),
}) {
  const upperMethod = String(method || 'GET').toUpperCase();
  const bodyStr = typeof body === 'string' ? body : body ? JSON.stringify(body) : '';
  const bodyHash = base64url(crypto.createHash('sha256').update(bodyStr, 'utf8').digest());
  const tsNum = Number(timestamp);

  const exnDataPayload = {
    api_key: String(apiKey).trim(),
    idempotency_key: upperMethod === 'GET' ? '' : String(idempotencyKey || ''),
    timestamp: tsNum,
    sign_version: 1,
    method: upperMethod,
    path: reqPath,
    body_hash: bodyHash,
  };

  const exnDataJson = JSON.stringify(exnDataPayload);
  const exnDataBytes = Buffer.from(exnDataJson, 'utf8');
  const exnDataB64Url = base64url(exnDataBytes);

  const parsedKey = parsePrivateKey(apiSecret);
  let signatureBytes;
  if (parsedKey.type === 'ed25519') {
    signatureBytes = crypto.sign(null, exnDataBytes, parsedKey.keyObject);
  } else {
    signatureBytes = crypto.createHmac('sha256', parsedKey.secret).update(exnDataBytes).digest();
  }

  const exnSign = base64url(signatureBytes);

  return {
    headers: {
      'EXN-API-KEY': String(apiKey).trim(),
      'EXN-IDEMPOTENCY-KEY': exnDataPayload.idempotency_key,
      'EXN-TIMESTAMP': String(tsNum),
      'EXN-SIGN-VERSION': '1',
      'EXN-DATA': exnDataB64Url,
      'EXN-SIGN': exnSign,
    },
    meta: {
      signingType: parsedKey.type,
      keyFormat: parsedKey.format,
      exnDataPayload,
      exnDataJson,
    },
  };
}
