import { decode, encode } from "@/lib/repair";
import { decodeOutput, release } from "./photos";

export type Placement = { x: number; y: number; size: number; opacity: number };
export const defaultPlacement: Placement = { x: 95, y: 95, size: 20, opacity: 100 };
export type Logo = { blob: Blob; ratio: number };

export async function readLogo(file: Blob): Promise<Logo> {
  const canvas = await decode(file);
  try {
    if (canvas.width * canvas.height > 4_000_000) throw Error("logo_size");
    return { blob: file, ratio: canvas.width / canvas.height };
  } finally {
    release(canvas);
  }
}

export function box(ratio: number, frame: number, p: Placement) {
  const width = Math.min(p.size, 90 * ratio / frame);
  const height = width * frame / ratio;
  return { width, height, left: (100 - width) * p.x / 100, top: (100 - height) * p.y / 100 };
}

export async function addLogo(base: Blob, logo: Logo, placement: Placement, signal: AbortSignal) {
  const canvas = await decodeOutput(base);
  let mark: HTMLCanvasElement | undefined;
  try {
    signal.throwIfAborted();
    mark = await decode(logo.blob);
    signal.throwIfAborted();
    const { width: w, height: h } = canvas;
    const b = box(logo.ratio, w / h, placement);
    const ctx = canvas.getContext("2d")!;
    ctx.globalAlpha = placement.opacity / 100;
    ctx.drawImage(mark, w * b.left / 100, h * b.top / 100, w * b.width / 100, h * b.height / 100);
    const output = await encode(canvas, "png");
    signal.throwIfAborted();
    return output;
  } finally {
    release(canvas);
    release(mark);
  }
}
