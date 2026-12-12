# Production Deployment Guide

> **Deployment Gate Warning:** Do **not** deploy the current baseline commit (`c47bd72`) to live hotel production until Critical Defects `DEF-001` through `DEF-009` in `docs/KNOWN_ISSUES.md` are resolved and verified.

## 1. Environment Variables (`.env`)
Copy `.env.example` to `.env` and set strong production secrets:
- `PORT=3001`
- `NODE_ENV=production`
- `JWT_SECRET=<32+ random hex chars>`
- `PMS_WEBHOOK_SECRET=<32+ random hex chars>`
- `REQUIRE_DEVICE_TOKEN=true`

## 2. Docker Deployment
```bash
docker compose up -d --build
```
- Exposes HTTP API + built SPA on port `3001` (terminate TLS via Nginx / Caddy / Cloudflare Tunnel).
- Persists SQLite database and media uploads in `./data`.
- Healthcheck polls `GET /api/health`.

## 3. Mini PC Room Client Deployment
Follow `kiosk/SETUP_GUIDE.md` using `kiosk/mini-pc-kiosk.sh` and `kiosk/smart-hotel-tv.service` (Ubuntu/Debian) or Edge/Chrome `--kiosk` (Windows). Keep Mini PC on unswitched power behind the TV for 2–4 second wake latency when key card powers the TV.

## 4. Android TV / Google TV Deployment
Build `android-tv-app/` in Android Studio after updating `defaultStartUrl` to your HTTPS domain (`https://tv.yourhotel.com/pair?platform=smart-tv`), and deploy via ADB or Android MDM (Headwind MDM / Esper).
