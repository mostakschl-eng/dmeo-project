# IVAC OTP & Appointment Automation

Automated Indian Visa Application Center (IVAC) appointment booking dashboard, Playwright browser automation, Android SMS OTP bridge, and standalone Windows Desktop app (`.exe`) with optional **Supabase** cloud database, PDF storage, and Realtime OTP sync.

---

## Project Structure

```text
ivac-otp-automotion/
├── apps/
│   ├── api/          # Fastify API, SQLite cache, Supabase sync, Playwright automation & Demo Portal
│   ├── web/          # React + Vite + Tailwind operator dashboard
│   └── desktop/      # Electron wrapper & Windows .exe packager
├── packages/
│   └── shared/       # Shared Zod schemas & TypeScript types
├── android/          # Android SMS OTP forwarder app
└── supabase/
    └── schema.sql    # Postgres tables, private PDF bucket, RLS, Realtime & Android RPCs
```

---

## Quick Start (Local Development)

1. **Install dependencies**:
   ```powershell
   pnpm install
   ```
2. **Start dashboard + API**:
   ```powershell
   pnpm dev
   ```
   - Web dashboard: `http://localhost:5173`
   - API server: `http://127.0.0.1:4173`

---

## Testing Automation Without Waiting for the Live Portal

Because the real IVAC portal only opens during scheduled booking windows, this repo includes a **local Demo IVAC Portal** ([mock-portal.ts](apps/api/src/mock-portal.ts)) matching every screen and popup in the booking flow:

1. Start the demo portal:
   ```powershell
   pnpm --filter @ivac/api demo:portal
   ```
2. Point the API to the demo portal:
   ```powershell
   $env:IVAC_PORTAL_URL="http://127.0.0.1:4199"; pnpm --filter @ivac/api dev
   ```
3. Or run the automated end-to-end Playwright test suite:
   ```powershell
   pnpm --filter @ivac/api test
   ```

---

## Windows Desktop App (`.exe`)

Build a standalone portable Windows `.exe` (includes the React dashboard, Fastify API, and Node runtime; automatically falls back to Edge/Chrome if Playwright Chromium isn't downloaded on a new PC):

```powershell
pnpm --filter @ivac/desktop package
```

Outputs:
- Portable single-file `.exe`: `apps/desktop/release/IVAC Automation 1.0.0.exe`
- Unpacked folder: `apps/desktop/release/win-unpacked/IVAC Automation.exe`

---

## Supabase Setup (Optional Cloud DB + PDF Storage + Realtime OTP)

By default, the app runs 100% locally with SQLite (`apps/api/data/ivac.db`). To enable Supabase so your clients, PDFs, and Android OTPs sync over the internet:

1. Open your **Supabase Dashboard → SQL Editor** and run the full script in [`supabase/schema.sql`](supabase/schema.sql).
   - Creates `clients`, `client_pdfs`, `sms_logs` tables with Row Level Security (RLS).
   - Creates private storage bucket `client-pdfs`.
   - Enables Realtime on `sms_logs` and `clients`.
   - Creates `device_connect` and `device_submit_otp` RPCs for the Android app.
2. Copy `.env.example` to `.env` in the repo root (or in Electron's `%APPDATA%\IVAC Automation\.env` for the packaged `.exe`):
   ```env
   SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
   SUPABASE_PDF_BUCKET=client-pdfs
   ```
3. Restart the API or Desktop app.
   - New clients, status updates, and uploaded PDFs sync to Supabase automatically.
   - PDFs uploaded on another PC are automatically downloaded from Supabase Storage when starting a session.
   - OTPs inserted into Supabase by the Android app are delivered instantly via Supabase Realtime.

> **Security**: Never commit `.env` or put `SUPABASE_SERVICE_ROLE_KEY` in `apps/web` or the Android app. The Android app should use the `anon` key with the `device_connect` / `device_submit_otp` RPCs (or your local `/device/*` endpoints with `DEVICE_TOKEN`).

---

## Commands Reference

| Command | Description |
|---|---|
| `pnpm dev` | Run web + API in development mode |
| `pnpm typecheck` | Type-check all packages (`shared`, `api`, `web`, `desktop`) |
| `pnpm --filter @ivac/api test` | Run unit tests + full Playwright E2E test against demo portal |
| `pnpm --filter @ivac/api demo:portal` | Start local Demo IVAC Portal on port `4199` |
| `pnpm --filter @ivac/desktop package` | Build Windows `.exe` in `apps/desktop/release/` |
