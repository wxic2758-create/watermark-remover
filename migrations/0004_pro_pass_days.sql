CREATE TABLE pro_orders_with_pass (
  id TEXT PRIMARY KEY,
  owner_hash TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('test','prod')),
  store_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('creating','pending','closed','paid','expired','revoked')),
  session_id TEXT UNIQUE,
  checkout_url TEXT,
  session_expires_at INTEGER,
  provider_order_id TEXT UNIQUE,
  provider_payment_id TEXT UNIQUE,
  paid_at INTEGER,
  expires_at INTEGER,
  first_used_at INTEGER,
  pass_days INTEGER NOT NULL DEFAULT 7 CHECK(pass_days IN (7,30,365)),
  CHECK(state <> 'paid' OR (paid_at IS NOT NULL AND expires_at IS NOT NULL AND expires_at = paid_at + pass_days * 86400000))
);
INSERT INTO pro_orders_with_pass (
  id, owner_hash, mode, store_id, product_id, created_at, state, session_id, checkout_url, session_expires_at,
  provider_order_id, provider_payment_id, paid_at, expires_at, first_used_at
)
SELECT id, owner_hash, mode, store_id, product_id, created_at, state, session_id, checkout_url, session_expires_at,
  provider_order_id, provider_payment_id, paid_at, expires_at, first_used_at FROM pro_orders;
DROP TABLE pro_orders;
ALTER TABLE pro_orders_with_pass RENAME TO pro_orders;
CREATE UNIQUE INDEX pro_one_open_checkout
  ON pro_orders(mode, owner_hash) WHERE state IN ('creating','pending','paid');
