# System Architecture

## 1. High-Level Topology
- **Client Layer:**
  - **Smart TV / Mini PC Display App (`/tv/:roomId`, `/pair`):** React 19 + TypeScript + Tailwind CSS 16:9 SPA rendered inside an Android TV WebView Kiosk launcher (`android-tv-app/`) or Linux/Windows Mini PC Chromium Kiosk (`kiosk/`).
  - **Administrative Dashboard (`/admin`):** Role-scoped React SPA for Super Admins, Property Managers, and Receptionists.
  - **Mobile Guest Concierge (`/guest/:roomId?t=<token>`):** Mobile-first companion portal launched via TV QR code.
- **Application Server (`server/`):**
  - Express 4 HTTP API + Server-Sent Events (SSE) broker for real-time sub-second push to room TVs and admin consoles.
  - Background Scheduler (`server/scheduler.ts`) handling checkout transitions, scheduled PII/photo purges, and periodic iCal calendar synchronization.
  - Weather Service (`server/weather.ts`) integrating with MET Norway Locationforecast 2.0 with 30-minute per-coordinate caching.
- **Persistence Layer:**
  - Local / Single-Site Runtime: SQLite (`node:sqlite`, WAL mode, foreign keys enforced) with reproducible SQL migrations.
  - Cloud Multi-Region Target: PostgreSQL (`db/schema.sql`).
  - Media Storage: Protected local uploads directory (`data/uploads/`) or S3/R2 object storage served only via authenticated/signed access.

## 2. Screen Priority Resolution Engine
Deterministic server-side state resolution (mirrored safely on offline TV clients):
1. `maintenance` (Room or device marked under maintenance)
2. `manual_override` (Active, non-expired admin screen override)
3. `checkout` (Checked-in reservation whose checkout date equals today in property timezone)
4. `occasion` (Active special occasion whose `start_at <= now <= end_at`)
5. `welcome` (Active checked-in reservation)
6. `vacant` (No active checked-in reservation)

## 3. Security & Privacy Boundaries
- **Admin Auth:** `scrypt` password hashing + HMAC-SHA256 JWT tokens + RBAC middleware (`requireAuth`) + strict property isolation (`canAccessProperty`).
- **Device Auth:** Room-scoped revocable device tokens stored in `device_sessions` and issued during `/pair` claim. Administrative credentials are never stored on TVs.
- **Guest Privacy:** Stay-scoped rotating guest tokens for `/guest/:roomId`; protected media access for guest photographs; automatic file deletion & PII clearing on checkout; client-side expiry check so offline TVs never show expired guest info.
