import assert from "node:assert/strict";
import { inspect, paintTouchUp } from "../components/studio/inspect.ts";

// Use a controlled one-pixel rim crossing two horizontal read strips.
const w = 1200,
  h = 340,
  mask = new Uint8ClampedArray(w * h * 4),
  data = new Uint8ClampedArray(w * h * 4);
const at = (x, y) => 4 * (y * w + x);
for (let i = 0; i < data.length; i += 4) data.set([62, 80, 91, 255], i);
for (let y = 148; y <= 173; y++)
  for (let x = 590; x <= 620; x++) mask[at(x, y) + 3] = 255;
const read = (a, x, y, width, height) => {
  const array = new Uint8ClampedArray(width * height * 4);
  for (let j = 0; j < height; j++)
    array.set(a.subarray(at(x, y + j), at(x + width, y + j)), j * width * 4);
  return array;
};
const ctx = {
  getImageData: (...args) => ({ data: read(data, ...args) }),
  putImageData: (r, x, y) => {
    for (let j = 0; j < 150; j++)
      data.set(r.data.subarray(j * 210 * 4, (j + 1) * 210 * 4), at(x, y + j));
  },
};
const scan = () =>
  inspect({ width: w, height: h, getContext: () => ctx }, (top, rows) =>
    read(mask, 0, top, w, rows),
  );
assert.equal(scan().risk, null);
data.set([255, 255, 255, 255], at(621, 156));
assert.equal(scan().points.length, 0);
for (let y = 148; y <= 173; y++) data.set([225, 235, 244, 255], at(621, y));
const original = data.slice(),
  detail = scan();
assert.equal(detail.risk, "fringe");
assert.equal(detail.points.length, 24);
assert.deepEqual(original, data);
let preview = read(data, detail.x, detail.y, detail.width, detail.height);
paintTouchUp(
  { getImageData: () => ({ data: preview }), putImageData: () => {} },
  detail,
  true,
);
assert.deepEqual(original, data);
paintTouchUp(ctx, detail);
assert.deepEqual(
  preview,
  read(data, detail.x, detail.y, detail.width, detail.height),
);
for (let y = 149; y < 173; y++) original.set([62, 80, 91, 255], at(621, y));
assert.deepEqual(data, original);
for (let y = 148; y <= 173; y++) {
  data.set([215, 220, 214, 255], at(621, y));
  data.set([163, 170, 183, 255], at(622, y));
}
assert.equal(scan().points.length, 0);
// A manual box may leave a narrow gap, and the repaired interior can bleed.
const clean = data.slice();
const guide = {
  getContext: () => ({
    getImageData: (...args) => ({ data: read(clean, ...args) }),
  }),
};
for (const gap of [0, 1]) {
  for (let y = 148; y <= 173; y++) {
    data.set([110, 135, 150, 255], at(620, y));
    data.set([62, 80, 91, 255], at(621, y));
    data.set([62, 80, 91, 255], at(622, y));
    data.set([215, 220, 214, 255], at(621 + gap, y));
  }
  const match = inspect(
    { width: w, height: h, getContext: () => ctx },
    (top, rows) => read(mask, 0, top, w, rows),
    guide,
  );
  assert.equal(match.risk, "fringe");
  assert(match.points.every((p) => p.x === 621 + gap));
}
mask.fill(0);
assert.equal(scan(), undefined);
console.log(
  "Local review, exact preview, sparse correction and boundary protection passed.",
);
