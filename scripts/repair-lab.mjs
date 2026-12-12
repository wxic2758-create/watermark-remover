// Run with node --experimental-strip-types scripts/repair-lab.mjs [--check] from the repo root.
// Synthetic seven-segment digits avoid platform font differences. The fixture generator only reads local sample files.
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { zipSync, unzipSync } from "fflate";
import { inpaintImageDataAsync } from "../lib/repair/inpaint.ts";

const width = 336;
const height = 192;
const raw = { width, height, channels: 4 };
const date = "2024-07-18";
const box = { x: 88, y: 81, width: 160, height: 30 };
const samples = [
  { id: "studio", title: "Shoelaces", left: 377, top: 282 },
  { id: "summit", title: "Shoreline", left: 641, top: 395 },
  { id: "pet", title: "Fur and fabric", left: 634, top: 718 },
  { id: "van", title: "Blue sky", left: 32, top: 75 },
];
const check = process.argv.includes("--check");
const files = new Map();
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const count = (bits) => bits.reduce((a, b) => a + b, 0);

function stencil() {
  const rectangles = [
    [0, 0, 12, 3],
    [9, 0, 3, 12],
    [9, 9, 3, 12],
    [0, 18, 12, 3],
    [0, 9, 3, 12],
    [0, 0, 3, 12],
    [0, 9, 12, 3],
  ];
  const glyphs = {
    0: "abcdef",
    1: "bc",
    2: "abged",
    4: "fgbc",
    7: "abc",
    8: "abcdefg",
    "-": "g",
  };
  const marks = new Uint8Array(width * height);
  for (const [index, char] of [...date].entries()) {
    for (const stroke of glyphs[char]) {
      const [x, y, w, h] = rectangles[stroke.charCodeAt(0) - 97];
      for (let dy = 0; dy < h; dy++) {
        const offset = (85 + y + dy) * width + 94 + 15 * index + x;
        marks.fill(1, offset, offset + w);
      }
    }
  }
  const rectangle = new Uint8Array(width * height);
  const ink = new Uint8Array(width * height);
  const traced = new Uint8Array(width * height);
  for (let i = 0; i < marks.length; i++) {
    const x = i % width;
    const y = Math.floor(i / width);
    if (
      x >= box.x &&
      x < box.x + box.width &&
      y >= box.y &&
      y < box.y + box.height
    )
      rectangle[i] = 1;
    if (marks[i]) ink[i] = 2;
    else if (marks[i - width - 1]) ink[i] = 1;
    if (ink[i]) {
      for (let j = -1; j <= 1; j++) {
        traced.fill(1, i + j * width - 1, i + j * width + 2);
      }
    }
  }
  assert(traced.every((v, i) => !v || rectangle[i]));
  return { ink, rectangle, traced };
}

function stamp(clean, ink) {
  const copy = clean.slice();
  for (let i = 0; i < ink.length; i++) {
    if (ink[i])
      copy.set(ink[i] === 2 ? [255, 209, 75, 255] : [37, 17, 0, 255], 4 * i);
  }
  return copy;
}

function measure(clean, edited, mask, ink) {
  let maskError = 0;
  let inkError = 0;
  let outsideChanges = 0;
  for (let i = 0; i < mask.length; i++) {
    const j = 4 * i;
    let error = 0;
    for (let c = 0; c < 3; c++) error += Math.abs(clean[j + c] - edited[j + c]);
    if (!mask[i] && (error || clean[j + 3] !== edited[j + 3])) outsideChanges++;
    if (mask[i]) maskError += error;
    if (ink[i]) inkError += error;
  }
  assert.equal(outsideChanges, 0, "A pixel outside the selection changed");
  return { maskError, inkError, outsideChanges };
}

async function save(id, data) {
  const bytes = await sharp(data, { raw })
    .webp({ lossless: true, effort: 4 })
    .toBuffer();
  const decoded = await sharp(bytes).ensureAlpha().raw().toBuffer();
  assert(
    Buffer.from(data).equals(decoded),
    "A lossless preview must exactly match the tested pixels",
  );
  files.set("public/lab/" + id + ".webp", bytes);
}

const { ink, rectangle, traced } = stencil();
const masks = { rectangle, brush: traced };
const stampPixels = count(ink.map((v) => +!!v));
const maskPixels = { rectangle: count(rectangle), brush: count(traced) };
const rows = [];

for (const [method, mask] of Object.entries(masks)) {
  const data = new Uint8ClampedArray(width * height * 4);
  mask.forEach((v, i) => data.set([v * 255, v * 255, v * 255, 255], i * 4));
  await save(method, data);
}
for (const sample of samples) {
  const { id, left, top } = sample;
  const input = await readFile("public/samples/" + id + ".webp");
  const original = new Uint8ClampedArray(
    await sharp(input)
      .extract({ left, top, width, height })
      .ensureAlpha()
      .raw()
      .toBuffer(),
  );
  const before = stamp(original, ink);
  assert.equal(
    count(
      ink.map((_, i) =>
        Number(
          original[4 * i] !== before[4 * i] ||
            original[4 * i + 1] !== before[4 * i + 1] ||
            original[4 * i + 2] !== before[4 * i + 2],
        ),
      ),
    ),
    stampPixels,
  );
  await save(id + "-original", original);
  await save(id + "-before", before);
  const row = { ...sample, sha256: hash(input) };
  for (const [method, mask] of Object.entries(masks)) {
    const result = await inpaintImageDataAsync(
      before.slice(),
      width,
      height,
      mask.slice(),
    );
    row[method] = measure(original, result, mask, ink);
    await save(id + "-" + method, result);
    console.log(
      id,
      method,
      "mask MAE",
      (row[method].maskError / (3 * maskPixels[method])).toFixed(2),
      "date MAE",
      (row[method].inkError / (3 * stampPixels)).toFixed(2),
      "outside",
      row[method].outsideChanges,
    );
  }
  rows.push(row);
}

const data = {
  width,
  height,
  date,
  box,
  stampPixels,
  maskPixels,
  engine: hash(await readFile("lib/repair/inpaint.ts")),
  rows,
};
files.set(
  "lib/repair-lab.json",
  Buffer.from(JSON.stringify(data, null, 2) + "\n"),
);

// Export the exact measured rasters, plus integer totals for independent scoring.
const csv = [
  "sample,mask,width,height,cropLeft,cropTop,datePixels,maskPixels,dateAbsoluteErrorSum,maskAbsoluteErrorSum,dateMAE,maskMAE,changedOutside",
];
for (const row of rows) {
  for (const method of Object.keys(masks)) {
    const { inkError, maskError, outsideChanges } = row[method];
    csv.push(
      [
        row.id,
        method,
        width,
        height,
        row.left,
        row.top,
        stampPixels,
        maskPixels[method],
        inkError,
        maskError,
        (inkError / (3 * stampPixels)).toFixed(6),
        (maskError / (3 * maskPixels[method])).toFixed(6),
        outsideChanges,
      ].join(","),
    );
  }
}
files.set("public/lab/metrics.csv", Buffer.from(csv.join("\r\n") + "\r\n"));
const entries = {
  "readme.txt": Buffer.from(
    [
      "WatermarkRemoverNow | Photo repair lab",
      "Each sample is a crop of an AI-generated image. Crop positions are zero-based from the top left.",
      "Inputs are named *-before, known references *-original, and engine outputs *-rectangle or *-brush.",
      "White in the mask files marks the selected pixels. The trace includes a one-pixel margin.",
      "To find the date pixels, compare the before file to its original and include the shadow.",
      "For each date or mask pixel, sum absolute RGB channel differences between a repair and its original.",
      "Divide that sum by three times the number of included pixels for mean absolute error (MAE).",
      "changedOutside counts pixels with any RGBA channel changed outside the selection.",
      "All WebP images in this archive are lossless. Numerical results cover these examples only.",
    ].join("\n"),
  ),
};
for (const [path, bytes] of files)
  entries[path.split("/").pop()] = new Uint8Array(bytes);
const zip = zipSync(entries, { level: 0, mtime: new Date(2024, 6, 18) });
if (check) {
  const archive = unzipSync(await readFile("public/lab/repair-test.zip"));
  assert.deepEqual(Object.keys(archive).sort(), Object.keys(entries).sort());
  for (const [file, bytes] of Object.entries(entries)) {
    assert(
      Buffer.from(archive[file]).equals(bytes),
      "Mismatched file in test archive " + file,
    );
  }
} else files.set("public/lab/repair-test.zip", zip);

if (!check) await mkdir("public/lab", { recursive: true });
for (const [path, bytes] of files) {
  if (check)
    assert(
      bytes.equals(await readFile(path)),
      "Lab artifact changed. Rerun scripts/repair-lab.mjs and review " + path,
    );
  else await writeFile(path, bytes);
}
console.log(
  (check ? "Verified" : "Generated") +
    " " +
    (files.size + Number(check)) +
    " files",
);
