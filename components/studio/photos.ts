import { inspect, paintTouchUp, type Detail } from "./inspect";
import { decode, encode, repair, type Format } from "@/lib/repair";
import { selectionKey, type Sample } from "./events";
import { copy as t } from "@/lib/ui-strings";
import { traceText } from "@/lib/repair/trace";
import { findCornerText, scanText } from "@/lib/repair/detect";
import lab from "@/lib/repair-lab.json";

export type Tool = "brush" | "erase" | "rect" | "move";
export type Coords = [number, number];
type Trace = { width: number; height: number; runs: number[] };
export type Stroke = {
  kind: Exclude<Tool, "move"> | "trace";
  size: number;
  points: Coords[];
  trace?: Trace;
  repeatOnly?: boolean;
  darkBand?: boolean;
  shadow?: boolean;
};
export type Shot = {
  id: number;
  name: string;
  file: Blob;
  thumb: string;
  width: number;
  height: number;
  marks: Stroke[];
  past: Stroke[][];
  redo: Stroke[][];
  out?: Blob;
  detail?: Detail;
  beforeTouchUp?: Blob;
  downloaded?: boolean;
  sample?: Sample;
  edited?: boolean;
  dateHint?: boolean;
  automatic?: boolean;
  detectOverlay?: boolean;
  lab?: Sample;
};
export const limit = 12;
export { selectionKey };
export function readSelection(): Stroke[] | null {
  const json = localStorage.getItem(selectionKey);
  if (!json || json.length > 2000000) return null;
  const marks = JSON.parse(json);
  if (
    !Array.isArray(marks) ||
    !marks.length ||
    marks[0]?.kind === "erase" ||
    !marks.every(
      (m) =>
        m &&
        ["brush", "rect", "erase", "trace"].includes(m.kind) &&
        Number.isFinite(m.size) &&
        m.size > 0 &&
        m.size <= 1 &&
        (m.kind !== "trace" || validTrace(m.trace)) &&
        Array.isArray(m.points) &&
        m.points.length > 0 &&
        m.points.every(
          (p: number[]) =>
            Array.isArray(p) && p.length === 2 && p.every((n) => Number.isFinite(n) && n >= 0 && n <= 1),
        ),
    )
  )
    return null;
  return marks;
}

// A row run stores the first included pixel followed by the run length.
// No source color or photo name is part of a reusable selection.
function validTrace(trace: Trace) {
  if (!trace || !Array.isArray(trace.runs) || !trace.runs.length || trace.runs.length % 2) return false;
  const { width, height, runs } = trace;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > 1500000
  )
    return false;
  for (let i = 0; i < runs.length; i += 2) {
    const start = runs[i],
      n = runs[i + 1];
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(n) ||
      n < 1 ||
      start < 0 ||
      start + n > width * height ||
      (start % width) + n > width
    )
      return false;
  }
  return true;
}
function toTrace(mask: Uint8Array, width: number, height: number, points: Coords[]): Stroke {
  const runs: number[] = [];
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let x = 0;
    while (x < width) {
      if (!mask[row + x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < width && mask[row + x]) x++;
      runs.push(row + start, x - start);
    }
  }
  return { kind: "trace", size: 0.01, points, trace: { width, height, runs } };
}

export function refineSelection(src: HTMLCanvasElement, rectangle: Stroke) {
  const [a, b] = rectangle.points[0],
    [z, q] = rectangle.points[rectangle.points.length - 1];
  const left = Math.floor(Math.min(a, z) * src.width + 1e-7),
    top = Math.floor(Math.min(b, q) * src.height + 1e-7);
  const w = Math.ceil(Math.max(a, z) * src.width - 1e-7) - left,
    h = Math.ceil(Math.max(b, q) * src.height - 1e-7) - top;
  if (!w || !h || w * h > 1500000) return null;
  const input = src.getContext("2d", { willReadFrequently: true })!.getImageData(left, top, w, h).data;
  const trace = traceText(input, w, h);
  return trace
    ? toTrace(trace, w, h, [
        [left / src.width, top / src.height],
        [(left + w) / src.width, (top + h) / src.height],
      ])
    : null;
}
export function suggestText(original: HTMLCanvasElement, dateOnly = false) {
  const box = findCornerText(original, dateOnly);
  if (!box) return null;
  const { x, y, width: w, height: h } = box;
  const { width, height } = original;
  return refineSelection(original, {
    kind: "rect",
    size: 0.01,
    points: [
      [x / width, y / height],
      [(x + w) / width, (y + h) / height],
    ],
  });
}

export function hasInk(c: HTMLCanvasElement) {
  const g = c.getContext("2d", { willReadFrequently: true })!;
  const rows = Math.max(1, Math.floor(262144 / c.width));
  for (let y = 0; y < c.height; y += rows) {
    const data = g.getImageData(0, y, c.width, Math.min(rows, c.height - y)).data;
    for (let i = 3; i < data.length; i += 4) if (data[i]) return true;
  }
  return false;
}

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}
export function release(c?: HTMLCanvasElement | null) {
  if (c) c.width = c.height = 0;
}
export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
let sequence = 0;
export function reserveShotIds(photos: Shot[]) {
  for (const photo of photos) sequence = Math.max(sequence, photo.id);
}
// A single selection is already decoded to make its thumbnail. Hand the
// canvas to the first editor view once. Batch inputs are released as usual
// so opening many files never keeps a collection of full-size canvases.
const firstView = new WeakMap<Blob, HTMLCanvasElement>();
export async function openView(file: Blob) {
  const canvas = firstView.get(file);
  if (!canvas) return decode(file);
  firstView.delete(file);
  return canvas;
}

export async function openFile(
  file: Blob,
  name: string,
  {
    sample,
    stamp,
    keepView = false,
    dateHint = false,
    automatic = false,
    detectOverlay,
  }: {
    automatic?: boolean;
    detectOverlay?: boolean;
    dateHint?: boolean;
    sample?: Sample;
    stamp?: "logo" | "date";
    keepView?: boolean;
  } = {},
): Promise<Shot> {
  const src = await decode(file);
  let retained = false;
  try {
    const { width, height } = src;
    const marks: Stroke[] = [];
    if (stamp) {
      const g = src.getContext("2d")!;
      const date = stamp === "date";
      const label = date ? "08.16.2024" : "SAMPLE";
      const x = width * (date ? 0.74 : 0.075),
        y = height * (date ? 0.88 : 0.18);
      const size = Math.round(width * (date ? 0.029 : 0.051));
      g.font = "bold " + size + "px " + (date ? "monospace" : "Arial, sans-serif");
      const m = g.measureText(label);
      g.fillStyle = date ? "#ffef8e" : "#ffffffcf";
      g.textBaseline = "alphabetic";
      g.shadowColor = "#0005";
      g.shadowBlur = 4;
      g.shadowOffsetY = 1;
      g.fillText(label, x, y);
      file = await encode(src, "png");
      marks.push({
        kind: "rect",
        size: 0.01,
        points: [
          [Math.max(0, x - 9) / width, (y - size * 0.82 - 6) / height],
          [Math.min(1, (x + m.width + 10) / width), Math.min(1, (y + 10) / height)],
        ],
      });
    }
    let auto = false;
    if ((automatic || dateHint) && !marks.length && width >= 144 && height >= 96) {
      try {
        const hint = automatic ? suggestText(src, true) : null;
        if (hint) {
          auto = true;
          marks.push(hint);
        } else if (dateHint) {
          const candidate = suggestText(src);
          if (candidate) marks.push(candidate);
        }
      } catch {
        /* The manual selection tools remain available. */
      }
    }
    const scale = Math.min(1, 448 / Math.max(width, height));
    const thumb = canvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    thumb.getContext("2d")!.drawImage(src, 0, 0, thumb.width, thumb.height);
    const shot: Shot = {
      id: ++sequence,
      dateHint,
      automatic: auto,
      detectOverlay: (detectOverlay ?? automatic) && !dateHint && !marks.length,
      file,
      name,
      thumb: thumb.toDataURL("image/jpeg", 0.8),
      width,
      height,
      marks,
      past: marks.length ? [[]] : [],
      redo: [],
      sample,
    };
    if (keepView) {
      firstView.set(file, src);
      retained = true;
    }
    return shot;
  } finally {
    if (!retained) release(src);
  }
}
export function labBox(): Stroke {
  const { x, y, width, height } = lab.box;
  return {
    kind: "rect",
    size: 0.01,
    points: [
      [x / lab.width, y / lab.height],
      [(x + width) / lab.width, (y + height) / lab.height],
    ],
  };
}
export async function openLab(id: Sample) {
  const source = await fetch("/lab/" + id + "-before.webp");
  if (!source.ok) throw Error("offline");
  const shot = await openFile(await source.blob(), id + "-lab.webp", {
    sample: id,
  });
  if (shot.width !== lab.width || shot.height !== lab.height) throw Error("invalid");
  return { ...shot, lab: id, marks: [labBox()], past: [[]] };
}

export type SampleInput = {
  id: Sample;
  file: Blob;
  layer: Blob | null;
  date: boolean;
};

export async function openSample({ id, file, layer, date }: SampleInput, keepView = false) {
  if (layer) {
    // Rebuild the same lossless demo input from the shared photo and only
    // the marked pixels. The layer's alpha is the original binary selection.
    const original = await decode(file);
    let c: HTMLCanvasElement | undefined;
    try {
      c = await decode(layer);
      if (c.width !== original.width || c.height !== original.height) throw Error("invalid");
      original.getContext("2d")!.drawImage(c, 0, 0);
      const shot = await openFile(await encode(original, "png"), "camper.webp", { sample: id, keepView });
      const alpha = c
        .getContext("2d", { willReadFrequently: true })!
        .getImageData(0, 0, c.width, c.height).data;
      const selected = new Uint8Array(c.width * c.height);
      for (let i = 0; i < selected.length; i++) selected[i] = alpha[4 * i + 3] ? 1 : 0;
      shot.marks = [
        toTrace(selected, c.width, c.height, [
          [0, 0],
          [1, 1],
        ]),
      ];
      shot.past = [[]];
      return shot;
    } finally {
      release(original);
      release(c);
    }
  }
  return openFile(file, id + ".png", {
    sample: id,
    stamp: date ? "date" : "logo",
    keepView,
  });
}

export function drawStroke(c: HTMLCanvasElement, m: Stroke, space = {width:c.width,height:c.height,x:0,y:0}) {
  const { width: w, height: h } = space;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  const [x, y] = m.points[0];
  const [ex, ey] = m.points[m.points.length - 1];
  g.save();
  g.globalCompositeOperation = m.kind === "erase" ? "destination-out" : "source-over";
  g.strokeStyle = g.fillStyle = "#ff4c25";
  const size = Math.max(1, m.size * Math.min(w, h));
  g.lineCap = "round";
  g.lineJoin = "round";
  g.lineWidth = size;
  if (m.kind === "trace" && m.trace) {
    const { width, height, runs } = m.trace;
    const kx = (w * (ex - x)) / width,
      ky = (h * (ey - y)) / height;
    const originX = x * w,
      originY = y * h;
    for (let i = 0; i < runs.length; i += 2) {
      const px = runs[i] % width,
        py = Math.floor(runs[i] / width);
      const left = Math.round(originX + px * kx),
        top = Math.round(originY + py * ky);
      g.fillRect(
        left - space.x,
        top - space.y,
        Math.max(1, Math.round(originX + (px + runs[i + 1]) * kx) - left),
        Math.max(1, Math.round(originY + (py + 1) * ky) - top),
      );
    }
  } else if (m.kind === "rect") {
    const l = Math.floor(Math.min(x, ex) * w + 1e-7),
      top = Math.floor(Math.min(y, ey) * h + 1e-7);
    g.fillRect(
      l,
      top,
      Math.max(1, Math.ceil(Math.max(x, ex) * w - 1e-7) - l),
      Math.max(1, Math.ceil(Math.max(y, ey) * h - 1e-7) - top),
    );
  } else if (m.points.length === 1) {
    if (size <= 1) g.fillRect(Math.min(w - 1, Math.floor(x * w)), Math.min(h - 1, Math.floor(y * h)), 1, 1);
    else {
      g.beginPath();
      g.arc(x * w, y * h, size / 2, 0, Math.PI * 2);
      g.fill();
    }
  } else {
    g.beginPath();
    g.moveTo(x * w, y * h);
    for (const [px, py] of m.points) g.lineTo(px * w, py * h);
    g.stroke();
  }
  g.restore();
}
export function drawMask(c: HTMLCanvasElement, marks: Stroke[]) {
  c.getContext("2d", { willReadFrequently: true })!.clearRect(0, 0, c.width, c.height);
  // A trace supersedes its rectangle until Undo removes the trace.
  for (const [i, m] of marks.entries()) {
    if (m.kind === "rect" && marks[i + 1]?.kind === "trace") continue;
    drawStroke(c, m);
  }
}

// A correction belongs to the reviewed stroke on this file only. Editing,
// serializing a selection or applying it to another image drops this hint.
type Details = {
  extended: Uint8Array;
  delta: Int16Array;
};
type CaptionResult = Details | { extended: Uint8Array; delta: null } | null;
type Patch = Details & {
  file: Blob;
  factor: number;
  x: number;
  y: number;
  width: number;
  height: number;
};
const patches = new WeakMap<Stroke, Patch>();

// Keep only the versioned public model in memory. Never retain a photo
// or its selection in the shared promise. A failed request is retryable.
const captionLoadMs = 16000;
function weightsFor(url: string) {
  let cached: Promise<ArrayBuffer> | undefined;
  return function loadWeights() {
    if (cached) return cached;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), captionLoadMs);
    cached = fetch(url, {
      credentials: "omit",
      cache: "force-cache",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw Error("model");
        const bytes = await response.arrayBuffer();
        if (new DataView(bytes).getUint32(0) !== 0x0061736d) throw Error("model");
        return bytes;
      })
      .catch((error) => {
        cached = undefined;
        throw error;
      })
      .finally(() => clearTimeout(timer));
    return cached;
  };
}
const loadCaptionWeights = weightsFor("/restore-v2.wasm");
const loadLayerWeights = weightsFor("/layers-v1.wasm");

export async function recoverCaption(
  source: HTMLCanvasElement,
  file: Blob,
  mark: Stroke | undefined,
  signal: AbortSignal,
) {
  if (signal.aborted || (mark && (!mark.trace || mark.kind !== "trace"))) return mark;
  const [[l, t], [r, b]] = mark?.points ?? [
    [0.5, 0.5],
    [0.5, 0.5],
  ];
  // Use integer scales so each trace cell corresponds to an exact block
  // of full-resolution pixels. Never resample the export.
  const factor = !mark
    ? Math.max(1, Math.round(source.width / 1360))
    : Math.ceil(Math.max(((r - l) * source.width) / 540, ((b - t) * source.height) / 112));
  if (factor < 1 || factor > 5) return mark;
  const W = source.width / factor,
    H = source.height / factor;
  const span = (r - l) * W,
    line = (b - t) * H;
  if (mark && (span < 110 || span < line * 2 || span > 570 || line < 14 || line > 120)) return mark;

  const width = Math.min(768, W & ~1),
    height = Math.min(182, H & ~1);
  const x = Math.max(0, Math.min(Math.floor(W) - width, Math.floor(((l + r) * W - width) / 2)));
  const y = Math.max(0, Math.min(Math.floor(H) - height, Math.floor(((t + b) * H - height) / 2)));
  if (!mark && (width < 240 || height < 128)) return;
  if (l * W < x || t * H < y || r * W > x + width || b * H > y + height) return mark;

  let job: Worker | undefined;
  const tile = canvas(width, height);
  try {
    const context = tile.getContext("2d", { willReadFrequently: true })!;
    context.imageSmoothingQuality = "high";
    context.drawImage(
      source,
      x * factor,
      y * factor,
      width * factor,
      height * factor,
      0,
      0,
      width,
      height,
    );
    const rgba = context.getImageData(0, 0, width, height).data;
    context.clearRect(0, 0, width, height);
    if (mark) drawStroke(tile, mark, { width: W, height: H, x, y });
    const ink = mark ? context.getImageData(0, 0, width, height).data : null;
    const mask = new Uint8Array(width * height);
    let selected = 0,
      dark = 0;
    for (let i = 0; i < mask.length; i++) {
      if (rgba[4 * i + 3] !== 255) return mark;
      if (ink && !ink[4 * i + 3]) continue;
      if (ink) mask[i] = 1;
      selected++;
      if (rgba[4 * i + 1] < 90) dark++;
    }
    if (!selected || dark < selected * (mark ? 0.62 : 0.48)) return mark;
    const worker = new Worker("/restore-v2.js");
    job = worker;
    const result = await new Promise<CaptionResult>((resolve) => {
      let done = false;
      const stop = () => finish(null);
      const finish = (data: CaptionResult) => {
        if (done) return;
        done = true;
        clearTimeout(timeout);
        signal.removeEventListener("abort", stop);
        resolve(data);
      };
      let timeout = setTimeout(stop, captionLoadMs);
      signal.addEventListener("abort", stop, { once: true });
      worker.onerror = stop;
      worker.onmessage = (e) => {
        if (done) return;
        if (e.data === "inference") {
          clearTimeout(timeout);
          timeout = setTimeout(stop, 3200);
          return;
        }
        finish(e.data);
      };
      // Fetch while the worker script loads. Start the computation timer
      // only once the message actually reaches the worker.
      loadCaptionWeights().then(bytes => {
        if (!done) worker.postMessage(
          { rgba, mask, w: width, h: height, search: !mark, bytes }, [rgba.buffer],
        );
      }).catch(stop);
    });
    if (
      !result ||
      signal.aborted ||
      result.extended.length !== mask.length ||
      (result.delta && result.delta.length !== mask.length * 3)
    )
      return mark;
    const next = {
      ...mark,
      ...toTrace(result.extended, width, height, [
        [x / W, y / H],
        [(x + width) / W, (y + height) / H],
      ]),
    };
    if (result.delta === null) return next;
    patches.set(next, {
      extended: result.extended,
      delta: result.delta,
      file,
      factor,
      x,
      y,
      width,
      height,
    });
    return next;
  } catch {
    return mark;
  } finally {
    job?.terminate();
    release(tile);
  }
}

// Read in strips to keep temporary memory bounded on high-density phones.
// Correct colors only in the reviewed cells, preserving original texture.
function restoreCaption(p: Patch, dest: HTMLCanvasElement) {
  const { width: w, height: h, x, y, factor: f, extended, delta } = p;
  const ctx = dest.getContext("2d")!;
  for (let top = 0; top < h; top += 12) {
    const rows = Math.min(h - top, 12);
    const image = ctx.getImageData(x * f, (y + top) * f, w * f, rows * f);
    const b = image.data;
    for (let j = 0; j < rows * f; j++)
      for (let u = 0; u < w * f; u++) {
        const i = (top + Math.floor(j / f)) * w + Math.floor(u / f);
        if (!extended[i]) continue;
        const k = (j * w * f + u) * 4;
        if (f === 1) {
          for (let c = 0; c < 3; c++) b[k + c] += delta[3 * i + c];
          continue;
        }
        for (let c = 0; c < 3; c++) {
          const X = (u + 0.5) / f - 0.5,
            Y = top + (j + 0.5) / f - 0.5;
          const left = Math.max(0, Math.min(w - 2, Math.floor(X))),
            row = Math.max(0, Math.min(h - 2, Math.floor(Y)));
          const dx = Math.max(0, Math.min(1, X - left)),
            dy = Math.max(0, Math.min(1, Y - row));
          const id = (row * w + left) * 3 + c;
          const d =
            (delta[id] * (1 - dx) + delta[id + 3] * dx) * (1 - dy) +
            (delta[id + 3 * w] * (1 - dx) + delta[id + 3 * w + 3] * dx) * dy;
          b[k + c] += d;
        }
      }
    ctx.putImageData(image, x * f, (y + top) * f);
  }
  if (f > 1) smoothResampledEdges(p, ctx);
}

// Bilinear interpolation can leave a one-pixel rim on large photos.
// Use the same unfiltered neighbors across strips to avoid horizontal seams.
function smoothResampledEdges(p: Patch, ctx: CanvasRenderingContext2D) {
  const { width: w, height: h, x, y, factor: f, extended } = p;
  const width = w * f;
  let carry: Uint8ClampedArray | undefined;
  for (let top = 0; top < h; top += 12) {
    const rows = Math.min(h - top, 12) * f;
    const pad = top ? 1 : 0;
    const size = rows + pad + Number(top * f + rows < h * f);
    const image = ctx.getImageData(x * f, (y + top) * f - pad, width, size);
    const raw = image.data.slice();
    if (carry) raw.set(carry);
    carry = raw.slice((rows + pad - 1) * width * 4, (rows + pad) * width * 4);
    for (let j = 1; j < size - 1; j++)
      for (let u = 1; u < width - 1; u++) {
        if (!extended[(top + Math.floor((j - pad) / f)) * w + Math.floor(u / f)]) continue;
        const k = (j * width + u) * 4;
        for (let c = k; c < k + 3; c++) {
          let total = 0,
            weights = 0;
          const limit = 12 + 0.2 * raw[c];
          for (let v = -1; v <= 1; v++)
            for (let a = -1; a <= 1; a++) {
              if (!v && !a) continue;
              const diff = raw[c + 4 * (a + v * width)] - raw[c];
              const weight = 1 / (1 + (diff / limit) ** 2);
              total += diff * weight;
              weights += weight;
            }
          image.data[c] = raw[c] + (0.86 * total) / weights;
        }
      }
    ctx.putImageData(image, x * f, (y + top) * f - pad, 0, pad, width, rows);
  }
}

export async function runShot(
  shot: Shot,
  marks: Stroke[],
  signal: AbortSignal,
  onProgress: (n: number) => void,
) {
  const original = await decode(shot.file);
  let mask: HTMLCanvasElement | undefined;
  let result: HTMLCanvasElement | undefined;
  try {
    signal.throwIfAborted();
    const hint = marks.length === 1 ? patches.get(marks[0]) : undefined;
    const patch = hint?.file === shot.file ? hint : undefined;
    if (patch) {
      // These deltas are relative to the decoded source, not an inpainted
      // intermediate. Reuse the private canvas to avoid a full-size copy.
      restoreCaption(patch, original);
      onProgress(1);
    } else {
      mask = canvas(shot.width, shot.height);
      drawMask(mask, marks);
      const guided = marks.every((m) => m.kind === "trace");
      const single = guided && marks.length === 1 ? marks[0] : undefined;
      result = await repair(original, mask, {
        signal,
        onProgress,
        guided,
        darkBand: single?.darkBand,
        shadow: single?.shadow,
      });
    }
    signal.throwIfAborted();
    // Start the immutable PNG snapshot before reading the selection. Analysis
    // never writes to either canvas and can overlap the browser encoder.
    const output = encode(result ?? original, "png");
    let detail: Detail | undefined;
    try {
      if (mask) {
        const ctx = mask.getContext("2d")!;
        const rectangle = marks.length === 1 && marks[0].kind === "rect";
        detail = inspect(result!, (top, rows) => ctx.getImageData(0, top, shot.width, rows).data,
          rectangle ? original : undefined);
      } else if (patch) {
        // Reuse the exact native caption mask instead of rasterizing the
        // whole trace again for every horizontal strip.
        const { x, y, width, height, extended, factor: f } = patch;
        detail = inspect(original, (top, rows) => {
          if (top + rows <= y * f || top >= (y + height) * f) return;
          const alpha = new Uint8ClampedArray(shot.width * rows * 4);
          for (let v = Math.max(top, y*f); v < Math.min(top+rows, (y+height)*f); v++) {
            const offset = (Math.floor(v/f)-y)*width;
            let i = ((v-top)*shot.width + x*f)*4+3;
            for (let u = 0; u < width; u++) {
              if (extended[offset+u]) for (let p=0; p<f; p++) alpha[i+p*4]=255;
              i += f*4;
            }
          }
          return alpha;
        });
      }
    } catch { /* Optional analysis must never prevent a download. */ }
    const out = await output;
    signal.throwIfAborted();
    const past = marks === shot.marks ? shot.past : [shot.marks, ...shot.past].slice(0, 100);
    return { ...shot, marks, past, out, detail, beforeTouchUp: undefined, redo: [], downloaded: false };
  } finally {
    release(original);
    release(mask);
    release(result);
  }
}

export async function cleanEdges(shot: Shot, signal: AbortSignal) {
  if (!shot.out || shot.beforeTouchUp || !shot.detail?.points.length) throw Error("missing");
  const c = await decodeOutput(shot.out);
  try {
    signal.throwIfAborted();
    paintTouchUp(c.getContext("2d", {willReadFrequently:true})!, shot.detail);
    const out = await encode(c, "png");
    signal.throwIfAborted();
    return { ...shot, beforeTouchUp: shot.out, out, downloaded:false };
  } finally { release(c); }
}

export async function exportFile(shot: Shot, format: Format) {
  if (!shot.out) throw Error("missing");
  if (format === "png") return shot.out;
  const c = await decodeOutput(shot.out);
  try {
    return await encode(c, format);
  } finally {
    release(c);
  }
}

// The lossless intermediate is created in this tab and can exceed the input
// byte limit even when the original photo is well within it.
export async function decodeOutput(blob: Blob) {
  const image = new Image();
  const url = URL.createObjectURL(blob);
  try {
    image.src = url;
    await image.decode();
    const c = canvas(image.naturalWidth, image.naturalHeight);
    c.getContext("2d", { willReadFrequently: true })!.drawImage(image, 0, 0);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function changes(
  a: HTMLCanvasElement,
  b: HTMLCanvasElement,
  map: HTMLCanvasElement,
  signal: AbortSignal,
) {
  const { width: w, height: h } = a;
  const [g, h2, overlay] = [a, b, map].map((c) => c.getContext("2d", { willReadFrequently: true })!);
  const rows = Math.max(1, Math.floor(384000 / w));
  let total = 0,
    start = performance.now();
  for (let y = 0; y < h; y += rows) {
    signal.throwIfAborted();
    const n = Math.min(rows, h - y);
    const first = g.getImageData(0, y, w, n).data;
    const second = h2.getImageData(0, y, w, n).data;
    const out = overlay.createImageData(w, n);
    for (let i = 0; i < first.length; i += 4) {
      if (
        first[i] !== second[i] ||
        first[i + 1] !== second[i + 1] ||
        first[i + 2] !== second[i + 2] ||
        first[i + 3] !== second[i + 3]
      ) {
        out.data[i] = 255;
        out.data[i + 1] = 72;
        out.data[i + 2] = 20;
        out.data[i + 3] = 255;
        total++;
      }
    }
    overlay.putImageData(out, 0, y);
    if (performance.now() - start > 15) {
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      start = performance.now();
    }
  }
  return total;
}
export function errorText(err: unknown) {
  switch ((err as Error)?.message) {
    case "too_large":
      return t.tooLarge + " " + t.limits;
    case "empty_mask":
      return t.empty;
    case "full_mask":
      return t.full;
    case "invalid":
    case "animated":
      return t.invalid;
    case "archive_failed":
    case "encode_failed":
    case "unsupported_format":
      return t.exportError;
    default:
      return t.fail;
  }
}

// Return each traced line to its own source-space mask. The surrounding
// rectangle, including the corners of a rotated region, stays untouched.
export async function scanSelections(
  source: HTMLCanvasElement,
  signal: AbortSignal,
  report: (progress: number) => void,
) {
  return (await scanText(source, signal, report)).flatMap(({ x, y, width, height, angle, mask }) => {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const dx = (Math.abs(c) * width + Math.abs(s) * height) / 2;
    const dy = (Math.abs(s) * width + Math.abs(c) * height) / 2;
    const left = Math.floor(x - dx),
      top = Math.floor(y - dy);
    const right = Math.ceil(x + dx),
      bottom = Math.ceil(y + dy);
    const w = right - left,
      h = bottom - top;
    if (w * h > 1500000) return [];
    const raster = new Uint8Array(w * h);
    for (let i = 0; i < h; i++)
      for (let j = 0; j < w; j++) {
        const a = left + j + 0.5 - x,
          b = top + i + 0.5 - y;
        const u = Math.floor(c * a - s * b + width / 2),
          v = Math.floor(s * a + c * b + height / 2);
        if (u >= 0 && v >= 0 && u < width && v < height) raster[i * w + j] = mask[v * width + u];
      }
    return [
      toTrace(raster, w, h, [
        [left / source.width, top / source.height],
        [right / source.width, bottom / source.height],
      ]),
    ];
  });
}

// Use preview coordinates throughout. The editor scales trace runs to
// original dimensions at repair time. Fail closed on older WebViews.
export async function detectOverlay(source: HTMLCanvasElement, signal: AbortSignal): Promise<Stroke[]> {
  const scale = Math.min(1, 640 / Math.max(source.width, source.height));
  const w = 2 * Math.floor(source.width * scale / 2), h = 2 * Math.floor(source.height * scale / 2);
  if (signal.aborted || Math.min(w,h)<96) return [];
  const preview = canvas(w,h);
  let worker: Worker | undefined;
  try {
    const g = preview.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(source,0,0,w,h);
    const rgba = g.getImageData(0,0,w,h).data;
    worker = new Worker("/overlay-v1.js");
    const job = worker;
    return await new Promise<Stroke[]>((resolve) => {
      const finish = (marks:Stroke[]) => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", stop);
        resolve(marks);
      };
      const stop = () => finish([]);
      const timeout = setTimeout(stop, 6000);
      signal.addEventListener("abort",stop,{once:true});
      job.onerror = stop;
      job.onmessage = ({data}:MessageEvent<{mask:Uint8Array,width:number,height:number,left:number,top:number,repeatOnly?:boolean,darkBand?:boolean,shadow?:boolean}[]>) => {
        finish(data.map(({mask,width,height,left,top,repeatOnly,darkBand,shadow}) => ({repeatOnly,darkBand,shadow, ...toTrace(mask,width,height,[
          [left/w,top/h],[(left+width)/w,(top+height)/h],
        ])})));
      };
      job.postMessage({rgba,w,h},[rgba.buffer]);
    });
  } catch {
    return [];
  } finally {
    worker?.terminate();
    preview.width=preview.height=0;
  }
}

// A second pass runs on explicit review only, using bounded image data.
// Keep the ordinary candidates if the worker is unavailable or times out.
export async function matchRepeats(
  source: HTMLCanvasElement,
  candidates: Stroke[],
  signal: AbortSignal,
): Promise<Stroke[]> {
  if (candidates.length < 3 || signal.aborted) return [];
  const scale = Math.min(1, 640 / Math.max(source.width, source.height));
  const w = 2 * Math.floor((source.width * scale) / 2),
    h = 2 * Math.floor((source.height * scale) / 2);
  const factor = Math.min(1, 1600 / Math.max(source.width, source.height));
  const W = Math.round(source.width * factor),
    H = Math.round(source.height * factor);
  const preview = canvas(W, H);
  let worker: Worker | undefined;
  try {
    const boxes = candidates.flatMap(({ points, trace }) => {
      if (!trace) return [];
      const { width, height, runs } = trace,
        mask = new Uint8Array(width * height);
      for (let i = 0; i < runs.length; i += 2)
        mask.fill(1, runs[i], runs[i] + runs[i + 1]);
      return [
        {
          left: Math.round(points[0][0] * w),
          top: Math.round(points[0][1] * h),
          width,
          height,
          mask,
        },
      ];
    });
    const ctx = preview.getContext("2d")!;
    ctx.drawImage(source, 0, 0, W, H);
    const rgba = ctx.getImageData(0, 0, W, H).data;
    worker = new Worker("/repeat-v1.js");
    const job = worker;
    return await new Promise<Stroke[]>((resolve) => {
      const finish = (marks: Stroke[]) => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", stop);
        resolve(marks);
      };
      const stop = () => finish([]);
      const timeout = setTimeout(stop, 7000);
      signal.addEventListener("abort", stop, { once: true });
      job.onerror = stop;
      job.onmessage = ({ data }: MessageEvent<typeof boxes>) =>
        finish(
          data.map(({ mask, width, height, left, top }) =>
            toTrace(mask, width, height, [
              [left / W, top / H],
              [(left + width) / W, (top + height) / H],
            ]),
          ),
        );
      job.postMessage({ rgba, W, H, boxes, w, h }, [rgba.buffer]);
    });
  } catch {
    return [];
  } finally {
    worker?.terminate();
    preview.width = preview.height = 0;
  }
}

// A second, independent pass on explicit review. Keep the original
// suggestions if the network, memory or the browser cannot support it.
export async function reviewLayers(
  source: HTMLCanvasElement,
  file: Blob,
  marks: Stroke[],
  signal: AbortSignal,
  repeat = false,
) {
  if (signal.aborted || marks.some((m) => patches.has(m))) return marks;
  const scale = Math.min(
    1,
    1800 / Math.max(source.width, source.height),
    Math.sqrt(1500000 / (source.width * source.height)),
  );
  const W = Math.floor(source.width * scale),
    H = Math.floor(source.height * scale);
  if (Math.min(W, H) < 128) return marks;
  const input = canvas(W, H);
  let job: Worker | undefined;
  try {
    const ctx = input.getContext("2d", { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, W, H);
    const rgba = ctx.getImageData(0, 0, W, H).data;
    const base = new Uint8Array(W * H);
    if (marks.length) {
      drawMask(input, marks);
      const before = ctx.getImageData(0, 0, W, H).data;
      for (let i = 0; i < base.length; i++) if (before[4 * i + 3]) base[i] = 1;
    }
    const worker = new Worker("/layers-v1.js");
    job = worker;
    const layers = await new Promise<CaptionResult>((resolve) => {
      let done = false;
      const stop = () => finish(null);
      const finish = (v: CaptionResult) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
        resolve(v);
      };
      let timer = setTimeout(stop, captionLoadMs);
      signal.addEventListener("abort", stop, { once: true });
      worker.onerror = stop;
      worker.onmessage = ({ data }) => {
        if (data === "ready" || data === "loading") {
          clearTimeout(timer);
          timer = setTimeout(stop, data === "loading" ? captionLoadMs : 6500);
        } else finish(data);
      };
      loadLayerWeights()
        .then((bytes) => {
          if (!done) worker.postMessage({ rgba, W, H, base, bytes, native: scale === 1, repeat, reportLoading: true }, [rgba.buffer, base.buffer]);
        })
        .catch(stop);
    });
    const mask = layers?.extended;
    if (signal.aborted || !(mask instanceof Uint8Array) || mask.length !== W * H) return marks;
    if (!mask.includes(1)) return [];
    const trace = toTrace(mask, W, H, [
      [0, 0],
      [1, 1],
    ]);
    if (scale === 1 && layers?.delta instanceof Int16Array && layers.delta.length === mask.length * 3)
      patches.set(trace, {
        extended: mask,
        delta: layers.delta,
        file,
        factor: 1,
        x: 0,
        y: 0,
        width: W,
        height: H,
      });
    return [trace];
  } catch {
    return marks;
  } finally {
    job?.terminate();
    release(input);
  }
}
