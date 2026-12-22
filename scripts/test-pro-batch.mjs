import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { unzipSync } from "fflate";
import sharp from "sharp";
import { launch } from "./browser.mjs";
import { serve } from "./local-site.mjs";
import { fixture, servePaymentFixture } from "./pro-payment-fixture.mjs";
import { events } from "../backend/conversion.mjs";

const live = process.env.PRO_LIVE === "1";
const paid = process.env.PRO_CHECKOUT === "1";
const multiQueue = process.env.PRO_MULTI_QUEUE === "1";
const isolated = paid || process.env.PRO_ISOLATED === "1";
const payments = paid ? fixture() : null;
if (payments) payments.enableFirstMonth();
const screenshotDir = process.env.PRO_EVIDENCE;
if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
const local = live ? null : await serve();
const paymentSite = paid ? await servePaymentFixture(payments, local.baseURL) : null;
const origin = paid ? paymentSite.baseURL : isolated ? local.baseURL : "https://watermarkremovernow.com";
const clean = await sharp({
  create: { width: 320, height: 240, channels: 3, background: "#1760a1" },
}).png().toBuffer();
const date = Buffer.from('<svg width="320" height="240"><text x="211" y="218" fill="white" font-size="15" font-family="monospace">08.16.2024</text></svg>');
const marked = await sharp(clean).composite([{ input: date }]).png().toBuffer();
const logo = await sharp({
  create: { width: 40, height: 25, channels: 4, background: "#fc3188" },
}).png().toBuffer();
const files = (n) => Array.from({ length: n }, (_, i) => ({
  name: `synthetic-private-${i}.png`, mimeType: "image/png", buffer: marked,
}));
const bad = { name: "broken.png", mimeType: "image/png", buffer: Buffer.from("not a PNG") };
const button = (p, name) => p.getByRole("button", { name, exact: true });
const capture = async (p, label) => {
  if (screenshotDir) await p.screenshot({ path: `${screenshotDir}/${label}.png` });
};
const mask = JSON.stringify([{ kind: "rect", size: 0.01, points: [[0.64, 0.83], [0.97, 0.94]] }]);

const db = new DatabaseSync(":memory:");
db.exec(await readFile("migrations/0002_conversion.sql", "utf8"));
const DB = {
  prepare(query) {
    const stmt = db.prepare(query);
    return { bind(...values) { this.values = values; return this; }, async run() { return { meta: stmt.run(...this.values) }; } };
  },
  async batch(statements) {
    for (const statement of statements) await statement.run();
  },
};
const env = { DB, SHIPSITE_ENVIRONMENT: "production", NEXT_PUBLIC_SITE_URL: origin };
let ip = 0;
async function context(browser, config) {
  const ctx = await browser.newContext({ ...config, acceptDownloads: true, reducedMotion: "reduce", ignoreHTTPSErrors: paid });
  const instance = ++ip;
  const requests = [];
  const errors = [];
  await ctx.route("**/*", async (r) => {
    const request = r.request();
    const url = new URL(request.url());
    if (url.protocol === "blob:") return r.continue();
    if (paid && url.origin === "https://checkout.waffo.ai") {
      assert.equal(url.searchParams.get("test"), "true");
      return r.fulfill({ contentType: "text/html", body: `<title>Isolated fixture checkout</title><p>Simulated checkout</p><a href="${origin}/pricing/?pro=return#pro">Done</a>` });
    }
    if (url.origin !== origin) return r.abort();
    if (paid) return r.continue();
    if (request.method() !== "GET" && request.method() !== "HEAD") {
      assert.equal(url.pathname, "/api/_site/events");
      const data = request.postDataJSON();
      assert.equal(data.props.probe, 1);
      assert.doesNotMatch(JSON.stringify(data), /synthetic-private|broken\.png|base64|data:image|checkout/);
      requests.push(data);
      if (!live) {
        const sanitizedRequest = new Request(request.url(), {
          method: "POST", headers: { origin, "Content-Type": "application/json", "cf-connecting-ip": `local-${instance}` },
          body: JSON.stringify(data),
        });
        const retry = data.name === "pro_offer_seen" ? sanitizedRequest.clone() : null;
        const response = await events(sanitizedRequest, env);
        assert.equal(response.status, 201);
        if (retry) assert.equal((await events(retry, env)).status, 201);
        return r.fulfill({ status: response.status, contentType: "application/json", body: await response.text() });
      }
      const response = await r.fetch({ timeout: 90000 });
      assert.equal(response.status(), 201, `Live event ${data.name}`);
      return r.fulfill({ response });
    }
    if (live || (isolated && !paid)) return r.continue();
    const response = await r.fetch({ url: local.baseURL + url.pathname + url.search });
    return r.fulfill({ response });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(live ? 90000 : 16000);
  page.on("pageerror", (error) => errors.push(error.message));
  const start = async (path = "/remove-date-stamp/", extra = "") => {
    await page.goto(origin + path + "?qa_probe=1" + extra, { waitUntil: live ? "commit" : "domcontentloaded" });
  };
  return { ctx, page, requests, errors, start };
}

async function download(p, name) {
  const done = p.waitForEvent("download");
  await button(p, name).click();
  return readFile(await (await done).path());
}
async function dimensions(image) {
  const { width, height } = await sharp(image).metadata();
  assert.deepEqual([width, height], [320, 240]);
}
async function freeFlow(browser, config, tag, extra) {
  const { ctx, page: p, requests, errors, start } = await context(browser, config);
  try {
    await start();
    await p.locator("#photo").setInputFiles(files(13));
    await p.getByText("13 photos selected · 2 free batches · 1 waiting", { exact: true }).waitFor();
    const offer = p.getByRole("dialog", { name: "Your batch options" });
    await offer.getByRole("heading", { name: "13 photos selected" }).waitFor();
    await capture(p, tag + "-offer");
    await button(p, "Continue free in batches").click();
    await button(p, "Remove").waitFor();
    await capture(p, tag + "-queue");
    await button(p, "Apply to batch").click();
    await button(p, "Repair 12 photos").click();
    const zip = unzipSync(await download(p, "Download ZIP (12)"));
    assert.equal(Object.keys(zip).length, 12);
    await Promise.all(Object.values(zip).map(dimensions));
    await button(p, "Open next free batch").click();
    await offer.waitFor({ state: "hidden" });
    await button(p, "Preview replacement logo").click();
    await p.getByRole("checkbox").check();
    await p.locator('dialog input[type="file"]').setInputFiles({ name: "mylogo.png", mimeType: "image/png", buffer: logo });
    await p.getByAltText("New logo").waitFor();
    await button(p, "Change logo").waitFor();
    await p.getByRole("status").filter({ hasText: "Logo ready" }).waitFor();
    assert.equal(await p.locator('dialog input[type="file"]').isVisible(), false);
    await p.getByRole("slider", { name: /Opacity/ }).fill("60");
    await capture(p, tag + "-logo");
    await button(p, "Remove new logo").click();
    assert.equal(await p.getByAltText("New logo").count(), 0);
    await button(p, "Replace logos in batches").click();
    await p.getByText("Pro checkout is unavailable right now.", { exact: false }).waitFor();
    await button(p, "Close").click();
    await dimensions(await download(p, "Download"));
    await p.getByRole("banner").getByRole("link", { name: "Pricing" }).click();
    await p.getByRole("heading", { name: "Photo editor pricing" }).waitFor();
    await capture(p, tag + "-pricing");
    await p.getByText("Pro checkout is unavailable right now.", { exact: false }).waitFor();
    await start();
    await p.locator("#photo").setInputFiles([files(1)[0]]);
    await button(p, "Preview replacement logo").waitFor();
    if (extra) {
      await start("/", "#demo=van");
      await p.locator("[data-repair]").waitFor();
      assert.ok(requests.some((event) => event.name === "selection_size" && event.props.audience === "sample"));
      for (const n of [1, 12, 80, 100, 101]) {
        await start();
        await p.locator("#photo").setInputFiles(files(n));
        if (n > 12) {
          await offer.getByRole("heading", { name: `${n} photos selected` }).waitFor();
          assert.match(await offer.innerText(), new RegExp(`${Math.ceil(n / 100)} queue${n > 100 ? "s" : ""}`));
          await capture(p, tag + `-${n}-offer`);
          await p.keyboard.press("Escape");
          await offer.waitFor({ state: "hidden" });
          for (let left = n - 12; left > 0; left -= 12) {
            await p.getByText(`${n} photos selected · ${Math.ceil(n / 12)} free batches · ${left} waiting`, { exact: true }).waitFor();
            await button(p, "Open next free batch").click();
            await offer.waitFor({ state: "hidden" });
          }
          await p.getByText(`${n} photos selected · ${Math.ceil(n / 12)} free batches`, { exact: true }).waitFor();
        } else {
          await p.locator("[data-repair]").waitFor();
          assert.equal(await offer.count(), 0);
        }
      }
      await start();
      await p.locator("#photo").setInputFiles(files(12));
      await p.getByRole("button", { name: /Add photos/ }).waitFor();
      const chooser = p.waitForEvent("filechooser");
      await p.getByRole("button", { name: /Add photos/ }).click();
      await (await chooser).setFiles(files(1));
      await offer.waitFor();
      const pricingPopup = p.waitForEvent("popup");
      await offer.getByRole("link", { name: /Compare plans/ }).click();
      const plans = await pricingPopup;
      await plans.getByRole("heading", { name: "Photo editor pricing" }).waitFor();
      await plans.close();
      await offer.getByRole("button", { name: "Close" }).click();
      assert.equal(await offer.count(), 0);
      await p.locator("#photo").setInputFiles(files(1));
      await p.getByText("14 photos selected · 2 free batches · 2 waiting", { exact: true }).waitFor();
      assert.equal(await offer.count(), 0);
      await start();
      await p.locator("#photo").setInputFiles(files(1));
      await button(p, "Preview replacement logo").waitFor();
      await p.evaluate((encoded) => {
        const bytes = Uint8Array.from(atob(encoded), (v) => v.charCodeAt(0));
        const transfer = new DataTransfer();
        for (let i = 0; i < 12; i++) transfer.items.add(new File([bytes], `demo-${i}.png`, { type: "image/png" }));
        window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, cancelable: true }));
      }, marked.toString("base64"));
      await offer.getByRole("heading", { name: "13 photos selected" }).waitFor();
      await start();
      await p.locator("#photo").setInputFiles([...files(12), bad]);
      await p.locator("[data-repair]").waitFor();
      assert.equal(await offer.count(), 0);
      await start("/privacy/");
      await button(p, "Turn off session replay").click();
      const before = requests.filter((e) => e.name === "selection_size").length;
      await start();
      await p.locator("#photo").setInputFiles(files(1));
      await button(p, "Preview replacement logo").waitFor();
      assert.equal(requests.filter((e) => e.name === "selection_size").length, before);
    }
    const names = requests.map(({ name }) => name);
    for (const event of ["selection_size", "free_second_batch", "repeat_editor", "logo_preview", "pro_offer_seen", "pro_continue_free", "study_export"])
      assert.ok(names.includes(event), `${tag}: ${event}`);
    assert.equal(requests.filter((e) => e.name === "pro_offer_seen" && e.props.source === "over_limit").length, 1);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ tag, zipImages: Object.keys(zip).length, requests: requests.length, errors }));
  } finally { await ctx.close(); }
}

async function advancedFlow(browser, config, tag, count) {
  const { ctx, page: p, requests, errors, start } = await context(browser, config);
  let folder;
  try {
    await ctx.addInitScript((selection) => localStorage.setItem("wmrn.selection.v1", selection), mask);
    const logoEntry = paid && ["desktop", "iphone-toolbar"].includes(tag);
    await start(logoEntry ? "/remove-date-stamp/" : "/", "&advanced_batch=1");
    if (paid) {
      await p.locator("#photo").setInputFiles(files(13));
      const queue = p.getByText("13 photos selected · 2 free batches · 1 waiting", { exact: true });
      await queue.waitFor();
      await p.getByRole("dialog", { name: "Your batch options" }).waitFor();
      if (logoEntry) {
        await button(p, "Continue free in batches").click();
        await button(p, "Apply to batch").click();
        await button(p, "Repair 12 photos").click();
        await button(p, "Preview replacement logo").click();
        await p.getByRole("checkbox", { name: /permission/ }).check();
        await p.locator('dialog input[type="file"]').setInputFiles({ name: "mylogo.png", mimeType: "image/png", buffer: logo });
        await p.getByAltText("New logo").waitFor();
        await p.getByRole("slider", { name: /Opacity/ }).fill("60");
        await button(p, "Replace logos in batches").click();
      }
      const month = p.getByRole("radio", { name: /30 days/ });
      await month.waitFor();
      assert(await month.isChecked());
      await p.getByRole("radio", { name: /7 days/ }).check();
      await button(p, "Get 7 days for $4.99 USD").click();
      const link = p.getByRole("link", { name: "Continue to Waffo checkout" });
      await link.waitFor();
      await capture(p, tag + "-checkout");
      const popup = p.waitForEvent("popup");
      await link.click();
      const cashier = await popup;
      await cashier.getByText("Simulated checkout").waitFor();
      const ref = [...payments.orders.keys()].at(-1);
      const receipt = `sandbox-${tag}@example.test`;
      payments.orders.get(ref).emailOverride = receipt;
      assert.equal((await payments.send(payments.payment(ref))).status, 200);
      await cashier.getByRole("link", { name: "Done" }).click();
      await cashier.getByText("Payment confirmed.", { exact: false }).waitFor();
      await cashier.close();
      await button(p, "Check payment status").click();
      await p.getByText("7 days remaining.", { exact: true }).waitFor();
      await capture(p, tag + "-active");
      const mirror = await context(browser, config);
      try {
        const second = mirror.page;
        await mirror.start("/pricing/");
        await second.getByRole("link", { name: "Restore Pro", exact: true }).first().click();
        await capture(second, tag + "-restore-email");
        await second.getByLabel("Payment email").fill(receipt);
        await button(second, "Send email code").click();
        await second.getByLabel("8-digit email code").waitFor();
        await capture(second, tag + "-restore-code");
        const digits = payments.emails.get(receipt);
        await second.getByLabel("8-digit email code").fill(`${digits.slice(0, 4)} ${digits.slice(4)}`);
        await button(second, "Restore Pro").click();
        await second.getByText("Pro restored.", { exact: false }).waitFor();
        assert.equal(await second.locator(".pro-checkout strong").last().textContent(),
          await p.locator(".pro-checkout strong").last().textContent());
        await capture(second, tag + "-restore-confirmed");
      } finally { await mirror.ctx.close(); }
      await button(p, logoEntry ? "Continue free" : "Continue free in batches").click();
      if (logoEntry) {
        await p.getByAltText("New logo").waitFor();
        await button(p, "Back to result").click();
      }
      await queue.waitFor();
      await p.reload();
      await queue.waitFor();
      if (logoEntry) {
        const restored = unzipSync(await download(p, "Download ZIP (12)"));
        assert.equal(Object.keys(restored).length, 12);
        await Promise.all(Object.values(restored).map(dimensions));
        await button(p, "Preview replacement logo").click();
        await p.getByAltText("New logo").waitFor();
        assert.equal(await p.getByRole("slider", { name: /Opacity/ }).inputValue(), "60");
        await button(p, "Back to result").click();
      }
    }
    const enter = async () => {
      if (paid) {
        await button(p, "Pro batch and pass").click();
        await button(p, "Open Pro batch workspace").click();
      } else await button(p, "Open local batch test").click();
      await p.getByRole("checkbox", { name: /permission/ }).check();
    };
    await enter();
    if (paid) {
      await button(p, "Use 13 editor photos").click();
      await button(p, "Start with 13 photos").waitFor();
    }
    await p.getByRole("dialog").getByLabel("Choose photos", { exact: true }).setInputFiles(files(101));
    await p.getByRole("status").filter({ hasText: "Choose at most 100" }).waitFor();
    const input = files(count);
    input[0] = bad;
    if (tag === "desktop") {
      folder = await mkdtemp(join(tmpdir(), "wmrn-test-"));
      await Promise.all(input.map(({ name, buffer }) => writeFile(join(folder, name), buffer)));
      await writeFile(join(folder, "ignored.txt"), "folder picker should skip this");
      await p.getByLabel("Choose a folder", { exact: true }).setInputFiles(folder);
    } else await p.getByRole("dialog").getByLabel("Choose photos", { exact: true }).setInputFiles(input);
    await button(p, `Start with ${count} photos`).click();
    await p.getByText("Local files saved.", { exact: true }).waitFor();
    await p.getByLabel("Name a template").fill("Bottom right");
    await button(p, "Keep editor selection as template").click();
    await p.getByLabel("Selection template").selectOption("");
    await p.getByLabel("Name a template").fill("Second template");
    await button(p, "Keep editor selection as template").click();
    const prepare = p.getByRole("button", { name: /^Process next / });
    await p.route("**/repair.worker.mjs", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 650));
      await route.continue();
    }, { times: 1 });
    await prepare.click();
    await button(p, "Pause").click();
    await p.getByText("Paused. Completed photos are saved here.", { exact: true }).waitFor();
    await p.reload();
    await enter();
    await prepare.click();
    await p.getByText("Group checkpoint saved.", { exact: true }).waitFor();
    for (let i = 0; i < Math.ceil(count / 3) && await prepare.isVisible(); i++) {
      await prepare.click();
      await p.getByText("Group checkpoint saved.", { exact: true }).waitFor();
    }
    await p.getByLabel("Show photos").selectOption("review");
    const broken = p.getByRole("button", { name: /^\d+\. broken\.png/ });
    const brokenIndex = Number((await broken.textContent()).split(".")[0]);
    await broken.click();
    await button(p, `Retry photo ${brokenIndex}`).click();
    await p.getByText("Group checkpoint saved.", { exact: true }).waitFor();
    await p.getByLabel("Replace failed input").setInputFiles(files(1)[0]);
    await p.getByLabel("Show photos").selectOption("all");
    await prepare.click();
    await p.getByText("Group checkpoint saved.", { exact: true }).waitFor();
    await p.getByText(new RegExp(`${count} photos · 0 waiting · ${count} to check`)).waitFor();
    for (let i = 1; i <= Math.min(3, count); i++) {
      await p.getByRole("button", { name: new RegExp(`^${i}\\. `) }).click();
      await button(p, "Approve repair").click();
    }
    const chooser = p.waitForEvent("filechooser");
    await button(p, "Choose a logo image").click();
    await (await chooser).setFiles({ name: "logo.png", mimeType: "image/png", buffer: logo });
    await p.getByAltText("New logo").waitFor();
    await p.getByRole("checkbox", { name: /I checked/ }).check();
    await p.getByRole("button", { name: /^Add logo to next/ }).click();
    const zip = unzipSync(await download(p, "Group 1 logo ZIP"));
    assert.equal(Object.keys(zip).length, 3);
    await Promise.all(Object.values(zip).map(dimensions));
    const { data } = await sharp(Object.values(zip)[0]).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const offset = (219 * 320 + 286) * 3;
    assert.deepEqual([...data.subarray(offset, offset + 3)], [252, 49, 136]);
    await capture(p, tag + "-local-advanced");
    await button(p, "Undo replacement logos").click();
    await button(p, "Group 1 logo ZIP").waitFor({ state: "hidden" });
    assert.equal(requests.length, 0);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ tag, processed: count, logoZipImages: Object.keys(zip).length, errors }));
  } catch (error) {
    await capture(p, tag + "-advanced-error");
    console.error((await p.getByRole("dialog").innerText().catch(() => "")).slice(0, 2400));
    throw error;
  } finally {
    await ctx.close();
    if (folder) await rm(folder, { recursive: true });
  }
}

async function multiQueueFlow(browser, config, tag) {
  assert(paid, "The multi-queue test needs the isolated payment fixture");
  const { ctx, page: p, errors, start } = await context(browser, config);
  const sample = async (number) => {
    const color = { r: number % 256, g: Math.floor(number / 256), b: 190 };
    const marker = await sharp({ create: { width: 5, height: 5, channels: 3, background: color } }).png().toBuffer();
    const buffer = await sharp(marked).composite([{ input: marker, top: 2, left: 2 }]).png().toBuffer();
    return { name: `synthetic-private-queue-${String(number).padStart(3, "0")}.png`, mimeType: "image/png", buffer };
  };
  try {
    const samples = await Promise.all(Array.from({ length: 351 }, (_, i) => sample(i + 1)));
    await ctx.addInitScript((selection) => localStorage.setItem("wmrn.selection.v1", selection), mask);
    await start("/");
    await p.locator("#photo").setInputFiles(samples.slice(0, 250));
    const offer = p.getByRole("dialog", { name: "Your batch options" });
    await offer.getByRole("heading", { name: "250 photos selected" }).waitFor();
    assert.match(await offer.innerText(), /21 batches/);
    assert.match(await offer.innerText(), /3 queues/);
    await capture(p, tag + "-250-offer");
    const checkoutsBefore = payments.checkoutCount;
    const week = p.getByRole("radio", { name: /7 days/ });
    await week.check();
    await button(p, "Get 7 days for $4.99 USD").click();
    await p.getByRole("link", { name: "Continue to Waffo checkout" }).waitFor();
    const ref = [...payments.orders.keys()].at(-1);
    assert.equal((await payments.send(payments.payment(ref))).status, 200);
    await button(p, "Check payment status").click();
    await button(p, "Open Pro batch workspace").click();
    const workspace = p.getByRole("dialog", { name: "Pro batch workspace" });
    const expiry = await workspace.getByText(/^Pass ends /).innerText();
    await workspace.getByRole("checkbox", { name: /permission/ }).check();

    const exported = new Set();
    const queues = [[1, 100], [101, 200], [201, 250], [251, 350], [351, 351]];
    for (const [first, last] of queues) {
      const count = last - first + 1;
      if (first <= 250) await button(p, `Use editor photos ${first}–${last}`).click();
      else await workspace.getByLabel("Choose photos", { exact: true }).setInputFiles(samples.slice(first - 1, last));
      await button(p, `Start with ${count} photos`).click();
      await workspace.getByText("Local files saved.", { exact: true }).waitFor();
      if (first === 1) {
        await workspace.getByLabel("Name a template").fill("Corner date");
        await button(p, "Keep editor selection as template").click();
      }
      const prepare = workspace.getByRole("button", { name: /^Process next / });
      while (await prepare.isVisible()) {
        await prepare.click();
        await workspace.getByText("Group checkpoint saved.", { exact: true }).waitFor();
      }
      await workspace.getByLabel("Show photos").selectOption("review");
      const flagged = workspace.locator(".advanced-list button");
      while (await flagged.count()) {
        await flagged.first().click();
        await button(p, "Approve repair").click();
        await workspace.getByRole("button", { name: "Approve repair", exact: true }).waitFor({ state: "hidden" });
      }
      await workspace.getByText(`${count} photos · 0 waiting · 0 to check · ${count} ready`, { exact: true }).waitFor();
      const archives = await workspace.getByRole("button", { name: /^Group \d+ repair ZIP/ }).allTextContents();
      assert(archives.length > 0);
      const queueExports = new Set();
      for (const name of archives.map((name) => name.trim())) {
        const zip = unzipSync(await download(p, name));
        for (const [entry, image] of Object.entries(zip)) {
          const number = Number(/synthetic-private-queue-(\d+)-clean\.png$/i.exec(entry)?.[1]);
          assert(number >= first && number <= last && !exported.has(number), `Unexpected or duplicate ZIP entry: ${entry}`);
          await dimensions(image);
          const marker = await sharp(image).extract({ left: 3, top: 3, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
          assert.deepEqual([...marker], [number % 256, Math.floor(number / 256), 190]);
          queueExports.add(number);
          exported.add(number);
        }
      }
      assert.equal(queueExports.size, count);
      assert.equal(await workspace.getByText(/^Pass ends /).innerText(), expiry);
      if (first === 201 || first === 351) await capture(p, `${tag}-${last}-queue-export`);
      p.once("dialog", (dialog) => void dialog.accept());
      await button(p, "Clear local job").click();
      await button(p, "Clear local job").waitFor({ state: "hidden" });
      console.log(JSON.stringify({ tag, first, last, exported: queueExports.size, archives: archives.length }));
    }
    assert.equal(exported.size, samples.length);
    assert.equal(payments.checkoutCount, checkoutsBefore + 1);
    const [order] = payments.database.prepare("SELECT state, expires_at-paid_at AS duration FROM pro_orders WHERE id=?").all(ref);
    assert.deepEqual({ ...order }, { state: "paid", duration: 168 * 3600000 });
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ tag, exported: exported.size, checkoutCount: 1, validityHours: 168, errors }));
  } catch (error) {
    await capture(p, tag + "-multi-queue-error");
    throw error;
  } finally { await ctx.close(); }
}

const targets = [
  ["chromium", "desktop", { viewport: { width: 1440, height: 900 } }],
  ["webkit", "iphone", { isMobile: true, hasTouch: true, deviceScaleFactor: 3, viewport: { width: 402, height: 874 } }],
  ["webkit", "iphone-toolbar", { isMobile: true, hasTouch: true, deviceScaleFactor: 3, viewport: { width: 402, height: 681 } }],
  ["webkit", "iphone-max", { isMobile: true, hasTouch: true, deviceScaleFactor: 3, viewport: { width: 440, height: 956 } }],
  ["webkit", "iphone-max-toolbar", { isMobile: true, hasTouch: true, deviceScaleFactor: 3, viewport: { width: 440, height: 763 } }],
  ["chromium", "android", { isMobile: true, hasTouch: true, deviceScaleFactor: 2.625, viewport: { width: 412, height: 915 } }],
  ["chromium", "android-toolbar", { isMobile: true, hasTouch: true, deviceScaleFactor: 2.625, viewport: { width: 412, height: 795 } }],
  ["chromium", "android-large", { isMobile: true, hasTouch: true, deviceScaleFactor: 2.625, viewport: { width: 448, height: 998 } }],
  ["chromium", "android-large-toolbar", { isMobile: true, hasTouch: true, deviceScaleFactor: 2.625, viewport: { width: 448, height: 878 } }],
];
try {
  const chosen = process.env.PRO_TARGETS?.split(",") || (isolated ? ["desktop", "iphone-toolbar", "android-toolbar"] : targets.map(([, tag]) => tag));
  for (const [engine, tag, config] of targets.filter(([, tag]) => chosen.includes(tag))) {
    const browser = await launch(engine);
    try {
      if (multiQueue) await multiQueueFlow(browser, config, tag);
      else if (isolated) await advancedFlow(browser, config, tag, tag === "desktop" ? 100 : 80);
      else await freeFlow(browser, config, tag, !live && tag === "desktop");
    } finally { await browser.close(); }
  }
  if (!isolated && !live) {
    const repeated = db.prepare("SELECT name, json_extract(props, '$.source') AS source, COUNT(*) AS n FROM shipsite_events WHERE name='pro_offer_seen' GROUP BY 1,2").all();
    assert.ok(repeated.every((row) => row.n === chosen.length), JSON.stringify(repeated));
    db.prepare("INSERT INTO shipsite_events VALUES(?,?,?,?,?,'',?)")
      .run("old-probe", "export", "/", "{}", "2026-12-21T06:46:00Z", "prj_3f73311c-626");
    const rows = db.prepare(await readFile("ops/pro-intent.sql", "utf8")).all();
    assert.ok(rows.some((row) => row.name === "pro_continue_free" && row.audience === "internal"));
    assert.equal(rows.filter((row) => row.audience !== "internal").length, 0);
    console.log(JSON.stringify({ rollup: rows }));
  }
} finally {
  db.close();
  local?.server.close();
  paymentSite?.server.close();
  payments?.close();
}
