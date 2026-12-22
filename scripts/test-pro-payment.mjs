import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fixture, origin } from './pro-payment-fixture.mjs';

const test = fixture();
const { request, payment, send, database, orders } = test;
const status = async (token) => (await request('status', { method: 'GET', token })).json();
const session = async () => (await request('session')).headers.get('set-cookie').split(';')[0].split('=')[1];
try {
  assert.deepEqual(await (await request('status', { method: 'GET', base: 'https://watermarkremovernow.com' })).json(), { available: false, state: 'none' });
  assert.deepEqual(await (await request('status', { method: 'GET', headers: { 'X-WMRN-Test-Access': '' } })).json(), { available: false, state: 'none' });
  assert.equal((await request('session', { headers: { 'X-WMRN-Test-Access': 'x'.repeat(43) } })).status, 404);
  assert.equal((await request('session', { headers: { origin: 'https://example.org' } })).status, 403);
  assert.equal((await request('checkout')).status, 409);
  const owner = await session();
  const stranger = await session();
  test.wrongStore = true;
  assert.equal((await request('checkout', { token: owner })).status, 503);
  assert.equal(test.checkoutCount, 0);
  test.wrongStore = false;
  test.unapprovedWebsite = true;
  const concurrent = await Promise.all(Array.from({ length: 3 }, () => request('checkout', { token: owner })));
  assert(concurrent.every((response) => response.status === 200));
  assert.equal((await request('checkout', { token: owner, body: '' })).status, 200);
  assert.equal(test.checkoutCount, 1);
  const offer = await status(owner);
  assert.match(offer.checkoutUrl, /^https:\/\/checkout\.waffo\.ai\/.*\?test=true$/);
  assert.equal(offer.state, 'pending');
  const ref = [...orders.keys()][0];
  const event = payment(ref);
  assert.equal((await send(event, { header: 't=0000000000000,v1=invalid' })).status, 401);
  assert.equal((await send(event, { timestamp: Date.now() - 2700001 })).status, 401);
  assert.equal((await send({ ...event, mode: 'prod' })).status, 401);
  assert.equal((await send({ ...event, storeId: 'STO_FixtureOther' })).status, 401);
  assert.equal((await send({ ...event, data: { ...event.data, chargedAmount: '4.98' } })).status, 409);
  assert.equal((await send({ ...event, data: { ...event.data, currency: 'EUR' } })).status, 409);
  assert.equal((await send({ ...event, data: { ...event.data, paymentId: 'PAY_FixtureOther' } })).status, 409);
  assert.equal((await request('use', { token: owner })).status, 403);
  assert.equal((await status(stranger)).state, 'none');
  assert.equal((await request('status?success=true', { method: 'GET', token: owner })).status, 200);
  assert.equal((await status(owner)).state, 'pending');
  assert.equal((await send(event)).status, 200);
  assert.equal((await send(event)).status, 200);
  assert.equal((await status(owner)).expiresAt, new Date(Date.parse(event.data.paymentTimestamp) + 168 * 3600000).toISOString());
  assert.equal((await status(stranger)).state, 'none');
  assert.equal((await request('recovery-code', { token: stranger })).status, 404);
  const recovered = await request('recover', { token: stranger, body: JSON.stringify({ code: owner }) });
  assert.equal(recovered.status, 200);
  assert(recovered.headers.get('set-cookie').includes('Secure; HttpOnly; SameSite=Lax'));
  assert.equal((await request('checkout', { token: owner })).status, 200);
  assert.equal(test.checkoutCount, 1);
  assert.equal((await request('use', { token: owner, headers: { DNT: '1', 'X-WMRN-Study': 'allow' } })).status, 200);
  assert.equal(database.prepare('SELECT first_used_at FROM pro_orders WHERE id=?').get(ref).first_used_at, null);
  await request('use', { token: owner, headers: { 'X-WMRN-Study': 'allow' } });
  assert(database.prepare('SELECT first_used_at FROM pro_orders WHERE id=?').get(ref).first_used_at > 0);
  orders.get(ref).refunded = true;
  const refund = { ...event, eventType: 'refund.succeeded', eventId: 'REF_Fixture1', data: { ...event.data, refundStatus: 'succeeded' } };
  assert.equal((await send(refund)).status, 200);
  assert.equal((await send(event)).status, 200);
  assert.equal((await status(owner)).state, 'revoked');
  assert.equal((await request('use', { token: owner })).status, 403);
  assert.equal((await request('checkout', { token: owner })).status, 200);
  const [pendingRef, pendingFacts] = [...orders].at(-1);
  assert.notEqual(pendingRef, ref);
  const expired = { ...event, eventType: 'checkout.expired', eventId: pendingFacts.sessionId,
    data: { status: 'expired', orderId: null, sessionId: pendingFacts.sessionId } };
  assert.equal((await send(expired)).status, 200);
  assert.equal((await status(owner)).state, 'closed');
  await request('checkout', { token: owner });
  const latest = [...orders.keys()].at(-1);
  const receipt = payment(latest);
  await send(receipt);
  const past = Date.now() - 168 * 3600000 - 1000;
  database.prepare('UPDATE pro_orders SET paid_at=?,expires_at=? WHERE id=?').run(past, past + 168 * 3600000, latest);
  assert.equal((await status(owner)).state, 'expired');
  assert.equal((await request('recover', { body: JSON.stringify({ code: owner }) })).status, 404);
  assert.equal((await request('use', { token: owner })).status, 403);
  assert.equal((await request('checkout', { token: owner, config: { ...test.env, WMRN_PRO_SALES_OPEN: '0' } })).status, 403);
  const raw = (await status(owner));
  assert(!JSON.stringify(raw).includes(origin));

  const legacy = new DatabaseSync(':memory:');
  legacy.exec(readFileSync(new URL('../migrations/0003_pro_orders.sql', import.meta.url), 'utf8'));
  legacy.prepare(`INSERT INTO pro_orders (id,owner_hash,mode,store_id,product_id,created_at,state,paid_at,expires_at)
    VALUES ('existing','owner','prod','store','product',?,'paid',?,?)`).run(past, past, past + 168 * 3600000);
  legacy.exec(readFileSync(new URL('../migrations/0004_pro_pass_days.sql', import.meta.url), 'utf8'));
  assert.deepEqual({ ...legacy.prepare('SELECT pass_days, expires_at FROM pro_orders WHERE id=\'existing\'').get() },
    { pass_days: 7, expires_at: past + 168 * 3600000 });
  legacy.close();

  for (const [plan, days, product] of [
    ['month', 30, test.env.WAFFO_PRODUCT_ID_30D], ['year', 365, test.env.WAFFO_PRODUCT_ID_365D],
  ]) {
    const token = await session();
    const mirror = await session();
    const purchase = await request('checkout', { token, body: JSON.stringify({ plan }) });
    assert.equal(purchase.status, 200);
    const [orderRef, details] = [...orders].at(-1);
    assert.equal(details.body.productId, product);
    assert.equal((await status(token)).passDays, days);
    const count = test.checkoutCount;
    assert.equal((await request('checkout', { token, body: JSON.stringify({ plan: 'week' }) })).status, 200);
    assert.equal(test.checkoutCount, count);
    const paidReceipt = payment(orderRef);
    assert.equal((await send({ ...paidReceipt, data: { ...paidReceipt.data, amount: '5.36', chargedAmount: '5.36' } })).status, 409);
    assert.equal((await send(paidReceipt)).status, 200);
    const paid = await status(token);
    assert.equal(paid.state, 'active');
    assert.equal(Date.parse(paid.expiresAt), Date.parse(paidReceipt.data.paymentTimestamp) + days * 86400000);
    const restore = await request('recover', { token: mirror, body: JSON.stringify({ code: token }) });
    assert.equal(restore.status, 200);
    assert.equal((await restore.json()).passDays, days);
    assert.equal((await request('checkout', { token, body: JSON.stringify({ plan: 'week' }) })).status, 200);
    assert.equal(test.checkoutCount, count);
    assert.equal((await send(paidReceipt)).status, 200);
    assert.equal((await status(token)).expiresAt, paid.expiresAt);
    const elapsed = Date.now() - days * 86400000 - 1000;
    database.prepare('UPDATE pro_orders SET paid_at=?,expires_at=? WHERE id=?').run(elapsed, elapsed + days * 86400000, orderRef);
    assert.equal((await status(token)).state, 'expired');
    assert.equal((await request('use', { token })).status, 403);
    details.refunded = true;
    assert.equal((await send({ ...paidReceipt, eventType: 'refund.succeeded', eventId: 'REF_' + plan,
      data: { ...paidReceipt.data, refundStatus: 'succeeded' } })).status, 200);
    assert.equal((await status(token)).state, 'revoked');
  }
  assert.equal((await request('checkout', { token: await session(), body: JSON.stringify({ plan: '__proto__' }) })).status, 400);
  console.log('Passed all three signed payment terms, legacy order migration, amount and order ownership, concurrency, expiry, recovery, refund, privacy and sales gates.');
} finally { test.close(); }
