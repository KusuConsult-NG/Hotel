# Feature Traceability Matrix

> **Statuses after the P0 stop-ship remediation (2026-12-12).** Baseline: independent audit `docs/INDEPENDENT_AUDIT_2026-12-12.md` (evidence `docs/audit-evidence/2026-12-12/`). Re-verification of the P0 fixes: `docs/audit-evidence/2026-12-12-p0-fixes/` (gate logs, E2E JSON, screenshots 01–14). Rows changed by the remediation cite that evidence; every other row keeps its audit status.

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
| REQ-009 | Live weather (MET Norway) | `server/weather.ts`, `WeatherCard.tsx` | MET Norway | AUD-014/035 FIXED: no fabricated values (`status` live/stale/unavailable, `AUD-014` + p0 unit tests with stubbed provider, `TV-WEATHER-PROVENANCE` shows "Weather unavailable"); days bucketed by property tz (p0 `AUD-035`). Live api.met.no unreachable from sandbox | BLOCKED |
| REQ-010 | House rules & quiet hours | `TvDisplay.tsx` | `properties.data_json` | Screenshot 01 | VERIFIED |
| REQ-011 | `Press ▼` prompt & Guest Guide | `TvDisplay.tsx`, `GuestGuideModal.tsx` | — | `TV-DPAD-GUIDE`, `TV-BACK-KEY`, screenshot 02 | VERIFIED |
| REQ-012 | Birthday / special-occasion screen | `TvDisplay.tsx` | `rooms.stay.occasion` | Screenshots 03, 13-paired | VERIFIED |
| REQ-013 | Checkout screen, checklist, farewell | `TvDisplay.tsx` | `resolveRoomMode` | Screenshot 04 | VERIFIED |
| REQ-014 | Vacant / offline / maintenance / pairing states | `TvDisplay.tsx`, `PairingScreen.tsx` | `resolveRoomMode` | `TV-VACANT`, `TV-MAINTENANCE-LIVE-SSE`, screenshots 06–08 | VERIFIED |
| REQ-015 | D-pad, focus, Enter/OK, Back, inactivity auto-return | `GuestGuideModal.tsx`, `TvDisplay.tsx` | — | AUD-025 FIXED (`TV-INACTIVITY-AUTORETURN` PASS, stepped clock 130 s); `TV-DPAD-GUIDE`, `TV-BACK-KEY` PASS; Enter on non-app cards still no-op (AUD-037 open); hardware BLOCKED | FAILED |
| REQ-016 | Reservation lifecycle | `server/db.ts`, `server/index.ts` | `reservations` | AUD-006/007/008 now PASS (check-in guards, link kept on edit); reservation checkout/edit/cancel endpoints still missing (AUD-015) | FAILED |
| REQ-017 | Guests & reservations + conflict prevention | `server/db.ts`, `server/index.ts` | `guests`, `reservations` | `RES-1`, AUD-010, AUD-011 PASS; stay extension still not synced to reservation (AUD-009) | FAILED |
| REQ-018 | Scheduled special occasions | `resolveRoomMode`, `scheduler.ts` | `special_occasions` (unused) | 60 s mode-change push added (not browser-verified, AUD-027 open); table unused (AUD-016) | FAILED |
| REQ-019 | Deterministic screen priority | `resolveRoomMode` | `screen_overrides`, `rooms` | `tests/phase1` priority test (fixed clock; now includes checkout deadline → vacant) | VERIFIED |
| REQ-020 | Checkout PII & photo removal | `checkoutAndPurgeRoom`, `scheduler.ts`, `integrations.ts`, `updateRoomStay` | `rooms`, `media_assets`, `reservations` | AUD-012/013/021/022 PASS (HTTP + unit); live deadline purge observed in server audit log (`scheduler:boot:checkout-deadline`). Cannot be VERIFIED until the guest-profile retention policy is decided (AUD-042) | IMPLEMENTED — NOT VERIFIED |
| REQ-021 | Offline TV suppresses expired guest info | `TvDisplay.tsx` | `checkoutDeadline`, `localStorage` | `TV-OFFLINE-EXPIRED-SUPPRESS` and `TV-OFFLINE-CHECKOUT-TRANSITION` PASS (AUD-024 fixed); cache cleared on revoke/401; cache TTL still absent (AUD-034, P2) | VERIFIED |
| REQ-022 | Role dashboards (super admin / manager / reception) | `AdminDashboard.tsx`, `auth.ts` | `users`, `roles` | API roles PASS; only super-admin UI walked | IMPLEMENTED — NOT VERIFIED |
| REQ-023 | Property & room management | `AdminDashboard.tsx`, `server/index.ts` | `properties`, `rooms` | No delete/rename; duplicate room no. (AUD-015/017) | FAILED |
| REQ-024 | Guest profiles & photographs | `ReservationsPanel.tsx` | `guests` | Create/list only; no edit/delete/photo (AUD-015/031) | FAILED |
| REQ-025 | Stay extension & checkout time config | `RoomEditorModal.tsx` | `PUT /rooms/:id/stay` | Double booking after extension (AUD-009) | FAILED |
| REQ-026 | Live TV preview in dashboard | `TvPreviewModal.tsx` | `POST /api/admin/rooms/:id/preview-token`, iframe `/tv/:id?preview=` | `ADMIN-PREVIEW-IFRAME` PASS (screenshot 13); `TV-ADMIN-PREVIEW` PASS (no localStorage writes) | VERIFIED |
| REQ-027 | Content & display templates | `TemplatesPanel.tsx`, `server/index.ts` | `display_templates` | AUD-002 PASS (property-scoped delete, global = super admin only); `tests/phase4_5` REQ-027 PASS | VERIFIED |
| REQ-028 | Display schedules & screen overrides | `TemplatesPanel.tsx` | `display_schedules` (unused), `screen_overrides` | Schedules not implemented; expiry not pushed (AUD-015/016/027) | FAILED |
| REQ-029 | Media library & protected guest photos | `/api/media/:id`, `/api/admin/upload` | `media_assets` | AUD-004, AUD-018 PASS; content sniffing still missing (AUD-019) | FAILED |
| REQ-030 | Device pairing, monitoring, revocation | `server/index.ts`, `PairingScreen.tsx` | `devices`, `device_sessions` | AUD-005, `TV-PAIRING-FLOW`, `TV-REVOKE-RETURNS-TO-PAIR` PASS; device status never leaves `online` (AUD-030) | FAILED |
| REQ-031 | Audit logging & monitoring | `logAudit`, `/api/admin/audit` | `audit_logs` | DB-level scoped query only | IMPLEMENTED — NOT VERIFIED |
| REQ-032 | Normalized relational DB (19 entities) | `db/migrations/001_initial_schema.sql` | 19 tables | JSON blobs, write-only mirrors, unused tables, no unique room no. | FAILED |
| REQ-033 | Server-side authz & tenant isolation | `server/index.ts` | RBAC | `AUTH-1/2`, `ISO-1`, AUD-001/002/003/010/018 PASS; cross-property `/api/tv` read 401 (AUD-004) | VERIFIED |
| REQ-034 | Enforced revocable device tokens | `resolveTvAccess` (`server/index.ts`) | `device_sessions` | Flag removed, always enforced: AUD-004/005 PASS, `SSE-1` (unauth stream 401), `TV-UNPAIRED-REDIRECT`, `TV-REVOKE-RETURNS-TO-PAIR` PASS | VERIFIED |
| REQ-035 | Token-protected mobile concierge | `/api/guest/:roomId` | guest token | Token no longer in TV payload (AUD-004 PASS; `conciergePath` instead); `LIFE-1`: 200 with token, 401 after checkout; constant-time compare; ends at checkout deadline | VERIFIED |
| REQ-036 | Upload security & dependency hygiene | `server/index.ts` | multer 2 | 0 npm vulns; category/room/property validated; MIME still client-declared (AUD-019) | FAILED |
| REQ-037 | Real-time SSE sync & reconnection | `/api/tv/:id/stream`, `TvDisplay.tsx` | SSE | `SSE-1`, `TV-MAINTENANCE-LIVE-SSE`, `SSE-RECONNECT-AFTER-RESTART` | VERIFIED |
| REQ-038 | iCal & PMS integrations | `server/integrations.ts` | per-property `integration_secrets`, iCal | AUD-003/012/013 PASS; secret rotation verified in browser (screenshot 14); live Airbnb/Booking/PMS endpoints unavailable (no credentials/network) | BLOCKED |
| REQ-039 | Typecheck & production build | `package.json` | `tsc`, `vite` | exit 0 / exit 0 (2026-12-12 audit) | VERIFIED |
| REQ-040 | Dev seed separated from production | `seed-dev.ts`, `db.ts`, `LoginScreen.tsx`, `auth.ts` | — | AUD-023, AUD-023b PASS (prod refuses `ChangeMeNow123!` and placeholder JWT); `ADMIN-LOGIN-PREFILL` PASS; prod bundle contains no demo credentials (grep) | VERIFIED |
| REQ-041 | Automated unit/integration suite | `tests/`, `tests/audit/` | node:test | `npm test` 24/24; `npm run test:audit` 31 tests, 25 pass, 6 fail (AUD-009/015/016/017/019/020) | FAILED |
| REQ-042 | Automated E2E browser suite | `tests/e2e/audit-e2e.mjs`, `tests/e2e/admin-flows-e2e.mjs` | Playwright | 24 checks, 22 pass; 2 fail on blocked Unsplash images (AUD-032) | FAILED |
| REQ-043 | 1920×1080 visual comparison vs reference video | — | — | Reference video not available | BLOCKED |
| REQ-044 | Physical TV / Mini PC remote & HDMI-CEC | `android-tv-app/`, `kiosk/` | hardware | No hardware, no Android SDK | BLOCKED |
| REQ-045 | Production Docker deployment | `Dockerfile`, `docker-compose.yml`, `render.yaml` | Docker / Render | Config fixed (AUD-028: required strong `JWT_SECRET`; AUD-029: disk + paid plan in blueprint, pending owner approval); no Docker daemon, Render unreachable | BLOCKED |

## Summary Tally (after P0 remediation — 2026-12-12)
- **Total Mandatory Requirements:** 45
- **VERIFIED:** 20 (**44.4%**) — up from 13 (28.9%) at the audit baseline
- **IMPLEMENTED — NOT VERIFIED:** 5 (REQ-002, 004, 020, 022, 031)
- **FAILED:** 15 (REQ-007, 015, 016, 017, 018, 023, 024, 025, 028, 029, 030, 032, 036, 041, 042)
- **BLOCKED:** 5 (REQ-009 live MET Norway unreachable, REQ-038 live iCal/PMS endpoints, REQ-043 reference video, REQ-044 hardware, REQ-045 Docker daemon / Render)
- **NOT STARTED:** 0
- **The application is not complete.** P1–P3 items in the audit plan remain open.
