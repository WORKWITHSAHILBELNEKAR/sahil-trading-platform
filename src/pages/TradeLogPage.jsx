import React, { useState, useMemo, useEffect } from 'react';
import {
  Search,
  Download,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ChevronLeft,
  ChevronRight,
  Plug,
  ArrowRight,
} from 'lucide-react';
import {
  formatSignedCurrency,
  formatDateTime,
  formatPrice,
  escapeCsvCell,
  pnlColorClass,
} from '../utils/format.js';

const COLUMNS = [
  { key: 'symbol', label: 'Symbol', type: 'string' },
  { key: 'side', label: 'Type', type: 'string' },
  { key: 'open_time', label: 'Opening Time', type: 'date' },
  { key: 'close_time', label: 'Closing Time', type: 'date' },
  { key: 'lots', label: 'Lots', type: 'number' },
  { key: 'open_price', label: 'Open Price', type: 'number' },
  { key: 'close_price', label: 'Close Price', type: 'number' },
  { key: 'gross_profit', label: 'Gross P&L', type: 'number', align: 'right' },
  { key: 'commission', label: 'Comm / Swap', type: 'number', align: 'right' },
  { key: 'status', label: 'Status', type: 'string' },
  { key: 'profit', label: 'Net P&L', type: 'number', align: 'right' },
];

function nullSafeCompare(aVal, bVal, type, direction) {
  const aNull = aVal === null || aVal === undefined || aVal === '';
  const bNull = bVal === null || bVal === undefined || bVal === '';
  if (aNull && bNull) return 0;
  if (aNull) return 1;
  if (bNull) return -1;

  let cmp = 0;
  if (type === 'number') {
    cmp = (Number(aVal) || 0) - (Number(bVal) || 0);
  } else if (type === 'date') {
    const ta = new Date(aVal).getTime();
    const tb = new Date(bVal).getTime();
    cmp = (Number.isNaN(ta) ? 0 : ta) - (Number.isNaN(tb) ? 0 : tb);
  } else {
    cmp = String(aVal).localeCompare(String(bVal), undefined, { sensitivity: 'base' });
  }
  return direction === 'asc' ? cmp : -cmp;
}

export default function TradeLogPage({
  accounts,
  activeAccount,
  onSelectAccount,
  trades = [],
  positions = [],
  onNavigate,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [symbolFilter, setSymbolFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('All'); // 'All' | 'Closed' | 'Open'
  const [sortKey, setSortKey] = useState('close_time');
  const [sortDir, setSortDir] = useState('desc');
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

  const currency = activeAccount?.currency || 'USD';

  // Combine closed trades + open positions into unified rows
  const allRows = useMemo(() => {
    const closedRows = (trades || []).map((t) => ({
      ...t,
      status: t.status || 'Closed',
    }));
    const openRows = (positions || []).map((p) => ({
      id: `pos-${p.id}`,
      external_id: p.external_id,
      symbol: p.symbol,
      side: p.side,
      lots: p.lots,
      open_time: p.open_time,
      close_time: null,
      open_price: p.open_price,
      close_price: p.current_price,
      profit: p.profit,
      status: 'Open',
    }));
    return [...closedRows, ...openRows];
  }, [trades, positions]);

  const uniqueSymbols = useMemo(() => {
    const set = new Set();
    allRows.forEach((r) => {
      if (r.symbol) set.add(r.symbol);
    });
    return Array.from(set).sort();
  }, [allRows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRows.filter((row) => {
      if (statusFilter !== 'All' && row.status !== statusFilter) return false;
      if (symbolFilter !== 'ALL' && row.symbol !== symbolFilter) return false;
      if (q) {
        const hay = `${row.symbol || ''} ${row.side || ''} ${row.external_id || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, searchQuery, symbolFilter, statusFilter]);

  const sortedRows = useMemo(() => {
    const colDef = COLUMNS.find((c) => c.key === sortKey) || COLUMNS[3];
    return filteredRows
      .slice()
      .sort((a, b) => nullSafeCompare(a[sortKey], b[sortKey], colDef.type, sortDir));
  }, [filteredRows, sortKey, sortDir]);

  // Reset to page 1 when filters change
  useEffect(() => {
    setPage(1);
  }, [searchQuery, symbolFilter, statusFilter, pageSize, activeAccount?.id]);

  const totalItems = sortedRows.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const pagedRows = sortedRows.slice(startIdx, startIdx + pageSize);

  const handleSort = (key) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'symbol' || key === 'side' ? 'asc' : 'desc');
    }
  };

  const handleDownloadCsv = () => {
    const header = [
      'External ID',
      'Symbol',
      'Type',
      'Opening Time',
      'Closing Time',
      'Lots',
      'Open Price',
      'Close Price',
      'Gross P&L',
      'Commission',
      'Swap',
      'Status',
      'Net Profit',
    ];
    const csvLines = [header.map(escapeCsvCell).join(',')];
    for (const r of sortedRows) {
      csvLines.push(
        [
          r.external_id || '',
          r.symbol || '',
          r.side || '',
          r.open_time || '',
          r.close_time || '',
          r.lots ?? 0,
          r.open_price ?? 0,
          r.close_price ?? 0,
          Number(r.gross_profit ?? r.profit ?? 0).toFixed(2),
          Number(r.commission ?? 0).toFixed(2),
          Number(r.swap ?? 0).toFixed(2),
          r.status || 'Closed',
          Number(r.profit ?? 0).toFixed(2),
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }

    const blob = new Blob([csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `trade-log-${activeAccount?.account_number || 'export'}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  if (!activeAccount) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-12 text-center max-w-xl mx-auto mt-8">
        <div className="w-12 h-12 rounded-2xl bg-violet-50 text-violet-600 flex items-center justify-center mx-auto mb-4">
          <Plug className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-semibold text-slate-900">No Trading Account Connected</h2>
        <p className="text-sm text-slate-500 mt-1.5">
          Connect an Exness account or import a statement to browse and export your Trade Log.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('connections')}
          className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-sm font-semibold cursor-pointer"
        >
          Go to Broker Connections <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Trade Log</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Complete sortable, filterable order history for {activeAccount.nickname}.
          </p>
        </div>

        <button
          type="button"
          disabled={sortedRows.length === 0}
          onClick={handleDownloadCsv}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-semibold shadow-sm shadow-violet-200 transition cursor-pointer self-start sm:self-auto"
        >
          <Download className="w-4 h-4" />
          Download CSV
        </button>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 flex flex-wrap items-center gap-3">
        {/* Search */}
        <div className="relative flex-1 min-w-52">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search symbol, Buy/Sell, or ticket ID..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400"
          />
        </div>

        {/* Account Selector */}
        <select
          aria-label="Filter by account"
          value={activeAccount.id}
          onChange={(e) => onSelectAccount(e.target.value)}
          className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-violet-400"
        >
          {accounts.map((acc) => (
            <option key={acc.id} value={acc.id}>
              {acc.nickname} (#{acc.account_number})
            </option>
          ))}
        </select>

        {/* Symbol Selector */}
        <select
          aria-label="Filter by symbol"
          value={symbolFilter}
          onChange={(e) => setSymbolFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-violet-400"
        >
          <option value="ALL">All Symbols</option>
          {uniqueSymbols.map((sym) => (
            <option key={sym} value={sym}>
              {sym}
            </option>
          ))}
        </select>

        {/* Status Toggle */}
        <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
          {['All', 'Closed', 'Open'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                statusFilter === st
                  ? 'bg-white text-violet-700 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Table Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200/80">
              <tr>
                {COLUMNS.map((col) => {
                  const isSorted = sortKey === col.key;
                  return (
                    <th
                      key={col.key}
                      className={`py-3 px-4 font-semibold whitespace-nowrap ${
                        col.align === 'right' ? 'text-right' : 'text-left'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSort(col.key)}
                        className={`inline-flex items-center gap-1 hover:text-violet-700 transition cursor-pointer ${
                          col.align === 'right' ? 'flex-row-reverse' : ''
                        }`}
                      >
                        <span>{col.label}</span>
                        {isSorted ? (
                          sortDir === 'asc' ? (
                            <ArrowUp className="w-3.5 h-3.5 text-violet-600" />
                          ) : (
                            <ArrowDown className="w-3.5 h-3.5 text-violet-600" />
                          )
                        ) : (
                          <ArrowUpDown className="w-3 h-3 text-slate-300" />
                        )}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={COLUMNS.length} className="py-12 text-center text-slate-400">
                    No trades match your current filters.
                  </td>
                </tr>
              ) : (
                pagedRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70 transition">
                    <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                      {row.symbol}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          row.side === 'Buy'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {row.side}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      {formatDateTime(row.open_time)}
                    </td>
                    <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                      {row.close_time ? formatDateTime(row.close_time) : '—'}
                    </td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                      {Number(row.lots || 0).toFixed(2)}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {formatPrice(row.open_price)}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {formatPrice(row.close_price)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-medium whitespace-nowrap ${pnlColorClass(
                        row.gross_profit ?? row.profit
                      )}`}
                    >
                      {formatSignedCurrency(row.gross_profit ?? row.profit, currency)}
                    </td>
                    <td className="py-3 px-4 text-right text-slate-500 whitespace-nowrap">
                      {formatSignedCurrency((Number(row.commission) || 0) + (Number(row.swap) || 0), currency)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          row.status === 'Open'
                            ? 'bg-violet-50 text-violet-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-bold whitespace-nowrap ${pnlColorClass(
                        row.profit
                      )}`}
                    >
                      {formatSignedCurrency(row.profit, currency)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
          <div className="flex items-center gap-2">
            <span>Rows per page:</span>
            <select
              aria-label="Rows per page"
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-medium"
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
          </div>

          <div className="flex items-center gap-4">
            <span>
              {totalItems === 0
                ? 'Showing 0 of 0'
                : `Showing ${startIdx + 1}–${Math.min(startIdx + pageSize, totalItems)} of ${totalItems}`}
            </span>
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
                className="p-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40 hover:bg-slate-50 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 font-semibold">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                aria-label="Next page"
                className="p-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40 hover:bg-slate-50 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
