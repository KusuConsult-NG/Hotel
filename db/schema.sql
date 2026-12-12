-- Smart Hotel TV — Cloud PostgreSQL / Supabase Production Schema
-- Run this migration when scaling from local SQLite to managed PostgreSQL.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS properties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  subtitle TEXT,
  location_label TEXT,
  property_type TEXT NOT NULL CHECK (property_type IN ('hotel', 'shortlet')),
  logo_text TEXT,
  logo_url TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  timezone TEXT NOT NULL DEFAULT 'Africa/Lagos',
  default_checkout_time TEXT DEFAULT '11:00 AM',
  wifi_ssid TEXT,
  wifi_password TEXT,
  whatsapp_contact TEXT,
  accent_color TEXT DEFAULT '#9f1239',
  theme_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  amenities JSONB NOT NULL DEFAULT '[]'::jsonb,
  house_rules JSONB NOT NULL DEFAULT '[]'::jsonb,
  guest_guide JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'manager', 'receptionist')),
  property_id UUID REFERENCES properties(id) ON DELETE SET NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  room_number TEXT NOT NULL,
  pms_room_id TEXT,
  ical_url TEXT,
  wifi_ssid_override TEXT,
  wifi_password_override TEXT,
  last_ical_sync_at TIMESTAMPTZ,
  last_ical_sync_status TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (property_id, room_number)
);

CREATE TABLE IF NOT EXISTS stays (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  guest_name TEXT NOT NULL,
  check_in DATE NOT NULL,
  check_out DATE NOT NULL,
  checkout_time TEXT DEFAULT '11:00 AM',
  custom_welcome_note TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('upcoming', 'active', 'checked_out')),
  mode_override TEXT NOT NULL DEFAULT 'auto',
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'ical', 'pms')),
  occasion_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  occasion_type TEXT,
  occasion_headline TEXT,
  occasion_message TEXT,
  occasion_image_url TEXT,
  purged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID REFERENCES rooms(id) ON DELETE SET NULL,
  platform TEXT NOT NULL CHECK (platform IN ('smart-tv', 'mini-pc', 'browser')),
  device_token_hash TEXT NOT NULL,
  app_version TEXT,
  last_heartbeat_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'offline',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  property_id UUID REFERENCES properties(id) ON DELETE SET NULL,
  room_id UUID REFERENCES rooms(id) ON DELETE SET NULL,
  details TEXT
);

CREATE INDEX IF NOT EXISTS idx_rooms_pms_id ON rooms(pms_room_id);
CREATE INDEX IF NOT EXISTS idx_stays_room_status ON stays(room_id, status);
CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_logs(timestamp DESC);

CREATE TABLE IF NOT EXISTS service_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  guest_name TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS analytics_events (
  id BIGSERIAL PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_requests_property_status ON service_requests(property_id, status);
CREATE INDEX IF NOT EXISTS idx_analytics_property_time ON analytics_events(property_id, timestamp DESC);
