# Acceptance Criteria

Every mandatory requirement (`REQ-001`–`REQ-045`) must satisfy all 9 Definition of Done gates (UI, business logic, backend, persistence, permissions, error handling, executed tests, recorded evidence, acceptance criteria):

1. **Authentication & Isolation (`REQ-022`, `REQ-033`):** Unauthenticated requests to `/api/admin/*` return `401`. Property managers/receptionists receive `403` when accessing another property's rooms, reservations, users, requests, or audit logs.
2. **Reservation Lifecycle & Conflict Prevention (`REQ-016`, `REQ-017`):** Overlapping reservation dates on the same room are rejected with `409 Conflict`. Checking in updates the room TV within 2 seconds. Checking out removes guest name, photo file, and invalidates mobile guest token.
3. **Deterministic Screen Priority (`REQ-014`, `REQ-018`, `REQ-019`, `REQ-021`):** `maintenance > manual_override > checkout > scheduled_occasion > active_stay > vacant`. Offline TV hides guest PII once local time passes reservation checkout deadline.
4. **TV Display & D-Pad Navigation (`REQ-001`–`REQ-015`):** Renders cleanly at 1920×1080 with zero clipped text. `ArrowDown` opens Guest Guide, `ArrowLeft`/`ArrowRight`/`ArrowUp`/`ArrowDown` visibly move focus rings, `Enter` activates focused item, `Escape`/`Back` closes, and inactivity auto-returns to main screen.
5. **Functional Wi-Fi QR & Weather (`REQ-007`, `REQ-009`):** Decoded QR payload matches `WIFI:T:<TYPE>;S:<SSID>;P:<PASS>;;`. Weather displays property-coordinate data from MET Norway with clear fallback/stale indicator when offline.
6. **Device Pairing & Revocation (`REQ-030`, `REQ-034`):** Pairing issues a revocable room token persisted across restarts; revoking a device immediately rejects its token (`401`) and returns the TV to `/pair`.
7. **Zero Production Fixture Leakage (`REQ-040`):** Starting with an empty DB in `NODE_ENV=production` creates zero video-fixture guests/properties.
8. **Testing & Visual Sign-Off (`REQ-041`–`REQ-043`):** All 29 automated tests execute and pass with recorded command output; 1920×1080 screenshots match reference video hierarchy.
