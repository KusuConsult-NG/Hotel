# Feature Traceability Matrix

> **Superseded statuses — Independent Audit 2026-12-12.** Every status below comes from the independent audit (`docs/INDEPENDENT_AUDIT_2026-12-12.md`). Evidence IDs refer to `docs/audit-evidence/2026-12-12/logs/` and `docs/audit-evidence/2026-12-12/screenshots/`. Earlier summary claims (41/45, 43/45) were not supported by evidence.

**Status Legend:** `VERIFIED` | `IMPLEMENTED — NOT VERIFIED` | `FAILED` | `BLOCKED` | `NOT STARTED`

| Req ID | Requirement Summary | Implementation Files | DB / API Dependencies | Verification Evidence (2026-12-12 audit) | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| REQ-001 | 16:9 full-screen landscape TV display | `TvDisplay.tsx` | `/api/tv/:roomId` | E2E 1920×1080 screenshots 01–06, no overflow (`TV-WELCOME-LAYOUT`) | VERIFIED |
| REQ-002 | Property logo, name, subtitle | `TvDisplay.tsx`, `PropertySettingsModal.tsx` | `properties` | Name/subtitle rendered; uploaded logo image not exercised | IMPLEMENTED — NOT VERIFIED |
| REQ-003 | Personalized greeting, welcome note & DND | `TvDisplay.tsx` | `reservations`→`rooms.stay` | `TV-WELCOME-RENDER`, `LIFE-1` | VERIFIED |
| REQ-004 | Background imagery & guest photos | `TvDisplay.tsx`, `/api/media/:id` | `media_assets` | Paired portrait renders; Unsplash hotlinks w/o fallback (AUD-032); unpaired broken | IMPLEMENTED — NOT VERIFIED |
| REQ-005 | Stay dates, nights, checkout date/time | `TvDisplay.tsx` | `rooms.stay` | `TV-NIGHTS`, `LIFE-1` | VERIFIED |
| REQ-006 | Amenities & icons | `TvDisplay.tsx` | `properties.data_json` | Screenshot 01 | VERIFIED |
| REQ-007 | Wi-Fi SSID/password & functional QR | `WifiQrCard.tsx`, `api.ts` | `formatWifiQrString` | QR pixel-decode PASS; security type not configurable (AUD-020) | FAILED |
| REQ-008 | Local date & time in property timezone | `TvDisplay.tsx` | `property.timezone` | Screenshot 01 (UTC 13:58 → 2:58 PM WAT) | VERIFIED |
| REQ-009 | Live weather (MET Norway) | `server/weather.ts`, `WeatherCard.tsx` | MET Norway | Fabricated fallback labelled MET Norway (AUD-014, `TV-WEATHER-PROVENANCE`); live API BLOCKED in sandbox | FAILED |
| REQ-010 | House rules & quiet hours | `TvDisplay.tsx` | `properties.data_json` | Screenshot 01 | VERIFIED |
| REQ-011 | `Press ▼` prompt & Guest Guide | `TvDisplay.tsx`, `GuestGuideModal.tsx` | — | `TV-DPAD-GUIDE`, `TV-BACK-KEY`, screenshot 02 | VERIFIED |
| REQ-012 | Birthday / special-occasion screen | `TvDisplay.tsx` | `rooms.stay.occasion` | Screenshots 03, 13-paired | VERIFIED |
| REQ-013 | Checkout screen, checklist, farewell | `TvDisplay.tsx` | `resolveRoomMode` | Screenshot 04 | VERIFIED |
| REQ-014 | Vacant / offline / maintenance / pairing states | `TvDisplay.tsx`, `PairingScreen.tsx` | `resolveRoomMode` | `TV-VACANT`, `TV-MAINTENANCE-LIVE-SSE`, screenshots 06–08 | VERIFIED |
| REQ-015 | D-pad, focus, Enter/OK, Back, inactivity auto-return | `GuestGuideModal.tsx` | — | Inactivity never fires (AUD-025, real-time 126 s run); hardware BLOCKED | FAILED |
| REQ-016 | Reservation lifecycle | `server/db.ts` | `reservations` | AUD-006/007/008/015 | FAILED |
| REQ-017 | Guests & reservations + conflict prevention | `server/db.ts` | `guests`, `reservations` | `RES-1` PASS; AUD-009/010/011 FAIL | FAILED |
| REQ-018 | Scheduled special occasions | `resolveRoomMode`, `RoomEditorModal.tsx` | `special_occasions` (unused) | Live TV doesn't switch at start (AUD-027); table unused (AUD-016) | FAILED |
| REQ-019 | Deterministic screen priority | `resolveRoomMode` | `screen_overrides`, `rooms` | `tests/phase1` priority test | VERIFIED |
| REQ-020 | Checkout PII & photo removal | `checkoutAndPurgeRoom`, `scheduler.ts` | `rooms`, `media_assets` | AUD-012/013/021/022/042 | FAILED |
| REQ-021 | Offline TV suppresses expired guest info | `TvDisplay.tsx` | `localStorage` | Next-day PASS; checkout-evening FAIL (AUD-024) | FAILED |
| REQ-022 | Role dashboards (super admin / manager / reception) | `AdminDashboard.tsx`, `auth.ts` | `users`, `roles` | API roles PASS; only super-admin UI walked | IMPLEMENTED — NOT VERIFIED |
| REQ-023 | Property & room management | `AdminDashboard.tsx`, `server/index.ts` | `properties`, `rooms` | No delete/rename; duplicate room no. (AUD-015/017) | FAILED |
| REQ-024 | Guest profiles & photographs | `ReservationsPanel.tsx` | `guests` | Create/list only; no edit/delete/photo (AUD-015/031) | FAILED |
| REQ-025 | Stay extension & checkout time config | `RoomEditorModal.tsx` | `PUT /rooms/:id/stay` | Double booking after extension (AUD-009) | FAILED |
| REQ-026 | Live TV preview in dashboard | `TvPreviewModal.tsx` | iframe `/tv/:id` | Not exercised in audit | IMPLEMENTED — NOT VERIFIED |
| REQ-027 | Content & display templates | `TemplatesPanel.tsx` | `display_templates` | Cross-tenant delete (AUD-002) | FAILED |
| REQ-028 | Display schedules & screen overrides | `TemplatesPanel.tsx` | `display_schedules` (unused), `screen_overrides` | Schedules not implemented; expiry not pushed (AUD-015/016/027) | FAILED |
| REQ-029 | Media library & protected guest photos | `/api/media/:id`, `/api/admin/upload` | `media_assets` | Anon 401 PASS; AUD-004/018/019 FAIL | FAILED |
| REQ-030 | Device pairing, monitoring, revocation | `server/index.ts`, `PairingScreen.tsx` | `devices`, `device_sessions` | Pairing/revoke redirect PASS; AUD-005/030 FAIL | FAILED |
| REQ-031 | Audit logging & monitoring | `logAudit`, `/api/admin/audit` | `audit_logs` | DB-level scoped query only | IMPLEMENTED — NOT VERIFIED |
| REQ-032 | Normalized relational DB (19 entities) | `db/migrations/001_initial_schema.sql` | 19 tables | JSON blobs, write-only mirrors, unused tables, no unique room no. | FAILED |
| REQ-033 | Server-side authz & tenant isolation | `server/index.ts` | RBAC | AUD-001/002/003/010/018 | FAILED |
| REQ-034 | Enforced revocable device tokens | `checkDeviceAccess` | `REQUIRE_DEVICE_TOKEN` | Off in every shipped config (AUD-004/005) | FAILED |
| REQ-035 | Token-protected mobile concierge | `/api/guest/:roomId` | guest token | Token leaked via anonymous TV payload (AUD-004) | FAILED |
| REQ-036 | Upload security & dependency hygiene | `server/index.ts` | multer 2 | 0 npm vulns; MIME trust (AUD-019) | FAILED |
| REQ-037 | Real-time SSE sync & reconnection | `/api/tv/:id/stream`, `TvDisplay.tsx` | SSE | `SSE-1`, `TV-MAINTENANCE-LIVE-SSE`, `SSE-RECONNECT-AFTER-RESTART` | VERIFIED |
| REQ-038 | iCal & PMS integrations | `server/integrations.ts` | webhook, iCal | Turnover leaks previous guest (AUD-012/013), cross-tenant (AUD-003); live 3P BLOCKED | FAILED |
| REQ-039 | Typecheck & production build | `package.json` | `tsc`, `vite` | exit 0 / exit 0 (2026-12-12 audit) | VERIFIED |
| REQ-040 | Dev seed separated from production | `seed-dev.ts`, `db.ts`, `LoginScreen.tsx` | — | No props seeded PASS; admin123 + pre-fill + dev accounts in prod (AUD-023) | FAILED |
| REQ-041 | Automated unit/integration suite | `tests/`, `tests/audit/` | node:test | `npm run test:audit` 30 tests, 23 fail | FAILED |
| REQ-042 | Automated E2E browser suite | `tests/e2e/audit-e2e.mjs` | Playwright | 21 checks, 6 fail | FAILED |
| REQ-043 | 1920×1080 visual comparison vs reference video | — | — | Reference video not available | BLOCKED |
| REQ-044 | Physical TV / Mini PC remote & HDMI-CEC | `android-tv-app/`, `kiosk/` | hardware | No hardware, no Android SDK | BLOCKED |
| REQ-045 | Production Docker deployment | `Dockerfile`, `docker-compose.yml`, `render.yaml` | Docker / Render | No daemon; Render unreachable; config defects AUD-028/029 | BLOCKED |

## Summary Tally (Independent Audit — 2026-12-12)
- **Total Mandatory Requirements:** 45
- **VERIFIED:** 13 (**28.9%**)
- **IMPLEMENTED — NOT VERIFIED:** 5
- **FAILED:** 24
- **BLOCKED:** 3 (REQ-043 video unavailable, REQ-044 hardware, REQ-045 Docker daemon / Render unreachable)
- **NOT STARTED:** 0
- **The application is not complete.**
