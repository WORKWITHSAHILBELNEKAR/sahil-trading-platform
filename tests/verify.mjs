import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  encryptSecret,
  decryptSecret,
  signExnessRequest,
  decodeBase64Flexible,
} from '../server/crypto.js';
import { parseStatement, decodeArrayBuffer } from '../src/utils/statementParser.js';
import { computeAnalytics } from '../src/utils/analytics.js';
import {
  normalizePhone,
  generateSixDigitOtp,
  hashOtp,
  hashPassword,
  verifyPassword,
} from '../server/telegramOtp.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log('Running Sahil Trading Platform Automated Smoke & Math Tests...\n');

// 1. AES-256-GCM Encryption / Decryption
test('AES-256-GCM encrypt/decrypt round-trip + tamper detection', () => {
  const secretKey = 'test-master-encryption-secret-32bytes!';
  const plaintext = '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEINTuctv5E1hK1bbY8fdp+K06/nwoy/2HH techniques\n-----END PRIVATE KEY-----';

  const encrypted = encryptSecret(plaintext, secretKey);
  assert.ok(encrypted.startsWith('v1:'), 'Ciphertext should use v1 prefix');
  assert.notEqual(encrypted, plaintext, 'Ciphertext must differ from plaintext');

  const decrypted = decryptSecret(encrypted, secretKey);
  assert.equal(decrypted, plaintext, 'Decrypted text must match original plaintext');

  // Tamper check
  const parts = encrypted.split(':');
  parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('AA') ? 'BB' : 'AA');
  assert.throws(() => decryptSecret(parts.join(':'), secretKey), 'Tampered ciphertext must fail auth tag');
});

// 2. Official Exness API v1 Ed25519 Request Signing (PEM, 48-byte DER base64, 32-byte raw hex seed)
test('Exness API v1 Ed25519 signing headers + cryptographic verification (PEM, DER, hex seed)', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pemPrivate = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const derPrivate = privateKey.export({ type: 'pkcs8', format: 'der' });
  assert.equal(derPrivate.length, 48, 'PKCS#8 Ed25519 DER should be 48 bytes');
  const rawSeedHex = derPrivate.subarray(16, 48).toString('hex');
  assert.equal(rawSeedHex.length, 64, 'Raw Ed25519 seed hex should be 64 chars');
  const rawKeypairHex = rawSeedHex + '0'.repeat(64); // 128-char hex (32-byte seed + 32-byte pubkey)

  const variants = [
    { label: 'PEM PKCS#8', secret: pemPrivate },
    { label: 'Escaped-newline PEM', secret: pemPrivate.replace(/\n/g, '\\n') },
    { label: '48-byte PKCS#8 DER base64', secret: derPrivate.toString('base64') },
    { label: '32-byte raw seed hex', secret: rawSeedHex },
    { label: '64-byte Exness hex keypair (128 hex chars)', secret: rawKeypairHex },
  ];

  const ts = 1773656070123;
  const reqPath = '/v1/configuration/accounts/123456/account';
  let firstSignature = null;

  for (const v of variants) {
    const { headers, meta } = signExnessRequest({
      apiKey: 'exnsk-test-key-001',
      apiSecret: v.secret,
      method: 'GET',
      path: reqPath,
      body: '',
      timestamp: ts,
    });

    assert.equal(meta.signingType, 'ed25519', `${v.label} must use ed25519`);
    assert.equal(headers['EXN-API-KEY'], 'exnsk-test-key-001');
    assert.equal(headers['EXN-IDEMPOTENCY-KEY'], '');
    assert.equal(headers['EXN-TIMESTAMP'], String(ts));
    assert.equal(headers['EXN-SIGN-VERSION'], '1');
    assert.ok(!headers['EXN-DATA'].includes('='), 'EXN-DATA must be base64url with no = padding');
    assert.ok(!headers['EXN-SIGN'].includes('='), 'EXN-SIGN must be base64url with no = padding');

    const decodedJson = decodeBase64Flexible(headers['EXN-DATA']).toString('utf8');
    const parsedData = JSON.parse(decodedJson);
    assert.deepEqual(parsedData, {
      api_key: 'exnsk-test-key-001',
      idempotency_key: '',
      timestamp: ts,
      sign_version: 1,
      method: 'GET',
      path: reqPath,
      body_hash: '47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU',
    });

    const sigBuf = decodeBase64Flexible(headers['EXN-SIGN']);
    const verified = crypto.verify(null, Buffer.from(decodedJson, 'utf8'), publicKey, sigBuf);
    assert.equal(verified, true, `Ed25519 signature for ${v.label} must verify against public key`);

    if (!firstSignature) firstSignature = headers['EXN-SIGN'];
    else assert.equal(headers['EXN-SIGN'], firstSignature, `Deterministic Ed25519 sig must match across ${v.label}`);
  }
});

// 3. UTF-16LE MT5 HTML Statement Parser
test('UTF-16LE BOM MT5 HTML statement parsing (Positions vs Orders + net profit)', () => {
  const html = `
    <html><body><table>
      <tr><th colspan="10">Positions</th></tr>
      <tr>
        <th>Time</th><th>Position</th><th>Symbol</th><th>Type</th><th>Volume</th>
        <th>Price</th><th>Time</th><th>Price</th><th>Commission</th><th>Swap</th><th>Profit</th>
      </tr>
      <tr>
        <td>2026.12.01 09:00:00</td><td>9001</td><td>XAUUSD</td><td>buy</td><td>0.50</td>
        <td>2640.00</td><td>2026.12.01 10:30:00</td><td>2650.00</td><td>-3.50</td><td>-1.50</td><td>500.00</td>
      </tr>
      <tr>
        <td>2026.12.01 11:00:00</td><td>9002</td><td></td><td>balance</td><td></td>
        <td></td><td></td><td></td><td>0</td><td>0</td><td>10000.00</td>
      </tr>
      <tr><th colspan="10">Orders</th></tr>
      <tr>
        <th>Time</th><th>Order</th><th>Symbol</th><th>Type</th><th>Volume</th>
        <th>Price</th><th>State</th><th>Profit</th>
      </tr>
      <tr>
        <td>2026.12.01 12:00:00</td><td>9003</td><td>EURUSD</td><td>buy limit</td><td>1.00</td>
        <td>1.05000</td><td>canceled</td><td>0.00</td>
      </tr>
    </table></body></html>
  `;

  // Encode as UTF-16LE with BOM (FF FE)
  const utf16Body = Buffer.from(html, 'utf16le');
  const bom = Buffer.from([0xff, 0xfe]);
  const utf16Buffer = Buffer.concat([bom, utf16Body]);

  const decoded = decodeArrayBuffer(utf16Buffer);
  assert.ok(decoded.includes('XAUUSD'), 'UTF-16LE BOM decoder must decode cleanly');

  const { format, trades } = parseStatement(utf16Buffer, 'ReportHistory-12345.html');
  assert.equal(format, 'mt5_html');
  assert.equal(trades.length, 1, 'Should parse only the 1 closed position (skip balance and cancelled order)');
  assert.equal(trades[0].symbol, 'XAUUSD');
  assert.equal(trades[0].side, 'Buy');
  assert.equal(trades[0].profit, 495.0, 'Net profit must equal 500.00 - 3.50 - 1.50 = 495.00');
});

// 4. Exness CSV Parser (metadata rows, European commas, non-trade rows)
test('Exness CSV parsing with metadata header lines, European decimal commas, and non-trade filtering', () => {
  const csv = [
    'Exness Personal Area Statement',
    'Account: 12345678',
    '',
    'Ticket;Symbol;Type;Volume;Open Time;Close Time;Open Price;Close Price;Commission;Swap;Profit',
    '101;EURUSD;Buy;1,00;2026-12-02 08:30:00;2026-12-02 09:45:00;1,05000;1,05200;-4,00;0,00;200,00',
    '102;USD;Deposit;0;2026-12-02 10:00:00;2026-12-02 10:00:00;0;0;0;0;5000,00',
    '103;GBPUSD;Sell;0,50;2026-12-03 14:00:00;2026-12-03 15:00:00;1,27000;1,27200;-2,00;-0,50;-100,00',
  ].join('\n');

  const { format, trades } = parseStatement(csv, 'exness_history.csv');
  assert.equal(format, 'csv_tsv');
  assert.equal(trades.length, 2, 'Deposit row must be filtered out');
  assert.equal(trades[0].symbol, 'EURUSD');
  assert.equal(trades[0].profit, 196.0);
  assert.equal(trades[1].symbol, 'GBPUSD');
  assert.equal(trades[1].profit, -102.5);
});

// 5. Analytics Math Verification
test('Analytics math consistency (PF, Win Rate, Expectancy, Drawdown, Streaks, Day-of-Week)', () => {
  const sampleTrades = [
    { symbol: 'XAUUSD', side: 'Buy', open_time: '2026-12-01T09:00:00Z', close_time: '2026-12-01T10:00:00Z', profit: 500, status: 'Closed' },
    { symbol: 'EURUSD', side: 'Sell', open_time: '2026-12-02T14:00:00Z', close_time: '2026-12-02T15:00:00Z', profit: -200, status: 'Closed' },
    { symbol: 'GBPUSD', side: 'Buy', open_time: '2026-12-03T02:00:00Z', close_time: '2026-12-03T04:00:00Z', profit: 300, status: 'Closed' },
  ];

  const stats = computeAnalytics(sampleTrades);
  assert.equal(stats.totalTrades, 3);
  assert.equal(stats.netPnl, 600);
  assert.equal(stats.grossProfit, 800);
  assert.equal(stats.grossLoss, 200);
  assert.equal(stats.profitFactor, 4);
  assert.equal(stats.winRate, 66.67);
  assert.equal(stats.avgWin, 400);
  assert.equal(stats.avgLoss, 200);
  assert.equal(stats.rewardRisk, 2);
  assert.equal(stats.expectancy, 200);
  assert.equal(stats.maxDrawdown, 200);
  assert.deepEqual(stats.currentTradeStreak, { count: 1, type: 'win' });
  assert.equal(stats.byDayOfWeek.length, 5, 'Mon-Fri only when no weekend trades exist');

  // Infinity profit factor when zero losses + weekend inclusion test
  const allWinsWeekend = [
    { symbol: 'BTCUSD', side: 'Buy', open_time: '2026-12-05T15:00:00Z', close_time: '2026-12-05T16:00:00Z', profit: 250, status: 'Closed' },
  ];
  const winStats = computeAnalytics(allWinsWeekend);
  assert.equal(winStats.profitFactor, Infinity);
  assert.equal(winStats.byDayOfWeek.length, 7, 'Must include Sat-Sun when weekend trade exists');
});

// 6. Phone Normalization, scrypt Password Hashing, and Telegram 6-Digit OTP Hashing
test('Phone E.164 normalization, scrypt password hashing, and 6-digit Telegram OTP hashing', () => {
  const p = normalizePhone('+91', '98765 43210');
  assert.equal(p.phoneE164, '+919876543210');
  assert.equal(p.digitsOnly, '919876543210');

  const otp = generateSixDigitOtp();
  assert.match(otp, /^\d{6}$/, 'OTP must be exactly 6 numeric digits');
  assert.equal(hashOtp(p.phoneE164, 'signup', otp), hashOtp('+919876543210', 'signup', otp));
  assert.notEqual(hashOtp(p.phoneE164, 'signup', otp), hashOtp(p.phoneE164, 'reset', otp));

  const pwHash = hashPassword('MyStrongPass@123');
  assert.equal(verifyPassword('MyStrongPass@123', pwHash), true);
  assert.equal(verifyPassword('WrongPass', pwHash), false);
});

console.log(`\nAll ${passed} automated tests completed.`);
