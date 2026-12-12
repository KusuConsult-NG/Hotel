-- Migration 004 — Normalize properties and rooms (REQ-032, audit plan item 19).
-- Until now properties and rooms kept their real data in a data_json blob and the
-- relational tables were write-only mirrors. After this migration:
--   * property settings are columns; amenities, house rules, guest guide, checkout
--     checklist and the property Wi-Fi live in their own tables;
--   * room settings are columns; the live stay is the room's single checked_in
--     reservation (+ guest, + special_occasions); device info comes from devices;
--   * data_json is dropped from both tables.
-- Runs inside one transaction (see runMigrations): any failure leaves the DB untouched.

-- ---------- 1. properties: settings as columns ----------
ALTER TABLE properties ADD COLUMN name TEXT NOT NULL DEFAULT '';
ALTER TABLE properties ADD COLUMN subtitle TEXT NOT NULL DEFAULT '';
ALTER TABLE properties ADD COLUMN location_label TEXT NOT NULL DEFAULT '';
ALTER TABLE properties ADD COLUMN type TEXT NOT NULL DEFAULT 'shortlet' CHECK (type IN ('hotel', 'shortlet'));
ALTER TABLE properties ADD COLUMN logo_text TEXT NOT NULL DEFAULT '';
ALTER TABLE properties ADD COLUMN logo_url TEXT;
ALTER TABLE properties ADD COLUMN latitude REAL NOT NULL DEFAULT 0;
ALTER TABLE properties ADD COLUMN longitude REAL NOT NULL DEFAULT 0;
ALTER TABLE properties ADD COLUMN timezone TEXT NOT NULL DEFAULT 'Africa/Lagos';
ALTER TABLE properties ADD COLUMN default_checkout_time TEXT NOT NULL DEFAULT '11:00 AM';
ALTER TABLE properties ADD COLUMN whatsapp_contact TEXT NOT NULL DEFAULT '';
ALTER TABLE properties ADD COLUMN accent_color TEXT NOT NULL DEFAULT '#9f1239';
ALTER TABLE properties ADD COLUMN default_welcome_image TEXT NOT NULL DEFAULT '/backgrounds/welcome-suite.svg';
ALTER TABLE properties ADD COLUMN default_checkout_image TEXT NOT NULL DEFAULT '/backgrounds/checkout-morning.svg';
ALTER TABLE properties ADD COLUMN default_welcome_note TEXT NOT NULL DEFAULT '';
ALTER TABLE properties ADD COLUMN farewell_message TEXT NOT NULL DEFAULT '';
ALTER TABLE properties ADD COLUMN quiet_hours TEXT NOT NULL DEFAULT '';
ALTER TABLE properties ADD COLUMN guide_inactivity_seconds INTEGER NOT NULL DEFAULT 120
  CHECK (guide_inactivity_seconds BETWEEN 15 AND 600);

UPDATE properties SET
  name = COALESCE(json_extract(data_json, '$.name'), ''),
  subtitle = COALESCE(json_extract(data_json, '$.subtitle'), ''),
  location_label = COALESCE(json_extract(data_json, '$.locationLabel'), ''),
  type = CASE WHEN json_extract(data_json, '$.type') = 'hotel' THEN 'hotel' ELSE 'shortlet' END,
  logo_text = COALESCE(json_extract(data_json, '$.logoText'), ''),
  logo_url = NULLIF(json_extract(data_json, '$.logoUrl'), ''),
  latitude = COALESCE(json_extract(data_json, '$.latitude'), 0),
  longitude = COALESCE(json_extract(data_json, '$.longitude'), 0),
  timezone = COALESCE(json_extract(data_json, '$.timezone'), 'Africa/Lagos'),
  default_checkout_time = COALESCE(json_extract(data_json, '$.defaultCheckoutTime'), '11:00 AM'),
  whatsapp_contact = COALESCE(json_extract(data_json, '$.whatsappContact'), ''),
  accent_color = COALESCE(json_extract(data_json, '$.accentColor'), '#9f1239'),
  default_welcome_image = COALESCE(NULLIF(json_extract(data_json, '$.defaultWelcomeImage'), ''), '/backgrounds/welcome-suite.svg'),
  default_checkout_image = COALESCE(NULLIF(json_extract(data_json, '$.defaultCheckoutImage'), ''), '/backgrounds/checkout-morning.svg'),
  default_welcome_note = COALESCE(json_extract(data_json, '$.defaultWelcomeNote'), ''),
  farewell_message = COALESCE(json_extract(data_json, '$.farewellMessage'), ''),
  quiet_hours = COALESCE(json_extract(data_json, '$.quietHours'), ''),
  guide_inactivity_seconds = CASE
    WHEN CAST(json_extract(data_json, '$.guideInactivitySeconds') AS INTEGER) BETWEEN 15 AND 600
      THEN CAST(json_extract(data_json, '$.guideInactivitySeconds') AS INTEGER)
    ELSE 120 END;

-- AUD-032: the former built-in defaults were hot-linked from images.unsplash.com.
UPDATE properties SET default_welcome_image = '/backgrounds/welcome-suite.svg'
  WHERE default_welcome_image LIKE 'https://images.unsplash.com/photo-1618773928121-c32242e63f39%';
UPDATE properties SET default_checkout_image = '/backgrounds/checkout-morning.svg'
  WHERE default_checkout_image LIKE 'https://images.unsplash.com/photo-1590490360182-c33d57733427%';

-- ---------- 2. property lists in their own tables ----------
CREATE TABLE IF NOT EXISTS checkout_checklist_items (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_checkout_checklist_property ON checkout_checklist_items(property_id, sort_order);

INSERT INTO checkout_checklist_items (id, property_id, label, sort_order)
  SELECT p.id || '-cl-' || j.key, p.id, CAST(j.value AS TEXT), j.key
  FROM properties p, json_each(p.data_json, '$.checkoutChecklist') j
  WHERE json_type(p.data_json, '$.checkoutChecklist') = 'array';

-- The mirrors were written on every save since migration 001; backfill only where missing.
INSERT INTO amenities (id, property_id, icon, title, subtitle, sort_order)
  SELECT p.id || '-' || COALESCE(json_extract(j.value, '$.id'), 'am-' || j.key), p.id,
         COALESCE(json_extract(j.value, '$.icon'), 'concierge'), COALESCE(json_extract(j.value, '$.title'), ''),
         COALESCE(json_extract(j.value, '$.subtitle'), ''), j.key
  FROM properties p, json_each(p.data_json, '$.amenities') j
  WHERE json_type(p.data_json, '$.amenities') = 'array'
    AND NOT EXISTS (SELECT 1 FROM amenities a WHERE a.property_id = p.id);

INSERT INTO house_rules (id, property_id, icon, label, sort_order)
  SELECT p.id || '-' || COALESCE(json_extract(j.value, '$.id'), 'hr-' || j.key), p.id,
         COALESCE(json_extract(j.value, '$.icon'), 'info'), COALESCE(json_extract(j.value, '$.label'), ''), j.key
  FROM properties p, json_each(p.data_json, '$.houseRules') j
  WHERE json_type(p.data_json, '$.houseRules') = 'array'
    AND NOT EXISTS (SELECT 1 FROM house_rules h WHERE h.property_id = p.id);

INSERT INTO guest_guide_content (id, property_id, category, title, description, highlight, sort_order)
  SELECT p.id || '-' || COALESCE(json_extract(j.value, '$.id'), 'gg-' || j.key), p.id,
         COALESCE(json_extract(j.value, '$.category'), 'room'), COALESCE(json_extract(j.value, '$.title'), ''),
         COALESCE(json_extract(j.value, '$.description'), ''), json_extract(j.value, '$.highlight'), j.key
  FROM properties p, json_each(p.data_json, '$.guestGuide') j
  WHERE json_type(p.data_json, '$.guestGuide') = 'array'
    AND NOT EXISTS (SELECT 1 FROM guest_guide_content g WHERE g.property_id = p.id);

INSERT INTO wifi_configurations (id, property_id, room_id, ssid, password, security_type, hidden, updated_at)
  SELECT 'wifi-' || p.id, p.id, NULL, COALESCE(json_extract(p.data_json, '$.wifiSsid'), ''),
         COALESCE(json_extract(p.data_json, '$.wifiPassword'), ''),
         CASE
           WHEN json_extract(p.data_json, '$.wifiSecurity') IN ('WPA', 'WPA3', 'WEP', 'nopass') THEN json_extract(p.data_json, '$.wifiSecurity')
           WHEN COALESCE(json_extract(p.data_json, '$.wifiPassword'), '') = '' THEN 'nopass'
           ELSE 'WPA' END,
         CASE WHEN json_extract(p.data_json, '$.wifiHidden') = 1 THEN 1 ELSE 0 END,
         p.updated_at
  FROM properties p
  WHERE NOT EXISTS (SELECT 1 FROM wifi_configurations w WHERE w.property_id = p.id AND w.room_id IS NULL);

-- ---------- 3. rooms: settings as columns ----------
ALTER TABLE rooms ADD COLUMN name TEXT NOT NULL DEFAULT '';
ALTER TABLE rooms ADD COLUMN wifi_ssid_override TEXT;
ALTER TABLE rooms ADD COLUMN wifi_password_override TEXT;
ALTER TABLE rooms ADD COLUMN wifi_security_override TEXT CHECK (wifi_security_override IN ('WPA', 'WPA3', 'WEP', 'nopass'));
ALTER TABLE rooms ADD COLUMN wifi_hidden_override INTEGER CHECK (wifi_hidden_override IN (0, 1));
ALTER TABLE rooms ADD COLUMN ical_url TEXT;
ALTER TABLE rooms ADD COLUMN last_ical_sync_at TEXT;
ALTER TABLE rooms ADD COLUMN last_ical_sync_status TEXT;

UPDATE rooms SET
  name = COALESCE(json_extract(data_json, '$.name'), room_number),
  wifi_ssid_override = NULLIF(json_extract(data_json, '$.wifiSsidOverride'), ''),
  wifi_password_override = NULLIF(json_extract(data_json, '$.wifiPasswordOverride'), ''),
  wifi_security_override = CASE WHEN json_extract(data_json, '$.wifiSecurityOverride') IN ('WPA', 'WPA3', 'WEP', 'nopass')
                                THEN json_extract(data_json, '$.wifiSecurityOverride') END,
  wifi_hidden_override = CASE json_type(data_json, '$.wifiHiddenOverride')
                           WHEN 'true' THEN 1 WHEN 'false' THEN 0 END,
  ical_url = NULLIF(json_extract(data_json, '$.icalUrl'), ''),
  last_ical_sync_at = json_extract(data_json, '$.lastIcalSyncAt'),
  last_ical_sync_status = json_extract(data_json, '$.lastIcalSyncStatus');

-- Device info is read from devices (AUD-030); backfill a heartbeat time from the old blob.
UPDATE devices SET last_heartbeat_at = COALESCE(last_heartbeat_at,
  (SELECT json_extract(r.data_json, '$.deviceInfo.lastSeenAt') FROM rooms r WHERE r.id = devices.room_id));

-- ---------- 4. reservations carry the stay's display fields ----------
ALTER TABLE reservations ADD COLUMN mode_override TEXT NOT NULL DEFAULT 'auto'
  CHECK (mode_override IN ('auto', 'welcome', 'occasion', 'checkout', 'vacant', 'maintenance'));
ALTER TABLE reservations ADD COLUMN external_booking_id TEXT;
-- Name shown in the TV greeting ("Welcome, Tunde"); cleared at checkout.
ALTER TABLE reservations ADD COLUMN greeting_name TEXT;

-- Legacy live stays that predate "every stay is a reservation" (P1): give them a guest and
-- a checked_in reservation so they survive the move off data_json.
INSERT INTO guests (id, property_id, first_name, last_name, created_at, updated_at)
  SELECT 'gst-mig-' || r.id, r.property_id, COALESCE(NULLIF(json_extract(r.data_json, '$.stay.guestName'), ''), 'Guest'), '',
         r.updated_at, r.updated_at
  FROM rooms r
  WHERE json_extract(r.data_json, '$.stay.status') = 'active'
    AND NOT EXISTS (SELECT 1 FROM reservations x WHERE x.id = json_extract(r.data_json, '$.stay.reservationId')
                    AND x.room_id = r.id AND x.status = 'checked_in');

INSERT INTO reservations (id, property_id, room_id, guest_id, check_in_date, check_out_date, checkout_time, status, source,
                          guest_token, custom_welcome_note, checked_in_at, created_at, updated_at)
  SELECT 'res-mig-' || r.id, r.property_id, r.id, 'gst-mig-' || r.id,
         json_extract(r.data_json, '$.stay.checkIn'), json_extract(r.data_json, '$.stay.checkOut'),
         COALESCE(json_extract(r.data_json, '$.stay.checkoutTime'), '11:00 AM'), 'checked_in',
         CASE WHEN json_extract(r.data_json, '$.stay.source') IN ('ical', 'pms') THEN json_extract(r.data_json, '$.stay.source') ELSE 'manual' END,
         json_extract(r.data_json, '$.stay.guestToken'), json_extract(r.data_json, '$.stay.customWelcomeNote'),
         r.updated_at, r.updated_at, r.updated_at
  FROM rooms r
  WHERE EXISTS (SELECT 1 FROM guests g WHERE g.id = 'gst-mig-' || r.id);

UPDATE rooms SET data_json = json_set(data_json, '$.stay.reservationId', 'res-mig-' || id, '$.stay.guestId', 'gst-mig-' || id)
  WHERE EXISTS (SELECT 1 FROM reservations x WHERE x.id = 'res-mig-' || rooms.id);

-- At most one checked_in reservation per room: keep the one the room's stay points at.
UPDATE reservations SET status = 'checked_out', guest_token = NULL, checked_out_at = updated_at
  WHERE status = 'checked_in'
    AND id NOT IN (SELECT json_extract(r.data_json, '$.stay.reservationId') FROM rooms r
                   WHERE json_extract(r.data_json, '$.stay.status') = 'active' AND json_extract(r.data_json, '$.stay.reservationId') IS NOT NULL);

UPDATE reservations SET
  mode_override = COALESCE((SELECT CASE WHEN json_extract(r.data_json, '$.stay.modeOverride')
                                         IN ('auto', 'welcome', 'occasion', 'checkout', 'vacant', 'maintenance')
                                    THEN json_extract(r.data_json, '$.stay.modeOverride') END
                            FROM rooms r WHERE json_extract(r.data_json, '$.stay.reservationId') = reservations.id), 'auto'),
  external_booking_id = (SELECT json_extract(r.data_json, '$.stay.externalBookingId') FROM rooms r
                         WHERE json_extract(r.data_json, '$.stay.reservationId') = reservations.id),
  greeting_name = (SELECT json_extract(r.data_json, '$.stay.guestName') FROM rooms r
                   WHERE json_extract(r.data_json, '$.stay.reservationId') = reservations.id),
  guest_token = COALESCE(guest_token, (SELECT json_extract(r.data_json, '$.stay.guestToken') FROM rooms r
                   WHERE json_extract(r.data_json, '$.stay.reservationId') = reservations.id))
  WHERE status = 'checked_in';

CREATE UNIQUE INDEX IF NOT EXISTS ux_reservations_one_checked_in ON reservations(room_id) WHERE status = 'checked_in';

-- ---------- 5. special_occasions hold the whole occasion ----------
ALTER TABLE special_occasions ADD COLUMN image_url TEXT;           -- non-media image (e.g. a bundled background)
ALTER TABLE special_occasions ADD COLUMN requested_start_at TEXT;  -- window entered by staff; NULL = from check-in
ALTER TABLE special_occasions ADD COLUMN requested_end_at TEXT;    -- NULL = until the checkout deadline

UPDATE special_occasions SET
  requested_start_at = (SELECT json_extract(r.data_json, '$.stay.occasion.activeFrom') FROM rooms r
                        WHERE json_extract(r.data_json, '$.stay.occasion.id') = special_occasions.id),
  requested_end_at = (SELECT json_extract(r.data_json, '$.stay.occasion.activeUntil') FROM rooms r
                      WHERE json_extract(r.data_json, '$.stay.occasion.id') = special_occasions.id),
  image_url = (SELECT CASE WHEN json_extract(r.data_json, '$.stay.occasion.imageUrl') NOT LIKE '/api/media/%'
                           THEN json_extract(r.data_json, '$.stay.occasion.imageUrl') END
               FROM rooms r WHERE json_extract(r.data_json, '$.stay.occasion.id') = special_occasions.id);

-- Enabled occasions saved before the P1 mirror existed.
INSERT INTO special_occasions (id, reservation_id, room_id, type, headline, message, photo_asset_id, image_url,
                               start_at, end_at, requested_start_at, requested_end_at, is_active, created_at)
  SELECT 'occ-mig-' || r.id, json_extract(r.data_json, '$.stay.reservationId'), r.id,
         CASE WHEN json_extract(r.data_json, '$.stay.occasion.type') IN ('birthday', 'anniversary', 'honeymoon', 'vip')
              THEN json_extract(r.data_json, '$.stay.occasion.type') ELSE 'birthday' END,
         COALESCE(json_extract(r.data_json, '$.stay.occasion.headline'), ''),
         COALESCE(json_extract(r.data_json, '$.stay.occasion.message'), ''),
         (SELECT m.id FROM media_assets m
           WHERE '/api/media/' || m.id = json_extract(r.data_json, '$.stay.occasion.imageUrl') AND m.deleted_at IS NULL),
         CASE WHEN json_extract(r.data_json, '$.stay.occasion.imageUrl') NOT LIKE '/api/media/%'
              THEN json_extract(r.data_json, '$.stay.occasion.imageUrl') END,
         COALESCE(json_extract(r.data_json, '$.stay.occasion.activeFrom'), json_extract(r.data_json, '$.stay.checkIn') || 'T00:00:00.000Z'),
         COALESCE(json_extract(r.data_json, '$.stay.occasion.activeUntil'), json_extract(r.data_json, '$.stay.checkOut') || 'T23:59:59.000Z'),
         json_extract(r.data_json, '$.stay.occasion.activeFrom'), json_extract(r.data_json, '$.stay.occasion.activeUntil'),
         1, r.updated_at
  FROM rooms r
  WHERE json_extract(r.data_json, '$.stay.status') = 'active'
    AND json_extract(r.data_json, '$.stay.occasion.enabled') = 1
    AND json_extract(r.data_json, '$.stay.reservationId') IN (SELECT id FROM reservations WHERE status = 'checked_in')
    AND NOT EXISTS (SELECT 1 FROM special_occasions o
                    WHERE o.reservation_id = json_extract(r.data_json, '$.stay.reservationId') AND o.is_active = 1);

-- ---------- 6. the blobs go ----------
ALTER TABLE properties DROP COLUMN data_json;
ALTER TABLE rooms DROP COLUMN data_json;
