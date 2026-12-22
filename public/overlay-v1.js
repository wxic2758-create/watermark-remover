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
    self.postMessage(regions(heat, w, h, rgba));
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
      solid && brightness > 160 && chroma < 94 ? brightness * 0.67 :
      brightness > 195 && chroma < 45 ? brightness * 0.76 : 0;
    if (floor) mask.fill(0);
    // Small halo covers antialiasing at the original photo scale.
    for (let j = 0; j < n; j++) {
      const x = queue[j] % w,
        y = Math.floor(queue[j] / w);
      if (floor && light(queue[j]) < floor && heat[queue[j]] < (solid ? 1 : 2.5)) continue;
      for (let v = Math.max(t, y - 1); v <= Math.min(b, y + 1); v++)
        for (let u = Math.max(l, x - 1); u <= Math.min(r, x + 1); u++)
          mask[(v - t) * width + u - l] = 1;
    }
    // A few strong responses on skylines and foliage can seed a search
    // for repeating motifs, but should not become standalone selections.
    const repeatOnly = strong < 490 &&
      (strong < 225 || width < height * 1.94 || (width * height > 12000 && strong < 380));
    out.push({ mask, width, height, left: l, top: t, score: strong, repeatOnly });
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
