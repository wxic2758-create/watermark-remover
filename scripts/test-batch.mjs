import assert from "node:assert/strict";
import { unzipSync } from "fflate";
import { readFile } from "node:fs/promises";
import { launch } from "./browser.mjs";
import { serve } from "./local-site.mjs";
import sharp from "sharp";
const { server, baseURL } = await serve();
const button = (p, name) => p.getByRole("button", { name, exact: true });
const testPhoto = async (width, height, corner, date = "08.16.2024") => {
  const pad = Math.round(0.04 * width),
    size = Math.round(0.035 * width);
  const x = corner === "top-left" ? pad : width - pad,
    y = corner === "top-left" ? pad + size : height - pad;
  const label = corner
    ? '<text x="' +
      x +
      '" y="' +
      y +
      '" font-family="monospace" font-weight="bold" font-size="' +
      size +
      '" text-anchor="' +
      (corner === "top-left" ? "start" : "end") +
      '" fill="white">' +
      date +
      "</text>"
    : "";
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    width +
    '" height="' +
    height +
    '"><rect width="100%" height="100%" fill="#3753a7"/>' +
    label +
    "</svg>";
  return {
    name: "frame-" + width + ".png",
    mimeType: "image/png",
    buffer: await sharp(Buffer.from(svg)).png().toBuffer(),
  };
};
const files = await Promise.all([
  testPhoto(800, 600, "bottom-right"),
  testPhoto(760, 1100, "bottom-right", "09.11.2022"),
  testPhoto(980, 600, "top-left"),
  testPhoto(540, 390, null),
]);
async function white(data) {
  const rgb = await sharp(data).removeAlpha().raw().toBuffer();
  let n = 0;
  for (let i = 0; i < rgb.length; i += 3) if (rgb[i] > 202 && rgb[i + 1] > 202 && rgb[i + 2] > 202) n++;
  return n;
}
async function run(browser, engine) {
  const ctx = await browser.newContext({
    viewport: { width: 402, height: 754 },
    hasTouch: true,
    acceptDownloads: true,
    reducedMotion: "reduce",
  });
  const errors = [];
  await ctx.route("**/*", (r) => {
    const req = r.request();
    if (req.method() !== "GET" || (req.url().startsWith("http") && !req.url().startsWith(baseURL + "/"))) {
      errors.push(req.url());
      return r.abort();
    }
    return r.continue();
  });
  const open = async (path) => {
    const p = await ctx.newPage();
    p.setDefaultTimeout(16000);
    p.on("pageerror", (err) => errors.push(err.message));
    await p.goto(baseURL + path);
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(175);
    return p;
  };
  try {
    const automatic = await open("/");
    await automatic.locator("#photo").setInputFiles(files[0]);
    await button(automatic, "Undo auto removal").waitFor();
    await button(automatic, "Compare").tap();
    await button(automatic, "Undo auto removal").tap();
    assert(await button(automatic, "Remove").isDisabled());
    await button(automatic, "Redo").tap();
    assert(await button(automatic, "Remove").isEnabled());
    await automatic.close();
    const price = await open("/");
    await price.locator("#photo").setInputFiles(await testPhoto(800,600,"bottom-right","USD 49.99"));
    await price.getByText(/Brush over the watermark to select it/).waitFor();
    assert.equal(await button(price, "Brush").getAttribute("aria-pressed"), "true");
    await button(price, "Find corner text").waitFor();
    assert(await button(price, "Remove").isDisabled());
    assert.equal(await button(price, "Download").count(), 0);
    await price.getByRole("button", {name: /^(Find watermark|Review marks)$/}).tap();
    await price.getByText(/No clear watermark/).waitFor();
    assert(await button(price, "Remove").isDisabled());
    await price.close();
    const overlay = await open("/");
    const emblem = Buffer.from('<svg width="1280" height="960"><g opacity="0.47" transform="translate(1024,72)" stroke="white" stroke-width="7" fill="none"><circle cx="66" cy="66" r="60"/><path d="M25 81L50 43L68 69L80 50L110 92H24Z"/><circle cx="68" cy="31" r="6"/></g></svg>');
    const buffer = await sharp("public/samples/van.webp").resize(1280,960,{fit:"fill"}).composite([{input:emblem}]).png().toBuffer();
    await overlay.locator("#photo").setInputFiles({ name:"emblem.png", mimeType:"image/png", buffer });
    await overlay.waitForSelector('button:enabled:text-is("Remove watermark")');
    assert.equal(await button(overlay, "Download").count(), 0);
    await button(overlay,"Undo").tap();
    assert(await button(overlay,"Remove").isDisabled());
    await overlay.close();
    const fallback = await open("/");
    await fallback.route("**/overlay-v1.wasm", r => r.abort());
    const unavailable = fallback.waitForEvent("requestfailed", req => req.url().endsWith("overlay-v1.wasm"));
    await fallback.locator("#photo").setInputFiles({ name:"offline.png", mimeType:"image/png", buffer });
    await unavailable;
    await button(fallback, "Rectangle").tap();
    assert(await button(fallback,"Remove").isDisabled());
    await fallback.close();
    console.log(engine, "local model auto-highlighted a translucent emblem for 1-click removal without auto-erasing");
    const date = await open("/remove-date-stamp/");
    await date.locator("#photo").setInputFiles([files[0], await testPhoto(800, 600, "top-left")]);
    await button(date, "Undo").tap();
    assert(await button(date, "Remove").isDisabled());
    await button(date, "Redo").tap();
    await button(date, "Remove").tap();
    await button(date, "Download ZIP (1/2)").waitFor();
    await button(date, "Review batch").tap();
    assert.equal(await date.locator("dialog input:checked").count(), 1);
    assert(await button(date, "Repair 1 photo").isDisabled());
    await button(date, "Find per photo").tap();
    await button(date, "Repair 2 photos").tap();
    await button(date, "Download ZIP (2)").waitFor();
    await date.close();
    const blank = await open("/remove-date-stamp/");
    await blank.locator("#photo").setInputFiles(files[3]);
    await button(blank, "Find corner text").waitFor();
    assert(await button(blank, "Remove").isDisabled());
    await blank.close();
    const p = await open("/batch-watermark-remover/");
    const input = p.locator("#photo");
    await input.setInputFiles(files);
    await button(p, "Eraser").tap();
    await p.locator("canvas[data-paint]").tap();
    assert(await button(p, "Save selection").isDisabled());
    await button(p, "Find corner text").tap();
    await button(p, "Apply to batch").tap();
    const review = p.locator("dialog[open]");
    await button(review, "Repair 1 photo").waitFor();
    assert.equal(await review.locator("input:checked").count(), 1);
    await review.getByRole("checkbox", { name: "Include photo 2" }).check();
    await button(review, "Repair 2 photos").waitFor();
    await button(review, "Find per photo").tap();
    await button(review, "Repair 3 photos").waitFor();
    assert.equal(await review.getByText(/No match/).count(), 1);
    await button(review, "Enlarge photo 3").tap();
    await button(review, "Shrink photo 3").tap();
    assert.equal(await review.evaluate((el) => el.scrollWidth - el.clientWidth), 0);
    await button(review, "Repair 3 photos").tap();
    await button(p, "Download ZIP (3/4)").waitFor();
    await p.waitForFunction(() => document.querySelector(".stage")?.getBoundingClientRect().bottom > 0);
    const [zip] = await Promise.all([p.waitForEvent("download"), button(p, "Download ZIP (3/4)").tap()]);
    const entries = unzipSync(await readFile(await zip.path()));
    assert.equal(Object.keys(entries).length, 3);
    for (const [i, file] of files.slice(0, 3).entries()) {
      const out = entries[file.name.replace(".png", "-clean.png")];
      assert(out, "Expected a repaired file for photo " + (i + 1));
      const before = await white(file.buffer),
        after = await white(out);
      assert(
        before > 200 && after < before * 0.02,
        "Check remaining date pixels in photo " + (i + 1) + " (" + before + " to " + after + ")",
      );
    }
    await button(p, "Dismiss").tap();
    await p.locator(".format select").selectOption("jpeg");
    await p.locator(".film button").last().tap();
    await p.locator("canvas[data-paint]").waitFor();
    assert.equal(await p.locator(".format select").inputValue(), "jpeg");
    await p.getByText("Transparency will be white.").waitFor();
    await p.locator(".film button").first().tap();
    await button(p, "Next photo").tap();
    await p.waitForFunction(() => document.querySelector(".stage")?.getBoundingClientRect().bottom > 0);
    await p.close();
    console.log(
      engine,
      "touch controls, mixed aspect ratios, skipped unmarked file, three dates removed, ZIP format passed",
    );
    if (process.env.REPAIR_STRESS === "1") {
      const avif = await open("/");
      avif.setDefaultTimeout(60000);
      const width = 4608,
        height = 3456;
      const buffer = await sharp({ create: { width, height, channels: 3, background: "#126ac4" } })
        .composite([
          {
            input: Buffer.from(
              '<svg width="4608" height="3456"><rect x="2286" y="1716" width="34" height="27" fill="white"/></svg>',
            ),
          },
        ])
        .avif({ quality: 80, effort: 0 })
        .toBuffer();
      await avif.locator("#photo").setInputFiles({ name: "large.avif", mimeType: "image/avif", buffer });
      await avif.locator("canvas[data-paint]").tap();
      await button(avif, "Remove").tap();
      const [download] = await Promise.all([avif.waitForEvent("download"), button(avif, "Download").tap()]);
      const photo = sharp(await readFile(await download.path()));
      const info = await photo.metadata();
      assert.equal(info.width, width);
      assert.equal(info.height, height);
      assert.equal(info.format, "png");
      const center = await photo.extract({ left: 2304, top: 1728, width: 1, height: 1 }).raw().toBuffer();
      assert(center[0] < 100 && center[2] > 140);
      await avif.close();
      console.log(engine, "15.9 MP AVIF to full-size PNG passed");
    }
    const tiny = await open("/remove-date-stamp/");
    const another = await open("/");
    const small = await testPhoto(136, 90, null);
    for (const tab of [tiny, another]) {
      await tab.locator("#photo").setInputFiles(small);
      await tab.locator("[data-paint]").waitFor();
      await tab.locator(".zoom-actions button:nth-child(2)").tap();
      await tab.getByText("100%", { exact: true }).waitFor();
      await tab.locator("[data-paint]").tap();
    }
    await button(tiny, "Save selection").tap();
    await button(another, "Use saved selection").waitFor();
    await button(another, "Save selection").tap();
    await another.getByRole("dialog").waitFor();
    await button(another, "Cancel").tap();
    await button(tiny, "Delete saved selection").tap();
    await button(another, "Use saved selection").waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
    console.log(
      engine,
      "guide editor, actual pixels on small photos and cross-tab selection protection passed",
    );
  } finally {
    await ctx.close();
  }
}
try {
  for (const engine of (process.env.STUDIO_BROWSERS || "chromium,webkit").split(",")) {
    const browser = await launch(engine);
    try {
      await run(browser, engine);
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
