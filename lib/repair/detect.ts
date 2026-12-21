import { traceText } from "./trace";

type Box = { x: number; y: number; width: number; height: number };
type Glyph = Box & { density: number };
type Proposal = Box & { score: number; ink: number; date: boolean };

// A small integral image keeps the local contrast estimate independent of
// the original photo resolution. Each bit is one possible ink appearance.
function classify(pixels: Uint8ClampedArray, w: number, h: number, faint = false) {
  const stride = w + 1;
  const lum = new Uint8Array(w * h);
  const sum = new Uint32Array(stride * (h + 1));
  const ink = new Uint16Array(w * h);
  let opaque = 0;
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        k = 4 * i;
      if (pixels[k + 3] >= 200) opaque++;
      lum[i] = (pixels[k] * 77 + pixels[k + 1] * 150 + pixels[k + 2] * 29) >> 8;
      row += lum[i];
      const j = (y + 1) * stride + x + 1;
      sum[j] = row + sum[j - stride];
    }
  }
  if (opaque < w * h * 0.85) return null;
  const radius = Math.max(4, Math.round(w * 0.022));
  const counts = new Uint32Array(faint ? 14 : 12);
  for (let y = 0; y < h; y++) {
    const a = Math.max(0, y - radius),
      b = Math.min(h, y + radius + 1);
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        k = i * 4;
      if (pixels[k + 3] < 200) continue;
      const c = Math.max(0, x - radius),
        d = Math.min(w, x + radius + 1);
      const total = sum[b * stride + d] - sum[b * stride + c] - sum[a * stride + d] + sum[a * stride + c];
      const delta = lum[i] - total / ((d - c) * (b - a));
      const r = pixels[k],
        g = pixels[k + 1],
        blue = pixels[k + 2];
      const hi = Math.max(r, g, blue),
        lo = Math.min(r, g, blue);
      // Separate neutral ink and very strong contrast from warm camera inks.
      // Try tighter color bands where a looser band merges into the photo.
      let value = 0;
      if (lo >= 182 && delta > 16) value |= 1;
      if (lo >= 218 && delta > 8) value |= 2;
      if (lo - (hi - lo) >= 198) value |= 4;
      if (delta >= 48) value |= 8;
      if (hi <= 82 && delta < -16) value |= 16;
      if (hi <= 40) value |= 32;
      if (delta <= -48) value |= 64;
      if (r >= 170 && g >= 88 && r >= g - 27 && r - blue >= 46 && g - blue >= 21 && delta > 6) value |= 128;
      if (r >= 217 && g >= 196 && r - g <= 42 && g - blue > 39 && r >= g - 9) value |= 256;
      if (r >= 235 && g >= 219 && blue <= 169 && r >= g - 9) value |= 512;
      if (r >= 205 && g >= 116 && r >= g + 28 && g - blue > 60) value |= 1024;
      if (r >= 235 && g >= 140 && r >= g + 38 && g - blue >= 80) value |= 2048;
      if (faint && delta > 22 && lo > 85) value |= 4096;
      if (faint && delta < -22 && hi < 170) value |= 8192;
      // Count only set bits so dense layers can be skipped before flood fill.
      for (let bits = value; bits; bits &= bits - 1) counts[31 - Math.clz32(bits & -bits)]++;
      ink[i] = value;
    }
  }
  return { ink, counts };
}

function components(ink: Uint16Array, w: number, h: number, bit: number, queue: Int32Array) {
  const parts: Glyph[] = [];
  for (let i = 0; i < ink.length; i++) {
    if (!(ink[i] & bit)) continue;
    let head = 0,
      tail = 1;
    let left = w,
      top = h,
      right = 0,
      bottom = 0;
    queue[0] = i;
    ink[i] &= ~bit;
    while (head < tail) {
      const p = queue[head++],
        x = p % w,
        y = (p - x) / w;
      left = Math.min(x, left);
      right = Math.max(x, right);
      top = Math.min(y, top);
      bottom = Math.max(y, bottom);
      for (let row = Math.max(0, y - 1); row <= Math.min(h - 1, y + 1); row++) {
        const end = row * w + Math.min(w - 1, x + 1);
        for (let j = row * w + Math.max(0, x - 1); j <= end; j++) {
          if (!(ink[j] & bit)) continue;
          ink[j] &= ~bit;
          queue[tail++] = j;
        }
      }
    }
    if (!left || !top || right === w - 1 || bottom === h - 1) continue;
    const width = right - left + 1,
      height = bottom - top + 1,
      density = tail / (width * height);
    if (height < 6 || height > h * 0.48 || width < 0.15 * height || width > 1.65 * height || density < 0.12)
      continue;
    parts.push({ x: left, y: top, width, height, density });
    if (parts.length > 220) return [];
  }
  return parts.sort((a, b) => a.x - b.x);
}

function findLines(
  glyphs: Glyph[],
  roi: Box,
  fullW: number,
  fullH: number,
  proposals: Proposal[],
  ink: number,
  cornersOnly = true,
) {
  const n = glyphs.length;
  if (n < 4) return;
  for (const anchor of glyphs) {
    const cap = anchor.height;
    const tol = Math.max(1, cap * 0.14);
    const line = glyphs.filter(
      (g) => Math.abs(g.y - anchor.y) <= tol * 1.3 && Math.abs(g.y + g.height - anchor.y - cap) <= tol,
    );
    if (line.length < 4) continue;
    let first = line.indexOf(anchor),
      last = first;
    while (first > 0 && line[first].x - line[first - 1].x - line[first - 1].width <= cap * 1.36) first--;
    while (last + 1 < line.length && line[last + 1].x - line[last].x - line[last].width <= cap * 1.36) last++;
    const count = last - first + 1;
    if (count < 4 || count > 32) continue;
    let occupied = 0,
      jitter = 0,
      shaped = 0;
    for (let i = first; i <= last; i++) {
      const g = line[i];
      occupied += g.width;
      jitter += Math.abs(g.y - anchor.y) + Math.abs(g.y + g.height - anchor.y - cap);
      if (g.density <= 0.83 && g.width >= cap * 0.26) shaped++;
    }
    const width = line[last].x + line[last].width - line[first].x;
    const x = roi.x + line[first].x,
      y = roi.y + anchor.y;
    const fit = jitter / (cap * count);
    if (
      width < cap * 2.1 ||
      width > cap * 25 ||
      occupied < width * 0.44 ||
      occupied > width * 1.06 ||
      fit > 0.13
    )
      continue;
    if (shaped < Math.ceil(count * 0.65) || (count === 4 && fit > 0.055)) continue;
    if (
      cornersOnly &&
      (Math.min(x, fullW - x - width) > fullW * 0.17 || Math.min(y, fullH - y - cap) > fullH * 0.19)
    )
      continue;
    const score = count * (1 - fit * 3) * Math.sqrt(occupied / width);
    // Long lines need more evidence to avoid suggesting half a date.
    // A short four-letter label needs agreement from several ink maps.
    const alignedShort = count === 4 && fit < 0.04 && shaped === 4;
    const threshold = width > cap * 5.1 ? 4.9 : alignedShort ? 3.2 : 4;
    if (score < threshold) continue;
    // Repeated identical shapes often belong to fences or a row of dots.
    const initial = line[first];
    if (
      line
        .slice(first + 1, last + 1)
        .every((p) => Math.abs(p.width - initial.width) <= 1 && Math.abs(p.density - initial.density) < 0.06)
    )
      continue;
    // Require two separator gaps and eight regularly spaced bodies.
    // A price, a plain number or a short word must not trigger automatic editing.
    const centers = line.slice(first, last + 1).map((g) => g.x + g.width / 2);
    const gaps = centers.slice(1).map((v, i) => v - centers[i]);
    const pitch = [...gaps].sort((a, b) => a - b)[3];
    const date =
      count === 8 &&
      fit < 0.09 &&
      [1, 3].some((start) =>
        gaps.every((gap, i) =>
          i === start || i === start + 2
            ? gap > pitch * 1.26 && gap < pitch * 2.55
            : gap > pitch * 0.68 && gap < pitch * 1.3,
        ),
      );
    proposals.push({ x, y, width, height: cap, score, ink, date });
  }
}

/**
 * Find one horizontal date or short label near a photo corner.
 * Geometry only. Printed signs can resemble a stamp and low contrast, rotated,
 * clipped, central or joined lettering can be missed. Review before applying.
 * Returns integer bounds in the original canvas coordinates, or null.
 */
export function findCornerText(source: HTMLCanvasElement, dateOnly = false): Box | null {
  const { width, height } = source;
  if (width < 144 || height < 96) return null;
  // Reuse a single small canvas for all four corners. Keeping the same
  // subpixel sampling grid matters for the thin strokes of small dates.
  const scale = Math.min(1, 1120 / Math.max(width, height));
  const w = Math.round(width * scale),
    h = Math.round(height * scale);
  if (w < 120 || h < 64) return null;
  const rw = Math.ceil(w * 0.46),
    rh = Math.ceil(h * 0.245);
  const scratch = document.createElement("canvas");
  scratch.width = rw;
  scratch.height = rh;
  const ctx = scratch.getContext("2d", { willReadFrequently: true });
  const original = source.getContext("2d");
  if (!ctx || !original) return null;
  const proposals: Proposal[] = [];
  const queue = new Int32Array(rw * rh);
  try {
    ctx.imageSmoothingQuality = "medium";
    ctx.globalCompositeOperation = "copy";
    for (const top of [h - rh, 0]) {
      for (const left of [w - rw, 0]) {
        const roi = { x: left, y: top, width: rw, height: rh };
        ctx.drawImage(source, -left, -top, w, h);
        const maps = classify(ctx.getImageData(0, 0, rw, rh).data, rw, rh);
        if (!maps) continue;
        for (let i = 0; i < maps.counts.length; i++) {
          if (maps.counts[i] < 40 || maps.counts[i] > rw * rh * 0.35) continue;
          const parts = components(maps.ink, rw, rh, 1 << i, queue);
          findLines(parts, roi, w, h, proposals, i);
        }
      }
    }
    // Test distinct proposals in the original pixels. A successful result
    // must also pass the same trace used by the manual rectangle tool.
    proposals.sort((a, b) => b.score - a.score);
    const tried: Proposal[] = [];
    for (const candidate of proposals.slice(0, 64)) {
      const matches = (p: Proposal) =>
        Math.abs(p.x - candidate.x) < p.height * 0.45 &&
        Math.abs(p.y - candidate.y) < p.height * 0.3 &&
        Math.abs(p.width - candidate.width) < p.height * 0.6;
      if (dateOnly && !proposals.some((p) => p.date && matches(p))) continue;
      if (tried.some(matches)) continue;
      if (candidate.score < 4 && new Set(proposals.filter(matches).map((p) => p.ink)).size < 3) continue;
      if (tried.length === 3) break;
      tried.push(candidate);
      const px = Math.max(3, candidate.height * 0.3),
        py = Math.max(3, candidate.height * 0.24);
      const x = Math.max(0, Math.floor(((candidate.x - px) * width) / w));
      const y = Math.max(0, Math.floor(((candidate.y - py) * height) / h));
      const right = Math.min(width, Math.ceil(((candidate.x + candidate.width + px) * width) / w));
      const bottom = Math.min(height, Math.ceil(((candidate.y + candidate.height + py) * height) / h));
      const dx = right - x,
        dy = bottom - y;
      if (dx * dy > 1_500_000) continue;
      const mask = traceText(original.getImageData(x, y, dx, dy).data, dx, dy);
      if (!mask) continue;
      let area = 0;
      for (const v of mask) area += v;
      if (area < mask.length * 0.07 || area > mask.length * 0.64) continue;
      return { x, y, width: dx, height: dy };
    }
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
  } finally {
    scratch.width = scratch.height = 0;
  }
  return null;
}

// Optional wider scan. Deskew at common stamp angles, then validate each
// line against source pixels. Never erase these candidates without review.
export async function scanText(
  source: HTMLCanvasElement,
  signal: AbortSignal,
  report: (value: number) => void,
) {
  const { width, height } = source;
  const side = Math.ceil(Math.hypot(width, height));
  const n = Math.min(side, 1190);
  const ratio = n / side;
  const work = document.createElement("canvas");
  work.width = work.height = n;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  if (!ctx) return [];
  const queue = new Int32Array(n * n);
  const results: {
    x: number;
    y: number;
    width: number;
    height: number;
    angle: number;
    mask: Uint8Array;
  }[] = [];
  let budget = 2000000;
  try {
    const angles = [0, 28, -28, 45, -45];
    for (const [index, degrees] of angles.entries()) {
      report(index / angles.length);
      await new Promise((resolve) => setTimeout(resolve, 16));
      signal.throwIfAborted();
      const angle = (degrees * Math.PI) / 180,
        c = Math.cos(angle),
        s = Math.sin(angle);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#808080";
      ctx.fillRect(0, 0, n, n);
      ctx.translate(n / 2, n / 2);
      ctx.rotate(angle);
      ctx.scale(ratio, ratio);
      ctx.drawImage(source, -width / 2, -height / 2);
      const maps = classify(ctx.getImageData(0, 0, n, n).data, n, n, true);
      if (!maps) continue;
      const lines: Proposal[] = [];
      for (const i of [2, 1, 0, 5, 4, 3, 6, 7, 12, 13]) {
        if (maps.counts[i] < 60 || maps.counts[i] > 0.18 * n * n) continue;
        const parts = components(maps.ink, n, n, 1 << i, queue);
        findLines(parts, { x: 0, y: 0, width: n, height: n }, n, n, lines, i, false);
      }
      const seen: Proposal[] = [];
      for (const p of lines.sort((a, b) => b.score - a.score)) {
        if (p.score < 4.1 || p.width > n * 0.51 || p.height < 9 || p.height > n * 0.1) continue;
        if (seen.some((q) => Math.abs(q.x - p.x) < p.height && Math.abs(q.y - p.y) < p.height)) continue;
        if (seen.length >= 25) break;
        seen.push(p);
        const u = (p.x + p.width / 2 - n / 2) / ratio,
          v = (p.y + p.height / 2 - n / 2) / ratio;
        const x = width / 2 + c * u + s * v,
          y = height / 2 - s * u + c * v;
        const w = Math.ceil((p.width + p.height * 0.62) / ratio),
          h = Math.ceil((p.height * 1.52) / ratio);
        const dx = (w * Math.abs(c) + h * Math.abs(s)) / 2,
          dy = (w * Math.abs(s) + h * Math.abs(c)) / 2;
        if (x < dx || y < dy || x + dx > width || y + dy > height || 4 * dx * dy > Math.min(budget, 1500000))
          continue;
        if (results.some((q) => Math.hypot(q.x - x, q.y - y) < Math.max(w, q.width) * 0.45)) continue;
        const detail = document.createElement("canvas");
        detail.width = w;
        detail.height = h;
        const g = detail.getContext("2d")!;
        g.translate(w / 2, h / 2);
        g.rotate(angle);
        g.drawImage(source, -x, -y);
        const mask = traceText(g.getImageData(0, 0, w, h).data, w, h);
        detail.width = detail.height = 0;
        if (!mask) continue;
        results.push({ x, y, width: w, height: h, angle, mask });
        budget -= 4 * dx * dy;
        if (results.length === 24) return results;
      }
    }
    return results;
  } finally {
    work.width = work.height = 0;
  }
}
