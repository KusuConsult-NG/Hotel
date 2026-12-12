# Smart Hotel TV — Full Production Platform

A complete multi-property Smart Hotel & Short-let TV Welcome System built for **Smart TVs** (Android TV / Google TV / LG / Samsung) and **Mini PCs** (Linux / Windows).

## Features Included

- **1080p Smart TV Display (`/tv/:roomId`)**:
  - Automatic mode switching: **Welcome**, **Birthday / Special Occasion Takeover** (custom portrait upload), **Checkout Day** (numbered *"Before you leave"* checklist), and **Vacant** mode.
  - Scannable **Wi-Fi QR Code**, live **MET Norway 3-Day Weather**, live clock/date, amenities, house rules, and **D-pad interactive Guest Guide** (`Press ▼`).
  - Offline-first `localStorage` caching + **Real-time SSE push updates** + remote reload + simulated **`HDMI3 1920*1080P @ 60Hz`** key-card wake banner.
- **Role-Based Admin Dashboard (`/admin`)**:
  - JWT authentication with **Super Admin**, **Property Manager**, and **Front-Desk Receptionist** roles.
  - Multi-property management for both **Hotels** and **Short-let Apartments**.
  - Live **Fleet Health & Activity Log** tab (online/standby TVs, platform, last heartbeat, remote reload, audit log, manual maintenance trigger).
- **Automated Booking Integrations**:
  - **Airbnb / Booking.com iCal Sync** (`.ics` parser + 15-minute auto-sync + sample `.ics` tester).
  - **Hotel PMS Webhook Receiver** (`POST /api/integrations/pms/webhook` for Cloudbeds, Mews, Opera, or custom PMS).
- **Relational Database + Cloud Schema**:
  - Zero-setup built-in **SQLite (`data/hotel-tv.db`)** with WAL mode and audit logging.
  - Ready-to-deploy **PostgreSQL / Supabase migration schema** in `db/schema.sql`.
- **Hardware & Production Deployment Kits**:
  - **Android TV / Google TV Native Kiosk App** (`android-tv-app/`): Kotlin WebView Home Launcher with D-pad key forwarding and auto-boot on power-on.
  - **Linux Mini PC Kiosk Kit** (`kiosk/`): HDMI-CEC wake + Chromium fullscreen kiosk + `systemd` service.
  - **Docker Production Stack** (`Dockerfile`, `docker-compose.yml`, `.env.example`).

---

## Quick Start (Local Development)

```bash
npm install
npm run seed:dev   # optional: development-only demo properties, rooms and staff accounts
npm run dev
```

- **Front-Desk Admin:** http://localhost:5173/admin
  - On first boot (empty database) the server creates the initial super admin
    (`DEFAULT_ADMIN_EMAIL`, default `admin@smarthoteltv.com`). Its password is
    `DEFAULT_ADMIN_PASSWORD` if set, otherwise a random one-time password printed once in the
    server log. Reset any account with `npm run admin:reset-password -- <email>`.
  - `npm run seed:dev` (refused in production) adds development accounts that the login page
    offers as quick-fill buttons in dev builds only: `dev-admin@demo.local`,
    `frontdesk@demoapartments.local`, `manager@grandhorizon.local`.
- **Live TV:** every `/tv/<roomId>` screen must be paired first (device tokens are mandatory).
  From the admin dashboard use **Preview** (short-lived preview token) or pair a browser at `/pair`.
- **Fresh TV / Mini PC Pairing:** http://localhost:5173/pair

---

## Production Deployment (Docker)

```bash
cp .env.example .env
# Edit .env: set JWT_SECRET (openssl rand -hex 32) and optionally DEFAULT_ADMIN_PASSWORD
docker compose up -d --build
```
The server runs on port `3001` with persistent SQLite + uploaded media stored in `./data`.
