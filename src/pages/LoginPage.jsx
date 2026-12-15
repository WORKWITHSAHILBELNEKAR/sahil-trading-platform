import React, { useState, useEffect } from 'react';
import {
  Eye,
  EyeOff,
  Lock,
  Phone,
  User,
  Send,
  KeyRound,
  ArrowLeft,
  CheckCircle2,
  TrendingUp,
  ExternalLink,
  AlertCircle,
} from 'lucide-react';

const COUNTRY_CODES = [
  { code: '+91', label: 'IN +91' },
  { code: '+1', label: 'US/CA +1' },
  { code: '+44', label: 'UK +44' },
  { code: '+971', label: 'UAE +971' },
  { code: '+65', label: 'SG +65' },
  { code: '+61', label: 'AU +61' },
  { code: '+49', label: 'DE +49' },
  { code: '+33', label: 'FR +33' },
  { code: '+60', label: 'MY +60' },
  { code: '+62', label: 'ID +62' },
  { code: '+234', label: 'NG +234' },
  { code: '+27', label: 'ZA +27' },
  { code: '+92', label: 'PK +92' },
  { code: '+880', label: 'BD +880' },
  { code: '+977', label: 'NP +977' },
];

export default function LoginPage({ onLoginSuccess }) {
  // 'login' | 'signup' | 'forgot'
  const [mode, setMode] = useState('login');
  const [loginMethod, setLoginMethod] = useState('password'); // 'password' | 'otp'

  // Shared phone inputs
  const [countryCode, setCountryCode] = useState('+91');
  const [phone, setPhone] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Telegram Bot config from backend
  const [tgConfig, setTgConfig] = useState({
    loaded: false,
    telegramConfigured: false,
    botUsername: '',
  });

  // Status / feedback
  const [sendingOtp, setSendingOtp] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [otpSentMsg, setOtpSentMsg] = useState('');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  useEffect(() => {
    fetch('/api/auth/config')
      .then((r) => r.json())
      .then((d) => {
        setTgConfig({
          loaded: true,
          telegramConfigured: Boolean(d.telegramConfigured),
          botUsername: d.botUsername || '',
        });
      })
      .catch(() => {
        setTgConfig({ loaded: true, telegramConfigured: false, botUsername: '' });
      });
  }, []);

  const cleanDigits = `${countryCode.replace(/[^0-9]/g, '')}${phone.replace(/[^0-9]/g, '')}`;
  const botDeepLink = tgConfig.botUsername
    ? `https://t.me/${tgConfig.botUsername}?start=phone_${cleanDigits}`
    : '';

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setError('');
    setSuccessMsg('');
    setOtpSentMsg('');
    setOtp('');
  };

  const handleSendOtp = async (purpose) => {
    setError('');
    setSuccessMsg('');
    setOtpSentMsg('');

    const phoneDigits = phone.replace(/[^0-9]/g, '');
    if (phoneDigits.length < 6) {
      setError('Please enter your phone number first.');
      return;
    }

    setSendingOtp(true);
    try {
      const res = await fetch('/api/auth/otp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ countryCode, phone: phoneDigits, purpose }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error || 'Could not send OTP to Telegram.');
        return;
      }
      setOtpSentMsg(
        data.message || '6-digit OTP has been sent to your Telegram. Check Telegram and enter it below.'
      );
    } catch (err) {
      setError(err.message || 'Network error while sending OTP.');
    } finally {
      setSendingOtp(false);
    }
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          countryCode,
          phone: phone.replace(/[^0-9]/g, ''),
          method: loginMethod,
          password: loginMethod === 'password' ? password : '',
          otp: loginMethod === 'otp' ? otp.trim() : '',
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error || 'Invalid credentials.');
        return;
      }
      onLoginSuccess({ token: data.token, user: data.user });
    } catch (err) {
      setError(err.message || 'Login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignupSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: fullName.trim(),
          countryCode,
          phone: phone.replace(/[^0-9]/g, ''),
          password,
          otp: otp.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error || 'Could not create account.');
        return;
      }
      onLoginSuccess({ token: data.token, user: data.user });
    } catch (err) {
      setError(err.message || 'Signup failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setSubmitting(true);

    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          countryCode,
          phone: phone.replace(/[^0-9]/g, ''),
          otp: otp.trim(),
          newPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error || 'Password reset failed.');
        return;
      }
      setSuccessMsg(data.message || 'Password updated! You can now sign in.');
      setOtp('');
      setNewPassword('');
    } catch (err) {
      setError(err.message || 'Password reset failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderPhoneInput = () => (
    <div>
      <label className="block text-xs font-medium text-slate-700 mb-1.5">
        Phone Number (with Country Code)
      </label>
      <div className="flex gap-2">
        <select
          aria-label="Country code"
          value={countryCode}
          onChange={(e) => setCountryCode(e.target.value)}
          className="w-28 px-2.5 py-2.5 text-sm rounded-xl border border-slate-200 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
        >
          {COUNTRY_CODES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.label}
            </option>
          ))}
        </select>
        <div className="relative flex-1">
          <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="tel"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/[^0-9\s-]/g, ''))}
            placeholder="9876543210"
            className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl border border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-400"
          />
        </div>
      </div>
    </div>
  );

  const renderTelegramOtpNotice = (purpose, showBotLinkStep = false) => (
    <div className="rounded-xl bg-sky-50 border border-sky-200 p-3.5 space-y-2.5 text-xs text-sky-900">
      <div className="flex items-start gap-2">
        <Send className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-sky-950">
            OTP will be delivered through Telegram
          </p>
          <p className="text-sky-800 mt-0.5 leading-relaxed">
            Your 6-digit verification OTP is sent instantly via our free Telegram Bot
            {tgConfig.botUsername ? (
              <>
                {' '}
                (<span className="font-mono font-semibold">@{tgConfig.botUsername}</span>)
              </>
            ) : null}
            .
          </p>
        </div>
      </div>

      {!tgConfig.telegramConfigured && tgConfig.loaded && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-2 text-[11px] text-amber-800 flex items-start gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
          <span>
            Server admin: Set <code>TELEGRAM_BOT_TOKEN</code> and{' '}
            <code>TELEGRAM_BOT_USERNAME</code> in Render Environment Variables to activate live
            Telegram OTP delivery.
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {showBotLinkStep && tgConfig.telegramConfigured && (
          <a
            href={phone.replace(/[^0-9]/g, '').length >= 6 ? botDeepLink : '#'}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              if (phone.replace(/[^0-9]/g, '').length < 6) {
                e.preventDefault();
                setError('Enter your phone number above first, then click Open Telegram Bot.');
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold transition"
          >
            1. Open Telegram Bot & Press Start
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}

        <button
          type="button"
          disabled={sendingOtp || !tgConfig.telegramConfigured}
          onClick={() => handleSendOtp(purpose)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white font-semibold transition cursor-pointer"
        >
          <Send className="w-3.5 h-3.5" />
          {sendingOtp
            ? 'Sending to Telegram...'
            : showBotLinkStep
            ? '2. Send OTP via Telegram'
            : 'Send OTP via Telegram'}
        </button>
      </div>

      {otpSentMsg && (
        <p className="text-emerald-700 font-medium flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          {otpSentMsg}
        </p>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        {/* Brand Header */}
        <div className="flex flex-col items-center mb-7">
          <div className="w-12 h-12 rounded-2xl bg-violet-600 text-white flex items-center justify-center shadow-lg shadow-violet-200 mb-3">
            <TrendingUp className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            Sahil Trading Platform
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Personal Exness Trading Journal & Performance Analytics
          </p>
        </div>

        <div className="bg-white rounded-2xl shadow-sm border border-slate-200/80 p-7">
          {/* Top Tabs for Sign In / Create Account */}
          {mode !== 'forgot' && (
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 mb-6">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`py-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  mode === 'login'
                    ? 'bg-white text-violet-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className={`py-2 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  mode === 'signup'
                    ? 'bg-white text-violet-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Create Account
              </button>
            </div>
          )}

          {/* SIGN IN */}
          {mode === 'login' && (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              {renderPhoneInput()}

              {/* Toggle Password vs Telegram OTP login */}
              <div className="flex items-center justify-between text-xs">
                <div className="inline-flex items-center gap-1.5 bg-slate-100 p-0.5 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMethod('password');
                      setError('');
                    }}
                    className={`px-2.5 py-1 rounded-md font-semibold transition cursor-pointer ${
                      loginMethod === 'password'
                        ? 'bg-white text-violet-700 shadow-xs'
                        : 'text-slate-500'
                    }`}
                  >
                    Password
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMethod('otp');
                      setError('');
                    }}
                    className={`px-2.5 py-1 rounded-md font-semibold transition cursor-pointer ${
                      loginMethod === 'otp'
                        ? 'bg-white text-violet-700 shadow-xs'
                        : 'text-slate-500'
                    }`}
                  >
                    Telegram OTP
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => switchMode('forgot')}
                  className="font-medium text-violet-600 hover:text-violet-700 cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>

              {loginMethod === 'password' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full pl-10 pr-10 py-2.5 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {renderTelegramOtpNotice('login', false)}
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      6-Digit Telegram OTP
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        value={otp}
                        onChange={(e) => setOtp(e.target.value.replace(/[^0-9]/g, ''))}
                        placeholder="Enter 6-digit OTP from Telegram"
                        className="w-full pl-10 pr-3.5 py-2.5 text-sm font-mono tracking-widest rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400"
                      />
                    </div>
                  </div>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-700"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-60 text-white text-sm font-semibold shadow-sm shadow-violet-200 transition cursor-pointer"
              >
                {submitting ? 'Signing In...' : 'Sign In'}
              </button>
            </form>
          )}

          {/* CREATE ACCOUNT */}
          {mode === 'signup' && (
            <form onSubmit={handleSignupSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Full Name</label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Sahil Belnekar"
                    className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400"
                  />
                </div>
              </div>

              {renderPhoneInput()}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Create Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="w-full pl-10 pr-10 py-2.5 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {renderTelegramOtpNotice('signup', true)}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  6-Digit Telegram OTP
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="Enter 6-digit OTP from Telegram"
                    className="w-full pl-10 pr-3.5 py-2.5 text-sm font-mono tracking-widest rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400"
                  />
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-700"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-60 text-white text-sm font-semibold shadow-sm shadow-violet-200 transition cursor-pointer"
              >
                {submitting ? 'Creating Account...' : 'Verify Telegram OTP & Create Account'}
              </button>
            </form>
          )}

          {/* FORGOT PASSWORD */}
          {mode === 'forgot' && (
            <form onSubmit={handleResetSubmit} className="space-y-4">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Sign In
              </button>

              <div>
                <h2 className="text-lg font-semibold text-slate-900">Reset Password via Telegram OTP</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Verify your phone number using a 6-digit OTP delivered in Telegram.
                </p>
              </div>

              {renderPhoneInput()}
              {renderTelegramOtpNotice('reset', false)}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  6-Digit Telegram OTP
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="Enter 6-digit OTP from Telegram"
                  className="w-full px-3.5 py-2.5 text-sm font-mono tracking-widest rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  New Password
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-violet-400"
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-700"
                >
                  {error}
                </div>
              )}

              {successMsg && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-medium text-emerald-700 flex items-center justify-between gap-2">
                  <span>{successMsg}</span>
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="font-semibold underline cursor-pointer shrink-0"
                  >
                    Sign In
                  </button>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-60 text-white text-sm font-semibold shadow-sm shadow-violet-200 transition cursor-pointer"
              >
                {submitting ? 'Updating Password...' : 'Verify OTP & Update Password'}
              </button>
            </form>
          )}
        </div>

        <p className="text-center text-xs text-slate-400 mt-6">
          Free Telegram OTP verification • AES-256-GCM encrypted credentials • Permanent PostgreSQL storage
        </p>
      </div>
    </div>
  );
}
