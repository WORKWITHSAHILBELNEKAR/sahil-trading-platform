/**
 * Universal Trading Statement Parser
 * Supports:
 * - ArrayBuffer decoding with UTF-16LE BOM, UTF-16BE BOM, UTF-8 BOM, and headerless UTF-16LE null-byte heuristic
 * - Exness Personal Area CSV / TSV (RFC-4180 delimiter-aware, scans first 25 lines for header row)
 * - MetaTrader 5 (MT5) HTML Statements (distinguishes Closed Positions / Deals from cancelled Orders)
 * - JSON trade arrays / objects
 * - European decimal commas, quoted numbers, non-trade row filtering (Balance, Deposit, Withdrawal, Credit, Transfer)
 * - Net profit computation: profit + commission + swap
 */

const NON_TRADE_TYPES = new Set([
  'balance',
  'deposit',
  'withdrawal',
  'withdraw',
  'credit',
  'transfer',
  'rebate',
  'bonus',
  'correction',
  'charge',
  'dividend',
  'tax',
  'commission',
]);

export function decodeArrayBuffer(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length === 0) return '';

  // UTF-16LE BOM (FF FE)
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  // UTF-16BE BOM (FE FF)
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  // UTF-8 BOM (EF BB BF)
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }

  // Headerless UTF-16LE heuristic: check null bytes in odd positions in first 256 bytes
  const sampleLen = Math.min(bytes.length, 256);
  let oddNulls = 0;
  let evenNulls = 0;
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0x00) {
      if (i % 2 === 1) oddNulls++;
      else evenNulls++;
    }
  }
  if (oddNulls > sampleLen * 0.25 && evenNulls < sampleLen * 0.1) {
    return new TextDecoder('utf-16le').decode(bytes);
  }
  if (evenNulls > sampleLen * 0.25 && oddNulls < sampleLen * 0.1) {
    return new TextDecoder('utf-16be').decode(bytes);
  }

  return new TextDecoder('utf-8').decode(bytes);
}

export function parseLocalizedNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  if (raw === null || raw === undefined) return 0;

  let str = String(raw)
    .trim()
    .replace(/\u00A0/g, ' ')
    .replace(/[$€£¥₹]/g, '')
    .replace(/\s+/g, '');

  if (!str || str === '-' || str === '—' || str === 'N/A') return 0;

  // Handle accounting negatives like "(123.45)"
  let negative = false;
  if (str.startsWith('(') && str.endsWith(')')) {
    negative = true;
    str = str.slice(1, -1);
  }

  // Handle European decimal comma vs US thousands comma
  const hasComma = str.includes(',');
  const hasDot = str.includes('.');
  if (hasComma && hasDot) {
    if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
      // European: 1.234,56
      str = str.replace(/\./g, '').replace(',', '.');
    } else {
      // US: 1,234.56
      str = str.replace(/,/g, '');
    }
  } else if (hasComma && !hasDot) {
    const parts = str.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      // Likely European decimal: 125,50
      str = `${parts[0]}.${parts[1]}`;
    } else {
      // Likely thousands separator: 1,250
      str = str.replace(/,/g, '');
    }
  }

  const num = Number(str);
  if (!Number.isFinite(num)) return 0;
  return negative ? -Math.abs(num) : num;
}

export function normalizeDateTime(raw) {
  if (!raw) return null;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString();
  }
  const str = String(raw).trim();
  if (!str || str === '-' || str === '—') return null;

  // MT5 format: YYYY.MM.DD HH:MM:SS or YYYY.MM.DD HH:MM
  const mt5Match = str.match(/^(\d{4})\.(\d{2})\.(\d{2})(?:[\sT]+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (mt5Match) {
    const [, y, m, d, hh = '00', mm = '00', ss = '00'] = mt5Match;
    const iso = `${y}-${m}-${d}T${hh}:${mm}:${ss}Z`;
    const dt = new Date(iso);
    if (!Number.isNaN(dt.getTime())) return dt.toISOString();
  }

  // DD.MM.YYYY HH:MM:SS or DD/MM/YYYY HH:MM:SS
  const euMatch = str.match(/^(\d{2})[./-](\d{2})[./-](\d{4})(?:[\sT]+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (euMatch) {
    const [, d, m, y, hh = '00', mm = '00', ss = '00'] = euMatch;
    const iso = `${y}-${m}-${d}T${hh}:${mm}:${ss}Z`;
    const dt = new Date(iso);
    if (!Number.isNaN(dt.getTime())) return dt.toISOString();
  }

  const parsed = new Date(str.includes(' ') && !str.includes('T') ? str.replace(' ', 'T') : str);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }

  const fallback = new Date(str);
  return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
}

function normalizeSide(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (NON_TRADE_TYPES.has(s)) return 'NON_TRADE';
  for (const kw of NON_TRADE_TYPES) {
    if (s.includes(kw)) return 'NON_TRADE';
  }
  if (s.includes('sell') || s.includes('short') || s === 's') return 'Sell';
  if (s.includes('buy') || s.includes('long') || s === 'b') return 'Buy';
  return null;
}

function parseDelimitedLine(line, delimiter) {
  const cells = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function detectDelimiter(lines) {
  const candidates = [',', ';', '\t'];
  let bestDelim = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    let score = 0;
    for (const line of lines.slice(0, 25)) {
      const count = parseDelimitedLine(line, delim).length;
      if (count >= 4) score += count;
    }
    if (score > bestScore) {
      bestScore = score;
      bestDelim = delim;
    }
  }
  return bestDelim;
}

function mapHeaders(headers) {
  const normalized = headers.map((h) =>
    String(h || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
  );

  const findIndex = (patterns, exclude = []) => {
    for (const pat of patterns) {
      const idx = normalized.findIndex(
        (h) => pat.test(h) && !exclude.some((ex) => ex.test(h))
      );
      if (idx !== -1) return idx;
    }
    return -1;
  };

  // Handle MT5 HTML where "Time" and "Price" appear twice (open then close)
  const timeIndices = [];
  const priceIndices = [];
  normalized.forEach((h, i) => {
    if (h === 'time' || h === 'date' || h === 'date time') timeIndices.push(i);
    if (h === 'price') priceIndices.push(i);
  });

  let openTimeIdx = findIndex([/^open(ing)?\s*(time|date)/, /^time\s*open/, /^entry\s*time/, /^created/]);
  let closeTimeIdx = findIndex([/^clos(e|ing)\s*(time|date)/, /^time\s*clos/, /^exit\s*time/, /^updated/]);
  if (openTimeIdx === -1 && timeIndices.length >= 2) {
    openTimeIdx = timeIndices[0];
    closeTimeIdx = timeIndices[1];
  } else if (openTimeIdx === -1 && timeIndices.length === 1) {
    openTimeIdx = timeIndices[0];
    closeTimeIdx = timeIndices[0];
  }

  let openPriceIdx = findIndex([/^open(ing)?\s*price/, /^price\s*open/, /^entry\s*price/]);
  let closePriceIdx = findIndex([/^clos(e|ing)\s*price/, /^price\s*clos/, /^exit\s*price/]);
  if (openPriceIdx === -1 && priceIndices.length >= 2) {
    openPriceIdx = priceIndices[0];
    closePriceIdx = priceIndices[1];
  } else if (openPriceIdx === -1 && priceIndices.length === 1) {
    openPriceIdx = priceIndices[0];
    closePriceIdx = priceIndices[0];
  }

  return {
    id: findIndex([/^ticket/, /^position/, /^deal/, /^order/, /^trade\s*id/, /^id$/]),
    symbol: findIndex([/^symbol/, /^instrument/, /^pair/, /^ticker/, /^asset/]),
    type: findIndex([/^type/, /^side/, /^direction/, /^action/, /^cmd/]),
    lots: findIndex([/^volume/, /^lots?/, /^size/, /^qty/, /^quantity/]),
    openTime: openTimeIdx,
    closeTime: closeTimeIdx !== -1 ? closeTimeIdx : openTimeIdx,
    openPrice: openPriceIdx,
    closePrice: closePriceIdx !== -1 ? closePriceIdx : openPriceIdx,
    commission: findIndex([/^commission/, /^fee/]),
    swap: findIndex([/^swap/, /^storage/, /^rollover/]),
    profit: findIndex([/^net\s*profit/, /^profit/, /^p\s*l$/, /^pnl/, /^realized/], [/floating/]),
    status: findIndex([/^state/, /^status/]),
  };
}

function buildTradeFromCells(cells, map, idx, source) {
  const symbol = map.symbol >= 0 ? String(cells[map.symbol] || '').trim().toUpperCase() : '';
  const typeRaw = map.type >= 0 ? cells[map.type] : '';
  const side = normalizeSide(typeRaw);

  if (side === 'NON_TRADE' || !side) return null;
  if (!symbol || NON_TRADE_TYPES.has(symbol.toLowerCase())) return null;

  // Skip cancelled / rejected orders
  if (map.status >= 0) {
    const st = String(cells[map.status] || '').toLowerCase();
    if (st.includes('cancel') || st.includes('reject') || st.includes('expired')) {
      return null;
    }
  }

  const openTime = map.openTime >= 0 ? normalizeDateTime(cells[map.openTime]) : null;
  const closeTime = map.closeTime >= 0 ? normalizeDateTime(cells[map.closeTime]) : openTime;
  if (!openTime && !closeTime) return null;

  const lots = map.lots >= 0 ? parseLocalizedNumber(cells[map.lots]) : 0;
  const openPrice = map.openPrice >= 0 ? parseLocalizedNumber(cells[map.openPrice]) : 0;
  const closePrice = map.closePrice >= 0 ? parseLocalizedNumber(cells[map.closePrice]) : openPrice;
  const commission = map.commission >= 0 ? parseLocalizedNumber(cells[map.commission]) : 0;
  const swap = map.swap >= 0 ? parseLocalizedNumber(cells[map.swap]) : 0;
  const grossProfit = map.profit >= 0 ? parseLocalizedNumber(cells[map.profit]) : 0;
  const netProfit = Number((grossProfit + commission + swap).toFixed(2));

  const externalId =
    map.id >= 0 && cells[map.id]
      ? String(cells[map.id]).trim()
      : `${source}-${symbol}-${closeTime || openTime}-${idx}`;

  return {
    external_id: externalId,
    symbol,
    side,
    lots,
    open_time: openTime || closeTime,
    close_time: closeTime || openTime,
    open_price: openPrice,
    close_price: closePrice,
    commission,
    swap,
    gross_profit: grossProfit,
    profit: netProfit,
    status: 'Closed',
    source,
  };
}

export function parseCsvOrTsv(text) {
  const lines = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) return [];

  const delimiter = detectDelimiter(lines);

  // Scan first 25 lines to find the header row
  let headerIdx = -1;
  let colMap = null;
  const limit = Math.min(lines.length, 25);

  for (let i = 0; i < limit; i++) {
    const cols = parseDelimitedLine(lines[i], delimiter);
    if (cols.length < 4) continue;
    const candidateMap = mapHeaders(cols);
    if (candidateMap.symbol >= 0 && candidateMap.profit >= 0 && candidateMap.type >= 0) {
      headerIdx = i;
      colMap = candidateMap;
      break;
    }
  }

  if (headerIdx === -1 || !colMap) return [];

  const trades = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const cells = parseDelimitedLine(lines[i], delimiter);
    if (cells.length < 4) continue;
    const trade = buildTradeFromCells(cells, colMap, i, 'csv_import');
    if (trade) trades.push(trade);
  }
  return trades;
}

function stripHtmlTags(html) {
  return String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses MT5 HTML statements (works in both browser DOM and Node.js without DOMParser).
 * Distinguishes Closed Positions / Deals sections from cancelled Orders.
 */
export function parseMt5Html(htmlText) {
  const str = String(htmlText || '');
  const trMatches = str.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || [];

  let activeSection = '';
  let currentMap = null;
  const trades = [];

  for (let i = 0; i < trMatches.length; i++) {
    const rowHtml = trMatches[i];
    const cellMatches = rowHtml.match(/<(?:td|th)\b[^>]*>[\s\S]*?<\/(?:td|th)>/gi) || [];
    const cells = cellMatches.map(stripHtmlTags);
    if (cells.length === 0) continue;

    const joinedLower = cells.join(' ').toLowerCase();

    // Detect MT5 section headings
    if (cells.length <= 3) {
      if (joinedLower.includes('positions') && !joinedLower.includes('open')) {
        activeSection = 'positions';
        currentMap = null;
        continue;
      }
      if (joinedLower.includes('closed transactions') || joinedLower.includes('deals')) {
        activeSection = 'deals';
        currentMap = null;
        continue;
      }
      if (joinedLower.includes('orders') || joinedLower.includes('working orders')) {
        activeSection = 'orders';
        currentMap = null;
        continue;
      }
      if (joinedLower.includes('open positions') || joinedLower.includes('results') || joinedLower.includes('summary')) {
        activeSection = 'other';
        currentMap = null;
        continue;
      }
    }

    // Ignore Orders section (pending/cancelled orders, not realized closed trades)
    if (activeSection === 'orders' || activeSection === 'other') {
      continue;
    }

    // Check if this row is a table header row
    if (cells.length >= 5) {
      const candidateMap = mapHeaders(cells);
      if (candidateMap.symbol >= 0 && candidateMap.type >= 0 && candidateMap.profit >= 0) {
        currentMap = candidateMap;
        continue;
      }
    }

    if (!currentMap || cells.length < 5) continue;

    // Skip summary rows like "Total:"
    if (cells[0].toLowerCase().startsWith('total') || joinedLower.includes('closed p/l')) {
      continue;
    }

    const trade = buildTradeFromCells(cells, currentMap, i, 'mt5_html_import');
    if (trade) {
      trades.push(trade);
    }
  }

  return trades;
}

export function parseJsonStatement(text) {
  const parsed = JSON.parse(text);
  const arr = Array.isArray(parsed)
    ? parsed
    : parsed.trades || parsed.deals || parsed.history || parsed.data || [];
  if (!Array.isArray(arr)) return [];

  return arr
    .map((item, idx) => {
      const side = normalizeSide(item.side ?? item.type ?? item.direction);
      if (!side || side === 'NON_TRADE') return null;
      const symbol = String(item.symbol ?? item.instrument ?? '').trim().toUpperCase();
      if (!symbol) return null;

      const openTime = normalizeDateTime(item.open_time ?? item.openTime ?? item.opened_at ?? item.time);
      const closeTime = normalizeDateTime(item.close_time ?? item.closeTime ?? item.closed_at ?? item.time ?? openTime);
      if (!openTime && !closeTime) return null;

      const commission = parseLocalizedNumber(item.commission ?? item.fee ?? 0);
      const swap = parseLocalizedNumber(item.swap ?? 0);
      const grossProfit = parseLocalizedNumber(item.gross_profit ?? item.profit ?? item.pnl ?? 0);
      const netProfit =
        item.net_profit !== undefined
          ? parseLocalizedNumber(item.net_profit)
          : Number((grossProfit + commission + swap).toFixed(2));

      return {
        external_id: String(item.external_id ?? item.id ?? item.ticket ?? `json-${idx}-${symbol}`),
        symbol,
        side,
        lots: parseLocalizedNumber(item.lots ?? item.volume ?? 0),
        open_time: openTime || closeTime,
        close_time: closeTime || openTime,
        open_price: parseLocalizedNumber(item.open_price ?? item.openPrice ?? 0),
        close_price: parseLocalizedNumber(item.close_price ?? item.closePrice ?? 0),
        commission,
        swap,
        gross_profit: grossProfit,
        profit: netProfit,
        status: 'Closed',
        source: 'json_import',
      };
    })
    .filter(Boolean);
}

/**
 * Main entry point: accepts either ArrayBuffer/Uint8Array or string + optional filename.
 */
export function parseStatement(input, filename = '') {
  const text =
    input instanceof ArrayBuffer || ArrayBuffer.isView(input)
      ? decodeArrayBuffer(input)
      : String(input || '');

  const trimmed = text.trim();
  if (!trimmed) {
    return { format: 'unknown', trades: [] };
  }

  const ext = String(filename || '').toLowerCase();

  if (ext.endsWith('.json') || trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const trades = parseJsonStatement(trimmed);
      if (trades.length > 0) return { format: 'json', trades };
    } catch {
      // Fall through
    }
  }

  if (
    ext.endsWith('.html') ||
    ext.endsWith('.htm') ||
    /<html\b/i.test(trimmed) ||
    /<table\b/i.test(trimmed)
  ) {
    const trades = parseMt5Html(trimmed);
    return { format: 'mt5_html', trades };
  }

  const trades = parseCsvOrTsv(trimmed);
  return { format: 'csv_tsv', trades };
}
