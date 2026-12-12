-- Migration 001: Normalized 19-Entity Hospitality TV Relational Schema (SQLite)
-- Compatible with Node.js built-in node:sqlite (WAL + foreign_keys ON)

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

-- 1. roles
CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  name TEXT UNIQUE NOT NULL CHECK (name IN ('super_admin', 'manager', 'receptionist')),
  permissions_json TEXT NOT NULL DEFAULT '[]'
);

-- 2. users
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'manager', 'receptionist')),
  role_id TEXT REFERENCES roles(id),
  property_id TEXT,
  password_hash TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

-- 3. properties
CREATE TABLE IF NOT EXISTS properties (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE,
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 4. property_memberships
CREATE TABLE IF NOT EXISTS property_memberships (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES roles(id),
  created_at TEXT NOT NULL,
  UNIQUE (user_id, property_id)
);

-- 5. rooms
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_number TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'occupied', 'maintenance')),
  pms_room_id TEXT,
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 6. media_assets
CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  property_id TEXT REFERENCES properties(id) ON DELETE SET NULL,
  room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,
  category TEXT NOT NULL CHECK (category IN ('logo', 'background', 'guest_photo', 'occasion_photo', 'other')),
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  is_private INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);

-- 7. guests
CREATE TABLE IF NOT EXISTS guests (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL DEFAULT '',
  email TEXT,
  phone TEXT,
  photo_asset_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 8. reservations
CREATE TABLE IF NOT EXISTS reservations (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  guest_id TEXT NOT NULL REFERENCES guests(id) ON DELETE CASCADE,
  check_in_date TEXT NOT NULL,
  check_out_date TEXT NOT NULL,
  checkout_time TEXT NOT NULL DEFAULT '11:00 AM',
  status TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'checked_in', 'checked_out', 'cancelled')),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'ical', 'pms')),
  guest_token TEXT,
  custom_welcome_note TEXT,
  checked_in_at TEXT,
  checked_out_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 9. devices
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  platform TEXT NOT NULL DEFAULT 'smart-tv' CHECK (platform IN ('smart-tv', 'mini-pc', 'browser')),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'offline', 'revoked', 'maintenance')),
  app_version TEXT,
  last_heartbeat_at TEXT,
  created_at TEXT NOT NULL
);

-- 10. device_sessions
CREATE TABLE IF NOT EXISTS device_sessions (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

-- 11. amenities
CREATE TABLE IF NOT EXISTS amenities (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  icon TEXT NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- 12. house_rules
CREATE TABLE IF NOT EXISTS house_rules (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  icon TEXT NOT NULL,
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- 13. wifi_configurations
CREATE TABLE IF NOT EXISTS wifi_configurations (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_id TEXT REFERENCES rooms(id) ON DELETE CASCADE,
  ssid TEXT NOT NULL,
  password TEXT NOT NULL DEFAULT '',
  security_type TEXT NOT NULL DEFAULT 'WPA' CHECK (security_type IN ('WPA', 'WEP', 'nopass')),
  updated_at TEXT NOT NULL
);

-- 14. guest_guide_content
CREATE TABLE IF NOT EXISTS guest_guide_content (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  highlight TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- 15. display_templates
CREATE TABLE IF NOT EXISTS display_templates (
  id TEXT PRIMARY KEY,
  property_id TEXT REFERENCES properties(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  layout_type TEXT NOT NULL DEFAULT 'standard_16_9',
  config_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

-- 16. special_occasions
CREATE TABLE IF NOT EXISTS special_occasions (
  id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'birthday' CHECK (type IN ('birthday', 'anniversary', 'honeymoon', 'vip')),
  headline TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  photo_asset_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

-- 17. display_schedules
CREATE TABLE IF NOT EXISTS display_schedules (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_id TEXT REFERENCES rooms(id) ON DELETE CASCADE,
  target_mode TEXT NOT NULL,
  template_id TEXT REFERENCES display_templates(id) ON DELETE SET NULL,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 10,
  created_at TEXT NOT NULL
);

-- 18. screen_overrides
CREATE TABLE IF NOT EXISTS screen_overrides (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('maintenance', 'welcome', 'occasion', 'checkout', 'vacant')),
  reason TEXT,
  expires_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

-- 19. audit_logs
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  room_id TEXT,
  property_id TEXT,
  details TEXT
);

-- Supporting operational tables
CREATE TABLE IF NOT EXISTS service_requests (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL,
  room_id TEXT NOT NULL,
  room_name TEXT NOT NULL,
  room_number TEXT NOT NULL,
  guest_name TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS analytics_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp TEXT NOT NULL,
  property_id TEXT NOT NULL,
  room_id TEXT NOT NULL,
  event_type TEXT NOT NULL
);

-- Indexes for performance & conflict lookups
CREATE INDEX IF NOT EXISTS idx_rooms_property ON rooms(property_id);
CREATE INDEX IF NOT EXISTS idx_rooms_pms ON rooms(pms_room_id);
CREATE INDEX IF NOT EXISTS idx_reservations_room_dates ON reservations(room_id, status, check_in_date, check_out_date);
CREATE INDEX IF NOT EXISTS idx_device_sessions_token ON device_sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_special_occasions_room ON special_occasions(room_id, is_active, start_at, end_at);
CREATE INDEX IF NOT EXISTS idx_audit_property ON audit_logs(property_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_requests_property ON service_requests(property_id, created_at DESC);
