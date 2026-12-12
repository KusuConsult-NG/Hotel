-- REQ-023: property lifecycle (archive / restore / permanent delete).
-- An archived property keeps its history but is read-only: no new rooms, guests,
-- reservations, stays or device pairings, and all of its TVs are revoked.
ALTER TABLE properties ADD COLUMN archived_at TEXT;
ALTER TABLE properties ADD COLUMN archived_by TEXT;
CREATE INDEX IF NOT EXISTS idx_properties_archived ON properties(archived_at);
