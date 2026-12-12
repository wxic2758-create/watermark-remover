/**
 * node scripts/test-trace.mjs
 * TRACE_SWEEP=1 checks 3,680 additional unmarked crops.
 * TRACE_BROWSERS=chromium,webkit adds real canvas text, shadows and JPEGs.
 * All samples are local. No server, uploads or generated test artifacts.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { launch } from "./browser.mjs";
import sharp from "sharp";
import ts from "typescript";

const asset = (path) => readFileSync(new URL("../" + path, import.meta.url));
const source = ts.transpileModule(asset("lib/repair/trace.ts").toString(), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText;
const url = "data:text/javascript;base64," + Buffer.from(source).toString("base64");
const { traceText } = await import(url);
const lab = JSON.parse(asset("lib/repair-lab.json"));

function check(src, width, height, expected, label) {
  const copy = src.slice();
  const mask = traceText(src, width, height);
  assert.deepEqual(src, copy, label + " source pixels changed");
  assert.ok(mask instanceof Uint8Array, label + " returned no mask");
  assert.equal(mask.length, width * height);
  assert.ok(mask.every((v) => v === 0 || v === 1));
  let ink = 0,
    hit = 0,
    area = 0;
  for (let i = 0; i < mask.length; i++) {
    area += mask[i];
    if (expected[i]) {
      ink++;
      hit += mask[i];
    }
  }
  assert.ok(hit / ink >= 0.98, label + " coverage " + hit / ink);
  assert.ok(area / mask.length < 0.65, label + " selected too much background");
  return { hit, area };
}

function pixels(width, height, color) {
  const src = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = color(x, y);
      const i = (y * width + x) * 4;
      src[i] = src[i + 1] = src[i + 2] = value;
      src[i + 3] = 255;
    }
  }
  return src;
}

// Five glyphs, encoded as rows of 5-bit pixels, avoid any dependency on fonts.
const stamp = [
  [31, 16, 16, 31, 1, 1, 31],
  [31, 4, 4, 4, 4, 4, 4],
  [14, 17, 17, 31, 17, 17, 17],
  [17, 27, 21, 17, 17, 17, 17],
  [30, 17, 17, 30, 16, 16, 16],
];

async function synthetic(scale, color, alpha, jpeg = false) {
  const width = 33 * scale + 1,
    height = 11 * scale + 1;
  const expected = new Uint8Array(width * height);
  const clean = pixels(width, height, (x, y) => Math.round(94 + (x / width) * 42 + (y / height) * 18));
  const src = clean.slice();
  for (let y = 0; y < 7 * scale; y++) {
    for (let x = 0; x < 29 * scale; x++) {
      const col = Math.floor(x / scale);
      if (col % 6 === 5 || !(stamp[Math.floor(col / 6)][Math.floor(y / scale)] & (16 >> (col % 6)))) continue;
      const i = (y + 2 * scale) * width + x + 2 * scale;
      expected[i] = 1;
      for (let k = i * 4; k < i * 4 + 3; k++) src[k] = src[k] * (1 - alpha) + color * alpha;
    }
  }
  assert.equal(traceText(clean, width, height), null);
  if (alpha < 0.1) {
    assert.equal(traceText(src, width, height), null);
    return;
  }
  if (jpeg) {
    const encoded = await sharp(src, { raw: { width, height, channels: 4 } })
      .jpeg({ quality: 78 })
      .toBuffer();
    src.set(await sharp(encoded).ensureAlpha().raw().toBuffer());
  }
  check(
    src,
    width,
    height,
    expected,
    "scale=" + scale + " ink=" + color + " alpha=" + alpha + " jpeg=" + jpeg,
  );
}

assert.equal(traceText(new Uint8ClampedArray(1), 160, 30), null);
assert.equal(traceText(new Uint8ClampedArray(8 * 8 * 4), 8, 8), null);
assert.equal(traceText(new Uint8ClampedArray(200 * 60 * 4), 200, 60), null);
assert.equal(traceText(new Uint8ClampedArray(3001 * 500 * 4), 3001, 500), null);
let seed = 0x1234;
for (const color of [
  () => 127,
  (x) => x,
  (x) => (x % 9 < 3 ? 255 : 0),
  (x, y) => ((x + y) % 13 < 4 ? 255 : 0),
  () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24,
]) {
  assert.equal(traceText(pixels(196, 47, color), 196, 47), null);
}
for (const color of [0, 255]) {
  await synthetic(2, color, 1);
  await synthetic(4, color, 0.46, true);
  await synthetic(8, color, 0.06);
  await synthetic(64, color, 0.67);
}
console.log("PASS synthetic marks, low contrast, blank, gradient, stripes, noise and invalid inputs");

const { x, y, width, height } = lab.box;
const cropped = async (id, version, box) =>
  new Uint8ClampedArray(
    await sharp(asset("public/lab/" + id + "-" + version + ".webp"))
      .extract(box)
      .ensureAlpha()
      .raw()
      .toBuffer(),
  );
for (const { id } of lab.rows) {
  for (const pad of [0, 4, 12, 20]) {
    const box = { left: x - pad, top: y - pad, width: width + pad * 2, height: height + pad * 2 };
    const clean = await cropped(id, "original", box);
    const marked = await cropped(id, "before", box);
    const expected = new Uint8Array(box.width * box.height);
    for (let i = 0; i < clean.length; i++) if (clean[i] !== marked[i]) expected[i >> 2] = 1;
    assert.equal(traceText(clean, box.width, box.height), null, id + " unmarked crop");
    const { hit, area } = check(marked, box.width, box.height, expected, id + " pad=" + pad);
    assert.equal(hit, lab.stampPixels, id + " missed date stamp or shadow");
    if (!pad)
      console.log("PASS", id, hit, "stamp pixels covered,", area, "of", width * height, "pixels selected");
  }
}

if (process.env.TRACE_SWEEP === "1") {
  let n = 0;
  for (const { id } of lab.rows) {
    const { data, info } = await sharp(asset("public/samples/" + id + ".webp"))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    for (const [w, h] of [
      [88, 18],
      [160, 30],
      [290, 70],
      [324, 52],
      [390, 100],
      [150, 92],
      [60, 17],
      [120, 45],
    ]) {
      const roi = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < 115; i++) {
        const x = (i < 40 ? i * 317 : 137 + (i - 40) * 311) % (info.width - w);
        const y = (i < 40 ? i * 113 : 59 + (i - 40) * 163) % (info.height - h);
        for (let row = 0; row < h; row++) {
          const start = ((y + row) * info.width + x) * 4;
          roi.set(data.subarray(start, start + w * 4), row * w * 4);
        }
        assert.equal(traceText(roi, w, h), null, id + " false positive at " + [x, y, w, h].join(","));
        n++;
      }
    }
  }
  console.log("PASS", n, "unmarked photo crops");
}

async function canvasTests(browserName) {
  const browser = await launch(browserName);
  try {
    const page = await browser.newPage();
    const photos = lab.rows.map(({ id }) => [
      id,
      "data:image/webp;base64," + asset("public/samples/" + id + ".webp").toString("base64"),
    ]);
    const results = await page.evaluate(
      async ({ url, photos }) => {
        const { traceText } = await import(url);
        const results = [];
        const image = async (src) => {
          const img = new Image();
          img.src = src;
          await img.decode();
          return img;
        };
        const canvas = (w, h) => {
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          return c.getContext("2d", { willReadFrequently: true });
        };
        const measure = canvas(1, 1);
        async function test(group, font, text, color, background, x, y, w, h, left = 0, top = 0, blur = 4) {
          const ctx = canvas(w, h);
          const ink = canvas(w, h);
          if (typeof background === "string") {
            ctx.fillStyle = background;
            ctx.fillRect(0, 0, w, h);
          } else ctx.drawImage(background, -left, -top);
          const read = (context) => context.getImageData(0, 0, w, h).data;
          if (traceText(read(ctx), w, h)) throw new Error("False positive on clean " + group + " " + text);
          ctx.shadowColor = color.startsWith("#0") ? "#fff8" : "#0005";
          ctx.shadowBlur = blur;
          ctx.shadowOffsetY = 1;
          for (const target of [ink, ctx]) {
            target.font = font;
            target.fillStyle = color;
            target.fillText(text, x, y);
          }
          const alpha = read(ink);
          for (const format of ["raw", "jpeg"]) {
            if (format === "jpeg") {
              const compressed = await image(ctx.canvas.toDataURL("image/jpeg", 0.79));
              ctx.shadowColor = "transparent";
              ctx.drawImage(compressed, 0, 0);
            }
            const mask = traceText(read(ctx), w, h);
            let weight = 0,
              covered = 0,
              area = 0;
            for (let i = 0; i < w * h; i++) {
              weight += alpha[i * 4 + 3];
              if (mask?.[i]) {
                covered += alpha[i * 4 + 3];
                area++;
              }
            }
            results.push({
              group,
              format,
              text,
              font,
              color,
              coverage: covered / weight,
              fraction: area / (w * h),
            });
          }
        }
        // Match the editor's default mark coordinates and font metrics.
        for (const [id, src] of photos) {
          const img = await image(src);
          for (const date of [false, true]) {
            const x = img.width * (date ? 0.74 : 0.075),
              y = img.height * (date ? 0.88 : 0.18);
            const size = Math.round(img.width * (date ? 0.029 : 0.051));
            const font = "bold " + size + "px " + (date ? "monospace" : "Arial, sans-serif");
            const text = date ? "08.16.2024" : "SAMPLE";
            measure.font = font;
            const left = Math.floor(x - 9),
              top = Math.floor(y - size * 0.82 - 6);
            const width = Math.ceil(x + measure.measureText(text).width + 10) - left;
            await test(
              "samples",
              font,
              text,
              date ? "#ffef8e" : "#ffffffcf",
              img,
              x - left,
              y - top,
              width,
              Math.ceil(y + 10) - top,
              left,
              top,
            );
          }
        }
        for (const color of ["#ffffff", "#ffffff90", "#000000", "#0000006b"]) {
          for (const size of [10, 14, 22, 41, 74, 180, 325]) {
            for (const [font, text] of [
              ["bold " + size + "px Arial", "SAMPLE"],
              [size + "px Arial", "2024-08-16"],
              [size + "px Georgia", "Watermark"],
              ["bold " + size + "px monospace", "08.16.2024"],
            ]) {
              const pad = Math.ceil(size * 0.13) + 2;
              measure.font = font;
              const m = measure.measureText(text);
              const w = Math.ceil(m.width) + pad * 2,
                h = Math.ceil(m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) + pad * 2;
              if (w * h > 1500000) continue;
              await test(
                "type",
                font,
                text,
                color,
                color.startsWith("#f") ? "#345678" : "#ede1c4",
                pad,
                pad + m.actualBoundingBoxAscent,
                w,
                h,
                0,
                0,
                Math.min(4, size / 8),
              );
            }
          }
        }
        return results;
      },
      { url, photos },
    );
    for (const group of ["samples", "type"]) {
      for (const format of ["raw", "jpeg"]) {
        const rows = results.filter((r) => r.group === group && r.format === format);
        const mean = rows.reduce((sum, r) => sum + r.coverage, 0) / rows.length;
        console.log(
          browserName,
          group,
          format,
          rows.length,
          "cases, mean ink coverage",
          (100 * mean).toFixed(2) + "%",
        );
        assert.ok(
          rows.every((r) => r.fraction < 0.77),
          group + " mask occupies excessive area",
        );
        assert.ok(mean > 0.96, JSON.stringify(rows.filter((r) => r.coverage < 0.95)));
      }
    }
  } finally {
    await browser.close();
  }
}
for (const name of (process.env.TRACE_BROWSERS || "").split(",").filter(Boolean)) await canvasTests(name);
