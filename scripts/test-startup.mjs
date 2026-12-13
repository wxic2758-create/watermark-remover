// Stall the HTML partway through the first visit, then hold every other
// request. The real export and picker must work before any app bundle runs.
import assert from "node:assert/strict";
import { launch } from "./browser.mjs";
import { serve } from "./local-site.mjs";

let resumeDocument;
const { server, baseURL } = await serve(0, {
  productionHeaders: true,
  async streamHome(response, bytes) {
    // Leave space in a 24 KiB flush for the CDN's analytics markup.
    response.write(bytes.subarray(0, 24000));
    await resumeDocument.promise;
    response.end(bytes.subarray(24000));
  },
});

async function comparisonDownloads(browser, width, scale) {
  const page = await browser.newPage({
    viewport: { width, height: width < 740 ? 844 : 900 },
    deviceScaleFactor: scale,
    isMobile: width < 740,
  });
  const images = [];
  const inter = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/^\/(demo|preview)\/(before|after)/.test(path)) images.push(path);
    if (path.includes("/inter") && path.endsWith(".woff2")) inter.push(path);
  });
  try {
    await page.goto(baseURL);
    const layers = await page.locator(".demo-photo img").evaluateAll(async (imgs) =>
      Promise.all(
        imgs.map(async (img) => {
          await img.decode();
          return { path: new URL(img.currentSrc).pathname, target: img.width * devicePixelRatio };
        }),
      ),
    );
    assert.equal(layers.length, 2);
    await page.evaluate(() => document.fonts.ready);
    assert.equal(inter.length, 1, "Body font should only download once: " + inter.join(", "));
    assert.equal(inter[0].includes("inter-home"), width < 740);
    if (width < 740) {
      await page.evaluate(() => document.fonts.load("500 16px StudioExtra", "é"));
      assert.equal(inter.length, 2, "Other Inter glyphs must remain available");
    }
    assert.deepEqual(images.sort(), layers.map((layer) => layer.path).sort(), "Redundant comparison requests");
    for (const { path, target } of layers) {
      const pixels = Number(path.match(/-(\d+)\./)?.[1]);
      assert(pixels >= target && pixels <= target * 1.05, path + " for " + target + " display pixels");
    }
  } finally {
    await page.close();
  }
}

async function sampleBeforeScripts(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const scripts = Promise.withResolvers();
  const requested = [];
  const modules = [];
  page.setDefaultTimeout(5000);
  try {
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (request.resourceType() === "script") await scripts.promise;
      return route.continue();
    });
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path.endsWith(".js")) modules.push(path);
      if (/^\/(demo\/marks|samples\/(van|pet|summit|studio))\.webp$/.test(path)) requested.push(path);
    });
    await page.goto(baseURL, { waitUntil: "commit" });
    const button = page.locator('[data-sample="van"]');
    await button.waitFor();
    const editor = (await page.locator("#sample-boot").getAttribute("data-editor")).split(" ");
    assert(editor.some((path) => path.includes("Workbench-")));
    assert(!modules.some((path) => editor.includes(path)), "Editor fetched before a photo was chosen");
    assert.deepEqual(requested, []);
    await button.tap();
    await page.locator(".picker-pending").waitFor();
    const hints = await page.locator('link[rel="modulepreload"]').evaluateAll((links) =>
      links.map((link) => new URL(link.href).pathname),
    );
    assert(editor.every((path) => hints.includes(path)), "Missing early editor download hints");
    scripts.resolve();
    await page.locator("canvas[data-paint]").waitFor();
    assert.deepEqual(modules.filter((path) => editor.includes(path)).sort(), editor.sort());
    assert(!modules.some((path) => path.startsWith("/_next/static/chunks/")), "Unexpected home router");
    assert.deepEqual(requested.sort(), ["/demo/marks.webp", "/samples/van.webp"]);
  } finally {
    scripts.resolve();
    await page.close();
  }
}

async function batchDownloads(browser) {
  const page = await browser.newPage();
  const gate = Promise.withResolvers();
  const scripts = Promise.withResolvers();
  const chunks = [];
  const started = [];
  const paths = ["/samples/pet.webp", "/samples/summit.webp", "/samples/van.webp"];
  try {
    await page.goto(baseURL);
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (paths.includes(new URL(request.url()).pathname)) await gate.promise;
      if (request.resourceType() === "script") await scripts.promise;
      return route.continue();
    });
    // The three full-size images must start even with the editor scripts
    // and the preceding images still in flight.
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (paths.includes(path)) started.push(path);
      if (request.resourceType() === "script") chunks.push(request);
    });
    await Promise.all([
      ...paths.map((path) => page.waitForRequest(new URL(path, baseURL).href, { timeout: 4000 })),
      page.locator('a[href="#demo=batch"]').click(),
    ]);
    assert.deepEqual(started.sort(), paths);
    // Let the editor finish loading first. Mounting a second lazy wrapper
    // here would display an unnecessary loading screen for an already-ready UI.
    scripts.resolve();
    assert(chunks.length);
    await Promise.all(chunks.map(async (request) => (await request.response()).finished()));
    await page.evaluate(() => {
      new MutationObserver(() => {
        if (document.querySelector(".wrap.loading-room")) window.sawLoadingRoom = true;
      }).observe(document.body, { childList: true, subtree: true });
    });
    gate.resolve();
    await page.locator(".film button:nth-child(3)").waitFor({ timeout: 6000 });
    assert.equal(started.length, 3);
    assert.equal(await page.evaluate(() => !!window.sawLoadingRoom), false, "Loaded editor suspended again");
  } finally {
    gate.resolve();
    scripts.resolve();
    await page.close();
  }
}

async function challengeBeforeScripts(browser, unavailable) {
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const scripts = Promise.withResolvers();
  try {
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (request.resourceType() === "script") await scripts.promise;
      if (unavailable && request.url().includes("/samples/")) return route.abort();
      return route.continue();
    });
    await page.goto(baseURL + "/spot-the-stamp/", { waitUntil: "commit" });
    await page.waitForFunction(() => document.querySelector(".game-photo img")?.complete);
    scripts.resolve();
    if (unavailable) await page.locator("main [role=alert]").waitFor();
    else {
      await page.getByRole("button", { name: "Start challenge" }).click();
      await page.getByRole("button", { name: "Remove hidden star" }).waitFor();
    }
  } finally {
    scripts.resolve();
    await page.close();
  }
}

try {
  for (const engine of ["chromium", "webkit"]) {
    const browser = await launch(engine);
    const mobile = engine === "webkit";
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 850 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    resumeDocument = Promise.withResolvers();
    const { promise, resolve: release } = Promise.withResolvers();
    const stalled = new Set();
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (!request.url().startsWith(baseURL + "/") || request.method() !== "GET") {
        errors.push("Unexpected external or non-GET request");
        return route.abort();
      }
      if (request.resourceType() !== "document") {
        stalled.add(request.resourceType());
        await promise;
      }
      return route.continue();
    });
    try {
      await page.goto(baseURL, { waitUntil: "commit" });
      const picker = page.locator(".hero-action");
      await picker.waitFor();
      assert.equal(await page.locator('link[rel="stylesheet"]').count(), 0, "Render-blocking CSS");
      await page.waitForFunction(() => performance.getEntriesByName("first-contentful-paint").length > 0);
      const timing = await page.evaluate(() => ({
        end: performance.getEntriesByType("navigation")[0].responseEnd,
        paint: performance.getEntriesByName("first-contentful-paint")[0].startTime,
      }));
      assert.equal(timing.end, 0);
      assert(await page.locator("h1").isVisible());
      assert.equal(await picker.innerText(), "Choose photos");
      assert(await picker.evaluate((el) => el.getBoundingClientRect().bottom < innerHeight));
      assert.equal(await page.locator(".picker-wait").isVisible(), false);
      assert(
        await page
          .locator(".hero")
          .evaluate((el) => getComputedStyle(el, "::after").backgroundImage.includes("data:image/webp")),
      );
      if (!mobile) {
        await page.locator("#photo").focus();
        assert.equal(await picker.evaluate((el) => getComputedStyle(el).outlineStyle), "solid");
      }
      const [choice] = await Promise.all([
        page.waitForEvent("filechooser"),
        mobile ? picker.tap() : picker.click(),
      ]);
      await choice.setFiles("public/samples/van-sm.webp");
      await page.locator(".picker-pending").waitFor();
      resumeDocument.resolve();
      await page.locator(".demo-photo picture").first().waitFor();
      assert(await page.locator(".picker-wait a").isVisible());
      assert(stalled.has("script") && stalled.has("image"));
      const artwork = page.locator(".demo-photo picture, .sample-strip .thumb");
      assert.equal(await artwork.count(), 6);
      assert(
        await artwork.evaluateAll((layers) =>
          layers.every((el) => getComputedStyle(el).backgroundImage.includes("data:image/webp")),
        ),
      );
      release();
      await page.locator("canvas[data-paint]").waitFor();
      assert.equal(await page.locator("#photo").evaluate((el) => el.files.length), 0);
      assert.deepEqual(errors, []);
      await challengeBeforeScripts(browser, false);
      await challengeBeforeScripts(browser, true);
      await comparisonDownloads(browser, 1440, 1);
      await comparisonDownloads(browser, 390, 3);
      await comparisonDownloads(browser, 430, 3);
      await sampleBeforeScripts(browser);
      await batchDownloads(browser);
      console.log(
        engine,
        "paint from the first 24,000 bytes in",
        Math.round(timing.paint),
        "ms. Early file selection opened in the editor.",
      );
    } finally {
      resumeDocument.resolve();
      release();
      await browser.close();
    }
  }
} finally {
  server.close();
}
