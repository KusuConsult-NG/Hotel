# Known Issues, Defects & Blockers

> **⚠ SUPERSEDED by the Independent Audit of 2026-12-12** (`docs/INDEPENDENT_AUDIT_2026-12-12.md`). Audited result: **13/45 VERIFIED (28.9 %)**, 5 implemented-not-verified, 24 FAILED, 3 BLOCKED. The completion figures below were not reproducible and must not be relied on.

> **Unblocking checks — 2026-12-13.** REQ-009 (live MET Norway weather) and REQ-045 (Docker production smoke) VERIFIED in GitHub Actions; live public iCal feed verified and an iCal SSRF hole fixed; Android TV emulator E2E 11/11, which found and fixed a TV losing its pairing on restart. Matrix: **42/45 VERIFIED (93.3 %)**, 0 FAILED, 3 BLOCKED (REQ-038 own OTA/PMS feeds, REQ-043 reference video, REQ-044 hardware). See `docs/INDEPENDENT_AUDIT_2026-12-12.md` §15. **Not complete.**

> **P3 pass — 2026-12-12.** AUD-036/038/040/041 fixed, staff tokens follow the live account, fonts bundled, Android kiosk rules unit-tested, CI workflow added. Matrix unchanged at **40/45 VERIFIED**, 0 FAILED, 5 BLOCKED. See `docs/INDEPENDENT_AUDIT_2026-12-12.md` §14.

> **Erasure extended — 2026-12-12.** Cancelled-only guests and guests whose stays ended before erase-at-checkout are now erased too (DEC-032). Matrix unchanged at **40/45 VERIFIED**, 0 FAILED, 5 BLOCKED. See `docs/INDEPENDENT_AUDIT_2026-12-12.md` §13.

> **Erase at checkout — 2026-12-12.** The owner chose to erase guest personal data at checkout (DEC-031); implemented and verified, so REQ-020 is VERIFIED. Matrix: **40/45 VERIFIED (88.9 %)**, 0 implemented-not-verified, 0 FAILED, 5 BLOCKED. See `docs/INDEPENDENT_AUDIT_2026-12-12.md` §12. **Not complete** (blocked items).

> **Verification pass — 2026-12-12.** REQ-002, REQ-022 and REQ-031 VERIFIED in the browser; REQ-020 purge verified end to end but held at IMPLEMENTED — NOT VERIFIED pending the AUD-042 retention decision. New S1 defect AUD-043 (staff without a property had access to every property) fixed. Matrix: **39/45 VERIFIED (86.7 %)**, 1 implemented-not-verified, 0 FAILED, 5 BLOCKED. See `docs/INDEPENDENT_AUDIT_2026-12-12.md` §11. **Not complete.**

> **Remaining FAILED requirements fixed — 2026-12-12.** REQ-015 (AUD-037: guide cards open with OK, apps never leave the kiosk) and REQ-023 (property archive / restore / permanent delete). Matrix: **36/45 VERIFIED (80.0 %)**, 4 implemented-not-verified, **0 FAILED**, 5 BLOCKED. See `docs/INDEPENDENT_AUDIT_2026-12-12.md` §10 and `docs/TEST_RESULTS.md`. **Not complete.**

> **P2 robustness remediation — 2026-12-12.** Fixed and re-verified: AUD-019 (re-encode), AUD-030 (heartbeats/offline), AUD-032 (local backgrounds + fallback), AUD-033 (no tokens in API URLs: headers, signed media URLs, SSE tickets), AUD-034 (TV cache TTL), REQ-032 (properties/rooms normalized, `data_json` dropped). Matrix: **34/45 VERIFIED (75.6 %)**, 4 implemented-not-verified, 2 FAILED, 5 BLOCKED. See `docs/INDEPENDENT_AUDIT_2026-12-12.md` §9 and `docs/TEST_RESULTS.md`. **Not complete.**

> **P1 lifecycle remediation — 2026-12-12.** Fixed and re-verified: AUD-009, 015, 016, 017, 019, 020, 027, 031 (plus the reservation state machine, validation, inactivity setting). Matrix: **29/45 VERIFIED (64.4 %)**, 6 implemented-not-verified, 5 FAILED, 5 BLOCKED. See `docs/INDEPENDENT_AUDIT_2026-12-12.md` §8 and `docs/TEST_RESULTS.md`. **Not complete.**

> **P0 stop-ship remediation — 2026-12-12 (after the audit).** Fixed and re-verified: AUD-001, 002, 003, 004, 005, 010, 012, 013, 014, 018, 021, 022, 023, 024, 025, 028, 035. Also fixed in passing: AUD-006, 007, 008, 011, 039, and the analytics-spoofing and non-constant-time-compare parts of AUD-040. Config-only: AUD-029 (paid Render plan + disk, pending owner approval). Current matrix: **20/45 VERIFIED (44.4 %)**, 5 implemented-not-verified, 15 FAILED, 5 BLOCKED. **The application is not complete:** P1–P3 items remain (see `docs/KNOWN_ISSUES.md` and §6 of the audit report). Evidence: `docs/audit-evidence/2026-12-12-p0-fixes/`.

## Current open items (2026-12-20)
This is the current list; the dated sections below are history. Matrix: **44/45 VERIFIED**, 0 FAILED, 1 BLOCKED (`docs/FEATURE_TRACEABILITY_MATRIX.md`).
- **Blocked — REQ-044:** physical TV / Mini PC, IR/Bluetooth remote, HDMI-CEC; a real key-card controller in a room; Tizen `.wgt` build/sign (no Tizen Studio or Samsung certificate); Tizen and webOS wrappers not run on real TVs.
- **Hosting:** live on Render's **free** plan (DEC-044), https://smart-hotel-tv-odoz.onrender.com. Every deploy, restart and wake-up wipes all data, so no real guests or TVs until the paid plan (`render.yaml`: `plan: starter` + disk). Not yet checked live: sign-in and the `TRUST_PROXY=1` lockout check.
- **Integrations (DEC-045):** open formats documented; a per-vendor adapter is needed only when a client's system cannot send them.
- **Hostaway / Guesty adapters (DEC-046):** built and tested on the vendors' documented formats. **Blocked without a client account:** a captured Hostaway unified-webhook payload (its envelope is not documented), live delivery from either vendor, and guest names for Guesty v2 bookings (needs the client's Guesty API credentials).
- **Not verified on hardware:** the Android checkout wipe of streaming-app logins (REQ-020 add-on); check the pilot box with `provision.sh`.
- **Pilot box checks (deployment guide §4):** kiosk as home screen, remote keys over CEC, box stays awake when the TV is off.
- **Risk:** TV page CSS needs Chromium 111+; check the owner's TV models on `/tv-check.html`.
- **Owner decisions / operations:** paid plan (DEC-013, deferred); signed release APK (signing key as a CI secret; server address now known); off-site backups and their retention of erased guests; every item in `docs/GO_LIVE_CHECKLIST.md`.

## Open defects after the P0 remediation (2026-12-12)
Authoritative list: `docs/INDEPENDENT_AUDIT_2026-12-12.md` §3 and §6. Still open:
- **S2:** AUD-009 (stay extension not synced to the reservation), AUD-015 (reservation checkout/edit/cancel, guest edit/delete, room delete, schedules endpoints missing), AUD-016 (special_occasions/display_schedules unused), AUD-017 (duplicate room numbers), AUD-019 (upload content sniffing), AUD-020 (Wi-Fi security type/hidden SSID), AUD-027 (60 s mode-change push added but not browser-verified), AUD-030 (device status), AUD-031 (guest photos), AUD-032 (remote default images, no local fallback), AUD-042 (retention policy — owner decision).
- **S3:** AUD-033 (admin JWT in admin SSE/media URLs), AUD-034 (TV cache TTL), AUD-036 (occasion window timezone in the editor), AUD-037 (Enter on non-app guide cards), AUD-038 (simulated HDMI OSD), the remaining AUD-040 items, AUD-041 (Android app).
- **Blocked:** live MET Norway / iCal / PMS endpoints (sandbox network), reference video (REQ-043), physical hardware (REQ-044), Docker daemon / Render (REQ-045).
- **Operational:** the earlier Render deployment ran with `DEFAULT_ADMIN_PASSWORD: ChangeMeNow123!` committed in git and `REQUIRE_DEVICE_TOKEN=false`. Rotate `JWT_SECRET`, reset all staff passwords, re-pair all TVs and generate per-property PMS secrets on that deployment.

## Historical section (pre-audit claims, superseded)
## All Software Defects Resolved (`DEF-001` – `DEF-013`)
- **DEF-001 – DEF-006, DEF-008, DEF-009:** Resolved & verified in Phase 1 (`tests/phase1.test.ts`).
- **DEF-007, DEF-011:** Resolved & verified in Phases 2 & 3 (`tests/phase2_3.test.ts`, `MainActivity.kt`, `GuestGuideModal.tsx`).
- **DEF-010, DEF-012:** Resolved & verified in Phases 4 & 5 (`tests/phase4_5.test.ts`, `TemplatesPanel.tsx`, `TvPreviewModal.tsx`, Admin SSE).
- **DEF-013:** Resolved in Phase 7 (live 1920×1080 browser E2E verification across all TV screens and Admin tabs + seamless alpha `mask-image` fix on left TV hero panel).

## Minor Non-Blocking Visual Notes
- Inside the compact **Embedded 16:9 Live TV Preview** iframe on smaller desktop viewports, the Wi-Fi SSID/password may truncate slightly with ellipses; opening **Fullscreen** renders at full 1920×1080 with zero truncation.

## Environment Blockers (Require Target Hardware / Live Network / Credentials)
- **BLK-001 (`REQ-009`):** Live outbound MET Norway API calls require external internet access (offline fallback verified).
- **BLK-002 (`REQ-038`):** Live external Airbnb/Booking.com iCal & Cloudbeds/Mews/Opera PMS webhooks require partner accounts/credentials (RFC 5545 parser & webhook receiver verified in unit tests).
- **BLK-003 (`REQ-044`):** Physical Smart TV (Android TV / LG / Samsung) & Mini PC HDMI-CEC wake and infrared/Bluetooth remote-control compatibility require physical target hardware.
- **UNVERIFIED-001 (`REQ-045`):** `Dockerfile` & `docker-compose.yml` are complete but `docker compose up` was not executed in this sandboxed environment.

## Open after P1 remediation (2026-12-12)
- **REQ-023:** no property delete/archive endpoint or UI.
- **REQ-024:** Guest Profiles panel (edit/delete/photo) verified at API level only; not walked in a browser.
- **REQ-015 / AUD-037:** Enter on non-app guide cards does nothing.
- **REQ-030 / AUD-030:** device status never leaves `online`.
- **REQ-032:** rooms/properties still stored as JSON blobs.
- **REQ-042 / AUD-032:** Unsplash hotlinked imagery without fallback (fails when the CDN is blocked).
- **AUD-042 / DEC-014:** guest-profile retention policy — owner decision.

## Open after P2 remediation (2026-12-12)
Closed by P2: REQ-024 browser walk, AUD-030, REQ-032 JSON blobs, AUD-032, AUD-033, AUD-034 (the "Open after P1" items above for these are resolved).
- **REQ-023:** no property delete/archive endpoint or UI.
- **REQ-015 / AUD-037:** Enter on non-app guide cards does nothing.
- **Web fonts:** `index.html` loads fonts from fonts.googleapis.com / fonts.gstatic.com; an offline TV falls back to system fonts. Bundle them locally (P3).
- **Preview URL:** the dashboard preview iframe loads `/tv/:id?preview=<token>`. The token lives 15 min and the TV page sends it as a header, but it is still in the iframe URL.
- **Concierge QR link:** `/guest/:id?t=<token>` is a capability URL by design (it is what the QR encodes). The page removes it from the address bar on load and keeps it in sessionStorage.
- **Disabled occasion drafts:** an occasion switched off in the room editor is not kept as a draft any more (its row is scrubbed); staff re-enter it.
- **Heartbeat granularity:** offline is detected 3–3.5 min after the last beat (3 × 60 s + up to 30 s sweep).
- **AUD-036/038/040/041:** occasion editor timezone hint, simulated HDMI OSD, remaining hardening items, Android app — open (P3).
- **AUD-042 / DEC-014:** guest-profile retention policy — owner decision.
- **Operational:** rotate `JWT_SECRET` on the earlier Render deployment (also invalidates all signed media URLs); paid plan + disk pending owner approval.

## Open after fixing the last FAILED requirements (2026-12-12)
Closed: REQ-023 (property archive/restore/delete), REQ-015 / AUD-037 (guide cards open with OK; no `window.open` in the kiosk).
- **Not yet verified:** REQ-002 (uploaded logo on the TV), REQ-020 (waits on the AUD-042 retention decision), REQ-022 (manager and receptionist dashboards not walked in a browser), REQ-031 (audit log only checked at DB level).
- **Archived properties:** existing staff of an archived property can still log in and read it; deleting the property deactivates them. Audit log entries of a deleted property are kept until the retention policy (AUD-042) is decided.
- **Session tokens:** a staff JWT stays valid until it expires even after the account is deactivated (it only stops new logins). Consider checking `is_active` per request (P3).
- **App launch:** streaming apps start only through the Android TV bridge; on a Mini PC or plain browser the guest is told to cast instead. The bridge on real hardware is BLOCKED.
- Earlier items still open: web fonts from the Google CDN, preview token in the preview iframe URL, concierge QR capability link, AUD-036/038/040/041, AUD-042, operational secret rotation on the earlier Render deployment.

## Open after the verification pass (2026-12-12)
Closed: REQ-002, REQ-020, REQ-022, REQ-031 verified; AUD-043 (unscoped staff had access to every property) fixed with migration 006.
- **REQ-020 / AUD-042 — closed (DEC-031, DEC-032).** Guests are erased at checkout, when their only booking is cancelled, and — for stays that ended before the change — once at server start. Remaining limits: a profile that never had a booking is kept until staff delete it; greeting names that differed from the guest's first name were already cleared from reservations before the change, so an old audit line using such a name cannot be matched; free text staff typed elsewhere (e.g. template text) is not scanned. A returning guest whose profile was erased must be registered again.
- **Migration 006:** on an existing deployment, any manager/receptionist account without a valid property is deactivated at startup; recreate it with a property.
- **Blocked:** live MET Norway, live iCal/PMS, Docker/Render, hardware (remote, HDMI-CEC, app launch), reference video.
- **Closed by the P3 pass (2026-12-12):** removed/deactivated staff tokens now stop working at once (and role/property changes apply immediately); web fonts are bundled (no Google Fonts CDN); AUD-036 date defaults use the property calendar; AUD-038 the TV no longer imitates the TV's HDMI OSD; AUD-040 last fixture default removed (concierge route); AUD-041 Android kiosk: HTTPS-only release builds, server fixed at build time, JS bridge and navigation limited to that server; string-grep Android test replaced by JVM unit tests; CI workflow added.
- **Still open:** the Android APK builds in CI (run 49033790873) but has not run on a TV (no hardware); the dashboard preview iframe carries a 15-minute preview token in its URL and the concierge QR is a capability link by design (accepted, documented in DEC-033); operational secret rotation on the earlier Render deployment; plan items 21–22 (reference video, hardware pilot, Docker/Render) remain blocked.

## Open after unblocking checks (2026-12-13)
Closed: REQ-009 (live MET Norway in CI) and REQ-045 (Docker production smoke in CI) are VERIFIED.
- **Fixed — SSRF in iCal sync (S2):** a manager could set a room's iCal URL to an internal address and the server fetched it. Feeds must now resolve to public addresses (DEC-036).
- **Fixed — TV forgot its pairing after a restart (S2):** after pairing, a restart or power cut brought back the pairing screen and staff had to pair the TV again (DEC-038). Found by the Android TV emulator E2E.
- **Fixed — Docker HEALTHCHECK never healthy on IPv6 hosts:** probed `localhost`, which resolved to `::1`; now `127.0.0.1`.
- **Deployment requirement:** the kiosk must be the TV's home app with the stock launcher disabled (DEC-037, deployment guide §4). Google TV models may need MDM/device-owner provisioning for this; not checked on hardware.
- **Compatibility:** the UI uses Tailwind CSS v4, which needs Chrome/WebView 111 or newer. The emulator's WebView was Chrome 113. TVs with an older system WebView may render incorrectly; check the WebView version during the hardware pilot.
- **Container user:** the image runs as root (keeps a bind-mounted `./data` writable); see the deployment guide for running with `--user`.
- **CI flakiness seen:** Maven Central returned HTTP 429 to GitHub runners; the Android build now tries Google's Maven Central mirror first.
- **Crash-recovery evidence is partial:** without root on the emulator, the crash was triggered with `am crash`; the kiosk was back in front on the paired room, but the process list was ambiguous right after the crash. The force-stop/relaunch check (`EMU-RELAUNCH-PERSISTS`) is the firm evidence for restart persistence.
- **Still blocked:** REQ-038 (the property's own Airbnb/Booking.com export URLs and PMS credentials), REQ-043 (reference video not supplied), REQ-044 (physical TV, IR/Bluetooth remote, HDMI-CEC). Render hosting not deployed (paid plan, DEC-013 needs owner approval).

## Open after go-live preparation (2026-12-13)
- **Fixed — login lockout shared by all staff behind a proxy (S2):** failed logins were counted per `req.ip`, which behind Render/nginx is the proxy. Ten wrong passwords from anyone locked every staff member out for 5 minutes. Now `TRUST_PROXY` (DEC-040); `render.yaml` sets `1`. **Not checked on a live Render service** (not deployed): confirm after the first deploy that two people's failed logins are counted separately.
- **Fixed — Back did nothing on Samsung and LG remotes:** the TV page only knew `Escape`/`Backspace`. It now also handles Tizen `10009`, webOS `461` and old key names (DEC-041). Checked with key events in Chromium; **not on a real Samsung or LG TV**, whose browser may handle Back itself before the page sees it.
- **Open — Smart TV browser styling (risk, not yet a defect):** the TV page's CSS needs Chromium 111+ (`@layer`, `oklch()`, `color-mix()`). If the owner's TVs show amber on `/tv-check.html`, the CSS needs a compatibility build (colour fallbacks without `oklch`/`color-mix`, un-layered output) before those TVs are used. Which TV models are used is not known yet.
- **Operational — restore needs the same `JWT_SECRET`:** device tokens are signed with it, so a restore under a new secret means re-pairing every TV (found by the Docker restore check; documented in the deployment guide §6).
- **Operational — backups contain guest data:** a guest erased at checkout stays in backups taken before checkout until those backups are deleted (`BACKUP_KEEP`, default 14). The retention period for off-server copies is the owner's decision.
- **Still blocked:** REQ-038, REQ-043, REQ-044 (unchanged). Hosting not deployed (DEC-013).

## Open after the reference video comparison (2026-12-13)
- **Closed — REQ-043:** the owner supplied the video; the TV screens match its layout and content (`docs/VIDEO_FEATURE_INVENTORY.md` § Comparison).
- **Fixed — picture behind the text (S3, visual):** the left picture ran behind the headline and cards; it now fades out before the text column, as in the video.
- **Minor difference, kept:** the bottom bar spans the full width; in the video it starts at the text column. Say if it should match exactly.
- **Owner action:** upload the property logo and real welcome/checkout room photos (Property Settings); until then the TV shows drawn placeholders.
- **Still blocked:** REQ-038 (own booking feeds / PMS credentials), REQ-044 (physical TV, remote, HDMI-CEC).

## Open after choosing Android TV boxes (2026-12-13)
- **Decided:** each room uses an Android TV box on HDMI 3 (DEC-043); `android-tv-app/provision.sh` sets a box up and checks it. Tested on the Android TV emulator in CI only.
- **Not yet checked on a real box:** whether the box model lets the kiosk become the home screen (Google TV devices may not), whether the TV remote's keys reach the box over CEC on the owner's TV, and whether the box stays awake when the TV loses power. These are the pilot checks in the deployment guide §4 (REQ-044, BLOCKED until hardware).
- **Open:** a signed release build of the kiosk needs the server's HTTPS address (hosting decision, DEC-013) and a signing key kept as a CI secret.
