// Measure the exported site through its own Worker. Requests stay on loopback.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { launch } from "../scripts/browser.mjs";
import { serve } from "../scripts/local-site.mjs";

const hash = (data) => createHash("sha256").update(data).digest("hex");
const fingerprint = (data) => hash(JSON.stringify(data));
const read = (name) => readFileSync(name, "utf8");
const routes = () =>
  JSON.parse(read("lib/site-config.json")).routes.map((r) => r.path);

export function exportedDesign() {
  const assets = readdirSync("dist", { recursive: true, withFileTypes: true })
    .filter(
      (f) =>
        f.isFile() &&
        (/\.(css|woff2?)$/.test(f.name) ||
          /^dist\/(brand|demo|samples|preview)(\/|$)/.test(f.parentPath)),
    )
    .map((f) => hash(readFileSync(f.parentPath + "/" + f.name)))
    .sort();
  const sheets = new Set();
  const inline = new Set();
  for (const path of routes()) {
    const html = read("dist" + path + "index.html");
    for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi))
      sheets.add(hash(m[1]));
    for (const m of html.matchAll(/\sstyle=(["'])(.*?)\1/gi))
      inline.add(hash(m[2]));
    assert(
      !/<link\b[^>]*rel=["']stylesheet["']/i.test(html),
      "Unexpected external CSS at " + path,
    );
  }
  return {
    assets: fingerprint(assets),
    inlineStyles: fingerprint([...inline].sort()),
    sheets: fingerprint([...sheets].sort()),
  };
}

async function sample(page, selectors) {
  const measurements = await page.evaluate(async (selectors) => {
    await document.fonts.ready;
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    const properties = [
      "display",
      "visibility",
      "opacity",
      "color",
      "backgroundColor",
      "fontFamily",
      "fontSize",
      "fontWeight",
      "lineHeight",
      "letterSpacing",
      "textAlign",
      "padding",
      "gap",
      "border",
      "borderRadius",
      "boxShadow",
      "flexDirection",
      "alignItems",
      "justifyContent",
      "objectFit",
      "position",
      "outlineOffset",
    ];
    return selectors.map((selector) => {
      const element = document.querySelector(selector);
      if (!element) throw Error("Missing protected element " + selector);
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      const bounds = [
        box.x + scrollX,
        box.y + scrollY,
        box.width,
        box.height,
      ].map(Math.round);
      return [selector, bounds, properties.map((k) => style[k])];
    });
  }, selectors);
  return fingerprint(measurements);
}

async function inspectPage(page, path) {
  const response = await page.goto(path);
  assert.equal(response.status(), 200, "Cannot render " + path);
  await page.evaluate(() => document.fonts.ready);
  return page.evaluate(() => {
    const links = (root) =>
      [...document.querySelectorAll(root + " a")].map((a) => [
        a.getAttribute("href"),
        a.textContent.trim(),
        a.getAttribute("aria-label"),
      ]);
    const brand = document.querySelector("header .brand");
    if (
      !brand ||
      !document.querySelector("main") ||
      !document.querySelector("footer .brand")
    )
      throw Error("Missing shared page structure on " + location.pathname);
    if (document.documentElement.scrollWidth > innerWidth + 1)
      throw Error("Horizontal overflow on " + location.pathname);
    return {
      logo: brand.innerHTML,
      header: links("header"),
      footer: links("footer"),
    };
  });
}

export async function renderedDesign() {
  const { baseURL, server } = await serve(0, { productionHeaders: true });
  const report = {};
  try {
    for (const [engine, width, height, phone] of [
      ["chromium", 1440, 960, false],
      ["webkit", 390, 844, true],
    ]) {
      const browser = await launch(engine);
      try {
        const page = await browser.newPage({
          baseURL,
          viewport: { width, height },
          deviceScaleFactor: 1,
          hasTouch: phone,
          isMobile: phone,
          reducedMotion: "reduce",
          locale: "en-US",
          serviceWorkers: "block",
        });
        page.setDefaultTimeout(15000);
        await page.addInitScript(() =>
          Object.defineProperty(navigator, "globalPrivacyControl", {
            value: true,
          }),
        );
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("response", (r) => {
          if (r.status() >= 400) errors.push(r.url());
        });
        await page.context().route("**/*", (route) => {
          const req = route.request();
          if (
            ["GET", "HEAD"].includes(req.method()) &&
            (req.url().startsWith(baseURL + "/") ||
              req.url().startsWith("blob:"))
          )
            return route.continue();
          errors.push(
            "Non-local or write request " + new URL(req.url()).origin,
          );
          return route.abort();
        });
        const result = (report[engine] = {});
        const chrome = await inspectPage(page, "/");
        result.navigation = fingerprint(chrome);
        result.home = await sample(page, [
          "body",
          ".site-header",
          ".header-inner",
          "header .brand",
          "#navigation",
          ".mobile-menu",
          ".hero",
          ".hero-copy",
          ".hero h1",
          ".intro",
          ".hero-action",
          ".sample-strip",
          ".thumb",
          ".demo",
          ".demo-photo",
          ".compare-divider",
          ".trust",
        ]);
        if (phone) {
          const toggle = page.locator(".mobile-menu");
          await toggle.tap();
          await page.locator("#navigation.expanded").waitFor();
          result.menu = await sample(page, [
            "#navigation",
            "#navigation a",
            ".mobile-menu",
          ]);
          await toggle.tap();
        }
        const choose = (target) => (phone ? target.tap() : target.click());
        await choose(page.locator('[data-sample="van"]'));
        await page.locator("canvas[data-paint]").waitFor();
        result.editor = await sample(page, [
          ".workspace",
          ".room-bar",
          ".work-grid",
          ".stage-shell",
          ".stage",
          "canvas[data-paint]",
          ".tools-panel",
          ".selection-tools",
          ".tool-options",
          ".history-row",
          "[data-tool-primary]",
        ]);
        await choose(page.getByRole("button", { name: "Remove", exact: true }));
        await page
          .locator('[data-state="success"]')
          .waitFor()
          .catch(async (error) => {
            console.error(
              engine,
              errors,
              await page.locator('[role="alert"]').allTextContents(),
            );
            throw error;
          });
        result.export = await sample(page, [
          ".tools-panel",
          ".result-tools",
          ".stage",
          ".format",
        ]);
        const inner = await inspectPage(page, "/batch-watermark-remover/");
        result.inner = fingerprint(inner);
        result.batch = await sample(page, [
          ".site-header",
          ".header-inner",
          "main h1",
          "header .brand",
          "#navigation",
        ]);
        for (const path of routes().filter(
          (p) => p !== "/" && p !== "/batch-watermark-remover/",
        )) {
          const shell = await inspectPage(page, path);
          assert.equal(
            fingerprint(shell),
            result.inner,
            "Changed navigation or brand at " + path,
          );
        }
        assert.deepEqual(
          errors,
          [],
          "Browser or asset error on " +
            engine +
            ": " +
            errors.slice(0, 3).join(", "),
        );
      } finally {
        await browser.close();
      }
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
  return report;
}
