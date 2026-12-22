import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { checkout, orderFacts, paidOrdersForEmail, signedEvent } from './waffo.mjs';
import { cleanEmail, eligibleEmail, emailKey, firstMonthBrowser, firstMonthStatus, priorPayment, rejectEmail, sendCode, verifyCode } from './first-month.mjs';
import { consumeRestoreCode, sendRestoreCode } from './restore-pro.mjs';
import plans from '../lib/pro-plans.json' with { type: 'json' };
import firstMonth from '../lib/first-month.json' with { type: 'json' };

const ROOT = '/api/_site/pro/';
const LIVE = 'https://watermarkremovernow.com';
const PREVIEWS = new Set([
  'https://prj-3f73311c-626-watermark-remov.shipsite-preview.dev',
  'https://shipsite-site-prj-3f73311c-626-watermark-remov-preview.wxic2758.workers.dev',
]);
const SLOT = '__Host-wmrn-pro';
const day = 24 * 3600000;
const productBindings = { week: 'WAFFO_PRODUCT_ID', month: 'WAFFO_PRODUCT_ID_30D', year: 'WAFFO_PRODUCT_ID_365D' };
const keyFormat = /^[A-Za-z0-9_-]{43}$/;
const eventTypes = new Set(['order.completed', 'checkout.expired', 'refund.succeeded', 'chargeback.filed']);
const tagged = (value, prefix) => typeof value === 'string' && new RegExp(`^${prefix}_[A-Za-z0-9]{6,60}$`).test(value);

function configuration(env, origin) {
  const mode = env.WMRN_PRO_MODE;
  if (!(mode === 'prod' && origin === LIVE && env.SHIPSITE_ENVIRONMENT === 'production') &&
      !(mode === 'test' && PREVIEWS.has(origin) && env.SHIPSITE_ENVIRONMENT === 'preview')) return null;
  if (!env.DB || !tagged(env.WAFFO_MERCHANT_ID, 'MER') || !tagged(env.WAFFO_STORE_ID, 'STO') ||
      !tagged(env.WAFFO_PRODUCT_ID, 'PROD') || !env.WAFFO_PRIVATE_KEY || !env.WAFFO_WEBHOOK_PUBLIC_KEY) return null;
  const catalog = plans.map((plan) => ({ ...plan, product: env[productBindings[plan.id]] }))
    .filter((plan) => tagged(plan.product, 'PROD'));
  if (new Set(catalog.map((plan) => plan.product)).size !== catalog.length) return null;
  return { origin, mode, merchant: env.WAFFO_MERCHANT_ID, store: env.WAFFO_STORE_ID,
    catalog, privateKey: env.WAFFO_PRIVATE_KEY, publicKey: env.WAFFO_WEBHOOK_PUBLIC_KEY,
    firstMonthKey: keyFormat.test(env.WMRN_FIRST_MONTH_KEY ?? '') ? env.WMRN_FIRST_MONTH_KEY : null,
    firstMonthCoupon: tagged(env.WAFFO_FIRST_MONTH_COUPON, 'CPN') ? env.WAFFO_FIRST_MONTH_COUPON : null,
    email: env.PRO_EMAIL,
    firstMonthOpen: env.WMRN_FIRST_MONTH_OPEN === '1' && catalog.some((plan) => plan.id === 'month'),
    sales: env.WMRN_PRO_SALES_OPEN === '1', db: env.DB };
}

const secret = () => randomBytes(32).toString('base64url');
const hash = (token) => createHash('sha256').update('wmrn-pro:' + token).digest('hex');
function cookie(request) {
  const token = request.headers.get('cookie')?.split(/;\s*/).find((pair) => pair.startsWith(SLOT + '='))?.slice(SLOT.length + 1);
  return keyFormat.test(token || '') ? token : null;
}
function json(status, body, token) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
  if (token) headers['Set-Cookie'] = `${SLOT}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000`;
  return Response.json(body, { status, headers });
}

async function bytes(request, limit) {
  if (!request.body || Number(request.headers.get('content-length')) > limit) throw new Error('Invalid body');
  const reader = request.body.getReader();
  const output = new Uint8Array(limit);
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return output.subarray(0, offset);
    if (offset + value.length > limit) { await reader.cancel(); throw new Error('Invalid body'); }
    output.set(value, offset);
    offset += value.length;
  }
}

function owned(config, token) {
  if (!token) return null;
  const owner = hash(token);
  return config.db.prepare(`SELECT * FROM (
      SELECT * FROM pro_orders WHERE mode=? AND owner_hash=?
      UNION ALL
      SELECT orders.* FROM pro_restored_passes AS pass JOIN pro_orders AS orders ON orders.id=pass.order_id
      WHERE pass.mode=? AND pass.owner_hash=? AND orders.mode=pass.mode
    )
    ORDER BY (state='paid' AND expires_at>?) DESC,
      CASE WHEN state='paid' AND expires_at>? THEN expires_at END DESC,
      (state IN ('creating','pending','paid')) DESC, created_at DESC LIMIT 1`)
    .bind(config.mode, owner, config.mode, owner, Date.now(), Date.now()).first();
}

function status(config, order) {
  let state = order?.state ?? 'none';
  if (state === 'paid') state = order.expires_at > Date.now() ? 'active' : 'expired';
  if (state === 'creating') state = 'pending';
  return { available: config.sales, mode: config.mode, state,
    plans: config.catalog.map((plan) => plan.id),
    ...(config.email && config.firstMonthKey ? { restoreAvailable: true } : {}),
    ...(order ? { passDays: order.pass_days ?? 7 } : {}),
    ...(order?.first_price_cents ? { firstMonthOrderPrice: (order.first_price_cents / 100).toFixed(2) } : {}),
    ...(state === 'active' ? { expiresAt: new Date(order.expires_at).toISOString(),
      remainingDays: Math.max(1, Math.ceil((order.expires_at - Date.now()) / day)) } : {}),
    ...(state === 'pending' && order.checkout_url && order.session_expires_at > Date.now()
      ? { checkoutUrl: order.checkout_url } : {}),
  };
}

async function currentStatus(config, token, order) {
  const result = status(config, order);
  if (config.sales && config.firstMonthOpen && config.firstMonthCoupon && config.firstMonthKey && config.email) {
    result.firstMonth = await firstMonthStatus(config, token ? hash(token) : null, order);
  }
  return result;
}

async function reconcileExpired(config, order) {
  const now = Date.now();
  if (order?.state !== 'pending' || !order.session_expires_at || order.session_expires_at > now) return false;
  const facts = await orderFacts(config, order.id);
  if (!Array.isArray(facts.onetimeOrders) || !Array.isArray(facts.payments) || facts.payments.length) return false;
  const [current] = facts.onetimeOrders;
  // An unused session can expire without an order or an expiry delivery.
  // Allow Waffo's order view time to settle before releasing an unused quote.
  const unused = facts.onetimeOrders.length === 0 && now >= order.session_expires_at + 120000;
  const canceled = facts.onetimeOrders.length === 1 && matches(order, current) && current.status === 'canceled';
  if (!unused && !canceled) return false;
  const change = await config.db.prepare(`UPDATE pro_orders SET state='closed',checkout_url=NULL WHERE id=? AND state='pending'`)
    .bind(order.id).run();
  return Boolean(change.meta.changes);
}

async function start(config, token, request) {
  if (!config.sales) return json(403, { error: 'sales_closed' });
  if (!token) return json(409, { error: 'session_required' });
  let choice = 'week';
  let promotion = false;
  if (request.body) {
    try {
      const input = await bytes(request, 256);
      if (input.length) {
        const data = JSON.parse(new TextDecoder().decode(input));
        choice = data.plan;
        promotion = data.firstMonth === true;
      }
    }
    catch { return json(400, { error: 'invalid_plan' }); }
  }
  const plan = config.catalog.find((entry) => entry.id === choice);
  if (!plan) return json(400, { error: 'invalid_plan' });
  const now = Date.now();
  const owner = hash(token);
  const current = await owned(config, token);
  if (status(config, current).state === 'active') return json(200, await currentStatus(config, token, current));
  let buyer;
  if (promotion) {
    if (!config.firstMonthOpen || !config.firstMonthCoupon || !config.firstMonthKey || !config.email || choice !== 'month') {
      return json(409, { error: 'offer_unavailable' });
    }
    if (status(config, current).state === 'pending') return json(200, await currentStatus(config, token, current));
    buyer = await firstMonthBrowser(config, owner);
    if (!buyer || buyer.rejected || await priorPayment(config, owner)) return json(409, { error: 'offer_ineligible' });
    if (!await eligibleEmail(config, buyer)) {
      await rejectEmail(config, owner, buyer.email_hash);
      return json(409, { error: 'offer_ineligible' });
    }
    const reserved = await config.db.prepare(`SELECT * FROM pro_orders WHERE mode=? AND first_email_hash=? AND state='pending'`)
      .bind(config.mode, buyer.email_hash).first();
    await reconcileExpired(config, reserved);
  }
  // A creating row never exposes a URL. Pending rows may have a payable
  // order and only the provider can establish they are safe to replace.
  const closeOrExpire = config.db.prepare(`UPDATE pro_orders
    SET state=CASE WHEN state='paid' THEN 'expired' ELSE 'closed' END
    WHERE mode=? AND owner_hash=? AND ((state='paid' AND expires_at<=?) OR (state='creating' AND created_at<?))`)
    .bind(config.mode, owner, now, now - 60000);
  const id = `wmrn_${crypto.randomUUID()}`;
  const hold = now + 12 * 60000;
  const noRestoredPass = `NOT EXISTS (SELECT 1 FROM pro_restored_passes AS pass
    JOIN pro_orders AS orders ON orders.id=pass.order_id AND orders.mode=pass.mode
    WHERE pass.mode=? AND pass.owner_hash=? AND orders.state='paid' AND orders.expires_at>?)`;
  // Expired Waffo codes stay reserved until they can no longer be used outside the hosted session.
  const reserve = buyer ? config.db.prepare(`INSERT OR IGNORE INTO pro_orders
    (id,owner_hash,mode,store_id,product_id,created_at,pass_days,first_email_hash,first_hold_until,first_price_cents,state)
    SELECT ?,?,?,?,?,?,?,?,?,?,'creating'
    WHERE NOT EXISTS (SELECT 1 FROM pro_orders WHERE mode=? AND first_email_hash=? AND first_hold_until>?)
      AND NOT EXISTS (SELECT 1 FROM pro_orders WHERE mode=? AND owner_hash=? AND (paid_at IS NOT NULL OR state='revoked'))
      AND ${noRestoredPass}`)
    .bind(id, owner, config.mode, config.store, plan.product, now, plan.days, buyer.email_hash, hold, cents(firstMonth.price), config.mode, buyer.email_hash, now, config.mode, owner, config.mode, owner, now)
    : config.db.prepare(`INSERT OR IGNORE INTO pro_orders
    (id,owner_hash,mode,store_id,product_id,created_at,pass_days,state)
    SELECT ?,?,?,?,?,?,?,'creating' WHERE ${noRestoredPass}`)
    .bind(id, owner, config.mode, config.store, plan.product, now, plan.days, config.mode, owner, now);
  const [, inserted] = await config.db.batch([closeOrExpire, reserve]);
  if (!inserted.meta.changes) {
    const existing = await owned(config, token);
    if (buyer && !['pending', 'active'].includes(status(config, existing).state)) return json(409, { error: 'offer_reserved' });
    return json(200, await currentStatus(config, token, existing));
  }
  try {
    const session = await checkout(config, { id, product_id: plan.product, first_hold_until: hold }, plan.price, buyer?.email);
    await config.db.prepare(`UPDATE pro_orders SET state='pending', session_id=?, checkout_url=?, session_expires_at=?
      WHERE id=? AND state='creating'`).bind(session.sessionId, session.url, session.expires, id).run();
  } catch (error) {
    await config.db.prepare(`UPDATE pro_orders SET state='closed' WHERE id=? AND state='creating'`).bind(id).run();
    throw error;
  }
  return json(200, await currentStatus(config, token, await owned(config, token)));
}

function cents(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return -1;
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(String(value))) return -1;
  return Math.round(Number(value) * 100);
}

function validPrice(price, subtotal) {
  const tax = cents(price?.taxAmount);
  return price?.currency === 'USD' && cents(price.subtotal) === subtotal && tax >= 0 && cents(price.total) === subtotal + tax;
}

function validPayment(order, current, payment, subtotal, config) {
  const amount = payment.snapshotAmountDetails;
  if (!validPrice(current.priceSnapshot, subtotal)) return false;
  if (!order.first_email_hash) {
    return validPrice(amount, subtotal) && cents(amount.discountAmount) === 0 &&
      cents(amount.total) === cents(current.priceSnapshot.total);
  }
  const email = cleanEmail(current.buyerEmail);
  const tax = cents(amount?.taxAmount);
  const total = cents(amount?.total);
  const listTotal = cents(amount?.listTotal);
  return Boolean(config.firstMonthKey && email && emailKey(config, email) === order.first_email_hash &&
    amount?.currency === 'USD' && tax >= 0 && Number.isInteger(order.first_price_cents) && order.first_price_cents + tax === total &&
    listTotal === cents(current.priceSnapshot.total) && listTotal - total === cents(amount.discountAmount));
}

function matches(order, providerOrder) {
  if (providerOrder?.orderMerchantExternalId !== order.id) return false;
  let metadata = providerOrder.metadata;
  // Waffo's GraphQL metadata scalar can hold the JSON-encoded object.
  if (typeof metadata === 'string') {
    try { metadata = JSON.parse(metadata); }
    catch { return false; }
  }
  return metadata?.wmrnOrder === order.id && metadata?.wmrnProduct === order.product_id;
}

async function restorePass(config, token, email) {
  const { db, mode, store } = config;
  const owner = hash(token);
  const eligible = new Set();
  const revoked = new Set();
  for await (const payments of paidOrdersForEmail(config, email)) {
    const matchesEmail = payments.filter((payment) => payment.onetimeOrder?.status === 'completed' &&
      cleanEmail(payment.onetimeOrder.buyerEmail, 254) === email && tagged(payment.id, 'PAY'));
    if (!matchesEmail.length) continue;
    const { results } = await db.prepare(`SELECT * FROM pro_orders
      WHERE mode=? AND store_id=? AND state='paid' AND expires_at>?
      AND provider_payment_id IN (SELECT value FROM json_each(?))`)
      .bind(mode, store, Date.now(), JSON.stringify(matchesEmail.map((payment) => payment.id))).all();
    const byId = new Map(results.map((order) => [order.provider_payment_id, order]));
    for (const payment of matchesEmail) {
      const order = byId.get(payment.id);
      if (!order || payment.status !== 'succeeded' || payment.orderMerchantExternalId !== order.id ||
          payment.orderId !== order.provider_order_id || payment.onetimeOrder.id !== order.provider_order_id) continue;
      // Waffo omits merchant metadata on orders nested under payments.
      // The top-level order lookup supplies the same signed-payment checks used at fulfillment.
      const facts = await orderFacts(config, order.id);
      if (!Array.isArray(facts.onetimeOrders) || !Array.isArray(facts.payments)) throw new Error('Missing order facts');
      if (facts.onetimeOrders.length !== 1 || facts.payments.length !== 1) continue;
      const [current] = facts.onetimeOrders;
      const [settled] = facts.payments;
      if (current.id !== order.provider_order_id || current.status !== 'completed' || current.currency !== 'USD' ||
          cleanEmail(current.buyerEmail, 254) !== email || !matches(order, current) || settled.id !== payment.id ||
          settled.orderId !== current.id || settled.orderMerchantExternalId !== order.id || settled.status !== 'succeeded') continue;
      if (settled.refundStatus === 'refunded' || payment.refundStatus === 'refunded' || payment.isFullyRefunded || payment.chargebacks?.length) {
        revoked.add(order.id);
        continue;
      }
      const plan = config.catalog.find((entry) => entry.product === order.product_id && entry.days === order.pass_days);
      if (plan && ['none', 'failed'].includes(settled.refundStatus) && ['none', 'failed'].includes(payment.refundStatus) &&
          payment.isFullyRefunded === false && Array.isArray(payment.chargebacks) &&
          validPayment(order, current, settled, cents(plan.price), config)) {
        eligible.add(order.id);
      }
    }
  }
  if (revoked.size) {
    await db.prepare(`UPDATE pro_orders SET state='revoked' WHERE mode=? AND store_id=? AND state='paid'
      AND id IN (SELECT value FROM json_each(?))`).bind(mode, store, JSON.stringify([...revoked])).run();
  }
  if (!eligible.size) return json(404, { error: 'no_active_pass' });
  const linked = await db.prepare(`INSERT INTO pro_restored_passes(mode,owner_hash,order_id)
    SELECT mode,?,id FROM pro_orders WHERE mode=? AND store_id=? AND state='paid' AND expires_at>?
      AND id IN (SELECT value FROM json_each(?))
    ORDER BY expires_at DESC, paid_at DESC, id LIMIT 1
    ON CONFLICT(mode,owner_hash) DO UPDATE SET order_id=excluded.order_id`)
    .bind(owner, mode, store, Date.now(), JSON.stringify([...eligible])).run();
  if (!linked.meta.changes) return json(404, { error: 'no_active_pass' });
  return json(200, await currentStatus(config, token, await owned(config, token)), token);
}

async function webhook(request, config) {
  let event;
  try { event = signedEvent(await bytes(request, 65536), request.headers.get('X-Waffo-Signature'), config); }
  catch { return json(401, { error: 'invalid_webhook' }); }
  if (!event) return json(401, { error: 'invalid_webhook' });
  const { eventType: type, eventId: id, data } = event;
  if (!eventTypes.has(type)) return json(200, { ok: true });
  if (!data || typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return json(400, { error: 'invalid_event' });
  const { db, mode, store } = config;
  const seen = await db.prepare('SELECT 1 FROM pro_webhooks WHERE mode=? AND event_type=? AND event_id=?')
    .bind(mode, type, id).first();
  if (seen) return json(200, { ok: true });
  const expiry = type === 'checkout.expired';
  const order = await db.prepare(`SELECT * FROM pro_orders WHERE mode=? AND store_id=? AND ${expiry ? 'session_id' : 'id'}=?`)
    .bind(mode, store, expiry ? data.sessionId ?? '' : data.orderMerchantExternalId ?? '').first();
  if (!order) return json(200, { ok: true });
  const plan = config.catalog.find((candidate) => candidate.product === order.product_id && candidate.days === order.pass_days);
  if (!plan) return json(503, { error: 'unavailable_plan' });
  const subtotal = cents(plan.price);

  const facts = await orderFacts(config, order.id);
  if (!Array.isArray(facts.onetimeOrders) || !Array.isArray(facts.payments)) throw new Error('Missing order facts');
  const [current] = facts.onetimeOrders;
  if (facts.onetimeOrders.length > 1 || facts.payments.length > 1) return json(409, { error: 'ambiguous_order' });
  let update;
  if (expiry) {
    if (id !== order.session_id || data.status !== 'expired') return json(400, { error: 'invalid_expiry' });
    if (facts.payments.length || (current && (!matches(order, current) || current.status !== 'canceled' || current.id !== data.orderId))) {
      return json(503, { error: 'order_not_closed' });
    }
    update = db.prepare(`UPDATE pro_orders SET state='closed', checkout_url=NULL WHERE id=? AND state='pending'`).bind(order.id);
  } else {
    const [payment] = facts.payments;
    if (!current || !payment) return json(503, { error: 'awaiting_provider' });
    if (!matches(order, current) || current.status !== 'completed' || current.currency !== 'USD' ||
        !tagged(data.orderId, 'ORD') || !tagged(data.paymentId, 'PAY') || data.orderId !== current.id ||
        data.paymentId !== payment.id || payment.orderId !== current.id || payment.orderMerchantExternalId !== order.id ||
        payment.status !== 'succeeded' || data.currency !== 'USD' || !validPayment(order, current, payment, subtotal, config) ||
        (order.provider_payment_id && order.provider_payment_id !== payment.id)) {
      return json(409, { error: 'order_mismatch' });
    }
    if (type === 'order.completed') {
      const paid = Date.parse(data.paymentTimestamp);
      if (id !== payment.id || data.paymentStatus !== 'succeeded' || data.orderStatus !== 'completed' ||
          !Number.isFinite(paid) || paid < order.created_at - 60000 || paid > Date.now() + 60000 ||
          cents(data.chargedAmount ?? data.amount) !== cents(payment.snapshotAmountDetails.total)) {
        return json(409, { error: 'payment_mismatch' });
      }
      if (payment.refundStatus !== 'refunded') {
        update = db.prepare(`UPDATE pro_orders SET state='paid', provider_order_id=?, provider_payment_id=?,
          paid_at=?, expires_at=?, checkout_url=NULL WHERE id=? AND state='pending'`)
          .bind(current.id, payment.id, paid, paid + plan.days * day, order.id);
      }
    }
    if (type === 'refund.succeeded' && (data.refundStatus !== 'succeeded' || payment.refundStatus !== 'refunded')) {
      return json(503, { error: 'awaiting_refund' });
    }
    update ??= db.prepare(`UPDATE pro_orders SET state='revoked', provider_order_id=?, provider_payment_id=?, checkout_url=NULL
      WHERE id=? AND state IN ('pending','paid','expired')`).bind(current.id, payment.id, order.id);
  }
  await db.batch([update, db.prepare(`INSERT OR IGNORE INTO pro_webhooks (mode,event_type,event_id,received_at) VALUES (?,?,?,?)`)
    .bind(mode, type, id, Date.now())]);
  return json(200, { ok: true });
}

export async function pro(request, env) {
  const url = new URL(request.url);
  const action = url.pathname.slice(ROOT.length);
  const config = configuration(env, url.origin);
  const testAccess = request.headers.get('X-WMRN-Test-Access');
  const testAuthorized = keyFormat.test(testAccess || '') && keyFormat.test(env.WMRN_PRO_TEST_ACCESS || '') &&
    timingSafeEqual(Buffer.from(testAccess), Buffer.from(env.WMRN_PRO_TEST_ACCESS));
  if (!config || (config.mode === 'test' && action !== 'webhook' && !testAuthorized)) {
    return action === 'status' && request.method === 'GET'
      ? json(200, { available: false, state: 'none' }) : json(404, { error: 'unavailable' });
  }
  try {
    const token = cookie(request);
    if (action === 'status' && request.method === 'GET') return json(200, await currentStatus(config, token, await owned(config, token)));
    if (request.method !== 'POST') return json(405, { error: 'method' });
    if (action === 'webhook') return await webhook(request, config);
    if (request.headers.get('origin') !== config.origin) return json(403, { error: 'origin' });
    if (action === 'session' && (config.sales || (config.email && config.firstMonthKey))) return json(200, { ok: true }, token ?? secret());
    if (action === 'checkout') return await start(config, token, request);
    if (action === 'restore-send' || action === 'restore-verify') {
      if (!config.email || !config.firstMonthKey) return json(404, { error: 'unavailable' });
      if (!token) return json(409, { error: 'session_required' });
      let body;
      try { body = JSON.parse(new TextDecoder().decode(await bytes(request, 512))); }
      catch { return json(400, { error: 'invalid_input' }); }
      const email = cleanEmail(body?.email, 254);
      if (!email) return json(400, { error: 'invalid_email' });
      if (action === 'restore-send') {
        const sent = await sendRestoreCode(config, hash(token), email, request.headers.get('CF-Connecting-IP') ?? '');
        return sent ? json(200, { ok: true }) : json(429, { error: 'verification_limit' });
      }
      if (typeof body?.code !== 'string' || !/^\d{8}$/.test(body.code) ||
          !await consumeRestoreCode(config, hash(token), email, body.code)) return json(400, { error: 'invalid_code' });
      return await restorePass(config, token, email);
    }
    if (action === 'offer-send' || action === 'offer-verify') {
      if (!config.sales || !config.firstMonthOpen || !config.firstMonthCoupon || !config.firstMonthKey || !config.email || !token) {
        return json(409, { error: 'offer_unavailable' });
      }
      const owner = hash(token);
      const order = await owned(config, token);
      if (['pending', 'active'].includes(status(config, order).state) || await priorPayment(config, owner)) {
        return json(409, { error: 'offer_ineligible' });
      }
      let body;
      try { body = JSON.parse(new TextDecoder().decode(await bytes(request, 256))); }
      catch { return json(400, { error: 'invalid_input' }); }
      if (action === 'offer-send') {
        const email = cleanEmail(body?.email);
        if (!email) return json(400, { error: 'invalid_email' });
        const sent = await sendCode(config, owner, email, request.headers.get('CF-Connecting-IP') ?? '');
        return sent ? json(200, { ok: true }) : json(429, { error: 'verification_limit' });
      }
      if (typeof body?.code !== 'string' || !/^\d{8}$/.test(body.code)) return json(400, { error: 'invalid_code' });
      const verified = await verifyCode(config, owner, body.code);
      if (!verified) return json(400, { error: 'invalid_code' });
      if (!await eligibleEmail(config, verified)) await rejectEmail(config, owner, verified.email_hash);
      else {
        const reserved = await config.db.prepare(`SELECT * FROM pro_orders WHERE mode=? AND first_email_hash=? AND state='pending'`)
          .bind(config.mode, verified.email_hash).first();
        await reconcileExpired(config, reserved);
      }
      return json(200, await currentStatus(config, token, order));
    }
    if (action === 'recover') {
      let code;
      try { code = JSON.parse(new TextDecoder().decode(await bytes(request, 256))).code; }
      catch { return json(400, { error: 'invalid_code' }); }
      if (typeof code !== 'string' || !keyFormat.test(code)) return json(400, { error: 'invalid_code' });
      const original = await config.db.prepare(`SELECT * FROM pro_orders
        WHERE mode=? AND store_id=? AND owner_hash=? AND state='paid' AND expires_at>?`)
        .bind(config.mode, config.store, hash(code), Date.now()).first();
      const found = status(config, original);
      if (found.state !== 'active') return json(404, { error: 'inactive_code' });
      if (token && token !== code && ['active', 'pending'].includes(status(config, await owned(config, token)).state)) {
        return json(409, { error: 'existing_pass' });
      }
      return json(200, found, code);
    }
    const order = await owned(config, token);
    if (action === 'recovery-code' && token && order?.owner_hash === hash(token) &&
        ['pending', 'active'].includes(status(config, order).state)) return json(200, { code: token });
    if (action === 'reconcile') {
      await reconcileExpired(config, order);
      return json(200, await currentStatus(config, token, await owned(config, token)));
    }
    if (action === 'use') {
      if (status(config, order).state !== 'active') return json(403, { error: 'inactive_pass' });
      if (request.headers.get('DNT') !== '1' && request.headers.get('Sec-GPC') !== '1' &&
          request.headers.get('X-WMRN-Study') === 'allow' && order.first_used_at === null) {
        await config.db.prepare(`UPDATE pro_orders SET first_used_at=? WHERE id=? AND first_used_at IS NULL AND state='paid' AND expires_at>?`)
          .bind(Date.now(), order.id, Date.now()).run();
      }
      return json(200, status(config, await owned(config, token)));
    }
    return json(404, { error: 'unavailable' });
  } catch {
    return json(503, { error: 'temporarily_unavailable' });
  }
}
