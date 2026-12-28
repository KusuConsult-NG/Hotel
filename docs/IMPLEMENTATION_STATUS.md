# Implementation Status

> **Open integration model — 2026-12-20.** REQ-038 rescoped by the owner (DEC-045) to iCal from any OTA plus documented open Stay Events and key-card formats, and VERIFIED. Fixed while specifying it: a checkout for a previous booking erased the guest who checked in after it. `npm test` 101/101. Matrix **44/45 VERIFIED (97.8%)**, 0 FAILED, 1 BLOCKED (REQ-044 hardware). The app is live on Render's free plan (DEC-044) at https://smart-hotel-tv-odoz.onrender.com: data is wiped on every deploy or restart, so no real guests or TVs yet.

> **Build check and fixes — 2026-12-15.** Checked the last commit (Tizen/webOS wrappers, Android device-owner wipe, smart key-card webhook) and the whole repo: typecheck, build, `npm test` **99/99**, `npm run test:audit` **31/31**, GitHub CI green on e93239d. The build was not broken, but four defects were found and fixed: the key-card webhook counted each TV wake twice and woke admin preview screens; the Android checkout wipe of streaming-app logins could never run (no device-admin receiver, and it reported success anyway); the webOS app could not be packaged (`ares-package`: "icon is required", now packages cleanly); the Tizen config required a portrait phone screen. Matrix unchanged at **43/45 VERIFIED**, 0 FAILED, 2 BLOCKED. Android TV emulator 12/12 after the PR #5 fixes: that image cannot have a device owner (no `android.software.device_admin`), and the wipe correctly reports nothing cleared. Still not verified: the wipe actually clearing a login on a box that supports device owner, Tizen build/sign, both wrappers on real TVs. Evidence: `docs/TEST_RESULTS.md`.

> **⚠ SUPERSEDED by the Independent Audit of 2026-12-12** (`docs/INDEPENDENT_AUDIT_2026-12-12.md`). Audited result: **13/45 VERIFIED (28.9 %)**, 5 implemented-not-verified, 24 FAILED, 3 BLOCKED. The completion figures below were not reproducible and must not be relied on.

> **Reference video comparison — 2026-12-13.** The owner supplied the video; welcome, birthday and checkout screens match it, and a layout defect it revealed (picture behind the text) is fixed. REQ-043 VERIFIED: matrix **43/45 VERIFIED**, 0 FAILED, 2 BLOCKED (REQ-038, REQ-044).

> **Go-live preparation — 2026-12-13.** Backup and restore commands (verified in Docker onto an empty volume), `TRUST_PROXY` fix for a login lockout shared by all staff behind a proxy, start-up config warnings, Samsung/LG remote Back keys, and `/tv-check.html` to test a Smart TV's browser. Matrix unchanged at **42/45 VERIFIED**, 0 FAILED, 3 BLOCKED. Checklist: `docs/GO_LIVE_CHECKLIST.md`; evidence: `docs/audit-evidence/2026-12-13-go-live/`.

> **Unblocking checks — 2026-12-13.** REQ-009 (live MET Norway weather) and REQ-045 (Docker production smoke) VERIFIED in GitHub Actions; live public iCal feed verified and an iCal SSRF hole fixed; Android TV emulator E2E 11/11, which found and fixed a TV losing its pairing on restart. Matrix: **42/45 VERIFIED (93.3 %)**, 0 FAILED, 3 BLOCKED (REQ-038 own OTA/PMS feeds, REQ-043 reference video, REQ-044 hardware). See `docs/INDEPENDENT_AUDIT_2026-12-12.md` §15. **Not complete.**

> **P3 pass — 2026-12-12.** AUD-036/038/040/041 fixed, staff tokens follow the live account, fonts bundled, Android kiosk rules unit-tested, CI workflow added. Matrix unchanged at **40/45 VERIFIED**, 0 FAILED, 5 BLOCKED. See `docs/INDEPENDENT_AUDIT_2026-12-12.md` §14.

> **Erasure extended — 2026-12-12.** Cancelled-only guests and guests whose stays ended before erase-at-checkout are now erased too (DEC-032). Matrix unchanged at **40/45 VERIFIED**, 0 FAILED, 5 BLOCKED. See `docs/INDEPENDENT_AUDIT_2026-12-12.md` §13.

> **Erase at checkout — 2026-12-12.** The owner chose to erase guest personal data at checkout (DEC-031); implemented and verified, so REQ-020 is VERIFIED. Matrix: **40/45 VERIFIED (88.9 %)**, 0 implemented-not-verified, 0 FAILED, 5 BLOCKED. See `docs/INDEPENDENT_AUDIT_2026-12-12.md` §12. **Not complete** (blocked items).

> **Verification pass — 2026-12-12.** REQ-002, REQ-022 and REQ-031 VERIFIED in the browser; REQ-020 purge verified end to end but held at IMPLEMENTED — NOT VERIFIED pending the AUD-042 retention decision. New S1 defect AUD-043 (staff without a property had access to every property) fixed. Matrix: **39/45 VERIFIED (86.7 %)**, 1 implemented-not-verified, 0 FAILED, 5 BLOCKED. See `docs/INDEPENDENT_AUDIT_2026-12-12.md` §11. **Not complete.**

> **Remaining FAILED requirements fixed — 2026-12-12.** REQ-015 (AUD-037: guide cards open with OK, apps never leave the kiosk) and REQ-023 (property archive / restore / permanent delete). Matrix: **36/45 VERIFIED (80.0 %)**, 4 implemented-not-verified, **0 FAILED**, 5 BLOCKED. See `docs/INDEPENDENT_AUDIT_2026-12-12.md` §10 and `docs/TEST_RESULTS.md`. **Not complete.**

> **P2 robustness remediation — 2026-12-12.** Fixed and re-verified: AUD-019 (re-encode), AUD-030 (heartbeats/offline), AUD-032 (local backgrounds + fallback), AUD-033 (no tokens in API URLs: headers, signed media URLs, SSE tickets), AUD-034 (TV cache TTL), REQ-032 (properties/rooms normalized, `data_json` dropped). Matrix: **34/45 VERIFIED (75.6 %)**, 4 implemented-not-verified, 2 FAILED, 5 BLOCKED. See `docs/INDEPENDENT_AUDIT_2026-12-12.md` §9 and `docs/TEST_RESULTS.md`. **Not complete.**

> **P1 lifecycle remediation — 2026-12-12.** Fixed and re-verified: AUD-009, 015, 016, 017, 019, 020, 027, 031 (plus the reservation state machine, validation, inactivity setting). Matrix: **29/45 VERIFIED (64.4 %)**, 6 implemented-not-verified, 5 FAILED, 5 BLOCKED. See `docs/INDEPENDENT_AUDIT_2026-12-12.md` §8 and `docs/TEST_RESULTS.md`. **Not complete.**

> **P0 stop-ship remediation — 2026-12-12 (after the audit).** Fixed and re-verified: AUD-001, 002, 003, 004, 005, 010, 012, 013, 014, 018, 021, 022, 023, 024, 025, 028, 035. Also fixed in passing: AUD-006, 007, 008, 011, 039, and the analytics-spoofing and non-constant-time-compare parts of AUD-040. Config-only: AUD-029 (paid Render plan + disk, pending owner approval). Current matrix: **20/45 VERIFIED (44.4 %)**, 5 implemented-not-verified, 15 FAILED, 5 BLOCKED. **The application is not complete:** P1–P3 items remain (see `docs/KNOWN_ISSUES.md` and §6 of the audit report). Evidence: `docs/audit-evidence/2026-12-12-p0-fixes/`.

**Last Updated:** 2026-12-20  
**Current Phase:** All Phases 0–8 complete within environment scope. **Not complete for go-live:** 1 requirement BLOCKED on physical hardware (REQ-044).

| Phase | Scope | Status | Gate Result |
| :--- | :--- | :--- | :--- |
| Phase 0 | Reference analysis, 17 mandatory docs, independent baseline audit | COMPLETE | PASS |
| Phase 1 | Normalized 19-table DB + migrations, RBAC isolation, protected media & guest tokens, device revocation, `multer@2`, dev seed separation | COMPLETE | PASS (`7/7` tests) |
| Phase 2 | Guests & Reservations Lifecycle UI, Conflict Prevention UI, Room Maintenance Toggle, Device Revocation UI, Property Logo/BG Uploads | COMPLETE | PASS (`12/12` tests) |
| Phase 3 | Full D-Pad Focus Rings + Enter/OK + 120s Inactivity Auto-Return, OLED Pixel-Shift, Android TV Reboot Persistence & Native App Launcher | COMPLETE | PASS (`12/12` tests) |
| Phase 4 | Display Templates, Scheduled Special Occasions (`start_at`/`end_at`), Time-Limited Screen Overrides, Embedded 16:9 Live TV Preview | COMPLETE | PASS (`15/15` tests) |
| Phase 5 | Real-Time Admin SSE Stream (`/api/admin/stream`) for instant guest request notifications | COMPLETE | PASS (`15/15` tests) |
| Phase 6 | Weather/iCal/PMS error handling & offline fallbacks | COMPLETE | Live MET Norway weather (REQ-009) and a live public iCal feed verified in CI run 49060141676 (2026-12-13); owner's own feeds no longer required: open integration model (DEC-045), REQ-038 VERIFIED |
| Phase 7 | Live 1920×1080 Browser E2E & Visual Verification across all TV screens & Admin flows | **COMPLETE** | **PASS (`7/7` browser checks, 0 console errors)** |
| Phase 8 | Independent Final Audit & Delivery Report | **COMPLETE** | **97.8% Verified (`44/45`), 0 Failed, 1 Blocked** |

**Overall Verified Mandatory Requirements:** `44 / 45` (**97.8%**)  
*Remaining: `REQ-044` `BLOCKED` (physical TV/Mini PC, IR/Bluetooth remote, HDMI-CEC, a real key-card controller, Tizen build/sign, Tizen/webOS wrappers on real TVs). REQ-038 was rescoped and verified on 2026-12-20 (DEC-045). Not yet verified on hardware, though its row is VERIFIED for the server-side erasure: the REQ-020 Android streaming-app login wipe.*

*2026-12-27: TV home screen redesigned for 10-foot reading within the video layout (DEC-047); all gates and browser suites re-run and passing (TEST_RESULTS). No requirement status changed.*

*2026-12-28: TV home screen given a new layout at the owner's request (DEC-049): picture panel with the Wi-Fi card on the right, text column with clock and weather on top; it no longer follows the reference video's layout (content unchanged). All gates and browser suites re-run and passing (TEST_RESULTS). No requirement status changed.*

*2026-12-28: Guest guide overlay redesigned to the same 10-foot rules (DEC-048); all gates and browser suites re-run and passing (TEST_RESULTS). No requirement status changed.*
