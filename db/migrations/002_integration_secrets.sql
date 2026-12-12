-- Migration 002: Per-property integration secrets (AUD-003)
-- Secrets are stored only as SHA-256 hashes of high-entropy random values.
-- The plaintext is returned exactly once, by the rotation endpoint.

CREATE TABLE IF NOT EXISTS integration_secrets (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('pms_webhook')),
  secret_hash TEXT NOT NULL UNIQUE,
  last4 TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (property_id, kind)
);

CREATE INDEX IF NOT EXISTS idx_integration_secrets_hash ON integration_secrets (secret_hash);
