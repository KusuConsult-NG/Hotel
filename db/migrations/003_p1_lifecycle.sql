-- Migration 003: P1 lifecycle correctness (AUD-016/017/020)

-- 1. Room numbers are unique per property, case-insensitively (AUD-017).
--    Existing duplicates (possible in databases created before this migration) are
--    renamed deterministically ("101" -> "101-dup-<last 4 of id>") so the unique index can be
--    created without failing the boot. The data_json copy is kept in step.
UPDATE rooms
SET room_number = trim(room_number) || '-dup-' || substr(id, -4),
    data_json = json_set(data_json, '$.roomNumber', trim(room_number) || '-dup-' || substr(id, -4))
WHERE rowid NOT IN (
  SELECT MIN(rowid) FROM rooms GROUP BY property_id, lower(trim(room_number))
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_rooms_property_room_number
  ON rooms (property_id, room_number COLLATE NOCASE);

-- 2. Display schedules carry a human label (AUD-016).
ALTER TABLE display_schedules ADD COLUMN label TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_display_schedules_property ON display_schedules (property_id, start_at, end_at);

-- 3. Special occasions are looked up per room / reservation.
CREATE INDEX IF NOT EXISTS idx_special_occasions_reservation ON special_occasions (reservation_id);

-- 4. Wi-Fi security type covers WPA/WPA2 personal, WPA3 (SAE), WEP and open, plus hidden SSIDs (AUD-020).
CREATE TABLE wifi_configurations_v3 (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_id TEXT REFERENCES rooms(id) ON DELETE CASCADE,
  ssid TEXT NOT NULL,
  password TEXT NOT NULL DEFAULT '',
  security_type TEXT NOT NULL DEFAULT 'WPA' CHECK (security_type IN ('WPA', 'WPA3', 'WEP', 'nopass')),
  hidden INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
INSERT INTO wifi_configurations_v3 (id, property_id, room_id, ssid, password, security_type, hidden, updated_at)
  SELECT id, property_id, room_id, ssid, password, security_type, 0, updated_at FROM wifi_configurations;
DROP TABLE wifi_configurations;
ALTER TABLE wifi_configurations_v3 RENAME TO wifi_configurations;

-- 5. Reservation lookups by room and status (one active stay per room).
CREATE INDEX IF NOT EXISTS idx_reservations_room_status ON reservations (room_id, status);
