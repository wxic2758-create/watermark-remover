import { blank } from "./input";

export type Format = "png" | "jpeg" | "webp";

export async function encode(canvas: HTMLCanvasElement, format: Format, quality = 0.94): Promise<Blob> {
  if (!["png", "jpeg", "webp"].includes(format)) throw Error("unsupported_format");
  const mime = "image/" + format;
  let matte: HTMLCanvasElement | undefined;
  try {
    if (!canvas.width || !canvas.height) throw Error("encode_failed");
    if (format === "jpeg") {
      matte = blank(canvas.width, canvas.height);
      const ctx = matte.getContext("2d", { alpha: false });
      if (!ctx) throw Error("encode_failed");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, matte.width, matte.height);
      ctx.drawImage(canvas, 0, 0);
    }
    const blob = await new Promise<Blob | null>((resolve) => {
      (matte ?? canvas).toBlob(resolve, mime, Math.max(0, Math.min(1, quality)));
    });
    if (!blob?.size) throw Error("encode_failed");
    // Some browsers silently return a PNG when WebP encoding is unavailable.
    if (blob.type !== mime) throw Error("unsupported_format");
    return blob;
  } catch (error) {
    if (error instanceof Error && error.message === "unsupported_format") throw error;
    throw Error("encode_failed");
  } finally {
    if (matte) matte.width = matte.height = 0;
  }
}

function leaf(name: string) {
  return (
    (name.split(/[\\/]/).pop() || "")
      .normalize("NFC")
      .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069<>:"|?*]/g, "_")
      .replace(/^[.\s]+|[.\s]+$/g, "")
      .replace(/^(con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i, "_$1") || "photo"
  );
}

function shortStem(name: string) {
  // Reserve room for a duplicate suffix and the extension on common filesystems.
  let bytes = 0;
  let result = "";
  for (const char of name) {
    const n = char.codePointAt(0)!;
    bytes += n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4;
    if (bytes > 210) break;
    result += char;
  }
  return result;
}

export function fileName(original: string, format: Format): string {
  const stem = shortStem(leaf(original).replace(/\.[^.]+$/, ""));
  return stem + "-clean." + (format === "jpeg" ? "jpg" : format);
}

function unique(name: string, used: Set<string>) {
  const base = leaf(name);
  const extension = base.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? "";
  const stem = shortStem(base.slice(0, base.length - extension.length));
  let candidate = stem + extension;
  let i = 1;
  const key = () => candidate.normalize("NFKC").toLowerCase();
  while (used.has(key())) candidate = stem + " (" + ++i + ")" + extension;
  used.add(key());
  return candidate;
}

export async function archive(entries: { name: string; blob: Blob }[]): Promise<Blob> {
  try {
    // ZIP32 only. Bound file offsets and the end of the central directory.
    if (
      !entries.length ||
      entries.length >= 65535 ||
      entries.reduce((n, it) => n + it.blob.size + 1024, 0) >= 0xffffffff
    )
      throw Error("archive_failed");
    const { Zip, ZipPassThrough } = await import("fflate");
    const used = new Set<string>();
    const parts: Blob[] = [];
    let ended = false;
    // Images are already compressed. Store them in chunks so we never hold
    // both the complete input and a complete ZIP in JS ArrayBuffers.
    const zip = new Zip((error, bytes, final) => {
      if (error) throw error;
      if (bytes.length) parts.push(new Blob([bytes as Uint8Array<ArrayBuffer>]));
      ended = final;
    });
    for (const { name, blob } of entries) {
      const entry = new ZipPassThrough(unique(name, used));
      zip.add(entry);
      const size = 512 * 1024;
      for (let start = 0; start < blob.size; start += size) {
        entry.push(new Uint8Array(await blob.slice(start, start + size).arrayBuffer()));
      }
      entry.push(new Uint8Array(0), true);
    }
    zip.end();
    if (!ended) throw Error("archive_failed");
    return new Blob(parts, { type: "application/zip" });
  } catch {
    throw Error("archive_failed");
  }
}
