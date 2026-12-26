// Run against a production static export. No external network or cloud writes.
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import AxeBuilder from "@axe-core/playwright";
import sharp from "sharp";
import { serve } from "./local-site.mjs";
import { launch } from "./browser.mjs";
import worker from "../worker.mjs";

const read = async (path) => readFile(path, "utf8");
const config = JSON.parse(await read("lib/site-config.json"));
const base = "https://" + config.domain;
const db = new DatabaseSync(":memory:");
db.exec(await read("migrations/0001_contact.sql"));
const DB = {
  prepare(sql) {
    const stmt = db.prepare(sql);
    return {
      bind(...args) {
        return { run: () => stmt.run(...args), first: () => stmt.get(...args) };
      },
    };
  },
};
const { server, baseURL } = await serve(0, { DB });
const browser = await launch();
const errors = [],
  assets = new Set(),
  social = new Set(),
  titles = new Set(),
  descriptions = new Set();
const unblocked = config.routes.filter((r) => r.index).map((r) => base + r.path);
const get = (path) => fetch(baseURL + path, { redirect: "manual" });
const text = async (path) => {
  const res = await get(path);
  assert.equal(res.status, 200, path);
  return res.text();
};
async function crawler() {
  const sitemap = await text("/sitemap.xml");
  assert.deepEqual(
    [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]),
    unblocked,
  );
  const robots = await text("/robots.txt");
  assert(robots.includes("Sitemap: " + base + "/sitemap.xml"));
  assert.match(robots, /Allow: \/\n/);
  assert(!/^Disallow: \/$/m.test(robots));
  for (const bot of [
    "OAI-SearchBot",
    "GPTBot",
    "ChatGPT-User",
    "ClaudeBot",
    "Claude-SearchBot",
    "PerplexityBot",
    "Google-Extended",
    "Applebot-Extended",
  ]) {
    assert(robots.includes("User-Agent: " + bot) || robots.includes("User-agent: " + bot), "missing bot " + bot);
  }
  const short = await text("/llms.txt"),
    full = await text("/llms-full.txt");
  const shortBytes = Buffer.byteLength(short, "utf8");
  assert(shortBytes >= 5500 && shortBytes <= 9500, "unexpected llms.txt bytes: " + shortBytes);
  assert(!short.toLowerCase().includes("dewatermarknow"), "llms.txt must not reference dewatermarknow");
  assert(!full.toLowerCase().includes("dewatermarknow"), "llms-full.txt must not reference dewatermarknow");
  assert(short.includes("https://compressbox.app/"), "llms.txt missing CompressBox");
  assert(short.includes("https://watermarkremovernow.com/compare/"), "llms.txt missing /compare/");
  for (const url of unblocked) for (const doc of [short, full]) assert(doc.includes("](" + url + ")"), url);
  const lab = JSON.parse(await read("lib/repair-lab.json"));
  for (const row of lab.rows)
    for (const method of ["rectangle", "brush"])
      assert(full.includes((row[method].inkError / (lab.stampPixels * 3)).toFixed(2)));
  const zip = await get("/lab/repair-test.zip");
  assert.equal(zip.headers.get("content-type"), "application/zip");
  assert((await zip.arrayBuffer()).byteLength > 100000);
  const csv = await text("/lab/metrics.csv");
  assert.equal(csv.trim().split(/\r?\n/).length, 9);
  const missing = await get("/nonexistent-qa-path/");
  assert.equal(missing.status, 404);
  assert((await missing.text()).includes("Page not found"));
  const slash = await get("/repair-lab");
  assert.equal(slash.status, 308);
  assert.equal(new URL(slash.headers.get("location")).pathname, "/repair-lab/");
  const production = {
    SHIPSITE_ENVIRONMENT: "production",
    ASSETS: { fetch: async () => new Response("", { headers: { "Content-Type": "text/html" } }) },
  };
  for (const host of [
    "http://www." + config.domain,
    "http://" + config.domain,
    "https://www." + config.domain,
  ]) {
    const redirect = await worker.fetch(new Request(host + "/repair-lab/?from=local"), production);
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.get("location"), base + "/repair-lab/?from=local");
    if (host.includes("www.")) assert.equal(redirect.headers.get("cache-control"), "private, max-age=86400");
  }
  const post = await worker.fetch(
    new Request("https://www." + config.domain + "/", { method: "POST" }),
    production,
  );
  assert.equal(post.status, 308);
  assert(!post.headers.has("cache-control"));
  const actual = await worker.fetch(new Request(base + "/"), production);
  assert(!actual.headers.has("x-robots-tag"));
  assert.equal(actual.headers.get("cache-control"), "private, max-age=120, must-revalidate");
  assert.match(actual.headers.get("vary") || "", /\bDNT\b/);
  assert.match(actual.headers.get("vary") || "", /\bSec-GPC\b/);
  const htmlEnv = {
    SHIPSITE_ENVIRONMENT: "production",
    ASSETS: { fetch: async () => new Response('<html lang="en"><body>ok</body></html>', { headers: { "Content-Type": "text/html; charset=utf-8" } }) },
  };
  for (const [header, value] of [["DNT", "1"], ["DNT", "yes"], ["Sec-GPC", "1"]]) {
    const privateRes = await worker.fetch(new Request(base + "/", { headers: { [header]: value } }), htmlEnv);
    assert.equal(privateRes.headers.get("cache-control"), "private, no-store");
    assert.match(await privateRes.text(), /^<html data-privacy-signal="1" lang="en">/);
  }
  const normalHtml = await worker.fetch(new Request(base + "/"), htmlEnv);
  assert(!(await normalHtml.text()).includes("data-privacy-signal"));
  for (const path of ["/?retry=1", "/?source=invite", "/repair-lab/"]) {
    const other = await worker.fetch(new Request(base + path), production);
    assert(!other.headers.has("cache-control"));
  }
  const preview = await worker.fetch(new Request(base + "/"), {
    ...production,
    SHIPSITE_ENVIRONMENT: "preview",
  });
  assert(!preview.headers.has("cache-control"));
  assert.equal((await get("/site.webmanifest")).headers.get("cache-control"), "public, max-age=3600");
  const staging = await worker.fetch(new Request("https://staging.workers.dev/"), production);
  assert.match(staging.headers.get("x-robots-tag"), /noindex/);
  console.log("Crawler files, metrics, canonical redirects, preview exclusion and 404 passed");
}
const clean = (s) => s.replace(/\s+/g, " ").trim();
let audits = 0;
const accessible = async (page, name) => {
  audits++;
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  for (const violation of result.violations)
    errors.push([
      name,
      violation.id,
      ...violation.nodes.slice(0, 3).map((n) => [n.target, n.failureSummary]),
    ]);
};
// Exercise the shipped inline bootstrap without loading the external tag.
async function analytics() {
  const html = await text("/");
  const scripts = [...html.matchAll(/<script(?:\s[^>]+)?>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const bootstrap = scripts.find(
    (src) => src.startsWith("if(location.hostname") && src.includes("navigator.globalPrivacyControl"),
  );
  assert(bootstrap, "missing production bootstrap");
  for (const [host, nav, winDnt, headerSignal, enabled, readyState] of [
    [config.domain, { globalPrivacyControl: false }, undefined, undefined, true, "loading"],
    [config.domain, { globalPrivacyControl: false }, undefined, undefined, true, "complete"],
    [config.domain, { globalPrivacyControl: true }, undefined, undefined, false, "loading"],
    [config.domain, { globalPrivacyControl: false, doNotTrack: "1" }, undefined, undefined, false, "loading"],
    [config.domain, { globalPrivacyControl: false, doNotTrack: "yes" }, undefined, undefined, false, "loading"],
    [config.domain, { globalPrivacyControl: false, msDoNotTrack: "1" }, undefined, undefined, false, "loading"],
    [config.domain, { globalPrivacyControl: false }, "1", undefined, false, "loading"],
    [config.domain, { globalPrivacyControl: false }, undefined, "1", false, "loading"],
    ["127.0.0.1", { globalPrivacyControl: false }, undefined, undefined, false, "loading"],
  ]) {
    const tags = [];
    let afterLoad;
    const sandbox = {
      location: new URL("https://" + host + "/spot-the-stamp/?private=abc#spot=pet&ms=2432"),
      navigator: nav,
      doNotTrack: winDnt,
      addEventListener(type, listener, options) {
        assert.equal(type, "load");
        assert.equal(options.once, true);
        afterLoad = listener;
      },
      document: {
        readyState,
        documentElement: { dataset: headerSignal ? { privacySignal: headerSignal } : {} },
        referrer: "https://example.test/entry/?private=abc#spot=pet",
        createElement: () => ({}),
        head: { appendChild: (node) => tags.push(node) },
      },
    };
    sandbox.window = sandbox;
    runInNewContext(bootstrap, sandbox, { timeout: 200 });
    if (readyState === "loading") {
      assert.equal(tags.length, 0);
      assert.equal(!!afterLoad, enabled);
      if (enabled) {
        assert.equal(sandbox.dataLayer.length, 3);
        afterLoad();
      }
    }
    assert.equal(tags.length, Number(enabled));
    if (enabled) {
      // The first page view can be sent during js, before config runs.
      assert.deepEqual(
        Array.from(sandbox.dataLayer, (command) => command[0]),
        ["set", "js", "config"],
      );
      const options = sandbox.dataLayer[0][1];
      assert.equal(sandbox.dataLayer[2][1], config.analyticsTags.ga4);
      assert.deepEqual(sandbox.dataLayer[2][2], options);
      assert.equal(options.page_location, base + "/spot-the-stamp/");
      assert.equal(options.page_referrer, "https://example.test/entry/");
      assert.equal(options.allow_ad_personalization_signals, false);
      assert.equal(options.allow_google_signals, false);
    } else assert.equal(sandbox.dataLayer, undefined);
  }
  console.log(
    "Analytics bootstrap, private URL parameters and Global Privacy Control checked without external requests",
  );
}
async function interactive(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.goto(baseURL + "/#demo=batch");
  await button("Apply to batch").waitFor();
  await accessible(page, "Batch workspace");
  await button("Apply to batch").click();
  await button("Find per photo").click();
  await button("Repair 3 photos").waitFor();
  await accessible(page, "Batch selection review");
  await button("Repair 3 photos").click();
  await button("Download ZIP (3)").waitFor();
  await button("Changes").click();
  await page.getByText(/of pixels changed/).waitFor();
  await accessible(page, "Changes and ZIP");
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Compare").click();
  await page.locator(".stage .compare input").waitFor();
  await accessible(page, "Mobile comparison");
  await page.locator(".panel-name button").click();
  await button("My card").click();
  await page.locator(".share-preview").waitFor();
  await accessible(page, "Mobile comparison card");
  await page.close();
  console.log("Editor, batch review, change map, mobile comparison and sharing axe checked");
}
async function screen(route, context) {
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const path = route.path;
  const content = JSON.parse(await read("content/" + route.contentKey + ".json"));
  page.on("pageerror", (error) => errors.push([path, error.message]));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push([path, m.text().slice(0, 300)]);
  });
  const response = await page.goto(baseURL + path, { waitUntil: "load" });
  assert.equal(response.status(), 200, path);
  assert.match(response.headers()["x-robots-tag"], /noindex/);
  assert.match(response.headers()["content-security-policy"], /script-src 'self'/);
  await page.evaluate(() => document.fonts.ready);
  const one = async (selector) => {
    const locator = page.locator(selector);
    assert.equal(await locator.count(), 1, path + " " + selector);
    return locator;
  };
  const meta = async (selector) => (await one(selector)).getAttribute("content");
  assert.equal(await page.locator("html").getAttribute("lang"), "en");
  assert.equal(clean(await (await one("h1")).textContent()), content.h1);
  assert.equal(await page.title(), route.title);
  assert.equal(await meta("meta[name=description]"), route.description);
  await one("title");
  await one("meta[name=viewport]");
  assert(!titles.has(route.title));
  titles.add(route.title);
  assert(!descriptions.has(route.description));
  descriptions.add(route.description);
  const robotsMeta = await meta("meta[name=robots]");
  assert.equal(robotsMeta.includes("noindex"), !route.index);
  if (route.index) {
    assert(robotsMeta.includes("max-image-preview:large"), path + " missing max-image-preview:large");
    assert(robotsMeta.includes("max-snippet:-1"), path + " missing max-snippet:-1");
    assert(robotsMeta.includes("max-video-preview:-1"), path + " missing max-video-preview:-1");
  }
  assert.equal(await (await one("link[rel=canonical]")).getAttribute("href"), base + path);
  assert.equal(await meta('meta[property="og:url"]'), base + path);
  assert.equal(await meta('meta[property="og:title"]'), route.title);
  assert.equal(await meta('meta[property="og:image:width"]'), "1200");
  assert.equal(await meta('meta[property="og:image:height"]'), "630");
  const card = await meta('meta[property="og:image"]');
  assert.equal(new URL(card).origin, base);
  social.add(new URL(card).pathname);
  assert.equal(await meta('meta[name="twitter:image"]'), card);
  const imageAlt = await meta('meta[property="og:image:alt"]');
  assert(imageAlt?.length > 0);
  assert.equal(await meta('meta[name="twitter:image:alt"]'), imageAlt);
  if (content.hero?.alt) assert.equal(imageAlt, content.hero.alt);
  const graph = JSON.parse(await (await one('script[type="application/ld+json"]')).textContent())["@graph"];
  const byType = (t) => graph.find((e) => e["@type"] === t);
  if (route.contentKey === "home") {
    for (const type of ["WebSite", "Organization", "WebApplication", "HowTo", "BreadcrumbList"]) assert(byType(type), type);
    assert.equal(byType("BreadcrumbList").itemListElement.at(-1).item["@id"], base + "/");
    const offers = Array.isArray(byType("WebApplication").offers)
      ? byType("WebApplication").offers
      : [byType("WebApplication").offers];
    assert(offers.some((offer) => offer?.price === "0"), "WebApplication missing free $0 offer");
    assert(offers.some((offer) => offer?.price === "4.99"), "WebApplication missing $4.99 Pro offer");
    assert.equal(byType("WebApplication").dateModified, "2026-12-26");
    assert.equal(byType("HowTo").dateModified, "2026-12-26");
    assert(Array.isArray(byType("HowTo").step) && byType("HowTo").step.length >= 3, "home HowTo missing steps");
    const preloads = page.locator('head link[rel="preload"][as="image"][fetchpriority="high"]');
    const sources = await preloads.evaluateAll((links) => links.map((link) => link.imageSrcset));
    assert.equal(sources.length, 2);
    for (const kind of ["after", "before"])
      assert(sources.some((src) => src.includes("/preview/" + kind + "-")));
    assert.equal(await page.locator('head link[rel="preload"][href*="-sm.webp"]').count(), 0);
    const requests = await page.evaluate(() =>
      performance.getEntriesByType("resource").map((r) => new URL(r.name).pathname),
    );
    assert.equal(requests.filter((r) => /^\/preview\/(after|before)-/.test(r)).length, 2);
    assert(
      !requests.some((r) => /^\/preview\/(van|summit|pet)-/.test(r)),
      "Offscreen illustrations competed with the editor at startup",
    );
    for (const [selector, width] of [
      [".stack-preview", 416],
      [".challenge-intro", 704],
    ]) {
      await page.locator(selector).scrollIntoViewIfNeeded();
      await page.waitForFunction(
        ({ selector, width }) => {
          const photos = [...document.querySelectorAll(selector + " img")];
          return photos.length && photos.every((photo) => photo.naturalWidth === width);
        },
        { selector, width },
      );
    }
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    assert(
      !requests.some((r) => r.startsWith("/demo/")),
      "Full-resolution editor images loaded on the landing page",
    );
    assert(await page.evaluate(() => document.fonts.check('600 25px "Caveat"')));
  } else {
    const breadcrumb = byType("BreadcrumbList");
    assert(breadcrumb, path + " missing BreadcrumbList");
    assert.equal(breadcrumb.itemListElement.at(-1).item["@id"], base + path);
    if (path.startsWith("/guides/") && path !== "/guides/") {
      assert.equal(breadcrumb.itemListElement.length, 3, path + " expected 3-level breadcrumb");
      assert.equal(breadcrumb.itemListElement[1].item["@id"], base + "/guides/");
    }
  }
  if (route.contentKey === "lab") {
    const files = byType("Dataset").distribution.map(d => new URL(d.contentUrl).pathname);
    assert.deepEqual(files.sort(), ["/lab/metrics.csv", "/lab/repair-test.zip", "/lab/watermark-tests.csv"]);
    assert.equal(await page.locator(".wm-pair img").count(), 6);
    assert.equal(await page.locator(".wm-tests a[download]").getAttribute("href"), "/lab/watermark-tests.csv");
  }
  if (content.faq?.length) {
    const questions = byType("FAQPage").mainEntity;
    const visible = await page.locator(".faq details").allTextContents();
    assert.equal(questions.length, visible.length);
    for (const [i, q] of questions.entries()) {
      assert(visible[i].includes(q.name));
      assert(visible[i].includes(q.acceptedAnswer.text));
    }
  }
  if (route.index) {
    assert(
      graph.some((node) => node.dateModified === "2026-12-26"),
      path + " JSON-LD missing dateModified 2026-12-26",
    );
  }
  const destinations = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        "a[href], img[src],link[rel=manifest],link[rel=icon],link[rel=apple-touch-icon]",
      ),
    ].map((el) => el.href || el.src),
  );
  const companionLinks = new Set([
    "https://compressbox.app/",
  ]);
  for (const partner of companionLinks) {
    assert(destinations.includes(partner), path + " missing companion tool link " + partner);
  }
  assert(
    !destinations.some((value) => value.toLowerCase().includes("dewatermarknow")),
    path + " must not link to dewatermarknow.com",
  );
  assert.equal(await page.locator(".site-header .share-tool").count(), 0, path + " must not render header Share button");
  assert.deepEqual(
    await page.locator(".site-header .primary-nav > a").allTextContents(),
    ["Photo Editor", "Batch Editor", "Guides", "Pricing"],
    path + " expected exact 4 fixed header nav tabs",
  );
  if (path === "/contact/") assert(destinations.includes("mailto:hello@watermarkremovernow.com"));
  for (const value of destinations) {
    if (path === "/contact/" && value === "mailto:hello@watermarkremovernow.com") continue;
    if (companionLinks.has(value)) continue;
    const url = new URL(value);
    assert.equal(url.origin, baseURL, "unexpected link " + value);
    assets.add(url.pathname);
  }
  for (const width of [320, 375, 430, 740, 768, 900, 1024, 1440]) {
    await page.setViewportSize({ width, height: 875 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (overflow > 1) errors.push([path, width, "overflow", overflow]);
  }
  await accessible(page, path);
  if (path === "/") {
    await page.setViewportSize({ width: 375, height: 812 });
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    await menu.click();
    assert.equal(await menu.getAttribute("aria-expanded"), "true");
    await accessible(page, "Mobile navigation");
    await page.keyboard.press("Escape");
    await page.locator(".mobile-menu[aria-expanded=false]").waitFor();
    await page.locator("details").first().locator("summary").click();
    await page.locator("details[open] p").waitFor();
  } else if (path === "/contact/") {
    await page.locator("input[name=email]").fill("photo@example.test");
    await page.locator("textarea").fill("Offline form test");
    await page.getByRole("button", { name: "Send message" }).click();
    await page.getByText("Message sent. Thank you!").waitFor();
    assert.equal(db.prepare("SELECT count(*) AS count FROM shipsite_contact_messages").get().count, 1);
  }
  console.log(path, "metadata, schema, responsive layout and axe checked");
  await page.close();
}
async function headerStability(context) {
  const routes = ["/", "/batch-watermark-remover/", "/compare/", "/guides/", "/pricing/"];
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
  ]) {
    const page = await context.newPage();
    await page.setViewportSize(viewport);
    let baseline = null;
    for (const path of routes) {
      await page.goto(baseURL + path, { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready);
      const metrics = await page.evaluate(() => {
        const header = document.querySelector(".site-header");
        const brand = header?.querySelector(".brand")?.getBoundingClientRect();
        const links = [...(header?.querySelectorAll(".primary-nav > a") ?? [])].map((el) => {
          const r = el.getBoundingClientRect();
          return { text: el.textContent?.trim(), x: r.x, y: r.y, width: r.width };
        });
        return { brand: brand ? { x: brand.x, y: brand.y, width: brand.width } : null, links };
      });
      assert(metrics.brand, path + " missing brand");
      assert.deepEqual(
        metrics.links.map((item) => item.text),
        ["Photo Editor", "Batch Editor", "Guides", "Pricing"],
      );
      if (!baseline) {
        baseline = metrics;
      } else {
        for (const prop of ["x", "y", "width"]) {
          assert(
            Math.abs(metrics.brand[prop] - baseline.brand[prop]) <= 1,
            `${viewport.width}x${viewport.height} ${path} brand.${prop} shifted: ${metrics.brand[prop]} vs ${baseline.brand[prop]}`,
          );
          for (let i = 0; i < metrics.links.length; i++) {
            assert(
              Math.abs(metrics.links[i][prop] - baseline.links[i][prop]) <= 1,
              `${viewport.width}x${viewport.height} ${path} nav[${i}] (${metrics.links[i].text}) ${prop} shifted: ${metrics.links[i][prop]} vs ${baseline.links[i][prop]}`,
            );
          }
        }
      }
    }
    await page.close();
  }
  console.log("Header zero-jump geometry verified across /, /batch-watermark-remover/, /guides/, /pricing/ at 1440x900 and 1280x800");
}
try {
  await crawler();
  await analytics();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:/.test(url) && new URL(url).origin !== baseURL) {
      errors.push(["unexpected external request", url]);
      return route.abort();
    }
    return route.continue();
  });
  for (const route of config.routes) await screen(route, context);
  await headerStability(context);
  await interactive(context);
  await context.close();
  for (const path of assets) assert.equal((await get(path)).status, 200, path);
  assert.equal(social.size, 5);
  for (const path of social) {
    const file = await get(path);
    const image = await sharp(Buffer.from(await file.arrayBuffer())).metadata();
    assert.equal(image.width, 1200);
    assert.equal(image.height, 630);
    assert.equal(image.format, "jpeg");
  }
  assert.deepEqual(errors, []);
  console.log(
    assets.size,
    "local links and assets, 5 social images, in-memory contact form,",
    audits,
    "axe audits, zero automated accessibility or runtime errors",
  );
} finally {
  await browser.close();
  server.close();
  db.close();
}
