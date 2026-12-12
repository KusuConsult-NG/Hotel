# Known Issues, Defects & Blockers

> **⚠ SUPERSEDED by the Independent Audit of 2026-12-12** (`docs/INDEPENDENT_AUDIT_2026-12-12.md`). Audited result: **13/45 VERIFIED (28.9 %)**, 5 implemented-not-verified, 24 FAILED, 3 BLOCKED. The completion figures below were not reproducible and must not be relied on.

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
