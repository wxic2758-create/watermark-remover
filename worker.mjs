import { getAccountPro, pro, syncUserPro } from "./backend/pro.mjs";
import { auth } from "./backend/auth.mjs";
import { events as recordConversion } from './backend/conversion.mjs';
import {contact} from "./backend/contact.mjs";
// CSP script-src (CSP_SCRIPT_SRC wrangler var):
//   unset / anything else -> no script-src of either kind (the default). The
//                            enforced header still carries base-uri,
//                            object-src, frame-src, frame-ancestors and
//                            form-action on every response.
//   "enforce"             -> script-src joins the enforced header, by an
//                            explicit per-site decision.
// The default used to be Content-Security-Policy-Report-Only with no report
// endpoint: it enforced nothing, reported nowhere, and every browser logged a
// console error about it on every page, which the QA tester reported as the
// site's defect (Mashup Creator run_0a7bd2d5-2e9-infra-qa, 2026-11-14).
// Enforcing by default is not safe yet: the sites' ad and analytics tags load
// scripts the allowlist cannot foresee, and a blocked script is a broken tool
// or lost revenue that nothing on the page reports.
// The enforce allowlist comes from dist/__shipsite/csp.json (written by the
// postbuild generate-csp-manifest.mjs): per-route sha256 hashes for inline
// scripts plus the sanctioned external script hosts, with 'wasm-unsafe-eval'
// and blob: for the in-browser tools (WebAssembly decoders, blob-URL workers
// and audio worklets). A missing manifest or an unmapped route fails open: no
// script-src is sent for that response, with a console note so the gap is
// observable.
const cspManifestCache = new WeakMap();

function loadCspManifest(env, requestUrl) {
  let cached = cspManifestCache.get(env.ASSETS);
  if (!cached) {
    cached = env.ASSETS.fetch(new URL("/__shipsite/csp.json", requestUrl))
      .then(async (response) => {
        if (!response.ok) throw new Error(`status_${response.status}`);
        const manifest = await response.json();
        if (!manifest || typeof manifest !== "object" || typeof manifest.routes !== "object" || manifest.routes === null) {
          throw new Error("malformed_manifest");
        }
        return manifest;
      })
      .catch((error) => {
        console.warn(`csp-manifest-unavailable: withholding script-src (fail-open): ${error?.message ?? error}`);
        return null;
      });
    cspManifestCache.set(env.ASSETS, cached);
  }
  return cached;
}

// Request pathname -> manifest route key. Must stay behavior-identical to
// routeKeyForDistPath in scripts/generate-csp-manifest.mjs.
export function cspRouteKey(pathname) {
  let path = pathname;
  if (path.endsWith("/index.html")) path = path.slice(0, -"/index.html".length);
  else if (path.endsWith(".html")) path = path.slice(0, -".html".length);
  while (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return path === "" ? "/" : path;
}

// huggingface.co answers a model download whose Referer is a *.workers.dev
// page with a 404 and no CORS header, while the same request with no Referer,
// or with a custom-domain or pages.dev Referer, gets its CDN redirect and
// Access-Control-Allow-Origin (measured 2026-11-17). Under
// strict-origin-when-cross-origin every preview's on-device model failed to
// load and the tool fell back silently (Mashup Creator HTDemucs). A page on
// workers.dev (previews, dev Workers, a site with no domain yet) therefore
// sends no Referer off its own origin; a site on its own domain keeps the
// default policy, so ad networks, partners' referral reports and API keys
// restricted by referrer still see where the visitor came from. Must stay
// behavior-identical to referrerPolicyFor in worker.backend.mjs.
export function referrerPolicyFor(requestUrl) {
  let host = "";
  try { host = new URL(requestUrl).hostname.toLowerCase(); } catch { /* unparsable: strictest */ return "same-origin"; }
  return host === "workers.dev" || host.endsWith(".workers.dev") ? "same-origin" : "strict-origin-when-cross-origin";
}

// Search hygiene the asset layer leaves out (claude-seo audit of Beat Maker,
// 2026-11-18). Must stay behavior-identical to the same functions in
// worker.backend.mjs.
// - A visitor or crawler on plain http is sent to https once, permanently.
//   HSTS only works after a first https visit, and http answered 200, so
//   every page also existed at a second, insecure URL. Local hosts
//   (wrangler dev, the local stack) keep http.
export function httpsRedirectFor(requestUrl) {
  let url;
  try { url = new URL(requestUrl); } catch { return null; }
  if (url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || /^[\d.]+$/.test(host) || host.startsWith("[")) return null;
  url.protocol = "https:";
  return url.toString();
}

// - A page or crawler request is moved with 301. Any other method (a
//   webhook or form POST sent to http) gets 308, because a 301 lets the
//   client resend it as a GET without its body.
export function httpsRedirectStatus(method) {
  return method === "GET" || method === "HEAD" ? 301 : 308;
}

// - The asset layer's trailing-slash redirect (/pricing -> /pricing/) is a
//   307, which says "temporary"; the slash URL is the canonical one for
//   good, so the redirect says so (308 keeps the method like 307 does).
export function permanentRedirectStatus(status) {
  return status === 307 ? 308 : status;
}

// - Next's hashed build output (/_next/static/), and the platform files
//   emit-static-assets.mjs names by their hash (/__shipsite/static/), never
//   change under their name, yet they were served max-age=0, so every page
//   view re-checked every script and stylesheet. Hashed files are cached for
//   a year, on a 304 too, since a revalidation answer replaces the cached
//   headers.
export function cacheControlFor(pathname, status) {
  if (status !== 200 && status !== 304) return null;
  if (["/favicon.svg", "/apple-touch-icon.png", "/site.webmanifest"].includes(pathname)) return "public, max-age=3600";
  if (pathname.startsWith("/_next/static/") || pathname.startsWith("/__shipsite/static/") ||
    /^\/preview\/[a-z]+-\d+\.[\da-f]{10}\.(?:webp|avif)$/.test(pathname) ||
    /^\/images\/derived\/share\/.+\.[\da-f]{8}\.1200x630\.jpg$/.test(pathname)) return "public, max-age=31536000, immutable";
  if (/^\/(samples|demo|lab|brand)\/[^/]+\.(?:webp|svg|png)$/.test(pathname)) return "public, max-age=86400, stale-while-revalidate=604800";
  return null;
}

export function hasPrivacyHeader(request) {
  return /^(?:1|yes)$/i.test(request.headers.get("DNT") || "") || request.headers.get("Sec-GPC") === "1";
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === '/api/_site/events') return recordConversion(request,env);
    const incoming = new URL(request.url);
    if (incoming.hostname === "www.watermarkremovernow.com" && env.SHIPSITE_ENVIRONMENT === "production") {
      incoming.host = "watermarkremovernow.com";
      incoming.protocol = "https:";
      const status = httpsRedirectStatus(request.method);
      const headers = new Headers({ Location: incoming.href });
      // Cache the permanent address change only for navigational redirects.
      if (status === 301) headers.set("Cache-Control", "private, max-age=86400");
      return new Response(null, { status, headers });
    }
    const secureUrl = httpsRedirectFor(request.url);
    if (secureUrl) return new Response(null, { status: httpsRedirectStatus(request.method), headers: { Location: secureUrl, "Cache-Control": "public, max-age=3600" } });
    if (incoming.pathname.startsWith("/api/auth/")) return auth(request, env, { onSignedIn: syncUserPro, getAccountPro });
    if (incoming.pathname.startsWith("/api/_site/pro/")) return pro(request, env);
    if(new URL(request.url).pathname === "/api/_site/contact") return contact(request,env);
    if (incoming.pathname === '/api/clarity-permission' && incoming.origin === 'https://watermarkremovernow.com' && env.SHIPSITE_ENVIRONMENT === 'production') {
      const blocked = hasPrivacyHeader(request);
      const country = request.cf?.country;
      const requiresConsent = new Set('AT BE BG BR CA CH CN CY CZ DE DK EE ES FI FR GB GR HR HU IE IS IT JP KR LI LT LU LV MT NL NO PL PT RO SE SI SK'.split(' '));
      const defaultAllowed = /^[A-Z]{2}$/.test(country || '') && country !== 'XX' &&
        request.cf?.isEUCountry !== '1' && !requiresConsent.has(country);
      const available = !blocked && request.method === 'HEAD' && !incoming.search;
      return new Response(null,{status:available?204:404,headers:{
        'Cache-Control':'private, no-store',
        'X-Clarity-Region':available&&defaultAllowed?'default':'consent'
      }});
    }
    const response = await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    const cacheControl = cacheControlFor(new URL(request.url).pathname, response.status);
    if (cacheControl) headers.set("Cache-Control", cacheControl);
    // A quick return to the public homepage can avoid another connection.
    // Keep this window browser-only and bounded. Retry URLs, previews, APIs
    // and other documents retain the asset host's revalidation policy.
    if (env.SHIPSITE_ENVIRONMENT === "production" && incoming.hostname === "watermarkremovernow.com" &&
        incoming.pathname === "/" && !incoming.search && response.status === 200 &&
        (request.method === "GET" || request.method === "HEAD") &&
        (headers.get("Content-Type") ?? "").startsWith("text/html") &&
        !request.headers.has("Authorization") && !headers.has("Set-Cookie")) {
      headers.set("Cache-Control", "private, max-age=120, must-revalidate");
    }
    // The assets layer answers a miss (404) with no Content-Type header at
    // all. Paired with the nosniff header this worker always sets, firefox
    // reports any such script/style miss as `blocked due to MIME type ("")
    // mismatch` — which reads like a serving bug and buried a propagation
    // 404 behind a MIME mystery (run_2873ca24-9c0-infra, 2026-08-12). A body
    // without a declared type is served as plain text, so the block message
    // names an honest type and the 404 stays diagnosable as a 404.
    if (!headers.has("Content-Type")) headers.set("Content-Type", "text/plain; charset=utf-8");
    const preview = env.SHIPSITE_ENVIRONMENT === "preview";
    if (preview || incoming.hostname.endsWith(".workers.dev") || incoming.hostname.endsWith(".shipsite-preview.dev")) {
      headers.set("X-Robots-Tag", "noindex, nofollow");
    } else if (response.status === 404 || incoming.pathname.endsWith(".txt") && !["/robots.txt", "/llms.txt", "/llms-full.txt"].includes(incoming.pathname)) {
      headers.set("X-Robots-Tag", "noindex");
    }
    if (incoming.pathname === "/lab/metrics.csv") headers.set("Content-Type", "text/csv; charset=utf-8");
    if (incoming.pathname.endsWith(".webmanifest")) headers.set("Content-Type", "application/manifest+json");
    if (["/llms.txt", "/llms-full.txt"].includes(incoming.pathname)) headers.set("Content-Type", "text/plain; charset=utf-8");
    headers.set("Content-Security-Policy", `base-uri 'self'; object-src 'none'; frame-src 'self' https://www.youtube-nocookie.com; frame-ancestors ${preview ? "https://shipsite.ai https://www.shipsite.ai" : "'none'"}; form-action 'self' https://accounts.google.com https://connect.stripe.com`);
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
    headers.set("X-Content-Type-Options", "nosniff");
    if (!preview) headers.set("X-Frame-Options", "DENY");
    else headers.delete("X-Frame-Options");
    headers.set("Referrer-Policy", referrerPolicyFor(request.url));
    headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
    if (env.CF_VERSION_METADATA?.id) headers.set("X-Shipsite-Worker-Version", env.CF_VERSION_METADATA.id);
    const enforceScriptSrc = String(env.CSP_SCRIPT_SRC ?? "").toLowerCase() === "enforce";
    if (enforceScriptSrc && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      // Unknown paths serve the exported 404 page, so its hashes are the
      // right ones for every 404 response regardless of the requested path.
      const routeKey = response.status === 404 ? "/404" : cspRouteKey(new URL(request.url).pathname);
      const hashes = manifest?.routes?.[routeKey];
      if (Array.isArray(hashes)) {
        const hosts = Array.isArray(manifest.hosts) ? manifest.hosts : [];
        const scriptSrc = ["script-src 'self' 'wasm-unsafe-eval' blob:", ...hosts, ...hashes.map((hash) => `'${hash}'`)].join(" ");
        headers.set("Content-Security-Policy", `${headers.get("Content-Security-Policy")}; ${scriptSrc}; worker-src 'self' blob:`);
      } else if (manifest) {
        console.warn(`csp-route-unmapped:${routeKey} — withholding script-src (fail-open)`);
      }
    }
    const status = permanentRedirectStatus(response.status);
    const isHtml = response.status === 200 && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html");
    const privacyBlocked = isHtml && hasPrivacyHeader(request);
    if (isHtml) {
      const vary = headers.get("Vary");
      const varyValues = new Set((vary ? vary.split(",") : []).map((v) => v.trim()).filter(Boolean));
      varyValues.add("DNT");
      varyValues.add("Sec-GPC");
      headers.set("Vary", [...varyValues].join(", "));
    }
    let body = response.body;
    if (privacyBlocked) {
      headers.set("Cache-Control", "private, no-store");
      headers.delete("Content-Encoding");
      headers.delete("Content-Length");
      headers.delete("ETag");
      if (request.method === "HEAD") {
        body = null;
      } else {
        const html = await response.text();
        body = html.replace(/<html\b/i, '<html data-privacy-signal="1"');
      }
    }
    return new Response(body, { status, statusText: status === response.status ? response.statusText : "Permanent Redirect", headers });
  },
};
