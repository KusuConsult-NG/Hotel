# API Specification

## 1. Authentication & Health
- `GET /api/health` — Public server & active display healthcheck.
- `POST /api/auth/login` — Authenticates staff user, returns JWT + user profile (must enforce rate limiting).
- `GET /api/auth/me` — Returns current authenticated user & role.

## 2. Television Device & Pairing Endpoints
- `POST /api/pairing/init` — Issues a time-limited 6-character pairing code (`XXX-XXX`).
- `GET /api/pairing/:code` — Polled by unpaired TV until claimed; returns `roomId` + `deviceToken`.
- `GET /api/tv/:roomId` — Returns resolved `TvPayload` (requires valid non-revoked device token in production).
- `GET /api/tv/:roomId/stream` — SSE stream pushing `update`, `wake`, `reload`, and `revoke` events.
- `POST /api/tv/:roomId/event` — Records TV telemetry (`tv_wake`, `guide_open`).

## 3. Mobile Guest Concierge (Token-Protected)
- `GET /api/guest/:roomId?t=<guestToken>` — Returns room concierge details & active requests (requires valid active stay `guestToken`).
- `POST /api/guest/:roomId/requests?t=<guestToken>` — Submits an in-room service request.

## 4. Administrative Endpoints (JWT + RBAC + Property Isolation)
- `GET /api/state` — Scoped properties, rooms, live device connectivity, analytics.
- `POST /api/admin/properties`, `PUT /api/admin/properties/:propertyId` — Property CRUD & branding/amenities/rules/guide updates.
- `POST /api/admin/rooms`, `PUT /api/admin/rooms/:roomId`, `DELETE /api/admin/rooms/:roomId` — Room CRUD & maintenance toggle.
- `GET/POST/PUT/DELETE /api/admin/guests` — Guest profile management *(Planned in Phase 2 remediation)*.
- `GET/POST/PUT /api/admin/reservations`, `POST /api/admin/reservations/:id/checkin`, `POST /api/admin/reservations/:id/checkout` — Full reservation lifecycle with conflict checks *(Planned in Phase 2 remediation)*.
- `POST /api/admin/pairing/claim`, `POST /api/admin/devices/:deviceId/revoke` — Device pairing & session revocation.
- `POST /api/admin/rooms/:roomId/wake`, `POST /api/admin/rooms/:roomId/reload` — Remote TV control.
- `GET/POST/DELETE /api/admin/templates`, `/api/admin/schedules`, `/api/admin/overrides` — Content templates & scheduling *(Planned in Phase 4 remediation)*.
- `POST /api/admin/upload`, `GET /api/media/:assetId` — Authenticated/tokenized media upload & serving.
- `GET /api/admin/requests`, `PATCH /api/admin/requests/:requestId` — Scoped concierge queue.
- `GET/POST/DELETE /api/admin/users` — Scoped staff management.
- `GET /api/admin/audit` — Property-scoped audit logs.
- `POST /api/admin/maintenance/run` — Manual PII purge & iCal sync trigger.
- `POST /api/integrations/pms/webhook` — Secured by `X-PMS-Webhook-Secret`.
