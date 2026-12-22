import { blank, checkSize } from "./input";
import { cropMask, fill, findRegions, type Region } from "./inpaint";

export { decode, MAX_BYTES, MAX_EDGE, MAX_PIXELS } from "./input";
export { archive, encode, fileName, type Format } from "./output";

type Options = { darkBand?: boolean; guided?: boolean; signal?: AbortSignal; onProgress?: (ratio: number) => void };

function check(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("AbortError", "AbortError");
}

function runWorker(
  worker: Worker,
  region: Region,
  signal: AbortSignal | undefined,
  report: (n: number) => void,
) {
  return new Promise<Uint8ClampedArray<ArrayBuffer>>((resolve, reject) => {
    const cancel = () => {
      cleanup();
      reject(new DOMException("AbortError", "AbortError"));
    };
    const cleanup = () => {
      signal?.removeEventListener("abort", cancel);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
    };
    const unavailable = (event: Event) => {
      event.preventDefault();
      cleanup();
      reject(Error("worker_unavailable"));
    };
    worker.onerror = unavailable;
    worker.onmessageerror = unavailable;
    worker.onmessage = ({ data }) => {
      if (typeof data.ratio === "number") {
        try {
          report(data.ratio);
        } catch (error) {
          cleanup();
          reject(error);
        }
      } else {
        cleanup();
        if (data.failed) reject(Error("repair_failed"));
        else resolve(data.pixels);
      }
    };
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      worker.postMessage(region, [region.data.buffer, region.mask.buffer]);
    } catch {
      cleanup();
      reject(Error("worker_unavailable"));
    }
  });
}

const yieldTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// Extract alpha in strips instead of allocating a second full RGBA mask.
async function readSelection(canvas: HTMLCanvasElement, signal?: AbortSignal) {
  const { width, height } = canvas;
  const mask = new Uint8Array(width * height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw Error("repair_failed");
  const strip = Math.max(1, Math.floor((512 * 1024) / width));
  let start = performance.now();
  for (let row = 0; row < height; row += strip) {
    const bytes = ctx.getImageData(0, row, width, Math.min(strip, height - row)).data;
    for (let i = 3, pos = row * width; i < bytes.length; i += 4) {
      mask[pos++] = bytes[i] ? 1 : 0;
    }
    if (performance.now() - start > 12) {
      await yieldTask();
      check(signal);
      start = performance.now();
    }
  }
  return mask;
}

// Write only selected scanline runs. Unselected semi-transparent pixels must
// never make a round trip through unpremultiplied ImageData.
function writeSelection(
  ctx: CanvasRenderingContext2D,
  pixels: Uint8ClampedArray<ArrayBuffer>,
  mask: Uint8Array,
  stride: number,
  box: ReturnType<typeof findRegions>[number],
) {
  for (let y = 0; y < box.height; y++) {
    const row = (box.y + y) * stride + box.x;
    let x = 0;
    while (x < box.width) {
      if (!mask[row + x]) {
        x++;
        continue;
      }
      const left = x;
      while (x < box.width && mask[row + x]) x++;
      const start = (y * box.width + left) * 4;
      const bytes = pixels.subarray(start, start + (x - left) * 4);
      ctx.putImageData(new ImageData(bytes, x - left, 1), box.x + left, box.y + y);
    }
  }
}

/**
 * Repair selected pixels on a new canvas. The input and mask remain intact
 * on error or cancellation. All raster processing stays on this device.
 */
export async function repair(src: HTMLCanvasElement, mask: HTMLCanvasElement, options: Options = {}) {
  const { signal, onProgress } = options;
  const { width, height } = src;
  check(signal);
  checkSize(width, height);
  if (mask.width !== width || mask.height !== height) throw Error("invalid");
  let worker: Worker | undefined;
  let result: HTMLCanvasElement | undefined;
  try {
    onProgress?.(0);
    await yieldTask();
    check(signal);
    const srcCtx = src.getContext("2d", { willReadFrequently: true });
    if (!srcCtx) throw Error("repair_failed");
    const selection = await readSelection(mask, signal);
    const boxes = findRegions(selection, width, height);
    const total = boxes.reduce((n, box) => n + box.count, 0);
    if (!total) throw Error("empty_mask");
    if (total === width * height) throw Error("full_mask");

    result = blank(width, height);
    const ctx = result.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw Error("repair_failed");
    ctx.drawImage(src, 0, 0);
    onProgress?.(0.04);
    check(signal);
    try {
      worker = new Worker(new URL("./repair.worker.mjs", import.meta.url), { type: "module" });
    } catch {
      // Older browsers and restrictive embedding policies may deny workers.
    }

    let completed = 0;
    for (const box of boxes) {
      check(signal);
      const report = (ratio: number) => onProgress?.(0.04 + 0.94 * ((completed + ratio * box.count) / total));
      const read = (): Region => ({
        ...box,
        guided: options.guided,
        darkBand: options.darkBand,
        mask: cropMask(selection, width, box),
        data: srcCtx.getImageData(box.x, box.y, box.width, box.height).data,
      });
      let pixels: Uint8ClampedArray<ArrayBuffer> | undefined;
      if (worker) {
        try {
          pixels = await runWorker(worker, read(), signal, report);
        } catch (error) {
          if (!(error instanceof Error) || error.message !== "worker_unavailable") throw error;
          worker.terminate();
          worker = undefined;
        }
      }
      if (!pixels) {
        const local = read();
        await fill(local, report, true, signal);
        pixels = local.data;
        await yieldTask();
      }
      check(signal);
      writeSelection(ctx, pixels, selection, width, box);
      completed += box.count;
      report(0);
    }
    check(signal);
    onProgress?.(1);
    check(signal);
    return result;
  } catch (error) {
    if (result) result.width = result.height = 0;
    check(signal);
    if (error instanceof Error && ["empty_mask", "full_mask"].includes(error.message)) throw error;
    throw Error("repair_failed");
  } finally {
    worker?.terminate();
  }
}
