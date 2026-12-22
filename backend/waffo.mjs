import { createHash, sign, verify } from 'node:crypto';

const api = 'https://api.waffo.ai';
const hosted = new Set(['https://checkout.waffo.ai', 'https://pancake.waffo.ai']);

async function post(config, path, body) {
  const raw = JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const digest = createHash('sha256').update(raw).digest('base64');
  const signature = sign('sha256', Buffer.from(`POST\n${path}\n${timestamp}\n${digest}`), config.privateKey).toString('base64');
  const response = await fetch(api + path, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000), body: raw,
    headers: { 'Content-Type': 'application/json', 'X-Environment': config.mode, 'X-Merchant-Id': config.merchant,
      'X-Timestamp': timestamp, 'X-Signature': signature },
  });
  if (!response.ok) throw new Error('Provider request failed');
  const payload = await response.json();
  if (payload.errors?.length || !payload.data) throw new Error('Provider response unavailable');
  return payload.data;
}

export async function checkout(config, order, amount = '4.99') {
  const { store } = await post(config, '/v1/graphql', {
    query: `query($id: String!) { store(id: $id) { id website prodEnabled
      onetimeProducts { id status prices { currency priceInfo { amount taxCategory } } }
    } }`, variables: { id: config.store },
  });
  const product = store?.onetimeProducts?.find((candidate) => candidate.id === order.product_id);
  const price = product?.prices?.find((candidate) => candidate.currency === 'USD')?.priceInfo;
  // Waffo can return a null website for an unapproved test storefront.
  // The dedicated store ID is still required and any populated website must match.
  const websiteMatches = store?.website
    ? new URL(store.website).origin === 'https://watermarkremovernow.com'
    : config.mode === 'test' && store?.website === null;
  if (store?.id !== config.store || !websiteMatches ||
      (config.mode === 'prod' && store.prodEnabled !== true) || product?.status !== 'active' ||
      price?.amount !== amount || price.taxCategory !== 'saas') throw new Error('Unexpected storefront or product');
  const data = await post(config, '/v1/actions/checkout/create-session', {
    productId: order.product_id,
    currency: 'USD',
    priceSnapshot: { amount, taxIncluded: false, taxCategory: 'saas' },
    language: 'en',
    expiresInSeconds: 1800,
    allowPromotionCodes: false,
    orderMerchantExternalId: order.id,
    metadata: { wmrnOrder: order.id, wmrnProduct: order.product_id },
    successUrl: `${config.origin}/pricing/?pro=return#pro`,
  });
  const url = new URL(data.checkoutUrl);
  const expires = Date.parse(data.expiresAt);
  if (!hosted.has(url.origin) || url.username || url.password ||
      !/^cs_[a-f0-9-]{36}$/i.test(data.sessionId) || !url.pathname.endsWith('/' + data.sessionId) ||
      !Number.isFinite(expires) || expires <= Date.now() || expires > Date.now() + 1860000) {
    throw new Error('Unexpected checkout session');
  }
  if (config.mode === 'test') url.searchParams.set('test', 'true');
  else if (url.searchParams.has('test')) throw new Error('Unexpected test checkout');
  return { sessionId: data.sessionId, url: url.href, expires };
}

export async function orderFacts(config, ref) {
  return post(config, '/v1/graphql', {
    query: `query($store: String!, $ref: String!) {
      onetimeOrders(storeId: $store, filter: {orderMerchantExternalId: {eq: $ref}}, limit: 2) {
        id status currency orderMerchantExternalId metadata priceSnapshot { currency subtotal taxAmount total }
      }
      payments(filter: {orderMerchantExternalId: {eq: $ref}, status: {eq: "succeeded"}}, limit: 2) {
        id orderId status orderMerchantExternalId refundStatus snapshotAmountDetails { currency subtotal taxAmount total discountAmount }
      }
    }`,
    variables: { store: config.store, ref },
  });
}

export function signedEvent(raw, header, config) {
  const match = /^(?:t=(\d{13}),\s*v1=([A-Za-z0-9+/]+={0,2}))$/.exec(header || '');
  if (!match || Number(match[1]) > Date.now() + 60000 || Number(match[1]) < Date.now() - 2700000) return null;
  if (!verify('sha256', Buffer.concat([Buffer.from(`${match[1]}.`), Buffer.from(raw)]),
    config.publicKey, Buffer.from(match[2], 'base64'))) return null;
  const event = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  return event?.storeId === config.store && event.mode === config.mode ? event : null;
}
