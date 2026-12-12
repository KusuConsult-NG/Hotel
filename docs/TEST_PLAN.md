# Test Plan

## 1. Automated Unit & Integration Test Suite (`tests/`)
Implemented using Node's built-in `node:test` + `node:assert/strict` (zero extra dependencies) and executed via `npm test`:
1. Administrator login (valid credentials, invalid password, rate limit).
2. Unauthorized access prevention (missing/expired/tampered JWT).
3. Cross-property data isolation (Property A manager blocked from Property B rooms, audit logs, requests, users).
4. Property & room creation, update, deletion, maintenance toggle.
5. Guest registration & profile updates.
6. Reservation creation & accurate night count calculation.
7. Conflicting reservation prevention (`409 Conflict` on overlapping dates).
8. Guest check-in → automatic Welcome screen resolution with exact guest info & dates.
9. Wi-Fi QR code string encoding & decoding validation.
10. Weather integration (MET Norway parser + cache + offline fallback).
11. Birthday / Special Occasion scheduling (`start_at` / `end_at` active vs inactive windows).
12. Guest photograph upload, MIME validation, protected serving, and deletion on checkout.
13. Checkout reminder automatic activation on checkout date in property timezone.
14. Guest checkout → PII/photo removal → room returns to Vacant.
15. New guest assignment never displays previous guest data.
16. Device pairing code generation, TTL expiry, claim, and signed token issuance.
17. Device revocation → token rejected (`401`) and SSE `revoke` event sent.
18. Live SSE screen updates (`update`, `wake`, `reload`) & reconnection.
19. Offline TV behavior: cached non-expired stay renders; expired stay suppresses guest PII.
20. Application restart recovery (SQLite persistence across server restart).
21. Remote-control keyboard navigation & inactivity auto-return logic.
22. Error handling (400/401/403/404/409 JSON responses, malformed payloads).
23. Production build (`npm run typecheck && npm run build`).

## 2. Visual Verification (1920 × 1080)
Capture screenshots at `1920×1080` for: Welcome, Birthday Takeover, Checkout Day, Unoccupied/Vacant, Maintenance, Guest Guide (with visible D-pad focus), and Pairing screens; compare against reference video frames.

## 3. Hardware Verification (Tracked as BLOCKED until physical devices available)
Physical Smart TV (Android TV / LG / Samsung) & Mini PC remote-control D-pad, HDMI-CEC wake, and key-card power-cycle tests.
