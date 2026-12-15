import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  LayoutDashboard,
  Calendar as CalendarIcon,
  ListOrdered,
  BarChart3,
  Plug,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  RefreshCw,
  ChevronDown,
  Plus,
  TrendingUp,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import LoginPage from './pages/LoginPage.jsx';
import BrokerConnectionsPage from './pages/BrokerConnectionsPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import CalendarPage from './pages/CalendarPage.jsx';
import TradeLogPage from './pages/TradeLogPage.jsx';
import ReportsPage from './pages/ReportsPage.jsx';
import { formatCurrency, formatDateTime } from './utils/format.js';

const AUTH_STORAGE_KEY = 'stp_auth_session_v2';
const ACTIVE_ACCOUNT_KEY = 'stp_active_account_v1';
const DATE_RANGE_KEY = 'stp_date_range_v1';

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'calendar', label: 'Calendar', icon: CalendarIcon },
  { id: 'tradelog', label: 'Trade Log', icon: ListOrdered },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'connections', label: 'Broker Connections', icon: Plug },
];

const DATE_PRESETS = [
  { id: 'all', label: 'All Time' },
  { id: 'this_month', label: 'This Month' },
  { id: 'last_30', label: 'Last 30 Days' },
  { id: 'last_7', label: 'Last 7 Days' },
  { id: 'custom', label: 'Custom Range' },
];

function loadSavedJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function filterTradesByDateRange(trades, dateFilter) {
  if (!Array.isArray(trades) || trades.length === 0) return [];
  if (!dateFilter || dateFilter.preset === 'all') return trades;

  const now = new Date();
  let start = null;
  let end = null;

  if (dateFilter.preset === 'this_month') {
    start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
  } else if (dateFilter.preset === 'last_30') {
    start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    end = now;
  } else if (dateFilter.preset === 'last_7') {
    start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    end = now;
  } else if (dateFilter.preset === 'custom') {
    if (dateFilter.startDate) {
      start = new Date(`${dateFilter.startDate}T00:00:00`);
    }
    if (dateFilter.endDate) {
      end = new Date(`${dateFilter.endDate}T23:59:59.999`);
    }
  }

  return trades.filter((t) => {
    const dt = new Date(t.close_time || t.open_time);
    if (Number.isNaN(dt.getTime())) return false;
    if (start && dt < start) return false;
    if (end && dt > end) return false;
    return true;
  });
}

export default function App() {
  const [session, setSession] = useState(() => loadSavedJson(AUTH_STORAGE_KEY, null));
  const [authChecking, setAuthChecking] = useState(Boolean(loadSavedJson(AUTH_STORAGE_KEY, null)?.token));
  const [activePage, setActivePage] = useState('connections');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const authFetch = useCallback(
    (url, options = {}) => {
      const token = session?.token || '';
      const headers = {
        ...(options.headers || {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };
      return fetch(url, { ...options, headers });
    },
    [session?.token]
  );

  // Validate saved session token against backend on startup
  useEffect(() => {
    if (!session?.token) {
      setAuthChecking(false);
      return;
    }
    fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${session.token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.ok && data.user) {
          const updated = { token: session.token, user: data.user };
          localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(updated));
          setSession(updated);
        } else {
          localStorage.removeItem(AUTH_STORAGE_KEY);
          setSession(null);
        }
      })
      .catch(() => {
        // Keep session on transient network failure
      })
      .finally(() => setAuthChecking(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [backendHealth, setBackendHealth] = useState({ ok: false, checked: false });
  const [accounts, setAccounts] = useState([]);
  const [activeAccountId, setActiveAccountId] = useState(
    () => localStorage.getItem(ACTIVE_ACCOUNT_KEY) || ''
  );
  const [activeTrades, setActiveTrades] = useState([]);
  const [activePositions, setActivePositions] = useState([]);
  const [accountDropdownOpen, setAccountDropdownOpen] = useState(false);

  const [dateFilter, setDateFilter] = useState(() =>
    loadSavedJson(DATE_RANGE_KEY, { preset: 'all', startDate: '', endDate: '' })
  );

  const [syncing, setSyncing] = useState(false);
  const [syncBanner, setSyncBanner] = useState(null);
  const [oauthNotice, setOauthNotice] = useState('');

  // Persist date filter
  useEffect(() => {
    try {
      localStorage.setItem(DATE_RANGE_KEY, JSON.stringify(dateFilter));
    } catch {
      // ignore storage errors
    }
  }, [dateFilter]);

  // Handle /oauth/exness/callback cleanly (passes code, state, and redirect_uri to backend)
  useEffect(() => {
    if (window.location.pathname === '/oauth/exness/callback') {
      const params = new URLSearchParams(window.location.search);
      const code = params.get('code');
      const state = params.get('state');
      const err = params.get('error');
      const redirectUri = `${window.location.origin}/oauth/exness/callback`;
      if (err) {
        setOauthNotice(`Exness OAuth returned an error: ${err}`);
      } else if (code) {
        authFetch('/api/brokers/exness/oauth/callback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, state, redirect_uri: redirectUri }),
        })
          .then((r) => r.json())
          .then((data) => {
            if (data.ok && data.account) {
              setOauthNotice(
                `Connected "${data.account.nickname}" via Exness OAuth Partner.`
              );
              loadAccounts(data.account.id, false);
            } else {
              setOauthNotice(
                data.error || 'Exness OAuth callback could not complete token exchange.'
              );
            }
          })
          .catch(() => {
            setOauthNotice('Could not complete OAuth callback.');
          });
      }
      window.history.replaceState({}, '', '/');
      setActivePage('connections');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const checkHealth = useCallback(async () => {
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      setBackendHealth({ ok: Boolean(res.ok && data.ok), checked: true });
    } catch {
      setBackendHealth({ ok: false, checked: true });
    }
  }, []);

  const loadAccountDetails = useCallback(
    async (accountId) => {
      if (!accountId || !session?.token) {
        setActiveTrades([]);
        setActivePositions([]);
        return;
      }
      try {
        const res = await authFetch(`/api/accounts/${accountId}`);
        if (!res.ok) {
          setActiveTrades([]);
          setActivePositions([]);
          return;
        }
        const data = await res.json();
        setActiveTrades(Array.isArray(data.trades) ? data.trades : []);
        setActivePositions(Array.isArray(data.positions) ? data.positions : []);
      } catch {
        setActiveTrades([]);
        setActivePositions([]);
      }
    },
    [authFetch, session?.token]
  );

  const loadAccounts = useCallback(
    async (preferredAccountId = undefined, autoNavigate = false) => {
      if (!session?.token) return [];
      try {
        const res = await authFetch('/api/accounts');
        if (!res.ok) return [];
        const data = await res.json();
        const list = Array.isArray(data.accounts) ? data.accounts : [];
        setAccounts(list);

        let nextId = preferredAccountId !== undefined ? preferredAccountId : activeAccountId;
        if (nextId && !list.some((a) => a.id === nextId)) {
          nextId = list[0]?.id || '';
        }
        if (!nextId && list.length > 0) {
          nextId = list[0].id;
        }

        setActiveAccountId(nextId);
        if (nextId) {
          localStorage.setItem(ACTIVE_ACCOUNT_KEY, nextId);
          await loadAccountDetails(nextId);
          if (autoNavigate) setActivePage('dashboard');
        } else {
          localStorage.removeItem(ACTIVE_ACCOUNT_KEY);
          setActiveTrades([]);
          setActivePositions([]);
          if (autoNavigate) setActivePage('connections');
        }
        return list;
      } catch {
        return [];
      }
    },
    [activeAccountId, authFetch, loadAccountDetails, session?.token]
  );

  // Initial load when authenticated
  useEffect(() => {
    if (!session?.token) return;
    checkHealth();
    loadAccounts(undefined, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.token]);

  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === activeAccountId) || null,
    [accounts, activeAccountId]
  );

  const filteredTrades = useMemo(
    () => filterTradesByDateRange(activeTrades, dateFilter),
    [activeTrades, dateFilter]
  );

  const handleLoginSuccess = (sessionObj) => {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(sessionObj));
    setSession(sessionObj);
  };

  const handleLogout = async () => {
    try {
      await authFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error on logout
    }
    localStorage.removeItem(AUTH_STORAGE_KEY);
    setSession(null);
    setAccounts([]);
    setActiveTrades([]);
    setActivePositions([]);
    setAccountDropdownOpen(false);
    setSyncBanner(null);
  };

  const handleSelectAccount = async (id, goToDashboard = false) => {
    setActiveAccountId(id);
    localStorage.setItem(ACTIVE_ACCOUNT_KEY, id);
    setAccountDropdownOpen(false);
    await loadAccountDetails(id);
    if (goToDashboard) setActivePage('dashboard');
  };

  const handleManualResync = async () => {
    if (!activeAccount || syncing) return;
    setSyncing(true);
    setSyncBanner(null);
    try {
      const res = await authFetch(`/api/accounts/${activeAccount.id}/sync`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setSyncBanner({
          type: 'error',
          message: data.error || 'Resync failed.',
        });
      } else {
        setSyncBanner({
          type: 'success',
          message: `Synced ${activeAccount.nickname} (${data.trades?.length || 0} closed trades, ${data.positions?.length || 0} open positions).`,
        });
        await loadAccounts(activeAccount.id, false);
      }
    } catch (err) {
      setSyncBanner({
        type: 'error',
        message: err.message || 'Network error during resync.',
      });
    } finally {
      setSyncing(false);
    }
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-xs text-slate-500">
        Verifying session...
      </div>
    );
  }

  if (!session?.token) {
    return <LoginPage onLoginSuccess={handleLoginSuccess} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 flex text-slate-900">
      {/* Persistent Collapsible Left Sidebar */}
      <aside
        className={`${
          sidebarCollapsed ? 'w-18' : 'w-60'
        } bg-white border-r border-slate-200/80 flex flex-col shrink-0 transition-all duration-200 sticky top-0 h-screen`}
      >
        {/* Sidebar Brand */}
        <div className="h-16 px-4 border-b border-slate-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-violet-600 text-white flex items-center justify-center shrink-0 shadow-sm shadow-violet-200">
              <TrendingUp className="w-5 h-5" />
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 truncate">Sahil Trading</p>
                <p className="text-[11px] text-slate-400 truncate">Journal Platform</p>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((prev) => !prev)}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Nav Links */}
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActivePage(item.id)}
                title={sidebarCollapsed ? item.label : undefined}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition cursor-pointer ${
                  isActive
                    ? 'bg-violet-50 text-violet-700 border border-violet-200/70'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? 'text-violet-600' : 'text-slate-400'
                  }`}
                />
                {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}
        </nav>

        {/* User Info + Logout */}
        <div className="p-3 border-t border-slate-100">
          {!sidebarCollapsed && (
            <div className="px-3 py-2 mb-1">
              <p className="text-xs font-semibold text-slate-800 truncate">
                {session.user?.full_name || 'Trader'}
              </p>
              <p className="text-[11px] text-slate-400 truncate">
                {session.user?.phone_e164 || ''}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={handleLogout}
            title="Log out"
            className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span>Log out</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Sticky Global Top Bar */}
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200/80 px-6 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Account Switcher Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setAccountDropdownOpen((prev) => !prev)}
                className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:border-violet-300 text-xs font-medium text-slate-800 transition cursor-pointer"
              >
                {activeAccount ? (
                  <>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                        activeAccount.environment === 'Real'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {activeAccount.environment}
                    </span>
                    <span className="font-semibold text-slate-900">{activeAccount.nickname}</span>
                    <span className="text-slate-400">#{activeAccount.account_number}</span>
                    <span className="hidden sm:inline text-slate-600 font-semibold">
                      {formatCurrency(activeAccount.equity, activeAccount.currency)}
                    </span>
                  </>
                ) : (
                  <span className="text-slate-500">No account selected</span>
                )}
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {accountDropdownOpen && (
                <div className="absolute left-0 mt-2 w-72 rounded-2xl bg-white border border-slate-200 shadow-lg py-2 z-30">
                  {accounts.length === 0 ? (
                    <p className="px-4 py-2 text-xs text-slate-500">No connected accounts yet.</p>
                  ) : (
                    <div className="max-h-64 overflow-y-auto">
                      {accounts.map((acc) => (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => handleSelectAccount(acc.id, false)}
                          className={`w-full text-left px-4 py-2.5 hover:bg-slate-50 flex items-center justify-between gap-2 transition cursor-pointer ${
                            acc.id === activeAccountId ? 'bg-violet-50/60' : ''
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {acc.nickname}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              #{acc.account_number} • {acc.environment}
                            </p>
                          </div>
                          <span className="text-xs font-semibold text-slate-700 shrink-0">
                            {formatCurrency(acc.equity, acc.currency)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="border-t border-slate-100 mt-1 pt-1 px-2">
                    <button
                      type="button"
                      onClick={() => {
                        setAccountDropdownOpen(false);
                        setActivePage('connections');
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold text-violet-600 hover:bg-violet-50 transition cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Connect Exness account
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Right Controls: Date Range Filter + Sync Status & Manual Resync */}
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Global Date Range Filter */}
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Global date range filter"
                  value={dateFilter.preset}
                  onChange={(e) =>
                    setDateFilter((prev) => ({ ...prev, preset: e.target.value }))
                  }
                  className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-violet-400"
                >
                  {DATE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>

                {dateFilter.preset === 'custom' && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="date"
                      value={dateFilter.startDate}
                      onChange={(e) =>
                        setDateFilter((prev) => ({ ...prev, startDate: e.target.value }))
                      }
                      className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-700"
                    />
                    <span className="text-xs text-slate-400">to</span>
                    <input
                      type="date"
                      value={dateFilter.endDate}
                      onChange={(e) =>
                        setDateFilter((prev) => ({ ...prev, endDate: e.target.value }))
                      }
                      className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-700"
                    />
                  </div>
                )}
              </div>

              {/* Last synced + Manual Resync */}
              <div className="flex items-center gap-2 pl-2 border-l border-slate-200">
                <span className="hidden md:inline text-[11px] text-slate-500">
                  Last synced:{' '}
                  <strong className="font-medium text-slate-700">
                    {activeAccount?.last_synced_at
                      ? formatDateTime(activeAccount.last_synced_at)
                      : 'Never'}
                  </strong>
                </span>
                <button
                  type="button"
                  disabled={!activeAccount || syncing}
                  onClick={handleManualResync}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-semibold shadow-sm shadow-violet-200 transition cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  {syncing ? 'Syncing...' : 'Resync'}
                </button>
              </div>
            </div>
          </div>

          {syncBanner && (
            <div
              className={`mt-2.5 rounded-xl px-3.5 py-2 text-xs flex items-center justify-between gap-2 ${
                syncBanner.type === 'success'
                  ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border border-rose-200 text-rose-800'
              }`}
            >
              <div className="flex items-center gap-2">
                {syncBanner.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span>{syncBanner.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setSyncBanner(null)}
                className="text-[11px] font-semibold underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}
        </header>

        {/* Page Body */}
        <main className="flex-1 p-6 max-w-7xl w-full mx-auto">
          {activePage === 'connections' && (
            <BrokerConnectionsPage
              accounts={accounts}
              activeAccountId={activeAccountId}
              backendHealth={backendHealth}
              onCheckHealth={checkHealth}
              onSelectAccountAndGoDashboard={(id) => handleSelectAccount(id, true)}
              onAccountsChanged={(newId) => loadAccounts(newId, false)}
              oauthNotice={oauthNotice}
              authFetch={authFetch}
            />
          )}

          {activePage === 'dashboard' && (
            <DashboardPage
              activeAccount={activeAccount}
              trades={filteredTrades}
              positions={activePositions}
              onNavigate={setActivePage}
            />
          )}

          {activePage === 'calendar' && (
            <CalendarPage
              activeAccount={activeAccount}
              trades={activeTrades}
              onNavigate={setActivePage}
            />
          )}

          {activePage === 'tradelog' && (
            <TradeLogPage
              accounts={accounts}
              activeAccount={activeAccount}
              onSelectAccount={(id) => handleSelectAccount(id, false)}
              trades={filteredTrades}
              positions={activePositions}
              onNavigate={setActivePage}
            />
          )}

          {activePage === 'reports' && (
            <ReportsPage
              activeAccount={activeAccount}
              trades={filteredTrades}
              onNavigate={setActivePage}
            />
          )}
        </main>
      </div>
    </div>
  );
}
