import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker.mjs';

export const origin = 'https://prj-3f73311c-626-watermark-remov.shipsite-preview.dev';
const provider = 'https://api.waffo.ai';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });

export function fixture() {
  const database = new DatabaseSync(':memory:');
  database.exec(readFileSync(new URL('../migrations/0003_pro_orders.sql', import.meta.url), 'utf8'));
  database.exec(readFileSync(new URL('../migrations/0004_pro_pass_days.sql', import.meta.url), 'utf8'));
  const DB = {
    prepare(query) {
      const statement = database.prepare(query);
      return { bind(...params) { return {
        async first() { return statement.get(...params) ?? null; },
        run() { return { meta: statement.run(...params) }; },
      }; } };
    },
    async batch(operations) {
      database.exec('BEGIN');
      try {
        const output = operations.map((operation) => operation.run());
        database.exec('COMMIT');
        return output;
      }
      catch (error) { database.exec('ROLLBACK'); throw error; }
    },
  };
  const env = { SHIPSITE_ENVIRONMENT: 'preview', WMRN_PRO_MODE: 'test', WMRN_PRO_SALES_OPEN: '1',
    WMRN_PRO_TEST_ACCESS: 'f'.repeat(43),
    WAFFO_MERCHANT_ID: 'MER_Fixture1', WAFFO_STORE_ID: 'STO_Fixture1', WAFFO_PRODUCT_ID: 'PROD_Fixture1',
    WAFFO_PRODUCT_ID_30D: 'PROD_Fixture30', WAFFO_PRODUCT_ID_365D: 'PROD_Fixture365',
    WAFFO_PRIVATE_KEY: privateKey, WAFFO_WEBHOOK_PUBLIC_KEY: publicKey, DB };
  const orders = new Map();
  const prices = new Map([[env.WAFFO_PRODUCT_ID, '4.99'], [env.WAFFO_PRODUCT_ID_30D, '9.99'], [env.WAFFO_PRODUCT_ID_365D, '59.99']]);
  const baseFetch = globalThis.fetch;
  let checkoutCount = 0;
  let wrongStore = false;
  let unapprovedWebsite = false;
  const apiPath = '/api/_site/pro/';
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url);
    if (parsed.origin !== provider) return baseFetch(url, options);
    const body = JSON.parse(options.body);
    const timestamp = options.headers['X-Timestamp'];
    const digest = createHash('sha256').update(options.body).digest('base64');
    assert.equal(options.headers['X-Merchant-Id'], env.WAFFO_MERCHANT_ID);
    assert.equal(options.headers['X-Environment'], env.WMRN_PRO_MODE);
    assert.equal(options.redirect, 'manual');
    assert(verify('sha256', Buffer.from(`POST\n${parsed.pathname}\n${timestamp}\n${digest}`), publicKey,
      Buffer.from(options.headers['X-Signature'], 'base64')));
    if (parsed.pathname.endsWith('create-session')) {
      assert(prices.has(body.productId));
      assert.equal(body.priceSnapshot.amount, prices.get(body.productId));
      assert.equal(body.currency, 'USD');
      assert.equal(body.allowPromotionCodes, false);
      assert.equal(body.successUrl, origin + '/pricing/?pro=return#pro');
      assert.equal(body.metadata.wmrnOrder, body.orderMerchantExternalId);
      assert.equal(body.metadata.wmrnProduct, body.productId);
      assert(!/photo|filename|logo|buyerEmail/i.test(JSON.stringify(body)));
      const sessionId = `cs_${crypto.randomUUID()}`;
      checkoutCount++;
      orders.set(body.orderMerchantExternalId, { body, sessionId });
      return Response.json({ data: { sessionId, checkoutUrl: `https://checkout.waffo.ai/wmrn-fixture/checkout/${sessionId}`,
        expiresAt: new Date(Date.now() + 1800000).toISOString() } });
    }
    assert.equal(parsed.pathname, '/v1/graphql');
    if (body.variables.id) {
      return Response.json({ data: { store: { id: env.WAFFO_STORE_ID,
        website: wrongStore ? 'https://example.test' : unapprovedWebsite ? null : 'https://watermarkremovernow.com', prodEnabled: false,
        onetimeProducts: [...prices].map(([id, amount]) => ({ id, status: 'active', prices: [
          { currency: 'USD', priceInfo: { amount, taxCategory: 'saas' } },
        ] })) } } });
    }
    assert.equal(body.variables.store, env.WAFFO_STORE_ID);
    const order = orders.get(body.variables.ref);
    if (!order?.data) return Response.json({ data: { onetimeOrders: [], payments: [] } });
    const data = order.data;
    const subtotal = prices.get(order.body.productId);
    const priceSnapshot = { currency: 'USD', subtotal, taxAmount: '0.37', total: (Number(subtotal) + 0.37).toFixed(2), discountAmount: '0.00' };
    return Response.json({ data: { onetimeOrders: [{ id: data.orderId, status: data.orderStatus, currency: 'USD',
      orderMerchantExternalId: body.variables.ref, metadata: JSON.stringify(order.body.metadata), priceSnapshot }], payments: [{
      id: data.paymentId, orderId: data.orderId, status: 'succeeded', orderMerchantExternalId: body.variables.ref,
      refundStatus: order.refunded ? 'refunded' : 'none', snapshotAmountDetails: priceSnapshot,
    }] } });
  };
  const request = (action, { method = 'POST', token, headers, body, base = origin, config = env } = {}) => worker.fetch(
    new Request(base + apiPath + action, { method, headers: { origin: base, 'X-WMRN-Test-Access': env.WMRN_PRO_TEST_ACCESS,
      ...(token ? { cookie: `__Host-wmrn-pro=${token}` } : {}), ...headers }, body }), config);
  function payment(ref) {
    const row = orders.get(ref);
    const serial = String([...orders.keys()].indexOf(ref) + 10000);
    const total = (Number(prices.get(row.body.productId)) + 0.37).toFixed(2);
    row.data ??= { orderId: `ORD_Test${serial}`, paymentId: `PAY_Test${serial}`, orderStatus: 'completed',
      paymentStatus: 'succeeded', currency: 'USD', amount: total, chargedAmount: total, paymentTimestamp: new Date().toISOString(),
      orderMerchantExternalId: ref };
    return { eventId: row.data.paymentId, eventType: 'order.completed', mode: 'test', storeId: env.WAFFO_STORE_ID, data: row.data };
  }
  function send(event, { header, timestamp = Date.now() } = {}) {
    const body = JSON.stringify(event);
    const signature = sign('sha256', Buffer.from(`${timestamp}.${body}`), privateKey).toString('base64');
    return request('webhook', { body, headers: { 'X-Waffo-Signature': header ?? `t=${timestamp},v1=${signature}` } });
  }
  const close = () => { globalThis.fetch = baseFetch; database.close(); };
  return { env, origin, request, payment, send, close, database, orders, get checkoutCount() { return checkoutCount; },
    set wrongStore(value) { wrongStore = value; },
    set unapprovedWebsite(value) { unapprovedWebsite = value; } };
}

// Use real HTTPS for browser cookie tests. WebKit's intercepted-request
// headers omit Cookie even when its cookie jar contains the secure cookie.
export async function servePaymentFixture(payments, assetsURL) {
  const scratch = await mkdtemp(join(tmpdir(), 'wmrn-checkout-tls-'));
  const key = join(scratch, 'tls.key');
  const cert = join(scratch, 'tls.crt');
  let options;
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
      '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', key, '-out', cert], { stdio: 'ignore' });
    options = { key: await readFile(key), cert: await readFile(cert) };
  } finally { await rm(scratch, { recursive: true, force: true }); }
  const server = createServer(options, async (request, reply) => {
    try {
      const path = new URL(request.url, 'https://127.0.0.1').pathname;
      const headers = { ...request.headers };
      let response;
      if (path.startsWith('/api/_site/pro/')) {
        if (headers.origin === baseURL) headers.origin = origin;
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const body = chunks.length ? Buffer.concat(chunks) : undefined;
        assert.doesNotMatch(body?.toString() || '', /synthetic-private|mylogo|data:image/);
        response = await payments.request(path.split('/').at(-1), { method: request.method, headers, body });
      } else {
        response = await fetch(new URL(request.url, assetsURL), { method: request.method, redirect: 'manual' });
      }
      reply.writeHead(response.status, Object.fromEntries(response.headers));
      reply.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      reply.writeHead(500).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseURL = `https://127.0.0.1:${server.address().port}`;
  return { server, baseURL };
}
