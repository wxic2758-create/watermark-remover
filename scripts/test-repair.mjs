/**
 * Real browser tests for the photo engine only. No next dev server, account,
 * live API or user files. Run with node scripts/test-repair.mjs after npm ci.
 * Set REPAIR_BROWSERS=chromium,webkit to include Safari's engine.
 * Set REPAIR_STRESS=1 to exercise a 16-megapixel photo.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { launch } from "./browser.mjs";
import { createServer } from "node:http";
import { once } from "node:events";
import sharp from "sharp";
import ts from "typescript";

const root = new URL("../lib/repair/", import.meta.url);
const sources = new Map([["/repair.worker.mjs", readFileSync(new URL("repair.worker.mjs", root), "utf8")]]);
for (const name of ["index", "input", "output", "inpaint"]) {
  const module = ts.transpileModule(readFileSync(new URL(name + ".ts", root), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  });
  sources.set("/" + name, module.outputText);
  sources.set("/" + name + ".ts", module.outputText);
}

const native = await import(
  "data:text/javascript;base64," + Buffer.from(sources.get("/inpaint")).toString("base64")
);
const { findRegions, cropMask, inpaintImageDataAsync } = native;
function runFixture(name, w, h, pattern, rects, tolerance) {
  const clean = new Uint8ClampedArray(w * h * 4);
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      clean.set(pattern(x, y), idx * 4);
      mask[idx] = rects.some(([a, b, dx, dy]) => x >= a && y >= b && x < a + dx && y < b + dy) ? 1 : 0;
    }
  }
  const src = clean.slice();
  for (let i = 0; i < mask.length; i++) if (mask[i]) src.set([229, 21, 168, 255], i * 4);
  const expectedSource = src.slice();
  return inpaintImageDataAsync(src, w, h, mask).then((out) => {
    assert.deepEqual(src, expectedSource);
    let score = 0;
    let samples = 0;
    for (let i = 0; i < out.length; i++) {
      if (!mask[i >> 2]) assert.equal(out[i], clean[i], name + " modified pixel " + (i >> 2));
      else if (i % 4 !== 3) {
        samples++;
        score += Math.abs(out[i] - clean[i]);
      }
    }
    const error = score / samples;
    console.log("  " + name + " MAE " + error.toFixed(3));
    assert(error <= tolerance, name + " error " + error);
  });
}
const flat = () => [77, 163, 12, 255];
const gradient = (x, y) => [30 + x, 50 + (y / 140) * 160, 200 - (x / 180) * 100, 255];
const texture = (x, y) => {
  const t = Math.sin(x * 0.35 + y * 0.25) * 45 + Math.cos(x * 0.12 - y * 0.18) * 18;
  return [135 + t, 92 + t * 0.75, 58 + t * 0.5, 255];
};
console.log("Pure repair conditions");
await runFixture("flat", 160, 120, flat, [[60, 40, 36, 28]], 0);
await runFixture("gradient", 180, 140, gradient, [[70, 50, 34, 30]], 0.1);
await runFixture("texture", 200, 160, texture, [[80, 60, 32, 32]], 8);
await runFixture("long narrow texture", 1050, 300, texture, [[201, 137, 649, 27]], 2.5);
await runFixture("downscaled texture", 1300, 600, texture, [[261, 237, 779, 127]], 5);
await runFixture(
  "corner",
  140,
  120,
  (x, y) => [80 + (x * 90) / 140, 110 + (y * 80) / 120, 150, 255],
  [[0, 0, 28, 24]],
  0.1,
);
await runFixture("transparent", 160, 120, () => [0, 0, 0, 0], [[5, 9, 47, 26]], 0);
await runFixture("partial alpha", 100, 80, (x, y) => [x + 10, y + 33, 142, 153], [[38, 33, 20, 20]], 4);
await runFixture("5x5", 5, 5, (x, y) => [40 + x * 3, 20 + y * 3, 104, 255], [[1, 1, 3, 3]], 0.2);
await runFixture("1x2", 1, 2, flat, [[0, 0, 1, 1]], 0);
await runFixture(
  "multiple selections",
  640,
  480,
  (x, y) => [60 + (x * 120) / 640, 90 + (y * 100) / 480, 120, 255],
  [
    [24, 24, 40, 30],
    [540, 400, 50, 34],
    [26, 141, 31, 22],
  ],
  4.5,
);
await runFixture(
  "scaled region",
  900,
  450,
  (x, y) => [24 + x * 0.16, 30 + y * 0.22, 120, 255],
  [[120, 175, 530, 94]],
  10,
);
await assert.rejects(
  inpaintImageDataAsync(new Uint8ClampedArray(16), 2, 2, new Uint8Array(4).fill(1)),
  /full_mask/,
);

// Each marked pixel must belong to exactly one source region, even when
// nearby bounding boxes would otherwise overlap after padding.
const splitMask = new Uint8Array(800 * 600);
for (let i = 0; i < 74; i++) splitMask[((i * 1157) % 412) * 800 + ((i * 127) % 752)] = 1;
const regions = findRegions(splitMask, 800, 600);
assert.equal(
  regions.reduce((n, r) => n + r.count, 0),
  splitMask.reduce((a, b) => a + b, 0),
);
for (const r of regions)
  assert.equal(
    cropMask(splitMask, 800, r).reduce((a, b) => a + b, 0),
    r.count,
  );

const rotated = await sharp({ create: { width: 72, height: 32, channels: 3, background: "#aaccee" } })
  .withMetadata({ orientation: 6 })
  .jpeg()
  .toBuffer();
const webp = await sharp({ create: { width: 96, height: 54, channels: 4, background: "#abcdeeff" } })
  .webp()
  .toBuffer();
const webpLossless = await sharp({ create: { width: 89, height: 67, channels: 4, background: "#abcdffaa" } })
  .webp({ lossless: true })
  .toBuffer();
const webpExtended = await sharp({
  create: { width: 320, height: 200, channels: 4, background: "#fefefedd" },
})
  .webp()
  .toBuffer();
const avif = await sharp({ create: { width: 89, height: 41, channels: 3, background: "#12559c" } })
  .avif({ quality: 95 })
  .toBuffer();
const avifAlpha = await sharp({ create: { width: 97, height: 65, channels: 4, background: "#12559c87" } })
  .avif({ lossless: true })
  .toBuffer();
const fflate = readFileSync(new URL("../node_modules/fflate/esm/browser.js", import.meta.url));
const server = createServer(({ url }, response) => {
  if (url === "/") {
    response.setHeader("Content-Type", "text/html");
    response.end(
      '<!doctype html><title>Local engine test</title><script type="importmap">{"imports":{"fflate":"/zip"}}</script>',
    );
  } else if (url === "/zip" || sources.has(url)) {
    response.setHeader("Content-Type", "text/javascript");
    response.end(url === "/zip" ? fflate : sources.get(url));
  } else {
    response.writeHead(404).end();
  }
});

async function inBrowser(files) {
  const { decode, repair, encode, archive, fileName, MAX_BYTES } = await import("/index");
  const { unzipSync } = await import("/zip");
  const assert = (v, msg) => {
    if (!v) throw Error(msg);
  };
  const rejects = async (run, expected) => {
    try {
      await run();
    } catch (e) {
      assert(
        e.name === expected || e.message === expected,
        "expected " + expected + " got " + e.name + " " + e.message,
      );
      return;
    }
    throw Error("Expected rejection " + expected);
  };
  const make = (w, h) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  };
  const all = (c) => c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  const touchCount = [];
  const BrowserWorker = window.Worker;
  window.Worker = class extends BrowserWorker {
    constructor(...args) {
      super(...args);
      this.addEventListener("message", (e) => {
        if (e.data.pixels) touchCount.push(e.data.pixels.length);
      });
    }
  };
  const w = 640,
    h = 480;
  const src = make(w, h),
    mask = make(w, h);
  // Match decode() to avoid GPU/CPU readback rounding transitions in Chromium.
  const g = src.getContext("2d", { willReadFrequently: true });
  const original = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const x = i % w,
      y = Math.floor(i / w);
    original.data.set([30 + (x % 87), 210 - (y % 56), 96 + (x % 80), (i % 251) + 4], i * 4);
  }
  g.putImageData(original, 0, 0);
  const mg = mask.getContext("2d");
  g.fillStyle = "#ff00ff";
  for (const [x, y, size] of [
    [0, 0, 14],
    [530, 303, 15],
    [622, 462, 18],
  ]) {
    mg.fillRect(x, y, size, size);
    g.fillRect(x, y, size, size);
  }
  mg.fillStyle = "rgba(255,0,0,0.01)";
  mg.fillRect(71, 0, 1, 1);
  g.fillRect(71, 0, 1, 1);
  const before = all(src),
    selected = all(mask);
  const progress = [];
  const out = await repair(src, mask, { onProgress: (r) => progress.push(r) });
  const after = all(out);
  assert(touchCount.length >= 3, "worker did not process distinct regions");
  assert(Math.max(...touchCount) < w * h, "distant selections processed the whole photo");
  assert(out.width === w && out.height === h && out !== src, "separate full-resolution canvas");
  assert(
    progress[0] === 0 && progress.at(-1) === 1 && progress.every((n, i) => i === 0 || n >= progress[i - 1]),
    "progress is not monotonic",
  );
  for (let i = 0; i < before.length; i += 4) {
    if (!selected[i + 3]) {
      for (let c = 0; c < 4; c++)
        assert(before[i + c] === after[i + c], "changed unselected pixel " + i / 4 + " channel " + c);
    } else {
      assert(after[i] !== 255 || after[i + 1] !== 0 || after[i + 2] !== 255, "unrepaired region " + i / 4);
    }
  }
  assert(
    all(src).every((n, i) => before[i] === n),
    "source mutated",
  );
  assert(
    all(mask).every((n, i) => selected[i] === n),
    "mask mutated",
  );
  const bad = make(w, h);
  await rejects(() => repair(src, bad), "empty_mask");
  bad.getContext("2d").fillRect(0, 0, w, h);
  await rejects(() => repair(src, bad), "full_mask");
  await rejects(() => repair(src, make(30, 20)), "invalid");
  const stop = new AbortController();
  await rejects(
    () =>
      repair(src, mask, {
        signal: stop.signal,
        onProgress: (n) => {
          if (n > 0.04) stop.abort();
        },
      }),
    "AbortError",
  );
  await rejects(() => repair(src, mask, { signal: stop.signal }), "AbortError");

  // Force the cooperative fallback and compare every pixel to the worker result.
  window.Worker = undefined;
  const fallback = all(await repair(src, mask));
  assert(
    fallback.every((v, i) => after[i] === v),
    "fallback and worker differ",
  );
  window.Worker = BrowserWorker;
  const by = (file) => new Blob([new Uint8Array(file)]);
  for (const [f, tw, th] of [
    [files.rotated, 32, 72],
    [files.webp, 96, 54],
    [files.webpLossless, 89, 67],
    [files.webpExtended, 320, 200],
  ]) {
    const photo = await decode(by(f));
    assert(
      photo.width === tw && photo.height === th,
      "decoded dimensions " + photo.width + " x " + photo.height,
    );
  }
  const makeBitmap = window.createImageBitmap;
  window.createImageBitmap = undefined;
  const nativeImage = await decode(by(files.rotated));
  assert(nativeImage.width === 32 && nativeImage.height === 72, "EXIF image fallback");
  window.createImageBitmap = makeBitmap;

  // The browser supplies AVIF decoding. Check its own img support independently
  // so an engine regression cannot masquerade as missing codec support.
  const supportsAvif = async (bytes) => {
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "image/avif" }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return true;
    } catch {
      return false;
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  const nativeAvif = await supportsAvif(files.avif);
  const nativeAvifAlpha = await supportsAvif(files.avifAlpha);
  if (nativeAvif) {
    const photo = await decode(by(files.avif));
    const rgb = all(photo);
    assert(
      photo.width === 89 && photo.height === 41 && rgb[2] > 145 && rgb[0] < 30 && rgb[3] === 255,
      "AVIF dimensions or color",
    );
    window.createImageBitmap = undefined;
    try {
      const fallback = await decode(new Blob([new Uint8Array(files.avif)], { type: "image/png" }));
      assert(fallback.width === 89 && fallback.height === 41, "AVIF img fallback with incorrect MIME");
    } finally {
      window.createImageBitmap = makeBitmap;
    }
  } else await rejects(() => decode(by(files.avif)), "invalid");
  if (nativeAvifAlpha) {
    const photo = await decode(by(files.avifAlpha));
    assert(
      photo.width === 97 && photo.height === 65 && Math.abs(all(photo)[3] - 135) <= 1,
      "AVIF transparency",
    );
  } else await rejects(() => decode(by(files.avifAlpha)), "invalid");

  const avif = new Uint8Array(files.avif);
  const tag = (s) => new TextDecoder("latin1").decode(avif).indexOf(s);
  const edit = (offset, value) => {
    const copy = avif.slice();
    if (typeof value === "string") copy.set(new TextEncoder().encode(value), offset);
    else new DataView(copy.buffer).setUint32(offset, value);
    return copy;
  };
  // Confirm that malformed or excessive metadata never reaches either decoder.
  const createUrl = URL.createObjectURL;
  let decoderCalls = 0;
  const unexpected = () => {
    decoderCalls++;
    throw Error("unexpected decoder call");
  };
  window.createImageBitmap = URL.createObjectURL = unexpected;
  try {
    await rejects(() => decode(by(edit(8, "avis"))), "animated");
    await rejects(() => decode(by(edit(16, "avis"))), "animated");
    await rejects(() => decode(by(edit(16, "msf1"))), "animated");
    // A movie may trail a large media box, beyond the initial header read.
    const free = new Uint8Array(65536);
    new DataView(free.buffer).setUint32(0, free.length);
    free.set([102, 114, 101, 101], 4);
    const movie = new Uint8Array([0, 0, 0, 8, 109, 111, 111, 118]);
    await rejects(() => decode(new Blob([avif, free, movie])), "animated");
    const tooMany = edit(tag("ispe") + 8, 4001);
    new DataView(tooMany.buffer).setUint32(tag("ispe") + 12, 4000);
    await rejects(() => decode(by(tooMany)), "too_large");
    // The reduced AV1 header claims an 8193-pixel frame while ispe still
    // advertises the original 89-pixel image. Neither limit can be bypassed.
    const oversizedFrame = avif.slice();
    oversizedFrame.set([0x0a, 6, 0x18, 0x34, 0x20, 0, 0, 0], tag("mdat") + 4);
    await rejects(() => decode(by(oversizedFrame)), "too_large");
    // Preserve the image metadata but destroy the payload or its location.
    await rejects(() => decode(by(avif.slice().fill(0, tag("mdat") + 4))), "invalid");
    await rejects(() => decode(by(edit(tag("iloc"), "free"))), "invalid");
    await rejects(() => decode(by(edit(tag("ispe") + 8, 8193))), "too_large");
    await rejects(() => decode(by(edit(tag("ispe") + 8, 0))), "invalid");
    await rejects(() => decode(by(edit(tag("ipco") - 4, 4))), "invalid");
    await rejects(() => decode(by(edit(tag("ipma") + 12, 0))), "invalid");
    await rejects(() => decode(by(edit(tag("ispe"), "free"))), "invalid");
    await rejects(() => decode(by(avif.subarray(0, avif.length - 1))), "invalid");
    assert(decoderCalls === 0, "AVIF preflight reached a decoder");
    await rejects(() => decode(by(avif)), "invalid");
    assert(decoderCalls === 1, "AVIF bitmap failure must not be hidden by an img fallback");
  } finally {
    window.createImageBitmap = makeBitmap;
    URL.createObjectURL = createUrl;
  }
  await rejects(() => decode(new Blob(["<svg viewBox='0 0 1 1'></svg>"], { type: "image/png" })), "invalid");
  await rejects(() => decode(new Blob([new Uint8Array(MAX_BYTES + 1)])), "too_large");
  const fake = new Uint8Array(files.webpExtended);
  fake[20] |= 2;
  await rejects(() => decode(by(fake)), "animated");
  const white = make(20, 20);
  const png = await encode(white, "png");
  const bytes = new Uint8Array(await png.arrayBuffer());
  const header = new DataView(bytes.buffer);
  header.setUint32(16, 4001);
  header.setUint32(20, 4000);
  await rejects(() => decode(by(bytes)), "too_large");
  header.setUint32(16, 8193);
  header.setUint32(20, 1);
  await rejects(() => decode(by(bytes)), "too_large");
  header.setUint32(16, 20);
  header.setUint32(20, 20);
  bytes.set([97, 99, 84, 76], 37);
  await rejects(() => decode(by(bytes)), "animated");
  const jpeg = await encode(white, "jpeg");
  assert(all(await decode(png))[3] === 0, "transparent PNG");
  assert(
    all(await decode(jpeg)).every((n) => n > 250),
    "white matte JPEG",
  );
  assert(all(white)[3] === 0, "JPEG export touched source alpha");
  await rejects(() => encode(white, "gif"), "unsupported_format");
  await rejects(() => encode(white, "avif"), "unsupported_format");
  await rejects(() => encode(make(0, 0), "png"), "encode_failed");
  let nativeWebp = false;
  try {
    const blob = await encode(out, "webp");
    nativeWebp = blob.type === "image/webp";
    assert(nativeWebp, "incorrect WebP MIME");
  } catch (e) {
    assert(e.message === "unsupported_format", "unexpected WebP error " + e);
  }
  const old = white.toBlob.bind(white);
  white.toBlob = (cb) => old(cb, "image/png");
  await rejects(() => encode(white, "webp"), "unsupported_format");
  assert(fileName("folder/café.JPG", "jpeg") === "café-clean.jpg", "filename generation");
  const big = new Uint8Array(1100000);
  for (let i = 0; i < big.length; i++) big[i] = i % 251;
  const zip = await archive([
    { name: "../img.png", blob: png },
    { name: "IMG.png", blob: jpeg },
    { name: "图像.jpg", blob: jpeg },
    { name: "dupe/../img.png", blob: by(big) },
    { name: "CON.jpg", blob: jpeg },
  ]);
  assert(zip.type === "application/zip", "zip MIME");
  const entries = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  assert(Object.keys(entries).length === 5, "lost duplicate files");
  assert(
    Object.keys(entries).every((n) => !/[\\/]/.test(n)),
    "unsafe path",
  );
  assert(
    entries["img.png"].length === png.size &&
      entries["IMG (2).png"].length === jpeg.size &&
      entries["图像.jpg"].length === jpeg.size,
    "incorrect ZIP entries",
  );
  assert(
    entries["img (3).png"].length === big.length && entries["img (3).png"].every((n, i) => n === big[i]),
    "chunked ZIP corruption",
  );
  assert(entries["_CON.jpg"], "reserved filename");
  await rejects(() => archive([]), "archive_failed");

  let stressMs;
  if (files.stress) {
    const photo = make(4000, 4000);
    const photoCtx = photo.getContext("2d", { willReadFrequently: true });
    photoCtx.fillStyle = "#3080df";
    photoCtx.fillRect(0, 0, 4000, 4000);
    photoCtx.fillStyle = "#ffffff";
    photoCtx.fillRect(132, 92, 260, 80);
    photoCtx.fillRect(3600, 3630, 250, 52);
    const selection = make(4000, 4000);
    const brush = selection.getContext("2d", { willReadFrequently: true });
    brush.fillRect(132, 92, 260, 80);
    brush.fillRect(3600, 3630, 250, 52);
    const start = performance.now();
    let ticks = 0;
    const ticker = setInterval(() => ticks++, 5);
    const repaired = await repair(photo, selection);
    clearInterval(ticker);
    stressMs = Math.round(performance.now() - start);
    assert(ticks > 0, "browser unable to yield during 16 MP repair");
    const rgb = repaired.getContext("2d");
    for (const [x, y] of [
      [3600, 3630],
      [210, 120],
      [0, 0],
      [3999, 3999],
    ]) {
      assert([...rgb.getImageData(x, y, 1, 1).data].join(",") === "48,128,223,255", "16 MP repair mismatch");
    }
    assert(repaired.width === 4000 && repaired.height === 4000, "16 MP resolution");
    photo.width = selection.width = repaired.width = 0;
  }
  return {
    nativeWebp,
    nativeAvif,
    nativeAvifAlpha,
    workers: touchCount.length,
    progress: progress.length,
    zip: zip.size,
    stressMs,
  };
}

server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  for (const engine of (process.env.REPAIR_BROWSERS || "chromium").split(",")) {
    const browser = await launch(engine);
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e));
      await page.goto("http://127.0.0.1:" + server.address().port + "/");
      const result = await page.evaluate(inBrowser, {
        stress: process.env.REPAIR_STRESS === "1",
        rotated: [...rotated],
        webp: [...webp],
        webpLossless: [...webpLossless],
        webpExtended: [...webpExtended],
        avif: [...avif],
        avifAlpha: [...avifAlpha],
      });
      assert.deepEqual(errors, []);
      console.log(engine, result);
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
// Cross a straight two-tone edge with a diagonal stroke at two opacities. Neither
// side of the reconstructed edge should inherit pixels from the other.
for (const slope of [0, 1, -1]) {
  const width = 160,
    height = 120,
    mask = new Uint8Array(width * height);
  const data = new Uint8ClampedArray(mask.length * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      mask[p] = +(Math.abs(x - 58 - y * 0.36) < 7 && y > 15 && y < 105);
      const light = y < 60 + slope * (x - 80);
      data.set(light ? [205, 225, 245, 255] : [28, 45, 50, 255], p * 4);
    }
  const clean = data.slice();
  for (let p = 0; p < mask.length; p++) if (mask[p]) data.set(p < width * 78 ? [246, 240, 255, 255] : [134, 142, 144, 255], p * 4);
  await native.fill({ data, mask, width, height, spanX: 50, spanY: 90, guided: true }, () => {});
  let crossed = 0,
    rough = 0;
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) {
      for (let c = 0; c < 4; c++) assert.equal(data[4 * p + c], clean[4 * p + c]);
      continue;
    }
    if (data[p * 4] > 110 !== clean[p * 4] > 110) crossed++;
    rough += Math.abs(data[p * 4] - clean[p * 4]);
  }
  assert.equal(crossed, 0);
  assert(rough < mask.reduce((a, b) => a + b, 0));
  console.log("guided contour", slope, crossed, rough);
}
