CREATE TABLE IF NOT EXISTS pro_orders (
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
  CHECK(state <> 'paid' OR (paid_at IS NOT NULL AND expires_at = paid_at + 604800000))
);
CREATE UNIQUE INDEX IF NOT EXISTS pro_one_open_checkout
  ON pro_orders(mode, owner_hash) WHERE state IN ('creating','pending','paid');
CREATE TABLE IF NOT EXISTS pro_webhooks (
  mode TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_id TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  PRIMARY KEY(mode,event_type,event_id)
);
