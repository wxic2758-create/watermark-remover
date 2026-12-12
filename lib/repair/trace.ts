type Component = {
  id: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  w: number;
  h: number;
  area: number;
  density: number;
};

type Line = { score: number; mask: Uint8Array; cap: number };

// Measure positive and negative local contrast separately. Color-channel
// extremes also reveal pale marks on bright skies and yellow camera dates.
function responses(rgb: Uint8Array, w: number, h: number) {
  const bright = new Uint8Array(w * h);
  const dark = new Uint8Array(w * h);
  const stride = w + 1;
  const sum = new Uint32Array(stride * (h + 1));
  const radius = Math.max(3, Math.round(h * 0.24));
  for (let k = 0; k < 3; k++) {
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        row += rgb[3 * (y * w + x) + k];
        const j = y * stride + x + 1;
        sum[j + stride] = sum[j] + row;
      }
    }
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(h, y + radius + 1);
      const a = y0 * stride;
      const b = y1 * stride;
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(w, x + radius + 1);
        const i = y * w + x;
        const p = sum[b + x1] - sum[a + x1] - sum[b + x0] + sum[a + x0];
        const v = Math.round(rgb[i * 3 + k] - p / ((y1 - y0) * (x1 - x0)));
        if (v > bright[i]) bright[i] = v;
        if (-v > dark[i]) dark[i] = -v;
      }
    }
  }
  return { bright, dark };
}

function percentile(map: Uint8Array, fraction: number) {
  const bins = new Uint32Array(256);
  for (const v of map) bins[v]++;
  let remaining = fraction * map.length;
  for (let i = 255; i > 0; i--) if ((remaining -= bins[i]) <= 0) return i;
  return 0;
}

/** Pick a coherent line of separated glyphs with a shared baseline and cap height. */
function lineFor(
  map: Uint8Array,
  cutoff: number,
  w: number,
  h: number,
  labels: Int32Array,
  queue: Int32Array,
): Line | null {
  const n = w * h;
  const parts: Component[] = [];
  let nextId = 0,
    support = 0;
  labels.fill(0);
  for (let i = 0; i < n; i++) {
    if (map[i] < cutoff || labels[i]) continue;
    const id = ++nextId;
    let head = 0,
      tail = 1;
    queue[0] = i;
    labels[i] = id;
    let left = w,
      right = 0,
      top = h,
      bottom = 0;
    while (head < tail) {
      const p = queue[head++];
      const x = p % w,
        y = (p - x) / w;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) {
        const end = j * w + Math.min(w - 1, x + 1);
        for (let q = j * w + Math.max(0, x - 1); q <= end; q++) {
          if (labels[q] || map[q] < cutoff) continue;
          labels[q] = id;
          queue[tail++] = q;
        }
      }
    }
    support += tail;
    const dx = right - left + 1,
      dy = bottom - top + 1;
    if (
      tail < 2 ||
      left === 0 ||
      top === 0 ||
      right === w - 1 ||
      bottom === h - 1 ||
      dx > Math.min(h * 3, w * 0.4)
    )
      continue;
    parts.push({ id, left, right, top, bottom, w: dx, h: dy, area: tail, density: tail / (dx * dy) });
  }
  if (support < n * 0.012 || support > n * 0.52) return null;
  const letters = parts.filter(
    (p) => p.h >= Math.max(5, h * 0.23) && p.w <= p.h * 4.8 && p.density > 0.1 && p.area >= p.h * 0.9,
  );
  if (letters.length < 3 || letters.length > 120) return null;
  let best: { score: number; anchor: Component; glyphs: Component[] } | null = null;
  for (const anchor of letters) {
    const tolerance = Math.max(1.5, anchor.h * 0.2);
    const glyphs = letters
      .filter(
        (p) =>
          Math.abs(anchor.bottom - p.bottom) <= tolerance && Math.abs(anchor.top - p.top) <= tolerance * 1.35,
      )
      .sort((a, b) => a.left - b.left);
    if (glyphs.length < 3) continue;
    const shaped = glyphs.filter((p) => p.density <= 0.84 && p.w >= p.h * 0.18).length;
    if (glyphs.filter((p) => p.w <= p.h * 1.55).length < 3) continue;
    if (shaped < Math.max(2, Math.ceil(glyphs.length * 0.48))) continue;
    const left = glyphs[0].left,
      right = glyphs[glyphs.length - 1].right;
    const span = right - left + 1;
    if (span < w * 0.6 || span < anchor.h * 1.45) continue;
    let supportInLine = 0,
      jitter = 0,
      maxGap = 0,
      occupied = 0;
    for (let i = 0; i < glyphs.length; i++) {
      const p = glyphs[i];
      supportInLine += p.area;
      jitter += Math.abs(p.top - anchor.top) + Math.abs(p.bottom - anchor.bottom);
      occupied += p.w;
      if (i) maxGap = Math.max(maxGap, p.left - glyphs[i - 1].right - 1);
    }

    const inkRatio = supportInLine / support;
    const fit = jitter / (anchor.h * glyphs.length);
    if (inkRatio < 0.4 || fit > 0.21 || maxGap > anchor.h * 1.48 || occupied < span * 0.4) continue;
    if (glyphs.length === 3 && (inkRatio < 0.68 || fit > 0.11)) continue;
    const score =
      (1 - fit) *
      Math.sqrt(inkRatio) *
      (span / w) ** 1.5 *
      Math.min(glyphs.length, 14) ** 0.6 *
      Math.sqrt(anchor.h / h);
    if (!best || score > best.score) best = { score, anchor, glyphs };
  }
  if (!best) return null;
  const { anchor, glyphs, score } = best;
  const left = glyphs[0].left,
    right = glyphs[glyphs.length - 1].right;
  const keep = new Uint8Array(nextId + 1);
  for (const glyph of glyphs) keep[glyph.id] = 1;
  // Recover punctuation, dots, lower-case fragments and accents within
  // the line without admitting broad background edges.
  for (const p of parts) {
    if (p.left < left - 0.85 * anchor.h || p.right > right + 0.85 * anchor.h) continue;
    if (p.top < anchor.top - 0.33 * anchor.h || p.bottom > anchor.bottom + 0.32 * anchor.h) continue;
    if (p.area < Math.max(2, anchor.h * anchor.h * 0.004) || p.w > anchor.h * 1.8) continue;
    keep[p.id] = 1;
  }
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = keep[labels[i]];
  return { score, mask, cap: anchor.h };
}

// A narrow border includes antialiasing and small shadows. Separable box
// dilation stays linear in pixel count even when the text is large.
function expand(line: Line, width: number, height: number, w: number, step: number) {
  const radius = Math.max(1, Math.min(6, Math.ceil(line.cap * step * 0.04)));
  const pad = radius + (line.cap * step >= 18 ? 1 : 0);
  const rowMask = new Uint8Array(width * height);
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const offset = Math.floor(y / step) * w;
    let active = 0;
    for (let x = -radius; x < width; x++) {
      if (x + radius < width) active += line.mask[offset + Math.floor((x + radius) / step)];
      if (x > radius) active -= line.mask[offset + Math.floor((x - radius - 1) / step)];
      if (x >= 0 && active) rowMask[y * width + x] = 1;
    }
  }
  let count = 0;
  const columns = new Int32Array(width);
  for (let y = -radius; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (y + radius < height) columns[x] += rowMask[(y + radius) * width + x];
      if (y > pad) columns[x] -= rowMask[(y - pad - 1) * width + x];
      if (y >= 0 && columns[x] > 0) {
        out[y * width + x] = 1;
        count++;
      }
    }
  }
  return count > out.length * 0.77 ? null : out;
}

// Compare each glyph to the pixels just outside it. Components touching
// the rectangle's edges were discarded in lineFor, so neighbors exist.
function scoreLine(line: Line, rgb: Uint8Array, w: number) {
  const { mask } = line;
  const directions = [-w, w, -1, 1];
  let total = 0,
    edges = 0,
    left = w,
    right = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    left = Math.min(left, i % w);
    right = Math.max(right, i % w);
    for (const d of directions) {
      if (mask[i + d]) continue;
      const j = i * 3,
        k = (i + d) * 3;
      total += Math.min(
        64,
        Math.max(
          Math.abs(rgb[j] - rgb[k]),
          Math.abs(rgb[j + 1] - rgb[k + 1]),
          Math.abs(rgb[j + 2] - rgb[k + 2]),
        ),
      );
      edges++;
    }
  }
  const strength = total / edges;
  line.score *= (0.55 + strength * 0.01) * (1 - Math.abs(left - (w - 1 - right)) / w);
  return strength >= 17 && Math.abs(left - (w - 1 - right)) < w * 0.19;
}

/**
 * Suggest a binary mask for one horizontal line inside a loose rectangle.
 * Looks for at least three distinct character-like shapes, without OCR.
 * Unclear results return null so the editor can keep the original selection.
 * The caller owns the input and should present the mask for review.
 */
export function traceText(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array | null {
  const area = width * height;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 18 ||
    height < 9 ||
    width < height * 1.18 ||
    width > height * 42 ||
    area > 1_500_000 ||
    rgba.length !== area * 4
  )
    return null;
  // Bound the expensive threshold and connected-component passes. The final
  // dilation maps back to the exact source dimensions, including odd edges.
  const step = Math.max(1, Math.ceil(Math.sqrt(area / 220000)));
  const w = Math.ceil(width / step),
    h = Math.ceil(height / step);
  const rgb = new Uint8Array(w * h * 3);
  let visible = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0,
        g = 0,
        b = 0,
        count = 0;
      for (let j = y * step; j < Math.min(height, (y + 1) * step); j++) {
        const end = Math.min(width, (x + 1) * step);
        for (let i = x * step; i < end; i++) {
          const pos = (j * width + i) * 4;
          r += rgba[pos];
          g += rgba[pos + 1];
          b += rgba[pos + 2];
          count++;
          if (rgba[pos + 3] >= 200) visible++;
        }
      }
      const p = (y * w + x) * 3;
      rgb[p] = Math.round(r / count);
      rgb[p + 1] = Math.round(g / count);
      rgb[p + 2] = Math.round(b / count);
    }
  }
  if (visible < area * 0.88) return null;
  const { bright, dark } = responses(rgb, w, h);
  const labels = new Int32Array(w * h),
    queue = new Int32Array(w * h);
  const candidates: Line[] = [];
  function consider(map: Uint8Array, threshold: number) {
    const line = lineFor(map, threshold, w, h, labels, queue);
    if (line && scoreLine(line, rgb, w)) candidates.push(line);
  }
  for (const map of [bright, dark]) {
    const peak = percentile(map, 0.048);
    if (peak < 24) continue;
    for (const level of [0.29, 0.52, 0.74]) {
      consider(map, Math.max(17, Math.round(level * peak)));
    }
  }
  // For translucent text, test near-white and near-black pixels with a
  // minimum contrast. For solid ink, also try low-chroma areas directly.
  const neutral = new Uint8Array(w * h);
  for (const polarity of [1, -1]) {
    const response = polarity === 1 ? bright : dark;
    for (let i = 0; i < w * h; i++) {
      const j = i * 3;
      const tone =
        polarity === 1
          ? Math.min(rgb[j], rgb[j + 1], rgb[j + 2])
          : 255 - Math.max(rgb[j], rgb[j + 1], rgb[j + 2]);
      neutral[i] = response[i] >= 9 ? tone : 0;
    }
    for (const cutoff of [240, 219, 190, 148]) {
      consider(neutral, cutoff);
    }
  }

  for (const polarity of [1, -1]) {
    for (let i = 0; i < w * h; i++) {
      const j = i * 3;
      const min = Math.min(rgb[j], rgb[j + 1], rgb[j + 2]),
        max = Math.max(rgb[j], rgb[j + 1], rgb[j + 2]);
      neutral[i] = Math.max(0, (polarity === 1 ? min : 255 - max) - (max - min));
    }
    for (const cutoff of [246, 209, 198, 170]) {
      consider(neutral, cutoff);
    }
  }
  // Repeated ink colors can be much more stable than brightness on complex
  // backgrounds. Vote by contrast to avoid selecting the surrounding wall.
  const votes = new Uint32Array(4096);
  for (let i = 0; i < w * h; i++) {
    const v = Math.max(bright[i], dark[i]);
    if (v < 18) continue;
    const j = i * 3;
    const bin = ((rgb[j] >> 4) << 8) + ((rgb[j + 1] >> 4) << 4) + (rgb[j + 2] >> 4);
    votes[bin] += v;
  }
  for (let pass = 0; pass < 2; pass++) {
    const bin = votes.indexOf(Math.max(...votes));
    if (votes[bin] < w * h * 0.65) break;
    votes[bin] = 0;
    const r = (bin >> 8) * 16 + 8,
      g = ((bin >> 4) & 15) * 16 + 8,
      b = (bin & 15) * 16 + 8;
    const similarity = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const j = i * 3;
      const d = Math.max(Math.abs(rgb[j] - r), Math.abs(rgb[j + 1] - g), Math.abs(rgb[j + 2] - b));
      if (Math.max(bright[i], dark[i]) >= 10) similarity[i] = 255 - d;
    }
    for (const cutoff of [234, 214]) {
      consider(similarity, cutoff);
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  if (!best || best.score < 1.0) return null;
  // Restore stroke interiors on varying backgrounds when two independent
  // thresholds agree on the ink location. Never admit a disjoint shadow.
  for (const other of candidates.slice(1)) {
    if (other.score < 0.84 * best.score) break;
    if (Math.abs(other.cap - best.cap) > 0.18 * best.cap) continue;
    let total = 0,
      agree = 0;
    for (let i = 0; i < other.mask.length; i++) {
      if (other.mask[i] || best.mask[i]) total++;
      if (other.mask[i] && best.mask[i]) agree++;
    }
    if (agree / total < 0.8) continue;
    for (let i = 0; i < other.mask.length; i++) best.mask[i] |= other.mask[i];
  }
  return expand(best, width, height, w, step);
}
