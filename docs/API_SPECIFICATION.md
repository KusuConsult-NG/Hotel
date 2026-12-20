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
- iCal feed URLs (`PUT /api/admin/rooms/:roomId/integrations` → `icalUrl`) must be http(s) URLs (400 otherwise). Sync refuses feeds whose host resolves to a private, loopback, link-local, CGNAT, multicast or cloud-metadata address (checked again at every redirect, at most 3), and feeds over 2 MiB; set `ICAL_ALLOW_PRIVATE_HOSTS=1` to allow private hosts on an internal network (always allowed in `NODE_ENV=development`).
- `POST /api/admin/maintenance/run` — Manual run of the checkout-deadline purge + iCal sync (the server also runs the deadline pass every 60 s and iCal every 15 min).
- `PUT /api/admin/rooms/:roomId/stay` — Any `guestToken` in the body is ignored. A stay for a different guest is a turnover: the previous stay is purged (photos, reservation token) and a new token issued.
- `POST /api/integrations/pms/webhook` — `X-PMS-Webhook-Secret` must be a property secret generated with the endpoint above. The room (`roomId` or `pmsRoomId`) is resolved **only inside that property**. Body: `{ event: check_in|update_stay|check_out|occasion, roomId?|pmsRoomId?, bookingId?, guestName?, checkIn?, checkOut?, checkoutTime?, customWelcomeNote?, occasion? }`. `check_in` builds a brand-new stay from the payload only (never inherits the previous guest's data); `update_stay`/`occasion` amend the current stay.

## P1 lifecycle endpoints (2026-12-12)
All admin routes need a staff JWT and check `canAccessProperty` for the resource's property. Errors: 400 validation, 404 not found / out of scope, 409 conflict or invalid transition.
- `PUT /api/admin/reservations/:id` — Edit / extend. Body: `checkIn`, `checkOut` (YYYY-MM-DD), `checkoutTime` (HH:MM), `guestId` (only while `created`). A `checked_in` reservation keeps its check-in date. Conflicts are checked, and the linked live stay is updated and pushed to the TV.
- `POST /api/admin/reservations/:id/cancel` — `created` → `cancelled` only.
- `POST /api/admin/reservations/:id/checkout` — `checked_in` → `checked_out`. Purges the room (name, photos, guest token, occasion).
- `PUT /api/admin/guests/:id` — Edit `firstName` / `lastName` / `email` / `phone`. Updates the name on a live TV.
- `DELETE /api/admin/guests/:id` — Managers only. 409 with an open reservation; hard delete without history, otherwise anonymised to "Erased guest".
- `POST /api/admin/guests/:id/photo` (multipart `file`, sniffed JPEG/PNG/GIF/WebP) · `DELETE /api/admin/guests/:id/photo` — Private guest portrait. Readable by TV/preview/guest token only in the room where that guest is checked in; purged when the guest has no open reservation.
- `GET /api/admin/occasions?propertyId=` · `POST /api/admin/occasions` (`roomId`, `type`, `headline`, `message`, `activeFrom`, `activeUntil`, `imageUrl?`) · `DELETE /api/admin/occasions/:id` — Persisted in `special_occasions`. Needs a resident guest; scrubbed at checkout.
- `GET /api/admin/schedules?propertyId=` · `POST /api/admin/schedules` (managers; `propertyId`, `roomId?`, `targetMode`, `startAt`, `endAt`, `priority` 0–100, `label?`) · `DELETE /api/admin/schedules/:id` — Display schedules. Resolver priority: after maintenance and manual override, before stay logic. Guest modes apply only with a resident guest.
- `PATCH /api/admin/rooms/:id` (managers; `name`, `roomNumber`, unique per property) · `DELETE /api/admin/rooms/:id` (managers; 409 with a resident guest or open reservation; revokes devices with SSE `revoke`, deletes room media).
- `PUT /api/admin/properties/:id` additionally accepts `wifiSecurity` (`WPA`|`WPA3`|`WEP`|`nopass`), `wifiHidden`, `guideInactivitySeconds` (15–600), and validates `timezone` and `checkoutTime`.
- Datetimes without an offset (`2026-12-12T18:00`) are read in the property timezone. Override `expiresAt` must be in the future.
- TV payload: `modeTimeline: [{ at, mode }]` (next 48 h) and `effectiveWifi.{security, hidden}`.

## P2 changes (2026-12-12)
- **Credentials only in headers:** `Authorization: Bearer <admin JWT>`, `X-Device-Token`, `X-Preview-Token`, `X-Guest-Token`. Query parameters `token`, `authToken`, `preview`, `t` are ignored (401).
- `POST /api/tv/:roomId/stream-ticket` (device/preview/admin header) → `{ ticket, expiresInSeconds: 60 }`. `GET /api/tv/:roomId/stream?ticket=` — single use, bound to the room; without one: 401 `STREAM_TICKET_REQUIRED`.
- `POST /api/admin/stream-ticket` (Bearer) → `{ ticket }`. `GET /api/admin/stream?ticket=`.
- `POST /api/tv/:roomId/heartbeat` (`X-Device-Token`; body `{ appVersion?, platform? }`) → device status. Sent every 60 s; an open stream also counts. Offline after 3 missed beats; admin SSE event `device_status`.
- `GET /api/media/:id?exp=&sig=` — HMAC-signed media URL (TV payload: 12 h). Header credentials still accepted. `Referrer-Policy: no-referrer`.
- `GET /api/admin/media/:assetId/signed-url` (Bearer, scope-checked; 404 outside the tenant) → `{ url, expiresAt }` (10 min).
- Uploads (`/api/admin/upload`, `/api/admin/guests/:id/photo`): re-encoded; response `mimeType` may differ (GIF → PNG). Undecodable images: 400.

## Property lifecycle (REQ-023, 2026-12-12)
- `POST /api/admin/properties/:id/archive` (super admin) → property with `archivedAt`, `archivedBy`. 409 while any room has a resident guest or any reservation is `created`/`checked_in`. Revokes all devices; open TV streams get `revoke` (`property_archived`).
- `POST /api/admin/properties/:id/restore` (super admin). TVs stay unpaired.
- `DELETE /api/admin/properties/:id` (super admin; body `{ "confirmName": "<exact property name>" }`) → `{ ok, deletedRooms, deactivatedUsers }`. 409 unless archived; 400 when the name does not match.
- While archived, every admin write naming the property, one of its rooms, guests or reservations (path or JSON body), uploads and TV pairing return **409** `{ code: "PROPERTY_ARCHIVED" }`. Reads keep working. `GET /api/state` includes `archivedAt` on properties.
- Device tokens now include a random `jti`.

## Staff scoping (AUD-043, 2026-12-12)
- `POST /api/admin/users`: `role` must be `super_admin`, `manager` or `receptionist` (400 otherwise). Managers and receptionists need an existing `propertyId` (400 otherwise); super admins are always stored without one. Managers can only create staff for their own property.
- A non-super-admin account without a property gets empty lists and 403/404 on every property-scoped call.

## Guest data erased at checkout (REQ-020, DEC-031, 2026-12-12)
`POST /api/admin/reservations/:reservationId/checkout`, `POST /api/admin/rooms/:roomId/checkout`, the checkout-deadline scheduler and PMS checkout all end in `eraseGuestAfterStay`: once the guest has no other `created`/`checked_in` reservation, `GET /api/admin/guests` returns them as `firstName: "Erased guest"`, `lastName: ""`, no `email`/`phone`/`photoAssetId`; their reservations have no welcome note or greeting name; `GET /api/admin/requests` shows `guestName: "Erased guest"`; audit details for their rooms read `guest <guestId>` in place of the name or contact. A new audit action `ERASE_GUEST_DATA` records the erasure.
- `POST /api/admin/reservations/:reservationId/cancel` erases the guest the same way when it was their only open booking (DEC-032).
- `POST /api/admin/reservations` returns **400** "This guest profile was erased. Register the guest again." for an erased profile.
- At server start, guests with bookings but none open and personal data still on file are erased (`ERASE_GUEST_DATA`, "clean-up of past guests"); the server logs `Erased personal data of N past guest(s)`.

## Token checks (DEC-033, 2026-12-12)
Every staff request re-reads the account: a removed or deactivated user gets **401** on the next request, and the role and property used for authorization are the account's current ones (a demoted manager gets 403 on manager-only routes with their old token).

## Open integration formats for client systems (DEC-045, 2026-12-20)
Clients may run any booking or property management system, or none. Rather than one adapter per vendor, the app publishes two small open formats. A client's system, a no-code bridge (Zapier, Make, n8n) or a key-card controller sends them directly. Per-vendor adapters are written only when a client needs one. Booking calendars from Airbnb, Booking.com and other OTAs need no integration: paste the export (iCal) link into the room's iCal field.

**Credentials.** A manager creates the property's secret in the dashboard (Room → Integrations → *Generate secret*, or `POST /api/admin/properties/:propertyId/pms-secret`). It is shown once and stored hashed. It works only for that property's rooms. Rotating it stops the old one at once.

**Room matching.** Send `roomId` (the app's room id) or `pmsRoomId` (the client's own room code, set on the room in the dashboard). Rooms are looked up only inside the property that owns the secret.

### Stay Events — `POST /api/integrations/pms/webhook`
Header `X-PMS-Webhook-Secret: <secret>`, body JSON:

| Field | Type | Meaning |
| :--- | :--- | :--- |
| `event` | `check_in` \| `update_stay` \| `check_out` \| `occasion` | required |
| `roomId` / `pmsRoomId` | string | one is required |
| `bookingId` | string | the client's booking id. Strongly recommended: it tells a new guest from an update to the current one, and protects the current guest from late events for a previous booking |
| `guestName` | string | name shown on the TV (default "Valued Guest") |
| `checkIn`, `checkOut` | `YYYY-MM-DD` | stay dates in the property's time zone; checkout after check-in. Default today → tomorrow |
| `checkoutTime` | `"11:00 AM"` or `"23:15"` | default: the property's checkout time |
| `customWelcomeNote` | string | optional note on the welcome screen |
| `occasion` | `{ enabled, type?: birthday\|anniversary\|honeymoon\|vip, headline?, message?, imageUrl? }` | optional greeting |
| `provider` | string | label only (e.g. `generic`), recorded in the audit log |

Behaviour:
- `check_in` starts a new stay built only from this event. A different guest already in the room is checked out and erased first. The same `bookingId` again updates that stay instead (safe to resend).
- `update_stay` / `occasion` change the current stay; fields left out keep their values.
- `check_out` ends the current stay and erases the guest's personal data (REQ-020).
- If `bookingId` names a different booking than the room's current stay, `update_stay`, `occasion` and `check_out` are refused with **409** and nothing changes.

Responses: **200** `{ ok: true, roomId, action }`; **400** invalid event, dates or time, or no matching room; **401** missing or wrong secret; **409** another booking is in the room, or the dates overlap another reservation for the room.

```bash
curl -X POST https://<server>/api/integrations/pms/webhook \
  -H 'Content-Type: application/json' -H 'X-PMS-Webhook-Secret: <secret>' \
  -d '{"event":"check_in","pmsRoomId":"204","bookingId":"BK-1001","guestName":"Ada","checkIn":"2027-01-10","checkOut":"2027-01-13"}'
```

### Key-card events — `POST /api/integrations/keycard/event`
Header `X-Hardware-Secret: <secret>` (the same property secret), body `{ "event": "card_inserted" | "card_removed", "roomId" | "pmsRoomId" }`. `card_inserted` wakes the room's paired screens to the welcome screen, and `card_removed` dims them. Responses: **200** `{ ok, roomId, event, notifiedDisplays }`; **400** unknown event; **401** wrong secret; **404** no such room in this property. Suited to key-card energy switches wired to Home Assistant, a Shelly relay or a lock vendor's webhook.

Tests: `tests/stay_events_contract.test.ts`, `tests/keycard_webhook.test.ts`, `tests/audit/http_audit.test.ts` (secrets and isolation).
