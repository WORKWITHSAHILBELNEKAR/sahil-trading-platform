# Sahil Trading Platform

A production-ready Trading Journal & Analytics Platform built with **React (Vite) + Tailwind CSS v4 + Recharts** and **Node.js + Express + SQLite (`better-sqlite3`)**, engineered for official server-side **Exness API v1** integration (Ed25519 request signing + Host Discovery) and universal **CSV / MT5 HTML (UTF-16LE) / TSV / JSON** statement imports.

## Key Features
- **Zero Dummy Data**: Starts completely clean (`0` accounts, `0` trades, `0` open positions) with clean empty states (`—`).
- **Official Exness API v1 Integration**: Server-side Host Discovery, Account Configuration, Balance/Equity/Margin, Trade History, and Open Positions using all 6 signed headers (`EXN-API-KEY`, `EXN-IDEMPOTENCY-KEY`, `EXN-TIMESTAMP`, `EXN-SIGN-VERSION`, `EXN-DATA`, `EXN-SIGN`).
- **Encrypted Credentials at Rest**: API keys and Ed25519 private keys are encrypted using **AES-256-GCM** before storing in SQLite and are never sent back to the frontend.
- **Live Endpoint Diagnostics**: Transparent step-by-step HTTP status and Exness error code hints (`1000`, `1001`, `1002`).
- **Universal Statement Importer**: Drag-and-drop, file upload, or direct paste for Exness CSV, MT5 HTML (including UTF-16LE with BOM), TSV, and JSON.
- **Full Analytics Suite**: Dashboard (5 stat cards, Cumulative Daily Net P&L Area Chart, 6-axis Performance Radar, Recent Trades, Open Positions), Day-Wise P&L Calendar (Weekly Rollups, "Jump to Latest Trades", Day Detail Modal), Sortable/Filterable/Exportable Trade Log, and Reports (Symbol, Day of Week, Trading Session, Win vs. Loss).

## Local Development

```bash
npm install
npm run dev
```

- Frontend (Vite): `http://localhost:5173` (proxies `/api/*` to `http://127.0.0.1:4000`)
- Backend (Express): `http://127.0.0.1:4000`
- Default Workspace Login: `sahiltest@test.com` / `sahil@123`

## Automated Tests

```bash
npm test
```

Runs `tests/verify.mjs` covering AES-256-GCM encryption/decryption, Ed25519 Exness v1 signing (PEM, DER, and 32-byte seed), UTF-16LE MT5 HTML + Exness CSV parsing, and analytics math.

## Production Build & Local Production Run

```bash
npm run build
npm start
```

Serves both the compiled React frontend (`dist/`) and `/api/*` from `http://127.0.0.1:4000` (or `0.0.0.0:$PORT` when `PORT` is set).

## Deploying to Render.com (Free Tier)

This repository includes a ready-to-use `render.yaml` Blueprint (Singapore region, Node `20.18.0`, `npm install --include=dev && npm run build`, health check `/api/health`).

1. Push `sahil-trading-platform` to GitHub.
2. In Render, click **New + → Blueprint** and select your repository.
3. Render automatically provisions `ENCRYPTION_KEY`, builds the unified service, and starts `npm start`.
4. Note: Because Render Free Tier uses dynamic outbound IPs, do not restrict your Exness API key to a single static IP when running on Render.
