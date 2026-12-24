import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { checkout, orderFacts, paidOrdersForEmail, signedEvent } from './waffo.mjs';
import { cleanEmail, eligibleEmail, emailKey, firstMonthBrowser, firstMonthStatus, priorPayment, rejectEmail, sendCode, verifyCode } from './first-month.mjs';
import { consumeRestoreCode, sendRestoreCode } from './restore-pro.mjs';
import { currentAuthUser } from './auth.mjs';
import plans from '../lib/pro-plans.json' with { type: 'json' };
import firstMonth from '../lib/first-month.json' with { type: 'json' };

const ROOT = '/api/_site/pro/';
const LIVE = 'https://watermarkremovernow.com';
const PREVIEWS = new Set([
  'https://prj-3f73311c-626-watermark-remov.shipsite-preview.dev',
  'https://shipsite-site-prj-3f73311c-626-watermark-remov-preview.wxic2758.workers.dev',
]);
const SLOT = '__Host-wmrn-pro';
const LOCAL_SLOT = 'wmrn_pro';
const day = 24 * 3600000;
const productBindings = { week: 'WAFFO_PRODUCT_ID', month: 'WAFFO_PRODUCT_ID_30D', year: 'WAFFO_PRODUCT_ID_365D' };
const keyFormat = /^[A-Za-z0-9_-]{43}$/;
const eventTypes = new Set(['order.completed', 'checkout.expired', 'refund.succeeded', 'chargeback.filed']);
const tagged = (value, prefix) => typeof value === 'string' && new RegExp(`^${prefix}_[A-Za-z0-9]{6,60}$`).test(value);
const isLocalOrigin = (origin) => /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(origin);

function configuration(env, origin) {
  const mode = env.WMRN_PRO_MODE;
  const localSim = mode === 'test' && env.WMRN_LOCAL_PRO_SIM === '1' && isLocalOrigin(origin);
  if (!(mode === 'prod' && origin === LIVE && env.SHIPSITE_ENVIRONMENT === 'production') &&
      !(mode === 'test' && PREVIEWS.has(origin) && env.SHIPSITE_ENVIRONMENT === 'preview') &&
      !localSim) return null;
  if (!env.DB || !tagged(env.WAFFO_MERCHANT_ID, 'MER') || !tagged(env.WAFFO_STORE_ID, 'STO') ||
      !tagged(env.WAFFO_PRODUCT_ID, 'PROD') || !env.WAFFO_PRIVATE_KEY || !env.WAFFO_WEBHOOK_PUBLIC_KEY) return null;
  const catalog = plans.map((plan) => ({ ...plan, product: env[productBindings[plan.id]] }))
    .filter((plan) => tagged(plan.product, 'PROD'));
  if (new Set(catalog.map((plan) => plan.product)).size !== catalog.length) return null;
  return { origin, mode, localSim, merchant: env.WAFFO_MERCHANT_ID, store: env.WAFFO_STORE_ID,
    catalog, privateKey: env.WAFFO_PRIVATE_KEY, publicKey: env.WAFFO_WEBHOOK_PUBLIC_KEY,
    firstMonthKey: keyFormat.test(env.WMRN_FIRST_MONTH_KEY ?? '') ? env.WMRN_FIRST_MONTH_KEY : null,
    firstMonthCoupon: tagged(env.WAFFO_FIRST_MONTH_COUPON, 'CPN') ? env.WAFFO_FIRST_MONTH_COUPON : null,
    email: env.PRO_EMAIL,
    firstMonthOpen: env.WMRN_FIRST_MONTH_OPEN === '1' && catalog.some((plan) => plan.id === 'month'),
    sales: env.WMRN_PRO_SALES_OPEN === '1', db: env.DB };
}

const secret = () => randomBytes(32).toString('base64url');
const hash = (token) => createHash('sha256').update('wmrn-pro:' + token).digest('hex');
function cookieName(origin) {
  return isLocalOrigin(origin) ? LOCAL_SLOT : SLOT;
}
function cookie(request) {
  const name = cookieName(new URL(request.url).origin);
  const token = request.headers.get('cookie')?.split(/;\s*/).find((pair) => pair.startsWith(name + '='))?.slice(name.length + 1);
  return keyFormat.test(token || '') ? token : null;
}
function json(status, body, token, origin = LIVE) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
  if (token) {
    const local = isLocalOrigin(origin);
    headers['Set-Cookie'] = `${local ? LOCAL_SLOT : SLOT}=${token}; Path=/;${local ? '' : ' Secure;'} HttpOnly; SameSite=Lax; Max-Age=2592000`;
  }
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

function owned(config, token, user = null) {
  const now = Date.now();
  if (!token && !user) return null;
  if (user && token) {
    const owner = hash(token);
    return config.db.prepare(`SELECT * FROM (
        SELECT * FROM pro_orders WHERE mode=? AND (
          user_id=? OR (buyer_email=? AND state='paid') OR (owner_hash=? AND (user_id IS NULL OR user_id=?))
        )
        UNION ALL
        SELECT orders.* FROM pro_restored_passes AS pass JOIN pro_orders AS orders ON orders.id=pass.order_id
        WHERE pass.mode=? AND pass.owner_hash=? AND orders.mode=pass.mode
      )
      ORDER BY (state='paid' AND expires_at>?) DESC,
        CASE WHEN state='paid' AND expires_at>? THEN expires_at END DESC,
        (state IN ('creating','pending','paid')) DESC, created_at DESC LIMIT 1`)
      .bind(config.mode, user.id, user.email, owner, user.id, config.mode, owner, now, now).first();
  }
  if (user) {
    return config.db.prepare(`SELECT * FROM pro_orders
      WHERE mode=? AND (user_id=? OR (buyer_email=? AND state='paid'))
      ORDER BY (state='paid' AND expires_at>?) DESC,
        CASE WHEN state='paid' AND expires_at>? THEN expires_at END DESC,
        (state IN ('creating','pending','paid')) DESC, created_at DESC LIMIT 1`)
      .bind(config.mode, user.id, user.email, now, now).first();
  }
  const owner = hash(token);
  return config.db.prepare(`SELECT * FROM (
      SELECT * FROM pro_orders WHERE mode=? AND owner_hash=? AND user_id IS NULL
      UNION ALL
      SELECT orders.* FROM pro_restored_passes AS pass JOIN pro_orders AS orders ON orders.id=pass.order_id
      WHERE pass.mode=? AND pass.owner_hash=? AND orders.mode=pass.mode
    )
    ORDER BY (state='paid' AND expires_at>?) DESC,
      CASE WHEN state='paid' AND expires_at>? THEN expires_at END DESC,
      (state IN ('creating','pending','paid')) DESC, created_at DESC LIMIT 1`)
    .bind(config.mode, owner, config.mode, owner, now, now).first();
}

function status(config, order, user = null) {
  let state = order?.state ?? 'none';
  if (state === 'paid') state = order.expires_at > Date.now() ? 'active' : 'expired';
  if (state === 'creating') state = 'pending';
  return { available: config.sales, mode: config.mode, state,
    plans: config.catalog.map((plan) => plan.id),
    ...(config.email && config.firstMonthKey ? { restoreAvailable: true } : {}),
    ...(user ? { signedIn: true, accountEmail: user.email } : {}),
    ...(order ? { passDays: order.pass_days ?? 7 } : {}),
    ...(order?.first_price_cents ? { firstMonthOrderPrice: (order.first_price_cents / 100).toFixed(2) } : {}),
    ...(state === 'active' ? { expiresAt: new Date(order.expires_at).toISOString(),
      remainingDays: Math.max(1, Math.ceil((order.expires_at - Date.now()) / day)) } : {}),
    ...(state === 'pending' && order.checkout_url && order.session_expires_at > Date.now()
      ? { checkoutUrl: order.checkout_url } : {}),
  };
}

async function currentStatus(config, token, order, user = null) {
  const result = status(config, order, user);
  if (config.sales && config.firstMonthOpen && config.firstMonthCoupon && config.firstMonthKey && config.email) {
    result.firstMonth = await firstMonthStatus(config, token ? hash(token) : null, order, user);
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

async function start(config, token, request, user = null) {
  if (!config.sales) return json(403, { error: 'sales_closed' }, null, config.origin);
  if (!token && !user) return json(409, { error: 'session_required' }, null, config.origin);
  let minted = null;
  if (!token && user) {
    token = secret();
    minted = token;
  }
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
    catch { return json(400, { error: 'invalid_plan' }, minted, config.origin); }
  }
  const plan = config.catalog.find((entry) => entry.id === choice);
  if (!plan) return json(400, { error: 'invalid_plan' }, minted, config.origin);
  const now = Date.now();
  const owner = hash(token);
  const current = await owned(config, token, user);
  if (status(config, current, user).state === 'active') return json(200, await currentStatus(config, token, current, user), minted, config.origin);
  let buyer;
  const accountEmail = user ? cleanEmail(user.email, 64) : null;
  if (promotion) {
    if (!config.firstMonthOpen || !config.firstMonthCoupon || !config.firstMonthKey || !config.email || choice !== 'month') {
      return json(409, { error: 'offer_unavailable' }, minted, config.origin);
    }
    if (status(config, current, user).state === 'pending') return json(200, await currentStatus(config, token, current, user), minted, config.origin);
    if (accountEmail) {
      const emailHash = emailKey(config, accountEmail);
      const priorReject = await config.db.prepare('SELECT 1 FROM pro_email_codes WHERE mode=? AND email_hash=? AND rejected=1 LIMIT 1')
        .bind(config.mode, emailHash).first();
      if (priorReject || await priorPayment(config, owner, user.id)) {
        return json(409, { error: 'offer_ineligible' }, minted, config.origin);
      }
      buyer = { email: accountEmail, email_hash: emailHash, rejected: 0 };
      if (!await eligibleEmail(config, buyer)) {
        await config.db.prepare(`INSERT INTO pro_email_codes(mode,owner_hash,email,email_hash,code_hash,sent_at,verified_at,rejected)
          VALUES (?,?,?,?,?,?,?,1)
          ON CONFLICT(mode,owner_hash) DO UPDATE SET email=excluded.email,email_hash=excluded.email_hash,rejected=1`)
          .bind(config.mode, owner, accountEmail, emailHash, 'google-verified', now, now).run();
        return json(409, { error: 'offer_ineligible' }, minted, config.origin);
      }
    } else {
      buyer = await firstMonthBrowser(config, owner);
      if (!buyer || buyer.rejected || await priorPayment(config, owner)) return json(409, { error: 'offer_ineligible' }, minted, config.origin);
      if (!await eligibleEmail(config, buyer)) {
        await rejectEmail(config, owner, buyer.email_hash);
        return json(409, { error: 'offer_ineligible' }, minted, config.origin);
      }
    }
    const reserved = await config.db.prepare(`SELECT * FROM pro_orders WHERE mode=? AND first_email_hash=? AND state='pending'`)
      .bind(config.mode, buyer.email_hash).first();
    await reconcileExpired(config, reserved);
  }
  const checkoutEmail = buyer?.email ?? accountEmail ?? null;
  const userId = user?.id ?? null;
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
  const noActiveAccountPass = userId
    ? `AND NOT EXISTS (SELECT 1 FROM pro_orders WHERE mode=? AND (user_id=? OR buyer_email=?) AND state='paid' AND expires_at>?)`
    : '';
  // Expired Waffo codes stay reserved until they can no longer be used outside the hosted session.
  const reserve = buyer ? config.db.prepare(`INSERT OR IGNORE INTO pro_orders
    (id,owner_hash,mode,store_id,product_id,created_at,pass_days,first_email_hash,first_hold_until,first_price_cents,user_id,buyer_email,state)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,'creating'
    WHERE NOT EXISTS (SELECT 1 FROM pro_orders WHERE mode=? AND first_email_hash=? AND first_hold_until>?)
      AND NOT EXISTS (SELECT 1 FROM pro_orders WHERE mode=? AND (owner_hash=?${userId ? ' OR user_id=?' : ''}) AND (paid_at IS NOT NULL OR state='revoked'))
      AND ${noRestoredPass} ${noActiveAccountPass}`)
    .bind(id, owner, config.mode, config.store, plan.product, now, plan.days, buyer.email_hash, hold, cents(firstMonth.price), userId, checkoutEmail,
      config.mode, buyer.email_hash, now,
      config.mode, owner, ...(userId ? [userId] : []),
      config.mode, owner, now,
      ...(userId ? [config.mode, userId, user.email, now] : []))
    : config.db.prepare(`INSERT OR IGNORE INTO pro_orders
    (id,owner_hash,mode,store_id,product_id,created_at,pass_days,user_id,buyer_email,state)
    SELECT ?,?,?,?,?,?,?,?,?,'creating' WHERE ${noRestoredPass} ${noActiveAccountPass}`)
    .bind(id, owner, config.mode, config.store, plan.product, now, plan.days, userId, checkoutEmail,
      config.mode, owner, now,
      ...(userId ? [config.mode, userId, user.email, now] : []));
  const [, inserted] = await config.db.batch([closeOrExpire, reserve]);
  if (!inserted.meta.changes) {
    const existing = await owned(config, token, user);
    if (buyer && !['pending', 'active'].includes(status(config, existing, user).state)) return json(409, { error: 'offer_reserved' }, minted, config.origin);
    return json(200, await currentStatus(config, token, existing, user), minted, config.origin);
  }
  try {
    const session = await checkout(config, { id, product_id: plan.product, first_hold_until: hold }, plan.price, {
      buyerEmail: checkoutEmail,
      promoEmail: buyer?.email ?? null,
      country: request.cf?.country ?? null,
    });
    await config.db.prepare(`UPDATE pro_orders SET state='pending', session_id=?, checkout_url=?, session_expires_at=?
      WHERE id=? AND state='creating'`).bind(session.sessionId, session.url, session.expires, id).run();
  } catch (error) {
    await config.db.prepare(`UPDATE pro_orders SET state='closed' WHERE id=? AND state='creating'`).bind(id).run();
    throw error;
  }
  return json(200, await currentStatus(config, token, await owned(config, token, user), user), minted, config.origin);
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

async function verifyOrdersForEmail(config, email) {
  const { db, mode, store } = config;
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
  return eligible;
}

async function restorePass(config, token, email, user = null) {
  const { db, mode, store } = config;
  const owner = hash(token);
  const eligible = await verifyOrdersForEmail(config, email);
  if (!eligible.size) return json(404, { error: 'no_active_pass' }, null, config.origin);
  const linked = await db.prepare(`INSERT INTO pro_restored_passes(mode,owner_hash,order_id)
    SELECT mode,?,id FROM pro_orders WHERE mode=? AND store_id=? AND state='paid' AND expires_at>?
      AND id IN (SELECT value FROM json_each(?))
    ORDER BY expires_at DESC, paid_at DESC, id LIMIT 1
    ON CONFLICT(mode,owner_hash) DO UPDATE SET order_id=excluded.order_id`)
    .bind(owner, mode, store, Date.now(), JSON.stringify([...eligible])).run();
  if (!linked.meta.changes) return json(404, { error: 'no_active_pass' }, null, config.origin);
  return json(200, await currentStatus(config, token, await owned(config, token, user), user), token, config.origin);
}

export async function syncUserPro(request, env, user) {
  if (!user?.id || !user?.email) return null;
  const url = new URL(request.url);
  const config = configuration(env, url.origin);
  if (!config) return null;
  const now = Date.now();
  const token = cookie(request);
  // 1) Attach any anonymous active pass in this browser to the newly signed-in account.
  if (token) {
    await config.db.prepare(`UPDATE pro_orders SET user_id=?, buyer_email=COALESCE(buyer_email, ?)
      WHERE mode=? AND store_id=? AND owner_hash=? AND user_id IS NULL AND state='paid' AND expires_at>?`)
      .bind(user.id, user.email, config.mode, config.store, hash(token), now).run();
  }
  // 2) Attach any D1 active order already recording this buyer email.
  await config.db.prepare(`UPDATE pro_orders SET user_id=?
    WHERE mode=? AND store_id=? AND buyer_email=? AND user_id IS NULL AND state='paid' AND expires_at>?`)
    .bind(user.id, config.mode, config.store, user.email, now).run();
  // 3) Check if active now; if not, reconcile legacy pre-Google orders from Waffo by verified Gmail.
  const current = await owned(config, token, user);
  if (status(config, current, user).state === 'active') return status(config, current, user);
  try {
    const eligible = await verifyOrdersForEmail(config, user.email);
    if (eligible.size) {
      await config.db.prepare(`UPDATE pro_orders SET user_id=COALESCE(user_id, ?), buyer_email=COALESCE(buyer_email, ?)
        WHERE mode=? AND store_id=? AND state='paid' AND expires_at>? AND id IN (SELECT value FROM json_each(?))`)
        .bind(user.id, user.email, config.mode, config.store, now, JSON.stringify([...eligible])).run();
    }
  } catch { /* Waffo lookup failure never blocks sign-in. */ }
  return status(config, await owned(config, token, user), user);
}

export async function getAccountPro(request, env, user) {
  const url = new URL(request.url);
  const config = configuration(env, url.origin);
  if (!config) return null;
  if (config.mode === 'test' && !config.localSim) {
    const testAccess = request.headers.get('X-WMRN-Test-Access');
    const ok = keyFormat.test(testAccess || '') && keyFormat.test(env.WMRN_PRO_TEST_ACCESS || '') &&
      timingSafeEqual(Buffer.from(testAccess), Buffer.from(env.WMRN_PRO_TEST_ACCESS));
    if (!ok) return null;
  }
  const token = cookie(request);
  return status(config, await owned(config, token, user), user);
}

async function webhook(request, config) {
  let event;
  try { event = signedEvent(await bytes(request, 65536), request.headers.get('X-Waffo-Signature'), config); }
  catch { return json(401, { error: 'invalid_webhook' }, null, config.origin); }
  if (!event) return json(401, { error: 'invalid_webhook' }, null, config.origin);
  const { eventType: type, eventId: id, data } = event;
  if (!eventTypes.has(type)) return json(200, { ok: true }, null, config.origin);
  if (!data || typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return json(400, { error: 'invalid_event' }, null, config.origin);
  const { db, mode, store } = config;
  const seen = await db.prepare('SELECT 1 FROM pro_webhooks WHERE mode=? AND event_type=? AND event_id=?')
    .bind(mode, type, id).first();
  if (seen) return json(200, { ok: true }, null, config.origin);
  const expiry = type === 'checkout.expired';
  const order = await db.prepare(`SELECT * FROM pro_orders WHERE mode=? AND store_id=? AND ${expiry ? 'session_id' : 'id'}=?`)
    .bind(mode, store, expiry ? data.sessionId ?? '' : data.orderMerchantExternalId ?? '').first();
  if (!order) return json(200, { ok: true }, null, config.origin);
  const plan = config.catalog.find((candidate) => candidate.product === order.product_id && candidate.days === order.pass_days);
  if (!plan) return json(503, { error: 'unavailable_plan' }, null, config.origin);
  const subtotal = cents(plan.price);

  const facts = await orderFacts(config, order.id);
  if (!Array.isArray(facts.onetimeOrders) || !Array.isArray(facts.payments)) throw new Error('Missing order facts');
  const [current] = facts.onetimeOrders;
  if (facts.onetimeOrders.length > 1 || facts.payments.length > 1) return json(409, { error: 'ambiguous_order' }, null, config.origin);
  let update;
  if (expiry) {
    if (id !== order.session_id || data.status !== 'expired') return json(400, { error: 'invalid_expiry' }, null, config.origin);
    if (facts.payments.length || (current && (!matches(order, current) || current.status !== 'canceled' || current.id !== data.orderId))) {
      return json(503, { error: 'order_not_closed' }, null, config.origin);
    }
    update = db.prepare(`UPDATE pro_orders SET state='closed', checkout_url=NULL WHERE id=? AND state='pending'`).bind(order.id);
  } else {
    const [payment] = facts.payments;
    if (!current || !payment) return json(503, { error: 'awaiting_provider' }, null, config.origin);
    if (!matches(order, current) || current.status !== 'completed' || current.currency !== 'USD' ||
        !tagged(data.orderId, 'ORD') || !tagged(data.paymentId, 'PAY') || data.orderId !== current.id ||
        data.paymentId !== payment.id || payment.orderId !== current.id || payment.orderMerchantExternalId !== order.id ||
        payment.status !== 'succeeded' || data.currency !== 'USD' || !validPayment(order, current, payment, subtotal, config) ||
        (order.provider_payment_id && order.provider_payment_id !== payment.id)) {
      return json(409, { error: 'order_mismatch' }, null, config.origin);
    }
    const receiptEmail = cleanEmail(current.buyerEmail, 254);
    if (type === 'order.completed') {
      const paid = Date.parse(data.paymentTimestamp);
      if (id !== payment.id || data.paymentStatus !== 'succeeded' || data.orderStatus !== 'completed' ||
          !Number.isFinite(paid) || paid < order.created_at - 60000 || paid > Date.now() + 60000 ||
          cents(data.chargedAmount ?? data.amount) !== cents(payment.snapshotAmountDetails.total)) {
        return json(409, { error: 'payment_mismatch' }, null, config.origin);
      }
      if (payment.refundStatus !== 'refunded') {
        update = db.prepare(`UPDATE pro_orders SET state='paid', provider_order_id=?, provider_payment_id=?,
          paid_at=?, expires_at=?, buyer_email=COALESCE(buyer_email, ?), checkout_url=NULL WHERE id=? AND state='pending'`)
          .bind(current.id, payment.id, paid, paid + plan.days * day, receiptEmail, order.id);
      }
    }
    if (type === 'refund.succeeded' && (data.refundStatus !== 'succeeded' || payment.refundStatus !== 'refunded')) {
      return json(503, { error: 'awaiting_refund' }, null, config.origin);
    }
    update ??= db.prepare(`UPDATE pro_orders SET state='revoked', provider_order_id=?, provider_payment_id=?, checkout_url=NULL
      WHERE id=? AND state IN ('pending','paid','expired')`).bind(current.id, payment.id, order.id);
  }
  await db.batch([update, db.prepare(`INSERT OR IGNORE INTO pro_webhooks (mode,event_type,event_id,received_at) VALUES (?,?,?,?)`)
    .bind(mode, type, id, Date.now())]);
  return json(200, { ok: true }, null, config.origin);
}

export async function pro(request, env) {
  const url = new URL(request.url);
  const action = url.pathname.slice(ROOT.length);
  const config = configuration(env, url.origin);
  const testAccess = request.headers.get('X-WMRN-Test-Access');
  const testAuthorized = Boolean(config?.localSim) || (keyFormat.test(testAccess || '') && keyFormat.test(env.WMRN_PRO_TEST_ACCESS || '') &&
    timingSafeEqual(Buffer.from(testAccess), Buffer.from(env.WMRN_PRO_TEST_ACCESS)));
  if (!config || (config.mode === 'test' && action !== 'webhook' && !testAuthorized)) {
    return action === 'status' && request.method === 'GET'
      ? json(200, { available: false, state: 'none' }, null, url.origin) : json(404, { error: 'unavailable' }, null, url.origin);
  }
  try {
    const token = cookie(request);
    const user = action === 'webhook' ? null : await currentAuthUser(request, env);
    if (action === 'status' && request.method === 'GET') {
      return json(200, await currentStatus(config, token, await owned(config, token, user), user), null, config.origin);
    }
    if (request.method !== 'POST') return json(405, { error: 'method' }, null, config.origin);
    if (action === 'webhook') return await webhook(request, config);
    if (request.headers.get('origin') !== config.origin) return json(403, { error: 'origin' }, null, config.origin);
    if (action === 'session' && (config.sales || (config.email && config.firstMonthKey))) {
      return json(200, { ok: true }, token ?? secret(), config.origin);
    }
    if (action === 'checkout') return await start(config, token, request, user);
    if (action === 'restore-send' || action === 'restore-verify') {
      if (!config.email || !config.firstMonthKey) return json(404, { error: 'unavailable' }, null, config.origin);
      if (!token) return json(409, { error: 'session_required' }, null, config.origin);
      let body;
      try { body = JSON.parse(new TextDecoder().decode(await bytes(request, 512))); }
      catch { return json(400, { error: 'invalid_input' }, null, config.origin); }
      const email = cleanEmail(body?.email, 254);
      if (!email) return json(400, { error: 'invalid_email' }, null, config.origin);
      if (action === 'restore-send') {
        const sent = await sendRestoreCode(config, hash(token), email, request.headers.get('CF-Connecting-IP') ?? '');
        return sent ? json(200, { ok: true }, null, config.origin) : json(429, { error: 'verification_limit' }, null, config.origin);
      }
      if (typeof body?.code !== 'string' || !/^\d{8}$/.test(body.code) ||
          !await consumeRestoreCode(config, hash(token), email, body.code)) return json(400, { error: 'invalid_code' }, null, config.origin);
      return await restorePass(config, token, email, user);
    }
    if (action === 'offer-send' || action === 'offer-verify') {
      if (!config.sales || !config.firstMonthOpen || !config.firstMonthCoupon || !config.firstMonthKey || !config.email || !token) {
        return json(409, { error: 'offer_unavailable' }, null, config.origin);
      }
      const owner = hash(token);
      const order = await owned(config, token, user);
      if (['pending', 'active'].includes(status(config, order, user).state) || await priorPayment(config, owner, user?.id)) {
        return json(409, { error: 'offer_ineligible' }, null, config.origin);
      }
      let body;
      try { body = JSON.parse(new TextDecoder().decode(await bytes(request, 256))); }
      catch { return json(400, { error: 'invalid_input' }, null, config.origin); }
      if (action === 'offer-send') {
        const email = cleanEmail(body?.email);
        if (!email) return json(400, { error: 'invalid_email' }, null, config.origin);
        const sent = await sendCode(config, owner, email, request.headers.get('CF-Connecting-IP') ?? '');
        return sent ? json(200, { ok: true }, null, config.origin) : json(429, { error: 'verification_limit' }, null, config.origin);
      }
      if (typeof body?.code !== 'string' || !/^\d{8}$/.test(body.code)) return json(400, { error: 'invalid_code' }, null, config.origin);
      const verified = await verifyCode(config, owner, body.code);
      if (!verified) return json(400, { error: 'invalid_code' }, null, config.origin);
      if (!await eligibleEmail(config, verified)) await rejectEmail(config, owner, verified.email_hash);
      else {
        const reserved = await config.db.prepare(`SELECT * FROM pro_orders WHERE mode=? AND first_email_hash=? AND state='pending'`)
          .bind(config.mode, verified.email_hash).first();
        await reconcileExpired(config, reserved);
      }
      return json(200, await currentStatus(config, token, order, user), null, config.origin);
    }
    if (action === 'recover') {
      let code;
      try { code = JSON.parse(new TextDecoder().decode(await bytes(request, 256))).code; }
      catch { return json(400, { error: 'invalid_code' }, null, config.origin); }
      if (typeof code !== 'string' || !keyFormat.test(code)) return json(400, { error: 'invalid_code' }, null, config.origin);
      const original = await config.db.prepare(`SELECT * FROM pro_orders
        WHERE mode=? AND store_id=? AND owner_hash=? AND state='paid' AND expires_at>?`)
        .bind(config.mode, config.store, hash(code), Date.now()).first();
      const found = status(config, original, user);
      if (found.state !== 'active') return json(404, { error: 'inactive_code' }, null, config.origin);
      if (token && token !== code && ['active', 'pending'].includes(status(config, await owned(config, token, user), user).state)) {
        return json(409, { error: 'existing_pass' }, null, config.origin);
      }
      return json(200, found, code, config.origin);
    }
    const order = await owned(config, token, user);
    if (action === 'recovery-code' && token && order?.owner_hash === hash(token) &&
        ['pending', 'active'].includes(status(config, order, user).state)) return json(200, { code: token }, null, config.origin);
    if (action === 'reconcile') {
      await reconcileExpired(config, order);
      return json(200, await currentStatus(config, token, await owned(config, token, user), user), null, config.origin);
    }
    if (action === 'use') {
      if (status(config, order, user).state !== 'active') return json(403, { error: 'inactive_pass' }, null, config.origin);
      if (request.headers.get('DNT') !== '1' && request.headers.get('Sec-GPC') !== '1' &&
          request.headers.get('X-WMRN-Study') === 'allow' && order.first_used_at === null) {
        await config.db.prepare(`UPDATE pro_orders SET first_used_at=? WHERE id=? AND first_used_at IS NULL AND state='paid' AND expires_at>?`)
          .bind(Date.now(), order.id, Date.now()).run();
      }
      return json(200, status(config, await owned(config, token, user), user), null, config.origin);
    }
    return json(404, { error: 'unavailable' }, null, config.origin);
  } catch {
    return json(503, { error: 'temporarily_unavailable' }, null, url.origin);
  }
}
