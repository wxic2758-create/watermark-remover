// Local interactive preview server for WatermarkRemoverNow with:
// - Real built dist/ assets routed through worker.mjs
// - In-memory SQLite D1 (all migrations 0001..0007)
// - Local Google Sign-In Simulator (WMRN_LOCAL_AUTH_SIM=1, localhost-only)
// - Local Waffo Sandbox Checkout Simulator (WMRN_LOCAL_PRO_SIM=1, localhost-only, zero real charges)
import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { extname, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import worker from "../worker.mjs";

const distDir = resolve("dist");
const mimes = {
  ".html": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".mjs": "text/javascript",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".avif": "image/avif",
  ".webp": "image/webp",
  ".json": "application/json",
  ".xml": "application/xml",
  ".webmanifest": "application/manifest+json",
  ".ico": "image/x-icon",
  ".zip": "application/zip",
  ".csv": "text/csv",
};

const staticAssets = {
  async fetch(request) {
    const url = new URL(request.url || request);
    let filePath;
    try {
      filePath = resolve(distDir, "." + decodeURIComponent(url.pathname));
    } catch {
      return new Response(null, { status: 400 });
    }
    if (filePath !== distDir && !filePath.startsWith(distDir + sep)) return new Response(null, { status: 404 });
    let status = 200;
    try {
      if ((await stat(filePath)).isDirectory()) {
        if (!url.pathname.endsWith("/")) {
          url.pathname += "/";
          return Response.redirect(url, 307);
        }
        filePath = resolve(filePath, "index.html");
      }
      await stat(filePath);
    } catch {
      filePath = resolve(distDir, "404.html");
      status = 404;
    }
    const headers = { "Content-Type": mimes[extname(filePath)] || "application/octet-stream" };
    return new Response(request.method === "HEAD" ? null : await readFile(filePath), { status, headers });
  },
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

export async function startLocalProPreview(port = 0) {
  await stat(resolve(distDir, "index.html"));
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });

  const sqlite = new DatabaseSync(":memory:");
  for (const migration of [
    "migrations/0001_contact.sql",
    "migrations/0002_conversion.sql",
    "migrations/0003_pro_orders.sql",
    "migrations/0004_pro_pass_days.sql",
    "migrations/0005_first_month.sql",
    "migrations/0006_restore_pro.sql",
    "migrations/0007_google_auth.sql",
  ]) {
    sqlite.exec(await readFile(migration, "utf8"));
  }

  const DB = {
    prepare(query) {
      const statement = sqlite.prepare(query);
      return {
        bind(...params) {
          return {
            async first() { return statement.get(...params) ?? null; },
            async all() { return { results: statement.all(...params) }; },
            run() { return { meta: statement.run(...params) }; },
          };
        },
      };
    },
    async batch(operations) {
      sqlite.exec("BEGIN");
      try {
        const output = operations.map((op) => op.run());
        sqlite.exec("COMMIT");
        return output;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
  };

  const env = {
    DB,
    ASSETS: staticAssets,
    SHIPSITE_ENVIRONMENT: "preview",
    CSP_SCRIPT_SRC: "enforce",
    WMRN_LOCAL_AUTH_SIM: "1",
    WMRN_LOCAL_PRO_SIM: "1",
    WMRN_PRO_MODE: "test",
    WMRN_PRO_SALES_OPEN: "1",
    WMRN_FIRST_MONTH_OPEN: "1",
    WMRN_FIRST_MONTH_KEY: "s".repeat(43),
    WMRN_PRO_TEST_ACCESS: "f".repeat(43),
    WAFFO_MERCHANT_ID: "MER_LocalSim1",
    WAFFO_STORE_ID: "STO_LocalSim1",
    WAFFO_PRODUCT_ID: "PROD_Local7D1",
    WAFFO_PRODUCT_ID_30D: "PROD_Local30D1",
    WAFFO_PRODUCT_ID_365D: "PROD_Local365D",
    WAFFO_FIRST_MONTH_COUPON: "CPN_LocalFirst1",
    WAFFO_PRIVATE_KEY: privateKey,
    WAFFO_WEBHOOK_PUBLIC_KEY: publicKey,
    PRO_EMAIL: {
      send(message) {
        const code = message.text.match(/\b\d{8}\b/)?.[0];
        if (code) sentEmails.set(message.to, code);
      },
    },
  };

  const prices = new Map([
    [env.WAFFO_PRODUCT_ID, { amount: "4.99", days: 7, name: "WatermarkRemoverNow Pro · 7-Day Pass" }],
    [env.WAFFO_PRODUCT_ID_30D, { amount: "9.99", days: 30, name: "WatermarkRemoverNow Pro · 30-Day Pass" }],
    [env.WAFFO_PRODUCT_ID_365D, { amount: "59.99", days: 365, name: "WatermarkRemoverNow Pro · 365-Day Pass" }],
  ]);
  const orders = new Map();
  const bySession = new Map();
  const promoCodes = new Map();
  const sentEmails = new Map();
  let baseURL = "";

  // Seed 2 realistic returning accounts in D1 + Waffo sandbox state:
  // 1) pro.member@gmail.com — returning Google user with active 30-day Pro (28 days remaining)
  // 2) studio.team@gmail.com — legacy pre-Google buyer (user_id NULL in D1, paid in Waffo)
  const now = Date.now();
  const proMemberId = "sim_" + createHash("sha256").update("sim-user:pro.member@gmail.com").digest("hex").slice(0, 24);
  const memberOrderId = "wmrn_seed_member_30d";
  const memberPaidAt = now - 2 * 86400000;
  sqlite.prepare(`INSERT INTO auth_users (id, email, email_hash, name, picture, created_at, updated_at)
    VALUES (?, 'pro.member@gmail.com', ?, 'Morgan Chen', NULL, ?, ?)`)
    .run(proMemberId, createHash("sha256").update("wmrn-email:pro.member@gmail.com").digest("hex"), memberPaidAt, memberPaidAt);
  sqlite.prepare(`INSERT INTO pro_orders
    (id, owner_hash, mode, store_id, product_id, created_at, state, provider_order_id, provider_payment_id, paid_at, expires_at, pass_days, user_id, buyer_email)
    VALUES (?, ?, 'test', ?, ?, ?, 'paid', 'ORD_SeedMember1', 'PAY_SeedMember1', ?, ?, 30, ?, 'pro.member@gmail.com')`)
    .run(memberOrderId, "seed-owner-member", env.WAFFO_STORE_ID, env.WAFFO_PRODUCT_ID_30D, memberPaidAt, memberPaidAt, memberPaidAt + 30 * 86400000, proMemberId);

  const legacyOrderId = "wmrn_seed_legacy_365d";
  const legacyPaidAt = now - 15 * 86400000;
  sqlite.prepare(`INSERT INTO pro_orders
    (id, owner_hash, mode, store_id, product_id, created_at, state, provider_order_id, provider_payment_id, paid_at, expires_at, pass_days, user_id, buyer_email)
    VALUES (?, ?, 'test', ?, ?, ?, 'paid', 'ORD_SeedLegacy1', 'PAY_SeedLegacy1', ?, ?, 365, NULL, NULL)`)
    .run(legacyOrderId, "seed-owner-legacy", env.WAFFO_STORE_ID, env.WAFFO_PRODUCT_ID_365D, legacyPaidAt, legacyPaidAt, legacyPaidAt + 365 * 86400000);
  orders.set(legacyOrderId, {
    body: {
      productId: env.WAFFO_PRODUCT_ID_365D,
      orderMerchantExternalId: legacyOrderId,
      buyerEmail: "studio.team@gmail.com",
      metadata: { wmrnOrder: legacyOrderId, wmrnProduct: env.WAFFO_PRODUCT_ID_365D },
    },
    sessionId: "cs_00000000-0000-4000-8000-000000000001",
    data: {
      orderId: "ORD_SeedLegacy1",
      paymentId: "PAY_SeedLegacy1",
      orderStatus: "completed",
      paymentStatus: "succeeded",
      currency: "USD",
      amount: "59.99",
      chargedAmount: "59.99",
      paymentTimestamp: new Date(legacyPaidAt).toISOString(),
      orderMerchantExternalId: legacyOrderId,
    },
  });

  const baseFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url);
    if (parsed.origin !== "https://api.waffo.ai") return baseFetch(url, options);
    const body = JSON.parse(options.body);
    const ts = options.headers["X-Timestamp"];
    const digest = createHash("sha256").update(options.body).digest("base64");
    const okSig = verify("sha256", Buffer.from(`POST\n${parsed.pathname}\n${ts}\n${digest}`), publicKey, Buffer.from(options.headers["X-Signature"], "base64"));
    if (!okSig) return Response.json({ errors: [{ message: "bad signature" }] }, { status: 401 });

    if (parsed.pathname.endsWith("create-promotion-code")) {
      const code = `FIRST20-${promoCodes.size + 1}`;
      promoCodes.set(code, body.restrictions.customerEmails[0]);
      return Response.json({ data: { promotionCode: { status: "active", code, ...body } } });
    }
    if (parsed.pathname.endsWith("create-session")) {
      const sessionId = `cs_${crypto.randomUUID()}`;
      const record = { body, sessionId, createdAt: Date.now() };
      orders.set(body.orderMerchantExternalId, record);
      bySession.set(sessionId, record);
      return Response.json({
        data: {
          sessionId,
          checkoutUrl: `${baseURL}/sandbox-waffo/checkout/${sessionId}`,
          expiresAt: new Date(Date.now() + (body.expiresInSeconds || 1800) * 1000).toISOString(),
        },
      });
    }
    if (body.variables?.id) {
      return Response.json({
        data: {
          store: {
            id: env.WAFFO_STORE_ID,
            website: "https://watermarkremovernow.com",
            prodEnabled: false,
            onetimeProducts: [...prices.entries()].map(([id, info]) => ({
              id, status: "active", prices: [{ currency: "USD", priceInfo: { amount: info.amount, taxCategory: "saas" } }],
            })),
          },
        },
      });
    }
    const buildFacts = (ref) => {
      const rec = orders.get(ref);
      if (!rec?.data) return null;
      const subtotal = prices.get(rec.body.productId).amount;
      const priceSnapshot = { currency: "USD", subtotal, taxAmount: "0.00", total: subtotal, discountAmount: "0.00" };
      const paymentSnapshot = rec.body.promotionCode
        ? { ...priceSnapshot, subtotal: "7.99", total: "7.99", discountAmount: "2.00", listTotal: priceSnapshot.total }
        : priceSnapshot;
      return {
        id: rec.data.paymentId,
        orderId: rec.data.orderId,
        status: "succeeded",
        orderMerchantExternalId: ref,
        refundStatus: "none",
        isFullyRefunded: false,
        chargebacks: [],
        snapshotAmountDetails: paymentSnapshot,
        onetimeOrder: {
          id: rec.data.orderId,
          status: rec.data.orderStatus,
          currency: "USD",
          buyerEmail: rec.finalEmail || rec.body.buyerEmail || "guest@example.test",
          orderMerchantExternalId: ref,
          metadata: JSON.stringify(rec.body.metadata),
          priceSnapshot,
        },
      };
    };
    if (body.variables?.offset != null) {
      const email = String(body.variables.email || "").toLowerCase();
      const paid = [...orders.keys()].map(buildFacts).filter((item) => item?.onetimeOrder.buyerEmail?.toLowerCase().includes(email));
      return Response.json({ data: { payments: paid } });
    }
    if (body.variables?.email) {
      const target = String(body.variables.email || "").toLowerCase();
      const canonical = String(body.variables.canonical || "").toLowerCase();
      const hasPaid = (addr) => [...orders.keys()].map(buildFacts).filter((item) => item?.onetimeOrder.buyerEmail?.toLowerCase() === addr).map((item) => ({ id: item.orderId }));
      return Response.json({ data: { original: hasPaid(target), normalized: hasPaid(canonical) } });
    }
    const fact = buildFacts(body.variables?.ref);
    return Response.json({ data: { onetimeOrders: fact ? [fact.onetimeOrder] : [], payments: fact ? [fact] : [] } });
  };

  function renderSandboxCashier(sessionId) {
    const rec = bySession.get(sessionId);
    if (!rec) return `<!doctype html><title>Session expired</title><p>Sandbox checkout session not found.</p><a href="/pricing/">Back to pricing</a>`;
    const meta = prices.get(rec.body.productId);
    const isDiscounted = Boolean(rec.body.promotionCode);
    const finalAmount = isDiscounted ? "7.99" : meta.amount;
    const prefilledEmail = rec.body.buyerEmail || "";
    const prefilledCountry = rec.body.billingDetail?.country || "US";
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Waffo Sandbox Checkout · ${escapeHtml(meta.name)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100dvh; background: #f6f5f2; color: #18181b; font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Inter", sans-serif; padding: 20px; display: grid; place-items: center; }
  .shell { width: min(100%, 880px); display: grid; grid-template-columns: 1fr 1.1fr; background: #fff; border: 1px solid #e4e4e7; border-radius: 22px; overflow: hidden; box-shadow: 0 24px 54px -24px rgba(0,0,0,.16); }
  .summary { padding: 30px; background: #faf9f6; border-right: 1px solid #eceae4; display: flex; flex-direction: column; gap: 16px; }
  .pay { padding: 30px; display: grid; gap: 16px; align-content: start; }
  .sandbox-pill { display: inline-flex; width: fit-content; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; background: #fef3c7; color: #92400e; font-size: 12px; font-weight: 700; }
  h1 { margin: 0; font-size: 20px; letter-spacing: -.02em; }
  .price-row { display: flex; align-items: baseline; gap: 8px; font-variant-numeric: tabular-nums; }
  .price-row strong { font-size: 36px; font-weight: 800; letter-spacing: -.04em; }
  .price-row del { color: #71717a; font-size: 18px; }
  .discount-pill { display: inline-flex; width: fit-content; padding: 3px 9px; border-radius: 999px; background: #dcfce7; color: #166534; font-size: 12px; font-weight: 700; }
  .line-items { border-top: 1px solid #e7e5e0; padding-top: 14px; display: grid; gap: 8px; font-size: 13.5px; color: #52525b; }
  .line-items div { display: flex; justify-content: space-between; gap: 12px; }
  .prefill-banner { padding: 12px 14px; border-radius: 12px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; font-size: 13px; }
  .field { display: grid; gap: 5px; }
  .field label { font-size: 13px; font-weight: 600; color: #3f3f46; }
  .field input { min-height: 44px; padding: 0 12px; border: 1px solid #d4d4d8; border-radius: 10px; font: inherit; background: #fff; }
  .methods { display: flex; flex-wrap: wrap; gap: 8px; }
  .method { padding: 8px 12px; border: 1px solid #d4d4d8; border-radius: 10px; font-size: 12.5px; font-weight: 600; background: #fafafa; }
  .method.active { border-color: #18181b; background: #18181b; color: #fff; }
  .submit { min-height: 48px; width: 100%; border: 0; border-radius: 12px; background: #b8320a; color: #fff; font: 700 15px/1 inherit; cursor: pointer; }
  .submit:hover { background: #962807; }
  .back { font-size: 13px; color: #52525b; text-decoration: underline; }
  .meta-note { font-size: 12px; color: #71717a; }
  @media (max-width: 720px) { .shell { grid-template-columns: 1fr; } .summary { border-right: 0; border-bottom: 1px solid #eceae4; padding: 22px; } .pay { padding: 22px; } }
</style>
</head>
<body>
  <main class="shell">
    <section class="summary">
      <span class="sandbox-pill">Waffo Sandbox · Test Mode (No Real Charge)</span>
      <div>
        <div class="meta-note">WatermarkRemoverNow · One-time pass</div>
        <h1>${escapeHtml(meta.name)}</h1>
      </div>
      <div class="price-row">
        ${isDiscounted ? `<del>$${escapeHtml(meta.amount)}</del>` : ""}
        <strong>$${escapeHtml(finalAmount)}</strong>
        <span>USD</span>
      </div>
      ${isDiscounted ? `<span class="discount-pill">First-purchase promo applied (-$2.00 · ${escapeHtml(rec.body.promotionCode)})</span>` : ""}
      <div class="line-items">
        <div><span>Pass duration</span><strong>${meta.days} days (one-time)</strong></div>
        <div><span>Auto-renewal</span><strong>Never</strong></div>
        <div><span>Tax (sandbox)</span><strong>$0.00</strong></div>
        <div><span>Total due today</span><strong>$${escapeHtml(finalAmount)} USD</strong></div>
      </div>
      <p class="meta-note">Order ref: ${escapeHtml(rec.body.orderMerchantExternalId)}</p>
      <a class="back" href="/pricing/">← Back to WatermarkRemoverNow pricing</a>
    </section>
    <form class="pay" method="POST" action="/sandbox-waffo/pay">
      <input type="hidden" name="sessionId" value="${escapeHtml(sessionId)}" />
      <h2 style="margin:0;font-size:17px;">Express Sandbox Payment</h2>
      ${prefilledEmail
        ? `<div class="prefill-banner"><strong>Email pre-filled from Google:</strong> ${escapeHtml(prefilledEmail)}<br/>Passed via Waffo <code>buyerEmail</code> + <code>billingDetail.country=${escapeHtml(prefilledCountry)}</code>.</div>`
        : `<p class="meta-note">Guest checkout (no Google account linked) — enter your receipt email below.</p>`}
      <div class="field">
        <label for="buyer-email">Receipt email</label>
        <input id="buyer-email" type="email" name="email" value="${escapeHtml(prefilledEmail)}" placeholder="you@example.com" required maxlength="64" />
      </div>
      <div class="field">
        <label>Payment method</label>
        <div class="methods">
          <span class="method active">Card ··· 4242</span>
          <span class="method">Apple Pay</span>
          <span class="method">Google Pay</span>
          <span class="method">Alipay</span>
          <span class="method">WeChat Pay</span>
        </div>
      </div>
      <button type="submit" class="submit">Pay $${escapeHtml(finalAmount)} USD (Sandbox Test)</button>
      <p class="meta-note">Fires a real RSA-signed Waffo <code>order.completed</code> webhook to <code>/api/_site/pro/webhook</code> and redirects back to <code>successUrl</code>.</p>
    </form>
  </main>
</body>
</html>`;
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://127.0.0.1:${server.address().port}`);
      if (url.pathname.startsWith("/sandbox-waffo/checkout/") && req.method === "GET") {
        const sessionId = url.pathname.split("/").at(-1);
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        res.end(renderSandboxCashier(sessionId));
        return;
      }
      if (url.pathname === "/sandbox-waffo/pay" && req.method === "POST") {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const params = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
        const sessionId = params.get("sessionId") || "";
        const email = (params.get("email") || "").trim().toLowerCase();
        const rec = bySession.get(sessionId);
        if (!rec) { res.writeHead(404).end("Session not found"); return; }
        rec.finalEmail = email || rec.body.buyerEmail || "sandbox@example.test";
        const meta = prices.get(rec.body.productId);
        const total = rec.body.promotionCode ? "7.99" : meta.amount;
        const serial = String(orders.size + 10000);
        rec.data = {
          orderId: `ORD_Local${serial}`,
          paymentId: `PAY_Local${serial}`,
          orderStatus: "completed",
          paymentStatus: "succeeded",
          currency: "USD",
          amount: total,
          chargedAmount: total,
          paymentTimestamp: new Date().toISOString(),
          orderMerchantExternalId: rec.body.orderMerchantExternalId,
        };
        const event = {
          eventId: rec.data.paymentId,
          eventType: "order.completed",
          mode: "test",
          storeId: env.WAFFO_STORE_ID,
          data: rec.data,
        };
        const raw = JSON.stringify(event);
        const ts = Date.now();
        const sig = sign("sha256", Buffer.from(`${ts}.${raw}`), privateKey).toString("base64");
        const hookRes = await worker.fetch(new Request(`${baseURL}/api/_site/pro/webhook`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Waffo-Signature": `t=${ts},v1=${sig}` },
          body: raw,
        }), env);
        if (!hookRes.ok) {
          res.writeHead(500).end("Webhook failed: " + await hookRes.text());
          return;
        }
        res.writeHead(303, { Location: rec.body.successUrl || `${baseURL}/pricing/?pro=return#pro`, "Cache-Control": "no-store" });
        res.end();
        return;
      }

      const init = { method: req.method, headers: req.headers };
      if (!["GET", "HEAD"].includes(req.method)) Object.assign(init, { body: req, duplex: "half" });
      const workerReq = new Request(url, init);
      Object.defineProperty(workerReq, "cf", { value: { country: "US" } });
      const response = await worker.fetch(workerReq, { ...env, ASSETS: { ...staticAssets } });
      const headers = {};
      for (const [k, v] of response.headers) {
        if (k.toLowerCase() === "set-cookie") continue;
        headers[k] = v;
      }
      const setCookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
      if (setCookies.length) headers["set-cookie"] = setCookies;
      res.writeHead(response.status, headers);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (err) {
      console.error(err);
      res.writeHead(500).end("Internal preview error");
    }
  });

  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  baseURL = `http://127.0.0.1:${server.address().port}`;
  const close = () => {
    globalThis.fetch = baseFetch;
    server.close();
    sqlite.close();
  };
  return { server, baseURL, orders, bySession, sentEmails, close };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 3518);
  const { baseURL } = await startLocalProPreview(port);
  console.log(`Local Pro & Google Sign-In preview running at ${baseURL}`);
  console.log(`  Pricing page:  ${baseURL}/pricing/`);
  console.log(`  Editor page:   ${baseURL}/`);
}
