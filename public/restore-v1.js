self.onmessage = async ({ data: { rgba, w, h, mask, shadow } }) => {
  try {
    if (
      w > 640 ||
      h > 640 ||
      w * h !== mask.length ||
      rgba.length !== 4 * w * h
    )
      throw Error();
    const response = await fetch("/restore-v1.wasm", { credentials: "omit" });
    if (!response.ok) throw Error();
    const {
      instance: { exports: model },
    } = await WebAssembly.instantiate(await response.arrayBuffer());
    const match = combine(mask, rgba, w, h, predict(model, rgba, w, h), shadow);
    self.postMessage(match || null);
  } catch {
    self.postMessage(null);
  }
};
// Re-evaluate an aligned caption at the original sampling density and
// a smaller scale. Never promote a suggestion on an unmarked photo.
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
// Restrict extensions to the baseline of the confirmed selection. A lens,
// buckle or row of rivets outside that strip must remain untouched.
function combine(mask, src, w, h, z, shadow) {
  let l = w,
    r = 0,
    t = h,
    b = 0,
    count = 0,
    aligned = 0,
    signal = 0;
  const n = w * h,
    rows = new Uint16Array(h);
  for (let i = 0; i < n; i++)
    if (mask[i]) {
      let x = i % w,
        y = Math.floor(i / w);
      l = Math.min(l, x);
      r = Math.max(r, x);
      t = Math.min(t, y);
      b = Math.max(b, y);
      rows[y]++;
      count++;
      if (z[i] > 0) {
        aligned++;
        signal += Math.abs(z[n + i]);
      }
    }
  if (!count || aligned < count * 0.16 || r - l < 2 * (b - t)) return;
  const q = (f) => {
    let k = count * f;
    for (let i = 0; i < h; i++) if ((k -= rows[i]) <= 0) return i;
    return h - 1;
  };
  const y0 = q(0.075),
    y1 = q(0.925),
    height = y1 - y0 + 1;
  const x0 = Math.max(2, l - Math.floor(height * 1.7)),
    x1 = Math.min(w - 3, r + Math.floor(height * 1.7));
  let spread = 0,
    added = 0;
  const extended = mask.slice(),
    delta = new Int8Array(n * 3);
  const mix = shadow && signal / aligned > 0.14;
  for (let y = Math.max(2, y0 - 2); y <= Math.min(h - 3, y1 + 2); y++)
    for (let x = x0; x <= x1; x++) {
      let i = y * w + x;
      if (z[i] < -4.0 || src[i * 4 + 3] !== 255) continue;
      let nearby = 0;
      for (let v = -2; v <= 2; v++)
        for (let u = -2; u <= 2; u++) if (z[i + u + v * w] > -0.6) nearby++;
      if (nearby < 4) continue;
      for (let c = 0; c < 3; c++) {
        let offset = (c + 1) * n + i;
        let d = 0,
          weight = 0;
        for (let v = -2; v <= 2; v++)
          for (let a = -2; a <= 2; a++) {
            const scale = (3 - Math.abs(a)) * (3 - Math.abs(v));
            d += scale * z[offset + v * w + a];
            weight += scale;
          }
        // Keep sharp stroke ends on high-contrast backgrounds. In deep
        // shadows the neighborhood estimate is less sensitive to grain.
        d = shadow ? d / weight : (0.48 * d) / weight + 0.52 * z[offset];
        const value = src[i * 4 + c];
        const limit = Math.min(92, value * 1.8 + 5);
        const correction = Math.max(
          -limit,
          Math.min(limit, d * (value + 20.4) * (shadow ? 1.12 : 1.34)),
        );
        delta[i * 3 + c] = Math.round(correction);
      }
      if (!mask[i]) {
        if (z[i] < -0.6 && nearby < 7) continue;
        extended[i] = 1;
        added++;
        if (x < l || x > r) spread++;
      }
    }
  if (added > count * 0.65 || spread > count * 0.45 || added < count * 0.045)
    return;
  return { extended, delta, mix };
}
