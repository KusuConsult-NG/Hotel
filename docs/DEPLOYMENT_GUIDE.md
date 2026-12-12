# Production Deployment Guide

> **Deployment gate (updated 2026-12-12, after the P0 stop-ship fixes).** The P0 security/privacy defects from `docs/INDEPENDENT_AUDIT_2026-12-12.md` are fixed and re-verified (`docs/audit-evidence/2026-12-12-p0-fixes/`). P1–P3 defects remain open (see `docs/KNOWN_ISSUES.md`); production use still requires owner sign-off on the guest-profile retention policy (AUD-042).

## 1. Environment Variables (`.env`)
Copy `.env.example` to `.env`:
- `PORT=3001`, `NODE_ENV=production`
- `JWT_SECRET` — **required**, 32+ random characters (`openssl rand -hex 32`). In production the server refuses to start with a short or placeholder value. If unset, a random secret is generated once and kept in `data/.jwt_secret` (persistent storage required).
- `DEFAULT_ADMIN_EMAIL` — initial super admin (created only when the users table is empty).
- `DEFAULT_ADMIN_PASSWORD` — optional; at least 12 characters and not a published default (e.g. `admin123`, `ChangeMeNow123!` are rejected and the server refuses to start). If empty, a random one-time password is printed **once** in the server log.
- `AUTO_CHECKOUT_GRACE_MINUTES` — optional, default `0`: minutes after the checkout deadline before a stay is purged automatically.
- Removed: `REQUIRE_DEVICE_TOKEN` (device tokens are always enforced) and `PMS_WEBHOOK_SECRET` (secrets are per property, generated in the dashboard: Room → Integrations → *Generate secret*; shown once, stored hashed).

### Account safety at boot
On every production boot, active accounts whose password is a published default are **deactivated** and logged. Re-enable an account with a new password:
```bash
npm run admin:reset-password -- admin@example.com
```
(in Docker: `docker compose exec smart-hotel-tv tsx scripts/reset-admin-password.ts admin@example.com`). The command prints a strong random password once, or uses `NEW_PASSWORD` if set.

### Upgrading an existing deployment
- Every TV must be **paired** (device tokens are mandatory). Screens that were opened as plain `/tv/<room>` URLs now redirect to `/pair`; claim the code in the dashboard.
- Generate a PMS webhook secret per property and update the PMS configuration; the old global secret no longer works.
- If the deployment ever ran with a committed or default credential (`admin123`, `ChangeMeNow123!`, the compose `JWT_SECRET` placeholder), rotate `JWT_SECRET` (this invalidates all sessions and device tokens, so re-pair TVs) and reset every admin password.

## 2. Docker Deployment
```bash
docker compose up -d --build
```
- Exposes HTTP API + built SPA on port `3001` (terminate TLS via Nginx / Caddy / Cloudflare Tunnel).
- Persists SQLite database and media uploads in `./data` (must be a persistent volume).
- `docker compose` refuses to start unless `JWT_SECRET` is set (no default value).

## 2b. Render Deployment
`render.yaml` declares a persistent disk mounted at `/app/data` (SQLite DB + uploads). Render disks are only available on paid instance types, so the blueprint uses `plan: starter`. On the free plan the filesystem is wiped on every deploy/restart, which loses all guests, pairings and uploads. `DEFAULT_ADMIN_EMAIL` / `DEFAULT_ADMIN_PASSWORD` are `sync: false`: set them in the Render dashboard, never in git.
- Healthcheck polls `GET /api/health`.

## 3. Mini PC Room Client Deployment
Follow `kiosk/SETUP_GUIDE.md` using `kiosk/mini-pc-kiosk.sh` and `kiosk/smart-hotel-tv.service` (Ubuntu/Debian) or Edge/Chrome `--kiosk` (Windows). Keep Mini PC on unswitched power behind the TV for 2–4 second wake latency when key card powers the TV.

## 4. Android TV / Google TV Deployment
Build `android-tv-app/` in Android Studio after updating `defaultStartUrl` to your HTTPS domain (`https://tv.yourhotel.com/pair?platform=smart-tv`), and deploy via ADB or Android MDM (Headwind MDM / Esper).
