import React, { useMemo } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  PieChart,
  Pie,
} from 'recharts';
import { Plug, ArrowRight } from 'lucide-react';
import { computeAnalytics } from '../utils/analytics.js';
import { formatCurrency, formatSignedCurrency, pnlColorClass } from '../utils/format.js';

function BarPnlTooltip({ active, payload, label, currency }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0].payload;
  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-lg px-3.5 py-2.5 text-xs space-y-1">
      <p className="font-semibold text-slate-900">{label || row.symbol || row.day || row.session}</p>
      <p className="text-slate-600">
        Net P&L:{' '}
        <span className={`font-semibold ${pnlColorClass(row.netPnl)}`}>
          {formatSignedCurrency(row.netPnl, currency)}
        </span>
      </p>
      <p className="text-slate-400">
        {row.trades} {row.trades === 1 ? 'trade' : 'trades'} • {row.winRate.toFixed(1)}% WR
      </p>
    </div>
  );
}

export default function ReportsPage({ activeAccount, trades = [], onNavigate }) {
  const analytics = useMemo(() => computeAnalytics(trades), [trades]);
  const currency = activeAccount?.currency || 'USD';
  const hasTrades = analytics.totalTrades > 0;

  const winLossPieData = useMemo(() => {
    const items = [];
    if (analytics.winsCount > 0) {
      items.push({ name: 'Wins', value: analytics.winsCount, color: '#10B981' });
    }
    if (analytics.lossesCount > 0) {
      items.push({ name: 'Losses', value: analytics.lossesCount, color: '#EF4444' });
    }
    if (analytics.breakevenCount > 0) {
      items.push({ name: 'Breakeven', value: analytics.breakevenCount, color: '#94A3B8' });
    }
    return items;
  }, [analytics.winsCount, analytics.lossesCount, analytics.breakevenCount]);

  if (!activeAccount) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-12 text-center max-w-xl mx-auto mt-8">
        <div className="w-12 h-12 rounded-2xl bg-violet-50 text-violet-600 flex items-center justify-center mx-auto mb-4">
          <Plug className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-semibold text-slate-900">No Trading Account Connected</h2>
        <p className="text-sm text-slate-500 mt-1.5">
          Connect an Exness account or import a statement to explore detailed performance reports.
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
      <div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Analytics Reports</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Performance breakdowns by instrument, day of week, trading session, and win/loss distribution.
        </p>
      </div>

      {/* 1. Performance by Symbol */}
      <section className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6 space-y-5">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Performance by Symbol</h2>
          <p className="text-xs text-slate-500">Realized Net P&L and win rate per traded instrument</p>
        </div>

        {!hasTrades ? (
          <div className="h-56 flex items-center justify-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
            No closed trades in this date range.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={analytics.bySymbol}
                  margin={{ top: 10, right: 12, left: 4, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis dataKey="symbol" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickFormatter={(v) => `$${v}`} width={60} />
                  <Tooltip content={<BarPnlTooltip currency={currency} />} />
                  <ReferenceLine y={0} stroke="#94a3b8" />
                  <Bar dataKey="netPnl" radius={[6, 6, 0, 0]}>
                    {analytics.bySymbol.map((entry) => (
                      <Cell
                        key={entry.symbol}
                        fill={entry.netPnl >= 0 ? '#10B981' : '#EF4444'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="overflow-x-auto border border-slate-100 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Symbol</th>
                    <th className="py-2.5 px-3 font-medium text-right">Trades</th>
                    <th className="py-2.5 px-3 font-medium text-right">Win %</th>
                    <th className="py-2.5 px-4 font-medium text-right">Net P&L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {analytics.bySymbol.map((row) => (
                    <tr key={row.symbol} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-semibold text-slate-900">{row.symbol}</td>
                      <td className="py-2.5 px-3 text-right text-slate-600">{row.trades}</td>
                      <td className="py-2.5 px-3 text-right text-slate-600">
                        {row.winRate.toFixed(1)}%
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-semibold ${pnlColorClass(
                          row.netPnl
                        )}`}
                      >
                        {formatSignedCurrency(row.netPnl, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* 2 & 3. Day of Week + Trading Session */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Performance by Day of Week */}
        <section className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-slate-900">Performance by Day of Week</h2>
            <p className="text-xs text-slate-500">
              {analytics.byDayOfWeek.length > 5
                ? 'Includes Saturday & Sunday (weekend/crypto trades detected)'
                : 'Monday through Friday realized P&L'}
            </p>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.byDayOfWeek}
                margin={{ top: 10, right: 12, left: 4, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickFormatter={(v) => `$${v}`} width={60} />
                <Tooltip content={<BarPnlTooltip currency={currency} />} />
                <ReferenceLine y={0} stroke="#94a3b8" />
                <Bar dataKey="netPnl" radius={[6, 6, 0, 0]}>
                  {analytics.byDayOfWeek.map((entry) => (
                    <Cell
                      key={entry.day}
                      fill={entry.netPnl >= 0 ? '#10B981' : '#EF4444'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Performance by Trading Session */}
        <section className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-slate-900">Performance by Trading Session</h2>
            <p className="text-xs text-slate-500">
              Grouped by entry hour UTC: Asian (00–07), London (08–12), New York (13–21)
            </p>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.bySession}
                margin={{ top: 10, right: 12, left: 4, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="session" tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickFormatter={(v) => `$${v}`} width={60} />
                <Tooltip content={<BarPnlTooltip currency={currency} />} />
                <ReferenceLine y={0} stroke="#94a3b8" />
                <Bar dataKey="netPnl" radius={[6, 6, 0, 0]}>
                  {analytics.bySession.map((entry) => (
                    <Cell
                      key={entry.session}
                      fill={entry.netPnl >= 0 ? '#8B5CF6' : '#EF4444'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* 4. Win vs. Loss Breakdown */}
      <section className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
        <div className="mb-5">
          <h2 className="text-base font-semibold text-slate-900">Win vs. Loss Breakdown</h2>
          <p className="text-xs text-slate-500">Distribution of winning & losing closed trades with key extremes</p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-center">
          {/* Donut Chart */}
          <div className="h-64 w-full flex flex-col items-center justify-center">
            {winLossPieData.length === 0 ? (
              <div className="text-xs text-slate-400">No closed trades in this date range.</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={winLossPieData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={58}
                    outerRadius={88}
                    paddingAngle={3}
                  >
                    {winLossPieData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>

          {/* 6 Metric Cards */}
          <div className="lg:col-span-2 grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div className="rounded-xl bg-slate-50 border border-slate-100 p-4">
              <p className="text-xs text-slate-500">Largest Win</p>
              <p className="text-lg font-bold text-emerald-600 mt-1">
                {hasTrades && analytics.largestWin > 0
                  ? formatSignedCurrency(analytics.largestWin, currency)
                  : '—'}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-100 p-4">
              <p className="text-xs text-slate-500">Largest Loss</p>
              <p className="text-lg font-bold text-rose-600 mt-1">
                {hasTrades && analytics.largestLoss < 0
                  ? formatSignedCurrency(analytics.largestLoss, currency)
                  : '—'}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-100 p-4">
              <p className="text-xs text-slate-500">Expectancy</p>
              <p
                className={`text-lg font-bold mt-1 ${
                  hasTrades ? pnlColorClass(analytics.expectancy) : 'text-slate-400'
                }`}
              >
                {hasTrades ? formatSignedCurrency(analytics.expectancy, currency) : '—'}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-100 p-4">
              <p className="text-xs text-slate-500">Average Win</p>
              <p className="text-lg font-bold text-emerald-600 mt-1">
                {hasTrades && analytics.winsCount > 0
                  ? formatCurrency(analytics.avgWin, currency)
                  : '—'}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-100 p-4">
              <p className="text-xs text-slate-500">Average Loss</p>
              <p className="text-lg font-bold text-rose-600 mt-1">
                {hasTrades && analytics.lossesCount > 0
                  ? `-${formatCurrency(analytics.avgLoss, currency)}`
                  : '—'}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-100 p-4">
              <p className="text-xs text-slate-500">Win Rate</p>
              <p className="text-lg font-bold text-violet-700 mt-1">
                {hasTrades ? `${analytics.winRate.toFixed(1)}%` : '—'}
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
