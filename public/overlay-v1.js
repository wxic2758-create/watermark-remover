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
    for (const m of marks) refine(m, rgba, w, h);
    if (marks.every((m) => m.repeatOnly))
      marks.push(...(await shadows(rgba, w, h).catch(() => [])));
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
      strong < 110 ||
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
    if (n > w * h * 0.06) continue;
    const weak = n > area * 1.8 || strong < 150;
    if (weak) {
      mask.fill(0);
      let keep = seeds;
      for (let j = seeds; j < n; j++)
        if (heat[queue[j]] > -2.2) queue[keep++] = queue[j];
      n = keep;
    }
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
      weak ||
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
      weak,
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
  extendLine(out, w, h, rgba, heat);
  out.sort((a, b) => b.score - a.score);
  const eligible = out.filter((o) => !o.weak || o.linked);
  return eligible
    .filter(
      (o, i) =>
        i === 0 ||
        o.linked ||
        (o.score >= eligible[0].score * relativeFloor(o) &&
          !eligible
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

// Reconnect separated letters along an already established diagonal.
// Require a long sloped line and a second independent response at its end.
function extendLine(out, w, h, rgba, heat) {
  const active = out.filter((m) => !m.repeatOnly);
  if (!active.length || active.length > 2) return;
  for (const m of active) {
    if (active.length === 1) darkLine(m, w, h, rgba);
    const { width: W, height: H, left: L, top: T, mask } = m;
    if (m.score < 650 || W < 90 || W < H * 1.5) continue;
    let n = 0,
      sx = 0,
      sy = 0,
      xx = 0,
      xy = 0,
      yy = 0,
      white = 0;
    for (let i = 0; i < mask.length; i++)
      if (mask[i]) {
        const x = i % W,
          y = Math.floor(i / W),
          k = 4 * ((y + T) * w + x + L);
        n++;
        sx += x;
        sy += y;
        xx += x * x;
        xy += x * y;
        yy += y * y;
        if (Math.min(rgba[k], rgba[k + 1], rgba[k + 2]) > 185) white++;
      }
    if (!n) continue;
    const slope = (xy - (sx * sy) / n) / (xx - (sx * sx) / n);
    const spread = Math.sqrt(
      Math.max(0, (yy - (sy * sy) / n - slope * (xy - (sx * sy) / n)) / n),
    );
    if (Math.abs(slope) > 0.23 && Math.abs(slope) < 0.85 && W > spread * 9) {
      for (let pass = 0; pass < 2; pass++)
        for (const o of out) {
          if (!o.repeatOnly || o.width > W * 0.65 || o.height > H * 0.8)
            continue;
          const x = o.left + o.width / 2 - L,
            y = o.top + o.height / 2 - T;
          if (
            (x > 0 && x < W) ||
            Math.abs(y - sy / n - slope * (x - sx / n)) > spread * 1.45
          )
            continue;
          if (
            out.some(
              (a) =>
                !a.repeatOnly &&
                Math.max(a.left, o.left) <=
                  Math.min(a.left + a.width, o.left + o.width) + 4 &&
                Math.max(a.top, o.top) <=
                  Math.min(a.top + a.height, o.top + o.height) + 4,
            )
          ) {
            o.repeatOnly = false;
            o.linked = true;
          }
        }
    }
    if (W < 3 * H || white < n * 0.28) continue;
    // Recover small disconnected white strokes and chromatic outlines
    // next to bright lettering. Require local contrast and model support.
    const pad = Math.min(48, H + 6),
      x0 = Math.max(0, L - pad),
      y0 = Math.max(0, T - 10);
    const a = Math.min(w, L + W + pad) - x0,
      b = Math.min(h, T + H + Math.min(24, (H * 0.6) | 0)) - y0;
    const ext = new Uint8Array(a * b);
    for (let j = 0; j < H; j++)
      ext.set(mask.subarray(j * W, (j + 1) * W), (T - y0 + j) * a + L - x0);
    let added = 0;
    for (let v = 0; v < b; v++)
      for (let u = 0; u < a; u++) {
        const x = x0 + u,
          y = y0 + v,
          p = y * w + x,
          k = 4 * p;
        if (x < 4 || x >= w - 4 || y < 4 || y >= h - 4 || ext[v * a + u] === 1)
          continue;
        const light = Math.min(rgba[k], rgba[k + 1], rgba[k + 2]);
        if (x < L || x >= L + W || light < 106 || heat[p] < -4.6) continue;
        let contrast = 0;
        for (const s of [3, 3 * w, 2 * w + 2, 2 * w - 2]) {
          const c = Math.max(rgba[k - 4 * s + 1], rgba[k + 4 * s + 1]);
          contrast = Math.max(contrast, rgba[k + 1] - c);
        }
        if (contrast < 38 || (heat[p] < -2 && contrast < 62)) continue;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            if (u + dx < 0 || u + dx >= a) continue;
            const i = (v + dy) * a + u + dx;
            if (ext[i] === 0) {
              ext[i] = 2;
              added++;
            }
          }
      }
    // Pair a bright icon with its adjacent saturated border. Both layers
    // must occur repeatedly across a compact cluster at the end of a line.
    for (const side of [-1, 1]) {
      const glyph = [];
      for (let v = 3; v < b - 3; v++)
        for (let u = 3; u < a - 3; u++) {
          const x = u + x0,
            y = v + y0;
          if (side < 0 ? x > L + H * 0.88 : x < L + W - H * 0.88) continue;
          const p = y * w + x,
            k = 4 * p;
          if (Math.min(rgba[k], rgba[k + 1], rgba[k + 2]) < 225) continue;
          let edge = false;
          for (const d of [-3, 3, -3 * w, 3 * w]) {
            const q = k + 4 * d,
              r = rgba[q],
              g = rgba[q + 1],
              blue = rgba[q + 2];
            if (
              Math.max(r, g, blue) > 185 &&
              Math.max(r, g, blue) - Math.min(r, g, blue) > 117
            )
              edge = true;
          }
          if (edge) glyph.push(v * a + u);
        }
      if (glyph.length < Math.max(52, H * 2) || glyph.length > n * 0.18)
        continue;
      const seen = new Uint8Array(a * b);
      const colors = new Set();
      for (const i of glyph)
        for (const d of [-3, 3, -3 * a, 3 * a]) {
          const j = i + d,
            k = ((y0 + Math.floor(j / a)) * w + x0 + (j % a)) * 4;
          const r = rgba[k],
            g = rgba[k + 1],
            blue = rgba[k + 2];
          if (Math.max(r, g, blue) - Math.min(r, g, blue) > 115)
            colors.add(
              Math.round(
                (Math.atan2(Math.sqrt(3) * (g - blue), 2 * r - g - blue) * 6) /
                  Math.PI +
                  12,
              ) % 12,
            );
        }
      for (const i of glyph) seen[i] = 1;
      for (let q = 0; q < glyph.length && glyph.length < n * 0.38; q++) {
        const i = glyph[q];
        for (const j of [i + 1, i - 1, i + a, i - a]) {
          if (
            j < 0 ||
            j >= seen.length ||
            seen[j] ||
            Math.abs((i % a) - (j % a)) > 1
          )
            continue;
          seen[j] = 1;
          const x = x0 + (j % a);
          if (side < 0 ? x > L + H * 0.88 : x < L + W - H * 0.88) continue;
          const k = ((y0 + Math.floor(j / a)) * w + x) * 4;
          const r = rgba[k],
            g = rgba[k + 1],
            blue = rgba[k + 2],
            min = Math.min(r, g, blue);
          if (
            min > 211 ||
            (Math.max(r, g, blue) - min > 95 &&
              colors.has(
                Math.round(
                  (Math.atan2(Math.sqrt(3) * (g - blue), 2 * r - g - blue) *
                    6) /
                    Math.PI +
                    12,
                ) % 12,
              ))
          )
            glyph.push(j);
        }
      }
      if (glyph.length >= n * 0.38) continue;
      for (const i of glyph)
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++) {
            if (dx * dx + dy * dy > 5 || (i % a) + dx < 0 || (i % a) + dx >= a)
              continue;
            const j = i + dy * a + dx;
            if (ext[j] === 0) {
              ext[j] = 2;
              added++;
            }
          }
    }
    if (added > 0 && added < n * 0.95) {
      for (let i = 0; i < ext.length; i++) if (ext[i]) ext[i] = 1;
      // Keep the proposal bounds tight so the extra search area cannot
      // turn a short caption into a large safe region.
      let left = a,
        top = b,
        right = 0,
        bottom = 0;
      for (let i = 0; i < ext.length; i++)
        if (ext[i]) {
          const x = i % a,
            y = Math.floor(i / a);
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
      const width = right - left + 1,
        height = bottom - top + 1,
        crop = new Uint8Array(width * height);
      for (let y = 0; y < height; y++)
        crop.set(
          ext.subarray((top + y) * a + left, (top + y) * a + right + 1),
          y * width,
        );
      Object.assign(m, {
        left: x0 + left,
        top: y0 + top,
        width,
        height,
        mask: crop,
      });
    }
  }
}

// Faded dark lettering may cross a bright frame. Verify both horizontal
// boundaries before continuing the line into neighboring columns.
function darkLine(m, w, h, rgba) {
  const { width: W, height: H, left: L, top: T, mask } = m;
  if (W < 90 || W < 1.7 * H || T < 4 || T + H + 4 >= h || m.score < 280) return;
  let n = 0,
    dark = 0;
  for (let i = 0; i < mask.length; i++)
    if (mask[i]) {
      n++;
      if (rgba[4 * ((T + Math.floor(i / W)) * w + L + (i % W)) + 1] < 80)
        dark++;
    }
  if (dark < n * 0.64) return;
  const g = (x, y) => rgba[4 * (y * w + x) + 1];
  let top = 0,
    bottom = 0,
    high = W * 8,
    low = W * 4;
  for (let y = T; y < T + H; y++) {
    let a = 0,
      b = 0;
    for (let x = L; x < L + W; x++) {
      a += Math.min(36, Math.max(0, g(x, y - 2) - g(x, y)));
      b += Math.min(12, Math.max(0, g(x, y + 2) - g(x, y)));
    }
    if (a > high) {
      top = y;
      high = a;
      bottom = 0;
      low = W * 4;
    }
    if (y > top + 8 && b > low) {
      bottom = y;
      low = b;
    }
  }
  const height = bottom - top + 1;
  if (!top || height < 10 || height > W * 0.35 || height > H * 0.85) return;
  const x0 = Math.max(0, L - height - 3),
    x1 = Math.min(w, L + W + height + 3),
    a = x1 - x0;
  const ext = new Uint8Array(a * H);
  let support = 0;
  for (let x = x0 + 1; x < x1 - 1; x++) {
    const diff = g(x, top - 2) - g(x, top);
    const foot = g(x, bottom + 2) - g(x, bottom);
    if (diff < 9 && foot < 8) continue;
    if (x < L || x >= L + W) {
      let run = 0;
      for (let j = Math.max(0, x - 3); j <= Math.min(w - 1, x + 3); j++)
        if (
          g(j, top - 2) - g(j, top) > 10 ||
          g(j, bottom + 2) - g(j, bottom) > 9
        )
          run++;
      if (run < 4) continue;
    }
    if (x >= L && x < L + W) support++;
    for (let y = top - 2; y <= bottom + 2; y++) {
      const bg =
        (g(x, top - 3) * (bottom + 3 - y) + g(x, bottom + 3) * (y - top + 3)) /
        (height + 5);
      if (g(x, y) > bg * 0.82 + 4) continue;
      for (let v = Math.max(T, y - 1); v <= Math.min(T + H - 1, y + 1); v++)
        for (let u = x - 1; u <= x + 1; u++) ext[(v - T) * a + u - x0] = 1;
    }
  }
  if (support < W * 0.34) return;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (mask[y * W + x] && T + y >= top - 3 && T + y <= bottom + 3)
        ext[y * a + x + L - x0] = 1;
  Object.assign(m, { darkBand: true, left: x0, width: a, mask: ext });
}
// Only run a second local pass when the main detector found no standalone
// mark. Keep original luminance for the darkness check after amplification.
async function shadows(rgba, w, h) {
  let count = 0;
  for (let i = 0; i < rgba.length; i += 4)
    if (Math.max(rgba[i], rgba[i + 1], rgba[i + 2]) < 74) count++;
  if (count < w * h * 0.1) return [];
  const response = await fetch("/shadow-v1.wasm", { credentials: "omit" });
  if (!response.ok) return [];
  const {
    instance: { exports: model },
  } = await WebAssembly.instantiate(await response.arrayBuffer());
  const a = new Uint8ClampedArray(
    model.memory.buffer,
    model.input(),
    rgba.length,
  );
  for (let i = 0; i < a.length; i++)
    a[i] = i % 4 === 3 ? rgba[i] : (rgba[i] - 16) * 8 + 100;
  const infer = () => {
    const ptr = model.infer(w, h);
    if (!ptr) throw Error();
    return new Float32Array(model.memory.buffer, ptr, w * h);
  };
  const z = infer().slice();
  const input = new Uint32Array(model.memory.buffer, model.input(), w * h);
  for (let y = 0; y < h; y++) input.subarray(y * w, (y + 1) * w).reverse();
  const f = infer();
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x,
        v = f[y * w + w - 1 - x];
      z[p] = 0.75 * Math.max(v, z[p]) + 0.25 * Math.min(v, z[p]);
    }
  return shadowLine(z, w, h, rgba);
}

// Suppress low-confidence wedges on dark foregrounds (e.g. a shoreline).
function refine(m, rgba, w, h) {
  if (m.repeatOnly || m.darkBand) return;
  const { width: W, height: H, left: L, top: T, mask } = m;
  const l = new Uint8Array(W * H),
    ink = new Uint32Array(256),
    bg = new Uint32Array(256);
  let n = 0,
    left = 0,
    sum = 0;
  for (let i = 0; i < l.length; i++) {
    const j = ((T + Math.floor(i / W)) * w + L + (i % W)) * 4;
    l[i] = Math.min(rgba[j], rgba[j + 1], rgba[j + 2]);
    if (mask[i]) {
      ink[l[i]]++;
      n++;
      if (i % W < W / 2) left++;
      sum += rgba[j] + rgba[j + 1] + rgba[j + 2];
    } else bg[l[i]]++;
  }
  if (!n || n === l.length) return;
  if (
    m.score < 490 &&
    T > h * 0.7 &&
    W > 2 * H &&
    sum < 3 * 95 * n &&
    Math.min(left, n - left) < n * 0.34
  ) {
    m.repeatOnly = true;
    return;
  }
  // For a bright neutral stamp on a dark field, keep a one-pixel
  // anti-alias margin but exclude unrelated dark texture.
  function percentile(hist, count) {
    let target = Math.floor(count * 0.85);
    for (let i = 0; i < hist.length; i++) if ((target -= hist[i]) < 0) return i;
    return 255;
  }
  const peak = percentile(ink, n);
  if (peak < 115 || peak > 205 || peak - percentile(bg, l.length - n) < 72)
    return;
  const copy = mask.slice();
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || l[i] >= peak * 0.54) continue;
    let near = false;
    for (let y = -1; y <= 1; y++)
      for (let x = -1; x <= 1; x++) {
        if ((i % W) + x < 0 || (i % W) + x >= W) continue;
        const j = i + x + y * W;
        if (copy[j] && l[j] >= peak * 0.65) near = true;
      }
    if (!near) mask[i] = 0;
  }
}
// Look for a long band of aligned strokes. Round hardware and isolated
// fragments in dark photos can also have strong responses.
function shadowLine(heat, w, h, rgba) {
  const seen = new Uint8Array(w * h),
    q = new Int32Array(w * h),
    out = [];
  for (let i = 0; i < heat.length; i++) {
    if (heat[i] < 2.6 || seen[i]) continue;
    let l = w,
      r = 0,
      t = h,
      b = 0,
      n = 1,
      strong = 0,
      dark = 0;
    seen[i] = 1;
    q[0] = i;
    for (let a = 0; a < n; a++) {
      const p = q[a],
        x = p % w,
        y = Math.floor(p / w);
      l = Math.min(l, x);
      r = Math.max(r, x);
      t = Math.min(t, y);
      b = Math.max(b, y);
      if (heat[p] > 2.6) strong++;
      if (Math.max(rgba[p * 4], rgba[p * 4 + 1], rgba[p * 4 + 2]) < 74) dark++;
      for (let v = Math.max(y - 2, 0); v <= Math.min(y + 2, h - 1); v++)
        for (let u = Math.max(x - 14, 0); u <= Math.min(x + 14, w - 1); u++) {
          const k = v * w + u;
          if (!seen[k] && heat[k] > 0.6) {
            seen[k] = 1;
            q[n++] = k;
          }
        }
    }
    const dx = r - l + 1,
      dy = b - t + 1;
    if (
      ((l < w * 0.04 || r >= w * 0.96) && strong < 520) ||
      strong < 345 ||
      dx < 92 ||
      dx < dy * 3.6 ||
      dy < 9 ||
      dy > h * 0.19 ||
      dark < n * 0.74 ||
      t > h * 0.78 ||
      n < dx * dy * 0.13
    )
      continue;
    const left = Math.max(0, l - 15),
      top = Math.max(0, t - 5);
    const width = Math.min(w, r + 16) - left,
      height = Math.min(h, b + 6) - top;
    const mask = new Uint8Array(width * height);
    const initial = n;
    for (let a = 0; a < n; a++) {
      const p = q[a],
        x = p % w,
        y = Math.floor(p / w);
      for (
        let v = Math.max(y - 2, top);
        v <= Math.min(y + 2, top + height - 1);
        v++
      )
        for (
          let u = Math.max(x - 3, left);
          u <= Math.min(x + 3, left + width - 1);
          u++
        ) {
          const k = v * w + u;
          if (!seen[k] && heat[k] > -1.65) {
            seen[k] = 1;
            q[n++] = k;
          }
          if (Math.abs(x - u) <= 1 && Math.abs(y - v) <= 1)
            mask[(v - top) * width + u - left] = 1;
        }
    }
    if (n < initial * 3)
      out.push({ left, top, width, height, mask, shadow: true, score: strong });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 1);
}
