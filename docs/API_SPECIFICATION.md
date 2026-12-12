# API Specification

## 1. Authentication & Health
- `GET /api/health` — Public server & active display healthcheck.
- `POST /api/auth/login` — Authenticates staff user, returns JWT + user profile (must enforce rate limiting).
- `GET /api/auth/me` — Returns current authenticated user & role.

## 2. Television Device & Pairing Endpoints
- `POST /api/pairing/init` — Issues a time-limited 6-character pairing code (`XXX-XXX`).
- `GET /api/pairing/:code` — Polled by unpaired TV until claimed; returns `roomId` + `deviceToken`.
- `GET /api/tv/:roomId` — Returns the resolved `TvPayload`. **Always** requires one of: a paired, non-revoked device token (`?token=` or `x-device-token`), a preview token (`?preview=` or `x-preview-token`), or an admin `Authorization: Bearer` with access to the room's property. Otherwise `401 {code:'DEVICE_TOKEN_REQUIRED'}`. There is no opt-out flag.
  - Payload minimisation: `room.stay` is `null` in vacant/maintenance mode and after the checkout deadline; the stay never contains `guestToken`, `guestId`, `reservationId` or `externalBookingId`; `room` never contains `icalUrl`, `pmsRoomId`, Wi-Fi overrides or iCal sync fields (the effective Wi-Fi is in `effectiveWifi`).
  - `conciergePath` — relative `/guest/<roomId>?t=<token>` for the in-room QR code, only while a guest is shown.
  - `checkoutDeadline` — ISO instant (checkout date + time in the property timezone); clients hide guest data at this instant even when offline.
  - `weather.status` — `live` | `stale` (last good data, original `updatedAt`) | `unavailable` (`currentTemp: null`, `days: []`). Values are never fabricated.
- `GET /api/tv/:roomId/stream` — SSE stream pushing `update`, `wake`, `reload`, and `revoke` events. Same access rule (query `token` or `preview`). Preview streams do not count as displays and receive no `wake`/`reload`/`revoke`.
- `POST /api/tv/:roomId/event` — Records TV telemetry (`tv_wake`, `guide_open`). Requires a device token; preview/admin calls are accepted but not recorded.

## 3. Mobile Guest Concierge (Token-Protected)
- `GET /api/guest/:roomId?t=<guestToken>` — Returns room concierge details & active requests (requires the active stay's `guestToken`, compared in constant time; rejected after the checkout deadline). The token is rotated for every new guest and revoked at checkout.
- `POST /api/guest/:roomId/requests?t=<guestToken>` — Submits an in-room service request.

## 4. Administrative Endpoints (JWT + RBAC + Property Isolation)
- `GET /api/state` — Scoped properties, rooms, live device connectivity, analytics. For managers/super admins: `integrationSecrets[propertyId] = { last4, createdAt, createdBy } | null` (metadata only — the secret is never returned here).
- `POST /api/admin/properties/:propertyId/pms-secret` — (super_admin, manager of that property) Generates/rotates the property's PMS webhook secret. Returns `{ secret, info }` with the plaintext **once**; only a SHA-256 hash is stored. The previous secret stops working immediately.
- `POST /api/admin/rooms/:roomId/preview-token` — (any staff role with access to the room's property) Returns `{ token, expiresAt }`: a 15-minute, room-scoped, read-only token for the dashboard TV preview (`/tv/:roomId?preview=<token>`).
- `POST /api/admin/properties`, `PUT /api/admin/properties/:propertyId` — Property CRUD & branding/amenities/rules/guide updates.
- `POST /api/admin/rooms`, `PUT /api/admin/rooms/:roomId`, `DELETE /api/admin/rooms/:roomId` — Room CRUD & maintenance toggle.
- `GET/POST/PUT/DELETE /api/admin/guests` — Guest profile management *(Planned in Phase 2 remediation)*.
- `GET/POST /api/admin/reservations` — List/create. Create requires a guest of the **same property** as the room and real `YYYY-MM-DD` dates; overlaps return 409.
- `POST /api/admin/reservations/:id/checkin` — Authorizes against the reservation's property **before** any change (404 unknown, 403 other property). Only `created` reservations can be checked in; a room with another active (not yet expired) stay returns 409.
- `PUT /api/admin/reservations/:id`, `POST /api/admin/reservations/:id/checkout`, `POST /api/admin/reservations/:id/cancel` — *Not implemented (AUD-015, P1).*
- `POST /api/admin/pairing/claim`, `POST /api/admin/devices/:deviceId/revoke` — Device pairing & session revocation.
- `POST /api/admin/rooms/:roomId/wake`, `POST /api/admin/rooms/:roomId/reload` — Remote TV control.
- `GET/POST/DELETE /api/admin/templates` — Display templates. Delete is property-scoped; global templates (no property) can be deleted by super admins only.
- `GET/POST/DELETE /api/admin/overrides` — Time-limited screen overrides. `/api/admin/schedules` is *not implemented (AUD-015/016)*.
- `POST /api/admin/upload` — multipart `file`, `category` (`logo|background|guest_photo|occasion_photo|other`), optional `roomId` / `propertyId`. The room/property must exist and be in the caller's scope; guest/occasion photos require a `roomId` and are private. Content sniffing is not implemented yet (AUD-019).
- `GET /api/media/:assetId` — Public assets are served openly. Private assets need an admin token in scope, the room's device token (`?token=`), a preview token (`?preview=`) or the active stay's guest token (`?t=`).
- `GET /api/admin/requests`, `PATCH /api/admin/requests/:requestId` — Scoped concierge queue.
- `GET/POST/DELETE /api/admin/users` — Scoped staff management.
- `GET /api/admin/audit` — Property-scoped audit logs.
- `POST /api/admin/maintenance/run` — Manual run of the checkout-deadline purge + iCal sync (the server also runs the deadline pass every 60 s and iCal every 15 min).
- `PUT /api/admin/rooms/:roomId/stay` — Any `guestToken` in the body is ignored. A stay for a different guest is a turnover: the previous stay is purged (photos, reservation token) and a new token issued.
- `POST /api/integrations/pms/webhook` — `X-PMS-Webhook-Secret` must be a property secret generated with the endpoint above. The room (`roomId` or `pmsRoomId`) is resolved **only inside that property**. Body: `{ event: check_in|update_stay|check_out|occasion, roomId?|pmsRoomId?, bookingId?, guestName?, checkIn?, checkOut?, checkoutTime?, customWelcomeNote?, occasion? }`. `check_in` builds a brand-new stay from the payload only (never inherits the previous guest's data); `update_stay`/`occasion` amend the current stay.
