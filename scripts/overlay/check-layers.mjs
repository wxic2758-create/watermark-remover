// Deterministic geometry, texture, no-op and optional worker checks.
// No network calls or test photos are needed.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const asset = (name) =>
  readFile(new URL("../../public/" + name, import.meta.url));
let answer;
const worker = {
  self: {
    postMessage(message) {
      if (message !== "ready") answer = message;
    },
  },
  Uint8Array,
  Uint8ClampedArray,
  Float32Array,
  Int16Array,
  Uint32Array,
};
vm.runInNewContext((await asset("layers-v1.js")).toString(), worker);
const bytes = await asset("layers-v1.wasm");
for (const wasm of [bytes, await asset("diagonal-v1.wasm")]) {
  const {
    instance: { exports: model },
  } = await WebAssembly.instantiate(wasm);
  const raw = new Uint8Array(159 * 197 * 4).fill(146);
  const out = worker.predict(model, raw, 159, 197, 4);
  assert.equal(out.length, 4 * 159 * 197);
  assert.ok(out.every(Number.isFinite));
}
const W = 481,
  H = 361,
  n = W * H,
  base = new Uint8Array(n),
  rgba = new Uint8ClampedArray(n * 4).fill(150);
for (const sample of [
  { W: 5, H },
  { W, H, bytes: bytes.subarray(0, 5) },
  { W, H },
]) {
  answer = undefined;
  await worker.self.onmessage({ data: { base, bytes, rgba, ...sample } });
  assert.equal(answer, null);
}
const heat = new Float32Array(n).fill(-9);
const gt = new Uint8Array(n);
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const i = x + y * W;
    const u = x % 120,
      v = y % 90;
    if (
      (u < 12 && v >= 30 && v < 53) ||
      (u >= 44 && u < 51 && v >= 38 && v < 62)
    ) {
      gt[i] = 1;
      if (y >= 90 || x >= 120) heat[i] = 7;
      rgba.fill(192, i * 4, i * 4 + 3);
    }
  }
const grid = worker.tileMask(heat, W, H);
assert.ok(grid);
assert.deepEqual([grid.P, grid.Q], [120, 90]);
const correction = worker.restoreGrid(rgba, W, H, grid.mask, grid.P, grid.Q);
assert.ok(correction);
let sum = 0,
  count = 0;
for (let i = 0; i < n; i++) {
  if (gt[i]) {
    assert.equal(grid.mask[i], 1);
    sum += Math.abs(42 + correction[i * 3]);
    count++;
  }
  if (!grid.mask[i])
    for (let c = 0; c < 3; c++) assert.equal(correction[i * 3 + c], 0);
}
assert.ok(sum / count < 8);
assert.equal(worker.tileMask(new Float32Array(n), W, H), undefined);
console.log(
  "Layer review passed, including odd sizes, blank input, partial grid and color restoration.",
);

// Reject ordinary price strings. Allow sustained bright lettering
// and two groups of amber digits without recognizing the literal text.
function caption(spans, rgb) {
  const z = new Float32Array(n);
  const pixels = new Uint8ClampedArray(4 * n);
  for (let k = 0; k < spans; k++)
    for (let y = H - 36; y < H - 18; y++)
      for (let x = 15 + k * 16; x < 26 + k * 16; x++) {
        z[y * W + x] = 6;
        pixels.set(rgb, 4 * (y * W + x));
      }
  return worker.lowerType(pixels, z, W, H, {
    l: 12,
    r: 12 + spans * 16,
    t: H - 37,
    b: H - 17,
    agree: 230,
    sharp: 120,
  });
}
assert.ok(!caption(7, [255, 255, 255]));
assert.equal(caption(10, [231, 152, 59]), 2);
assert.equal(caption(15, [245, 245, 245]), 2);

// Only a second concentric outline justifies completing a broken seal.
// A single natural arc (wheel, eye, clock) must leave the input unchanged.
function partialSeal(double) {
  const side = 360,
    n = side * side,
    src = new Uint8ClampedArray(n * 4),
    mask = new Uint8Array(n),
    heat = new Float32Array(n).fill(-5);
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const i = y * side + x,
        d = Math.hypot(x + 0.5 - 180, y + 0.5 - 180);
      const ring = Math.abs(d - 81) < 2.5 || (double && Math.abs(d - 68) < 2.5);
      const selected =
        x < 229 && (Math.abs(d - 81) < 4 || (double && Math.abs(d - 68) < 4));
      src.fill(ring ? 184 : 106, i * 4, i * 4 + 3);
      if (selected) {
        mask[i] = 1;
        heat[i] = 5;
      }
    }
  const copy = mask.slice();
  worker.sealRings(src, side, side, mask, heat, {
    l: 98,
    r: 246,
    t: 98,
    b: 263,
    agree: 950,
  });
  if (!double) assert.deepEqual(mask, copy);
  else {
    assert.ok(mask.delta);
    const p = 180 * side + 260;
    assert(!copy[p] && mask[p]);
    assert.ok(Math.abs(src[p * 4] + mask.delta[p * 3] - 106) < 12);
  }
}
partialSeal(false);
partialSeal(true);

// An already complete repeat must avoid unnecessary second-pass inference.
// When a clipped copy is missing, keep the fallback until the independent
// detector agrees with the rest of the pattern.
assert.equal(worker.hasRepeatGaps(gt, W, H), false);
const partial = gt.slice();
for (let row = 0; row < 90; row++) partial.fill(0, row * W, row * W + 120);
assert.equal(worker.hasRepeatGaps(partial, W, H), true);
assert.equal(
  worker.select(
    rgba,
    W,
    H,
    new Float32Array(n).fill(-9),
    new Float32Array((W >> 1) * (H >> 1)).fill(-9),
    partial,
    true,
  ),
  null,
);
assert.equal(
  worker.neutralGrid(new Uint8ClampedArray(640 * 480 * 4).fill(70), 640, 480),
  undefined,
);
// Synthetic consensus from two scales. A missing line in the original
// proposal must not create a new mask.
const diagonal = new Uint8ClampedArray(640 * 480 * 4).fill(182);
const prior = new Uint8Array(640 * 480);
const emptyPrior = prior.slice();
for (let y = 0; y < 480; y++)
  for (let x = 120; x < 520; x++) {
    const i = y * 640 + x;
    if (x % 40 > 10 || Math.abs(y - 350 + x * 0.35) > 24) continue;
    diagonal.fill(108, 4 * i, 4 * i + 3);
    if (x > 240) prior[i] = 1;
  }
const infer = worker.predict;
try {
  worker.predict = (_, pixels, width, height) => {
    const size = width * height;
    const result = new Float32Array(4 * size).fill(0.35);
    for (let i = 0; i < size; i++) result[i] = pixels[4 * i] < 142 ? 6 : -7;
    return result;
  };
  assert.equal(
    worker.slantedInk({}, diagonal, 640, 480, emptyPrior),
    undefined,
  );
  const joined = worker.slantedInk({}, diagonal, 640, 480, prior);
  const missed = 293 * 640 + 164;
  assert.ok(joined && joined[missed] && joined.delta[missed * 3] > 50);
  assert.equal(joined[50 * 640 + 164], 0);
} finally {
  worker.predict = infer;
}

// Only a compatible caller gets timing events. A network failure must keep
// the first-pass selection and a successful download may improve it.
const wideBytes = await asset("diagonal-v1.wasm");
for (const reportLoading of [false, true]) {
  for (const available of [false, true]) {
    const events = [];
    let budget, cleared = false;
    worker.self.postMessage = message => events.push(message);
    worker.predict = () => new Float32Array(n);
    worker.select = () => Object.assign(new Uint8Array(n), { slanted: true, 0: 1 });
    worker.slantedInk = () => Object.assign(new Uint8Array(n), { 1: 1 });
    worker.AbortController = AbortController;
    worker.setTimeout = (_, ms) => { budget = ms; };
    worker.clearTimeout = () => { cleared = true; };
    worker.fetch = async () => ({ ok: available, arrayBuffer: async () => wideBytes });
    await worker.self.onmessage({ data: { base, bytes, rgba, W, H, reportLoading } });
    const result = events.pop();
    assert.deepEqual(events, reportLoading ? ["ready", "loading", "ready"] : ["ready"]);
    assert.equal(budget, reportLoading ? 14000 : 2600);
    assert.equal(cleared, true);
    assert.equal(result.extended[available ? 1 : 0], 1);
  }
}
