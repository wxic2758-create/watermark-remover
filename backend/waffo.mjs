import { createHash, sign, verify } from 'node:crypto';

const api = 'https://api.waffo.ai';
const hosted = new Set(['https://checkout.waffo.ai', 'https://pancake.waffo.ai']);

async function post(config, path, body, headers = {}) {
  const raw = JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const digest = createHash('sha256').update(raw).digest('base64');
  const signature = sign('sha256', Buffer.from(`POST\n${path}\n${timestamp}\n${digest}`), config.privateKey).toString('base64');
  const response = await fetch(api + path, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000), body: raw,
    headers: { 'Content-Type': 'application/json', 'X-Environment': config.mode, 'X-Merchant-Id': config.merchant,
      'X-Timestamp': timestamp, 'X-Signature': signature, ...headers },
  });
  if (!response.ok) throw new Error('Provider request failed');
  const payload = await response.json();
  if (payload.errors?.length || !payload.data) throw new Error('Provider response unavailable');
  return payload.data;
}

export async function hasPurchased(config, email, canonical) {
  const { original, normalized } = await post(config, '/v1/graphql', {
    query: `query($store: String!, $email: String!, $canonical: String!, $different: Boolean!) {
      original: onetimeOrders(storeId: $store, filter: {buyerEmail: {eq: $email}, status: {eq: "completed"}}, limit: 1) { id }
      normalized: onetimeOrders(storeId: $store, filter: {buyerEmail: {eq: $canonical}, status: {eq: "completed"}}, limit: 1) @include(if: $different) { id }
    }`, variables: { store: config.store, email, canonical, different: canonical !== email },
  });
  if (!Array.isArray(original) || (canonical !== email && !Array.isArray(normalized))) throw new Error('Missing order history');
  return original.length > 0 || Boolean(normalized?.length);
}

async function firstMonthCode(config, order, email) {
  const { promotionCode } = await post(config, '/v1/actions/promotion-code/create-promotion-code', {
    couponId: config.firstMonthCoupon,
    restrictions: {
      customerEmails: [email], maxRedemptions: 1, perCustomerLimit: 1,
      expiresAt: new Date(order.first_hold_until).toISOString(),
    },
  }, { 'X-Idempotency-Key': `${config.merchant}-${order.id.slice(5)}` });
  if (promotionCode?.status !== 'active' || promotionCode.couponId !== config.firstMonthCoupon ||
      !/^[A-Z0-9-]{3,32}$/.test(promotionCode.code ?? '') ||
      promotionCode.restrictions?.maxRedemptions !== 1 ||
      promotionCode.restrictions.customerEmails?.[0]?.toLowerCase() !== email ||
      promotionCode.restrictions.customerEmails.length !== 1) throw new Error('Unexpected promotion');
  return promotionCode.code;
}

export async function checkout(config, order, amount = '4.99', options = null) {
  const promoEmail = typeof options === 'string' ? options : (options?.promoEmail || null);
  const rawBuyerEmail = typeof options === 'string' ? options : (options?.buyerEmail || options?.promoEmail || null);
  const buyerEmail = typeof rawBuyerEmail === 'string' && rawBuyerEmail.length <= 64 ? rawBuyerEmail : null;
  const country = typeof options === 'object' && options?.country &&
    /^[A-Z]{2}$/.test(options.country) && !['XX', 'T1'].includes(options.country)
    ? options.country : null;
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
  const promotionCode = promoEmail ? await firstMonthCode(config, order, promoEmail) : null;
  const data = await post(config, '/v1/actions/checkout/create-session', {
    productId: order.product_id,
    currency: 'USD',
    priceSnapshot: { amount, taxIncluded: false, taxCategory: 'saas' },
    language: 'en',
    expiresInSeconds: promoEmail ? 600 : 1800,
    allowPromotionCodes: false,
    ...(buyerEmail ? { buyerEmail } : {}),
    ...(promotionCode ? { promotionCode } : {}),
    ...(country ? { billingDetail: { country, isBusiness: false } } : {}),
    orderMerchantExternalId: order.id,
    metadata: { wmrnOrder: order.id, wmrnProduct: order.product_id },
    successUrl: `${config.origin}/pricing/?pro=return#pro`,
  });
  const url = new URL(data.checkoutUrl);
  const expires = Date.parse(data.expiresAt);
  if ((!hosted.has(url.origin) && !(config.localSim && url.origin === config.origin)) || url.username || url.password ||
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
        id status currency buyerEmail orderMerchantExternalId metadata priceSnapshot { currency subtotal taxAmount total }
      }
      payments(filter: {orderMerchantExternalId: {eq: $ref}, status: {eq: "succeeded"}}, limit: 2) {
        id orderId status orderMerchantExternalId refundStatus snapshotAmountDetails { currency subtotal taxAmount total discountAmount listTotal }
      }
    }`,
    variables: { store: config.store, ref },
  });
}

export async function* paidOrdersForEmail(config, email) {
  const pageSize = 50;
  for (let offset = 0; ; offset += pageSize) {
    const { payments } = await post(config, '/v1/graphql', {
      query: `query($store: String!, $email: String!, $limit: Int!, $offset: Int!) {
        payments(storeId: $store, filter: {buyerEmail: {contains: $email}, status: {eq: "succeeded"}},
          limit: $limit, offset: $offset) {
          id orderId status orderMerchantExternalId refundStatus isFullyRefunded chargebacks { id }
          onetimeOrder { id status buyerEmail }
        }
      }`, variables: { store: config.store, email, limit: pageSize, offset },
    });
    if (!Array.isArray(payments)) throw new Error('Missing payment history');
    yield payments;
    if (payments.length < pageSize) return;
  }
}

export function signedEvent(raw, header, config) {
  const match = /^(?:t=(\d{13}),\s*v1=([A-Za-z0-9+/]+={0,2}))$/.exec(header || '');
  if (!match || Number(match[1]) > Date.now() + 60000 || Number(match[1]) < Date.now() - 2700000) return null;
  if (!verify('sha256', Buffer.concat([Buffer.from(`${match[1]}.`), Buffer.from(raw)]),
    config.publicKey, Buffer.from(match[2], 'base64'))) return null;
  const event = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  return event?.storeId === config.store && event.mode === config.mode ? event : null;
}
