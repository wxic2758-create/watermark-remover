// Same-origin, photo-local inference. No image data leaves this worker.
self.onmessage = async ({ data: { rgba, w, h } }) => {
  try {
    const response = await fetch("/overlay-v1.wasm", { credentials: "omit" });
    if (!response.ok) throw Error();
    const {
      instance: { exports: model },
    } = await WebAssembly.instantiate(await response.arrayBuffer());
    new Uint8Array(model.memory.buffer, model.input(), rgba.length).set(rgba);
    const ptr = model.infer(w, h);
    if (!ptr) throw Error();
    const heat = new Float32Array(model.memory.buffer, ptr, w * h);
    const marks = regions(heat, w, h, rgba);
    if (marks.filter((m) => !m.repeatOnly).length < 3)
      for (const mark of marks) completeColor(mark, rgba, w, h);
    self.postMessage(marks);
  } catch {
    self.postMessage([]);
  }
};
// Join nearby strokes at preview scale. Sparse high scores on fur,
// rocks and foliage are insufficient to propose a selection.
function regions(heat, w, h, rgba) {
  const seen = new Uint8Array(w * h),
    queue = new Int32Array(w * h),
    out = [];
  for (let i = 0; i < heat.length; i++) {
    if (seen[i] || heat[i] < 1.9) continue;
    let n = 1,
      strong = 0,
      core = 0,
      l = w,
      t = h,
      r = 0,
      b = 0;
    queue[0] = i;
    seen[i] = 1;
    for (let a = 0; a < n; a++) {
      const j = queue[a],
        x = j % w,
        y = Math.floor(j / w);
      if (heat[j] > 2.5) strong++;
      if (heat[j] > 1.4) core++;
      l = Math.min(l, x);
      t = Math.min(t, y);
      r = Math.max(r, x);
      b = Math.max(b, y);
      for (let v = Math.max(0, y - 4); v <= Math.min(h - 1, y + 4); v++)
        for (let u = Math.max(0, x - 9); u <= Math.min(w - 1, x + 9); u++) {
          const k = v * w + u;
          if (!seen[k] && heat[k] > 0.65) {
            seen[k] = 1;
            queue[n++] = k;
          }
        }
    }
    const area = (r - l + 1) * (b - t + 1);
    if (
      core < 78 ||
      strong < 150 ||
      n < 125 ||
      n < area * 0.07 ||
      area > w * h * 0.18 ||
      r - l < 13 ||
      b - t < 6
    )
      continue;
    // A stamp can have a faint ring outside a stronger central symbol.
    // Grow only through nearby positive contours, never fill a bounding box.
    const stamp = b - t > 25 && r - l < (b - t) * 1.65;
    const cx = (l + r) / 2,
      cy = (b + t) / 2,
      rx = (r - l) / 2,
      ry = (b - t) / 2;
    const solid = stamp && strong > 200 && Math.min(rx, ry) > 18;
    const pad = stamp ? Math.min(22, Math.ceil((r - l) * 0.24)) : 10;
    l = Math.max(0, l - pad);
    t = Math.max(0, t - (stamp ? pad : 6));
    r = Math.min(w - 1, r + pad);
    b = Math.min(h - 1, b + (stamp ? pad : 6));
    const width = r - l + 1,
      height = b - t + 1,
      mask = new Uint8Array(width * height);

    for (let j = 0; j < n; j++) {
      const x = (queue[j] % w) - l,
        y = Math.floor(queue[j] / w) - t;
      mask[y * width + x] = 1;
    }
    // Do not let faint neighboring texture grow indefinitely along
    // long labels. Rings need more room to close around their symbol.
    const seeds = n;
    for (let j = 0; j < n && (stamp || j < seeds || width < height * 6); j++) {
      const x = queue[j] % w,
        y = Math.floor(queue[j] / w);
      for (let v = Math.max(t, y - 3); v <= Math.min(b, y + 3); v++)
        for (let u = Math.max(l, x - 3); u <= Math.min(r, x + 3); u++) {
          const idx = (v - t) * width + u - l;
          const inner =
            solid && ((u - cx) / rx) ** 2 + ((v - cy) / ry) ** 2 < 1.14;
          if (
            !mask[idx] &&
            heat[v * w + u] > (inner ? -5.6 : stamp ? -2.85 : -2.2)
          ) {
            mask[idx] = 1;
            queue[n++] = v * w + u;
          }
        }
    }
    if (n > area * 1.8 || n > w * h * 0.06) continue;
    // For a pale stamp, avoid extending the repair across dark outlines
    // or seams just because they touch a predicted stroke.
    const light = (i) =>
      Math.min(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
    let brightness = 0,
      anchors = 0,
      chroma = 0;
    if (solid || width > height * 3)
      for (let j = 0; j < n; j++)
        if (heat[queue[j]] > 2.5) {
          const k = queue[j] * 4;
          anchors++;
          brightness += light(queue[j]);
          chroma +=
            Math.max(rgba[k], rgba[k + 1], rgba[k + 2]) - light(queue[j]);
        }
    if (anchors) {
      brightness /= anchors;
      chroma /= anchors;
    }

    const floor =
      solid && brightness > 160 && chroma < 94
        ? brightness * 0.67
        : brightness > 195 && chroma < 45
          ? brightness * 0.76
          : 0;
    if (floor) mask.fill(0);
    // Small halo covers antialiasing at the original photo scale.
    for (let j = 0; j < n; j++) {
      const x = queue[j] % w,
        y = Math.floor(queue[j] / w);
      if (
        floor &&
        light(queue[j]) < floor &&
        heat[queue[j]] < (solid ? 1 : 2.5)
      )
        continue;
      for (let v = Math.max(t, y - 1); v <= Math.min(b, y + 1); v++)
        for (let u = Math.max(l, x - 1); u <= Math.min(r, x + 1); u++)
          mask[(v - t) * width + u - l] = 1;
    }
    // A few strong responses on skylines and foliage can seed a search
    // for repeating motifs, but should not become standalone selections.
    // Compact filled shapes are often hardware, rivets or perforations.
    const compact =
      stamp &&
      Math.max(width, height) <= 80 &&
      mask.reduce((sum, pixel) => sum + pixel, 0) > mask.length * 0.42;
    const repeatOnly =
      compact ||
      (strong < 490 &&
        (strong < 225 ||
          width < height * 1.94 ||
          (width * height > 12000 && strong < 380)));
    if (solid && !repeatOnly)
      completeRim(mask, width, height, light, l, t, w, h);
    out.push({
      mask,
      width,
      height,
      left: l,
      top: t,
      score: strong,
      repeatOnly,
    });
  }
  // Smaller emblems near a corner may coexist with a larger central mark.
  function relativeFloor(o) {
    const x = o.left + o.width / 2,
      y = o.top + o.height / 2;
    const corner =
      Math.min(x, w - x) < w * 0.25 && Math.min(y, h - y) < h * 0.25;
    return corner &&
      Math.max(o.width, o.height) < Math.min(o.width, o.height) * 1.6
      ? 0.16
      : 0.48;
  }
  out.sort((a, b) => b.score - a.score);
  return out
    .filter(
      (o, i) =>
        i === 0 ||
        (o.score >= out[0].score * relativeFloor(o) &&
          !out
            .slice(0, i)
            .some(
              (a) =>
                Math.abs(a.left + a.width / 2 - o.left - o.width / 2) <
                  (a.width + o.width) * 0.25 &&
                Math.abs(a.top + a.height / 2 - o.top - o.height / 2) <
                  (a.height + o.height) * 0.25,
            )),
    )
    .slice(0, 6);
}

// A translucent stamp can lose parts of its rim where the background
// changes. Require a consistent light ridge around most of a circle,
// with support in every quadrant, before completing a broken arc.
function completeRim(mask, width, height, light, left, top, stride, rows) {
  const size = Math.min(width, height);
  if (size < 52 || Math.max(width, height) > 220) return;
  const rays = Array.from({ length: 64 }, (_, i) => {
    const a = (Math.PI * i) / 32;
    return [Math.cos(a), Math.sin(a)];
  });
  const at = (x, y) =>
    light((top + Math.round(y)) * stride + left + Math.round(x));
  let score = 0,
    rim;
  function test(x, y, r) {
    if (
      Math.min(x, y, width - 1 - x, height - 1 - y) < r + 2 ||
      Math.min(left + x, top + y, stride - left - x - 1, rows - top - y - 1) <
        r + 4
    )
      return;
    let sum = 0,
      support = 0,
      hits = 0;
    for (let i = 0; i < 64; i++) {
      const [dx, dy] = rays[i];
      const a = x + r * dx,
        b = y + r * dy;
      const contrast =
        at(a, b) -
        Math.max(at(a - 4 * dx, b - 4 * dy), at(a + 4 * dx, b + 4 * dy));
      if (contrast > 18) {
        hits++;
        sum += Math.min(85, contrast);
        if (mask[Math.round(b) * width + Math.round(a)]) support++;
      }
      if (i % 16 === 15) {
        if (hits < 8) return;
        hits = 0;
      }
    }
    if (support >= 25 && sum > Math.max(score, 64 * 27)) {
      score = sum;
      rim = { x, y, r };
    }
  }
  for (let r = Math.floor(size * 0.23); r < size * 0.47; r += 2)
    for (let y = r + 4; y < height - r - 4; y += 2)
      for (let x = r + 4; x < width - r - 4; x += 2) test(x, y, r);
  if (!rim) return;
  const { x, y, r } = rim;
  for (let cy = y - 2; cy <= y + 2; cy += 0.5)
    for (let cx = x - 2; cx <= x + 2; cx += 0.5)
      for (let radius = r - 2; radius <= r + 2; radius += 0.5)
        test(cx, cy, radius);
  const primary = rim;
  const radii = [primary.r];
  score = 0;
  for (
    let radius = Math.max(10, primary.r * 0.6);
    radius <= primary.r * 1.45;
    radius += 0.5
  )
    if (Math.abs(radius - primary.r) > 6) test(primary.x, primary.y, radius);
  if (score > 0) radii.push(rim.r);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const distance = Math.hypot(i - primary.x, j - primary.y);
      if (radii.some((radius) => Math.abs(distance - radius) < 4.2))
        mask[j * width + i] = 1;
    }
}

// A missed sliver of saturated ink can be copied repeatedly by the repair
// engine. Extend only a compact mark's distinctive, connected color into
// the visible review mask. Never silently paint outside that selection.
function completeColor(mark, rgba, w, h) {
  const { width, height, left, top, mask, score, repeatOnly } = mark;
  if (
    repeatOnly ||
    score < 700 ||
    Math.max(width, height) > Math.min(width, height) * 1.85 ||
    width * height > 36000
  )
    return;
  const pad = 36,
    x0 = Math.max(0, left - pad),
    y0 = Math.max(0, top - pad);
  const W = Math.min(w, left + width + pad) - x0,
    H = Math.min(h, top + height + pad) - y0;
  const region = new Uint8Array(W * H),
    hue = new Int8Array(W * H).fill(-1);
  const inside = new Int32Array(24),
    outside = new Int32Array(24);
  let ink = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x,
        u = x + x0 - left,
        v = y + y0 - top;
      if (u >= 0 && u < width && v >= 0 && v < height && mask[v * width + u]) {
        region[i] = 1;
        ink++;
      }
      const k = ((y + y0) * w + x + x0) * 4,
        r = rgba[k],
        g = rgba[k + 1],
        b = rgba[k + 2];
      if (Math.max(r, g, b) - Math.min(r, g, b) < 85) continue;
      const bin =
        Math.round(
          (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 12) / Math.PI +
            24,
        ) % 24;
      hue[i] = bin;
      if (region[i]) inside[bin]++;
      else outside[bin]++;
    }
  const distinctive = inside.map((n, i) =>
    Number(n > ink * 0.055 && n > outside[i] * 2),
  );
  // Include a neighboring hue only when supported within the detection.
  for (const [i, seed] of distinctive.slice().entries())
    if (seed)
      for (const j of [(i + 1) % 24, (i + 23) % 24])
        if (inside[j] > ink * 0.04 && outside[j] < inside[i] * 1.5)
          distinctive[j] = 1;
  const queue = new Int32Array(W * H);
  let count = 0;
  for (let i = 0; i < region.length; i++)
    if (region[i] && distinctive[hue[i]]) queue[count++] = i;
  if (count < ink * 0.12) return;
  const start = count;
  for (let j = 0; j < count; j++) {
    const i = queue[j];
    for (const d of [-W, W, -1, 1]) {
      const k = i + d;
      if (region[k] || !distinctive[hue[k]] || Math.abs((k % W) - (i % W)) > 1)
        continue;
      region[k] = 1;
      queue[count++] = k;
      if (count - start > ink * 0.55) return;
    }
  }
  if (count === start) return;
  for (let i = start; i < count; i++) {
    const k = queue[i];
    for (const d of [-W, W, -1, 1])
      if (Math.abs(((k + d) % W) - (k % W)) <= 1) region[k + d] = 1;
  }
  Object.assign(mark, { left: x0, top: y0, width: W, height: H, mask: region });
}
