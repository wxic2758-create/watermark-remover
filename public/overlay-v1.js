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
    self.postMessage(regions(heat, w, h));
  } catch {
    self.postMessage([]);
  }
};
// Join nearby strokes at preview scale. Sparse high scores on fur,
// rocks and foliage are insufficient to propose a selection.
function regions(heat, w, h) {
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
      strong < 65 ||
      n < 125 ||
      n < area * 0.07 ||
      area > w * h * 0.18 ||
      r - l < 13 ||
      b - t < 6
    )
      continue;
    l = Math.max(0, l - 9);
    t = Math.max(0, t - 5);
    r = Math.min(w - 1, r + 9);
    b = Math.min(h - 1, b + 5);
    const width = r - l + 1,
      height = b - t + 1,
      mask = new Uint8Array(width * height);
    for (let y = t; y <= b; y++)
      for (let x = l; x <= r; x++)
        if (heat[y * w + x] > -1.65) mask[(y - t) * width + x - l] = 1;
    out.push({ mask, width, height, left: l, top: t, score: strong });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 6);
}
