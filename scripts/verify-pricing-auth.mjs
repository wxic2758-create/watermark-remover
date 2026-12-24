import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { launch } from "./browser.mjs";
import { startLocalProPreview } from "./preview-pro-local.mjs";

const outDir = resolve(process.env.REVIEW_OUT_DIR || "tmp-visual-review");
const shotsDir = join(outDir, "screenshots");
await mkdir(shotsDir, { recursive: true });

const preview = await startLocalProPreview(0);
const base = preview.baseURL;

const markedPhoto = await sharp({
  create: { width: 320, height: 240, channels: 3, background: "#1b5d99" },
})
  .composite([{ input: Buffer.from('<svg width="320" height="240"><text x="200" y="218" fill="white" font-size="16" font-family="monospace">12.23.2026</text></svg>') }])
  .png()
  .toBuffer();
const batch13 = Array.from({ length: 13 }, (_, i) => ({
  name: `photo-${i + 1}.png`,
  mimeType: "image/png",
  buffer: markedPhoto,
}));

const deviceProfiles = [
  { id: "desktop", label: "Desktop", engine: "chromium", envLabel: "Playwright Chromium (Desktop)", full: { width: 1440, height: 900 }, toolbar: null, isMobile: false, dpr: 1 },
  { id: "iphone16pro", label: "iPhone 16 Pro", engine: "webkit", envLabel: "Playwright WebKit (iOS Mobile Emulation)", full: { width: 402, height: 874 }, toolbar: { width: 402, height: 712 }, isMobile: true, dpr: 3 },
  { id: "iphone16promax", label: "iPhone 16 Pro Max", engine: "webkit", envLabel: "Playwright WebKit (iOS Mobile Emulation)", full: { width: 440, height: 956 }, toolbar: { width: 440, height: 794 }, isMobile: true, dpr: 3 },
  { id: "pixel9", label: "Pixel 9", engine: "chromium", envLabel: "Playwright Chromium (Android Mobile Emulation)", full: { width: 412, height: 915 }, toolbar: { width: 412, height: 779 }, isMobile: true, dpr: 2.625 },
  { id: "s24ultra", label: "Galaxy S24 Ultra", engine: "chromium", envLabel: "Playwright Chromium (Android Mobile Emulation)", full: { width: 448, height: 998 }, toolbar: { width: 448, height: 862 }, isMobile: true, dpr: 2.625 },
];

const reportCards = [];
const flowResults = [];

async function checkZeroOverflow(page, label) {
  const overflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));
  assert.equal(overflow, 0, `${label}: horizontal overflow ${overflow}px`);
  return overflow;
}

async function shot(page, fileName, meta) {
  const fullPath = join(shotsDir, fileName);
  const buf = await page.screenshot({ path: fullPath, fullPage: Boolean(meta.fullPage) });
  reportCards.push({ fileName, dataUri: `data:image/png;base64,${buf.toString("base64")}`, ...meta });
}

try {
  const browsers = {
    chromium: await launch("chromium"),
    webkit: await launch("webkit"),
  };
  try {
    // 1. Multi-viewport pricing page & UpgradeModal visual + overflow checks
    for (const dev of deviceProfiles) {
      const browser = browsers[dev.engine];
      const ctxOpts = {
        viewport: dev.full,
        deviceScaleFactor: dev.dpr,
        isMobile: dev.isMobile,
        hasTouch: dev.isMobile,
        reducedMotion: "reduce",
      };
      const ctx = await browser.newContext(ctxOpts);
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

      // A) Pricing page (full viewport)
      await page.goto(`${base}/pricing/`, { waitUntil: "networkidle" });
      await page.locator("#plan-year").getByText("$5.00").waitFor();
      await page.locator("#plan-year").getByText("$59.99 USD").waitFor();
      await page.locator(".acct-signin").waitFor();
      const ovFull = await checkZeroOverflow(page, `${dev.id}-pricing-full`);
      await shot(page, `${dev.id}-pricing-full.png`, {
        section: "Pricing Page (/pricing/)",
        title: `${dev.label} · Full Viewport`,
        viewport: `${dev.full.width}×${dev.full.height}`,
        usable: dev.toolbar ? `${dev.toolbar.width}×${dev.toolbar.height} (toolbar usable)` : "Desktop full",
        env: dev.envLabel,
        overflow: ovFull,
        fullPage: dev.id === "desktop",
      });

      // B) Pricing page (toolbar usable height on phones)
      if (dev.toolbar) {
        await page.setViewportSize(dev.toolbar);
        const ovBar = await checkZeroOverflow(page, `${dev.id}-pricing-toolbar`);
        const brandTruncated = await page.locator(".header-inner .brand span").evaluate((el) => el.scrollWidth > el.clientWidth + 1);
        assert.equal(brandTruncated, false, `${dev.id}: header brand truncated on narrow mobile`);
        const ctaBox = await page.locator("#plan-month .plan-action").boundingBox();
        assert(ctaBox && ctaBox.y + ctaBox.height <= dev.toolbar.height,
          `${dev.id}: primary CTA bottom (${ctaBox ? Math.round(ctaBox.y + ctaBox.height) : "none"}px) exceeds toolbar usable height (${dev.toolbar.height}px)`);
        await shot(page, `${dev.id}-pricing-toolbar.png`, {
          section: "Pricing Page (/pricing/)",
          title: `${dev.label} · Toolbar Usable Height`,
          viewport: `${dev.full.width}×${dev.full.height} full`,
          usable: `${dev.toolbar.width}×${dev.toolbar.height} toolbar usable`,
          env: dev.envLabel,
          overflow: ovBar,
          fullPage: false,
        });
      }

      // C) Editor UpgradeModal (>12 photos uploaded) at toolbar usable height (or desktop)
      if (dev.toolbar) await page.setViewportSize(dev.toolbar);
      await page.goto(`${base}/`, { waitUntil: "networkidle" });
      await page.locator("#photo").setInputFiles(batch13);
      const dialog = page.getByRole("dialog", { name: "Your batch options" });
      await dialog.waitFor();
      await dialog.getByText("$5.00").waitFor();
      const ovModal = await checkZeroOverflow(page, `${dev.id}-upgrade-modal`);
      await shot(page, `${dev.id}-upgrade-modal.png`, {
        section: "Editor Upgrade Modal",
        title: `${dev.label} · Upgrade Modal (${dev.toolbar ? "Toolbar Usable" : "Desktop"})`,
        viewport: `${dev.full.width}×${dev.full.height} full`,
        usable: dev.toolbar ? `${dev.toolbar.width}×${dev.toolbar.height} toolbar usable` : "1440×900 desktop",
        env: dev.envLabel,
        overflow: ovModal,
        fullPage: false,
      });

      // D) Dismiss modal once -> verify $7.99 First-Purchase Offer modal on Desktop & iPhone 16 Pro
      if (dev.id === "desktop" || dev.id === "iphone16pro") {
        await dialog.getByRole("button", { name: "Close" }).click();
        const firstModal = page.getByRole("dialog", { name: "First-purchase offer" });
        await firstModal.waitFor({ state: "visible" });
        await firstModal.getByRole("button", { name: /\$7\.99/ }).waitFor({ state: "visible" });
        await page.waitForTimeout(180);
        const ovFirst = await checkZeroOverflow(page, `${dev.id}-first-month-modal`);
        await shot(page, `${dev.id}-first-month-modal.png`, {
          section: "First-Purchase 20% Off Modal ($7.99)",
          title: `${dev.label} · Exit-Intent $7.99 Offer`,
          viewport: `${dev.full.width}×${dev.full.height} full`,
          usable: dev.toolbar ? `${dev.toolbar.width}×${dev.toolbar.height} toolbar usable` : "1440×900 desktop",
          env: dev.envLabel,
          overflow: ovFirst,
          fullPage: false,
        });
      }

      assert.deepEqual(errors, [], `${dev.id} runtime errors: ${errors.join("; ")}`);
      await ctx.close();
    }

    // 2. End-to-End Flow A: Signed-out user clicks 365-day Pro ($59.99) -> Google Sign-In -> Auto-redirects straight to Sandbox Waffo Checkout (NO second buy click!)
    {
      const ctx = await browsers.chromium.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
      const page = await ctx.newPage();
      await page.goto(`${base}/pricing/`, { waitUntil: "networkidle" });
      await page.locator("#plan-year").getByRole("button", { name: /Get 365-day Pro/ }).click();
      // Landed on local Google Sign-In picker
      await page.getByRole("heading", { name: "Choose a Google account" }).waitFor();
      await shot(page, "flow-google-signin-picker.png", {
        section: "1-Click Google Sign-In → Auto-Checkout",
        title: "Desktop · Google Account Picker (Local Preview Simulator)",
        viewport: "1440×900",
        usable: "1440×900 desktop",
        env: "Playwright Chromium (Desktop)",
        overflow: await checkZeroOverflow(page, "google-picker"),
      });
      // Click Alex Rivera (new buyer) -> MUST auto-redirect directly to Waffo Sandbox Checkout with $59.99 & pre-filled email!
      await page.getByRole("button", { name: /Alex Rivera/ }).click();
      await page.waitForURL(/\/sandbox-waffo\/checkout\/cs_/);
      await page.getByText("$59.99").first().waitFor();
      await page.getByText("alex.designer@gmail.com").first().waitFor();
      const emailInputVal = await page.locator("#buyer-email").inputValue();
      assert.equal(emailInputVal, "alex.designer@gmail.com");
      await shot(page, "flow-waffo-sandbox-365d.png", {
        section: "Sandbox Waffo Checkout & Quote Verification",
        title: "Desktop · 365-Day Pass ($59.99) with Pre-filled Google Email",
        viewport: "1440×900",
        usable: "1440×900 desktop",
        env: "Playwright Chromium (Desktop)",
        overflow: await checkZeroOverflow(page, "waffo-365d"),
      });
      // Complete sandbox payment -> lands back on /pricing/?pro=return#pro with Pro active & header showing Pro · 365d!
      await page.getByRole("button", { name: /Pay \$59\.99 USD/ }).click();
      await page.waitForURL(/\/pricing\/\?pro=return#pro/);
      await page.getByText("Payment confirmed.", { exact: false }).waitFor();
      await page.locator(".acct-trigger.is-pro").getByText("Pro · 365d").waitFor();
      await page.locator(".acct-trigger.is-pro").click();
      await page.locator(".acct-menu").waitFor();
      await shot(page, "flow-desktop-signed-in-pro-header.png", {
        section: "Signed-In Header & Cross-Device Pro Sync",
        title: "Desktop · Signed-In Pro Header Badge & Account Menu",
        viewport: "1440×900",
        usable: "1440×900 desktop",
        env: "Playwright Chromium (Desktop)",
        overflow: await checkZeroOverflow(page, "signed-in-header-desktop"),
      });
      flowResults.push("365-day ($59.99) signed-out -> Google Sign-In -> auto-checkout (1 click, zero extra button) + buyerEmail pre-filled + webhook activation PASSED");
      await ctx.close();
    }

    // 3. End-to-End Flow B: Verify 7-day ($4.99), 30-day ($9.99), and First-Purchase 30-day ($7.99) quotes with pre-filled Google email!
    for (const [label, email, urlPath, selector, expectedPrice] of [
      ["7-day ($4.99)", "buyer7d@gmail.com", "/pricing/", "#plan-week button", "4.99"],
      ["30-day ($9.99)", "buyer30d@gmail.com", "/pricing/", "#plan-month button", "9.99"],
      ["First-Purchase 30-day ($7.99)", "buyerfirst@gmail.com", "/pricing/?offer=first-month", "#plan-month button", "7.99"],
    ]) {
      const ctx = await browsers.chromium.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
      const page = await ctx.newPage();
      // Sign in directly first (already signed-in path: 1 click straight to Waffo Checkout!)
      await page.goto(`${base}/api/auth/google/start?returnTo=${encodeURIComponent(urlPath)}&sim_email=${encodeURIComponent(email)}&sim_name=Test+Buyer`, { waitUntil: "networkidle" });
      await page.locator(selector).click();
      await page.waitForURL(/\/sandbox-waffo\/checkout\/cs_/);
      await page.getByText(`$${expectedPrice}`).first().waitFor();
      assert.equal(await page.locator("#buyer-email").inputValue(), email);
      if (expectedPrice === "7.99") {
        await page.getByText("First-purchase promo applied").waitFor();
        await shot(page, "flow-waffo-sandbox-first799.png", {
          section: "Sandbox Waffo Checkout & Quote Verification",
          title: "Desktop · First-Purchase 30-Day ($7.99) 1-Click Checkout (No 8-Digit Code)",
          viewport: "1440×900",
          usable: "1440×900 desktop",
          env: "Playwright Chromium (Desktop)",
          overflow: await checkZeroOverflow(page, "waffo-799"),
        });
      }
      flowResults.push(`${label} already-signed-in 1-click checkout + buyerEmail=${email} pre-fill PASSED`);
      await ctx.close();
    }

    // 4. End-to-End Flow C: Cross-device sync on iPhone 16 Pro (402×712 toolbar usable) & Pixel 9 (412×779 toolbar usable) + legacy pre-Google order auto-sync!
    for (const [dev, simEmail, expectedBadge] of [
      [deviceProfiles[1], "pro.member@gmail.com", "Pro · 28d"],
      [deviceProfiles[3], "studio.team@gmail.com", "Pro · 350d"],
    ]) {
      const browser = browsers[dev.engine];
      const ctx = await browser.newContext({
        viewport: dev.toolbar,
        deviceScaleFactor: dev.dpr,
        isMobile: true,
        hasTouch: true,
        reducedMotion: "reduce",
      });
      const page = await ctx.newPage();
      await page.goto(`${base}/pricing/`, { waitUntil: "networkidle" });
      await page.locator(".acct-signin").click();
      await page.getByRole("heading", { name: "Choose a Google account" }).waitFor();
      await page.getByRole("button", { name: new RegExp(simEmail) }).click();
      await page.waitForURL(/\/pricing\//);
      await page.locator(".acct-trigger.is-pro").getByText(expectedBadge).waitFor();
      await page.locator(".pricing-account-bar.is-active").waitFor();
      const ov = await checkZeroOverflow(page, `${dev.id}-synced-pro`);
      await shot(page, `${dev.id}-signed-in-pro.png`, {
        section: "Signed-In Header & Cross-Device Pro Sync",
        title: `${dev.label} · Auto-Synced Pro (${simEmail})`,
        viewport: `${dev.full.width}×${dev.full.height} full`,
        usable: `${dev.toolbar.width}×${dev.toolbar.height} toolbar usable`,
        env: dev.envLabel,
        overflow: ov,
      });
      flowResults.push(`${dev.label} cross-device / legacy auto-sync (${simEmail} -> ${expectedBadge}, 0px overflow) PASSED`);
      await ctx.close();
    }

    // 5. Mobile Waffo Sandbox Checkout screenshot (iPhone 16 Pro 402×712 toolbar usable)
    {
      const dev = deviceProfiles[1];
      const ctx = await browsers.webkit.newContext({
        viewport: dev.toolbar,
        deviceScaleFactor: dev.dpr,
        isMobile: true,
        hasTouch: true,
        reducedMotion: "reduce",
      });
      const page = await ctx.newPage();
      await page.goto(`${base}/api/auth/google/start?returnTo=${encodeURIComponent("/pricing/")}&sim_email=mobile.buyer@gmail.com&sim_name=Mobile+Buyer`, { waitUntil: "networkidle" });
      await page.locator("#plan-month button").click();
      await page.waitForURL(/\/sandbox-waffo\/checkout\/cs_/);
      await page.getByText("$9.99").first().waitFor();
      assert.equal(await page.locator("#buyer-email").inputValue(), "mobile.buyer@gmail.com");
      await shot(page, "iphone16pro-waffo-sandbox-30d.png", {
        section: "Sandbox Waffo Checkout & Quote Verification",
        title: "iPhone 16 Pro · 30-Day Pass ($9.99) Pre-Filled Checkout",
        viewport: "402×874 full",
        usable: "402×712 toolbar usable",
        env: "Playwright WebKit (iOS Mobile Emulation)",
        overflow: await checkZeroOverflow(page, "iphone-waffo-30d"),
      });
      await ctx.close();
    }
  } finally {
    await browsers.chromium.close();
    await browsers.webkit.close();
  }

  // Generate clean visual review HTML
  const sections = [...new Set(reportCards.map((c) => c.section))];
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>WatermarkRemoverNow · Pricing, Google Sign-In & 1-Click Checkout Visual Review</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px clamp(16px, 4vw, 48px) 64px; background: #f7f5f0; color: #191917; font: 15px/1.55 -apple-system, BlinkMacSystemFont, "Inter", sans-serif; }
  header { max-width: 1320px; margin: 0 auto 32px; padding: 26px 30px; background: #fffdf9; border: 1px solid #dfd8cd; border-radius: 22px; }
  h1 { margin: 0 0 8px; font-size: 28px; letter-spacing: -.03em; }
  .summary { display: grid; gap: 6px; margin-top: 14px; padding-left: 20px; color: #3d3a35; }
  section { max-width: 1320px; margin: 0 auto 42px; }
  h2 { margin: 0 0 16px; font-size: 21px; letter-spacing: -.02em; border-bottom: 1px solid #e0d9ce; padding-bottom: 8px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 20px; align-items: start; }
  figure { margin: 0; background: #fff; border: 1px solid #dfd8cd; border-radius: 18px; overflow: hidden; box-shadow: 0 10px 26px -18px rgba(0,0,0,.18); }
  figcaption { padding: 14px 16px; background: #fbf9f5; border-bottom: 1px solid #eae3d8; display: grid; gap: 4px; }
  figcaption strong { font-size: 14.5px; }
  .meta { font-size: 12.5px; color: #57534c; display: flex; flex-wrap: wrap; gap: 6px 12px; }
  .ok { color: #155135; font-weight: 700; }
  figure img { display: block; width: 100%; height: auto; background: #fff; }
</style>
</head>
<body>
  <header>
    <h1>WatermarkRemoverNow · Pricing, Google Sign-In &amp; 1-Click Checkout Review</h1>
    <p style="margin:0;color:#57534c;">Captured locally against the production-built bundle + local Google Sign-In &amp; Waffo Sandbox simulators (zero production changes, zero real charges).</p>
    <ul class="summary">
      ${flowResults.map((line) => `<li>${line}</li>`).join("")}
    </ul>
  </header>
  ${sections.map((sec) => `
    <section>
      <h2>${sec}</h2>
      <div class="grid">
        ${reportCards.filter((c) => c.section === sec).map((c) => `
          <figure>
            <figcaption>
              <strong>${c.title}</strong>
              <div class="meta">
                <span>Full: ${c.viewport}</span>
                <span>Usable: ${c.usable}</span>
                <span>Env: ${c.env}</span>
                <span class="ok">Overflow: ${c.overflow}px</span>
              </div>
            </figcaption>
            <img src="${c.dataUri}" alt="${c.title}" />
          </figure>
        `).join("")}
      </div>
    </section>
  `).join("")}
</body>
</html>`;

  const reportPath = join(outDir, "pricing-auth-visual-review.html");
  await writeFile(reportPath, html);
  console.log(JSON.stringify({ ok: true, reportPath, screenshots: reportCards.length, flows: flowResults }, null, 2));
} finally {
  preview.close();
}
