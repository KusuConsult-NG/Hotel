# Feature Traceability Matrix

> **Statuses after the P1 lifecycle remediation (2026-12-12).** P1 re-verification evidence: `docs/audit-evidence/2026-12-12-p1-fixes/` (logs, `p1-e2e-results.json`, screenshots p1-01–08); rows changed by P1 cite it. Earlier: **P0 stop-ship remediation (2026-12-12).** Baseline: independent audit `docs/INDEPENDENT_AUDIT_2026-12-12.md` (evidence `docs/audit-evidence/2026-12-12/`). Re-verification of the P0 fixes: `docs/audit-evidence/2026-12-12-p0-fixes/` (gate logs, E2E JSON, screenshots 01–14). Rows changed by the remediation cite that evidence; every other row keeps its audit status.

**Status Legend:** `VERIFIED` | `IMPLEMENTED — NOT VERIFIED` | `FAILED` | `BLOCKED` | `NOT STARTED`

| Req ID | Requirement Summary | Implementation Files | DB / API Dependencies | Verification Evidence (2026-12-12 audit) | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| REQ-001 | 16:9 full-screen landscape TV display | `TvDisplay.tsx` | `/api/tv/:roomId` | E2E 1920×1080 screenshots 01–06, no overflow (`TV-WELCOME-LAYOUT`) | VERIFIED |
| REQ-002 | Property logo, name, subtitle | `TvDisplay.tsx`, `PropertySettingsModal.tsx` | `properties` | Name/subtitle rendered; uploaded logo image not exercised | IMPLEMENTED — NOT VERIFIED |
| REQ-003 | Personalized greeting, welcome note & DND | `TvDisplay.tsx` | `reservations`→`rooms.stay` | `TV-WELCOME-RENDER`, `LIFE-1` | VERIFIED |
| REQ-004 | Background imagery & guest photos | `TvDisplay.tsx`, `/api/media/:id` | `media_assets` | Paired portrait renders; Unsplash hotlinks w/o fallback (AUD-032); unpaired broken | IMPLEMENTED — NOT VERIFIED |
| REQ-005 | Stay dates, nights, checkout date/time | `TvDisplay.tsx` | `rooms.stay` | `TV-NIGHTS`, `LIFE-1` | VERIFIED |
| REQ-006 | Amenities & icons | `TvDisplay.tsx` | `properties.data_json` | Screenshot 01 | VERIFIED |
| REQ-007 | Wi-Fi SSID/password & functional QR | `WifiQrCard.tsx`, `api.ts`, `PropertySettingsModal.tsx` | `formatWifiQrString`, `wifi_configurations` (security, hidden) | AUD-020 FIXED: WPA/WPA3(SAE)/WEP/nopass + hidden, per property with room override (P1-13a/13b, audit AUD-020 PASS); browser QR decode `WIFI:T:WEP;S:…;P:abcde;H:true;;` (`P1-TV-WIFI-QR-SECURITY`, p1 screenshot 03) | VERIFIED |
| REQ-008 | Local date & time in property timezone | `TvDisplay.tsx` | `property.timezone` | Screenshot 01 (UTC 13:58 → 2:58 PM WAT) | VERIFIED |
| REQ-009 | Live weather (MET Norway) | `server/weather.ts`, `WeatherCard.tsx` | MET Norway | AUD-014/035 FIXED: no fabricated values (`status` live/stale/unavailable, `AUD-014` + p0 unit tests with stubbed provider, `TV-WEATHER-PROVENANCE` shows "Weather unavailable"); days bucketed by property tz (p0 `AUD-035`). Live api.met.no unreachable from sandbox | BLOCKED |
| REQ-010 | House rules & quiet hours | `TvDisplay.tsx` | `properties.data_json` | Screenshot 01 | VERIFIED |
| REQ-011 | `Press ▼` prompt & Guest Guide | `TvDisplay.tsx`, `GuestGuideModal.tsx` | — | `TV-DPAD-GUIDE`, `TV-BACK-KEY`, screenshot 02 | VERIFIED |
| REQ-012 | Birthday / special-occasion screen | `TvDisplay.tsx` | `rooms.stay.occasion` | Screenshots 03, 13-paired | VERIFIED |
| REQ-013 | Checkout screen, checklist, farewell | `TvDisplay.tsx` | `resolveRoomMode` | Screenshot 04 | VERIFIED |
| REQ-014 | Vacant / offline / maintenance / pairing states | `TvDisplay.tsx`, `PairingScreen.tsx` | `resolveRoomMode` | `TV-VACANT`, `TV-MAINTENANCE-LIVE-SSE`, screenshots 06–08 | VERIFIED |
| REQ-015 | D-pad, focus, Enter/OK, Back, inactivity auto-return | `GuestGuideModal.tsx`, `TvDisplay.tsx` | `properties.guideInactivitySeconds` | Inactivity now a validated property setting (P1-12; `P1-TV-INACTIVITY-SETTING`: 15 s setting closed guide at 15.07 s); `TV-DPAD-GUIDE`, `TV-BACK-KEY` PASS; Enter on non-app cards still no-op (AUD-037 open); hardware BLOCKED | FAILED |
| REQ-016 | Reservation lifecycle | `server/db.ts`, `server/index.ts`, `ReservationsPanel.tsx` | `reservations` (state machine) | Transitions created→checked_in/cancelled, checked_in→checked_out enforced (P1-9a/9b); edit/extend/cancel/checkout endpoints (audit AUD-015 PASS); every live stay backed by a reservation (P1-9d); checkout purges name/photo/token (P1-9b, 14c) | VERIFIED |
| REQ-017 | Guests & reservations + conflict prevention | `server/db.ts`, `server/index.ts` | `guests`, `reservations` | `RES-1`, AUD-010/011 PASS; AUD-009 FIXED (audit PASS; P1-9c extension re-checks conflicts); manual and iCal stays enter the conflict engine (P1-9d/9e); ISO date validation (P1-10a) | VERIFIED |
| REQ-018 | Scheduled special occasions | `resolveRoomMode`, `scheduler.ts`, `effectiveTvMode` | `special_occasions` | AUD-016 FIXED (persisted + scrubbed, P1-14d; audit PASS); AUD-027 FIXED: boundary scheduler pushes at start (P1-11b, real clock); browser switch ≈0.45 s live and ≈0.24 s offline via `modeTimeline` (`P1-TV-OCCASION-LIVE-SWITCH`, `P1-TV-OFFLINE-TIMELINE`) | VERIFIED |
| REQ-019 | Deterministic screen priority | `resolveRoomMode` | `screen_overrides`, `rooms` | `tests/phase1` priority test (fixed clock; now includes checkout deadline → vacant) | VERIFIED |
| REQ-020 | Checkout PII & photo removal | `checkoutAndPurgeRoom`, `scheduler.ts`, `integrations.ts`, `updateRoomStay` | `rooms`, `media_assets`, `reservations` | AUD-012/013/021/022 PASS (HTTP + unit); live deadline purge observed in server audit log (`scheduler:boot:checkout-deadline`). Cannot be VERIFIED until the guest-profile retention policy is decided (AUD-042) | IMPLEMENTED — NOT VERIFIED |
| REQ-021 | Offline TV suppresses expired guest info | `TvDisplay.tsx` | `checkoutDeadline`, `localStorage` | `TV-OFFLINE-EXPIRED-SUPPRESS` and `TV-OFFLINE-CHECKOUT-TRANSITION` PASS (AUD-024 fixed); cache cleared on revoke/401; cache TTL still absent (AUD-034, P2) | VERIFIED |
| REQ-022 | Role dashboards (super admin / manager / reception) | `AdminDashboard.tsx`, `auth.ts` | `users`, `roles` | API roles PASS; only super-admin UI walked | IMPLEMENTED — NOT VERIFIED |
| REQ-023 | Property & room management | `AdminDashboard.tsx`, `RoomEditorModal.tsx`, `server/index.ts` | `properties`, `rooms` (`ux_rooms_property_room_number`) | Room rename/delete + unique room no. FIXED (AUD-017 audit PASS; P1-10b/10c/14f; `P1-ADMIN-ROOM-RENAME-UI`). **Property delete/archive still not implemented** | FAILED |
| REQ-024 | Guest profiles & photographs | `ReservationsPanel.tsx`, `server/index.ts` | `guests`, `media_assets` | Edit/delete/anonymise/photo upload+purge pass at API level (P1-14a/14b/14c, AUD-031); Guest Profiles panel UI not exercised in a browser | IMPLEMENTED — NOT VERIFIED |
| REQ-025 | Stay extension & checkout time config | `RoomEditorModal.tsx`, `ReservationsPanel.tsx` | `PUT /reservations/:id`, `PUT /rooms/:id/stay` | AUD-009 FIXED (audit PASS, P1-9c); checkout time validated HH:MM (P1-10a); extend in browser (`P1-ADMIN-EXTEND-UI`, p1 screenshot 07) | VERIFIED |
| REQ-026 | Live TV preview in dashboard | `TvPreviewModal.tsx` | `POST /api/admin/rooms/:id/preview-token`, iframe `/tv/:id?preview=` | `ADMIN-PREVIEW-IFRAME` PASS (screenshot 13); `TV-ADMIN-PREVIEW` PASS (no localStorage writes) | VERIFIED |
| REQ-027 | Content & display templates | `TemplatesPanel.tsx`, `server/index.ts` | `display_templates` | AUD-002 PASS (property-scoped delete, global = super admin only); `tests/phase4_5` REQ-027 PASS | VERIFIED |
| REQ-028 | Display schedules & screen overrides | `SchedulesPanel.tsx`, `resolveRoomMode`, `scheduler.ts` | `display_schedules`, `screen_overrides` | Schedules CRUD + resolver priority/guest guard (P1-14e); create in browser (`P1-ADMIN-SCHEDULE-UI`, screenshot 06); override expiry in property tz (P1-11c) and pushed at boundary (P1-11b mechanism) | VERIFIED |
| REQ-029 | Media library & protected guest photos | `/api/media/:id`, `/api/admin/upload` | `media_assets` | AUD-004, AUD-018 PASS; AUD-019 FIXED (magic-byte sniffing, audit PASS); guest photos readable only in scope (P1-14c) | VERIFIED |
| REQ-030 | Device pairing, monitoring, revocation | `server/index.ts`, `PairingScreen.tsx` | `devices`, `device_sessions` | AUD-005, `TV-PAIRING-FLOW`, `TV-REVOKE-RETURNS-TO-PAIR` PASS; device status never leaves `online` (AUD-030) | FAILED |
| REQ-031 | Audit logging & monitoring | `logAudit`, `/api/admin/audit` | `audit_logs` | DB-level scoped query only | IMPLEMENTED — NOT VERIFIED |
| REQ-032 | Normalized relational DB (19 entities) | `db/migrations/001…003` | 19 tables | Unique room no. added (migration 003); `special_occasions`/`display_schedules` now used; rooms/properties still JSON blobs, other mirrors write-only | FAILED |
| REQ-033 | Server-side authz & tenant isolation | `server/index.ts` | RBAC | `AUTH-1/2`, `ISO-1`, AUD-001/002/003/010/018 PASS; cross-property `/api/tv` read 401 (AUD-004) | VERIFIED |
| REQ-034 | Enforced revocable device tokens | `resolveTvAccess` (`server/index.ts`) | `device_sessions` | Flag removed, always enforced: AUD-004/005 PASS, `SSE-1` (unauth stream 401), `TV-UNPAIRED-REDIRECT`, `TV-REVOKE-RETURNS-TO-PAIR` PASS | VERIFIED |
| REQ-035 | Token-protected mobile concierge | `/api/guest/:roomId` | guest token | Token no longer in TV payload (AUD-004 PASS; `conciergePath` instead); `LIFE-1`: 200 with token, 401 after checkout; constant-time compare; ends at checkout deadline | VERIFIED |
| REQ-036 | Upload security & dependency hygiene | `server/index.ts` | multer 2 | AUD-019 FIXED: stored MIME from content sniff, non-images rejected (audit PASS); `npm audit` 0 vulnerabilities (2026-12-12, after P1) | VERIFIED |
| REQ-037 | Real-time SSE sync & reconnection | `/api/tv/:id/stream`, `TvDisplay.tsx` | SSE | `SSE-1`, `TV-MAINTENANCE-LIVE-SSE`, `SSE-RECONNECT-AFTER-RESTART` | VERIFIED |
| REQ-038 | iCal & PMS integrations | `server/integrations.ts` | per-property `integration_secrets`, iCal | AUD-003/012/013 PASS; secret rotation verified in browser (screenshot 14); live Airbnb/Booking/PMS endpoints unavailable (no credentials/network) | BLOCKED |
| REQ-039 | Typecheck & production build | `package.json` | `tsc`, `vite` | exit 0 / exit 0 (2026-12-12 audit) | VERIFIED |
| REQ-040 | Dev seed separated from production | `seed-dev.ts`, `db.ts`, `LoginScreen.tsx`, `auth.ts` | — | AUD-023, AUD-023b PASS (prod refuses `ChangeMeNow123!` and placeholder JWT); `ADMIN-LOGIN-PREFILL` PASS; prod bundle contains no demo credentials (grep) | VERIFIED |
| REQ-041 | Automated unit/integration suite | `tests/`, `tests/audit/` | node:test | `npm test` 44/44; `npm run test:audit` 31/31 (p1 logs) | VERIFIED |
| REQ-042 | Automated E2E browser suite | `tests/e2e/*.mjs` | Playwright | P1 suite 7/7, admin flows 2/2; audit suite 22/24 — 2 fail on blocked Unsplash images (AUD-032) | FAILED |
| REQ-043 | 1920×1080 visual comparison vs reference video | — | — | Reference video not available | BLOCKED |
| REQ-044 | Physical TV / Mini PC remote & HDMI-CEC | `android-tv-app/`, `kiosk/` | hardware | No hardware, no Android SDK | BLOCKED |
| REQ-045 | Production Docker deployment | `Dockerfile`, `docker-compose.yml`, `render.yaml` | Docker / Render | Config fixed (AUD-028: required strong `JWT_SECRET`; AUD-029: disk + paid plan in blueprint, pending owner approval); no Docker daemon, Render unreachable | BLOCKED |

## Summary Tally (after P1 remediation — 2026-12-12)
- **Total Mandatory Requirements:** 45
- **VERIFIED:** 29 (**64.4%**) — up from 20 (44.4%) after P0 and 13 (28.9%) at the audit baseline
- **IMPLEMENTED — NOT VERIFIED:** 6 (REQ-002, 004, 020, 022, 024, 031)
- **FAILED:** 5 (REQ-015 AUD-037, REQ-023 property delete/archive, REQ-030 AUD-030, REQ-032 JSON blobs, REQ-042 Unsplash/AUD-032)
- **BLOCKED:** 5 (REQ-009 live MET Norway unreachable, REQ-038 live iCal/PMS endpoints, REQ-043 reference video, REQ-044 hardware, REQ-045 Docker daemon / Render)
- **NOT STARTED:** 0
- **The application is not complete.** P2–P3 items in the audit plan remain open.
