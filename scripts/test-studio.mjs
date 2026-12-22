import { launch } from "./browser.mjs";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import sharp from "sharp";
import jsQR from "jsqr";
import { unzipSync } from "fflate";
import { serve } from "./local-site.mjs";

const instance = process.env.STUDIO_ORIGIN ? null : await serve();
const origin = instance?.baseURL ?? process.env.STUDIO_ORIGIN;
assert(["localhost", "127.0.0.1"].includes(new URL(origin).hostname));
const btn = (page, name) => page.getByRole("button", { name, exact: true });
const testImage = await sharp({ create: { width: 480, height: 360, channels: 3, background: "#6aa1da" } })
  .composite([
    {
      input: Buffer.from(
        '<svg width="480" height="360"><rect x="95" y="98" width="76" height="12" fill="white"/></svg>',
      ),
    },
  ])
  .png()
  .toBuffer();
const file = { name: "never-send-my-name.png", mimeType: "image/png", buffer: testImage };
async function sendPhotos(page, method, count = 1) {
  return page.evaluate(
    ({ method, count, png }) => {
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      const transfer = new DataTransfer();
      for (let i = 0; i < count; i++)
        transfer.items.add(new File([bytes], "never-send-my-name.png", { type: "image/png" }));
      const event = new Event(method, { bubbles: true, cancelable: true });
      Object.defineProperty(event, method === "paste" ? "clipboardData" : "dataTransfer", {
        value: transfer,
      });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    },
    { method, count, png: testImage.toString("base64") },
  );
}
async function getDownload(page, selector) {
  const [download] = await Promise.all([page.waitForEvent("download"), selector.click()]);
  const path = await download.path();
  assert(path);
  return { name: download.suggestedFilename(), bytes: await readFile(path) };
}
async function draw(page, from, to) {
  const mask = page.locator("canvas[data-paint]");
  await mask.waitFor();
  const { x, y, width, height } = await mask.boundingBox();
  const at = (p, steps = 1) => page.mouse.move(x + width * p[0], y + height * p[1], { steps });
  await at(from);
  await page.mouse.down();
  if (to) await at(to, 6);
  await page.mouse.up();
}
async function exportCheck(buffer) {
  const { info, data } = await sharp(buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, 480);
  assert.equal(info.height, 360);
  const p = (104 * 480 + 126) * 3;
  assert(data[p] < 140 && data[p + 1] < 195 && data[p + 2] > 180, "the mark should have been filled");
  assert.deepEqual([...data.subarray(0, 3)], [106, 161, 218]);
}
async function sampleContracts(fresh) {
  const site = JSON.parse(await readFile("lib/site-config.json", "utf8"));
  for (const spec of site.toolSpecs) {
    const batch = spec.id === "batch-repair";
    const page = await fresh(batch ? "/batch-watermark-remover/" : "/");
    const root = page.locator('[data-tool="' + spec.id + '"]');
    const sample = spec.acceptance[0];
    const fixture = sample.files.photo;
    const file = {
      name: fixture.name,
      mimeType: fixture.mimeType,
      buffer: Buffer.from(fixture.base64, "base64"),
    };
    await root.locator("[data-tool-input=photo]").setInputFiles(batch ? [file, file] : file);
    for (const step of sample.actions) {
      const target = step.target.startsWith("[") ? page.locator(step.target) : btn(page, step.target);
      switch (step.do) {
        case "click":
          await target.click();
          break;
        case "wait-for":
          await page
            .locator(step.target + "[" + step.attr + '="' + step.value + '"]')
            .waitFor({ timeout: step.timeoutMs });
          break;
        case "assert-attr":
          assert.equal(await target.getAttribute(step.attr), step.equals);
          break;
        case "assert-count": {
          const count = await target.count();
          assert(count >= step.min && count <= step.max);
          break;
        }
        case "download": {
          const { bytes, name } = await getDownload(page, target);
          assert(name.endsWith("." + step.type) && bytes.length >= step.minBytes);
          break;
        }
        default:
          throw Error(step.do);
      }
    }
    await page.close();
  }
}
async function suite(browser, engine) {
  const context = await browser.newContext({ viewport: { width: 1300, height: 866 }, acceptDownloads: true });
  const errors = [],
    forbidden = [],
    workerUrls = [];
  await context.route("**/*", (route) => {
    const r = route.request(),
      url = r.url();
    if (/googletagmanager|google-analytics/.test(url))
      return route.fulfill({ status: 200, body: "", contentType: "application/javascript" });
    if (
      !["GET", "HEAD"].includes(r.method()) ||
      url.includes("never-send-my-name") ||
      (/^https?:/.test(url) && new URL(url).origin !== origin)
    ) {
      forbidden.push([r.method(), url]);
      return route.abort();
    }
    return route.continue();
  });
  await context.addInitScript(() => {
    window.received = [];
    window.actions = [];
    window.gtag = (...args) => window.actions.push(args);
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (link) => {
          window.received.push(link);
        },
      },
    });
    Object.defineProperty(navigator, "share", {
      value: async (payload) => {
        window.payload = Object.keys(payload).sort();
        window.fileSize = payload.files?.[0]?.size;
      },
    });
    Object.defineProperty(navigator, "canShare", { value: () => true });
  });
  const fresh = async (location = "/", size) => {
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("worker", (w) => workerUrls.push(w.url()));
    page.on("response", (r) => {
      if (r.status() >= 400 && !r.url().includes("__nextjs")) errors.push([r.status(), r.url()]);
    });
    page.setDefaultTimeout(11000);
    if (size) await page.setViewportSize(size);
    await page.goto(origin + location, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(250);
    return page;
  };
  try {
    const camper = await fresh();
    const downloads = [];
    camper.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (/^\/(demo|samples)\//.test(path)) downloads.push(path);
    });
    await camper.locator("[data-sample=van]").click();
    await camper.locator("canvas[data-paint]").waitFor();
    for (const [selector, source] of [
      [".image-layer canvas", "input.webp"],
      ["canvas[data-paint]", "selection.png"],
    ]) {
      const png = await camper.locator(selector).evaluate((c) => c.toDataURL().split(",")[1]);
      const pixels = (image) => {
        const decoded = sharp(image).ensureAlpha();
        // The mask records membership in alpha. Palette RGB under zero alpha is unspecified.
        return (source === "selection.png" ? decoded.extractChannel("alpha") : decoded).raw().toBuffer();
      };
      const actual = await pixels(Buffer.from(png, "base64"));
      const expected = await pixels("public/demo/" + source);
      assert(actual.equals(expected), "The editor must preserve every pixel of " + source);
    }
    assert(!downloads.includes("/demo/input.webp"), "Full-size lossless demo downloaded");
    // Discard the supplied mask. Exercise the same detector used for uploads.
    await btn(camper, "Clear selection").click();
    await btn(camper, "Find watermark").click();
    await camper.waitForSelector('button:enabled:text-is("Remove")');
    const truth = await sharp("public/demo/selection.png").extractChannel(3).raw().toBuffer();
    const scan = await camper.locator("canvas[data-paint]").evaluate(c=>c.toDataURL().split(",")[1]);
    const actual = await sharp(Buffer.from(scan,"base64")).extractChannel(3).raw().toBuffer();
    let covered=0,extra=0,ink=0,fin=0;
    for(let i=0;i<truth.length;i++){
      if(truth[i]) { ink++; if(actual[i])covered++; }
      else if(actual[i]){
        extra++;
        const x=i%1280,y=Math.floor(i/1280);
        if(x>300 && x<375 && y>325 && y<375)fin++;
      }
    }
    console.log(engine,"repeat review", {covered,ink,extra,fin});
    assert(covered/ink>.95 && extra<ink*.05 && fin<15);
    await btn(camper,"Undo").click();
    assert(await btn(camper,"Remove").isDisabled());
    await camper.close();
    await sampleContracts(fresh);
    console.log(engine, "single and batch acceptance fixtures passed");
    const page = await fresh();
    await page.locator(".demo input").press("ArrowRight");
    assert.equal(await page.locator(".demo input").inputValue(), "49");
    await page.locator(".demo input").press("ArrowLeft");
    assert.deepEqual(await page.evaluate(() => window.actions), [["event", "demo_compare"]]);
    await page
      .locator("#photo")
      .setInputFiles({ name: "broken.png", mimeType: "image/png", buffer: Buffer.from("no image") });
    await page
      .getByRole("alert")
      .getByText("Could not open", { exact: false })
      .or(page.getByRole("alert").filter({ hasText: "Could not open" }))
      .first()
      .waitFor();
    await page.locator("#photo").setInputFiles(Array(13).fill(file));
    await page.getByText("13 photos selected · 2 free batches · 1 waiting").waitFor();
    await btn(page, "Open next free batch").click();
    await page.getByText("13 photos selected · 2 free batches", { exact: true }).waitFor();
    await page.reload();
    await page.locator("#photo").setInputFiles([file, file]);
    await page.locator("[data-paint]").waitFor();
    await draw(page, [0.1, 0.1], [0.16, 0.1]);
    await page.keyboard.press("Control+z");
    assert(await btn(page, "Remove").isDisabled());
    await btn(page, "Redo").click();
    await btn(page, "Clear selection").click();
    await btn(page, "Undo").click();
    assert(await btn(page, "Remove").isEnabled());
    await btn(page, "Redo").click();
    assert(await btn(page, "Remove").isDisabled());
    await btn(page, "Rectangle").click();
    await draw(page, [0.18, 0.24], [0.38, 0.34]);
    await btn(page, "Save selection").click();
    const saved = await page.evaluate(() => localStorage.getItem("wmrn.selection.v1"));
    assert(saved && !saved.includes("data:image") && !saved.includes("never-send"));
    await btn(page, "Apply to batch").click();
    await btn(page, "Repair 2 photos").click();
    await btn(page, "Download ZIP (2)").waitFor();
    await btn(page, "Changes").click();
    await page.getByText(/of pixels changed/).waitFor();
    for (let i = 0; i < 3; i++) await btn(page, "Zoom in").click();
    const view = await page.locator(".stage").boundingBox();
    const caption = await page.locator(".map-caption").boundingBox();
    assert(caption.y >= view.y);
    await btn(page, "Compare").click();
    const slider = await page.locator(".stage .compare input").boundingBox();
    assert(slider.width <= view.width && slider.height <= view.height);
    await page.locator(".stage .compare input").press("End");
    assert.equal(await page.locator(".stage .compare input").inputValue(), "100");
    await btn(page, "Next photo").click();
    await btn(page, "Edit selection").click();
    await btn(page, "Eraser").click();
    await draw(page, [0.19, 0.24], [0.19, 0.34]);
    assert.equal(await page.locator("[data-repaired-file]").count(), 1);
    await btn(page, "Undo").click();
    await btn(page, "Remove").click();
    await btn(page, "Download ZIP (2)").waitFor();
    const zip = await getDownload(page, btn(page, "Download ZIP (2)"));
    const entries = unzipSync(zip.bytes);
    assert.deepEqual(Object.keys(entries), [
      "never-send-my-name-clean.png",
      "never-send-my-name-clean (2).png",
    ]);
    for (const bytes of Object.values(entries)) await exportCheck(bytes);
    await btn(page, "Dismiss").click();
    await btn(page, "Save photo").waitFor();
    const photo = await getDownload(page, btn(page, "Save photo"));
    await exportCheck(photo.bytes);
    await page.locator(".save-note .button").click();
    await btn(page, "Copy link").click();
    assert.deepEqual(await page.evaluate(() => window.received), [origin + "/"]);
    await btn(page, "My card").click();
    await page.locator(".share-preview").waitFor();
    const initialPreview = await page.locator(".share-preview").getAttribute("src");
    await page.locator(".caption-select select").selectOption("The view I remember.");
    await page.waitForFunction((src) => {
      const image = document.querySelector(".share-preview");
      return image?.complete && image.src !== src;
    }, initialPreview);
    const card = await getDownload(page, btn(page, "Save card"));
    assert.equal(card.name, "before-and-after.png");
    assert((await sharp(card.bytes).metadata()).width >= 1000);
    await btn(page, "Share card").click();
    assert.deepEqual(await page.evaluate(() => window.payload), ["files"]);
    assert.equal(await page.evaluate(() => window.fileSize), card.bytes.length);
    await page.keyboard.press("Escape");
    await page.locator(".format select").selectOption("jpeg");
    const jpeg = await getDownload(page, btn(page, "Save photo"));
    assert.equal((await sharp(jpeg.bytes).metadata()).format, "jpeg");
    const actions = await page.evaluate(() => window.actions);
    assert(actions.every((a) => a.length === 2 && a[0] === "event" && /^[a-z_]+$/.test(a[1])));
    for (const action of [
      "batch_review",
      "batch_done",
      "photo_download",
      "zip_download",
      "tool_link_copied",
      "card_saved",
      "card_shared",
    ])
      assert(
        actions.some((a) => a[1] === action),
        action,
      );
    await page.close();
    console.log(
      engine,
      "input, paint, history, change map, batch, ZIP, exports, private links and card passed",
    );
    const repeat = await fresh("/");
    const picker = repeat.waitForEvent("filechooser");
    await btn(repeat, "Open a photo with my saved selection").click();
    await (await picker).setFiles(file);
    await repeat.locator("[data-paint]").waitFor();
    assert(await btn(repeat, "Remove").isEnabled());
    await btn(repeat, "Remove").click();
    await exportCheck((await getDownload(repeat, btn(repeat, "Download"))).bytes);
    await repeat.close();
    const restored = await fresh("/", { width: 390, height: 844 });
    await restored.locator("#photo").setInputFiles(file);
    await btn(restored, "Use saved selection").click();
    await btn(restored, "Delete saved selection").click();
    assert.equal(await restored.evaluate(() => localStorage.getItem("wmrn.selection.v1")), null);
    await btn(restored, "Remove").click();
    await exportCheck((await getDownload(restored, btn(restored, "Download"))).bytes);
    await restored.close();
    const trace = await fresh();
    const input = await readFile("public/lab/van-before.webp");
    await trace
      .locator("#photo")
      .setInputFiles({ name: "clock.webp", mimeType: "image/webp", buffer: input });
    await btn(trace, "Rectangle").click();
    await draw(trace, [88 / 336, 81 / 192], [248 / 336, 111 / 192]);
    await btn(trace, "Trace text in box").click();
    await trace.getByText(/highlighted letters/).waitFor();
    await btn(trace, "Undo").click();
    await btn(trace, "Trace text in box").waitFor();
    await btn(trace, "Redo").click();
    await btn(trace, "Remove").click();
    await btn(trace, "Download").waitFor();
    await trace.close();
    console.log(engine, "saved selection, mobile restore, local text tracing passed");
    const lab = JSON.parse(await readFile("lib/repair-lab.json", "utf8"));
    for (const row of lab.rows) {
      const trial = await fresh("/repair-lab/");
      await trial.locator('a[href="/#demo=lab-' + row.id + '"]').click();
      await btn(trial, "Remove").click();
      await trial.locator("[data-lab-score]").waitFor();
      assert.equal(
        await trial.locator("[data-lab-score]").textContent(),
        (row.rectangle.inkError / (lab.stampPixels * 3)).toFixed(2),
      );
      const redone = await getDownload(trial, btn(trial, "Download"));
      const actual = await sharp(redone.bytes).ensureAlpha().raw().toBuffer();
      const expected = await sharp("public/lab/" + row.id + "-rectangle.webp")
        .ensureAlpha()
        .raw()
        .toBuffer();
      assert(actual.equals(expected), "Lab replay must match the published rectangle repair in " + row.id);
      if (row.id === "studio") {
        await btn(trial, "Dismiss").click();
        await btn(trial, "Edit selection").click();
        await btn(trial, "Trace text in box").click();
        await btn(trial, "Remove").click();
        await trial.locator("[data-lab-score]").waitFor();
        assert(Number.isFinite(Number(await trial.locator("[data-lab-score]").textContent())));
      }
      await trial.close();
    }
    console.log(engine, "all four interactive lab scores and lossless pixel checks passed");
    const pasted = await fresh();
    assert(await sendPhotos(pasted, "paste"));
    await pasted.locator("[data-paint]").waitFor();
    await btn(pasted, "Find corner text").click();
    await pasted.getByText(/No clear corner text/).waitFor();
    await pasted.keyboard.press("b");
    await pasted.locator("[data-paint]").press("Space");
    assert(await btn(pasted, "Remove").isEnabled());
    await btn(pasted, "Undo").click();
    assert(await sendPhotos(pasted, "drop", 11));
    await pasted.locator(".film button:nth-child(12)").waitFor();
    assert(await btn(pasted, "Add photos").isDisabled());
    await btn(pasted, "Rectangle").click();
    await draw(pasted, [0.18, 0.24], [0.38, 0.34]);
    await btn(pasted, "Apply to batch").click();
    await btn(pasted, "Repair 12 photos").click();
    const full = unzipSync((await getDownload(pasted, btn(pasted, "Download ZIP (12)"))).bytes);
    assert.equal(Object.keys(full).length, 12);
    for (const bytes of Object.values(full)) await exportCheck(bytes);
    await pasted.close();
    const corner = await fresh("/#demo=date");
    await btn(corner, "Clear selection").click();
    await btn(corner, "Find corner text").click();
    await corner.getByText(/Check the orange selection/).waitFor();
    await btn(corner, "Undo").click();
    assert(await btn(corner, "Remove").isDisabled());
    await btn(corner, "Redo").click();
    await btn(corner, "Remove").click();
    await btn(corner, "Download").waitFor();
    await corner.close();
    console.log(
      engine,
      "paste, drop, keyboard brush, 12 separate full-size ZIP entries and corner suggestion passed",
    );
    const demo = await fresh("/#demo=batch");
    await btn(demo, "Apply to batch").click();
    await demo.locator("dialog .dark").click();
    await btn(demo, "Cancel").click();
    await demo.getByText(/Cancelled/).waitFor();
    assert.equal(await demo.locator("[data-repaired-file]").count(), 0);
    await btn(demo, "Back to start").click();
    await demo.locator("[data-sample=pet]").click();
    await btn(demo, "Remove").click();
    await btn(demo, "Download").waitFor();
    await btn(demo, "Back to start").click();
    await btn(demo, "Discard").click();
    await demo.locator(".hero-action").waitFor();
    await demo.close();
    const game = await fresh("/#spot=pet&ms=3000", { width: 375, height: 812 });
    await btn(game.locator("dialog"), "Start challenge").click();
    await btn(game, "Remove hidden star").click();
    await btn(game, "Challenge a friend").click();
    await btn(game, "Copy link").click();
    const url = await game.evaluate(() => window.received.at(-1));
    assert.match(url, /\/spot-the-stamp\/#spot=pet&ms=\d+&p=[0-2]$/);
    await btn(game, "Make a QR invite card").click();
    await game.locator(".share-preview").waitFor();
    const invite = await getDownload(game, btn(game, "Save card"));
    const { data, info } = await sharp(invite.bytes)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const qr = jsQR(new Uint8ClampedArray(data), info.width, info.height);
    assert.equal(qr?.data, url, "The invite image must point at the same public challenge");
    assert.equal(invite.name, "spot-the-stamp.png");
    if (engine === "chromium" && process.env.TEST_DIR) {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(process.env.TEST_DIR + "/qr-invitation.png", invite.bytes);
    }
    await btn(game, "Back to link").click();
    const friend = await fresh(url.slice(origin.length), { width: 390, height: 844 });
    await friend.getByText(/Can you beat/).waitFor();
    await btn(friend, "Start challenge").click();
    await btn(friend, "Show hint").click();
    const target = friend.locator(".game-star");
    const idx = Number(new URLSearchParams(new URL(url).hash.slice(1)).get("p"));
    assert.equal(await target.evaluate((el) => el.style.left), [69, 24, 39][idx] + "%");
    await target.click();
    await friend.locator(".game-cta").click();
    await friend.locator("canvas[data-paint]").waitFor();
    await friend.close();
    await game.keyboard.press("Escape");
    await game.locator(".game-cta").click();
    await game.locator("canvas[data-paint]").waitFor();
    assert.equal(await game.locator("dialog[open]").count(), 0);
    await game.close();
    console.log(engine, "batch cancellation, discard, shared challenge and sample handoff passed");
    assert(workerUrls.length > 0, "expected repair worker");
    assert.deepEqual(forbidden, []);
    assert.deepEqual(errors, []);
    console.log(engine, "no external photo data, " + workerUrls.length + " worker jobs, zero runtime errors");
  } catch (e) {
    for (const page of context.pages())
      console.error(page.url(), (await page.locator("body").innerText()).slice(0, 650));
    console.error(errors, forbidden);
    throw e;
  } finally {
    await context.close();
  }
}
try {
  for (const engine of (process.env.STUDIO_BROWSERS || "chromium,webkit").split(",")) {
    const browser = await launch(engine);
    try {
      await suite(browser, engine);
    } finally {
      await browser.close();
    }
  }
} finally {
  instance?.server.close();
}
