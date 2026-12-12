// node --experimental-strip-types scripts/hero-demo.mjs [--check]
// For the public demo only. The editor uses the exact same full-resolution input
// and binary selection. No reference pixels are supplied to the repair algorithm.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { inpaintImageDataAsync } from "../lib/repair/inpaint.ts";

const width = 1280,
  height = 960;
const raw = { width, height, channels: 4 };
const check = process.argv.includes("--check");
const dir = "public/demo/";
const previewOptions = { quality: 83, effort: 5, smartSubsample: true };
const reference = await sharp("public/samples/van.webp")
  .ensureAlpha()
  .raw()
  .toBuffer();
assert.equal(reference.length, 4 * width * height);

async function makeInput() {
  const symbol = (await readFile("public/brand/overlay.svg", "utf8"))
    .replace(/<\/?svg[^>]*>/g, "")
    .trim();
  // Space the rows apart so the local engine can repair each stamp at its
  // native scale. The design avoids the fine outlines of the tires and lamps.
  const centers = [
    [54, 50],
    [464, 50],
    [874, 50],
    [1284, 50],
    [140, 222],
    [550, 222],
    [960, 222],
    [1370, 222],
    [178, 423],
    [602, 438],
    [972, 429],
    [-82, 610],
    [338, 610],
    [740, 616],
    [1210, 616],
    [85, 815],
    [474, 815],
    [866, 815],
    [1250, 815],
  ];
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="960">' +
    centers
      .map(
        ([x, y]) =>
          '<g transform="translate(' +
          x +
          "," +
          y +
          ') rotate(-23) scale(1.89) translate(-95,-48)">' +
          symbol +
          "</g>",
      )
      .join("") +
    "</svg>";
  const overlay = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer();
  const marked = new Uint8ClampedArray(reference);
  const ink = Buffer.alloc(reference.length);
  for (let p = 0; p < ink.length; p += 4) {
    if (!overlay[p + 3]) continue;
    const alpha = (0.67 * overlay[p + 3]) / 255;
    for (let c = 0; c < 3; c++)
      marked[p + c] = reference[p + c] * (1 - alpha) + 255 * alpha;
    ink.set([255, 76, 37, 255], p);
  }
  await mkdir(dir, { recursive: true });
  await sharp(marked, { raw })
    .webp({ lossless: true, effort: 5 })
    .toFile(dir + "input.webp");
  await sharp(ink, { raw })
    .png({ palette: true, colours: 2, dither: 0, compressionLevel: 9 })
    .toFile(dir + "selection.png");
}

async function load(name) {
  const { data, info } = await sharp(dir + name)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(info.width, width);
  assert.equal(info.height, height);
  return new Uint8ClampedArray(data);
}

if (!check) await makeInput();
// Read the full reference input and selection. With --check there is no dependency
// on the system font used to rasterize the brand overlay during generation.
const input = await load("input.webp");
const selection = await load("selection.png");
const mask = new Uint8Array(width * height);
let total = 0;
for (let i = 0; i < mask.length; i++) {
  const p = i * 4;
  if (selection[p + 3]) {
    assert(
      selection[p] === 255 &&
        selection[p + 1] === 76 &&
        selection[p + 2] === 37 &&
        selection[p + 3] === 255,
    );
    mask[i] = 1;
    total++;
  } else {
    for (let c = 0; c < 4; c++) assert.equal(input[p + c], reference[p + c]);
  }
}
assert(total > 0);
// Only the pixels under the selection differ from samples/van.webp. Their
// original RGB plus a binary alpha channel also carries the exact selection.
const layer = Buffer.from(input);
for (let i = 0; i < mask.length; i++) {
  if (!mask[i]) layer.writeUInt32LE(0, i * 4);
}
const marks = await sharp(layer, { raw }).webp({ lossless: true, effort: 6 }).toBuffer();
if (check) assert(marks.equals(await readFile(dir + "marks.webp")), "Stale camper layer");
else await writeFile(dir + "marks.webp", marks);
const start = performance.now();
const result = await inpaintImageDataAsync(input, width, height, mask);
const elapsed = performance.now() - start;
let changed = 0;
for (let i = 0; i < mask.length; i++) {
  const p = i * 4;
  if (
    result[p] !== input[p] ||
    result[p + 1] !== input[p + 1] ||
    result[p + 2] !== input[p + 2] ||
    result[p + 3] !== input[p + 3]
  ) {
    assert(mask[i], "Unexpected change outside the selection");
    changed++;
  }
}
assert(changed > 0);
assert(
  !Buffer.from(result).equals(reference),
  "The after image must be an actual repair",
);
let bytes = 0;
for (const [view, pixels] of [
  ["before", input],
  ["after", result],
]) {
  const name = dir + view + ".webp";
  const encoded = await sharp(pixels, { raw }).webp(previewOptions).toBuffer();
  bytes += encoded.length;
  if (check)
    assert(encoded.equals(await readFile(name)), "Stale preview " + name);
  else await writeFile(name, encoded);
}
assert(bytes < 500000);
console.log({
  width,
  height,
  selected: total,
  changed,
  repairMs: Math.round(elapsed),
  previewBytes: bytes,
});
