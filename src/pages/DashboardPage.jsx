import React, { useMemo } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
} from 'recharts';
import {
  ArrowRight,
  Plug,
  TrendingUp,
  TrendingDown,
  Flame,
  BarChart2,
  Activity,
} from 'lucide-react';
import { computeAnalytics } from '../utils/analytics.js';
import {
  formatCurrency,
  formatSignedCurrency,
  formatDateTime,
  formatPrice,
  pnlColorClass,
} from '../utils/format.js';

function CumulativeTooltip({ active, payload, currency }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0].payload;
  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-lg px-3.5 py-2.5 text-xs space-y-1">
      <p className="font-semibold text-slate-900">{row.date}</p>
      <p className="text-slate-600">
        Cumulative P&L:{' '}
        <span className={`font-semibold ${pnlColorClass(row.cumulativePnl)}`}>
          {formatSignedCurrency(row.cumulativePnl, currency)}
        </span>
      </p>
      <p className="text-slate-600">
        Day P&L:{' '}
        <span className={`font-semibold ${pnlColorClass(row.dayPnl)}`}>
          {formatSignedCurrency(row.dayPnl, currency)}
        </span>
      </p>
      <p className="text-slate-400">
        {row.tradesCount} {row.tradesCount === 1 ? 'trade' : 'trades'} • {row.winRate.toFixed(1)}% WR
      </p>
    </div>
  );
}

export default function DashboardPage({
  activeAccount,
  trades,
  positions,
  onNavigate,
}) {
  const analytics = useMemo(() => computeAnalytics(trades), [trades]);
  const currency = activeAccount?.currency || 'USD';

  const recentClosedTrades = useMemo(() => {
    return (trades || [])
      .filter((t) => (t.status || 'Closed') === 'Closed')
      .slice()
      .sort((a, b) => new Date(b.close_time).getTime() - new Date(a.close_time).getTime())
      .slice(0, 8);
  }, [trades]);

  if (!activeAccount) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-12 text-center max-w-xl mx-auto mt-8">
        <div className="w-12 h-12 rounded-2xl bg-violet-50 text-violet-600 flex items-center justify-center mx-auto mb-4">
          <Plug className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-semibold text-slate-900">No Trading Account Connected</h2>
        <p className="text-sm text-slate-500 mt-1.5">
          Connect your Exness account with a read-only API key or import an Exness CSV / MT5 HTML statement to view live performance analytics.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('connections')}
          className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-sm font-semibold shadow-sm shadow-violet-200 transition cursor-pointer"
        >
          Go to Broker Connections <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    );
  }

  const hasTrades = analytics.totalTrades > 0;
  const winBarRatio =
    analytics.avgWin + analytics.avgLoss > 0
      ? (analytics.avgWin / (analytics.avgWin + analytics.avgLoss)) * 100
      : 50;

  return (
    <div className="space-y-6">
      {/* Page Title */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Dashboard</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {activeAccount.nickname} (#{activeAccount.account_number} • {activeAccount.environment})
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs">
          <div className="px-3.5 py-2 rounded-xl bg-white border border-slate-200/80">
            <span className="text-slate-400 mr-1.5">Balance:</span>
            <span className="font-semibold text-slate-900">
              {formatCurrency(activeAccount.balance, currency)}
            </span>
          </div>
          <div className="px-3.5 py-2 rounded-xl bg-white border border-slate-200/80">
            <span className="text-slate-400 mr-1.5">Equity:</span>
            <span className="font-semibold text-slate-900">
              {formatCurrency(activeAccount.equity, currency)}
            </span>
          </div>
        </div>
      </div>

      {/* 5 Summary Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {/* 1. Net P&L */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5">
          <p className="text-xs font-medium text-slate-500">Net P&L</p>
          <p
            className={`text-2xl font-bold mt-2 tracking-tight ${
              hasTrades ? pnlColorClass(analytics.netPnl) : 'text-slate-400'
            }`}
          >
            {hasTrades ? formatSignedCurrency(analytics.netPnl, currency) : '—'}
          </p>
          <p className="text-[11px] text-slate-500 mt-2">
            Expectancy:{' '}
            <span className="font-semibold text-slate-700">
              {hasTrades ? `${formatSignedCurrency(analytics.expectancy, currency)} / trade` : '—'}
            </span>
          </p>
        </div>

        {/* 2. Win Rate % */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5">
          <p className="text-xs font-medium text-slate-500">Win Rate</p>
          <p className="text-2xl font-bold text-slate-900 mt-2 tracking-tight">
            {hasTrades ? `${analytics.winRate.toFixed(1)}%` : '—'}
          </p>
          <div className="flex items-center gap-1.5 mt-2 text-[11px] font-medium">
            <span className="text-emerald-600">{analytics.winsCount}W</span>
            <span className="text-slate-300">•</span>
            <span className="text-rose-600">{analytics.lossesCount}L</span>
            <span className="text-slate-300">•</span>
            <span className="text-slate-500">{analytics.breakevenCount}BE</span>
          </div>
        </div>

        {/* 3. Profit Factor */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5">
          <p className="text-xs font-medium text-slate-500">Profit Factor</p>
          <p className="text-2xl font-bold text-slate-900 mt-2 tracking-tight">
            {!hasTrades
              ? '—'
              : analytics.profitFactor === Infinity
              ? '∞'
              : analytics.profitFactor.toFixed(2)}
          </p>
          <p className="text-[11px] text-slate-500 mt-2 truncate">
            <span className="text-emerald-600 font-medium">
              {hasTrades ? formatCurrency(analytics.grossProfit, currency) : '—'}
            </span>{' '}
            /{' '}
            <span className="text-rose-600 font-medium">
              {hasTrades ? formatCurrency(analytics.grossLoss, currency) : '—'}
            </span>
          </p>
        </div>

        {/* 4. Avg Win / Avg Loss */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5">
          <div className="flex items-center justify-between gap-1">
            <p className="text-xs font-medium text-slate-500">Avg Win / Loss</p>
            {hasTrades && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-violet-50 text-violet-700">
                {analytics.rewardRisk === Infinity ? '∞ R' : `${analytics.rewardRisk.toFixed(2)} R`}
              </span>
            )}
          </div>
          <div className="flex items-baseline gap-1.5 mt-2 text-sm font-bold">
            <span className="text-emerald-600">
              {hasTrades ? formatCurrency(analytics.avgWin, currency) : '—'}
            </span>
            <span className="text-slate-300">/</span>
            <span className="text-rose-600">
              {hasTrades ? `-${formatCurrency(analytics.avgLoss, currency)}` : '—'}
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-rose-100 overflow-hidden mt-3">
            <div
              className="h-full bg-emerald-500 rounded-l-full transition-all"
              style={{ width: `${hasTrades ? winBarRatio : 0}%` }}
            />
          </div>
        </div>

        {/* 5. Current Streak */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5">
          <p className="text-xs font-medium text-slate-500">Current Streak</p>
          <div className="flex items-center gap-1.5 mt-2">
            {analytics.currentTradeStreak.type === 'win' && (
              <Flame className="w-5 h-5 text-emerald-500" />
            )}
            {analytics.currentTradeStreak.type === 'loss' && (
              <TrendingDown className="w-5 h-5 text-rose-500" />
            )}
            <p
              className={`text-2xl font-bold tracking-tight ${
                analytics.currentTradeStreak.type === 'win'
                  ? 'text-emerald-600'
                  : analytics.currentTradeStreak.type === 'loss'
                  ? 'text-rose-600'
                  : 'text-slate-400'
              }`}
            >
              {analytics.currentTradeStreak.count > 0
                ? `${analytics.currentTradeStreak.count}${
                    analytics.currentTradeStreak.type === 'win' ? 'W' : 'L'
                  }`
                : '—'}
            </p>
          </div>
          <p className="text-[11px] text-slate-500 mt-2">
            Days streak:{' '}
            <span
              className={`font-semibold ${
                analytics.currentDayStreak.type === 'win'
                  ? 'text-emerald-600'
                  : analytics.currentDayStreak.type === 'loss'
                  ? 'text-rose-600'
                  : 'text-slate-500'
              }`}
            >
              {analytics.currentDayStreak.count > 0
                ? `${analytics.currentDayStreak.count} ${
                    analytics.currentDayStreak.type === 'win' ? 'green' : 'red'
                  } ${analytics.currentDayStreak.count === 1 ? 'day' : 'days'}`
                : '—'}
            </span>
          </p>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Cumulative Daily Net P&L Area Chart */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Cumulative Daily Net P&L</h2>
              <p className="text-xs text-slate-500">Realized equity curve over selected date range</p>
            </div>
            <BarChart2 className="w-4 h-4 text-violet-500" />
          </div>

          {analytics.dailySeries.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
              <TrendingUp className="w-7 h-7 text-slate-300 mb-2" />
              <p>No closed trades in this date range</p>
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={analytics.dailySeries}
                  margin={{ top: 10, right: 16, left: 4, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="cumPnlGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#8B5CF6" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#8B5CF6" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickFormatter={(v) => `$${v}`}
                    width={64}
                  />
                  <Tooltip content={<CumulativeTooltip currency={currency} />} />
                  <ReferenceLine y={0} stroke="#94a3b8" strokeDasharray="4 4" />
                  <Area
                    type="monotone"
                    dataKey="cumulativePnl"
                    stroke="#7C3AED"
                    strokeWidth={2.5}
                    fill="url(#cumPnlGrad)"
                    dot={{ r: 3, fill: '#7C3AED' }}
                    activeDot={{ r: 5 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Performance Score Radar Chart */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6 flex flex-col">
          <div className="flex items-center justify-between mb-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Performance Score</h2>
              <p className="text-xs text-slate-500">6-axis discipline & edge score</p>
            </div>
            <div className="text-right">
              <span className="text-xl font-bold text-violet-600">
                {hasTrades ? analytics.overallScore : '—'}
              </span>
              <span className="text-xs text-slate-400"> /100</span>
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={analytics.performanceRadar}>
                <PolarGrid stroke="#e2e8f0" />
                <PolarAngleAxis dataKey="metric" tick={{ fontSize: 11, fill: '#475569' }} />
                <PolarRadiusAxis angle={30} domain={[0, 100]} tick={false} axisLine={false} />
                <Radar
                  name="Score"
                  dataKey="score"
                  stroke="#8B5CF6"
                  fill="#A78BFA"
                  fillOpacity={0.35}
                  strokeWidth={2}
                />
                <Tooltip />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Bottom Tables: Recent Closed Trades + Open Positions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Recent Closed Trades */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Recent Closed Trades</h2>
              <p className="text-xs text-slate-500">Latest 8 in current date range</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('tradelog')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-violet-600 hover:text-violet-700 cursor-pointer"
            >
              Full Trade Log <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {recentClosedTrades.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              No closed trades in this date range.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Symbol</th>
                    <th className="py-2.5 px-3 font-medium">Type</th>
                    <th className="py-2.5 px-3 font-medium">Lots</th>
                    <th className="py-2.5 px-3 font-medium">Closed</th>
                    <th className="py-2.5 px-4 font-medium text-right">Net P&L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentClosedTrades.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-semibold text-slate-900">{t.symbol}</td>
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
                      <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                        {formatDateTime(t.close_time)}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-semibold whitespace-nowrap ${pnlColorClass(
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
          )}
        </div>

        {/* Open Positions */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Open Positions</h2>
              <p className="text-xs text-slate-500">Live floating exposure from last sync</p>
            </div>
            <Activity className="w-4 h-4 text-violet-500" />
          </div>

          {!positions || positions.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              No open positions currently held.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Symbol</th>
                    <th className="py-2.5 px-3 font-medium">Type</th>
                    <th className="py-2.5 px-3 font-medium">Lots</th>
                    <th className="py-2.5 px-3 font-medium">Entry → Current</th>
                    <th className="py-2.5 px-4 font-medium text-right">Floating P&L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {positions.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-semibold text-slate-900">{p.symbol}</td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            p.side === 'Buy'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {p.side}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{Number(p.lots).toFixed(2)}</td>
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap font-mono text-[11px]">
                        {formatPrice(p.open_price)} → {formatPrice(p.current_price)}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-semibold whitespace-nowrap ${pnlColorClass(
                          p.profit
                        )}`}
                      >
                        {formatSignedCurrency(p.profit, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
