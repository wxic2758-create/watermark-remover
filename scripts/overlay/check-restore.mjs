// Regressions for visibly incomplete dark captions, independently of the
// editor. Synthetic ink and known background, with no customer photos.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import sharp from "sharp";

const resource = (name) =>
  readFile(new URL("../../public/" + name, import.meta.url));
const code = await resource("restore-v2.js");
const bytes = await resource("restore-v2.wasm");
const w = 768,
  h = 182,
  n = w * h;
const clean = new Uint8ClampedArray(4 * n);
const rgba = new Uint8ClampedArray(4 * n);
const mask = new Uint8Array(n);
// Paths avoid differences between fonts installed in CI and on the Mac.
const ink = await sharp(
  Buffer.from(`<svg width="768" height="182" xmlns="http://www.w3.org/2000/svg"><g transform="translate(170 56)" fill="white">
<path d="M0 0H54V13H33V70H20V13H0ZM63 0H111V13H77V28H109V41H77V57H111V70H63ZM120 0H135L150 24L165 0H180L158 35L180 70H165L150 46L135 70H120L142 35ZM186 0H240V13H219V70H206V13H186Z"/>
<path fill-rule="evenodd" d="M251 0H265V45Q265 59 279 59Q293 59 293 45V0H307V45Q307 71 279 71Q251 71 251 45ZM319 0H348Q373 0 373 21Q373 37 358 42L377 70H360L343 44H333V70H319ZM333 12V32H346Q359 32 359 22Q359 12 346 12ZM386 0H434V13H400V28H432V41H400V57H434V70H386Z"/>
</g></svg>`),
)
  .extractChannel(3)
  .raw()
  .toBuffer();
for (let i = 0; i < n; i++) {
  const x = i % w,
    y = Math.floor(i / w);
  const shade =
    44 + 16 * Math.sin(x / 41) + 9 * Math.cos(y / 31) + ((x * 5 + y * 13) % 7);
  for (let c = 0; c < 3; c++) {
    const j = 4 * i + c;
    clean[j] = shade + c * 6;
    rgba[j] = clean[j] + ((10 - clean[j]) * 0.54 * ink[i]) / 255;
  }
  clean[4 * i + 3] = rgba[4 * i + 3] = 255;
  mask[i] = Number(ink[i] > 0 && x < 510);
}
async function inspect(pixels, search = false, offline = false) {
  let result;
  const self = {
    postMessage: (v) => {
      result = v;
    },
  };
  runInNewContext(code.toString(), {
    self,
    fetch: async (url) => {
      if (offline || url !== "/restore-v2.wasm") throw Error("unavailable");
      return new Response(bytes);
    },
  });
  await self.onmessage({
    data: {
      w,
      h,
      rgba: pixels,
      mask: search ? new Uint8Array(n) : mask,
      search,
    },
  });
  return result;
}
for (const search of [false, true]) {
  const result = await inspect(rgba, search);
  assert.ok(result?.delta);
  let before = 0,
    after = 0,
    total = 0,
    hit = 0,
    extra = 0;
  for (let i = 0; i < n; i++) {
    const selected = result.extended[i];
    if (ink[i] > 40) {
      total++;
      hit += selected;
    } else extra += selected;
    for (let c = 0; c < 3; c++) {
      const j = 4 * i + c;
      const delta = result.delta[3 * i + c];
      if (!selected) assert.equal(delta, 0);
      before += Math.abs(rgba[j] - clean[j]);
      after += Math.abs(rgba[j] + delta - clean[j]);
    }
  }
  assert.ok(
    hit > total * 0.94 && extra < total,
    "recover missing letters without selecting the whole box",
  );
  assert.ok(after < before * 0.45, "preserve the known background");
}
assert.equal(await inspect(clean, true), null);
assert.equal(await inspect(rgba, false, true), null);
console.log(
  "Caption restoration, search, clean control and offline fallback passed",
);
