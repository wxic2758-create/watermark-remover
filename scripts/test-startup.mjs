// Simulate a first visit where every request after the HTML stalls. The real
// export, Worker headers and picker must work before any JS bundle can run.
import assert from "node:assert/strict";
import { launch } from "./browser.mjs";
import { serve } from "./local-site.mjs";

const { server, baseURL } = await serve(0, { productionHeaders: true });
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
      assert(stalled.has("script") && stalled.has("image"));
      assert(await page.locator("h1").isVisible());
      assert(await picker.evaluate((el) => el.getBoundingClientRect().bottom < innerHeight));
      assert.equal(await page.locator(".picker-wait").isVisible(), false);
      const artwork = page.locator(".demo-photo picture, .sample-strip .thumb");
      assert.equal(await artwork.count(), 6);
      assert(
        await artwork.evaluateAll((layers) =>
          layers.every((el) => getComputedStyle(el).backgroundImage.includes("data:image/webp")),
        ),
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
      assert(await page.locator(".picker-wait a").isVisible());
      release();
      await page.locator("canvas[data-paint]").waitFor();
      assert.equal(await page.locator("#photo").evaluate((el) => el.files.length), 0);
      assert.deepEqual(errors, []);
      console.log(
        engine,
        "paint with all subresources stalled",
        Math.round(timing.paint - timing.end),
        "ms from HTML completion. Early file selection opened in the editor.",
      );
    } finally {
      release();
      await browser.close();
    }
  }
} finally {
  server.close();
}
