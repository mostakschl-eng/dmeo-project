# IVAC OTP & Appointment Automation

The Windows desktop app (`.exe`) bundles the operator dashboard, a local API, and Playwright. Client records and PDFs live on the PC. The Android app uses Supabase for device pairing, health, and the OTP relay.

---

## Project Structure

```text
ivac-otp-automotion/
├── apps/
│   ├── api/          # Fastify API, SQLite database, Supabase relay, Playwright and demo portal
│   ├── web/          # React + Vite + Tailwind operator dashboard
│   └── desktop/      # Electron wrapper & Windows .exe packager
├── packages/
│   └── shared/       # Shared Zod schemas & TypeScript types
├── android/          # Android SMS OTP forwarder app
└── supabase/
    └── schema.sql    # Device relay tables, RLS, Realtime and Android RPCs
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
   - API server: `http://127.0.0.1:4173` (the packaged app uses an OS-assigned local port)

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

## Supabase Setup (Full Cloud Database, Private PDF Bucket & Realtime OTP)

All clients, IVAC passwords, PDFs, Device Keys, heartbeats, and OTPs are stored in **Supabase** so the dashboard and Windows `.exe` work seamlessly on any PC.

1. **Schema** ([`supabase/schema.sql`](supabase/schema.sql)):
   - `device_keys` (parent), `device_heartbeats`, `device_otps` (`ON DELETE CASCADE`).
   - `clients` (linked to `device_keys`), `client_pdfs`, and private Storage bucket `client-pdfs`.
   - **Write-Only Mobile Security**: `anon` has **zero `SELECT` / `UPDATE` / `DELETE` permissions** on all tables and storage. The Android APK embeds `SUPABASE_URL` + `anon` key and can only call `device_health`, `device_connect`, and `device_submit_otp` RPCs using a valid **Phone + Pair Key**.
2. **Enable on PC / `.exe`**:
   Copy `.env.example` to `.env` in the repo root (or in `%APPDATA%\IVAC Automation\.env` for the packaged `.exe`) and set your `SUPABASE_SERVICE_ROLE_KEY`:
   ```env
   SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
   SUPABASE_PDF_BUCKET=client-pdfs
   ```
3. **Pairing an Android Phone**:
   - Open the dashboard → click **Generate Key** (or go to the **Keys** tab).
   - Enter the client/phone number and copy the generated `IVAC-XXXX-XXXX` Pair Key.
   - Enter the Phone Number + Pair Key in the Android app (no server IP needed).
   - You can revoke a single key or click **Remove All Keys** in the **Keys** tab at any time.

> **Security**: Never commit `.env` or put `SUPABASE_SERVICE_ROLE_KEY` in `apps/web` or the Android app. The Android app uses only the `anon` key with write-only RPCs.

---

## Commands Reference

| Command | Description |
|---|---|
| `pnpm dev` | Run web + API in development mode |
| `pnpm typecheck` | Type-check all packages (`shared`, `api`, `web`, `desktop`) |
| `pnpm --filter @ivac/api test` | Run unit tests + full Playwright E2E test against demo portal |
| `pnpm --filter @ivac/api demo:portal` | Start local Demo IVAC Portal on port `4199` |
| `pnpm --filter @ivac/desktop package` | Build Windows `.exe` in `apps/desktop/release/` |
