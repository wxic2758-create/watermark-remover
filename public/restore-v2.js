self.onmessage = async ({ data: { rgba, w, h, mask, search, bytes } }) => {
  try {
    if (
      w < 4 ||
      h < 4 ||
      w & 1 ||
      h & 1 ||
      w > 768 ||
      h > 182 ||
      w * h !== mask.length ||
      rgba.length !== 4 * w * h
    )
      throw Error();
    if (bytes) {
      self.postMessage("inference");
    } else {
      // Older editor tabs load the same model from within the worker.
      const response = await fetch("/restore-v2.wasm", { credentials: "omit" });
      if (!response.ok) throw Error();
      bytes = await response.arrayBuffer();
    }
    const {
      instance: { exports: model },
    } = await WebAssembly.instantiate(bytes);
    const z = predict(model, rgba, w, h);
    if (search) searchViews(model, rgba, w, h, z);
    let match = combine(mask, rgba, w, h, z, search);
    if (search && match?.uncertain) {
      // Only revisit a weak, validated dark line. Never introduce a new
      // suggestion by lowering the threshold on an empty image.
      const dim = Uint8ClampedArray.from(rgba, (c) => c * 0.42);
      const second = predict(model, dim, w, h);
      searchViews(model, dim, w, h, second);
      const combined = z.slice(),
        n = w * h;
      for (let i = 0; i < n; i++)
        combined[i] = Math.max(z[i], 0.9 * second[i] + 0.1 * z[i]);
      const enhanced = combined.slice();
      for (let y = 3; y < h - 3; y++)
        for (let x = 3; x < w - 3; x++) {
          const i = y * w + x;
          if (combined[i] >= 2.1 || combined[i] < -5.8) continue;
          let spatial = 0;
          for (let dy = -3; dy <= 3; dy++)
            for (let dx = -3; dx <= 3; dx++)
              if (combined[i + dx + w * dy] > -2) spatial++;
          if (spatial >= 6)
            enhanced[i] +=
              1.8 *
              Math.min(1, spatial / 14) *
              (1 - Math.max(0, combined[i] / 2.1));
        }
      const candidate = combine(mask, rgba, w, h, enhanced, true);
      if (
        candidate?.delta &&
        trimCaption(candidate, z, w, h) &&
        candidate.extended.reduce((s, x) => s + x, 0) <
          match.extended.reduce((s, x) => s + x, 0) * 1.7
      )
        match = candidate;
    }
    self.postMessage(match || null);
  } catch {
    self.postMessage(null);
  }
};
// Re-evaluate an aligned caption at the original sampling density and
// a smaller scale. The editor always asks for review before removal.
function predict(model, rgba, w, h) {
  const n = w * h,
    sum = new Float32Array(n * 4);
  const lut = Uint8Array.from({ length: 256 }, (_, i) =>
    Math.round((Math.log1p((i * 24) / 255) * 255) / Math.log(25)),
  );
  for (const scale of [1, 0.65]) {
    const W = 2 * Math.floor((w * scale) / 2),
      H = 2 * Math.floor((h * scale) / 2),
      N = W * H;
    const input = new Uint8ClampedArray(
      model.memory.buffer,
      model.input(),
      4 * N,
    );
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const a = ((x + 0.5) * w) / W - 0.5,
          b = ((y + 0.5) * h) / H - 0.5,
          j = Math.floor(a),
          k = Math.floor(b),
          fx = a - j,
          fy = b - k;
        for (let c = 0; c < 3; c++) {
          let p = (k * w + j) * 4 + c;
          const v =
            scale === 1
              ? rgba[p]
              : ((1 - fx) * rgba[p] + fx * rgba[p + 4]) * (1 - fy) +
                ((1 - fx) * rgba[p + w * 4] + fx * rgba[p + w * 4 + 4]) * fy;
          input[(y * W + x) * 4 + c] = lut[Math.round(v)];
        }
      }
    const ptr = model.infer(W, H);
    if (!ptr) throw Error();
    const z = new Float32Array(model.memory.buffer, ptr, 4 * N);
    for (let i = 0; i < n; i++) {
      let a = Math.max(0, (((i % w) + 0.5) * W) / w - 0.5),
        b = Math.max(0, ((Math.floor(i / w) + 0.5) * H) / h - 0.5);
      let x = Math.min(W - 2, Math.floor(a)),
        y = Math.min(H - 2, Math.floor(b)),
        fx = Math.min(1, a - x),
        fy = Math.min(1, b - y);
      for (let c = 0; c < 4; c++) {
        let p = c * N + y * W + x;
        const v =
          scale === 1
            ? z[p]
            : ((1 - fx) * z[p] + fx * z[p + 1]) * (1 - fy) +
              ((1 - fx) * z[p + W] + fx * z[p + W + 1]) * fy;
        sum[c * n + i] += v * (scale === 1 ? 0.56 : 0.44);
      }
    }
  }
  return sum;
}
// Combine two orientations when finding a previously missed caption.
// Keep the same two-scale support in both orientations.
function searchViews(model, rgba, w, h, z) {
  const n = w * h;
  const input = rgba.slice();
  const pixels = new Uint32Array(input.buffer);
  for (let y = 0; y < h; y++) pixels.subarray(y * w, (y + 1) * w).reverse();
  const flip = predict(model, input, w, h);
  for (let i = 0; i < n; i++) {
    const j = i + w - 1 - 2 * (i % w);
    const x = z[i],
      y = flip[j];
    const weight = 0.5 + 0.34 * Math.tanh((x - y) * 0.4);
    for (let k = 0; k < n * 4; k += n)
      z[i + k] = weight * z[i + k] + (1 - weight) * flip[j + k];
  }
}
// For an explicit search with no result, require a single, wide,
// densely supported line in the center. Scattered dark details and
// rows of isolated hardware do not qualify.
function locate(w, h, z, rgba) {
  const hist = new Uint16Array(h);
  let peak = 0;
  for (let i = 0; i < w * h; i++)
    if (z[i] > 2.6) {
      const y = Math.floor(i / w);
      if (++hist[y] > hist[peak]) peak = y;
    }
  if (hist[peak] < Math.max(45, w * 0.08)) return;
  let a = peak,
    b = peak;
  const cut = hist[peak] * 0.28;
  while (a > 0 && hist[a - 1] >= cut) a--;
  while (b < h - 1 && hist[b + 1] >= cut) b++;
  if (a < 10 || b >= h - 10 || b - a < 16 || b - a > 90) return;
  const xs = new Uint16Array(w);
  let count = 0,
    dark = 0;
  for (let y = a; y <= b; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (z[i] > 2.6) {
        count++;
        xs[x]++;
        if (rgba[4 * i + 1] < 90) dark++;
      }
    }
  if (count < 920 || dark < count * 0.74) return;
  const quantile = (f) => {
    let k = count * f;
    for (let i = 0; i < w; i++) if ((k -= xs[i]) <= 0) return i;
    return w - 1;
  };
  const l = quantile(0.02),
    r = quantile(0.98),
    height = b - a + 1;
  if (
    r - l < Math.max(136, height * 4.2) ||
    r - l > height * 16 ||
    count < (r - l) * height * 0.09
  )
    return;
  const mask = new Uint8Array(w * h);
  for (let y = a - 3; y <= b + 3; y++)
    for (
      let x = Math.max(0, l - height);
      x <= Math.min(w - 1, r + height);
      x++
    ) {
      const i = y * w + x;
      if (z[i] > -0.2) mask[i] = 1;
    }
  return mask;
}
// Fit V = B*(1-a) + ink*a at likely opposite sides of the same
// stroke. Sample both directions so shadows of ordinary edges do not
// dictate the ink estimate.
function estimate(rgba, gray, prob, w, h, y0, y1) {
  const pairs = [];
  for (let y = y0; y <= y1; y++)
    for (let x = 16; x < w - 16; x += 2) {
      const p = y * w + x;
      if (prob[p] < 0.92) continue;
      for (let step of [1, w, 1 + w, 1 - w]) {
        let l = p,
          r = p;
        for (let a = 1; a <= 13 && prob[l] > 0.08; a++) l -= step;
        for (let a = 1; a <= 13 && prob[r] > 0.08; a++) r += step;
        if (prob[l] > 0.08 || prob[r] > 0.08 || !gray[l] || !gray[r]) continue;
        if (prob[l - step] > 0.08 || prob[r + step] > 0.08) continue;
        if (prob[p - step] < 0.84 || prob[p + step] < 0.84) continue;
        l -= step;
        r += step;
        const diff = Math.abs(gray[l] - gray[r]);
        if (diff > 10 + 0.12 * (gray[l] + gray[r])) continue;
        const bg = gray[l] + ((gray[r] - gray[l]) * (p - l)) / (r - l);
        for (let j = 0; j < 3; j++) {
          const a = rgba[4 * l + j],
            b = rgba[4 * r + j];
          if (Math.abs(a - b) < 5 + 0.11 * (a + b))
            pairs.push(a + ((b - a) * (p - l)) / (r - l), rgba[p * 4 + j]);
        }
        pairs.push(bg, gray[p]);
      }
    }
  if (pairs.length < 160) return;
  const stride = Math.max(1, Math.ceil(pairs.length / 6400));
  let best = Infinity,
    alpha = 0,
    color = 0;
  for (let a = 0.3; a < 0.84; a += 0.01)
    for (let ink = 0; ink <= 32; ink++) {
      let loss = 0;
      for (let i = 0; i < pairs.length; i += 2 * stride) {
        const d = Math.abs(pairs[i] * (1 - a) + a * ink - pairs[i + 1]);
        loss += Math.min(1, d / (9 + pairs[i] * 0.12));
      }
      if (loss < best) {
        best = loss;
        alpha = a;
        color = ink;
      }
    }
  return [alpha, color, (best * stride * 2) / pairs.length];
}
// Require agreement between the two models on the initial selection,
// or a high-confidence central line for an explicit fallback search.
function combine(mask, rgba, w, h, z, search = false) {
  if (search) {
    mask = locate(w, h, z, rgba);
    if (!mask) return;
  }
  const n = w * h,
    rows = new Uint16Array(h);
  const gray = new Float32Array(n),
    prob = new Float32Array(n);
  let l = w,
    r = 0,
    t = h,
    b = 0,
    count = 0,
    aligned = 0;
  for (let i = 0; i < n; i++) {
    if (mask[i]) {
      const x = i % w,
        y = Math.floor(i / w);
      l = Math.min(l, x);
      r = Math.max(r, x);
      t = Math.min(t, y);
      b = Math.max(b, y);
      rows[y]++;
      count++;
      if (z[i] > 0) aligned++;
    }
    gray[i] = (rgba[i * 4] + rgba[i * 4 + 1] + rgba[i * 4 + 2]) / 3;
    prob[i] = 1 / (1 + Math.exp(-z[i]));
  }
  if (!count || aligned < count * 0.16 || r - l < 2 * (b - t)) return;
  const q = (f) => {
    let k = count * f;
    for (let i = 0; i < h; i++) if ((k -= rows[i]) <= 0) return i;
    return h - 1;
  };
  const height = q(0.925) - q(0.075) + 1;
  const y0 = q(0.075) - 7,
    y1 = q(0.925) + 7;
  if (y0 < 7 || y1 >= h - 7 || height < 10) return;
  const x0 = Math.max(3, l - Math.floor(height * (search ? 0.6 : 3.65))),
    x1 = Math.min(w - 4, r + Math.floor(height * (search ? 0.6 : 3.65)));
  let extra = 0,
    signal = 0,
    found = 0;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const i = y * w + x;
      if (z[i] > 0) {
        found++;
        if (!mask[i]) extra++;
        signal += z[n + i];
      }
    }
  // Already complete selections and inconsistent detections stay on the
  // ordinary repair path. Reject opaque or poorly explained observations.
  if (found < 100 || extra > found * 0.48 || (!search && extra < found * 0.018))
    return;
  const fit = estimate(
    rgba,
    gray,
    prob,
    w,
    h,
    Math.max(16, y0),
    Math.min(h - 17, y1),
  );
  if (!fit) return;
  const [alpha, color, loss] = fit;
  if (loss > (search ? 0.215 : 0.245) || alpha > 0.73 || alpha < 0.34) return;
  const dark = signal / found < 0.045;
  const extended = mask.slice(),
    delta = new Float32Array(n * 3);
  let added = 0,
    spread = 0;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const i = y * w + x;
      let nearby = 0;
      for (let v = -2; v <= 2; v++)
        for (let u = -2; u <= 2; u++) if (z[i + v * w + u] > -0.85) nearby++;
      if (!mask[i] && (z[i] < -3.8 || nearby < 4)) continue;
      if (!mask[i]) {
        extended[i] = 1;
        added++;
        if (x < l || x > r) spread++;
      }
      // Invert the translucent layer in source color space. In low contrast,
      // trust the learned residual more, so the inversion does not amplify grain.
      const a = alpha * prob[i];
      for (let c = 0; c < 3; c++) {
        const src = rgba[i * 4 + c],
          da = ((src - color) * a) / (1 - a),
          dn = (src + 20.4) * z[(c + 1) * n + i];
        const gain =
          (dark ? 0.56 : 0.9) * Math.min(1, 0.32 + Math.abs(src - color) / 14);
        const cap = Math.min(152, src * 1.7 + 8);
        delta[3 * i + c] = Math.max(
          -cap,
          Math.min(cap, da * gain + dn * (1 - gain)),
        );
      }
    }
  if (
    added > count * (search ? 0.95 : 0.61) ||
    spread > count * (loss < 0.16 && aligned >= count * 0.4 ? 0.55 : 0.44) ||
    added < count * 0.013
  )
    return;
  // An almost opaque layer strongly amplifies quantization errors.
  // With a reliable contour, give the existing guided repair a narrow
  // rim to sample beyond the antialiased edges.
  if (alpha > 0.65 && loss < 0.125) {
    const padded = extended.slice();
    for (let i = 2 * w; i < n - 2 * w; i++) {
      if (!extended[i] || i % w < 2 || i % w >= w - 2 || prob[i] < 0.22)
        continue;
      for (let v = -2; v <= 2; v++)
        for (let u = -2; u <= 2; u++)
          if (u * u + v * v <= 5) padded[i + v * w + u] = 1;
    }
    return { extended: padded, delta: null };
  }
  refine(delta, extended, prob, rgba, gray, w, h, dark, alpha);
  if (!search && !dark && color < 12 && signal / found > 0.25) {
    added += flatTails(extended, delta, gray, w, y0, y1, x0, x1);
    if (added > count * 0.65) return;
  }
  for (let i = 0; i < n; i++)
    if (
      extended[i] &&
      prob[i] < (dark ? 0.005 : 0.017) &&
      Math.max(
        Math.abs(delta[3 * i]),
        Math.abs(delta[3 * i + 1]),
        Math.abs(delta[3 * i + 2]),
      ) < 1.3
    ) {
      extended[i] = 0;
      delta.fill(0, 3 * i, 3 * i + 3);
    }
  return {
    extended,
    delta: Int16Array.from(delta, Math.round),
    uncertain: dark && loss > 0.135 && alpha < 0.6 && color > 6,
  };
}

// On a nearly black flat background the difference at the end of a
// word can be just a few levels. Require an independently stable surround
// and a cluster of darker pixels. Never extrapolate across a visible edge.
function flatTails(extended, delta, gray, w, y0, y1, x0, x1) {
  let added = 0;
  for (let x = x0; x <= x1; x++) {
    const hist = new Uint8Array(14);
    for (let u = -3; u <= 3; u++)
      for (let v = 1; v <= 6; v++) {
        for (const y of [y0 - v, y1 + v]) {
          const level = Math.round(gray[y * w + x + u]);
          if (level < hist.length) hist[level]++;
        }
      }
    let level = hist.indexOf(Math.max(...hist));
    if (level < 3 || hist[level] < 36) continue;
    let stable = 0;
    for (let y = y0; y <= y1; y++)
      if (Math.abs(gray[y * w + x] - level) < 0.7) stable++;
    if (stable < 4) continue;
    for (let y = y0; y <= y1; y++) {
      const i = y * w + x;
      if (gray[i] > level - 1.5 || gray[i] < level - 5) continue;
      let matches = 0;
      for (let u = -2; u <= 2; u++)
        for (let v = -2; v <= 2; v++) {
          const d = level - gray[i + u + v * w];
          if (d >= 1.5 && d <= 5) matches++;
        }
      if (matches < 9) continue;
      if (!extended[i]) {
        extended[i] = 1;
        added++;
      }
      for (let c = 0; c < 3; c++) delta[3 * i + c] = level - gray[i];
    }
  }
  return added;
}
function refine(delta, extended, prob, rgba, gray, w, h, dark, alpha) {
  const n = w * h;
  // Irregular anti-aliasing and compression make alpha less reliable
  // within 1-2px of a stroke edge. Let stable neighbors guide those pixels.
  const recon = new Float32Array(n * 3),
    uncertainty = new Float32Array(n);
  for (let i = 0; i < n; i++)
    for (let c = 0; c < 3; c++)
      recon[i * 3 + c] = rgba[i * 4 + c] + delta[i * 3 + c];
  for (let i = 2 * w; i < n - 2 * w; i++) {
    if (!extended[i] || i % w < 2 || i % w >= w - 2) continue;
    let edge = 0;
    for (let j of [i - 1, i + 1, i - w, i + w])
      edge = Math.max(edge, Math.abs(prob[i] - prob[j]));
    uncertainty[i] = Math.min(1, 4 * prob[i] * (1 - prob[i]) + 1.25 * edge);
  }
  let prev = recon;
  for (let loop = 0; loop < 3; loop++) {
    const next = prev.slice();
    for (let i = 2 * w; i < n - 2 * w; i++) {
      if (!extended[i] || i % w < 2 || i % w >= w - 2) continue;
      const a = uncertainty[i];
      for (let c = 0; c < 3; c++) {
        let v = prev[i * 3 + c],
          f = 0,
          d = 0;
        const lim = 8 + v * 0.06 + a * (12 + v * 0.35);
        for (let y = -2; y <= 2; y++)
          for (let x = -2; x <= 2; x++) {
            const j = i + y * w + x;
            if (j === i) continue;
            const t = prev[j * 3 + c] - v;
            const k =
              (3 - Math.abs(x)) *
              (3 - Math.abs(y)) *
              (1 - 0.88 * uncertainty[j]);
            const weight = k / (1 + (t / lim) ** 2);
            f += t * weight;
            d += weight;
          }
        const mix = alpha > 0.65 ? 0.49 : loop === 0 ? 0.39 : 0.16;
        next[i * 3 + c] = v + ((mix + (1 - mix) * a) * f) / d;
      }
    }
    prev = next;
  }
  for (let i = 0; i < n; i++)
    if (extended[i])
      for (let c = 0; c < 3; c++)
        delta[i * 3 + c] =
          delta[i * 3 + c] +
          (prev[i * 3 + c] - recon[i * 3 + c]) *
            (dark
              ? 0.26
              : Math.min(1, 0.14 + prob[i] * 7) * Math.min(1, gray[i] / 18));
}

// On weak searches a highlight at either end of a line can look like
// another letter. Anchor the ends to dense runs in BOTH orientations.
function trimCaption(candidate, z, w, h) {
  const columns = new Uint16Array(w);
  for (let i = 0; i < w * h; i++)
    if (candidate.extended[i] && z[i] > 3) columns[i % w]++;
  const runs = new Uint16Array(w);
  let peak = 0;
  for (let x = 10; x < w - 10; x++) {
    let s = 0;
    for (let u = x - 10; u <= x + 10; u++) s += columns[u];
    peak = Math.max(peak, s);
    runs[x] = s;
  }
  if (peak < 150) return false;
  const l = runs.findIndex((x) => x > peak * 0.57),
    r = runs.findLastIndex((x) => x > peak * 0.57);
  if (r - l < w * 0.23) return false;
  for (let i = 0; i < w * h; i++)
    if (i % w < l - 15 || i % w > r + 15) {
      candidate.extended[i] = 0;
      candidate.delta.fill(0, i * 3, i * 3 + 3);
    }
  return true;
}
