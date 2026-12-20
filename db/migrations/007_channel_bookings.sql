-- Client channel managers (Hostaway, Guesty) send bookings ahead of arrival (DEC-046).
-- A booking is kept as a reservation whose external_booking_id (added in 004) is
-- "hostaway:<id>" or "guesty:<id>", so later updates and cancellations find it again and
-- the check-in pass can activate it on its arrival day.

-- Time of the vendor event last applied to this reservation; an older event is skipped,
-- because both vendors may deliver events out of order.
ALTER TABLE reservations ADD COLUMN external_updated_at TEXT;

-- One open reservation per channel booking. Closed ones (checked out, cancelled) stay as
-- history. Limited to the channel prefixes: ids from the generic Stay Events format
-- ("pms:…") were never unique and existing rows must not stop this migration.
CREATE UNIQUE INDEX IF NOT EXISTS idx_reservations_open_channel
  ON reservations (property_id, external_booking_id)
  WHERE (external_booking_id LIKE 'hostaway:%' OR external_booking_id LIKE 'guesty:%')
    AND status IN ('created', 'checked_in');

-- Signing secrets that a vendor issues and that are needed in plain form to check its
-- signatures (Guesty signs with Svix). Our own secrets stay hashed in integration_secrets.
CREATE TABLE IF NOT EXISTS provider_signing_keys (
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('guesty')),
  secret TEXT NOT NULL,
  last4 TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (property_id, provider)
);
