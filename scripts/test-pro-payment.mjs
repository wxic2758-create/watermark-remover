import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker.mjs';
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
  test.enableFirstMonth();
  const attempt = (token, plan = 'month') => request('checkout', { token, body: JSON.stringify({ plan, firstMonth: true }) });
  const sendCode = (token, email) => request('offer-send', { token, body: JSON.stringify({ email }) });
  const verifyCode = (token, code) => request('offer-verify', { token, body: JSON.stringify({ code }) });
  const email = 'first.buyer+one@gmail.com';
  const first = await session();
  const second = await session();
  assert.equal((await attempt(first)).status, 409);
  assert.equal((await attempt(first, 'week')).status, 409);
  assert.equal((await sendCode(first, email)).status, 200);
  const code = test.emails.get(email);
  assert.equal((await verifyCode(second, code)).status, 400);
  assert.equal((await verifyCode(first, code === '00000000' ? '00000001' : '00000000')).status, 400);
  assert.equal((await (await verifyCode(first, code)).json()).firstMonth, 'eligible');
  assert.equal((await verifyCode(first, code)).status, 400);
  const alias = 'firstbuyer+two@gmail.com';
  assert.equal((await sendCode(second, alias)).status, 200);
  assert.equal((await (await verifyCode(second, test.emails.get(alias))).json()).firstMonth, 'eligible');
  const submissions = await Promise.all([attempt(first), attempt(second)]);
  assert.deepEqual(submissions.map(result => result.status).sort(), [200, 409]);
  const buyer = submissions[0].ok ? first : second;
  const [promoRef, promo] = [...orders].at(-1);
  const pending = await status(buyer);
  assert.equal(pending.firstMonthOrderPrice, '7.99');
  assert.equal(pending.passDays, 30);
  const promoEvent = payment(promoRef);
  promo.emailOverride = 'unverified@example.com';
  assert.equal((await send(promoEvent)).status, 409);
  delete promo.emailOverride;
  promo.amountOverride = '8.86';
  assert.equal((await send(promoEvent)).status, 409);
  delete promo.amountOverride;
  assert.equal((await send(promoEvent)).status, 200);
  assert.equal((await send(promoEvent)).status, 200);
  assert.equal((await status(buyer)).expiresAt,
    new Date(Date.parse(promoEvent.data.paymentTimestamp) + 720 * 3600000).toISOString());
  const promoMirror = await session();
  const receiptAddress = promo.body.buyerEmail;
  assert.equal((await request('restore-send', { token: promoMirror, body: JSON.stringify({ email: receiptAddress }) })).status, 200);
  assert.equal((await request('restore-verify', { token: promoMirror,
    body: JSON.stringify({ email: receiptAddress, code: test.emails.get(receiptAddress) }) })).status, 200);
  assert.equal((await status(promoMirror)).expiresAt, (await status(buyer)).expiresAt);
  promo.refunded = true;
  assert.equal((await send({ ...promoEvent, eventType: 'refund.succeeded', eventId: 'REF_FirstMonth',
    data: { ...promoEvent.data, refundStatus: 'succeeded' } })).status, 200);
  assert.equal((await status(buyer)).state, 'revoked');
  assert.equal((await status(promoMirror)).state, 'revoked');
  assert.equal((await request('use', { token: buyer })).status, 403);
  assert.equal((await attempt(buyer === first ? second : first)).status, 409);
  assert.equal((await request('checkout', { token: buyer, body: JSON.stringify({ plan: 'month' }) })).status, 200);
  assert.equal([...orders].at(-1)[1].body.promotionCode, undefined);

  const oldEmail = 'returning@example.com';
  test.previousBuyers.add(oldEmail);
  const returning = await session();
  assert.equal((await sendCode(returning, oldEmail)).status, 200);
  assert.equal((await (await verifyCode(returning, test.emails.get(oldEmail))).json()).firstMonth, 'ineligible');
  assert.equal((await attempt(returning)).status, 409);
  const retryEmail = 'retry@example.com';
  const retryBuyer = await session();
  assert.equal((await sendCode(retryBuyer, retryEmail)).status, 200);
  assert.equal((await verifyCode(retryBuyer, test.emails.get(retryEmail))).status, 200);
  assert.equal((await attempt(retryBuyer)).status, 200);
  const abandoned = [...orders.keys()].at(-1);
  const now = Date.now();
  const expire = database.prepare('UPDATE pro_orders SET session_expires_at=?,first_hold_until=? WHERE id=?');
  expire.run(now - 30000, now + 90000, abandoned);
  assert.equal((await (await request('reconcile', { token: retryBuyer })).json()).state, 'pending');
  expire.run(now - 121000, now - 1000, abandoned);
  assert.equal((await (await request('reconcile', { token: retryBuyer })).json()).state, 'closed');
  assert.equal((await attempt(retryBuyer)).status, 200);
  assert.notEqual([...orders.keys()].at(-1), abandoned);
  {
    const receiptEmail = 'receipt@example.test';
    const restore = (token, action, body) => request('restore-' + action, {
      token, body: JSON.stringify(body), headers: { 'CF-Connecting-IP': '192.0.2.40' },
    });
    async function paidPass(plan, buyer) {
      const token = await session();
      assert.equal((await request('checkout', { token, body: JSON.stringify({ plan }) })).status, 200);
      const [ref, facts] = [...orders].at(-1);
      facts.emailOverride = buyer;
      const event = payment(ref);
      assert.equal((await send(event)).status, 200);
      return { token, ref, facts, event };
    }
    const week = await paidPass('week', 'Receipt@EXAMPLE.test');
    const year = await paidPass('year', receiptEmail);
    await paidPass('year', 'other-receipt@example.test.invalid');
    const firstDevice = await session();
    const otherDevice = await session();
    const clockHash = createHash('sha256').update('wmrn-pro:' + firstDevice).digest('hex');
    const pendingOffer = await session();
    const notPurchased = 'unpaid@example.test';
    const offerSent = await request('offer-send', { token: pendingOffer, body: JSON.stringify({ email: notPurchased }),
      headers: { 'CF-Connecting-IP': '192.0.2.41' } });
    assert.equal(offerSent.status, 200);
    const offerCode = test.emails.get(notPurchased);
    assert.equal((await restore(pendingOffer, 'verify', { email: notPurchased, code: offerCode })).status, 400);
    for (const address of [receiptEmail, notPurchased]) {
      const browser = address === receiptEmail ? firstDevice : pendingOffer;
      const response = await restore(browser, 'send', { email: address });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ok: true });
    }
    assert.equal((await restore(firstDevice, 'send', { email: receiptEmail })).status, 429);
    const unusedCode = test.emails.get(notPurchased);
    assert.equal((await restore(pendingOffer, 'verify', { email: notPurchased, code: unusedCode })).status, 404);
    const initialCode = test.emails.get(receiptEmail);
    database.prepare('UPDATE pro_restore_codes SET sent_at=? WHERE owner_hash=?').run(Date.now() - 600001, clockHash);
    assert.equal((await restore(firstDevice, 'verify', { email: receiptEmail, code: initialCode })).status, 400);
    assert.equal((await restore(firstDevice, 'send', { email: receiptEmail })).status, 200);
    const code = test.emails.get(receiptEmail);
    assert.equal((await restore(otherDevice, 'verify', { email: receiptEmail, code })).status, 400);
    const wrong = String((Number(code) + 1) % 100000000).padStart(8, '0');
    assert.equal((await restore(firstDevice, 'verify', { email: receiptEmail, code: wrong })).status, 400);
    const verified = await Promise.all([1, 2].map(() => restore(firstDevice, 'verify', { email: receiptEmail, code })));
    assert.deepEqual(verified.map((response) => response.status).sort(), [200, 400]);
    let active = await status(firstDevice);
    assert.equal(active.expiresAt, (await status(year.token)).expiresAt);
    assert.equal(active.remainingDays, 365);
    assert.equal((await request('recovery-code', { token: firstDevice })).status, 404);
    const checkoutCount = test.checkoutCount;
    assert.equal((await (await request('checkout', { token: firstDevice })).json()).state, 'active');
    assert.equal(test.checkoutCount, checkoutCount);

    year.facts.disputed = true;
    assert.equal((await send({ ...year.event, eventId: 'CHB_Fixture', eventType: 'chargeback.filed' })).status, 200);
    for (const token of [firstDevice, year.token]) {
      assert.equal((await status(token)).state, 'revoked');
      assert.equal((await request('use', { token })).status, 403);
    }
    assert.equal((await restore(otherDevice, 'send', { email: receiptEmail })).status, 200);
    assert.equal((await restore(otherDevice, 'verify', { email: receiptEmail, code: test.emails.get(receiptEmail) })).status, 200);
    active = await status(otherDevice);
    assert.equal(active.expiresAt, (await status(week.token)).expiresAt);
    assert.equal(active.remainingDays, 7);
    database.prepare('UPDATE pro_orders SET paid_at=paid_at-604800000, expires_at=expires_at-604800000 WHERE id=?').run(week.ref);
    for (const token of [otherDevice, week.token]) {
      assert.equal((await status(token)).state, 'expired');
      assert.equal((await request('use', { token })).status, 403);
    }
    const recent = await paidPass('month', 'refund@example.test');
    const mirrored = await session();
    assert.equal((await restore(mirrored, 'send', { email: 'refund@example.test' })).status, 200);
    recent.facts.refunded = true;
    assert.equal((await restore(mirrored, 'verify', { email: 'refund@example.test', code: test.emails.get('refund@example.test') })).status, 404);
    assert.equal((await status(recent.token)).state, 'revoked');
    const throttled = await session();
    assert.equal((await restore(throttled, 'send', { email: 'attempts@example.test' })).status, 200);
    const valid = test.emails.get('attempts@example.test');
    const invalid = String((Number(valid) + 1) % 100000000).padStart(8, '0');
    for (let attempt = 0; attempt < 5; attempt++) {
      assert.equal((await restore(throttled, 'verify', { email: 'attempts@example.test', code: invalid })).status, 400);
    }
    assert.equal((await restore(throttled, 'verify', { email: 'attempts@example.test', code: valid })).status, 400);
    console.log('Passed signed payments, first-purchase verification, legacy recovery and email restore including best pass, isolated devices, expiry, replay, rates, refunds and chargebacks.');
  }

  // Google OAuth 2.0, buyerEmail + billingDetail pre-fill, 1-click $7.99 first-purchase,
  // cross-device Pro sync, sign-out isolation, and legacy receipt auto-sync.
  {
    const oauthEnv = {
      ...test.env,
      GOOGLE_CLIENT_ID: '1234567890-testclient.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'GOCSPX-testsecretvalue',
    };
    const authReq = (path, { method = 'GET', cookies = [], headers = {}, body, cf } = {}) => {
      const req = new Request(origin + path, {
        method,
        headers: {
          origin,
          'X-WMRN-Test-Access': oauthEnv.WMRN_PRO_TEST_ACCESS,
          ...(cookies.length ? { cookie: cookies.join('; ') } : {}),
          ...headers,
        },
        body,
      });
      if (cf) Object.defineProperty(req, 'cf', { value: cf });
      return worker.fetch(req, oauthEnv);
    };
    const extractCookies = (res) => (res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean))
      .map((line) => line.split(';')[0])
      .filter((pair) => !pair.endsWith('='));

    // 1. Auth config & open-redirect protection
    const cfgRes = await authReq('/api/auth/config');
    assert.equal(cfgRes.status, 200);
    assert.deepEqual(await cfgRes.json(), { sign_in_ready: true, mode: 'google' });

    const startRes = await authReq('/api/auth/google/start?returnTo=//evil.example.com/phish&plan=year');
    assert.equal(startRes.status, 302);
    const googleUrl = new URL(startRes.headers.get('location'));
    assert.equal(googleUrl.origin, 'https://accounts.google.com');
    assert.equal(googleUrl.searchParams.get('code_challenge_method'), 'S256');
    const oauthState = googleUrl.searchParams.get('state');
    const oauthNonce = googleUrl.searchParams.get('nonce');
    const stateCookies = extractCookies(startRes);
    assert(stateCookies.some((c) => c.startsWith('wmrn_oauth_state=')));

    // Mock Google token + userinfo endpoints alongside Waffo mock
    const prevFetch = globalThis.fetch;
    let mockGoogleUser = { sub: 'sub-google-001', email: 'google.buyer@gmail.com', email_verified: true, name: 'Google Buyer', picture: 'https://lh3.googleusercontent.com/avatar.png' };
    globalThis.fetch = async (url, options) => {
      const u = new URL(url);
      if (u.origin === 'https://oauth2.googleapis.com' && u.pathname === '/token') {
        const idPayload = Buffer.from(JSON.stringify({ aud: oauthEnv.GOOGLE_CLIENT_ID, nonce: oauthNonce })).toString('base64url');
        return Response.json({ access_token: 'ya29.mock-access', id_token: `hdr.${idPayload}.sig` });
      }
      if (u.origin === 'https://openidconnect.googleapis.com' && u.pathname === '/v1/userinfo') {
        return Response.json(mockGoogleUser);
      }
      return prevFetch(url, options);
    };
    try {
      const cbRes = await authReq(`/api/auth/google/callback?code=mockcode&state=${oauthState}`, { cookies: stateCookies });
      assert.equal(cbRes.status, 303);
      // Open redirect sanitized back to '/' with auto_checkout=year preserved!
      assert.equal(cbRes.headers.get('location'), '/?auto_checkout=year');
      const authCookies = extractCookies(cbRes);
      assert(authCookies.some((c) => c.startsWith('__Host-wmrn-auth=')));
      assert(authCookies.some((c) => c === 'shipsite_session_hint=1'));

      // 2. /api/auth/me reflects signed-in user, free plan initially
      const meFree = await (await authReq('/api/auth/me', { cookies: authCookies })).json();
      assert.equal(meFree.signedIn, true);
      assert.equal(meFree.user.email, 'google.buyer@gmail.com');
      assert.equal(meFree.plan, 'free');

      // 3. Google-signed-in status immediately marks firstMonth as 'eligible' (zero 8-digit code!)
      const stBefore = await (await authReq('/api/_site/pro/status', { cookies: authCookies })).json();
      assert.equal(stBefore.signedIn, true);
      assert.equal(stBefore.firstMonth, 'eligible');

      // 4. 1-click Google-signed-in checkout for 365-day pass passes buyerEmail + billingDetail.country!
      const ckYear = await authReq('/api/_site/pro/checkout', {
        method: 'POST',
        cookies: authCookies,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'year' }),
        cf: { country: 'US' },
      });
      assert.equal(ckYear.status, 200);
      const [yearRef, yearOrder] = [...orders].at(-1);
      assert.equal(yearOrder.body.productId, oauthEnv.WAFFO_PRODUCT_ID_365D);
      assert.equal(yearOrder.body.priceSnapshot.amount, '59.99');
      assert.equal(yearOrder.body.buyerEmail, 'google.buyer@gmail.com');
      assert.deepEqual(yearOrder.body.billingDetail, { country: 'US', isBusiness: false });
      assert.equal(yearOrder.body.promotionCode, undefined);

      // Settle webhook and verify cross-device sync + sign-out isolation
      assert.equal((await send(payment(yearRef))).status, 200);
      const mePro = await (await authReq('/api/auth/me', { cookies: authCookies })).json();
      assert.equal(mePro.plan, 'pro');
      assert.equal(mePro.pro.active, true);
      assert.equal(mePro.pro.remainingDays, 365);

      // Sign out on Device A: browser cookie alone must NOT reveal Google-bound Pro order
      const proCookie = extractCookies(ckYear).filter((c) => c.startsWith('__Host-wmrn-pro='));
      const logoutRes = await authReq('/api/auth/logout', { method: 'POST', cookies: authCookies, headers: { 'x-requested-with': 'fetch' } });
      assert.equal(logoutRes.status, 200);
      const stSignedOut = await (await authReq('/api/_site/pro/status', { cookies: proCookie })).json();
      assert.equal(stSignedOut.state, 'none');

      // 5. Google-signed-in 1-click $7.99 first-month checkout (no email code!)
      mockGoogleUser = { sub: 'sub-google-002', email: 'fresh.first@gmail.com', email_verified: true, name: 'Fresh Buyer', picture: null };
      const s2 = await authReq('/api/auth/google/start?returnTo=/pricing/?offer=first-month&plan=month');
      const g2 = new URL(s2.headers.get('location'));
      const st2 = g2.searchParams.get('state');
      const nonce2 = g2.searchParams.get('nonce');
      // Patch nonce in mock for this flow
      const prevFetch2 = globalThis.fetch;
      globalThis.fetch = async (url, options) => {
        const u = new URL(url);
        if (u.origin === 'https://oauth2.googleapis.com' && u.pathname === '/token') {
          const idPayload = Buffer.from(JSON.stringify({ aud: oauthEnv.GOOGLE_CLIENT_ID, nonce: nonce2 })).toString('base64url');
          return Response.json({ access_token: 'ya29.mock-access-2', id_token: `hdr.${idPayload}.sig` });
        }
        return prevFetch2(url, options);
      };
      const cb2 = await authReq(`/api/auth/google/callback?code=mock2&state=${st2}`, { cookies: extractCookies(s2) });
      assert.equal(cb2.headers.get('location'), '/pricing/?offer=first-month&auto_checkout=month');
      const cookies2 = extractCookies(cb2);
      const ckFirst = await authReq('/api/_site/pro/checkout', {
        method: 'POST',
        cookies: cookies2,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'month', firstMonth: true }),
      });
      assert.equal(ckFirst.status, 200);
      const ckFirstBody = await ckFirst.json();
      assert.equal(ckFirstBody.firstMonthOrderPrice, '7.99');
      const [firstRef, firstOrder] = [...orders].at(-1);
      assert.equal(firstOrder.body.buyerEmail, 'fresh.first@gmail.com');
      assert(firstOrder.body.promotionCode);
      assert.equal((await send(payment(firstRef))).status, 200);

      // 6. Legacy pre-Google anonymous order auto-restored on Google sign-in without any email code!
      const legacyToken = await session();
      assert.equal((await request('checkout', { token: legacyToken, body: JSON.stringify({ plan: 'month' }) })).status, 200);
      const [legacyRef, legacyFacts] = [...orders].at(-1);
      legacyFacts.emailOverride = 'legacy.owner@gmail.com';
      assert.equal((await send(payment(legacyRef))).status, 200);
      // Clear buyer_email in DB to prove Waffo receipt lookup also catches truly pre-migration orders!
      database.prepare('UPDATE pro_orders SET user_id=NULL, buyer_email=NULL WHERE id=?').run(legacyRef);

      mockGoogleUser = { sub: 'sub-google-legacy', email: 'legacy.owner@gmail.com', email_verified: true, name: 'Legacy Owner', picture: null };
      const s3 = await authReq('/api/auth/google/start?returnTo=/pricing/');
      const g3 = new URL(s3.headers.get('location'));
      const st3 = g3.searchParams.get('state');
      const nonce3 = g3.searchParams.get('nonce');
      globalThis.fetch = async (url, options) => {
        const u = new URL(url);
        if (u.origin === 'https://oauth2.googleapis.com' && u.pathname === '/token') {
          const idPayload = Buffer.from(JSON.stringify({ aud: oauthEnv.GOOGLE_CLIENT_ID, nonce: nonce3 })).toString('base64url');
          return Response.json({ access_token: 'ya29.mock-access-3', id_token: `hdr.${idPayload}.sig` });
        }
        return prevFetch2(url, options);
      };
      const cb3 = await authReq(`/api/auth/google/callback?code=mock3&state=${st3}`, { cookies: extractCookies(s3) });
      const cookies3 = extractCookies(cb3);
      const meLegacy = await (await authReq('/api/auth/me', { cookies: cookies3 })).json();
      assert.equal(meLegacy.plan, 'pro');
      assert.equal(meLegacy.pro.active, true);
      assert.equal(meLegacy.pro.remainingDays, 30);
      console.log('Passed Google OAuth 2.0 PKCE, buyerEmail/billingDetail pre-fill, 1-click $7.99 first-purchase, cross-device sync, sign-out isolation, and legacy order auto-restore.');
    } finally {
      globalThis.fetch = prevFetch;
    }
  }
} finally { test.close(); }
