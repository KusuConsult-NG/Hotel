# Phased Implementation & Remediation Plan

This plan brings the audited repository from its current baseline (**4.4% verified**) to full compliance with the Master Development Directive across Phases 0–8.

- **Phase 0 (Completed Now):** Reference video inventory, PRD, screen specs, architecture, DB/API specs, traceability matrix, independent audit, defect list, and remediation plan.
- **Phase 1 (Foundation, Normalized DB, Auth & Security Remediation):**
  - Upgrade `multer` to `2.x` with MIME validation; add login rate-limiting & pairing code TTL.
  - Implement versioned SQL migrations creating all 19 mandatory relational tables (`roles`, `users`, `properties`, `property_memberships`, `rooms`, `guests`, `reservations`, `devices`, `device_sessions`, `amenities`, `house_rules`, `wifi_configurations`, `guest_guide_content`, `media_assets`, `display_templates`, `special_occasions`, `display_schedules`, `screen_overrides`, `audit_logs`).
  - Fix all cross-property RBAC leaks (`GET /api/admin/audit`, `PATCH /api/admin/requests/:id`, `DELETE /api/admin/users/:id`).
  - Protect guest media assets (`/api/media/:id`) and add rotating stay-scoped `guestToken` for `/guest/:roomId`.
  - Move dev seed data to explicit `npm run seed:dev` script; keep production boot clean.
- **Phase 2 (Property, Room, Guest & Reservation Lifecycle):**
  - Full Guest Profile CRUD + Reservations CRUD with strict date-overlap conflict prevention.
  - Reservation state machine: `created → checked_in → checked_out → cleared`.
  - Room edit/delete & maintenance mode toggle; property logo & background upload UI.
- **Phase 3 (TV Interface States & D-Pad Navigation):**
  - Add Maintenance screen state, Offline expired-guest suppression, OLED subtle pixel-shift.
  - Full D-pad focus rings across Guest Guide tabs/cards, Enter/OK selection, Back/Escape, and configurable inactivity auto-return timer.
  - Fix `android-tv-app/MainActivity.kt` to persist paired room URL & token across reboots + native Android TV app launch bridge (`Netflix`, `YouTube`, `Prime`).
- **Phase 4 (Content, Templates, Special Occasion Schedules & Live Preview):**
  - Display Templates, Scheduled Special Occasions (`start_at`/`end_at`), Display Schedules, and Screen Overrides with deterministic priority resolution.
  - Embedded 16:9 Live TV Preview inside Admin Dashboard.
- **Phase 5 (Device Pairing, Revocation & Real-Time Admin SSE):**
  - Persisted `devices` & `device_sessions` with instant remote revocation (`revoke` SSE event resets TV to `/pair`).
  - Admin SSE stream (`/api/admin/stream`) for real-time guest request notifications & device connectivity changes.
- **Phase 6 (External Integrations & Error Handling):**
  - Hardened weather caching & explicit error banners; iCal & PMS webhook integration with normalized `reservations` table.
- **Phase 7 (Automated Testing & 1920×1080 Visual Verification):**
  - Automated unit & integration test suite (`node:test` / Vitest) covering all 29 mandatory Section 12 test cases.
  - Capture 1920×1080 screenshots of Welcome, Birthday, Checkout, Vacant, Maintenance, and Pairing screens and compare against reference video frames.
- **Phase 8 (Independent Final Audit & Delivery):**
  - Re-audit every requirement ID against executed test logs and screenshots; update `docs/FINAL_AUDIT.md` and `docs/TEST_RESULTS.md`.
