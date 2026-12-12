// This module is loaded only when someone asks for a shareable image.
// The QR content is always a public challenge URL. A private comparison
// never passes through the QR generator or a remote rendering service.
import { copy as t } from "@/lib/ui-strings";
import { sampleUrl, type Sample } from "./events";

type Draw = CanvasRenderingContext2D;
export interface Pair {
  original: HTMLCanvasElement;
  result: HTMLCanvasElement;
}
const ink = "#191917",
  accent = "#ed4818",
  paper = "#fbfaf7";
const display = '"StudioDisplay", Arial, sans-serif';
const sans = '"StudioSans", Arial, sans-serif';

function canvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, width, height);
  return ctx;
}
async function fonts() {
  await Promise.allSettled([
    document.fonts.load("800 64px " + display),
    document.fonts.load("650 32px " + sans),
    document.fonts.load("600 60px Caveat"),
  ]);
}
function pill(ctx: Draw, x: number, y: number, w: number, h: number, r: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}
function star(ctx: Draw, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 40, size / 40);
  ctx.beginPath();
  ctx.moveTo(0, -20);
  for (let n = 0; n < 4; n++) {
    ctx.quadraticCurveTo(2, -2, 20, 0);
    ctx.rotate(Math.PI / 2);
  }
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.restore();
}
function finish(ctx: Draw, filename: string) {
  const c = ctx.canvas;
  return new Promise<File>((resolve, reject) =>
    c.toBlob((blob) => {
      c.width = c.height = 0;
      if (blob) resolve(new File([blob], filename, { type: "image/png" }));
      else reject(new Error("encode_failed"));
    }, "image/png"),
  );
}

export async function comparison({ original, result }: Pair, caption: string) {
  await fonts();
  const wide = original.width / original.height > 1.15;
  const width = wide ? 1080 : 1440;
  const margin = 36,
    gap = 16,
    top = 120;
  const w = wide ? width - margin * 2 : (width - 2 * margin - gap) / 2;
  const h = Math.min(1110, Math.max(380, Math.round((original.height / original.width) * w)));
  const ctx = canvas(width, top + (wide ? 2 * h + gap : h) + 94);
  ctx.fillStyle = ink;
  ctx.font = "800 53px " + display;
  ctx.fillText(caption, margin, 81, width - 170);
  star(ctx, width - margin - 26, 57, 52);
  for (const [i, img] of [original, result].entries()) {
    const x = margin + (wide ? 0 : i * (w + gap)),
      y = top + (wide ? i * (h + gap) : 0);
    const k = Math.min(w / img.width, h / img.height);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 25);
    ctx.clip();
    ctx.fillStyle = "#eceae5";
    ctx.fillRect(x, y, w, h);
    ctx.drawImage(
      img,
      x + (w - img.width * k) / 2,
      y + (h - img.height * k) / 2,
      img.width * k,
      img.height * k,
    );
    ctx.restore();
    pill(ctx, x + 22, y + 22, 146, 54, 27, "rgba(22,22,21,.78)");
    ctx.font = "650 26px " + sans;
    ctx.textAlign = "center";
    ctx.fillStyle = "white";
    ctx.fillText(i ? t.after : t.before, x + 95, y + 58);
  }
  ctx.textAlign = "left";
  ctx.font = "800 29px " + display;
  ctx.fillStyle = ink;
  ctx.fillText("watermarkremovernow.com", margin, ctx.canvas.height - 35);
  return finish(ctx, "before-and-after.png");
}

export async function invitation(sample: Sample, link: string, time?: string) {
  const image = new Image();
  image.src = sampleUrl(sample);
  const [, , { default: qrcode }] = await Promise.all([fonts(), image.decode(), import("qrcode-generator")]);
  const ctx = canvas(1080, 1540);
  const left = 58;
  star(ctx, left + 25, 84, 53);
  ctx.font = "800 32px " + display;
  ctx.fillStyle = ink;
  ctx.fillText("WatermarkRemoverNow", left + 67, 95);
  ctx.font = "800 105px " + display;
  ctx.fillText("Spot the stamp", left, 242, 958);
  ctx.font = "600 66px Caveat, cursive";
  ctx.fillStyle = "#bd370b";
  ctx.fillText(time ? "Can you beat " + time + "?" : "How fast can you find it?", left, 339);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left, 390, 964, 723, 38);
  ctx.clip();
  ctx.drawImage(image, left, 390, 964, 723);
  ctx.restore();
  const qr = qrcode(0, "M");
  qr.addData(link, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  const cell = Math.floor(281 / (n + 8)),
    extent = (n + 8) * cell;
  const x = 1080 - left - extent,
    y = 1317 - Math.floor(extent / 2);
  pill(ctx, x - 6, y - 6, extent + 12, extent + 12, 22, "#fff");
  ctx.fillStyle = "#111";
  for (let row = 0; row < n; row++)
    for (let col = 0; col < n; col++) {
      if (qr.isDark(row, col)) ctx.fillRect(x + (col + 4) * cell, y + (row + 4) * cell, cell, cell);
    }
  ctx.fillStyle = ink;
  ctx.font = "800 55px " + display;
  ctx.fillText("Scan to play", left, 1263);
  ctx.font = "500 35px " + sans;
  ctx.fillStyle = "#555550";
  ctx.fillText("Tap the hidden four-point star", left, 1332);
  ctx.fillText("as soon as you see it.", left, 1383);
  ctx.font = "650 27px " + sans;
  ctx.fillText("watermarkremovernow.com", left, 1460);
  return finish(ctx, "spot-the-stamp.png");
}
