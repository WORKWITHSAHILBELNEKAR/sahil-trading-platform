import React, { useState, useRef, useEffect } from 'react';
import {
  KeyRound,
  Upload,
  Link2,
  ShieldCheck,
  RefreshCw,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Eye,
  EyeOff,
  Trash2,
  ArrowRight,
  Copy,
  Check,
  Server,
  FileSpreadsheet,
  ChevronDown,
  ChevronUp,
  Plus,
} from 'lucide-react';
import { formatCurrency, formatSignedCurrency, formatDateTime, pnlColorClass } from '../utils/format.js';
import { parseStatement } from '../utils/statementParser.js';

const SIGNED_HEADERS = [
  { name: 'EXN-API-KEY', desc: 'Your public Exness API key (exnsk-...)' },
  { name: 'EXN-IDEMPOTENCY-KEY', desc: 'Empty string "" for read-only GET requests' },
  { name: 'EXN-TIMESTAMP', desc: 'Unix timestamp in milliseconds' },
  { name: 'EXN-SIGN-VERSION', desc: 'Fixed value "1" for Exness API v1' },
  { name: 'EXN-DATA', desc: 'Base64url JSON payload (api_key, method, path, body_hash)' },
  { name: 'EXN-SIGN', desc: 'Ed25519 signature over EXN-DATA UTF-8 bytes (base64url)' },
];

export default function BrokerConnectionsPage({
  accounts,
  activeAccountId,
  backendHealth,
  onCheckHealth,
  onSelectAccountAndGoDashboard,
  onAccountsChanged,
  oauthNotice,
  authFetch = fetch,
}) {
  const [activeTab, setActiveTab] = useState('api_key'); // 'api_key' | 'import' | 'oauth'

  // Tab 1: Exness API Key & Secret form state
  const [nickname, setNickname] = useState('');
  const [environment, setEnvironment] = useState('Real');
  const [accountNumber, setAccountNumber] = useState('');
  const [apiHost, setApiHost] = useState('https://api.exness.com');
  const [serverName, setServerName] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState('');
  const [connectHint, setConnectHint] = useState('');
  const [connectSuccess, setConnectSuccess] = useState('');
  const [diagnostics, setDiagnostics] = useState([]);

  // Tab 2: Import CSV / HTML / JSON state
  const [importAccountId, setImportAccountId] = useState(activeAccountId || 'new');
  const [newImportNickname, setNewImportNickname] = useState('');
  const [newImportNumber, setNewImportNumber] = useState('');
  const [newImportEnv, setNewImportEnv] = useState('Real');
  const [dragActive, setDragActive] = useState(false);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pastedText, setPastedText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const [importResult, setImportResult] = useState(null);
  const fileInputRef = useRef(null);

  // Tab 3: OAuth Partner state
  const [copiedUri, setCopiedUri] = useState(false);
  const [oauthStatus, setOauthStatus] = useState(oauthNotice || '');
  const [oauthLoading, setOauthLoading] = useState(false);
  const [oauthServerConfig, setOauthServerConfig] = useState({ checked: false, configured: false });

  useEffect(() => {
    if (oauthNotice) {
      setOauthStatus(oauthNotice);
      setActiveTab('oauth');
    }
  }, [oauthNotice]);

  useEffect(() => {
    authFetch('/api/brokers/exness/oauth/status')
      .then((r) => r.json())
      .then((d) => setOauthServerConfig({ checked: true, configured: Boolean(d.configured) }))
      .catch(() => setOauthServerConfig({ checked: true, configured: false }));
  }, [authFetch]);

  // Delete confirmation state
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const redirectUri = `${window.location.origin}/oauth/exness/callback`;

  const handleApiKeyConnect = async (e) => {
    e.preventDefault();
    setConnecting(true);
    setConnectError('');
    setConnectHint('');
    setConnectSuccess('');
    setDiagnostics([]);

    try {
      const res = await authFetch('/api/brokers/exness/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nickname: nickname.trim(),
          environment,
          accountNumber: accountNumber.trim(),
          apiHost: apiHost.trim() || 'https://api.exness.com',
          server: serverName.trim(),
          apiKey: apiKey.trim(),
          apiSecret: apiSecret.trim(),
        }),
      });
      const data = await res.json();
      if (Array.isArray(data.diagnostics)) {
        setDiagnostics(data.diagnostics);
      }
      if (!res.ok || !data.ok) {
        setConnectError(data.error || `Connection failed (HTTP ${res.status})`);
        setConnectHint(data.hint || '');
        return;
      }

      setConnectSuccess(
        `Connected "${data.account.nickname}" (#${data.account.account_number}) with ${data.trades?.length || 0} closed trades and ${data.positions?.length || 0} open positions.`
      );
      setNickname('');
      setAccountNumber('');
      setServerName('');
      setApiKey('');
      setApiSecret('');
      await onAccountsChanged(data.account.id);
    } catch (err) {
      setConnectError(err.message || 'Network error contacting backend API.');
    } finally {
      setConnecting(false);
    }
  };

  const uploadParsedTrades = async (parsedTrades, formatLabel) => {
    setImportError('');
    setImportResult(null);

    if (!parsedTrades || parsedTrades.length === 0) {
      setImportError(
        'No closed trades were found in this file/text. Make sure it contains Symbol, Type (Buy/Sell), Time, and Profit columns (non-trade balance/deposit rows are automatically ignored).'
      );
      return;
    }

    setImporting(true);
    try {
      let targetAccountId = importAccountId;
      const accountExists = accounts.some((a) => a.id === targetAccountId);

      if (!targetAccountId || targetAccountId === 'new' || !accountExists) {
        const autoNickname =
          newImportNickname.trim() || `Exness ${newImportEnv} (Imported)`;
        const createRes = await authFetch('/api/accounts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nickname: autoNickname,
            accountNumber: newImportNumber.trim() || 'IMPORT',
            environment: newImportEnv,
            server: 'Statement Import',
          }),
        });
        const createData = await createRes.json();
        if (!createRes.ok || !createData.ok) {
          throw new Error(createData.error || 'Could not create target account');
        }
        targetAccountId = createData.account.id;
        setImportAccountId(targetAccountId);
      }

      const impRes = await authFetch(`/api/accounts/${targetAccountId}/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trades: parsedTrades }),
      });
      const impData = await impRes.json();
      if (!impRes.ok || !impData.ok) {
        throw new Error(impData.error || 'Failed to save imported trades');
      }

      setImportResult({
        accountId: targetAccountId,
        accountName: impData.account?.nickname || 'Account',
        importedCount: impData.importedCount,
        importedNetPnl: impData.importedNetPnl,
        format: formatLabel,
      });
      setPastedText('');
      setNewImportNickname('');
      setNewImportNumber('');
      await onAccountsChanged(targetAccountId);
    } catch (err) {
      setImportError(err.message || 'Import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleFileImport = async (file) => {
    if (!file) return;
    setImportError('');
    setImportResult(null);
    try {
      const buffer = await file.arrayBuffer();
      const { format, trades } = parseStatement(buffer, file.name);
      await uploadParsedTrades(trades, format);
    } catch (err) {
      setImportError(`Failed to parse "${file.name}": ${err.message}`);
    }
  };

  const handlePasteImport = async () => {
    if (!pastedText.trim()) {
      setImportError('Paste CSV, TSV, HTML, or JSON trade history first.');
      return;
    }
    const { format, trades } = parseStatement(pastedText, '');
    await uploadParsedTrades(trades, format);
  };

  const handleDeleteAccount = async (id) => {
    setDeletingId(id);
    try {
      const res = await authFetch(`/api/accounts/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setConfirmDeleteId(null);
        await onAccountsChanged(null);
      }
    } finally {
      setDeletingId(null);
    }
  };

  const handleCopyRedirectUri = async () => {
    try {
      await navigator.clipboard.writeText(redirectUri);
      setCopiedUri(true);
      setTimeout(() => setCopiedUri(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleOAuthConnect = async () => {
    setOauthLoading(true);
    setOauthStatus('');
    try {
      const res = await authFetch(
        `/api/brokers/exness/oauth/authorize?redirect_uri=${encodeURIComponent(redirectUri)}`
      );
      const data = await res.json();
      if (!data.configured) {
        setOauthStatus(
          data.message ||
            'Exness OAuth Partner credentials are not configured. Use Tab 1 (API Key & Secret) for instant personal access.'
        );
      } else if (data.authorizeUrl) {
        window.location.href = data.authorizeUrl;
      }
    } catch (err) {
      setOauthStatus(err.message || 'Could not check OAuth configuration.');
    } finally {
      setOauthLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + Live Backend Health Badge */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Broker Connections</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Connect Exness accounts via official read-only API keys or import real MT5/Exness trade statements.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium border ${
              backendHealth.ok
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-rose-50 text-rose-700 border-rose-200'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                backendHealth.ok ? 'bg-emerald-500' : 'bg-rose-500'
              }`}
            />
            {backendHealth.ok ? 'Backend API Connected' : 'Backend API Unreachable'}
          </div>
          <button
            type="button"
            onClick={onCheckHealth}
            title="Recheck backend health"
            className="p-2 rounded-xl border border-slate-200 bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 transition cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* My Connected Accounts Section */}
      <section className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">My Connected Accounts</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Click any account card to activate it and open its performance Dashboard.
            </p>
          </div>
          <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-violet-50 text-violet-700 border border-violet-100">
            {accounts.length} {accounts.length === 1 ? 'Account' : 'Accounts'}
          </span>
        </div>

        {accounts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 py-10 px-6 text-center">
            <Server className="w-8 h-8 text-slate-300 mx-auto mb-2.5" />
            <p className="text-sm font-medium text-slate-700">No connected accounts yet</p>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Connect your Exness Real or Demo account below using a read-only API key, or import an Exness CSV / MT5 HTML statement to get started.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {accounts.map((acc) => {
              const isActive = acc.id === activeAccountId;
              const isConfirming = confirmDeleteId === acc.id;
              return (
                <div
                  key={acc.id}
                  className={`rounded-xl border p-4 transition relative ${
                    isActive
                      ? 'border-violet-400 bg-violet-50/30 ring-1 ring-violet-200'
                      : 'border-slate-200 bg-white hover:border-violet-300 hover:shadow-sm'
                  }`}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectAccountAndGoDashboard(acc.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectAccountAndGoDashboard(acc.id);
                      }
                    }}
                    className="cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2 mb-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-semibold text-slate-900 truncate">
                            {acc.nickname}
                          </h3>
                          <span
                            className={`text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full ${
                              acc.environment === 'Real'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-amber-50 text-amber-700 border border-amber-200'
                            }`}
                          >
                            {acc.environment}
                          </span>
                          {isActive && (
                            <span className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-violet-100 text-violet-700">
                              Active
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          #{acc.account_number} {acc.server ? `• ${acc.server}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 py-2.5 border-y border-slate-100 text-xs">
                      <div>
                        <p className="text-slate-400 text-[11px]">Equity</p>
                        <p className="font-semibold text-slate-900 mt-0.5">
                          {formatCurrency(acc.equity, acc.currency)}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-400 text-[11px]">Balance</p>
                        <p className="font-semibold text-slate-900 mt-0.5">
                          {formatCurrency(acc.balance, acc.currency)}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-400 text-[11px]">Floating P&L</p>
                        <p className={`font-semibold mt-0.5 ${pnlColorClass(acc.floating_pnl)}`}>
                          {formatSignedCurrency(acc.floating_pnl, acc.currency)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between mt-3 text-[11px] text-slate-500">
                      <span>
                        {acc.closed_count ?? 0} closed • {acc.open_count ?? 0} open
                      </span>
                      <span className="inline-flex items-center gap-1 text-violet-600 font-medium">
                        Open Dashboard <ArrowRight className="w-3 h-3" />
                      </span>
                    </div>
                  </div>

                  {/* Delete / inline confirmation footer */}
                  <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between">
                    <span className="text-[11px] text-slate-400 truncate">
                      {acc.last_synced_at
                        ? `Synced ${formatDateTime(acc.last_synced_at)}`
                        : 'Never synced'}
                    </span>

                    {isConfirming ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={deletingId === acc.id}
                          onClick={() => handleDeleteAccount(acc.id)}
                          className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-medium cursor-pointer"
                        >
                          {deletingId === acc.id ? 'Removing...' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11px] font-medium cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(acc.id)}
                        title="Remove account"
                        className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-rose-600 transition cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Main Grid: Connect Exness Card (Left) + Security Spec Panel (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* Connect Exness Account Card (3 Tabs) */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="px-6 pt-6 pb-4 border-b border-slate-100">
            <h2 className="text-base font-semibold text-slate-900">Connect Exness Account</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Choose direct server-side API sync or instant statement import.
            </p>

            {/* 3 Tabs */}
            <div className="flex flex-wrap gap-2 mt-4">
              <button
                type="button"
                onClick={() => setActiveTab('api_key')}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                  activeTab === 'api_key'
                    ? 'bg-violet-600 text-white shadow-sm shadow-violet-200'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                API Key & Secret (Instant)
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('import')}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                  activeTab === 'import'
                    ? 'bg-violet-600 text-white shadow-sm shadow-violet-200'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                Import CSV / HTML History
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('oauth')}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                  activeTab === 'oauth'
                    ? 'bg-violet-600 text-white shadow-sm shadow-violet-200'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                <Link2 className="w-3.5 h-3.5" />
                OAuth Partner
              </button>
            </div>
          </div>

          <div className="p-6">
            {/* TAB 1: API Key & Secret */}
            {activeTab === 'api_key' && (
              <div className="space-y-5">
                <form onSubmit={handleApiKeyConnect} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Connection Nickname <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={nickname}
                        onChange={(e) => setNickname(e.target.value)}
                        placeholder="e.g., Exness Raw Spread Real"
                        className="w-full px-3.5 py-2 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Environment <span className="text-rose-500">*</span>
                      </label>
                      <select
                        value={environment}
                        onChange={(e) => setEnvironment(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-violet-400"
                      >
                        <option value="Real">Real</option>
                        <option value="Demo">Demo</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Exness Account ID / Login <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={accountNumber}
                        onChange={(e) => setAccountNumber(e.target.value)}
                        placeholder="e.g., 12345678"
                        className="w-full px-3.5 py-2 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Exness API Host
                      </label>
                      <input
                        type="text"
                        value={apiHost}
                        onChange={(e) => setApiHost(e.target.value)}
                        placeholder="https://api.exness.com"
                        className="w-full px-3.5 py-2 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Server (Optional)
                      </label>
                      <input
                        type="text"
                        value={serverName}
                        onChange={(e) => setServerName(e.target.value)}
                        placeholder="e.g., Exness-MT5Real7"
                        className="w-full px-3.5 py-2 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Exness API Key <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder="exnsk-..."
                      className="w-full px-3.5 py-2 text-sm font-mono rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-medium text-slate-700">
                        Exness API Secret / Ed25519 Private Key <span className="text-rose-500">*</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowSecret((prev) => !prev)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-violet-600 hover:text-violet-700 cursor-pointer"
                      >
                        {showSecret ? (
                          <>
                            <EyeOff className="w-3.5 h-3.5" /> Hide key
                          </>
                        ) : (
                          <>
                            <Eye className="w-3.5 h-3.5" /> Show key
                          </>
                        )}
                      </button>
                    </div>
                    <textarea
                      required
                      rows={4}
                      value={apiSecret}
                      onChange={(e) => setApiSecret(e.target.value)}
                      placeholder="-----BEGIN PRIVATE KEY-----&#10;...&#10;-----END PRIVATE KEY----- (or base64 / hex Ed25519 seed)"
                      className={`w-full px-3.5 py-2.5 text-xs font-mono rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400 resize-y ${
                        showSecret ? '' : 'secret-masked'
                      }`}
                    />
                    <p className="text-[11px] text-slate-400 mt-1">
                      Supports multiline PKCS#8 PEM, 48-byte DER base64, and 32-byte Ed25519 seed. Encrypted at rest with AES-256-GCM and never returned to the browser.
                    </p>
                  </div>

                  {connectError && (
                    <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-800 space-y-1">
                      <div className="flex items-center gap-2 font-semibold">
                        <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                        <span>{connectError}</span>
                      </div>
                      {connectHint && <p className="text-rose-700 pl-6">{connectHint}</p>}
                    </div>
                  )}

                  {connectSuccess && (
                    <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs text-emerald-800 flex items-center gap-2 font-medium">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>{connectSuccess}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={connecting}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-60 text-white text-sm font-semibold shadow-sm shadow-violet-200 transition cursor-pointer"
                  >
                    {connecting ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        Connecting & Running Host Discovery...
                      </>
                    ) : (
                      <>
                        <KeyRound className="w-4 h-4" />
                        Connect Exness Account
                      </>
                    )}
                  </button>
                </form>

                {/* Exness API Endpoint Diagnostics Table */}
                {diagnostics.length > 0 && (
                  <div className="rounded-xl border border-slate-200 overflow-hidden">
                    <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-700">
                        Exness API Endpoint Diagnostics
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {diagnostics.filter((d) => d.ok).length}/{diagnostics.length} succeeded
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50/50 text-slate-500 border-b border-slate-100">
                          <tr>
                            <th className="py-2 px-3 font-medium">Step</th>
                            <th className="py-2 px-3 font-medium">Endpoint Path</th>
                            <th className="py-2 px-3 font-medium">Status</th>
                            <th className="py-2 px-3 font-medium">Detail / Hint</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {diagnostics.map((d, i) => (
                            <tr key={`${d.step}-${i}`} className="align-top">
                              <td className="py-2 px-3 font-medium text-slate-800 whitespace-nowrap">
                                {d.step}
                              </td>
                              <td className="py-2 px-3 font-mono text-[11px] text-slate-600">
                                {d.path}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                                    d.ok
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : 'bg-rose-50 text-rose-700'
                                  }`}
                                >
                                  {d.ok ? 'OK' : 'FAIL'} {d.status || 'ERR'}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-slate-600">
                                <div>{d.detail}</div>
                                {d.hint && (
                                  <div className="text-[11px] text-amber-700 mt-0.5">
                                    Hint: {d.hint}
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: Import CSV / HTML / JSON History */}
            {activeTab === 'import' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Target Account
                    </label>
                    <select
                      value={importAccountId}
                      onChange={(e) => setImportAccountId(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-violet-400"
                    >
                      <option value="new">+ Create New Import Account</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.nickname} (#{acc.account_number} • {acc.environment})
                        </option>
                      ))}
                    </select>
                  </div>

                  {importAccountId === 'new' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Environment
                      </label>
                      <select
                        value={newImportEnv}
                        onChange={(e) => setNewImportEnv(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-violet-400"
                      >
                        <option value="Real">Real</option>
                        <option value="Demo">Demo</option>
                      </select>
                    </div>
                  )}
                </div>

                {importAccountId === 'new' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Account Nickname
                      </label>
                      <input
                        type="text"
                        value={newImportNickname}
                        onChange={(e) => setNewImportNickname(e.target.value)}
                        placeholder="e.g., Exness MT5 Real"
                        className="w-full px-3.5 py-2 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Account Number (Optional)
                      </label>
                      <input
                        type="text"
                        value={newImportNumber}
                        onChange={(e) => setNewImportNumber(e.target.value)}
                        placeholder="e.g., 8842109"
                        className="w-full px-3.5 py-2 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400"
                      />
                    </div>
                  </div>
                )}

                {/* Drag & Drop Upload Zone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) handleFileImport(file);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`rounded-2xl border-2 border-dashed p-8 text-center transition cursor-pointer ${
                    dragActive
                      ? 'border-violet-500 bg-violet-50/50'
                      : 'border-slate-200 hover:border-violet-300 bg-slate-50/50'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.html,.htm,.tsv,.json,.txt"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleFileImport(file);
                      e.target.value = '';
                    }}
                  />
                  <FileSpreadsheet className="w-9 h-9 text-violet-500 mx-auto mb-3" />
                  <p className="text-sm font-semibold text-slate-800">
                    {importing
                      ? 'Importing statement into SQLite...'
                      : 'Drop Exness CSV, MT5 HTML (UTF-16LE/UTF-8), TSV, or JSON here'}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    or click to browse files • Net profit is calculated as Profit + Commission + Swap
                  </p>
                </div>

                {/* Collapsible Paste CSV/TSV Box */}
                <div className="rounded-xl border border-slate-200 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowPasteBox((prev) => !prev)}
                    className="w-full px-4 py-2.5 bg-slate-50 flex items-center justify-between text-xs font-semibold text-slate-700 hover:bg-slate-100/70 transition cursor-pointer"
                  >
                    <span>Or paste CSV / TSV / HTML / JSON text directly</span>
                    {showPasteBox ? (
                      <ChevronUp className="w-4 h-4 text-slate-500" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-500" />
                    )}
                  </button>
                  {showPasteBox && (
                    <div className="p-4 space-y-3 bg-white">
                      <textarea
                        rows={6}
                        value={pastedText}
                        onChange={(e) => setPastedText(e.target.value)}
                        placeholder="Ticket,Symbol,Type,Volume,Open Time,Close Time,Open Price,Close Price,Commission,Swap,Profit&#10;1001,XAUUSD,Buy,0.50,2026-12-01 09:00:00,2026-12-01 10:15:00,2640.00,2652.00,-3.50,0,600.00"
                        className="w-full px-3 py-2 text-xs font-mono rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400"
                      />
                      <button
                        type="button"
                        disabled={importing}
                        onClick={handlePasteImport}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        {importing ? 'Importing...' : 'Parse & Import Pasted History'}
                      </button>
                    </div>
                  )}
                </div>

                {importError && (
                  <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-700 flex items-start gap-2">
                    <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{importError}</span>
                  </div>
                )}

                {importResult && (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                      <div className="text-xs">
                        <p className="font-semibold text-emerald-900">
                          Imported {importResult.importedCount} closed trades into{' '}
                          {importResult.accountName}
                        </p>
                        <p className="text-emerald-700 mt-0.5">
                          Imported Net P&L:{' '}
                          <span className="font-semibold">
                            {formatSignedCurrency(importResult.importedNetPnl)}
                          </span>{' '}
                          (Format: {importResult.format})
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSelectAccountAndGoDashboard(importResult.accountId)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                    >
                      View on Dashboard <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: OAuth Partner (Exness Connected Services) */}
            {activeTab === 'oauth' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-slate-700">
                    OAuth2 Partner Status (PKCE S256)
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                      oauthServerConfig.configured
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border-amber-200'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        oauthServerConfig.configured ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                    />
                    {oauthServerConfig.configured
                      ? 'Partner Credentials Configured — Ready'
                      : 'Partner Credentials Not Configured'}
                  </span>
                </div>

                <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Requires Approved Exness OAuth2 Partner Credentials</span>
                  </div>
                  <p className="text-amber-800 leading-relaxed">
                    Appearing under <strong>Exness Personal Area → Settings → API management → Connected services</strong> requires an Exness-approved OAuth2 partner app. Individual traders cannot self-register OAuth apps—use <strong>Tab 1 (API Key & Secret)</strong> for instant personal access.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    OAuth2 Redirect URI
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={redirectUri}
                      className="flex-1 px-3.5 py-2 text-xs font-mono rounded-xl border border-slate-200 bg-slate-50 text-slate-700"
                    />
                    <button
                      type="button"
                      onClick={handleCopyRedirectUri}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
                    >
                      {copiedUri ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" /> Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs">
                  <p className="font-semibold text-slate-700 mb-1.5">Required Server .env Variables</p>
                  <pre className="font-mono text-[11px] text-slate-600 overflow-x-auto">
{`EXNESS_OAUTH_CLIENT_ID=your_partner_client_id
EXNESS_OAUTH_CLIENT_SECRET=your_partner_client_secret`}
                  </pre>
                </div>

                {oauthStatus && (
                  <div className="rounded-xl bg-violet-50 border border-violet-200 p-3.5 text-xs text-violet-900 space-y-2">
                    <p>{oauthStatus}</p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('api_key')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      Switch to API Key & Secret (Tab 1) <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={oauthLoading}
                    onClick={handleOAuthConnect}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    {oauthLoading ? 'Checking OAuth Config...' : 'Authorize with Exness OAuth'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('api_key')}
                    className="text-xs font-medium text-violet-600 hover:text-violet-700 cursor-pointer"
                  >
                    Use Personal API Key instead →
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Panel: Exness API Security Spec */}
        <aside className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6 space-y-5">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-violet-50 text-violet-600 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Exness API Security Spec</h3>
              <p className="text-[11px] text-slate-500">Official v1 server-to-server signing</p>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-700">Required Read-Only Scopes</p>
            <div className="flex flex-wrap gap-1.5">
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-medium">
                Account monitoring
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-medium">
                Trade history
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              Never enable Trading or Withdrawal scopes. This platform never asks for your Exness website password.
            </p>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-700">6 Official Signed Headers</p>
            <div className="space-y-1.5">
              {SIGNED_HEADERS.map((h) => (
                <div
                  key={h.name}
                  className="rounded-lg bg-slate-50 border border-slate-100 px-2.5 py-1.5"
                >
                  <p className="font-mono text-[11px] font-semibold text-violet-700">{h.name}</p>
                  <p className="text-[11px] text-slate-500">{h.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
