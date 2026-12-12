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
