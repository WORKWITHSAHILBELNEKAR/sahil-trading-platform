import { signExnessRequest } from './crypto.js';

const EXNESS_ERROR_HINTS = {
  1000: 'AUTH_INVALID_API_KEY — Verify your Exness public API key (exnsk-...) has no extra spaces or typos.',
  1001: 'AUTH_INVALID_SIGNATURE — Verify your Ed25519 private key matches this API key and is complete (PEM, DER, 64-char hex seed, or 128-char hex keypair).',
  1002: 'AUTH_PERMISSION_DENIED — Ensure "Trading: Read-only" (or Account monitoring & Trade history) scope is enabled and this account is linked to the API key.',
  1003: 'AUTH_TIMESTAMP_EXPIRED / Authorization failed — Check system clock sync or API key permissions for this endpoint.',
  3001: 'REQUEST_INVALID_PARAMETERS — Check query/path parameters and ensure signed path matches transmitted path.',
  3004: 'REQUEST_INVALID_TIME_RANGE — Requested history window exceeds the account limit.',
  AUTH_INVALID_API_KEY:
    'Verify your Exness public API key (exnsk-...) has no extra spaces or typos.',
  AUTH_INVALID_SIGNATURE:
    'Verify your Ed25519 private key matches this API key and is complete.',
  AUTH_PERMISSION_DENIED:
    'Ensure "Trading: Read-only" scope is enabled and this account is linked to the API key. Also check IP whitelist settings.',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getHintForError(code, status, rawText) {
  if (code !== undefined && code !== null) {
    if (EXNESS_ERROR_HINTS[code]) return EXNESS_ERROR_HINTS[code];
    if (EXNESS_ERROR_HINTS[String(code)]) return EXNESS_ERROR_HINTS[String(code)];
  }
  const upper = String(rawText || '').toUpperCase();
  if (upper.includes('AUTH_INVALID_API_KEY') || upper.includes('1000')) {
    return EXNESS_ERROR_HINTS[1000];
  }
  if (upper.includes('AUTH_INVALID_SIGNATURE') || upper.includes('1001')) {
    return EXNESS_ERROR_HINTS[1001];
  }
  if (upper.includes('AUTH_PERMISSION_DENIED') || upper.includes('1002') || status === 403) {
    return EXNESS_ERROR_HINTS[1002];
  }
  if (status === 429) {
    return 'Exness / Cloudflare rate limit reached (HTTP 429). Wait 30–60 seconds before clicking Resync again.';
  }
  if (status === 401) {
    return 'Authentication failed (HTTP 401). Double-check your API Key, Ed25519 Private Key, and linked Account ID.';
  }
  if (status === 404) {
    return 'Endpoint not available on this host or account type.';
  }
  return '';
}

function normalizeHost(host) {
  const raw = String(host || process.env.EXNESS_API_BASE_URL || 'https://api.exness.com').trim();
  if (!raw) return 'https://api.exness.com';
  const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  return withProto.replace(/\/+$/, '');
}

async function signedExnessGet({ host, path, apiKey, apiSecret, timeoutMs = 15000 }) {
  const baseUrl = normalizeHost(host);
  const fullUrl = `${baseUrl}${path}`;
  const { headers } = signExnessRequest({
    apiKey,
    apiSecret,
    method: 'GET',
    path,
    body: '',
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(fullUrl, {
      method: 'GET',
      headers: {
        ...headers,
        Accept: 'application/json',
        'User-Agent': 'SahilTradingPlatform/1.0',
      },
      signal: controller.signal,
    });

    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }

    const code = data?.code ?? data?.error_code ?? data?.error?.code ?? null;
    const detail =
      data?.error_message ||
      data?.message ||
      data?.description ||
      data?.detail ||
      data?.error?.message ||
      (typeof data?.error === 'string' ? data.error : '') ||
      (res.ok ? 'OK' : text.slice(0, 220) || `HTTP ${res.status}`);

    return {
      ok: res.ok,
      status: res.status,
      code,
      detail: code ? `[${code}] ${detail}` : detail,
      hint: res.ok ? '' : getHintForError(code, res.status, `${detail} ${text}`),
      data,
    };
  } catch (err) {
    const msg =
      err.name === 'AbortError' ? 'Request timed out (15s)' : err.message || 'Network error';
    return {
      ok: false,
      status: 0,
      code: 'NETWORK_ERROR',
      detail: msg,
      hint: 'Could not reach Exness API host. Check internet connectivity or API Host URL.',
      data: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

function toIsoTime(val) {
  if (!val) return new Date().toISOString();
  if (typeof val === 'number') {
    const ms = val < 1e12 ? val * 1000 : val;
    return new Date(ms).toISOString();
  }
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function toRfc3339Seconds(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function normalizeSide(val) {
  const s = String(val || '').toLowerCase();
  if (s === '1' || s.includes('sell') || s.includes('short')) return 'Sell';
  return 'Buy';
}

function extractArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['deals', 'items', 'data', 'trades', 'orders', 'positions', 'history', 'results']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function extractMoneyAmount(val) {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'object') {
    return Number(val.amount ?? val.value ?? 0) || 0;
  }
  return Number(val) || 0;
}

/**
 * Converts Exness Trading API v1 deals (open + close deals) into closed trade records.
 * Unwraps `{ event_time, deal: { ... } }` items, handles `{ amount, currency }` profit objects,
 * and pairs open deals by position_id to recover open_time, open_price, commission, and original direction.
 */
function buildTradesFromDeals(rawItems = []) {
  const deals = rawItems.map((item) => {
    if (item && typeof item === 'object' && item.deal && typeof item.deal === 'object') {
      return { ...item.deal, event_time: item.event_time || item.deal.create_time };
    }
    return item;
  });

  const openByPosition = new Map();
  const closedTrades = [];

  for (const d of deals) {
    if (!d || typeof d !== 'object') continue;
    const type = String(d.type || '').toLowerCase();
    if (type === 'open' && d.position_id) {
      openByPosition.set(String(d.position_id), d);
    }
  }

  for (let idx = 0; idx < deals.length; idx++) {
    const d = deals[idx];
    if (!d || typeof d !== 'object') continue;
    const type = String(d.type || '').toLowerCase();

    // Only keep actual closed trading deals (skip balance, swap_fee, admin_fee, dividend, open-only)
    if (
      [
        'balance',
        'deposit',
        'withdrawal',
        'credit',
        'transfer',
        'null_compensation',
        'admin_fee',
        'swap_fee',
        'dividend',
        'exness_dollar',
        'open',
      ].includes(type)
    ) {
      continue;
    }

    const posId = d.position_id ? String(d.position_id) : null;
    const openDeal = posId ? openByPosition.get(posId) : null;

    const externalId = String(d.deal_id ?? d.id ?? d.ticket ?? d.order_id ?? `exn-${idx}`);
    const symbol = String(
      d.instrument ?? d.symbol ?? openDeal?.instrument ?? 'UNKNOWN'
    ).toUpperCase();

    // Original position side comes from the open deal if present; otherwise invert close deal direction
    let side = 'Buy';
    if (openDeal?.direction) {
      side = normalizeSide(openDeal.direction);
    } else if (d.direction) {
      const closeDir = normalizeSide(d.direction);
      side = type === 'close' ? (closeDir === 'Sell' ? 'Buy' : 'Sell') : closeDir;
    }

    const lots = Number(d.volume ?? d.lots ?? d.size ?? openDeal?.volume ?? 0) || 0;
    const openTime = toIsoTime(
      openDeal?.create_time ?? openDeal?.event_time ?? d.open_time ?? d.create_time ?? d.event_time
    );
    const closeTime = toIsoTime(d.create_time ?? d.event_time ?? d.close_time ?? openTime);
    const openPrice = Number(openDeal?.price ?? d.open_price ?? d.price ?? 0) || 0;
    const closePrice = Number(d.price ?? d.close_price ?? openPrice) || 0;
    const grossProfit = extractMoneyAmount(d.profit ?? d.realized_pnl ?? d.pnl);
    const commission =
      extractMoneyAmount(d.commission ?? d.fee) + extractMoneyAmount(openDeal?.commission);
    const swap = extractMoneyAmount(d.swap ?? d.storage) + extractMoneyAmount(openDeal?.swap);
    const netProfit = Number((grossProfit + commission + swap).toFixed(2));

    closedTrades.push({
      external_id: externalId,
      symbol,
      side,
      lots,
      open_time: openTime,
      close_time: closeTime,
      open_price: openPrice,
      close_price: closePrice,
      commission: Number(commission.toFixed(2)),
      swap: Number(swap.toFixed(2)),
      gross_profit: Number(grossProfit.toFixed(2)),
      profit: netProfit,
      status: 'Closed',
      source: 'exness_api',
    });
  }

  return closedTrades;
}

function normalizeExnessPosition(raw, idx) {
  const externalId = String(raw.position_id ?? raw.id ?? raw.ticket ?? `pos-${idx}`);
  const symbol = String(raw.instrument ?? raw.symbol ?? 'UNKNOWN').toUpperCase();
  const side = normalizeSide(raw.direction ?? raw.side ?? raw.type);
  const lots = Number(raw.volume ?? raw.lots ?? raw.initial_volume ?? 0) || 0;
  const openTime = toIsoTime(raw.create_time ?? raw.open_time ?? raw.opened_at);
  const openPrice = Number(raw.open_price ?? raw.price_open ?? raw.entry_price ?? 0) || 0;
  const currentPrice = Number(raw.current_price ?? raw.price_current ?? raw.mark_price ?? openPrice) || 0;
  const swap = Number(raw.swap ?? 0) || 0;
  const commission = Number(raw.commission ?? 0) || 0;
  const rawProfit = Number(raw.profit ?? raw.unrealized_pnl ?? raw.floating_pnl ?? 0) || 0;

  return {
    external_id: externalId,
    symbol,
    side,
    lots,
    open_time: openTime,
    open_price: openPrice,
    current_price: currentPrice,
    swap,
    profit: Number((rawProfit + swap + commission).toFixed(2)),
  };
}

function parseDurationMs(val, fallbackMs) {
  if (!val) return fallbackMs;
  if (typeof val === 'number' && val > 0) {
    // Assume seconds if small (< 1e8), else ms
    return val < 1e8 ? val * 1000 : val;
  }
  const str = String(val).trim().toLowerCase();
  const m = str.match(/^(\d+)\s*(d|h|m|s)$/);
  if (m) {
    const n = Number(m[1]);
    const unit = m[2];
    if (unit === 'd') return n * 86400 * 1000;
    if (unit === 'h') return n * 3600 * 1000;
    if (unit === 'm') return n * 60 * 1000;
    if (unit === 's') return n * 1000;
  }
  return fallbackMs;
}

/**
 * Runs official Exness Trading API v1:
 * 1. Host Discovery: GET /v1/trading/access-point?account_id={id}
 * 2. Account Info: GET /v1/configuration/accounts/{id}/account
 * 3. Snapshot (Balance, Equity, Margin, Open Positions): GET /v1/trading/accounts/{id}/snapshot
 * 4. API Limits: GET /v1/configuration/accounts/{id}/limits
 * 5. Deals History: GET /v1/history/accounts/{id}/deals?from=...&to=...&limit=200
 */
export async function pullExnessAccountData({
  apiKey,
  apiSecret,
  accountNumber,
  apiHost = 'https://api.exness.com',
}) {
  const cleanAccountId = encodeURIComponent(String(accountNumber || '').trim());
  if (!cleanAccountId) {
    throw new Error('Exness Account ID / Login is required');
  }

  const baseHost = normalizeHost(apiHost);
  let activeHost = baseHost;
  const diagnostics = [];
  let anySucceeded = false;

  const accountMeta = {
    server: '',
    currency: 'USD',
    balance: 0,
    equity: 0,
    margin: 0,
    free_margin: 0,
    floating_pnl: 0,
    discovered_host: baseHost,
  };

  // 1. Host Discovery (with automatic fallback to Exness official alternative host on 429)
  const discoveryPath = `/v1/trading/access-point?account_id=${cleanAccountId}`;
  let discoveryRes = await signedExnessGet({
    host: baseHost,
    path: discoveryPath,
    apiKey,
    apiSecret,
  });
  if (discoveryRes.status === 429 && baseHost === 'https://api.exness.com') {
    const altHost = 'https://api.exness-api.com';
    const altRes = await signedExnessGet({
      host: altHost,
      path: discoveryPath,
      apiKey,
      apiSecret,
    });
    if (altRes.ok) {
      discoveryRes = altRes;
    }
  }
  diagnostics.push({
    step: 'Host Discovery',
    path: discoveryPath,
    ok: discoveryRes.ok,
    status: discoveryRes.status,
    code: discoveryRes.code,
    detail: discoveryRes.ok
      ? `Resolved ${discoveryRes.data?.access_point || baseHost}`
      : discoveryRes.detail,
    hint: discoveryRes.hint,
  });

  if (discoveryRes.ok) {
    anySucceeded = true;
    const d = discoveryRes.data?.data || discoveryRes.data || {};
    const discovered = d.access_point || d.host || d.url || d.endpoint || d.base_url;
    if (discovered) {
      activeHost = normalizeHost(discovered);
      accountMeta.discovered_host = activeHost;
    }
  } else if (discoveryRes.status === 401 || discoveryRes.status === 403 || discoveryRes.status === 429) {
    // Stop early on auth or rate-limit failure to avoid unnecessary calls
    return {
      ok: false,
      status: discoveryRes.status,
      error: discoveryRes.detail || 'Exness API authentication or rate-limit error.',
      hint: discoveryRes.hint,
      diagnostics,
    };
  }

  await sleep(250);

  // 2. Account Configuration
  const configPath = `/v1/configuration/accounts/${cleanAccountId}/account`;
  const configRes = await signedExnessGet({
    host: activeHost,
    path: configPath,
    apiKey,
    apiSecret,
  });
  diagnostics.push({
    step: 'Account Config',
    path: configPath,
    ok: configRes.ok,
    status: configRes.status,
    code: configRes.code,
    detail: configRes.ok
      ? `${configRes.data?.account_type || 'Account'} (${configRes.data?.stream_id || 'active'})`
      : configRes.detail,
    hint: configRes.hint,
  });

  if (configRes.ok) {
    anySucceeded = true;
    const c = configRes.data?.data || configRes.data || {};
    if (c.stream_id || c.server || c.trading_server) {
      accountMeta.server = String(c.stream_id || c.server || c.trading_server);
    }
    if (c.settings?.currency || c.currency) {
      accountMeta.currency = String(c.settings?.currency || c.currency);
    }
  }

  await sleep(250);

  // 3. Trading State Snapshot (Balance, Equity, Used Margin, Open Positions)
  const snapshotPath =
    (process.env.EXNESS_POSITIONS_PATH &&
      process.env.EXNESS_POSITIONS_PATH.trim().replace(/\{account_id\}/g, cleanAccountId)) ||
    `/v1/trading/accounts/${cleanAccountId}/snapshot`;

  const snapRes = await signedExnessGet({
    host: activeHost,
    path: snapshotPath,
    apiKey,
    apiSecret,
  });
  diagnostics.push({
    step: 'Account Snapshot (Balance & Open Positions)',
    path: snapshotPath,
    ok: snapRes.ok,
    status: snapRes.status,
    code: snapRes.code,
    detail: snapRes.ok
      ? `Balance ${snapRes.data?.account_state?.balance ?? 0}, Equity ${snapRes.data?.account_state?.equity ?? 0}, Open Positions: ${snapRes.data?.positions?.length ?? 0}`
      : snapRes.detail,
    hint: snapRes.hint,
  });

  let positions = [];
  if (snapRes.ok) {
    anySucceeded = true;
    const s = snapRes.data?.data || snapRes.data || {};
    const st = s.account_state || s;
    if (st.balance !== undefined) accountMeta.balance = Number(st.balance) || 0;
    if (st.equity !== undefined) accountMeta.equity = Number(st.equity) || accountMeta.balance;
    if (st.used_margin !== undefined || st.margin !== undefined) {
      accountMeta.margin = Number(st.used_margin ?? st.margin) || 0;
    }
    accountMeta.free_margin =
      st.free_margin !== undefined
        ? Number(st.free_margin) || 0
        : Number((accountMeta.equity - accountMeta.margin).toFixed(2));
    accountMeta.floating_pnl = Number((accountMeta.equity - accountMeta.balance).toFixed(2));

    const rawPositions = Array.isArray(s.positions) ? s.positions : extractArray(s);
    positions = rawPositions
      .filter((p) => !p.state || String(p.state).toLowerCase() === 'open')
      .map(normalizeExnessPosition);
  }

  await sleep(250);

  // 4. API Limits (to determine allowed history range)
  let maxRangeMs = 29 * 86400 * 1000; // safe default inside 30-day Exness window
  const limitsPath = `/v1/configuration/accounts/${cleanAccountId}/limits`;
  const limitsRes = await signedExnessGet({
    host: activeHost,
    path: limitsPath,
    apiKey,
    apiSecret,
  });
  diagnostics.push({
    step: 'API Limits',
    path: limitsPath,
    ok: limitsRes.ok,
    status: limitsRes.status,
    code: limitsRes.code,
    detail: limitsRes.ok ? 'Loaded history window limits' : limitsRes.detail,
    hint: limitsRes.hint,
  });

  if (limitsRes.ok) {
    const lim = limitsRes.data?.limits || limitsRes.data?.data || limitsRes.data || {};
    const methods = lim.rest?.methods || [];
    const dealsMethod = Array.isArray(methods)
      ? methods.find((m) => m.api_operation_id === 'getDealsHistory')
      : null;
    const rangeDays =
      Number(dealsMethod?.limits?.history_range_days) ||
      Number(dealsMethod?.limits?.history_age_days) ||
      0;
    if (rangeDays > 0) {
      // Stay 1 hour safely inside the exact allowed window
      maxRangeMs = Math.max((rangeDays * 86400 - 3600) * 1000, 3600 * 1000);
    } else {
      const histRange =
        lim.history?.max_range ||
        lim.history?.deals?.max_range ||
        lim.history_max_range ||
        lim.deals_history_range;
      if (histRange) {
        maxRangeMs = Math.min(parseDurationMs(histRange, maxRangeMs), 29 * 86400 * 1000);
      }
    }
  }

  await sleep(250);

  // 5. Deals History (with exact URL-encoded RFC 3339 from/to within allowed window)
  const nowMs = Date.now() - 1000; // 1s safety margin behind server clock
  const fromDate = new Date(nowMs - Math.max(maxRangeMs - 60000, 3600 * 1000));
  const toDate = new Date(nowMs);

  let dealsPath;
  if (process.env.EXNESS_TRADES_PATH && process.env.EXNESS_TRADES_PATH.trim()) {
    dealsPath = process.env.EXNESS_TRADES_PATH.trim().replace(/\{account_id\}/g, cleanAccountId);
  } else {
    dealsPath = `/v1/history/accounts/${cleanAccountId}/deals?from=${encodeURIComponent(
      toRfc3339Seconds(fromDate)
    )}&to=${encodeURIComponent(toRfc3339Seconds(toDate))}&limit=200`;
  }

  let allDeals = [];
  let currentPath = dealsPath;
  let pageCount = 0;

  while (currentPath && pageCount < 5) {
    const dRes = await signedExnessGet({
      host: activeHost,
      path: currentPath,
      apiKey,
      apiSecret,
    });
    diagnostics.push({
      step: pageCount === 0 ? 'Deals History' : `Deals History (Page ${pageCount + 1})`,
      path: currentPath,
      ok: dRes.ok,
      status: dRes.status,
      code: dRes.code,
      detail: dRes.ok
        ? `Fetched ${extractArray(dRes.data).length} deal records`
        : dRes.detail,
      hint: dRes.hint,
    });

    if (!dRes.ok) break;
    anySucceeded = true;

    const batch = extractArray(dRes.data);
    allDeals.push(...batch);

    const nextCursor = dRes.data?.next_cursor || dRes.data?.cursor || null;
    if (nextCursor && batch.length > 0) {
      currentPath = `/v1/history/accounts/${cleanAccountId}/deals?cursor=${encodeURIComponent(
        String(nextCursor)
      )}&limit=200`;
      pageCount++;
      await sleep(300);
    } else {
      currentPath = null;
    }
  }

  const trades = buildTradesFromDeals(allDeals);

  if (!anySucceeded) {
    const firstDiag = diagnostics[0];
    return {
      ok: false,
      status: firstDiag?.status || 401,
      error: firstDiag?.detail || 'Exness API authentication or connection failed.',
      hint: firstDiag?.hint || 'Check your API Key, Ed25519 Private Key, Account ID, and scopes.',
      diagnostics,
    };
  }

  return {
    ok: true,
    accountMeta,
    trades,
    positions,
    diagnostics,
  };
}
