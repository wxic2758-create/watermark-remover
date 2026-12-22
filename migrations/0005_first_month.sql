ALTER TABLE pro_orders ADD COLUMN first_email_hash TEXT;
ALTER TABLE pro_orders ADD COLUMN first_hold_until INTEGER;
ALTER TABLE pro_orders ADD COLUMN first_price_cents INTEGER;
CREATE UNIQUE INDEX pro_one_first_month
  ON pro_orders(mode, first_email_hash)
  WHERE first_email_hash IS NOT NULL AND state IN ('creating','pending','paid','expired','revoked');

CREATE TABLE pro_email_codes (
  mode TEXT NOT NULL,
  owner_hash TEXT NOT NULL,
  email TEXT NOT NULL,
  email_hash TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  verified_at INTEGER,
  rejected INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(mode, owner_hash)
);
CREATE TABLE pro_email_sends (
  mode TEXT NOT NULL,
  email_hash TEXT NOT NULL,
  network_hash TEXT NOT NULL,
  sent_at INTEGER NOT NULL
);
CREATE INDEX pro_email_sends_at ON pro_email_sends(mode, sent_at);
