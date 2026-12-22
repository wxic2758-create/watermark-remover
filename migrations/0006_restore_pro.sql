CREATE TABLE pro_restore_codes (
  mode TEXT NOT NULL,
  owner_hash TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at INTEGER,
  PRIMARY KEY(mode, owner_hash)
);
CREATE INDEX pro_restore_codes_sent ON pro_restore_codes(mode, sent_at);

CREATE TABLE pro_restored_passes (
  mode TEXT NOT NULL,
  owner_hash TEXT NOT NULL,
  order_id TEXT NOT NULL REFERENCES pro_orders(id),
  PRIMARY KEY(mode, owner_hash)
);
