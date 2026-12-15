import React, { useState, useMemo } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Calendar as CalendarIcon,
  X,
  ArrowUpRight,
  Plug,
  ArrowRight,
} from 'lucide-react';
import {
  formatSignedCurrency,
  formatPrice,
  formatTimeOnly,
  toYmd,
  pnlColorClass,
} from '../utils/format.js';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function getMonthGridWeeks(year, month) {
  // month is 0-indexed (0..11)
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);

  // Convert JS getDay() (0=Sun..6=Sat) to Mon-start index (0=Mon..6=Sun)
  const startOffset = (firstDay.getDay() + 6) % 7;
  const totalDays = lastDay.getDate();

  const cells = [];
  for (let i = 0; i < startOffset; i++) {
    cells.push(null);
  }
  for (let d = 1; d <= totalDays; d++) {
    const dt = new Date(year, month, d);
    cells.push({
      day: d,
      ymd: toYmd(dt),
      date: dt,
    });
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }

  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) {
    weeks.push(cells.slice(i, i + 7));
  }
  return weeks;
}

export default function CalendarPage({ activeAccount, trades = [], onNavigate }) {
  const now = new Date();
  const [viewYear, setViewYear] = useState(now.getFullYear());
  const [viewMonth, setViewMonth] = useState(now.getMonth());
  const [selectedYmd, setSelectedYmd] = useState(null);

  const currency = activeAccount?.currency || 'USD';

  const closedTrades = useMemo(
    () => (trades || []).filter((t) => (t.status || 'Closed') === 'Closed'),
    [trades]
  );

  // Group all closed trades by YYYY-MM-DD
  const tradesByDay = useMemo(() => {
    const map = new Map();
    for (const t of closedTrades) {
      const ymd = toYmd(t.close_time || t.open_time);
      if (!ymd) continue;
      if (!map.has(ymd)) {
        map.set(ymd, { ymd, trades: [], netPnl: 0, wins: 0 });
      }
      const entry = map.get(ymd);
      const p = Number(t.profit) || 0;
      entry.trades.push(t);
      entry.netPnl = Math.round((entry.netPnl + p) * 100) / 100;
      if (p > 0) entry.wins++;
    }
    return map;
  }, [closedTrades]);

  // Latest trade date across all months (for "Jump to Latest Trades")
  const latestTradeDate = useMemo(() => {
    if (closedTrades.length === 0) return null;
    let latest = null;
    for (const t of closedTrades) {
      const dt = new Date(t.close_time || t.open_time);
      if (!Number.isNaN(dt.getTime()) && (!latest || dt > latest)) {
        latest = dt;
      }
    }
    return latest;
  }, [closedTrades]);

  const weeks = useMemo(() => getMonthGridWeeks(viewYear, viewMonth), [viewYear, viewMonth]);

  // Compute monthly summary
  const monthSummary = useMemo(() => {
    let netPnl = 0;
    let count = 0;
    let wins = 0;
    for (const week of weeks) {
      for (const cell of week) {
        if (!cell) continue;
        const dayData = tradesByDay.get(cell.ymd);
        if (dayData) {
          netPnl = Math.round((netPnl + dayData.netPnl) * 100) / 100;
          count += dayData.trades.length;
          wins += dayData.wins;
        }
      }
    }
    return {
      netPnl,
      count,
      winRate: count > 0 ? (wins / count) * 100 : 0,
    };
  }, [weeks, tradesByDay]);

  const monthLabel = new Date(viewYear, viewMonth, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleThisMonth = () => {
    const today = new Date();
    setViewYear(today.getFullYear());
    setViewMonth(today.getMonth());
  };

  const handleJumpToLatest = () => {
    if (!latestTradeDate) return;
    setViewYear(latestTradeDate.getFullYear());
    setViewMonth(latestTradeDate.getMonth());
  };

  const selectedDayData = selectedYmd ? tradesByDay.get(selectedYmd) || null : null;

  if (!activeAccount) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-12 text-center max-w-xl mx-auto mt-8">
        <div className="w-12 h-12 rounded-2xl bg-violet-50 text-violet-600 flex items-center justify-center mx-auto mb-4">
          <Plug className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-semibold text-slate-900">No Trading Account Connected</h2>
        <p className="text-sm text-slate-500 mt-1.5">
          Connect an Exness account or import a statement to view your daily P&L calendar.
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
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Daily P&L Calendar</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Click any trading day to inspect individual closed trades and executions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Monthly Summary Pill */}
          <div className="inline-flex items-center gap-3 px-4 py-2 rounded-xl bg-white border border-slate-200/80 shadow-sm text-xs">
            <div>
              <span className="text-slate-400 mr-1.5">Month P&L:</span>
              <span
                className={`font-bold ${
                  monthSummary.count > 0 ? pnlColorClass(monthSummary.netPnl) : 'text-slate-400'
                }`}
              >
                {monthSummary.count > 0
                  ? formatSignedCurrency(monthSummary.netPnl, currency)
                  : '—'}
              </span>
            </div>
            <span className="text-slate-200">|</span>
            <span className="text-slate-600 font-medium">
              {monthSummary.count} {monthSummary.count === 1 ? 'trade' : 'trades'}
              {monthSummary.count > 0 ? ` • ${monthSummary.winRate.toFixed(1)}% WR` : ''}
            </span>
          </div>

          {/* Month Nav */}
          <div className="inline-flex items-center gap-1 bg-white border border-slate-200/80 rounded-xl p-1 shadow-sm">
            <button
              type="button"
              onClick={handlePrevMonth}
              aria-label="Previous month"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-3 text-xs font-semibold text-slate-800 min-w-32 text-center">
              {monthLabel}
            </span>
            <button
              type="button"
              onClick={handleNextMonth}
              aria-label="Next month"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleThisMonth}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            This Month
          </button>

          {monthSummary.count === 0 && latestTradeDate && (
            <button
              type="button"
              onClick={handleJumpToLatest}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold shadow-sm shadow-violet-200 transition cursor-pointer"
            >
              Jump to Latest Trades <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Calendar Grid + Weekly Rollup Column */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <div className="min-w-[820px]">
            {/* Header Row */}
            <div className="grid grid-cols-8 bg-slate-50 border-b border-slate-200/80 text-xs font-semibold text-slate-500">
              {WEEKDAYS.map((day) => (
                <div key={day} className="py-3 px-3 text-center">
                  {day}
                </div>
              ))}
              <div className="py-3 px-3 text-center bg-violet-50/50 text-violet-700 border-l border-slate-200/80">
                Weekly Rollup
              </div>
            </div>

            {/* Week Rows */}
            <div className="divide-y divide-slate-100">
              {weeks.map((week, wIdx) => {
                let weekPnl = 0;
                let daysTraded = 0;
                for (const cell of week) {
                  if (!cell) continue;
                  const d = tradesByDay.get(cell.ymd);
                  if (d && d.trades.length > 0) {
                    weekPnl = Math.round((weekPnl + d.netPnl) * 100) / 100;
                    daysTraded++;
                  }
                }

                return (
                  <div key={`week-${wIdx}`} className="grid grid-cols-8 divide-x divide-slate-100">
                    {week.map((cell, cIdx) => {
                      if (!cell) {
                        return (
                          <div
                            key={`empty-${wIdx}-${cIdx}`}
                            className="h-28 bg-slate-50/40 p-2"
                          />
                        );
                      }

                      const dayData = tradesByDay.get(cell.ymd);
                      const hasDayTrades = Boolean(dayData && dayData.trades.length > 0);
                      const isProfit = hasDayTrades && dayData.netPnl > 0;
                      const isLoss = hasDayTrades && dayData.netPnl < 0;
                      const dayWinRate = hasDayTrades
                        ? (dayData.wins / dayData.trades.length) * 100
                        : 0;

                      const cellStyle = isProfit
                        ? 'bg-emerald-50/70 hover:bg-emerald-100/70 border-emerald-200'
                        : isLoss
                        ? 'bg-rose-50/70 hover:bg-rose-100/70 border-rose-200'
                        : 'bg-white hover:bg-slate-50/80';

                      return (
                        <button
                          key={cell.ymd}
                          type="button"
                          onClick={() => hasDayTrades && setSelectedYmd(cell.ymd)}
                          disabled={!hasDayTrades}
                          className={`h-28 p-2.5 text-left flex flex-col justify-between transition ${cellStyle} ${
                            hasDayTrades ? 'cursor-pointer' : 'cursor-default'
                          }`}
                        >
                          <div className="flex items-center justify-between w-full">
                            <span
                              className={`text-xs font-semibold ${
                                hasDayTrades ? 'text-slate-800' : 'text-slate-400'
                              }`}
                            >
                              {cell.day}
                            </span>
                            {hasDayTrades && (
                              <span className="text-[10px] font-medium text-slate-500">
                                {dayWinRate.toFixed(0)}% WR
                              </span>
                            )}
                          </div>

                          {hasDayTrades ? (
                            <div className="space-y-0.5">
                              <p
                                className={`text-sm font-bold tracking-tight ${pnlColorClass(
                                  dayData.netPnl
                                )}`}
                              >
                                {formatSignedCurrency(dayData.netPnl, currency)}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {dayData.trades.length}{' '}
                                {dayData.trades.length === 1 ? 'trade' : 'trades'}
                              </p>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-300">—</span>
                          )}
                        </button>
                      );
                    })}

                    {/* Right-hand Weekly Rollup Cell */}
                    <div className="h-28 p-3 bg-slate-50/60 border-l border-slate-200/80 flex flex-col justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        Week {wIdx + 1}
                      </span>
                      {daysTraded > 0 ? (
                        <div>
                          <p className={`text-sm font-bold ${pnlColorClass(weekPnl)}`}>
                            {formatSignedCurrency(weekPnl, currency)}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {daysTraded} {daysTraded === 1 ? 'day' : 'days'} traded
                          </p>
                        </div>
                      ) : (
                        <div>
                          <p className="text-sm font-semibold text-slate-300">—</p>
                          <p className="text-[11px] text-slate-400">0 days</p>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Day Detail Modal */}
      {selectedDayData && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSelectedYmd(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-violet-50 text-violet-600 flex items-center justify-center">
                  <CalendarIcon className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Trades on {selectedDayData.ymd}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {selectedDayData.trades.length}{' '}
                    {selectedDayData.trades.length === 1 ? 'trade' : 'trades'} • Day Net P&L:{' '}
                    <span className={`font-semibold ${pnlColorClass(selectedDayData.netPnl)}`}>
                      {formatSignedCurrency(selectedDayData.netPnl, currency)}
                    </span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedYmd(null)}
                aria-label="Close day modal"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-y-auto p-6">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">Symbol</th>
                    <th className="py-2.5 px-3 font-medium">Type</th>
                    <th className="py-2.5 px-3 font-medium">Lots</th>
                    <th className="py-2.5 px-3 font-medium">Open → Close Price</th>
                    <th className="py-2.5 px-3 font-medium">Open – Close Time</th>
                    <th className="py-2.5 px-3 font-medium text-right">Net P&L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedDayData.trades.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-semibold text-slate-900">{t.symbol}</td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            t.side === 'Buy'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {t.side}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{Number(t.lots).toFixed(2)}</td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {formatPrice(t.open_price)} → {formatPrice(t.close_price)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                        {formatTimeOnly(t.open_time)} – {formatTimeOnly(t.close_time)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-semibold whitespace-nowrap ${pnlColorClass(
                          t.profit
                        )}`}
                      >
                        <div>{formatSignedCurrency(t.profit, currency)}</div>
                        {(Number(t.commission) !== 0 || Number(t.swap) !== 0) && (
                          <div className="text-[10px] font-normal text-slate-400">
                            Gross {formatSignedCurrency(t.gross_profit ?? t.profit, currency)} • Fee{' '}
                            {formatSignedCurrency(
                              (Number(t.commission) || 0) + (Number(t.swap) || 0),
                              currency
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
