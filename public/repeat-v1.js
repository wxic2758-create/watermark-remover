"use strict";
self.onmessage = ({ data: { rgba, W, H, boxes, w, h } }) => {
  try {
    self.postMessage(repeated(rgba, W, H, boxes, w, h) ?? []);
  } catch {
    self.postMessage([]);
  }
};
// Identify repeated translucent marks using the photo alone. A proposal
// supplies a search window, never the final outline or repetition count.
function repeated(data, W, H, boxes, w, h) {
  if (boxes.length < 3) return;
  const N = W * H,
    dark = new Uint8Array(N),
    gx = new Float32Array(N),
    gy = new Float32Array(N);
  for (let i = 0; i < N; i++)
    dark[i] = 255 - Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
  const slope = (a, b) => (a - b) / Math.max(32, a, b);
  for (let y = 2; y < H - 2; y++)
    for (let x = 2; x < W - 2; x++) {
      const i = y * W + x;
      gx[i] = slope(dark[i + 2], dark[i - 2]);
      gy[i] = slope(dark[i + 2 * W], dark[i - 2 * W]);
    }
  const order = boxes.filter(
    (o) =>
      o.width >= 32 &&
      o.height >= 12 &&
      o.width < w * 0.48 &&
      o.height < h * 0.42,
  );
  // Prefer the most common footprint. A high-scoring box can include
  // background detail or merge two marks and be a poor template.
  const peers = (o) =>
    order.filter(
      (q) =>
        Math.abs(o.width - q.width) <= o.width * 0.18 &&
        Math.abs(o.height - q.height) <= o.height * 0.12,
    ).length;
  const cluster = order.find((o) => peers(o) >= 3);
  if (cluster) order.unshift(...order.splice(order.indexOf(cluster), 1));
  function find(a, b, features, step, limit, threshold) {
    // Evenly sample the model's high contrast contours for a coarse pass.
    const points = [],
      all = [];
    for (
      let j = 0;
      j < features.length;
      j += Math.max(1, (features.length / limit) | 0)
    )
      all.push(features[j]);
    for (let j = 0; j < all.length; j += Math.max(1, (all.length / 78) | 0))
      points.push(all[j]);
    function score(x, y, list, min) {
      let dot = 0,
        n = 0,
        energy = 0;
      const k = y * W + x;
      for (let j = 0; j < list.length; j++) {
        const t = list[j];
        if (x + t.x < 2 || x + t.x >= W - 2 || y + t.y < 2 || y + t.y >= H - 2)
          continue;
        let i = k + t.offset;
        dot += t.u * gx[i] + t.v * gy[i];
        energy += t.energy;
        n++;
      }
      return n >= min ? dot / energy : 0;
    }
    let seeds = [];
    for (let y = -b + step; y < H; y += step)
      for (let x = -a + step; x < W; x += step) {
        const s = score(x, y, points, Math.max(12, points.length * 0.24));
        if (s > threshold) seeds.push({ x, y, s });
        if (seeds.length > 6000) return [];
      }
    seeds.sort((a, b) => b.s - a.s);
    const found = [];
    for (const p of seeds.slice(0, 200)) {
      if (
        found.some(
          (o) =>
            Math.abs(p.x - o.x) < a * 0.55 && Math.abs(p.y - o.y) < b * 0.55,
        )
      )
        continue;
      let best = { s: 0.5, x: 0, y: 0 };
      for (let y = p.y - step; y <= p.y + step; y++)
        for (let x = p.x - step; x <= p.x + step; x++) {
          const s = score(x, y, all, all.length * 0.21);
          if (s > best.s) best = { s, x, y };
        }
      if (best.s > 0.5) found.push(best);
      if (found.length >= 48) break;
    }
    return found;
  }
  for (const o of order.slice(0, 2)) {
    const l = Math.round((o.left * W) / w),
      t = Math.round((o.top * H) / h),
      a = Math.min(W - l, Math.round((o.width * W) / w)),
      b = Math.min(H - t, Math.round((o.height * H) / h));
    if (a * b > 200000) continue;
    let f = [];
    for (let y = 1; y < b; y++)
      for (let x = 1; x < a; x++) {
        const i = (t + y) * W + l + x,
          u = gx[i],
          v = gy[i],
          energy = u * u + v * v;
        if (
          energy > 0.135 &&
          o.mask[
            Math.floor((y * o.height) / b) * o.width +
              Math.floor((x * o.width) / a)
          ]
        )
          f.push({ x, y, u, v, energy, offset: y * W + x });
      }
    if (f.length < 110) continue;
    const found = find(a, b, f, 3, 700, 0.29);
    const full = found
      .filter((p) => p.x >= 0 && p.y >= 0 && p.x + a <= W && p.y + b <= H)
      .slice(0, 14);

    // Reject accidental matches of isolated highlights on a busy photo.
    if (full.filter(p => p.s > 0.68).length < 3 || full.length < 4 || found.length * a * b > W * H * 1.65) continue;
    // Match short fragments at the edges only when a consensus exists.
    // Each strip is measured against the corresponding end of the template.
    for (const side of [-1, 1]) {
      const edge = f.slice().sort((p, q) => side * (p.x - q.x));
      const end = edge[0].x;
      for (const span of [18, 55]) {
        const strip = edge.filter((p) => Math.abs(p.x - end) < span);
        if (strip.length < 85) continue;
        let sub = strip.filter(
          (p, i) => i % Math.ceil(strip.length / 48) === 0,
        );
        for (let cut = span === 18 ? 10 : 28; cut <= span * 1.62; cut++) {
          const x = side < 0 ? cut - end : W - cut - end;
          if (x >= 0 && x + a <= W) continue;
          const slice = sub.filter((p) => x + p.x >= 2 && x + p.x < W - 2);
          if (slice.length < 15) continue;
          const energy = slice.reduce((s, p) => s + p.energy, 0);
          for (let y = 0; y <= H - b; y++) {
            const k = y * W + x;
            let dot = 0;
            for (const t of slice)
              dot += t.u * gx[k + t.offset] + t.v * gy[k + t.offset];
            if (
              dot < energy * 0.59 ||
              found.some(
                (o) =>
                  Math.abs(x - o.x) < a * 0.55 && Math.abs(y - o.y) < b * 0.55,
              )
            )
              continue;
            let best = 0,
              bx = 0,
              by = 0;
            for (let u = x - 2; u <= x + 2; u++)
              for (let v = y - 2; v <= y + 2; v++) {
                let total = 0,
                  den = 0,
                  count = 0;
                for (const t of edge) {
                  if (
                    u + t.x < 2 ||
                    u + t.x >= W - 2 ||
                    v + t.y < 2 ||
                    v + t.y >= H - 2
                  )
                    continue;
                  const z = v * W + u + t.offset;
                  total += t.u * gx[z] + t.v * gy[z];
                  den += t.energy;
                  count++;
                }
                if (count > 85 && total > den * best) {
                  best = total / den;
                  bx = u;
                  by = v;
                }
              }
            if (best > 0.78 && found.length < 48)
              found.push({ x: bx, y: by, s: best });
          }
        }
      }
    }

    // Estimate the shared foreground opacity from the darker surrounding
    // pixels. A low quantile rejects details unique to one background.
    const mask = new Uint8Array(a * b),
      prob = new Float32Array(a * b);
    for (let y = 0; y < b; y++)
      for (let x = 0; x < a; x++) {
        const d = [];
        for (const p of full) {
          const xx = p.x + x,
            yy = p.y + y,
            k = yy * W + xx;
          let bg = 0;
          for (let j = -9; j <= 9; j += 6)
            for (let u = -9; u <= 9; u += 6)
              if (xx + u >= 0 && xx + u < W && yy + j >= 0 && yy + j < H)
                bg = Math.max(bg, dark[k + j * W + u]);
          d.push((bg - dark[k]) / Math.max(32, bg));
        }
        d.sort((a, b) => a - b);
        prob[y * a + x] = d[Math.floor(d.length * 0.23)];
      }
    for (let i = 0; i < mask.length; i++) {
      if (prob[i] < 0.34) continue;
      let near = 0;
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++) if (prob[i + j * a + k] > 0.34) near++;
      if (near < 3) continue;
      mask[i] = 1;
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++) {
          const m = i + j * a + k;
          if (prob[m] > 0.045) mask[m] = 1;
        }
    }
    // When the same antialiased outline is observed on many textured
    // backgrounds, the low quantile can miss its fringe. Extend by at
    // most two pixels where the aligned copies have a noisy backdrop.
    if (full.length >= 5) {
      let texture = 0,
        samples = 0;
      for (const p of full) {
        for (let y = 2; y < b - 2; y += 4)
          for (let x = 2; x < a - 2; x += 4) {
            if (mask[y * a + x]) continue;
            const k = (p.y + y) * W + p.x + x;
            texture += Math.min(40, Math.abs(dark[k - 1] - dark[k + 1]));
            samples++;
          }
      }
      // Fine grain weakens edge gradients. A reliable multi-row match
      // on a textured surface can support the antialiased fringe.
      if (texture > samples * 12 && full.filter(p => p.s > 0.71).length >= 5) {
        const core = mask.slice();
        for (let y = 1; y < b - 1; y++)
          for (let x = 1; x < a - 1; x++) {
            const k = y * a + x;
            const radius = texture > samples * 14 ? 2 : 1;
            for (let dy = -radius; dy <= radius; dy++)
              for (let dx = -radius; dx <= radius; dx++) {
                if (dx * dx + dy * dy > radius * radius + (radius - 1)) continue;
                if (x + dx < 0 || x + dx >= a) continue;
                if (core[k + dy * a + dx]) mask[k] = 1;
              }
          }
      }
    }
    const ink = mask.reduce((sum, v) => sum + v, 0);
    if (ink < 90 || ink > a * b * 0.46 || ink * found.length > W * H * 0.15)
      continue;
    return found
      .map((p) => {
        const left = Math.max(0, p.x),
          top = Math.max(0, p.y),
          width = Math.min(W, p.x + a) - left,
          height = Math.min(H, p.y + b) - top;
        const crop = new Uint8Array(width * height);
        for (let y = 0; y < height; y++)
          for (let x = 0; x < width; x++)
            crop[y * width + x] = mask[(top + y - p.y) * a + left + x - p.x];
        return { left, top, width, height, mask: crop };
      })
      .filter((o) => o.width > 0 && o.height > 0 && o.mask.includes(1));
  }
}
