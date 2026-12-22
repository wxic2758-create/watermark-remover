"use strict";
self.onmessage = async ({
  data: { rgba, W, H, base, bytes, native = true, repeat = false, reportLoading = false },
}) => {
  try {
    if (
      W < 128 ||
      H < 128 ||
      W * H > 1500000 ||
      Math.max(W, H) > 1800 ||
      rgba.length !== 4 * W * H ||
      base.length !== W * H
    )
      throw Error();
    self.postMessage("ready");
    if (repeat && (!native || !hasRepeatGaps(base, W, H))) {
      self.postMessage(null);
      return;
    }
    const {
      instance: { exports: model },
    } = await WebAssembly.instantiate(bytes);
    const w = W >> 1,
      h = H >> 1,
      small = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        for (let c = 0; c < 3; c++) {
          const p = 8 * (y * W + x) + c;
          small[4 * (y * w + x) + c] =
            (rgba[p] + rgba[p + 4] + rgba[p + W * 4] + rgba[p + W * 4 + 4]) / 4;
        }
    const b = predict(model, small, w, h);
    const z = predict(model, rgba, W, H);
    let mask = select(rgba, W, H, z, b, base, repeat);
    if (
      (native && mask?.slanted) ||
      mask?.axis ||
      (native && mask?.checkPale)
    ) {
      // The independent estimate is optional. A failed download must not
      // discard the first pass or hold up painting the selection.
      try {
        const controller = new AbortController();
        // Keep the network budget separate from inference. Older editor
        // bundles only understand ready and the final result.
        if (reportLoading) self.postMessage("loading");
        const timer = setTimeout(() => controller.abort(), reportLoading ? 14000 : 2600);
        let bytes;
        try {
          const r = await fetch("/diagonal-v1.wasm", {
            credentials: "omit",
            cache: "force-cache",
            signal: controller.signal,
          });
          if (!r.ok) throw Error();
          bytes = await r.arrayBuffer();
        } finally {
          clearTimeout(timer);
          if (reportLoading) self.postMessage("ready");
        }
        const {
          instance: { exports: wide },
        } = await WebAssembly.instantiate(bytes);
        const linked =
          native && mask.slanted && slantedInk(wide, rgba, W, H, mask);
        if (linked) mask = linked;
        else if (mask.checkPale) paleLine(wide, rgba, W, H, mask);
        else if (mask.axis) {
          const view = predict(wide, small, w, h, 4);
          if (mask.axis.h < 20) {
            const a = Math.floor(W / 3),
              b = Math.floor(H / 3),
              smallest = new Uint8ClampedArray(a * b * 4);
            for (let y = 0; y < b; y++)
              for (let x = 0; x < a; x++)
                for (let c = 0; c < 3; c++) {
                  let value = 0;
                  for (let dy = 0; dy < 3; dy++)
                    for (let dx = 0; dx < 3; dx++)
                      value += rgba[((y * 3 + dy) * W + x * 3 + dx) * 4 + c];
                  smallest[4 * (y * a + x) + c] = value / 9;
                }
            const alt = predict(wide, smallest, a, b);
            for (let j = 0; j < h; j++)
              for (let i = 0; i < w; i++) {
                const p = j * w + i,
                  q =
                    alt[
                      Math.min(b - 1, Math.floor((j * 2) / 3)) * a +
                        Math.min(a - 1, Math.floor((i * 2) / 3))
                    ];
                view[p] = Math.max(
                  view[p] * 0.8 + q * 0.2,
                  q * 0.83 + view[p] * 0.17,
                );
              }
          }
          lineSupport(mask, W, H, view, mask.axis);
          if (mask.axis.h < 20) mask.delta = liftDark(rgba, W, H, mask, view);
        }
      } catch {}
    }
    if (!mask || mask.reduce((n, a) => n + a, 0) > W * H * 0.16) throw Error();
    if (mask.onlyIfLinked) throw Error();
    const delta = mask.delta || null;
    self.postMessage(
      { extended: mask, delta },
      delta ? [mask.buffer, delta.buffer] : [mask.buffer],
    );
  } catch {
    self.postMessage(null);
  }
};
// Evaluate overlapping strips, cropping away the padding at internal seams.
function predict(model, rgba, w, h, channels = 1) {
  const z = new Float32Array(w * h * channels);
  const src = new Uint32Array(rgba.buffer, rgba.byteOffset, w * h);
  const dx = Math.min(w, 768) & ~1,
    dy = Math.min(h, 182) & ~1;
  const input = new Uint32Array(model.memory.buffer, model.input(), dx * dy);
  const tiles = (n, k) =>
    Math.max(1, Math.ceil((n - k) / Math.max(2, k - 64)) + 1);
  const nx = tiles(w, dx),
    ny = tiles(h, dy);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const l = Math.floor((i * (w - dx)) / Math.max(1, nx - 1)),
        t = Math.floor((j * (h - dy)) / Math.max(1, ny - 1));
      for (let y = 0; y < dy; y++)
        input.set(src.subarray((t + y) * w + l, (t + y) * w + l + dx), y * dx);
      const ptr = model.infer(dx, dy);
      if (!ptr) throw Error();
      const out = new Float32Array(model.memory.buffer, ptr, dx * dy * 4);
      const x0 = i ? 32 : 0,
        y0 = j ? 32 : 0;
      for (let c = 0; c < channels; c++)
        for (let y = y0; y < dy; y++) {
          const a = (c * dy + y) * dx;
          z.set(out.subarray(a + x0, a + dx), (c * h + t + y) * w + l + x0);
        }
    }
  return z;
}
function regions(z, b, W, H) {
  const cell = 12,
    gw = Math.ceil(W / cell),
    gh = Math.ceil(H / cell),
    half = W >> 1,
    hh = H >> 1,
    heat = new Float32Array(W * H);
  const bins = Array.from({ length: gw * gh }, () => ({
    n: 0,
    peak: -20,
    sharp: 0,
    strong: 0,
    total: 0,
    agree: 0,
    coarse: 0,
    fine: 0,
  }));
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x,
        s = b[Math.min(hh - 1, y >> 1) * half + Math.min(half - 1, x >> 1)],
        v = z[i];
      const a = 0.75 * Math.max(s, v) + 0.25 * Math.min(s, v);
      heat[i] = a;
      if (a < 1.7) continue;
      const o = bins[Math.floor(y / cell) * gw + Math.floor(x / cell)];
      o.n++;
      if (s > 2 && v > 2) o.agree++;
      if (v > 3) o.fine++;
      if (s > 3) o.coarse++;
      if (a > 3) o.strong++;
      if (a > 4.8) o.sharp++;
      o.total += a;
      o.peak = Math.max(o.peak, a);
    }
  const seen = new Uint8Array(bins.length),
    list = [];
  for (let i = 0; i < bins.length; i++) {
    if (seen[i] || bins[i].n < 6) continue;
    const todo = [i];
    seen[i] = 1;
    const group = {
      l: W,
      r: 0,
      t: H,
      b: 0,
      peak: 0,
      n: 0,
      strong: 0,
      agree: 0,
      fine: 0,
      coarse: 0,
      sharp: 0,
      indices: todo,
    };
    for (let j = 0; j < todo.length; j++) {
      const id = todo[j],
        x = id % gw,
        y = (id / gw) | 0,
        c = bins[id];
      group.l = Math.min(group.l, x * cell);
      group.t = Math.min(group.t, y * cell);
      group.r = Math.min(W - 1, Math.max(group.r, (x + 1) * cell - 1));
      group.b = Math.min(H - 1, Math.max(group.b, (y + 1) * cell - 1));
      group.peak = Math.max(group.peak, c.peak);
      for (let key of ["n", "strong", "agree", "sharp", "fine", "coarse"])
        group[key] += c[key];
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const u = id + dy * gw + dx;
          if (
            x + dx < 0 ||
            x + dx >= gw ||
            u < 0 ||
            u >= bins.length ||
            seen[u] ||
            bins[u].n < 6
          )
            continue;
          todo.push(u);
          seen[u] = 1;
        }
    }
    list.push(group);
  }
  list.sort((a, b) => b.strong + b.sharp * 2 - (a.strong + a.sharp * 2));
  return { list, heat, gw, gh, cell };
}
// Require an area of sustained support. One bright pixel or one vote
// from the smaller view is not enough to mark an object in the scene.
function select(rgba, W, H, z, b, base, repeat) {
  const { list, heat, gw, gh, cell } = regions(z, b, W, H);
  for (const o of list) o.caption = lowerType(rgba, heat, W, H, o);
  const good = list.filter(
    (o) =>
      o.caption > 0 ||
      (o.strong >= 130 &&
        o.agree >= 64 &&
        ((o.sharp >= 125 &&
          (o.peak > 5.9 || o.r - o.l > 130 || o.b - o.t > 125)) ||
          (o.agree >= 280 &&
            o.strong >= 600 &&
            o.fine > 230 &&
            o.coarse > 230 &&
            o.r - o.l > 125 &&
            o.b - o.t > 94))),
  );
  const grid = good.length >= 4 ? tileMask(heat, W, H) : null;
  if (repeat) {
    // Only supersede an existing repeat match when the independent
    // grid explains the old marks AND finds missing copies.
    if (!grid) return null;
    let total = 0,
      shared = 0,
      missing = 0;
    for (let i = 0; i < base.length; i++) {
      if (base[i]) {
        total++;
        if (grid.mask[i]) shared++;
      } else if (grid.mask[i] && heat[i] > 2) missing++;
    }
    if (shared < total * 0.85 || missing < total * 0.025) return null;
  }
  if (grid) {
    grid.mask.delta = restoreGrid(rgba, W, H, grid.mask, grid.P, grid.Q);
    return repeat && !grid.mask.delta ? null : grid.mask;
  }
  const keep = good.filter((o) => {
    if (
      o.caption === 2 ||
      o.t < H * 0.78 ||
      o.b - o.t > H * 0.11 ||
      o.r - o.l >= W * 0.29 ||
      o.r - o.l < (o.b - o.t) * 1.25
    )
      return true;
    // Only opt in a short bottom caption if a second fragment on the
    // same baseline supports it, or a matching second corner is present.
    return good.some(
      (p) =>
        p !== o &&
        ((Math.abs(p.b - o.b) < 18 &&
          Math.max(o.l, p.l) - Math.min(o.r, p.r) < 70 &&
          Math.max(o.r, p.r) - Math.min(o.l, p.l) > W * 0.22) ||
          (p.b < H * 0.22 && o.r - o.l > W * 0.23)),
    );
  });
  const N = W * H;
  if (!keep.length) {
    const faint = neutralGrid(rgba, W, H);
    if (faint) return faint;
    let ink = 0,
      agree = 0,
      dark = 0,
      l = W,
      r = 0,
      t = H,
      bottom = 0;
    for (let i = 0; i < N; i++)
      if (base[i]) {
        l = Math.min(l, i % W);
        r = Math.max(r, i % W);
        t = Math.min(t, (i / W) | 0);
        bottom = Math.max(bottom, (i / W) | 0);
        ink++;
        if (
          z[i] > 1.5 &&
          b[
            Math.min((W >> 1) - 1, (i % W) >> 1) +
              Math.min((H >> 1) - 1, Math.floor(i / W / 2)) * (W >> 1)
          ] > 1.5
        )
          agree++;
        if (rgba[4 * i + 1] < 80) dark++;
      }
    if (r - l > (bottom - t) * 4 && dark > ink * 0.7) return null;
    if (
      ((ink > 6000 && agree < ink * 0.018) || (!ink && list.length >= 3)) &&
      list.every((o) => o.agree < 80)
    ) {
      const blank = new Uint8Array(N);
      blank.checkPale = (!ink || ink > N * 0.018) && W >= 512 && H >= 384;
      return blank;
    }
    return null;
  }
  // A small printed detail inside a product is poor evidence of an
  // overlay if the first pass marked a much larger part of the object.
  const priorSize = base.reduce((s, x) => s + x, 0);
  const inside = (o) =>
    o.l > W * 0.13 &&
    o.r < W * 0.87 &&
    o.t > H * 0.16 &&
    o.b < H * 0.82 &&
    o.r - o.l < W * 0.11 &&
    o.b - o.t < H * 0.12 &&
    o.r - o.l < 1.6 * (o.b - o.t);
  if (priorSize > N * 0.012 && keep.length <= 3 && keep.every(inside))
    return new Uint8Array(N);
  const caption = keep.find((o) => o.caption === 2 && o.r - o.l > W * 0.24);
  if (caption && priorSize > N * 0.02 && keep.some(inside)) {
    for (let i = keep.length - 1; i >= 0; i--)
      if (inside(keep[i])) keep.splice(i, 1);
  }
  const ink = new Uint8Array(N),
    guide = new Uint8Array(N);
  for (const o of keep) {
    for (let id of o.indices) {
      const x0 = (id % gw) * cell,
        y0 = Math.floor(id / gw) * cell;
      for (let y = Math.max(0, y0 - 11); y < Math.min(H, y0 + cell + 11); y++) {
        for (
          let x = Math.max(0, x0 - 11);
          x < Math.min(W, x0 + cell + 11);
          x++
        ) {
          const i = y * W + x;
          if (heat[i] > -0.65) ink[i] = 1;
          if (heat[i] > 1) guide[i] = 1;
        }
      }
    }
  }
  const mask = ink.slice();
  for (const o of keep) {
    badge(rgba, W, H, o, heat, mask);
    coloredLine(rgba, W, H, o, heat, mask);
  }
  for (let i = 0; i < N; i++)
    if (guide[i]) {
      const x = i % W;
      for (let y = -2; y <= 2; y++)
        for (let u = -2; u <= 2; u++) {
          if (x + u < 0 || x + u >= W || u * u + y * y > 5) continue;
          mask[i + y * W + u] = 1;
        }
    }
  // Keep prior edges that the independent pass also localizes.
  const n = priorSize;
  let matched = 0,
    selected = 0,
    added = 0;
  for (let i = 0; i < N; i++) {
    if (mask[i]) {
      selected++;
      if (base[i]) matched++;
      else added++;
    }
  }
  const confidentLine =
    keep.length === 1 &&
    keep[0].caption === 2 &&
    selected >= (caption ? 0.15 : 0.25) * n &&
    matched > selected * 0.7;
  const bounds = {
    l: Math.min(...keep.map((o) => o.l)),
    r: Math.max(...keep.map((o) => o.r)),
    t: Math.min(...keep.map((o) => o.t)),
    b: Math.max(...keep.map((o) => o.b)),
  };
  const span = bounds.r - bounds.l,
    height = bounds.b - bounds.t;
  const oblique =
    keep.length <= 6 &&
    span > W * 0.28 &&
    height > H * 0.14 &&
    height < span * 0.85 &&
    bounds.t > H * 0.08 &&
    bounds.b < H * 0.92 &&
    selected > N * 0.009 &&
    !mask.solidBadge;
  const aligned =
    keep.length <= 5 &&
    span > W * 0.27 &&
    height < H * 0.11 &&
    bounds.t > H * 0.2 &&
    bounds.b < H * 0.76 &&
    selected > n * 0.66 &&
    matched > n * 0.65 &&
    added > n * 0.082 &&
    keep.every((o) => o.agree >= 250);
  if (oblique) mask.slanted = true;
  if (!confidentLine && !aligned) {
    if (n && matched > 0 && selected < 0.24 * n && added < 0.045 * n)
      return null;
    if (n && matched > n * 0.36 && selected < 0.52 * n && added < n * 0.055)
      return null;
    if (
      n &&
      matched > n * 0.45 &&
      added < matched * 0.36 &&
      selected > n * 0.58
    ) {
      if (!oblique) return null;
      mask.onlyIfLinked = true;
      return mask;
    }
    if (n && matched > 0 && selected < n * 0.63 && added < n * 0.11) {
      let strong = 0,
        excluded = 0;
      for (let i = 0; i < N; i++)
        if (base[i] && !mask[i]) {
          if (heat[i] > 1) strong++;
          excluded++;
        }
      if (strong > 0.018 * excluded) return null;
    }
    if (
      n &&
      matched > 0 &&
      matched < 0.28 * n &&
      added < 0.19 * n &&
      keep.every((o) => o.r - o.l < (o.b - o.t) * 2.6)
    )
      return null;
  }
  if (matched) {
    for (let y = 3; y < H - 3; y++)
      for (let x = 3; x < W - 3; x++) {
        const i = y * W + x;
        if (!base[i] || mask[i]) continue;
        if (ink[i - 3] || ink[i + 3] || ink[i - 3 * W] || ink[i + 3 * W])
          mask[i] = 1;
      }
  }
  if (keep.length === 1 && !mask.solidBadge && n > selected * 1.45)
    sealRings(rgba, W, H, mask, heat, keep[0]);
  if (mask.solidBadge && keep.length === 1)
    mask.delta = bridge(rgba, W, H, mask);
  if (keep.length && keep[0].r - keep[0].l > W * 0.21) {
    let axis = angle(heat, W, keep[0]);
    if (
      !axis &&
      keep.length === 2 &&
      keep.every((o) => o.agree > 390 && o.r - o.l > W * 0.17)
    ) {
      const [a, b] = keep;
      if (Math.max(a.l, b.l) - Math.min(a.r, b.r) < W * 0.08)
        axis = angle(heat, W, {
          l: Math.min(a.l, b.l),
          r: Math.max(a.r, b.r),
          b: Math.max(a.b, b.b),
          t: Math.min(a.t, b.t),
        });
    }
    if (axis) mask.axis = axis;
  }
  return mask;
}

// Recover faint tiles when the initial pass only saw a few disconnected
// letters. Require two independent repeat periods supported across the image.
function neutralGrid(rgba, W, H) {
  // A translucent white stroke weakens chroma. Compare a smoothed
  // neutral component against its neighborhood to suppress grain.
  if (W < 512 || H < 384) return;
  const n = W * H,
    z = new Float32Array(n);
  let rough = 0;
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4],
      g = rgba[i * 4 + 1],
      b = rgba[i * 4 + 2];
    z[i] = Math.min(r, g, b) - 0.75 * Math.max(r, g, b);
    if (i % W && Math.abs(g - rgba[i * 4 - 3]) > 12) rough++;
  }
  if (rough < n * 0.12) return;
  const heat = new Float32Array(n).fill(-12);
  for (let y = 7; y < H - 7; y++)
    for (let x = 7; x < W - 7; x++) {
      const i = y * W + x;
      let local = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) local += z[i + dy * W + dx] / 9;
      const bg =
        (z[i - 7] +
          z[i + 7] +
          z[i - 7 * W] +
          z[i + 7 * W] +
          z[i - 7 * W - 7] +
          z[i - 7 * W + 7] +
          z[i + 7 * W - 7] +
          z[i + 7 * W + 7]) /
        8;
      heat[i] = (local - bg - 12) * 0.42;
    }
  const grid = tileMask(heat, W, H, true);
  if (!grid || grid.P * grid.Q > n / 6) return;
  const { mask, P, Q } = grid;
  // Reject random phase coincidences and ordinary repeating textures.
  // Prune isolated phase coincidences. Do this once per tile and
  // wrap at both edges so lettering crossing the origin stays whole.
  const phase = new Uint8Array(P * Q);
  for (let y = 0; y < Q; y++) phase.set(mask.subarray(y * W, y * W + P), y * P);
  const stack = new Uint32Array(P * Q);
  for (let i = 0; i < phase.length; i++) {
    if (phase[i] !== 1) continue;
    let len = 1;
    phase[i] = 2;
    stack[0] = i;
    for (let p = 0; p < len; p++) {
      const k = stack[p],
        x = k % P,
        y = Math.floor(k / P);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const j = ((y + dy + Q) % Q) * P + ((x + dx + P) % P);
          if (phase[j] === 1) {
            phase[j] = 2;
            stack[len++] = j;
          }
        }
    }
    if (len < 65) for (let k = 0; k < len; k++) phase[stack[k]] = 0;
  }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (!phase[(y % Q) * P + (x % P)]) mask[y * W + x] = 0;
  let strokes = 0,
    near = 0;
  for (let y = 3; y < Q - 3; y++)
    for (let x = 3; x < P - 3; x++) {
      const i = y * W + x;
      if (!mask[i]) continue;
      strokes++;
      if (mask[i - 3] + mask[i + 3] + mask[i - W * 3] + mask[i + W * 3] >= 2)
        near++;
    }
  if (strokes < 240 || near < strokes * 0.55) return;
  const delta = restoreGrid(rgba, W, H, mask, P, Q);
  if (!delta) return;
  mask.delta = delta;
  return mask;
}

function tileMask(z, W, H, neutral = false) {
  const pts = [];
  for (let i = 0; i < z.length; i++) if (z[i] > 3) pts.push(i);
  if (pts.length < 1600 || pts.length > W * H * 0.19) return;
  function period(n, step) {
    const start = Math.floor(Math.max(n * 0.09, 64)),
      stop = Math.floor(n * 0.485);
    let best = 0,
      shift = 0;
    const stride = Math.ceil(pts.length / 4200);
    const hist = new Float32Array(stop + 24);
    for (let delta = start; delta < stop; delta++) {
      let count = 0,
        both = 0;
      for (let j = 0; j < pts.length; j += stride) {
        const i = pts[j];
        if (step === 1 ? (i % W) + delta < W : i + delta * W < W * H) {
          count++;
          if (z[i + step * delta] > 1.8) both++;
        }
      }
      if (count < (pts.length / stride) * 0.3) continue;
      const f = (hist[delta] = both / count);
      if (f > best) {
        best = f;
        shift = delta;
      }
    }
    const noise = Math.max(hist[shift - 14] || 0, hist[shift + 14] || 0);
    if (best > (neutral ? 0.052 : 0.19) && best > noise * 1.65) return shift;
  }
  const P = period(W, 1),
    Q = period(H, W);
  if (!P || !Q) return;
  const m = P * Q,
    score = new Float32Array(m),
    hits = new Uint8Array(m),
    count = new Uint8Array(m);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x,
        j = (y % Q) * P + (x % P);
      score[j] += 1 / (1 + Math.exp(-z[i]));
      hits[j] += z[i] > 1.4 ? 1 : 0;
      count[j]++;
    }
  const pattern = new Uint8Array(m);
  for (let y = 0; y < Q; y++)
    for (let x = 0; x < P; x++) {
      const j = y * P + x;
      if (
        hits[j] <
          (neutral
            ? Math.max(3, count[j] * 0.3)
            : Math.max(2, count[j] * 0.22)) ||
        score[j] < count[j] * 0.3
      )
        continue;
      for (let a = -2; a <= 2; a++)
        for (let u = -2; u <= 2; u++)
          if (a * a + u * u <= 5) {
            const r = ((y + a + Q) % Q) * P + ((x + u + P) % P);
            if (
              score[r] > (neutral ? 0.034 : 0.08) * count[r] ||
              a * a + u * u <= 2
            )
              pattern[r] = 1;
          }
    }
  const mask = new Uint8Array(W * H);
  let num = 0,
    support = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (pattern[(y % Q) * P + (x % P)]) {
        mask[i] = 1;
        num++;
        if (z[i] > 3) support++;
      }
    }
  if (num > W * H * 0.15 || support < pts.length * (neutral ? 0.036 : 0.6))
    return;
  return { mask, P, Q };
}

// A white glyph inside a colored corner badge can be detected alone.
// Recover the bounded surrounding ink only when one saturated color
// surrounds the glyph, and never propagate through an open background.
function badge(rgba, W, H, o, heat, mask) {
  const a = o.r - o.l + 1,
    h = o.b - o.t + 1;
  if (
    a > W * 0.15 ||
    h > H * 0.2 ||
    a > h * 1.65 ||
    h > a * 1.75 ||
    o.sharp < 130 ||
    o.agree < 180
  )
    return;
  if (o.t > H * 0.28 && o.b < H * 0.7) return;
  const x0 = Math.floor((o.l + o.r) / 2),
    y0 = Math.floor((o.t + o.b) / 2),
    r = Math.ceil(Math.max(a, h) * 1.76);
  const L = Math.max(2, x0 - r),
    R = Math.min(W - 3, x0 + r),
    T = Math.max(2, y0 - r),
    B = Math.min(H - 3, y0 + r);
  const hist = new Uint16Array(4096);
  let key = 0,
    white = 0,
    n = 0;
  for (let y = o.t; y <= o.b; y++)
    for (let x = o.l; x <= o.r; x++) {
      const k = y * W + x,
        i = k * 4,
        u = rgba[i],
        v = rgba[i + 1],
        w = rgba[i + 2];
      if (heat[k] > 3 && Math.min(u, v, w) > 185) white++;
      if (Math.max(u, v, w) - Math.min(u, v, w) < 88) continue;
      n++;
      const bin = (u >> 4) * 256 + (v >> 4) * 16 + (w >> 4);
      if (++hist[bin] > hist[key]) key = bin;
    }
  if (white < 0.045 * a * h || hist[key] < Math.max(40, 0.075 * n)) return;
  const cr = 16 * (key >> 8) + 8,
    cg = 16 * ((key >> 4) & 15) + 8,
    cb = 16 * (key & 15) + 8;
  let px = [],
    left = R,
    right = L,
    top = B,
    bottom = T;
  for (let y = T; y <= B; y++)
    for (let x = L; x <= R; x++) {
      let k = y * W + x,
        i = k * 4;
      const d = Math.max(
        Math.abs(rgba[i] - cr),
        Math.abs(rgba[i + 1] - cg),
        Math.abs(rgba[i + 2] - cb),
      );
      if (d > 32) continue;
      px.push(k);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  const area = (right - left + 1) * (bottom - top + 1);
  if (
    px.length < white ||
    px.length < area * 0.29 ||
    area > W * H * 0.04 ||
    left >= x0 ||
    right <= x0 ||
    top >= y0 ||
    bottom <= y0
  )
    return;
  if (px.length < area * 0.46) {
    const set = new Set(px),
      groups = [];
    for (const first of px)
      if (set.delete(first)) {
        const group = [first];
        for (const i of group)
          for (const j of [i - 1, i + 1, i - W, i + W])
            if (set.delete(j)) group.push(j);
        groups.push(group);
      }
    const big = groups.sort((a, b) => b.length - a.length)[0];
    if (!big || big.length < px.length * 0.65) return;
    px = big;
  }
  mask.solidBadge = true;
  for (let i of px)
    for (let y = -2; y <= 2; y++)
      for (let x = -2; x <= 2; x++) mask[i + y * W + x] = 1;
}
// A second fragment in the same saturated ink can cross a very different
// background. Only extend locally, with support from both image scales.
function coloredLine(rgba, W, H, o, heat, mask) {
  if (o.sharp >= 40 || o.r - o.l < 120 || o.b - o.t < 90) return;
  const hist = new Uint16Array(6);
  function hue(i) {
    const r = rgba[i * 4],
      g = rgba[i * 4 + 1],
      b = rgba[i * 4 + 2],
      l = Math.min(r, g, b),
      u = Math.max(r, g, b);
    if (
      u - l < 44 ||
      Math.min(Math.abs(g - b), Math.abs(r - g), Math.abs(r - b)) > 22 ||
      Math.max(r, g, b) -
        Math.max(Math.min(r, g), Math.min(g, b), Math.min(r, b)) <
        36
    )
      return -1;
    return r === u ? 0 : g === u ? 1 : 2;
  }
  for (let y = o.t; y <= o.b; y++)
    for (let x = o.l; x <= o.r; x++) {
      const i = y * W + x,
        k = hue(i);
      if (heat[i] > 1.5 && k >= 0) hist[k]++;
    }
  const c = hist.indexOf(Math.max(...hist));
  if (hist[c] < o.n * 0.45) return;
  const w = o.r - o.l,
    t = o.b - o.t,
    points = [];
  for (
    let y = Math.max((o.t - t * 0.65) | 0, 2);
    y <= Math.min(H - 3, o.b + t * 0.65);
    y++
  )
    for (
      let x = Math.max((o.l - w * 1.6) | 0, 2);
      x <= Math.min(W - 3, o.r + w * 1.6);
      x++
    ) {
      const i = y * W + x;
      if (hue(i) === c && heat[i] > -3.8) points.push(i);
    }
  if (points.length > o.n * 8) return;
  for (let k of points)
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) mask[k + dy * W + dx] = 1;
}

function lowerType(rgba, heat, W, H, o) {
  if (
    o.t < H * 0.78 ||
    o.b - o.t > H * 0.11 ||
    o.r - o.l < 1.2 * (o.b - o.t) ||
    o.agree < 115 ||
    o.sharp < 50
  )
    return;
  let orange = 0,
    n = 0,
    spans = 0,
    inside = false,
    neutral = 0,
    min = H,
    max = 0;
  for (let x = o.l; x <= o.r; x++) {
    let col = 0;
    for (let y = o.t; y <= o.b; y++) {
      const i = y * W + x;
      if (heat[i] < 1.6) continue;
      let r = rgba[4 * i],
        g = rgba[4 * i + 1],
        b = rgba[4 * i + 2];
      if (r > 155 && r - g > 26 && g - b > 27) orange++;

      if (Math.min(r, g, b) > 150) neutral++;
      min = Math.min(min, y);
      max = Math.max(max, y);
      n++;
      col++;
    }
    const text = col >= 2;
    if (!inside && text) spans++;
    inside = text;
  }
  // Require a long line of separated glyphs, or the distinctive amber
  // ink and digit spacing typical of a printed camera timestamp.
  if (
    n >= 250 &&
    orange > n * 0.73 &&
    spans >= 4 &&
    o.r - o.l > 3.2 * (max - min)
  )
    return spans >= 9 ? 2 : 1;
  if (
    (n >= 1250 &&
      spans >= 12 &&
      neutral > n * 0.56 &&
      o.r - o.l > 8 * (max - min)) ||
    (spans >= 6 &&
      o.agree >= 1700 &&
      neutral > n * 0.9 &&
      o.r - o.l > 6.3 * (max - min) &&
      o.r - o.l > W * 0.24)
  )
    return 2;
  return 0;
}
// Fit one alpha value per repeated pixel, using only the original pixels
// in the same photo. Each tile votes with the local color of the nearest
// unmarked area. Median consensus suppresses edges unique to one copy.
function restoreGrid(rgba, W, H, mask, P, Q) {
  const length = P * Q;
  const n = W * H,
    dirs = [1, W, W - 1, W + 1],
    votes = [];
  const bg = new Float32Array(n * 3);
  let dark = 0,
    light = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!mask[i]) continue;
      let cnt = 0,
        r = 0,
        g = 0,
        b = 0;
      if (x >= 14 && x < W - 14 && y >= 14 && y < H - 14)
        for (let d of dirs) {
          let l = 1,
            u = 1;
          while (l < 12 && mask[i - l * d]) l++;
          while (u < 12 && mask[i + u * d]) u++;
          if (l === 12 || u === 12) continue;
          const L = i - (l + 1) * d,
            U = i + (u + 1) * d;
          if (mask[L] || mask[U]) continue;
          const w = 1 / ((l + u) * (l + u)),
            a = (w * u) / (l + u),
            b1 = w - a;
          r += rgba[4 * L] * a + rgba[4 * U] * b1;
          g += rgba[4 * L + 1] * a + rgba[4 * U + 1] * b1;
          b += rgba[4 * L + 2] * a + rgba[4 * U + 2] * b1;
          cnt += w;
        }
      if (!cnt) continue;
      bg[3 * i] = r / cnt;
      bg[3 * i + 1] = g / cnt;
      bg[3 * i + 2] = b / cnt;
      const diff =
        (r + g + b) / cnt - rgba[4 * i] - rgba[4 * i + 1] - rgba[4 * i + 2];
      if (diff > 36) dark++;
      if (diff < -36) light++;
    }
  if (Math.max(dark, light) < Math.min(dark, light) * 3) return;
  const ink = light > dark ? 254 : 13;
  const opacity = new Float32Array(length);
  let total = 0,
    high = 0;
  for (let j = 0; j < Q; j++)
    for (let u = 0; u < P; u++) {
      const m = j * P + u;
      if (!mask[j * W + u]) continue;
      votes.length = 0;
      for (let y = j; y < H; y += Q)
        for (let x = u; x < W; x += P) {
          const i = y * W + x;
          if (!bg[3 * i + 1]) continue;
          for (let c = 0; c < 3; c++) {
            const B = bg[3 * i + c],
              F = rgba[4 * i + c];
            if (Math.abs(B - ink) > 68) votes.push((B - F) / (B - ink));
          }
        }
      if (votes.length < 5) continue;
      votes.sort((a, b) => a - b);
      const a = (opacity[m] = Math.max(0, votes[votes.length >> 1]));
      if (a > 0.12) total++;
      if (a > 0.72) high++;
    }
  if (total < 100 || high > total * 0.18) return;
  // JPEG stores color at lower resolution. Undo luminance at the original
  // pixel, but interpolate chroma using the neighboring stroke coverage.
  const delta = new Int16Array(n * 3);
  const A = (x, y) =>
    Math.min(0.74, opacity[((y + Q) % Q) * P + ((x + P) % P)]);
  for (let i = 0; i < n; i++)
    if (mask[i]) {
      const x = i % W,
        y = Math.floor(i / W);
      const a = A(x, y);
      let blur = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
          blur += ((dx ? 1 : 2) * (dy ? 1 : 2) * A(x + dx, y + dy)) / 16;
      if (a < 0.035 && blur < 0.035) continue;
      const luma =
        rgba[i * 4] * 0.299 + rgba[i * 4 + 1] * 0.587 + rgba[i * 4 + 2] * 0.114;
      for (let c = 0; c < 3; c++) {
        const src = rgba[i * 4 + c];
        const strength = 0.85 * blur + 0.15 * a;
        delta[i * 3 + c] = Math.round(
          ((luma - ink) * a) / (1 - a) +
            ((src - luma) * strength) / (1 - strength),
        );
      }
    }
  return cleanEdges(rgba, W, n, mask, delta);
}
function cleanEdges(rgba, W, n, mask, delta) {
  // Preserve sharp structural edges. Suppress compression grain only
  // where it appears as isolated outliers in the recovered colors.
  for (let pass = 0; pass < 2; pass++) {
    const original = delta.slice();
    for (let i = W; i < n - W; i++)
      if (mask[i] && i % W && i % W < W - 1) {
        const R = rgba[i * 4] + original[3 * i],
          G = rgba[i * 4 + 1] + original[3 * i + 1],
          B = rgba[i * 4 + 2] + original[3 * i + 2];
        let r = 0,
          g = 0,
          b = 0,
          count = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            if (!dy && !dx) continue;
            const j = i + dy * W + dx;
            const dr = rgba[j * 4] + original[j * 3] - R,
              dg = rgba[j * 4 + 1] + original[j * 3 + 1] - G,
              db = rgba[j * 4 + 2] + original[j * 3 + 2] - B;
            const weight = 1 / (1 + (dr * dr + dg * dg + db * db) / 680);
            r += weight * dr;
            g += weight * dg;
            b += weight * db;
            count += weight;
          }
        if (count < 1.4) {
          let min = Infinity,
            max = 0;
          for (let j of [i - W, i + W, i - 1, i + 1]) {
            const v = rgba[4 * j + 1] + original[3 * j + 1];
            min = Math.min(min, v);
            max = Math.max(max, v);
          }
          if (max - min > 40 || (G >= min - 12 && G <= max + 12)) continue;
        }
        delta[i * 3] += Math.round((0.78 * r) / count);
        delta[i * 3 + 1] += Math.round((0.78 * g) / count);
        delta[i * 3 + 2] += Math.round((0.78 * b) / count);
      }
  }
  return delta;
}
// Rotated type often disappears on parts of the baseline. Find the
// axis from actual strokes, then verify a broader view along that axis.
function angle(heat, W, o) {
  const { l, t, r, b } = o;
  if (r - l < W * 0.19 || b - t < 56 || r - l < 1.55 * (b - t)) return;
  let n = 0,
    x = 0,
    y = 0,
    xx = 0,
    xy = 0,
    yy = 0;
  for (let j = t; j <= b; j++)
    for (let i = l; i <= r; i++)
      if (heat[j * W + i] > 2.4) {
        n++;
        x += i;
        y += j;
        xx += i * i;
        xy += i * j;
        yy += j * j;
      }
  if (n < 300) return;
  x /= n;
  y /= n;
  const slope = (xy / n - x * y) / (xx / n - x * x);
  const residual = Math.sqrt(
    Math.max(0, yy / n - y * y - slope * (xy / n - x * y)),
  );
  if (
    Math.abs(slope) > 0.86 ||
    Math.abs(slope) < 0.12 ||
    residual > (r - l) * 0.2 ||
    residual < 4
  )
    return;
  return { x, y, slope, h: residual };
}
function lineSupport(mask, w, h, view, main) {
  let { x, y, slope, h: height } = main;
  const mx = w >> 1;
  let n = 0,
    sx = 0,
    sy = 0,
    xx = 0,
    xy = 0;
  for (let j = 0; j < h - 1; j += 2)
    for (let i = 0; i < w - 1; i += 2) {
      const v = view[(j >> 1) * mx + (i >> 1)];
      if (v < 1.6 || Math.abs(j - y - slope * (i - x)) > height * 4.5 + 12)
        continue;
      n++;
      sx += i;
      sy += j;
      xx += i * i;
      xy += i * j;
    }
  if (n > 140) {
    const k = (xy - (sx * sy) / n) / (xx - (sx * sx) / n);
    if (Math.abs(k - slope) < 0.18) {
      slope = k;
      x = sx / n;
      y = sy / n;
    }
  }
  const expand = new Uint8Array(mask.length);
  let original = 0,
    retained = 0,
    added = 0;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      if (mask[k]) original++;
      if (Math.abs(j - y - slope * (i - x)) > height * 2.6 + 6) continue;
      const p = (j >> 1) * mx + (i >> 1);
      if (p >= mx * (h >> 1) || view[p] < -1.2) continue;
      let votes = 0;
      for (let dy = -3; dy <= 3; dy++)
        for (let dx = -3; dx <= 3; dx++)
          if (p + dy * mx + dx < mx * (h >> 1) && view[p + dy * mx + dx] > 1.1)
            votes++;
      if (votes < 4) continue;
      if (mask[k]) retained++;
      else added++;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++)
          if (i + dx >= 0 && i + dx < w && dx * dx + dy * dy <= 5)
            expand[k + dy * w + dx] = 1;
    }
  if (
    retained < original * 0.48 ||
    added < original * 0.018 ||
    added > original * 2.8
  )
    return;
  for (let i = 0; i < expand.length; i++) if (expand[i]) mask[i] = 1;
}
// Estimate dark overlay opacity from the distribution of contrast on
// either side of a stroke. Keep the source gradients whenever possible.
function liftDark(src, W, H, mask, view, pale = false) {
  const w = W >> 1,
    h = H >> 1,
    size = w * h,
    n = W * H,
    ink = pale ? 0 : 18;
  const list = [],
    hist = new Float32Array(101);
  let strong = 0,
    dark = 0,
    weight = 0;
  const peak = (i) => Math.max(src[4 * i], src[4 * i + 1], src[4 * i + 2]);
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (!mask[i]) continue;
      list.push(i);
      const j = (y >> 1) * w + (x >> 1);
      if (view[j] < 2.4) continue;
      strong++;
      if (
        !pale &&
        view[j + size] + view[j + 2 * size] + view[j + 3 * size] < 0.12
      )
        continue;
      dark++;
      if ((x | y) & 1 || x < 20 || y < 20 || x >= W - 20 || y >= H - 20)
        continue;
      const fg = peak(i);
      for (const step of [1, -1, W, -W])
        for (let d = 5; d <= 18; d += 2) {
          const p = i + step * d;
          if (view[(Math.floor(p / W) >> 1) * w + ((p % W) >> 1)] > -2)
            continue;
          const bg = peak(p);
          if (bg > 105 && bg > fg + 22) {
            const bin = Math.round((100 * (bg - fg)) / (bg - ink));
            if (bin > 14 && bin < 72) {
              hist[bin]++;
              weight++;
            }
          }
          break;
        }
    }
  if (dark < 450 || dark < strong * 0.72 || weight < 110) return;
  let mode = 0,
    best = 0;
  for (let k = 16; k <= 66; k++) {
    let v = 0;
    for (let j = -4; j <= 4; j++) v += hist[k + j] * (5 - Math.abs(j));
    if (v > best) {
      best = v;
      mode = k;
    }
  }
  if (best < weight * (pale ? 0.55 : 0.85)) return;
  const amount = mode / (100 - mode);
  const guide = new Float32Array(n),
    val = new Float32Array(n),
    gain = new Float32Array(n),
    prob = new Float32Array(n);
  // Photographic colors repeat across the scene. In weak regions of
  // pale marks, compare both hypotheses to the unmarked color palette.
  const histogram = new Float32Array(32 ** 3);
  function bin(i, f) {
    const k = f / Math.max(1, guide[i]);
    const a = Math.min(31, Math.floor((src[4 * i] * (1 + k)) / 8));
    const b = Math.min(31, Math.floor((src[4 * i + 1] * (1 + k)) / 8));
    const c = Math.min(31, Math.floor((src[4 * i + 2] * (1 + k)) / 8));
    return a * 1024 + b * 32 + c;
  }
  if (pale) {
    for (let i = 0; i < n; i++) if (!mask[i]) histogram[bin(i, 0)]++;
    for (const step of [1, 32, 1024]) {
      const old = histogram.slice();
      for (let i = 0; i < old.length; i++) {
        const j = ((i / step) | 0) % 32;
        histogram[i] +=
          ((j === 0 ? 0 : old[i - step]) + (j === 31 ? 0 : old[i + step])) *
          0.52;
      }
    }
    for (let i = 0; i < histogram.length; i++)
      histogram[i] = Math.log(1 + histogram[i]);
  }
  for (let i = 0; i < n; i++)
    guide[i] =
      0.55 * peak(i) +
      0.45 *
        (0.299 * src[i * 4] + 0.587 * src[i * 4 + 1] + 0.114 * src[i * 4 + 2]);
  for (const i of list) {
    const x = i % W,
      y = Math.floor(i / W),
      j = (y >> 1) * w + (x >> 1);
    const p = 1 / (1 + Math.exp(-view[j]));
    if (pale) {
      const f = Math.min(guide[i] * amount, Math.max(0, 258 - peak(i)));
      const diff = histogram[bin(i, f)] - histogram[bin(i, 0)];
      prob[i] = 1 / (1 + Math.exp(-view[j] * 0.68 - diff * 1.1));
      gain[i] = guide[i] * amount;
      val[i] = f * prob[i];
      continue;
    }
    prob[i] = p;
    gain[i] = Math.max(0, (guide[i] - ink) * amount);
    val[i] = Math.min(gain[i] * p, Math.max(0, 259 - peak(i)));
  }
  // Alternate sweep directions so the reconstruction has no directional bias.
  // Penalize gradients across the stroke more than genuine scene edges.
  const offsets = [1, -1, W, -W];
  for (let pass = 0; pass < 7; pass++) {
    for (let k = 0; k < list.length; k++) {
      const i = list[pass % 2 ? k : list.length - 1 - k];
      const max = Math.min(gain[i], Math.max(0, 259 - peak(i)));
      if (max < 2) continue;
      const prior = prob[i],
        expected = gain[i] * prior;
      let a = 0,
        best = Infinity;
      for (let m = 0; m <= 10; m++) {
        const f = m * max * 0.1;
        let e =
          (pale ? 0.22 : 0.34) * Math.abs(f - expected) +
          (pale ? 0.33 : 0.095) * Math.min(f, gain[i] - f);
        if (pale) e -= 7 * histogram[bin(i, f)];
        for (let u = 0; u < 4; u++) {
          const j = i + offsets[u],
            d = guide[i] + f - guide[j] - val[j];
          e += Math.min(pale ? 59 : 32, Math.sqrt(d * d + 4));
        }
        if (e < best) {
          a = f;
          best = e;
        }
      }
      val[i] = a;
    }
  }
  const delta = new Int16Array(3 * n);
  for (const i of list) {
    const fraction = val[i] / Math.max(0.1, guide[i] - ink);
    let total = 0;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const j = i + dy * W + dx;
        total +=
          (val[j] / Math.max(0.1, guide[j] - ink)) *
          (dy ? 1 : 2) *
          (dx ? 1 : 2);
      }
    const luma =
      0.299 * src[i * 4] + 0.587 * src[i * 4 + 1] + 0.114 * src[i * 4 + 2];
    for (let c = 0; c < 3; c++)
      delta[3 * i + c] = Math.round(
        (luma - ink) * fraction + ((src[i * 4 + c] - luma) * total) / 16,
      );
  }
  return cleanEdges(src, W, n, mask, delta);
}
// Keep a long edge behind a small, solid corner badge if opposite
// boundaries agree in one direction much better than in the other.
function bridge(src, W, H, mask) {
  const xs = [],
    ys = [];
  for (let i = 0; i < mask.length; i++)
    if (mask[i]) {
      xs.push(i % W);
      ys.push(Math.floor(i / W));
    }
  if (xs.length < 1800 || xs.length > W * H * 0.04) return;
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  const l = xs[0],
    r = xs.at(-1),
    t = ys[0],
    b = ys.at(-1);
  if (
    l < 5 ||
    r >= W - 5 ||
    t < 5 ||
    b >= H - 5 ||
    xs.length < (r - l) * (b - t) * 0.48
  )
    return;
  const rows = [],
    cols = [];
  for (let j = t; j <= b; j++)
    for (let i = l; i <= r; i++)
      if (mask[j * W + i]) {
        if (!rows[j]) rows[j] = [i, i];
        rows[j][1] = i;
        if (!cols[i]) cols[i] = [j, j];
        cols[i][1] = j;
      }
  function distance(i, j) {
    let v = 0;
    for (let c = 0; c < 3; c++) v += Math.abs(src[4 * i + c] - src[4 * j + c]);
    return v / 3;
  }
  function cost(spans, stride, cross) {
    const d = [];
    for (let k = 0; k < spans.length; k++)
      if (spans[k]) {
        const [a, b] = spans[k];
        d.push(
          distance(k * cross + (a - 2) * stride, k * cross + (b + 2) * stride),
        );
      }
    d.sort((a, b) => a - b);
    return d[Math.floor(d.length * 0.55)];
  }
  const h = cost(rows, 1, W),
    v = cost(cols, W, 1);
  if (Math.min(h, v) > 48 || Math.max(h, v) < Math.min(h, v) * 1.5 + 15) return;
  const stride = v < h ? W : 1,
    cross = v < h ? 1 : W,
    spans = v < h ? cols : rows;
  const delta = new Int16Array(mask.length * 3);
  for (let k = 0; k < spans.length; k++)
    if (spans[k]) {
      const [a, b] = spans[k],
        p = k * cross + (a - 2) * stride,
        q = k * cross + (b + 2) * stride;
      for (let j = a; j <= b; j++) {
        const i = k * cross + j * stride;
        if (!mask[i]) continue;
        const f = (j - a + 2) / (b - a + 4);
        for (let c = 0; c < 3; c++)
          delta[3 * i + c] =
            Math.round(src[4 * p + c] * (1 - f) + src[4 * q + c] * f) -
            src[i * 4 + c];
      }
    }
  return delta;
}
// If the normal scales disagree on a large central mark, check the
// opposite polarity. Require a strong tilted baseline on a neutral view
// before looking for pale strokes in the shadow detail.
function paleLine(model, src, W, H, mask) {
  const w = W >> 2,
    h = H >> 2;
  function negative(scale, cap) {
    const ww = Math.floor(W / scale),
      hh = Math.floor(H / scale);
    const data = new Uint8ClampedArray(ww * hh * 4);
    for (let y = 0; y < hh; y++)
      for (let x = 0; x < ww; x++)
        for (let c = 0; c < 3; c++) {
          let s = 0;
          for (let j = 0; j < scale; j++)
            for (let i = 0; i < scale; i++)
              s += src[((y * scale + j) * W + scale * x + i) * 4 + c];
          data[(y * ww + x) * 4 + c] = 255 - Math.min(cap, s / (scale * scale));
        }
    return predict(model, data, ww, hh);
  }
  const estimate = negative(4, 255);
  let n = 0,
    x = 0,
    y = 0,
    xx = 0,
    xy = 0,
    yy = 0,
    sharp = 0,
    peak = 0;
  for (let i = 0; i < estimate.length; i++) {
    if (estimate[i] < 2.4) continue;
    n++;
    const u = i % w,
      v = Math.floor(i / w);
    x += u;
    y += v;
    xx += u * u;
    xy += u * v;
    yy += v * v;
    if (estimate[i] > 4.8) sharp++;
    peak = Math.max(peak, estimate[i]);
  }
  if (n < 150 || sharp < 45 || peak < 7 || n > w * h * 0.07) return;
  x /= n;
  y /= n;
  const slope = (xy / n - x * y) / (xx / n - x * x);
  const radius = Math.sqrt(
    Math.max(0, yy / n - y * y - slope * (xy / n - x * y)),
  );
  if (
    !Number.isFinite(radius) ||
    y < h * 0.25 ||
    y > h * 0.73 ||
    x < w * 0.17 ||
    x > w * 0.83 ||
    Math.abs(slope) < 0.055 ||
    Math.abs(slope) > 0.75 ||
    radius < 2 ||
    radius > h * 0.07
  )
    return;
  const view = negative(3, 150),
    small = Math.floor(W / 3);
  const ids = [],
    combined = new Float32Array((W >> 1) * (H >> 1)).fill(-10);
  for (let j = 3; j < H - 3; j++)
    for (let u = 3; u < W - 3; u++) {
      if (Math.abs(j / 4 - y - slope * (u / 4 - x)) > radius * 4.5 + 4)
        continue;
      const a = estimate[(j >> 2) * w + (u >> 2)],
        b = view[Math.floor(j / 3) * small + Math.floor(u / 3)];
      combined[(j >> 1) * (W >> 1) + (u >> 1)] = b * 0.75 + a * 0.45 - 0.9;
      if (
        ((b > 0.6 && a > -3.4) || (a > 1.6 && b > -0.7)) &&
        Math.min(
          src[4 * (j * W + u)],
          src[4 * (j * W + u) + 1],
          src[4 * (j * W + u) + 2],
        ) > 72
      )
        ids.push(j * W + u);
    }
  if (ids.length < 0.004 * W * H || ids.length > 0.055 * W * H) return;
  for (let i of ids)
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++)
        if (dx * dx + dy * dy <= 5) mask[i + dy * W + dx] = 1;
  const inverted = new Uint8ClampedArray(src.length);
  for (let i = 0; i < src.length; i++) inverted[i] = 255 - src[i];
  const delta = liftDark(inverted, W, H, mask, combined, true);
  if (!delta) {
    mask.fill(0);
    return;
  }
  for (let i = 0; i < delta.length; i++) delta[i] = -delta[i];
  mask.delta = delta;
}
// In a partial round seal the two arcs should share a center and
// independently lighten the background in most angular sectors.
function sealRings(src, W, H, mask, heat, o) {
  const span = Math.max(o.r - o.l, o.b - o.t);
  if (
    span < 80 ||
    span > 320 ||
    Math.min(o.r - o.l, o.b - o.t) < 0.72 * span ||
    o.agree < 700
  )
    return;
  const cx = (o.l + o.r) / 2,
    cy = (o.t + o.b) / 2;
  const dirs = Array.from({ length: 96 }, (_, i) => [
    Math.cos((i * Math.PI) / 48),
    Math.sin((i * Math.PI) / 48),
  ]);
  const sample = (x, y) => {
    const i = ((y | 0) * W + (x | 0)) * 4;
    return 0.6 * Math.min(src[i], src[i + 1], src[i + 2]) + 0.4 * src[i + 1];
  };
  function support(x, y, r, step = 1) {
    let total = 0;
    const gap = Math.max(4, r * 0.059);
    for (let j = 0; j < dirs.length; j += step) {
      const [u, v] = dirs[j],
        X = x + r * u,
        Y = y + r * v;
      const m = sample(X, Y),
        a = sample(X - gap * u, Y - gap * v),
        b = sample(X + gap * u, Y + gap * v);
      if (m < 100) continue;
      total += Math.min(1, Math.max(0, (m - Math.max(a, b) - 5) / 25));
    }
    return (total * step) / dirs.length;
  }
  const stride = Math.max(2, Math.round(span / 68));
  let x,
    y,
    r,
    best = 0.37;
  for (let j = -8; j <= 8; j++)
    for (let k = -8; k <= 8; k++) {
      const u = cx + j * stride,
        v = cy + k * stride;
      for (let d = Math.round(span * 0.36); d < span * 0.62; d += 2) {
        if (u < d + 12 || v < d + 12 || u >= W - d - 12 || v >= H - d - 12)
          continue;
        const s = support(u, v, d, 3);
        if (s > best) {
          x = u;
          y = v;
          r = d;
          best = s;
        }
      }
    }
  if (!r) return;
  function fit(X, Y, R, range) {
    let best = 0,
      match;
    for (let j = -range; j <= range; j++)
      for (let k = -range; k <= range; k++)
        for (let t = -6; t <= 6; t++) {
          const score = support(X + j * 0.5, Y + k * 0.5, R + t * 0.5);
          if (score > best) {
            best = score;
            match = { x: X + j * 0.5, y: Y + k * 0.5, r: R + t * 0.5, score };
          }
        }
    return match;
  }
  const first = fit(x, y, r, stride + 1);
  if (!first || first.score < 0.53) return;
  let next;
  for (let d = Math.ceil(first.r * 0.69); d < first.r * 1.33; d++) {
    if (
      Math.abs(d - first.r) < Math.max(8, 0.094 * first.r) ||
      d + 13 >= Math.min(first.x, first.y, W - first.x, H - first.y)
    )
      continue;
    const s = support(first.x, first.y, d);
    if (s > 0.5 && (!next || s > next.score)) next = { score: s, r: d };
  }
  if (!next) return;
  const second = fit(first.x, first.y, next.r, 2);
  if (!second || Math.abs(second.r - first.r) < 7) return;
  x = (first.x + second.x) / 2;
  y = (first.y + second.y) / 2;
  const rings = [first, second].sort((a, b) => a.r - b.r);
  for (const ring of rings) {
    let a = ring.r,
      b = a;
    while (ring.r - a < 7 && support(x, y, a - 0.5) > 0.33) a -= 0.5;
    while (b - ring.r < 7 && support(x, y, b + 0.5) > 0.33) b += 0.5;
    ring.r = (a + b) / 2;
    ring.width = (b - a) / 2 + 0.55;
  }
  const outer = rings[1].r,
    inner = rings[0].r,
    pad = Math.ceil(outer) + 9;
  if (Math.min(x, y, W - x, H - y) <= pad) return;
  const proposed = new Uint8Array(W * H),
    confidence = new Float32Array((W >> 1) * (H >> 1)).fill(-9);
  let agreed = 0,
    kept = 0,
    count = 0,
    missing = 0;
  for (let j = Math.floor(y) - pad; j <= y + pad; j++)
    for (let k = Math.floor(x) - pad; k <= x + pad; k++) {
      const i = j * W + k,
        d = Math.hypot(k + 0.5 - x, j + 0.5 - y);
      const a = Math.min(...rings.map((r) => Math.abs(d - r.r) - r.width));
      if (a > 1.65 && (d > inner - 4 || !mask[i])) continue;
      proposed[i] = 1;
      count++;
      if (mask[i]) kept++;
      else if (a < 0) missing++;
      if (a < 0 && heat[i] > 1) agreed++;
      const z = (j >> 1) * (W >> 1) + (k >> 1);
      confidence[z] = Math.max(confidence[z], a < 2 ? 3 - 3 * a : heat[i]);
    }
  if (missing < count * 0.045 || agreed < count * 0.11 || kept < count * 0.47)
    return;
  const inverse = new Uint8ClampedArray(src.length);
  for (let i = 0; i < src.length; i++) inverse[i] = 255 - src[i];
  const delta = liftDark(inverse, W, H, proposed, confidence, true);
  if (!delta) return;
  for (let i = 0; i < delta.length; i++) delta[i] = -delta[i];
  mask.set(proposed);
  mask.delta = delta;
}

// A large oblique word can be split into several weak fragments at full
// resolution. Require agreement across two wider views on the baseline,
// direction of the ink and estimated transparency before joining them.
function slantedInk(model, src, W, H, base) {
  const w = W >> 1,
    h = H >> 1,
    n = w * h;
  function sample(s) {
    const a = Math.floor(W / s),
      b = Math.floor(H / s),
      thumb = new Uint8ClampedArray(a * b * 4);
    for (let y = 0; y < b; y++)
      for (let x = 0; x < a; x++)
        for (let c = 0; c < 3; c++) {
          let acc = 0;
          for (let v = 0; v < s; v++)
            for (let u = 0; u < s; u++)
              acc += src[4 * ((y * s + v) * W + x * s + u) + c];
          thumb[4 * (y * a + x) + c] = acc / (s * s);
        }
    return { a, b, d: predict(model, thumb, a, b, 4) };
  }
  const { a, b, d } = sample(3),
    size = a * b,
    pts = [];
  let positive = 0,
    negative = 0;
  for (let i = 0; i < size; i++) {
    if (d[i] < 2.3) continue;
    const v = d[i + size] + d[i + 2 * size] + d[i + 3 * size];
    if (v > 0.15) positive++;
    else if (v < -0.15) negative++;
    pts.push(i);
  }
  if (
    pts.length < size * 0.004 ||
    pts.length > size * 0.075 ||
    Math.max(positive, negative) < pts.length * 0.69
  )
    return;
  const bright = negative > positive;
  let x = 0,
    y = 0,
    xx = 0,
    xy = 0,
    yy = 0;
  for (const i of pts) {
    const u = i % a,
      v = Math.floor(i / a);
    x += u;
    y += v;
    xx += u * u;
    xy += u * v;
    yy += v * v;
  }
  const count = pts.length;
  x /= count;
  y /= count;
  const variance = xx / count - x * x,
    slope = (xy / count - x * y) / variance;
  const band = Math.sqrt(
    Math.max(0, yy / count - y * y - slope * slope * variance),
  );
  if (
    !Number.isFinite(band) ||
    variance < (a * 0.064) ** 2 ||
    band < 3 ||
    band > Math.sqrt(variance) * 0.36 ||
    Math.abs(slope) < 0.13 ||
    Math.abs(slope) > 0.82 ||
    y < b * 0.19 ||
    y > b * 0.8
  )
    return;
  const other = sample(4),
    view = new Float32Array(4 * n).fill(-14),
    mask = new Uint8Array(W * H);
  let shared = 0,
    agreed = 0;
  for (let j = 1; j < h - 1; j++)
    for (let i = 1; i < w - 1; i++) {
      if (
        Math.abs((j * 2) / 3 - y - slope * ((i * 2) / 3 - x)) >
        band * 2.45 + 2
      )
        continue;
      const p = Math.floor((2 * j) / 3) * a + Math.floor((2 * i) / 3),
        q = (j >> 1) * other.a + (i >> 1),
        v = d[p],
        t = other.d[q],
        k = j * w + i;
      if (!Number.isFinite(v + t)) continue;
      view[k] = 0.64 * v + 0.36 * t;
      for (let c = 1; c < 4; c++) view[k + n * c] = d[p + size * c];
      if (v > 1 && t > 0) {
        shared++;
        if (base[2 * j * W + 2 * i]) agreed++;
      }
      if (view[k] < -1.3 || Math.max(t, v) < -0.4) continue;
      for (let dy = -2; dy < 4; dy++)
        for (let dx = -2; dx < 4; dx++) mask[(j * 2 + dy) * W + i * 2 + dx] = 1;
    }
  if (shared < count * 0.85 || agreed < shared * 0.24) return;
  const pixels = bright ? Uint8ClampedArray.from(src, (c) => 255 - c) : src;
  const delta = liftDark(pixels, W, H, mask, view, bright);
  if (!delta) return;
  if (bright) for (let i = 0; i < delta.length; i++) delta[i] = -delta[i];
  mask.delta = delta;
  return mask;
}

// A non-periodic repeat or a complete selection needs no second inference.
function hasRepeatGaps(base, W, H) {
  const phase = tileMask(
    Float32Array.from(base, (x) => (x ? 7 : -9)),
    W,
    H,
  );
  if (!phase) return false;
  const { P, Q } = phase;
  let hits = 0,
    holes = 0;
  for (let i = W * 3; i < base.length - W * 3; i++) {
    if (!base[i]) continue;
    for (const d of [-P, P, -Q * W, Q * W]) {
      const j = i + d;
      if (
        j < W * 3 ||
        j >= base.length - W * 3 ||
        Math.abs((j % W) - (i % W)) > P
      )
        continue;
      hits++;
      if (
        !base[j] &&
        !base[j - 3] &&
        !base[j + 3] &&
        !base[j - 3 * W] &&
        !base[j + 3 * W]
      )
        holes++;
    }
  }
  return holes > hits * 0.002;
}
