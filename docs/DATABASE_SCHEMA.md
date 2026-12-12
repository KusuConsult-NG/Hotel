# Database Schema Specification

## Current Audit Gap vs. Target Relational Schema
> **Audit Finding:** The current SQLite implementation in `server/db.ts` uses 6 tables (`users`, `properties`, `rooms`, `audit_logs`, `service_requests`, `analytics_events`) with embedded JSON blobs (`data_json`) and does **not** yet implement all 19 normalized entities required by Section 9 of the Master Development Directive.

## Target Normalized Schema (19 Mandatory Entities + Supporting Tables)
All 19 required entities must be implemented with foreign keys, indexes, unique constraints, and versioned SQL migrations (`db/migrations/`):

1. `roles` — `id`, `name` (`super_admin`, `manager`, `receptionist`), `permissions_json`.
2. `users` — `id`, `email` (UNIQUE), `name`, `password_hash`, `role_id` (FK), `is_active`, `created_at`.
3. `properties` — `id`, `slug` (UNIQUE), `name`, `subtitle`, `location_label`, `type`, `latitude`, `longitude`, `timezone`, `default_checkout_time`, `accent_color`, `whatsapp_contact`, `quiet_hours`, `welcome_note`, `farewell_message`, `checkout_checklist_json`, `logo_asset_id`, `welcome_bg_asset_id`, `checkout_bg_asset_id`.
4. `property_memberships` — `id`, `user_id` (FK), `property_id` (FK), `role_id` (FK), UNIQUE(`user_id`, `property_id`).
5. `rooms` — `id`, `property_id` (FK), `name`, `room_number`, `pms_room_id`, `ical_url`, `status` (`available`, `occupied`, `maintenance`), UNIQUE(`property_id`, `room_number`).
6. `guests` — `id`, `property_id` (FK), `first_name`, `last_name`, `email`, `phone`, `photo_asset_id` (FK), `created_at`.
7. `reservations` — `id`, `property_id` (FK), `room_id` (FK), `guest_id` (FK), `check_in_date`, `check_out_date`, `checkout_time`, `status` (`created`, `checked_in`, `checked_out`, `cancelled`), `source` (`manual`, `ical`, `pms`), `guest_token`, `custom_welcome_note`, `checked_in_at`, `checked_out_at`. **Constraint/Check:** No overlapping active/created reservations for the same `room_id`.
8. `devices` — `id`, `property_id` (FK), `room_id` (FK), `platform` (`smart-tv`, `mini-pc`, `browser`), `name`, `status` (`online`, `offline`, `revoked`, `maintenance`), `app_version`, `last_heartbeat_at`.
9. `device_sessions` — `id`, `device_id` (FK), `token_hash` (UNIQUE), `issued_at`, `expires_at`, `revoked_at`.
10. `amenities` — `id`, `property_id` (FK), `icon`, `title`, `subtitle`, `sort_order`.
11. `house_rules` — `id`, `property_id` (FK), `icon`, `label`, `sort_order`.
12. `wifi_configurations` — `id`, `property_id` (FK), `room_id` (nullable FK for per-room override), `ssid`, `password`, `security_type` (`WPA`, `WEP`, `nopass`).
13. `guest_guide_content` — `id`, `property_id` (FK), `category`, `title`, `description`, `highlight`, `sort_order`.
14. `media_assets` — `id`, `property_id` (FK), `category` (`logo`, `background`, `guest_photo`, `occasion_photo`), `filename`, `mime_type`, `size_bytes`, `is_private`, `created_at`, `deleted_at`.
15. `display_templates` — `id`, `property_id` (nullable FK for global), `name`, `layout_type`, `config_json`.
16. `special_occasions` — `id`, `reservation_id` (FK), `type` (`birthday`, `anniversary`, `honeymoon`, `vip`), `headline`, `message`, `photo_asset_id` (FK), `start_at`, `end_at`, `is_active`.
17. `display_schedules` — `id`, `property_id` (FK), `room_id` (nullable FK), `target_mode`, `template_id` (FK), `start_at`, `end_at`, `priority`.
18. `screen_overrides` — `id`, `room_id` (FK), `mode` (`maintenance`, `welcome`, `occasion`, `checkout`, `vacant`), `reason`, `expires_at`, `created_by` (FK).
19. `audit_logs` — `id`, `timestamp`, `actor`, `action`, `property_id`, `room_id`, `details`.
20. *Supporting:* `service_requests`, `analytics_events`.

## Migration 003 — P1 lifecycle (2026-12-12)
`db/migrations/003_p1_lifecycle.sql` (each migration now runs in a transaction and rolls back on error):
- De-duplicates existing room numbers per property (`<number>-dup-<id suffix>`), then `CREATE UNIQUE INDEX ux_rooms_property_room_number ON rooms(property_id, room_number COLLATE NOCASE)`.
- `display_schedules.label` column + lookup index; schedules are now read by the resolver.
- `special_occasions` now written for every occasion (index on `reservation_id`), scrubbed at checkout.
- `wifi_configurations` rebuilt: `security` CHECK (`WPA`, `WPA3`, `WEP`, `nopass`) and `hidden` column.
- Index on `reservations(room_id, status)` for conflict checks.
Resolved by migration 004 (below): `data_json` no longer exists.

## Migration 004 — normalize properties and rooms (2026-12-12)
`db/migrations/004_normalize_properties_rooms.sql`:
- Property settings move to columns (backfilled from `data_json`); legacy Unsplash default URLs rewritten to `/backgrounds/*.svg`.
- New `checkout_checklist_items`; `amenities`, `house_rules`, `guest_guide_content`, `wifi_configurations` (room_id NULL = property) are now read, not just mirrored.
- Room settings move to columns; device heartbeat times backfilled into `devices.last_heartbeat_at`.
- `reservations` gains `mode_override`, `external_booking_id`, `greeting_name` (cleared at checkout). Legacy stays without a reservation get a migrated guest/reservation (`gst-mig-`/`res-mig-`).
- `CREATE UNIQUE INDEX ux_reservations_one_checked_in ON reservations(room_id) WHERE status='checked_in'` (after de-duplication).
- `special_occasions` gains `image_url`, `requested_start_at`, `requested_end_at`; enabled legacy occasions backfilled (`occ-mig-`).
- `data_json` dropped from `properties` and `rooms`. The TV stay is derived: checked-in reservation + guest + active occasion.

## Migration 005 — property archive (2026-12-12)
`db/migrations/005_property_archive.sql`: `properties.archived_at`, `properties.archived_by`, index on `archived_at`. Permanent deletion relies on the existing `ON DELETE CASCADE` foreign keys; `media_assets`, `service_requests` and `analytics_events` rows (no cascade) and media files are removed explicitly. `audit_logs` are kept.

## Migration 006 — scoped staff (2026-12-12)
`db/migrations/006_scoped_staff.sql`: deactivates (`is_active = 0`) every non-super-admin user whose `property_id` is NULL or names a property that no longer exists (AUD-043).

## Erase at checkout (DEC-031, 2026-12-12)
No schema change. At checkout `eraseGuestAfterStay` updates `guests` (first_name = 'Erased guest', last_name = '', email/phone/photo_asset_id = NULL), `reservations` (custom_welcome_note, greeting_name = NULL), `service_requests` (guest_name, and the name in title/notes) and `audit_logs.details` for the guest's rooms; the photo file is deleted from `media_assets`.
