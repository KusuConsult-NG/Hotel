# Independent QA & Technical Audit — Smart Apartment Guest Experience & Hospitality TV Management System

**Audit date:** 2026-12-12
**Audited commit:** `f9ffbe1` (branch `kusu/focused-bell-p63sdr`)
**Auditor stance:** No previous completion claims were relied on. All requirements were checked again against the source, the executed app and executed tests.

---

## 0. Verdict

**The application is NOT complete and is NOT production-ready.**

| Status | Count | % of 45 |
| :--- | :---: | :---: |
| **VERIFIED** (executed evidence in this audit) | **13** | **28.9 %** |
| IMPLEMENTED — NOT VERIFIED | 5 | 11.1 % |
| **FAILED** | **24** | 53.3 % |
| BLOCKED | 3 | 6.7 % |
| NOT STARTED | 0 | 0 % |
| **Total mandatory** | **45** | 100 % |

**Actual verified completion: 13 / 45 = 28.9 %.** The repository claims 41/45 (91.1 %) in `IMPLEMENTATION_STATUS.md` and 43/45 (95.6 %) in `FINAL_AUDIT.md`. Those figures are not supported by evidence (see §4).

### Limitations stated up front
1. **The reference video is not available.** `telegram-cloud-document-4-5827866846501544941.mp4` is not in the repository and was found nowhere on this machine. Visual fidelity against the video could not be checked (REQ-043 → BLOCKED). Layout was judged only against the written descriptions in `VIDEO_FEATURE_INVENTORY.md` and `SCREEN_SPECIFICATIONS.md`. Whether that inventory is accurate cannot be confirmed independently.
2. **Outbound network to `api.met.no`, `images.unsplash.com` and `smart-hotel-tv.onrender.com` is blocked by this sandbox.** Live weather and the claimed Render deployment could not be exercised.
3. **No Docker daemon, no Android SDK and no physical TV / Mini PC were available.**

---

## 1. What was executed

| # | Command / method | Result |
| :--- | :--- | :--- |
| 1 | `npm ci` | 0 vulnerabilities |
| 2 | `npm run typecheck` | exit 0 |
| 3 | `npm test` (existing suite) | 15 / 15 pass |
| 4 | `npm run build` | exit 0 (445.7 kB JS) |
| 5 | **`npm run test:audit`** (new: `tests/audit/http_audit.test.ts`, `tests/audit/lifecycle_audit.test.ts`; boots the real Express app and calls the HTTP API) | **30 tests: 7 pass, 23 fail** |
| 6 | **Browser E2E** `tests/e2e/audit-e2e.mjs` (Playwright/Chromium, 1920×1080, dev-seeded DB served by the real server with the built SPA) | **21 checks: 15 pass, 6 fail** (2 of the 6 fail only because the sandbox blocks Unsplash images) |
| 7 | Real-time (126 s, no fake clock) guest-guide inactivity check | Guide still open at 126 s → **FAIL** |
| 8 | Scheduled-occasion activation on a connected TV | Server resolves `occasion`; TV still shows the Welcome screen 12 s after start → **FAIL** |
| 9 | SSE reconnection after killing and restarting the server process | TV shows offline indicator, reconnects, receives a live update → **PASS** |
| 10 | Uploaded guest portrait (real PNG) rendering, paired vs unpaired TV | Paired: renders. Unpaired (allowed by the shipped config): broken image |
| 11 | Wi-Fi QR decode (jsQR on a pixel screenshot of the TV QR) | Decoded `WIFI:T:WPA;S:DemoApartments_5G;P:dev-wifi-password;;` = expected → **PASS** |
| 12 | Manual source inspection of all server, client, migration, deployment and kiosk files | Findings in §3 |

Logs: `docs/audit-evidence/2026-12-12/logs/`. Screenshots (1920×1080 JPEG): `docs/audit-evidence/2026-12-12/screenshots/`.

---

## 2. Requirement-by-requirement results

Legend: **V** VERIFIED · **INV** IMPLEMENTED — NOT VERIFIED · **F** FAILED · **B** BLOCKED. "Evidence" names a test ID from the logs or a screenshot file.

| Req | Requirement | Implementation location | Verification method | Actual result | Evidence | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| REQ-001 | 16:9 full-screen TV display | `src/components/tv/TvDisplay.tsx` | Browser 1920×1080 render + overflow/clipping scan | No overflow or clipped text on Welcome / Birthday / Checkout / Hotel / Vacant | `01`–`06` screenshots, `TV-WELCOME-LAYOUT` | **V** |
| REQ-002 | Logo, property name, subtitle | `TvDisplay.tsx` L373-392, `PropertySettingsModal.tsx` | Browser render | Name + subtitle render; only the text-logo fallback was exercised. An uploaded logo image was not rendered or checked | `01-welcome` | INV |
| REQ-003 | Personalized greeting, welcome note, DND | `TvDisplay.tsx` L425-437 | Browser + HTTP | `Welcome, Tunde` + DND note render from reservation data | `TV-WELCOME-RENDER`, `LIFE-1` | **V** |
| REQ-004 | Background imagery & guest photos | `TvDisplay.tsx` L283-331, `/api/admin/upload`, `/api/media/:id` | Real PNG upload, paired + unpaired TV | Portrait renders on a paired TV. Default backgrounds are hot-linked Unsplash URLs (`server/db.ts` L498-501) with no fallback: raw alt text appears top-left when they can't load. Unpaired TV (allowed by the shipped config) shows a broken portrait | `13-birthday-uploaded-photo-*`, `TV-WELCOME-IMAGES` | INV |
| REQ-005 | Stay dates, nights, checkout date/time | `TvDisplay.tsx` L76-92, L440-465 | Browser + HTTP | `Sat 12 Dec → Mon 14 Dec`, `2 nights`, `Mon 14 Dec, 11:00 AM` correct | `TV-NIGHTS`, `LIFE-1` | **V** |
| REQ-006 | Amenities + icons | `TvDisplay.tsx` L36-56, L467-480 | Browser | 5 amenities with icons | `01-welcome` | **V** |
| REQ-007 | Wi-Fi SSID/password + functional QR | `WifiQrCard.tsx`, `src/lib/api.ts` `formatWifiQrString` | jsQR decode of the TV pixels + unit | QR decodes correctly for WPA/open. **Security type cannot be configured** (always `WPA` if a password exists; WEP/hidden impossible), contrary to Directive §10 | `TV-WIFI-QR-DECODE` ✔, `AUD-020` ✖ | **F** |
| REQ-008 | Local date/time in property timezone | `TvDisplay.tsx` L201-223 | Browser (UTC 13:58 → displayed 2:58 PM Africa/Lagos) | Correct | `01-welcome` | **V** |
| REQ-009 | Live weather (property location) | `server/weather.ts`, `WeatherCard.tsx` | HTTP + browser with `api.met.no` unreachable | **Fallback invents temperatures and labels them `provider: 'MET Norway'`** with no stale flag. The TV showed "24° … MET Norway" although MET Norway was never reached. Forecast days are grouped by UTC date, not the property timezone. Live API: BLOCKED in this sandbox | `AUD-014`, `TV-WEATHER-PROVENANCE` | **F** |
| REQ-010 | House rules + quiet hours | `TvDisplay.tsx` L493-522 | Browser | Render | `01-welcome` | **V** |
| REQ-011 | `Press ▼` prompt + Guest Guide | `TvDisplay.tsx` L185-199, `GuestGuideModal.tsx` | Browser keyboard | ArrowDown opens the guide; focus ring moves; Escape/Backspace close | `TV-DPAD-GUIDE`, `TV-BACK-KEY`, `02-guest-guide` | **V** |
| REQ-012 | Birthday / special-occasion screen | `TvDisplay.tsx` L426-436 | Browser + uploaded portrait | `Happy Birthday, Amaka` + message + portrait (paired) | `03-birthday`, `13-…-paired` | **V** |
| REQ-013 | Checkout screen, checklist, farewell | `TvDisplay.tsx` L395-422, L495-499 | Browser | Renders as specified | `04-checkout` | **V** |
| REQ-014 | Vacant / offline / maintenance / pairing states | `TvDisplay.tsx`, `PairingScreen.tsx` | Browser | Vacant shows no PII; maintenance applied live over SSE; pairing code shown; offline indicator dot changes | `06`,`07`,`08`, `TV-VACANT`, `TV-MAINTENANCE-LIVE-SSE` | **V** |
| REQ-015 | D-pad, focus, Enter/OK, Back, **inactivity auto-return** | `GuestGuideModal.tsx` L118-137 | Stepped fake clock **and** 126 s real-time run | **Auto-return never fires.** `onClose` is a new inline function on every 1-second clock re-render of `TvDisplay`, so the inactivity timer is re-armed every second. Enter on non-app cards is a no-op. Inactivity timeout is not configurable from any UI. Hardware remote: BLOCKED | `TV-INACTIVITY-AUTORETURN`, `realtime-inactivity.log` | **F** |
| REQ-016 | Reservation lifecycle | `server/db.ts` L795-865, L1288-1323 | HTTP | Happy path works (`LIFE-1`), but: a 2nd reservation can be checked into an occupied room (two `checked_in` at once); a checked-out reservation can be re-checked-in; editing a stay drops `reservationId` so checkout leaves the reservation `checked_in` with a live token; no reservation checkout/cancel/edit endpoints | `AUD-006`,`AUD-007`,`AUD-008`,`AUD-015` | **F** |
| REQ-017 | Guests/reservations + conflict prevention | `server/db.ts` L680-762 | HTTP | Basic overlap → 409 works. **Stay extension bypasses conflict checks** (double booking). Guests from another property accepted. Garbage dates (`'aaa'`→`'zzz'`) accepted. iCal/PMS write directly to the room and skip reservations entirely | `RES-1` ✔; `AUD-009`,`AUD-010`,`AUD-011` ✖ | **F** |
| REQ-018 | Scheduled occasions (start/end) | `resolveRoomMode` L1243-1253; `special_occasions` table | Unit (existing) + live TV | Window logic correct server-side, **but a connected TV never switches when the window opens.** Nothing pushes an update at `activeFrom`. `special_occasions` table never written (0 rows). The admin datetime is interpreted in the *browser's* timezone | `sched-reconnect.log` OCCASION-SCHEDULE-LIVE, `AUD-016` | **F** |
| REQ-019 | Deterministic priority | `server/db.ts` L1205-1257 | Unit (existing 5 asserts) + `AUD-021` | Order maintenance > override > checkout > occasion > welcome > vacant holds | `tests/phase1` priority test | **V** |
| REQ-020 | Checkout PII & photo removal | `checkoutAndPurgeRoom`, `scheduler.ts` | HTTP + scheduler run | Manual checkout clears stay, token, occasion photo. **But:** auto-purge skips any stay whose `modeOverride ≠ auto` (PII kept indefinitely); purge only happens the *next calendar day*, so the guest stays on screen all evening after the deadline; iCal/PMS copy the previous guest's name / occasion / note into the next stay; guest profile PII (name, email, phone, `photo_asset_id`) is never purged | `AUD-012`,`AUD-013`,`AUD-021`,`AUD-022` | **F** |
| REQ-021 | Offline TV suppresses expired guest data | `TvDisplay.tsx` L250-261 | Browser, API blocked, fake clock | Day after checkout: guest hidden ✔. **At 21:00 on checkout day (10 h past the deadline) the offline TV still shows `Welcome, Tunde`**: the client never recomputes the mode and only compares dates. Guest name + guest token are kept in plain `localStorage` with no expiry | `TV-OFFLINE-EXPIRED-SUPPRESS` ✔, `TV-OFFLINE-CHECKOUT-TRANSITION` ✖, `10-offline-checkout-evening` | **F** |
| REQ-022 | Super admin / property admin / reception dashboards | `AdminDashboard.tsx`, `auth.ts` | HTTP roles + browser (super-admin only) | Role gates on the API work (`AUTH-2`). The manager and receptionist UIs were not walked in the browser | `ADMIN-TABS-NO-ERRORS` | INV |
| REQ-023 | Property & room management | `server/index.ts` L962-1057 | HTTP | No room delete/rename, no property delete (the documented `DELETE /api/admin/rooms/:id` is missing). Duplicate room numbers accepted | `AUD-015`,`AUD-017` | **F** |
| REQ-024 | Guest profiles & photographs | `server/index.ts` L807-832 | HTTP + code | Create/list only. No edit/delete endpoints; no guest-photo management (`guests.photo_asset_id` is never set by any code path) | `AUD-015` | **F** |
| REQ-025 | Extend stay, configure checkout time | `RoomEditorModal.tsx`, `PUT /rooms/:id/stay` | HTTP | Extension edits only the room JSON; reservation dates unchanged → double booking | `AUD-009` | **F** |
| REQ-026 | Exact live TV preview | `TvPreviewModal.tsx` (iframe of `/tv/:id`) | Not opened in this audit | — | — | INV |
| REQ-027 | Content / display templates | `TemplatesPanel.tsx`, `/api/admin/templates` | HTTP | Property-A manager deleted property-B's template (200). "Apply" copies 4 property fields only | `AUD-002` | **F** |
| REQ-028 | Display schedules & screen overrides | `screen_overrides` code; `display_schedules` table | HTTP + code | Overrides work (unit). **Display schedules are not implemented at all**: no endpoint, no UI, table never written. Override expiry is never pushed to the TV | `AUD-015`,`AUD-016` | **F** |
| REQ-029 | Media library & protected guest photos | `/api/media/:id`, `/api/admin/upload` | HTTP | Anonymous request to a private photo returns 401 ✔. **But** the guest token leaks via the anonymous TV payload and unlocks the photo; a receptionist can upload private media tagged to another tenant's room; upload trusts the client-declared MIME (HTML stored as `.png`); no media library UI | `AUD-004`,`AUD-018`,`AUD-019` | **F** |
| REQ-030 | Device pairing, monitoring, revocation | `server/index.ts` L395-422, L891-960 | Browser E2E + HTTP | Pairing ✔; revoke pushes TV to `/pair` ✔. **But** with the shipped `REQUIRE_DEVICE_TOKEN=false` a revoked TV simply drops its token and keeps the full payload. `devices.status` is never updated after pairing (fleet table shows "online" forever) | `TV-PAIRING-FLOW`, `TV-REVOKE-RETURNS-TO-PAIR` ✔, `AUD-005` ✖ | **F** |
| REQ-031 | Audit logging & monitoring | `logAudit`, `GET /api/admin/audit` | Unit (existing) | Scoped query works at DB level; HTTP isolation not separately tested | `tests/phase1` | INV |
| REQ-032 | Normalized relational DB (19 entities) | `db/migrations/001_initial_schema.sql`, `server/db.ts` | Schema + code | 19 tables exist, but properties and rooms are JSON blobs (`data_json`); `amenities`, `house_rules`, `guest_guide_content` and `wifi_configurations` are write-only mirrors (never read); `special_occasions` and `display_schedules` are unused; no `UNIQUE(property_id, room_number)`; `users.property_id` has no foreign key | `AUD-016`,`AUD-017` | **F** |
| REQ-033 | Server-side authz & tenant isolation | `server/index.ts` | HTTP | **Cross-tenant writes confirmed:** check-in of another property's reservation (mutation happens, *then* 403); deletion of another property's templates; global PMS secret handed to every manager → injects guests into any property; cross-property guest booking; cross-tenant upload | `AUD-001`,`002`,`003`,`010`,`018` | **F** |
| REQ-034 | Enforced revocable device tokens | `checkDeviceAccess` L207-213 | HTTP | Off by default in `render.yaml`, `docker-compose.yml`, `.env.example` and code. An anonymous request returns guest name, Wi-Fi and the guest token | `AUD-004`,`AUD-005` | **F** |
| REQ-035 | Token-protected mobile concierge | `/api/guest/:roomId` | HTTP | Token check works (`LIFE-1`), **but the token is served to anyone via `/api/tv/:roomId`**; leaked token → concierge 200 | `AUD-004` | **F** |
| REQ-036 | Upload security & dependency hygiene | `multer@2`, `fileFilter` | HTTP + `npm ci` | 0 npm vulnerabilities ✔; MIME check is the client-supplied header only (no magic-byte check) | `AUD-019` | **F** |
| REQ-037 | Real-time SSE sync & reconnection | `/api/tv/:id/stream`, `TvDisplay.tsx` L125-183 | HTTP SSE + browser + server restart | Check-in pushed live; maintenance pushed live; reconnects after a server restart | `SSE-1`, `TV-MAINTENANCE-LIVE-SSE`, `SSE-RECONNECT-AFTER-RESTART` | **V** |
| REQ-038 | iCal & PMS integrations | `server/integrations.ts` | HTTP | Parser works, **but turnover leaks the previous guest** (name/occasion/note copied forward; Airbnb's `SUMMARY:Reserved` reuses the old name); bypasses reservations and conflict checks; one global webhook secret (default `demo-pms-secret`). Live 3rd-party: BLOCKED | `AUD-003`,`AUD-012`,`AUD-013` | **F** |
| REQ-039 | Typecheck + production build | `tsconfig.json`, `vite.config.ts` | Executed | exit 0 / exit 0 | `typecheck.log`, `build.log` | **V** |
| REQ-040 | Dev seed separated from production | `server/seed-dev.ts`, `db.ts` L129-147, `LoginScreen.tsx` L10-18 | Clean `NODE_ENV=production` boot | Zero properties seeded ✔. **But** production creates `admin@smarthoteltv.com / admin123`; the production login page pre-fills it and lists dev seed accounts; `render.yaml` commits a production admin password | `AUD-023`, `ADMIN-LOGIN-PREFILL`, `11-admin-login` | **F** |
| REQ-041 | Automated unit/integration suite (29 scenarios) | `tests/` | Executed + reviewed | Existing 15 tests are DB-function calls only (zero HTTP); the weather test asserts the fabricated fallback *is* "MET Norway"; the Android test greps source strings. The audit suite adds 30 HTTP/lifecycle tests: **23 fail** | `audit_combined.log` | **F** |
| REQ-042 | Automated E2E browser suite | `tests/e2e/audit-e2e.mjs` (added by audit) | Executed | Did not exist in the repo before this audit (earlier "E2E" was manual, with screenshots on another machine). New suite: 6/21 checks fail | `e2e.log`, `e2e-results.json` | **F** |
| REQ-043 | 1920×1080 visual comparison vs reference video | — | — | Reference video not available. 1920×1080 captures were produced, but there was nothing to compare them against | screenshots | **B** |
| REQ-044 | Physical TV / Mini PC remote & HDMI-CEC | `android-tv-app/`, `kiosk/` | — | No hardware; no Android SDK (APK not buildable here). The in-app "HDMI3 1920*1080P @ 60Hz · Key Card Wake" banner is drawn by the web app and is **not** evidence of HDMI-CEC | — | **B** |
| REQ-045 | Production Docker deployment | `Dockerfile`, `docker-compose.yml`, `render.yaml` | — | No Docker daemon here; Render host unreachable. Configuration defects: compose falls back to a public `JWT_SECRET` the server accepts; `render.yaml` uses the free plan with no persistent disk, so SQLite and uploads are lost on every redeploy/restart | — | **B** |

### Mandatory test list (Directive §12) — actual outcome

| # | Scenario | Outcome |
| :- | :--- | :--- |
| 1 | Administrator login | PASS (`AUTH-1`) |
| 2 | Unauthorized access prevention | PASS for 401/403 basics; **FAIL** for cross-tenant writes (`AUD-001/002/003/010/018`) |
| 3 | Property & room creation | PASS; **FAIL** duplicate room numbers (`AUD-017`) |
| 4 | Guest registration | PASS (`LIFE-1`) |
| 5 | Reservation creation | PASS; **FAIL** date validation (`AUD-011`) |
| 6 | Conflicting reservation prevention | PASS basic (`RES-1`); **FAIL** via extension (`AUD-009`) |
| 7 | Guest check-in | PASS; **FAIL** state guards (`AUD-006/007`) |
| 8 | Correct welcome screen activation | PASS (`LIFE-1`, browser) |
| 9 | Correct guest information | PASS manual path; **FAIL** iCal/PMS turnover (`AUD-012/013`) |
| 10 | Accurate reservation dates | PASS |
| 11 | Accurate number of nights | PASS |
| 12 | Wi-Fi QR decoding | PASS (pixel decode); **FAIL** security type (`AUD-020`) |
| 13 | Weather integration | **FAIL** fabricated fallback (`AUD-014`); live BLOCKED |
| 14 | Birthday screen scheduling | **FAIL** on a live TV (no push at window start) |
| 15 | Guest photograph rendering | PASS paired; broken when unpaired (shipped config) |
| 16 | Checkout reminder activation | PASS on date; **FAIL** after deadline (`AUD-021`) |
| 17 | Guest checkout | PASS; **FAIL** after a stay edit (`AUD-008`) |
| 18 | Removal of previous guest information | **FAIL** (`AUD-012/013/022`) |
| 19 | New guest assignment | PASS manual path; **FAIL** via iCal/PMS |
| 20 | Device pairing | PASS (browser) |
| 21 | Device revocation | PASS with token; **FAIL** shipped config (`AUD-005`) |
| 22 | Live screen updates | PASS |
| 23 | Device reconnection | PASS |
| 24 | Offline behaviour | PARTIAL: next-day suppression PASS; checkout-evening **FAIL** |
| 25 | Application restart recovery | PASS (`RESTART-1`, SSE reconnect) |
| 26 | Remote-control navigation | Keys PASS; inactivity **FAIL**; hardware BLOCKED |
| 27 | Cross-property data isolation | **FAIL** |
| 28 | Error handling | PARTIAL: 400/401/404/409 JSON present; invalid dates accepted; TV client reports every 401 as "Room not found" |
| 29 | Production build | PASS |

---

## 3. Defect list

Severity: **S1** critical (security/privacy breach or data loss), **S2** major (requirement broken), **S3** minor. "Exec" = reproduced by an executed test; "Code" = found by code inspection only.

| ID | Sev | Req | Defect | Location | Proof |
| :--- | :-: | :--- | :--- | :--- | :--- |
| AUD-001 | S1 | 033 | Check-in mutates another tenant's room **before** `canAccessProperty`; the caller gets 403 but the guest is already on that property's TV | `server/index.ts` L873-889 | Exec |
| AUD-002 | S1 | 027/033 | `DELETE /api/admin/templates/:id` has no property scope | `server/index.ts` L599-610 | Exec |
| AUD-003 | S1 | 033/038 | One global PMS secret, returned to every manager in `/api/state`; webhook accepts any `roomId` → cross-tenant guest injection. Defaults to `demo-pms-secret` | `server/index.ts` L86, L693-696, L524-537 | Exec |
| AUD-004 | S1 | 034/035/029 | Shipped config lets anyone `GET /api/tv/:roomId` (predictable slugs) → guest name, Wi-Fi password **and guest token** → concierge access + private photos | `index.ts` L87, L207-213; `render.yaml`, compose, `.env.example` | Exec |
| AUD-005 | S1 | 030/034 | Revocation ineffective by default: a tokenless request still gets the full payload | same | Exec |
| AUD-023 | S1 | 040 | Production boot creates `admin@…/admin123`; login page pre-fills it and lists dev accounts; `render.yaml` commits the prod admin password | `db.ts` L129-147, `LoginScreen.tsx` L10-18, `render.yaml` | Exec |
| AUD-028 | S1 | 045 | `docker-compose.yml` falls back to the public `JWT_SECRET` string `change-me-to-a-32-char-production-secret` (≥16 chars, so accepted) → anyone can forge super-admin tokens | `docker-compose.yml` L10, `auth.ts` L11 | Code |
| AUD-029 | S1 | 045/032 | `render.yaml` free plan with no disk: SQLite DB and uploads are wiped on every deploy/restart, so persistence fails in the claimed "live" deployment | `render.yaml` | Code |
| AUD-012 | S1 | 020/038 | iCal turnover shows the previous guest's name, birthday takeover and private note to the next guest | `integrations.ts` L137-158 | Exec |
| AUD-013 | S1 | 020/038 | PMS `check_in` of a new guest inherits the previous guest's occasion + note | `integrations.ts` L228-262 | Exec |
| AUD-022 | S1 | 020 | Auto-purge skips stays with `modeOverride ≠ auto` → guest PII kept indefinitely | `scheduler.ts` L33 | Exec |
| AUD-014 | S1 | 009 | Fabricated weather labelled "MET Norway" with no stale/fallback flag ("hiding errors", "hardcoded weather") | `weather.ts` L28-58, L148-151 | Exec |
| AUD-006 | S2 | 016 | Second reservation can be checked into an occupied room; two `checked_in` reservations for one room | `db.ts` L795-865 | Exec |
| AUD-007 | S2 | 016 | Checked-out reservation can be checked in again (no state machine) | `db.ts` L795-865 | Exec |
| AUD-008 | S2 | 016 | Room editor save drops `reservationId`/`guestId`; checkout then leaves the reservation `checked_in` with a live guest token | `RoomEditorModal.tsx` L80-96, `db.ts` L1300 | Exec |
| AUD-009 | S2 | 017/025 | Stay extension doesn't update the reservation → double booking | `PUT /rooms/:id/stay` | Exec |
| AUD-010 | S2 | 017/033 | Reservation accepts a guest from another property | `index.ts` L839-871 | Exec |
| AUD-011 | S2 | 017 | No date validation (lexical compare only) | `db.ts` L720 | Exec |
| AUD-015 | S2 | 016/023/024/028 | Missing endpoints: reservation checkout/edit/cancel, guest edit/delete, room delete, schedules, occasions | `server/index.ts` | Exec |
| AUD-016 | S2 | 018/028/032 | `special_occasions` & `display_schedules` never used; display scheduling not implemented | `db.ts` | Exec |
| AUD-017 | S2 | 023/032 | Duplicate room numbers accepted (no unique constraint) | migration 001 | Exec |
| AUD-018 | S2 | 029/033 | Upload doesn't check the room's property against the caller | `index.ts` L1196-1229 | Exec |
| AUD-019 | S2 | 036 | Upload trusts the client MIME; no content sniffing | `index.ts` L108-118 | Exec |
| AUD-020 | S2 | 007 | Wi-Fi security type / hidden SSID not configurable; WEP networks get an invalid QR | `api.ts` `formatWifiQrString`, `db.ts` L434 | Exec |
| AUD-021 | S2 | 020/021 | Checkout ignores the checkout *time*: the guest is shown until the next-day purge | `db.ts` L1239, `scheduler.ts` L38-47 | Exec |
| AUD-024 | S2 | 021 | Offline TV never recomputes the mode; on checkout evening it still shows `Welcome, <guest>` | `TvDisplay.tsx` L250-261 | Exec (browser) |
| AUD-025 | S2 | 015 | Guest-guide inactivity auto-return never fires (timer re-armed every second) | `TvDisplay.tsx` L544-550 + `GuestGuideModal.tsx` L118-137 | Exec (real-time) |
| AUD-027 | S2 | 018/028 | Scheduled occasion start and override expiry are never pushed; a connected TV stays on the old screen | `scheduler.ts` (no time-boundary broadcast) | Exec (browser) |
| AUD-030 | S2 | 030 | `devices.status` never leaves `online`; heartbeat updates `rooms.data_json` only | `db.ts` (no `UPDATE devices` except revoke) | Code |
| AUD-031 | S2 | 024 | No guest photograph management (`guests.photo_asset_id` never written) | `db.ts`, `ReservationsPanel.tsx` | Code |
| AUD-032 | S2 | 004 | Default backgrounds hot-linked from `images.unsplash.com`; raw alt text shown when blocked; no offline/local fallback | `db.ts` L498-501, `TvDisplay.tsx` L321-328 | Exec (browser) |
| AUD-033 | S3 | 029 | Admin JWT put in URLs (`?authToken=`) for media & admin SSE (`?token=`): leaks to logs/history/Referer | `api.ts` L265-272, `TvDisplay.tsx` L284-292, `index.ts` L542 | Code |
| AUD-034 | S3 | 021 | TV cache keeps guest name + guest token in `localStorage` indefinitely | `api.ts` L109-125 | Code |
| AUD-035 | S3 | 009 | Forecast days bucketed by UTC date, not the property timezone; fallback uses the server's local hour | `weather.ts` L110-131, L31 | Code |
| AUD-036 | S3 | 018 | Occasion window uses the admin browser's timezone, not the property's | `RoomEditorModal.tsx` L93-94 | Code |
| AUD-037 | S3 | 015 | Enter/OK on non-app guide cards does nothing; app tiles `window.open` (leaves kiosk on Mini PC) | `GuestGuideModal.tsx` L101-116, L176-181 | Code |
| AUD-038 | S3 | 044 | Simulated "HDMI3 … Key Card Wake" OSD rendered by the web app; must not be presented as hardware verification | `TvDisplay.tsx` L339-348 | Code |
| AUD-039 | S3 | 028 | TV client maps 401 (revoked/invalid token) to "Room not found" | `api.ts` L145-153 | Code |
| AUD-040 | S3 | — | TV route defaults to fixture slug `mini-duplex-1`; unauthenticated `/api/tv/:id/event` allows analytics spoofing; PMS secret comparison not constant-time | `TvDisplay.tsx` L96, `index.ts` L425, L526 | Code |
| AUD-041 | S3 | 044 | Android app: `usesCleartextTraffic=true`, emulator start URL `10.0.2.2`, JS bridge exposed to any loaded origin; not buildable here | `AndroidManifest.xml`, `MainActivity.kt` | Code |
| AUD-042 | S2 | 020 | Retention of guest PII in `guests`, `service_requests.guest_name` and audit `details` after checkout is undefined. Needs an owner decision (CRM retention vs. "guest information cleared") | `db.ts` | Code — **decision required** |

---

## 4. Inaccurate or unverifiable completion claims in the repository

| Claim | Location | Finding |
| :--- | :--- | :--- |
| "43/45 VERIFIED (95.6 %) … LIVE PRODUCTION DEPLOYMENT VERIFIED ON RENDER … live MET Norway weather" | `FINAL_AUDIT.md` §1 | Contradicted by its own §4 ("Run `docker compose up` … to verify REQ-045", "Test live MET Norway … REQ-009"); 24 requirements fail here |
| "41/45 (91.1 %)" | `IMPLEMENTATION_STATUS.md`, `FEATURE_TRACEABILITY_MATRIX.md` summary | The matrix's own rows list only 1 VERIFIED, 18 IMPLEMENTED — NOT VERIFIED, 14 FAILED, 9 NOT STARTED and 3 BLOCKED, so the summary contradicts the rows |
| "All 29 automated tests execute and pass" | `ACCEPTANCE_CRITERIA.md` §8 | Only 15 tests exist; none is HTTP-level |
| "120s Inactivity Auto-Return … PASS" | `IMPLEMENTATION_STATUS.md` Phase 3 | Auto-return does not work (AUD-025) |
| Weather "offline fallback verified" | `TEST_RESULTS.md`, `tests/phase2_3.test.ts` | The test asserts fabricated data is attributed to "MET Norway", so it locks the defect in place |
| "DEF-007 … verified" (Android) | `KNOWN_ISSUES.md`, `tests/phase2_3.test.ts` | Verified only by `src.includes('…')` string matching; the APK was never built or run |
| Browser E2E evidence | `TEST_RESULTS.md`, `FINAL_AUDIT.md` | Screenshot paths point at `/Users/mac/.gemini/antigravity/...` on another machine; not in the repo; not reproducible |
| "All Software Defects Resolved" | `KNOWN_ISSUES.md` | 30 defects reproduced by executed tests in this audit |
| Video "inspected directly via multimodal frame & audio analysis" | `VIDEO_FEATURE_INVENTORY.md` | Video not in repository; claim cannot be verified |
| "Strict property isolation" | `ARCHITECTURE.md` §3 | AUD-001/002/003/010/018 |
| Endpoints listed as part of the API | `API_SPECIFICATION.md` | Reservation checkout, guest PUT/DELETE, room DELETE, schedules: not implemented (AUD-015) |
| "Current Audit Gap … 6 tables" | `DATABASE_SCHEMA.md` | Stale; the doc doesn't describe the implemented (hybrid JSON) schema |

---

## 5. Prioritized remediation plan

**P0 — Stop-ship (security / privacy). Do before any further deployment, and take down or lock the Render deployment if it holds real guest data.**
1. Make device tokens mandatory (remove `REQUIRE_DEVICE_TOKEN`, or default it to true in code and every config). Never include `guestToken` in the TV payload; mint a separate, short-lived concierge URL server-side. (AUD-004/005)
2. Move every authorization check *before* mutation; add property scope to template delete, upload, reservation guest lookup. Add HTTP-level isolation tests per endpoint. (AUD-001/002/010/018)
3. Per-property PMS webhook secrets, never returned to the browser; webhook must resolve the room within that secret's property; constant-time compare; no default secret. (AUD-003)
4. Remove the admin bootstrap default password: require `DEFAULT_ADMIN_PASSWORD` in production or generate a one-time password printed once; remove pre-fill and demo-account buttons from production builds; rotate and remove the password from `render.yaml`; drop the compose `JWT_SECRET` fallback and refuse to boot without a strong secret. (AUD-023/028)
5. Persistent storage for the deployment (Render disk or managed Postgres + object storage), or stop calling it a live deployment. (AUD-029)
6. iCal/PMS turnover: build each new stay from scratch; never inherit name/occasion/note; route integrations through `reservations` with conflict checks. (AUD-012/013)
7. Weather: return `{ available:false }` / `stale:true` on failure and show "Weather unavailable" or "Last updated hh:mm" on the TV; never fabricate values; bucket days by property timezone. (AUD-014/035)
8. Purge logic: auto-checkout at the reservation's checkout *deadline* in the property timezone, independent of `modeOverride`. Decide the guest-profile retention policy. (AUD-021/022/042)

**P1 — Core lifecycle correctness**
9. Real reservation state machine (`created → checked_in → checked_out | cancelled`) with guards; one active stay per room; reservation-level checkout/cancel/edit/extend endpoints that recheck conflicts and keep the room's stay synced. Make `reservations` the single source of truth and derive `room.stay`. (AUD-006/007/008/009/011/015)
10. Validate ISO dates and checkout time format; add `UNIQUE(property_id, room_number)`. (AUD-011/017)
11. Server-side time-boundary scheduler: compute each room's next transition (occasion start/end, override expiry, checkout deadline) and push SSE at that instant. Mirror the priority resolution on the client so offline TVs transition and suppress PII at the deadline. (AUD-024/027)
12. Fix inactivity: wrap `onClose` in `useCallback` (or use a ref) and make the timeout a property setting; add a regression test. (AUD-025)
13. Wi-Fi security type (WPA/WPA2/WPA3/WEP/nopass) and hidden flag in the data model, UI and QR encoder. (AUD-020)
14. Guest profile edit/delete + guest photo upload/purge; room delete/rename; display schedules feature (CRUD + resolver) or formally descope it with approval. (AUD-015/016/031)

**P2 — Robustness & integrity**
15. Content-sniff uploads (magic bytes) and re-encode images. (AUD-019)
16. Real device heartbeats → `devices.status/last_heartbeat_at`; offline after N missed beats. (AUD-030)
17. Bundle default background images locally; render a gradient fallback on image error. (AUD-032)
18. Move tokens out of URLs (short-lived signed media URLs; SSE via cookie or one-time ticket); add a TTL to the TV cache and clear it on revoke/checkout. (AUD-033/034)
19. Normalize properties/rooms (or document the JSON design as an approved decision) and read from the relational tables actually created. (REQ-032)

**P3 — Verification & documentation**
20. Add `test:audit` and the E2E suite to CI; replace the weather and Android string-grep tests with behavioural tests; build the APK in CI.
21. Make the reference video available in the repo (or an access-controlled store) and run the REQ-043 visual comparison.
22. Hardware pilot (REQ-044) and Docker/Render verification with recorded output (REQ-045).
23. Rewrite `FINAL_AUDIT.md`, `IMPLEMENTATION_STATUS.md`, `KNOWN_ISSUES.md`, `API_SPECIFICATION.md` and `DATABASE_SCHEMA.md` to match reality after each fix.

---

## 6. How to reproduce

```bash
npm ci && npm run typecheck && npm test && npm run build
npm run test:audit          # 30 HTTP/lifecycle tests; 23 currently fail (= confirmed defects)
```

Browser E2E (needs Playwright + Chromium, `jsqr`, `pngjs` resolvable):

```bash
DB_PATH=/tmp/audit/hotel.db npx tsx server/seed-dev.ts
DB_PATH=/tmp/audit/hotel.db PORT=3201 npx tsx server/index.ts &
BASE=http://localhost:3201 OUT=/tmp/audit/shots node tests/e2e/audit-e2e.mjs
```

## 7. Post-audit P0 remediation (2026-12-12)

All eight P0 plan items were implemented and re-tested with the audit's own suites (details: `docs/TEST_RESULTS.md`, evidence `docs/audit-evidence/2026-12-12-p0-fixes/`).

| Plan item | Defects | Change | Result |
| :--- | :--- | :--- | :--- |
| 1 Device tokens | AUD-004/005 | No opt-out flag; TV read = device token, 15-min preview token or in-scope admin Bearer; payload strips guest token/ids/integration fields; `conciergePath` instead | PASS |
| 2 Authz before mutation | AUD-001/002/010/018 | Reservation looked up and scoped before check-in; template delete scoped; guest must belong to room's property; upload room/property/category validated | PASS |
| 3 PMS secrets | AUD-003 | Per-property hashed secrets (migration 002), rotation endpoint shows plaintext once, room resolved inside the secret's property, no default | PASS |
| 4 Default credentials | AUD-023/028 | No `admin123`; env password validated or random one-time password; prod deactivates default-password accounts; weak/placeholder `JWT_SECRET` aborts boot; login not pre-filled, dev accounts only in dev builds; configs fixed; reset CLI | PASS |
| 5 Persistence | AUD-029 | `render.yaml`: paid plan + 1 GB disk at `/app/data` | Config only — **owner cost approval needed**; not deployed |
| 6 Turnover | AUD-012/013 | New booking ⇒ purge + fresh stay + new token; same booking keeps personalisation; client-supplied tokens ignored | PASS |
| 7 Weather | AUD-014/035 | `live/stale/unavailable`, nothing fabricated, property-tz days, honest card | PASS (live provider BLOCKED) |
| 8 Deadline purge | AUD-021/022/024 | Checkout deadline in property tz; 60 s purge regardless of mode; client hides guest at deadline offline | PASS; retention policy AUD-042 **open (owner decision)** |

Fixed in passing: AUD-006, 007, 008, 011, 025, 039, part of 040. Matrix after remediation: **20/45 VERIFIED (44.4 %)**, 5 IMPLEMENTED — NOT VERIFIED, 15 FAILED, 5 BLOCKED. P1–P3 items remain open; **the application is not complete.**

## 8. Post-audit P1 remediation (2026-12-12)

Plan items 9–14 were addressed. Evidence: `docs/audit-evidence/2026-12-12-p1-fixes/`; results in `docs/TEST_RESULTS.md` (P1 section).

| Plan item | Defects | Change | Re-verification |
| :--- | :--- | :--- | :--- |
| 9 Reservation state machine | AUD-006/007/008/009/011/015 | Transitions created→checked_in/cancelled, checked_in→checked_out; `PUT /reservations/:id`, `POST …/cancel`, `POST …/checkout`; every live stay (manual, iCal, PMS) is backed by a `checked_in` reservation, so it is part of conflict checks | P1-9a…9e; audit AUD-009/015 PASS; `P1-ADMIN-EXTEND-UI` |
| 10 Validation + unique rooms | AUD-011/017 | ISO dates, HH:MM checkout time, valid IANA timezone; zoneless datetimes read in property tz; `UNIQUE(property_id, room_number COLLATE NOCASE)` with legacy de-dupe (migration 003) | P1-10a…10c; audit AUD-017 PASS |
| 11 Time-boundary push + offline mirror | AUD-024/027 | Scheduler re-arms at the next mode boundary (≤60 s); payload carries `modeTimeline`; TV follows it offline | P1-11a…11c (real clock); `P1-TV-OCCASION-LIVE-SWITCH`, `P1-TV-OFFLINE-TIMELINE` |
| 12 Inactivity setting | AUD-025 | `guideInactivitySeconds` (15–600 s) per property | P1-12; `P1-TV-INACTIVITY-SETTING` |
| 13 Wi-Fi security | AUD-020 | WPA/WPA3 (`T:SAE`)/WEP/nopass + hidden flag; room overrides | P1-13a/13b; audit AUD-020 PASS; `P1-TV-WIFI-QR-SECURITY` |
| 14 Guests, rooms, schedules | AUD-015/016/031 | Guest edit/delete (anonymise when history exists) and photo upload/purge; room rename/delete; occasions in `special_occasions`; display schedules CRUD + resolver | P1-14a…14f; audit AUD-016 PASS; `P1-ADMIN-SCHEDULE-UI`, `P1-ADMIN-ROOM-RENAME-UI` |

Fixed in passing: AUD-019 (upload magic-byte sniffing, P2). Gates: typecheck exit 0, `npm test` 44/44, `npm run test:audit` 31/31, build exit 0. Matrix after P1: **29/45 VERIFIED (64.4 %)**, 6 IMPLEMENTED — NOT VERIFIED, 5 FAILED (REQ-015 AUD-037, REQ-023 property delete/archive missing, REQ-030 AUD-030, REQ-032 JSON blobs, REQ-042 AUD-032), 5 BLOCKED. P2–P3 items and the AUD-042 retention decision remain open; **the application is not complete.**

## 9. Post-audit P2 remediation (2026-12-12)

Plan items 15–19 were addressed. Evidence: `docs/audit-evidence/2026-12-12-p2-fixes/`; results in `docs/TEST_RESULTS.md` (P2 section).

| Plan item | Defects | Change | Re-verification |
| :--- | :--- | :--- | :--- |
| 15 Sniff + re-encode uploads | AUD-019 | After magic-byte sniffing, every image is decoded and re-encoded with sharp (auto-rotate, max edge 2560, metadata stripped, 50 MP input cap; GIF→PNG). The original upload is always deleted; undecodable files get 400 | P2-15a/b |
| 16 Device heartbeats | AUD-030 | `POST /api/tv/:roomId/heartbeat` every 60 s; an open stream also counts. Sweep every 30 s marks devices offline after 3 missed beats (`DEVICE_OFFLINE` audit, `device_status` admin event). A beat never un-revokes and never overrides maintenance | P2-16a/b; `P2-ADMIN-FLEET-OFFLINE` |
| 17 Local backgrounds | AUD-032 | Five default backgrounds bundled under `public/backgrounds/`; migration 004 rewrites the legacy Unsplash defaults; TV falls back to a gradient on image error | P2-17; `P2-TV-LOCAL-IMAGES`, `P2-TV-HERO-FALLBACK`; audit E2E 24/24 |
| 18 Tokens out of URLs + cache TTL | AUD-033/034 | API reads credentials from headers only. Media: HMAC-signed URLs (TV 12 h, admin 10 min). SSE: single-use 60 s stream tickets, client reconnects with a fresh ticket. Concierge token moved from the address bar to sessionStorage + header. TV cache v2: 7-day TTL, guest data dropped after 24 h or past checkout | P2-18a–d; `P2-TV-NO-TOKEN-URLS`, `P2-ADMIN-NO-TOKEN-URLS`, `P2-SSE-RECONNECT-AFTER-RESTART` |
| 19 Normalize properties/rooms | REQ-032 | Migration 004: settings to columns, lists to child tables (new `checkout_checklist_items`), `data_json` dropped. The stay is derived from the room's single `checked_in` reservation (partial UNIQUE index) + guest + active occasion | P2-19a/b/c |

Gates: typecheck exit 0, `npm test` 56/56, `npm run test:audit` 31/31, build exit 0, `npm audit` 0. Matrix after P2: **34/45 VERIFIED (75.6 %)**, 4 IMPLEMENTED — NOT VERIFIED (REQ-002, 020, 022, 031), 2 FAILED (REQ-015 AUD-037, REQ-023 property delete/archive), 5 BLOCKED.

Residual URL credentials (documented, not regressions): the dashboard preview iframe still loads `/tv/:id?preview=<15-min token>` (the TV page moves it into a header); the concierge QR code is a capability link `/guest/:id?t=…` (stripped from the address bar on load). P3 items, AUD-036/037/038/040/041 and the AUD-042 retention decision remain open; **the application is not complete.**

## 10. Remaining FAILED requirements fixed (2026-12-12)

Evidence: `docs/audit-evidence/2026-12-12-final-fixes/`; results in `docs/TEST_RESULTS.md`.

| Item | Defect | Change | Re-verification |
| :--- | :--- | :--- | :--- |
| REQ-015 | AUD-037 | OK/Enter opens the focused guide card in a detail view; Back/OK/▲ return to the grid before Back closes the guide; ▲/▼ move by row and the focused card scrolls into view. App tiles launch only through the Android bridge; without it the guest gets a cast hint — no `window.open`, so a Mini PC kiosk never leaves the TV page | `FINAL-TV-GUIDE-ENTER-DETAIL`, `-APP-NO-POPUP`, `-ANDROID-BRIDGE` (stub); source guard in `tests/remaining_failures.test.ts` |
| REQ-023 | Property delete/archive missing | Migration 005 (`archived_at`, `archived_by`). `POST /api/admin/properties/:id/archive` and `/restore`, `DELETE /api/admin/properties/:id` (super admin). Archive needs no residents and no open reservations, revokes all TVs, makes the property read-only (route guard + DB guard, iCal sync skipped). Delete needs archive + the typed name, removes all property data and media files, deactivates its staff; audit log kept (AUD-042) | R23-a…e; `FINAL-ADMIN-PROPERTY-ARCHIVE-UI`, `-RESTORE-UI`, `-DELETE-UI` |

Also fixed: device tokens could collide when one room was paired twice within a second (random `jti`).

Gates: typecheck exit 0, `npm test` 62/62, `npm run test:audit` 31/31, build exit 0, `npm audit` 0; browser suites final 6/6, audit 24/24, P1 7/7, P2 7/7, admin flows 2/2, SSE reconnect pass. Matrix: **36/45 VERIFIED (80.0 %)**, 4 IMPLEMENTED — NOT VERIFIED (REQ-002, 020, 022, 031), **0 FAILED**, 5 BLOCKED. **The application is not complete**: the four unverified requirements need evidence (REQ-020 also needs the AUD-042 retention decision) and the five blocked ones need hardware, network, credentials or the reference video.

## 11. Verification pass (2026-12-12)

Evidence: `docs/audit-evidence/2026-12-12-verification/`; results in `docs/TEST_RESULTS.md`.

| Requirement | Result |
| :--- | :--- |
| REQ-002 | VERIFIED — uploaded logo shown live on the TV (`VERIFY-TV-LOGO-UPLOAD`) |
| REQ-022 | VERIFIED — manager and receptionist dashboards walked; receptionist checked a guest in (`VERIFY-ROLE-MANAGER-UI`, `VERIFY-ROLE-RECEPTION-UI`) |
| REQ-031 | VERIFIED — audit log UI shows actor/date/details, scoped per property (`VERIFY-AUDIT-LOG-UI`) |
| REQ-020 | Purge verified end to end (`VERIFY-CHECKOUT-PURGE-E2E`); stays IMPLEMENTED — NOT VERIFIED because guest profiles and audit details naming the guest are kept after checkout, which is the open owner decision AUD-042 |

New defect **AUD-043 (S1, REQ-033)** found and fixed: managers/receptionists could be created without a property and then had access to every property. Fixed by validation at creation, deny-by-default scoping and migration 006 (deactivates such accounts). Covered by ISO-UNSCOPED-a/b, which fail on the previous code.

Gates: typecheck exit 0, `npm test` 67/67, `npm run test:audit` 31/31, build exit 0, `npm audit` 0; browser suites verify 5/5, final 6/6, audit 24/24, P1 7/7, P2 7/7, admin flows 2/2, SSE reconnect pass. Matrix: **39/45 VERIFIED (86.7 %)**, 1 IMPLEMENTED — NOT VERIFIED (REQ-020, owner decision), 0 FAILED, 5 BLOCKED. **The application is not complete.**

## 12. Erase at checkout (2026-12-12)

The owner decided AUD-042 / DEC-014: **erase guest personal data at checkout** (DEC-031). `eraseGuestAfterStay` runs on every checkout path once the guest has no other open booking and erases the profile name, email, phone and photo, welcome notes, greeting names, and the guest's name/contact in service requests and in audit details for their rooms (replaced by `guest <id>`); stay dates and the action trail remain. Unit ERASE-a/b/c (fail on the previous code) and the stricter browser check `VERIFY-CHECKOUT-PURGE-E2E` pass; all gates and regression suites are green (`docs/TEST_RESULTS.md`).

REQ-020 → **VERIFIED**. Matrix: **40/45 VERIFIED (88.9 %)**, 0 implemented-not-verified, 0 FAILED, 5 BLOCKED (live weather, live iCal/PMS, reference video, hardware, Docker/Render). Remaining gaps are listed in `docs/KNOWN_ISSUES.md` (cancelled-only guests, guests checked out before this change). **The application is not complete** while the blocked items stand.

## 13. Erasure for cancelled and past guests (2026-12-12)

DEC-032 closes the two gaps left by §12: a guest whose only booking is cancelled is erased at cancellation, and guests whose stays ended before erase-at-checkout are erased once when the server starts (idempotent). Erased profiles cannot be booked again and are hidden from the booking form. Unit ERASE-d/e fail on the previous code and pass; browser checks `ERASE-STARTUP-CLEANUP` and `ERASE-CANCEL-UI` pass; all gates and regression suites are green. **Deployment note:** the first start of this version on an existing database permanently erases those past guests. Matrix unchanged: 40/45 VERIFIED, 0 FAILED, 5 BLOCKED. **Not complete** while the blocked items stand.

## 14. P3 pass (2026-12-12)

| Item | Result |
| :--- | :--- |
| AUD-036 | Occasion windows already used the property timezone; the remaining UTC "today" defaults in the room editor and reservation form now use the property calendar (P3-TZ) |
| AUD-038 | The TV no longer renders a fake "HDMI3 1920*1080P @ 60Hz · Key Card Wake" OSD; it shows "Welcome / Display ready" (`P3-TV-WAKE-NOTICE`) |
| AUD-040 | Analytics already required a device token and the PMS secret compare was constant-time; the last fixture default (`mini-duplex-1` in the concierge route) is removed |
| AUD-041 | Kiosk server fixed at build time, HTTPS required for release, cleartext only in debug to the emulator host, JS bridge and navigation limited to the server, package names validated; rules unit-tested on the JVM (6/6). debug APK built in CI; not run on a TV |
| Known issue: JWT after deactivation | Fixed: tokens follow the live account (P3-JWT-a/b/c, fail on the previous code) |
| Known issue: Google Fonts CDN | Fixed: fonts bundled; TV makes no third-party requests |
| Plan item 20 | `.github/workflows/ci.yml`: gates, all browser suites, Android JUnit + debug APK — all three jobs green in GitHub Actions run 49033790873 (https://github.com/KusuConsult-NG/Hotel/actions/runs/49033790873) |
| Plan items 21–22 | Still BLOCKED (reference video, hardware pilot, Docker/Render) |

Matrix unchanged: **40/45 VERIFIED**, 0 FAILED, 5 BLOCKED. **The application is not complete** while the blocked items stand.


## 15. Unblocking checks (2026-12-13)

| Item | Result |
| :--- | :--- |
| REQ-009 live weather | **VERIFIED** — live MET Norway data in CI matches MET's raw response for two locations and timezones (`tests/live/live_network.test.ts`) |
| REQ-045 Docker deployment | **VERIFIED** — production image smoke in CI and locally (`tests/deploy/docker-smoke.sh`); HEALTHCHECK defect on IPv6 hosts fixed. Render hosting not deployed (DEC-013, owner approval) |
| REQ-038 iCal / PMS | Still **BLOCKED** for the property's own Airbnb/Booking.com/PMS feeds; a real public iCal feed is now verified end to end. **New S2 defect found and fixed:** SSRF through the room iCal URL (DEC-036) |
| REQ-044 TV hardware | Still **BLOCKED** for the physical remote and HDMI-CEC; Android TV emulator E2E 11/11 with the real APK and Android key events. **New S2 defect found and fixed:** a TV reopened the pairing page after a restart (DEC-038). Deployment rule added: kiosk as home app (DEC-037) |
| REQ-043 reference video | Still **BLOCKED** — the video is not in the repository or this environment |
| CI | Three new jobs (live-network, docker, android-emulator); all six jobs green in run 49060141676 |

Matrix: **42/45 VERIFIED (93.3 %)**, 0 FAILED, 3 BLOCKED. **The application is not complete** while REQ-038, REQ-043 and REQ-044 are blocked.
