import { toYmd } from './format.js';

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

export function computeAnalytics(trades = []) {
  const closed = (Array.isArray(trades) ? trades : [])
    .filter((t) => (t.status || 'Closed') === 'Closed')
    .slice()
    .sort((a, b) => {
      const ta = new Date(a.close_time || a.open_time).getTime() || 0;
      const tb = new Date(b.close_time || b.open_time).getTime() || 0;
      return ta - tb;
    });

  const totalTrades = closed.length;

  if (totalTrades === 0) {
    return {
      totalTrades: 0,
      winsCount: 0,
      lossesCount: 0,
      breakevenCount: 0,
      netPnl: 0,
      grossProfit: 0,
      grossLoss: 0,
      winRate: 0,
      profitFactor: 0,
      avgWin: 0,
      avgLoss: 0,
      rewardRisk: 0,
      expectancy: 0,
      largestWin: 0,
      largestLoss: 0,
      maxDrawdown: 0,
      recoveryFactor: 0,
      currentTradeStreak: { count: 0, type: 'none' },
      currentDayStreak: { count: 0, type: 'none' },
      dailySeries: [],
      performanceRadar: [
        { metric: 'Win %', score: 0 },
        { metric: 'Consistency', score: 0 },
        { metric: 'Profit Factor', score: 0 },
        { metric: 'Avg W/L', score: 0 },
        { metric: 'Max DD', score: 0 },
        { metric: 'Recovery', score: 0 },
      ],
      overallScore: 0,
      bySymbol: [],
      byDayOfWeek: [
        { day: 'Mon', dayIndex: 1, trades: 0, wins: 0, winRate: 0, netPnl: 0 },
        { day: 'Tue', dayIndex: 2, trades: 0, wins: 0, winRate: 0, netPnl: 0 },
        { day: 'Wed', dayIndex: 3, trades: 0, wins: 0, winRate: 0, netPnl: 0 },
        { day: 'Thu', dayIndex: 4, trades: 0, wins: 0, winRate: 0, netPnl: 0 },
        { day: 'Fri', dayIndex: 5, trades: 0, wins: 0, winRate: 0, netPnl: 0 },
      ],
      bySession: [
        { session: 'Asian (00–07)', trades: 0, wins: 0, winRate: 0, netPnl: 0 },
        { session: 'London (08–12)', trades: 0, wins: 0, winRate: 0, netPnl: 0 },
        { session: 'New York (13–21)', trades: 0, wins: 0, winRate: 0, netPnl: 0 },
      ],
    };
  }

  let grossProfit = 0;
  let grossLoss = 0;
  let winsCount = 0;
  let lossesCount = 0;
  let breakevenCount = 0;
  let largestWin = 0;
  let largestLoss = 0;

  // Drawdown & equity tracking
  let runningPnl = 0;
  let peakPnl = 0;
  let maxDrawdown = 0;

  // Daily aggregation map
  const dayMap = new Map();
  // Symbol map
  const symbolMap = new Map();
  // Day-of-week map (0=Sun..6=Sat)
  const dowNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dowStats = dowNames.map((day, idx) => ({
    day,
    dayIndex: idx,
    trades: 0,
    wins: 0,
    netPnl: 0,
  }));
  // Session map
  const sessionStats = {
    asian: { session: 'Asian (00–07)', trades: 0, wins: 0, netPnl: 0 },
    london: { session: 'London (08–12)', trades: 0, wins: 0, netPnl: 0 },
    newyork: { session: 'New York (13–21)', trades: 0, wins: 0, netPnl: 0 },
  };

  for (const t of closed) {
    const p = Number(t.profit) || 0;
    if (p > 0) {
      winsCount++;
      grossProfit += p;
      if (p > largestWin) largestWin = p;
    } else if (p < 0) {
      lossesCount++;
      grossLoss += Math.abs(p);
      if (p < largestLoss) largestLoss = p;
    } else {
      breakevenCount++;
    }

    runningPnl = round2(runningPnl + p);
    if (runningPnl > peakPnl) peakPnl = runningPnl;
    const dd = round2(peakPnl - runningPnl);
    if (dd > maxDrawdown) maxDrawdown = dd;

    // Daily bucket
    const closeDate = new Date(t.close_time || t.open_time);
    const ymd = toYmd(closeDate);
    if (ymd) {
      if (!dayMap.has(ymd)) {
        dayMap.set(ymd, { date: ymd, dayPnl: 0, tradesCount: 0, wins: 0, losses: 0 });
      }
      const dObj = dayMap.get(ymd);
      dObj.dayPnl = round2(dObj.dayPnl + p);
      dObj.tradesCount++;
      if (p > 0) dObj.wins++;
      else if (p < 0) dObj.losses++;
    }

    // Symbol bucket
    const sym = String(t.symbol || 'UNKNOWN').toUpperCase();
    if (!symbolMap.has(sym)) {
      symbolMap.set(sym, { symbol: sym, trades: 0, wins: 0, netPnl: 0 });
    }
    const sObj = symbolMap.get(sym);
    sObj.trades++;
    if (p > 0) sObj.wins++;
    sObj.netPnl = round2(sObj.netPnl + p);

    // Day-of-week bucket (use UTC day from ISO timestamp)
    if (!Number.isNaN(closeDate.getTime())) {
      const dow = closeDate.getUTCDay();
      dowStats[dow].trades++;
      if (p > 0) dowStats[dow].wins++;
      dowStats[dow].netPnl = round2(dowStats[dow].netPnl + p);
    }

    // Session bucket based on open_time UTC hour (fallback to close_time)
    const openDate = new Date(t.open_time || t.close_time);
    if (!Number.isNaN(openDate.getTime())) {
      const hour = openDate.getUTCHours();
      let bucket = sessionStats.asian;
      if (hour >= 8 && hour <= 12) bucket = sessionStats.london;
      else if (hour >= 13 && hour <= 21) bucket = sessionStats.newyork;
      bucket.trades++;
      if (p > 0) bucket.wins++;
      bucket.netPnl = round2(bucket.netPnl + p);
    }
  }

  grossProfit = round2(grossProfit);
  grossLoss = round2(grossLoss);
  const netPnl = round2(grossProfit - grossLoss);
  const winRate = round2((winsCount / totalTrades) * 100);
  const profitFactor =
    grossLoss === 0 ? (grossProfit > 0 ? Infinity : 0) : round2(grossProfit / grossLoss);
  const avgWin = winsCount > 0 ? round2(grossProfit / winsCount) : 0;
  const avgLoss = lossesCount > 0 ? round2(grossLoss / lossesCount) : 0;
  const rewardRisk = avgLoss > 0 ? round2(avgWin / avgLoss) : avgWin > 0 ? Infinity : 0;
  const expectancy = round2(netPnl / totalTrades);
  const recoveryFactor =
    maxDrawdown > 0 ? round2(netPnl / maxDrawdown) : netPnl > 0 ? 5 : 0;

  // Current trade streak (from latest closed trade backwards)
  let tradeStreakCount = 0;
  let tradeStreakType = 'none';
  for (let i = closed.length - 1; i >= 0; i--) {
    const p = Number(closed[i].profit) || 0;
    const tType = p > 0 ? 'win' : p < 0 ? 'loss' : 'be';
    if (tType === 'be') break;
    if (tradeStreakType === 'none') {
      tradeStreakType = tType;
      tradeStreakCount = 1;
    } else if (tradeStreakType === tType) {
      tradeStreakCount++;
    } else {
      break;
    }
  }

  // Daily series sorted chronologically
  const sortedDays = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  let cum = 0;
  let greenDays = 0;
  const dailySeries = sortedDays.map((d) => {
    cum = round2(cum + d.dayPnl);
    if (d.dayPnl > 0) greenDays++;
    return {
      ...d,
      label: d.date.slice(5), // MM-DD
      cumulativePnl: cum,
      winRate: d.tradesCount > 0 ? round2((d.wins / d.tradesCount) * 100) : 0,
    };
  });

  // Current day streak
  let dayStreakCount = 0;
  let dayStreakType = 'none';
  for (let i = dailySeries.length - 1; i >= 0; i--) {
    const dp = dailySeries[i].dayPnl;
    const dType = dp > 0 ? 'win' : dp < 0 ? 'loss' : 'be';
    if (dType === 'be') break;
    if (dayStreakType === 'none') {
      dayStreakType = dType;
      dayStreakCount = 1;
    } else if (dayStreakType === dType) {
      dayStreakCount++;
    } else {
      break;
    }
  }

  // Performance Radar (6 axes, 0-100)
  const winScore = Math.round(clamp(winRate, 0, 100));
  const consistencyScore =
    dailySeries.length > 0 ? Math.round(clamp((greenDays / dailySeries.length) * 100, 0, 100)) : 0;
  const pfScore =
    profitFactor === Infinity ? 100 : Math.round(clamp((profitFactor / 3) * 100, 0, 100));
  const rrScore =
    rewardRisk === Infinity ? 100 : Math.round(clamp((rewardRisk / 3) * 100, 0, 100));
  const ddScore =
    grossProfit > 0
      ? Math.round(clamp(100 - (maxDrawdown / Math.max(grossProfit, 1)) * 100, 0, 100))
      : 0;
  const recScore = Math.round(clamp((Math.max(recoveryFactor, 0) / 5) * 100, 0, 100));

  const performanceRadar = [
    { metric: 'Win %', score: winScore },
    { metric: 'Consistency', score: consistencyScore },
    { metric: 'Profit Factor', score: pfScore },
    { metric: 'Avg W/L', score: rrScore },
    { metric: 'Max DD', score: ddScore },
    { metric: 'Recovery', score: recScore },
  ];
  const overallScore = Math.round(
    performanceRadar.reduce((sum, item) => sum + item.score, 0) / performanceRadar.length
  );

  // Reports: By Symbol
  const bySymbol = Array.from(symbolMap.values())
    .map((s) => ({
      ...s,
      winRate: s.trades > 0 ? round2((s.wins / s.trades) * 100) : 0,
    }))
    .sort((a, b) => b.netPnl - a.netPnl);

  // Reports: By Day of Week (Mon-Fri by default; include Sat-Sun if weekend trades exist)
  const hasWeekendTrades = dowStats[0].trades > 0 || dowStats[6].trades > 0;
  const dowOrder = hasWeekendTrades ? [1, 2, 3, 4, 5, 6, 0] : [1, 2, 3, 4, 5];
  const byDayOfWeek = dowOrder.map((idx) => {
    const d = dowStats[idx];
    return {
      ...d,
      winRate: d.trades > 0 ? round2((d.wins / d.trades) * 100) : 0,
    };
  });

  // Reports: By Session
  const bySession = [sessionStats.asian, sessionStats.london, sessionStats.newyork].map((s) => ({
    ...s,
    winRate: s.trades > 0 ? round2((s.wins / s.trades) * 100) : 0,
  }));

  return {
    totalTrades,
    winsCount,
    lossesCount,
    breakevenCount,
    netPnl,
    grossProfit,
    grossLoss,
    winRate,
    profitFactor,
    avgWin,
    avgLoss,
    rewardRisk,
    expectancy,
    largestWin: round2(largestWin),
    largestLoss: round2(largestLoss),
    maxDrawdown: round2(maxDrawdown),
    recoveryFactor,
    currentTradeStreak: { count: tradeStreakCount, type: tradeStreakType },
    currentDayStreak: { count: dayStreakCount, type: dayStreakType },
    dailySeries,
    performanceRadar,
    overallScore,
    bySymbol,
    byDayOfWeek,
    bySession,
  };
}
