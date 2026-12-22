/** Preflight compressed files before browser decoding allocates a full raster. */
export const MAX_PIXELS = 16_000_000;
export const MAX_EDGE = 8192;
export const MAX_BYTES = 32 * 1024 * 1024;

export function checkSize(width: number, height: number) {
  if (!width || !height) throw Error("invalid");
  if (width * height > MAX_PIXELS || Math.max(width, height) > MAX_EDGE) {
    throw Error("too_large");
  }
}

type Raster = { width: number; height: number; mime: string };
type Box = { name: string; data: number; end: number };

// Some native decoders report success with a black or transparent canvas
// when the AV1 payload is missing. Check unit framing, never decode pixels.
function checkAv1(v: DataView, p: number, end: number) {
  let sequence = false;
  for (let i = 0; i < 64 && p < end; i++) {
    const header = v.getUint8(p++);
    if (header & 0x81) throw Error("invalid");
    const type = (header >> 3) & 15;
    if (header & 4) p++; // extension header
    let size = end - p;
    if (header & 2) {
      size = 0;
      for (let n = 0; ; n++) {
        if (n === 8 || p >= end) throw Error("invalid");
        const byte = v.getUint8(p++);
        size += (byte & 127) * 2 ** (7 * n);
        if (!(byte & 128)) break;
      }
    }
    if (size < 0 || p + size > end) throw Error("invalid");
    if (type === 1) {
      if (size < 4) throw Error("invalid");
      sequence = true;
      // Reduced still-picture headers contain the maximum frame dimensions
      // directly after the level. Check those independently of the container.
      if (v.getUint8(p) & 8) {
        let bit = 10;
        const read = (count: number) => {
          if (bit + count > size * 8) throw Error("invalid");
          let value = 0;
          for (let j = 0; j < count; j++, bit++)
            value = (value << 1) | ((v.getUint8(p + (bit >> 3)) >> (7 - (bit & 7))) & 1);
          return value;
        };
        const wb = read(4) + 1,
          hb = read(4) + 1;
        checkSize(read(wb) + 1, read(hb) + 1);
      }
    } else if (type === 3 || type === 6) {
      if (!sequence || !size) throw Error("invalid");
      return;
    } else if (type !== 2 && type !== 5 && type !== 15) throw Error("invalid");
    p += size;
  }
  throw Error("invalid");
}

// Limit support to a single contiguous, self-contained primary AV1 item.
// External references, grids and fragmented layouts require a demuxer.
function checkLocation(v: DataView, box: Box, root: Box[], primary: number) {
  let p = box.data;
  const read = (count: number) => {
    if (p + count > box.end) throw Error("invalid");
    let n = 0;
    for (let i = 0; i < count; i++) n = n * 256 + v.getUint8(p++);
    if (n > 0xffffffff) throw Error("invalid");
    return n;
  };
  const version = read(1);
  if (version > 2 || read(3) !== 0) throw Error("invalid");
  const a = read(1),
    b = read(1);
  const offset = a >> 4,
    length = a & 15,
    base = b >> 4,
    index = version ? b & 15 : 0;
  const entries = read(version === 2 ? 4 : 2);
  if (entries > 4096) throw Error("invalid");
  for (let i = 0; i < entries; i++) {
    const id = read(version === 2 ? 4 : 2);
    const method = version ? read(2) : 0;
    const reference = read(2);
    const start = read(base);
    const count = read(2);
    if (id !== primary) {
      p += count * (index + offset + length);
      continue;
    }
    if (method || reference || count !== 1) throw Error("invalid");
    p += index;
    const from = start + read(offset);
    const end = from + read(length);
    if (!root.some((b) => b.name === "mdat" && from >= b.data && end <= b.end)) throw Error("invalid");
    return checkAv1(v, from, end);
  }
  throw Error("invalid");
}

// AVIF uses ISO BMFF boxes. Follow the primary item's property associations
// rather than trusting the first "ispe", which may belong to a thumbnail.
// Skip mdat by its declared length. Most large photos need only the prefix.
function readAvif(v: DataView, fileSize: number, tag: (pos: number) => string): Raster {
  let budget = 4096;
  function* boxes(start: number, end: number): Generator<Box> {
    for (let pos = start; pos < end;) {
      if (--budget < 0 || end - pos < 8) throw Error("invalid");
      let size = v.getUint32(pos);
      const name = tag(pos + 4);
      let data = pos + 8;
      if (size === 1) {
        // Large-size boxes use 64 bits. Our compressed-file cap fits in 32.
        if (end - pos < 16 || v.getUint32(data) !== 0) throw Error("invalid");
        size = v.getUint32(data + 4);
        data += 8;
      } else if (size === 0) {
        size = end - pos;
      }
      if (pos + size < data || pos + size > end) throw Error("invalid");
      yield { name, data, end: pos + size };
      pos += size;
    }
  }
  function required(list: Box[], name: string) {
    const items = list.filter((b) => b.name === name);
    if (items.length !== 1) throw Error("invalid");
    return items[0];
  }
  const root = [...boxes(0, fileSize)];
  const ftyp = required(root, "ftyp");
  const length = ftyp.end - ftyp.data;
  if (length < 8 || length > 4096 || length % 4) throw Error("invalid");
  const brands = new Set([tag(ftyp.data)]);
  // The second field is a minor version, not a compatible brand.
  for (let p = ftyp.data + 8; p < ftyp.end; p += 4) brands.add(tag(p));
  if (brands.has("avis")) throw Error("animated");
  if (!brands.has("avif")) throw Error("invalid");
  if (brands.has("msf1") || root.some((b) => b.name === "moov" || b.name === "moof")) throw Error("animated");
  const meta = required(root, "meta");
  if (meta.end - meta.data < 4 || v.getUint32(meta.data) !== 0) throw Error("invalid");
  const items = [...boxes(meta.data + 4, meta.end)];
  const pitm = required(items, "pitm");
  const version = v.getUint32(pitm.data);
  if ((version !== 0 && version !== 0x01000000) || pitm.end - pitm.data !== (version ? 8 : 6))
    throw Error("invalid");
  const primary = version ? v.getUint32(pitm.data + 4) : v.getUint16(pitm.data + 4);
  const iprp = required(items, "iprp");
  const children = [...boxes(iprp.data, iprp.end)];
  const ipco = required(children, "ipco");
  const props = [...boxes(ipco.data, ipco.end)];
  if (!primary) throw Error("invalid");
  const sizes = new Map<number, Raster>();
  for (const [i, prop] of props.entries()) {
    if (prop.name !== "ispe") continue;
    if (prop.end - prop.data !== 12 || v.getUint32(prop.data) !== 0) throw Error("invalid");
    const width = v.getUint32(prop.data + 4);
    const height = v.getUint32(prop.data + 8);
    checkSize(width, height); // Bound auxiliary images as well as the main item.
    sizes.set(i + 1, { width, height, mime: "image/avif" });
  }
  let result: Raster | undefined;
  let av1 = false;
  for (const { name, data, end } of children) {
    if (name !== "ipma") continue;
    if (end - data < 8 || (v.getUint32(data) & ~0x01000001) !== 0) throw Error("invalid");
    const wideId = v.getUint8(data) === 1;
    const wideIndex = v.getUint8(data + 3) === 1;
    const entries = v.getUint32(data + 4);
    if ((budget -= entries) < 0) throw Error("invalid");
    let p = data + 8;
    for (let n = 0; n < entries; n++) {
      const id = wideId ? v.getUint32(p) : v.getUint16(p);
      p += wideId ? 4 : 2;
      const count = v.getUint8(p++);
      if (p + count * (wideIndex ? 2 : 1) > end) throw Error("invalid");
      for (let j = 0; j < count; j++) {
        // The high bit is the essential flag. Indexes start at one.
        const index = wideIndex ? v.getUint16(p) & 0x7fff : v.getUint8(p) & 0x7f;
        p += wideIndex ? 2 : 1;
        if (index > props.length) throw Error("invalid");
        if (id === primary && props[index - 1]?.name === "av1C") av1 = true;
        const size = sizes.get(index);
        if (id !== primary || !size) continue;
        if (result) throw Error("invalid");
        result = size;
      }
    }
    if (p !== end) throw Error("invalid");
  }
  if (!result || !av1) throw Error("invalid");
  checkLocation(v, required(items, "iloc"), root, primary);
  return result;
}

// All integers in PNG/JPEG headers are big-endian. WebP uses little-endian.
function readHeader(bytes: ArrayBuffer, fileSize: number): Raster {
  const v = new DataView(bytes);
  const tag = (pos: number) =>
    String.fromCharCode(v.getUint8(pos), v.getUint8(pos + 1), v.getUint8(pos + 2), v.getUint8(pos + 3));
  if (
    v.getUint32(0) === 0x89504e47 &&
    v.getUint32(4) === 0x0d0a1a0a &&
    v.getUint32(8) === 13 &&
    tag(12) === "IHDR"
  ) {
    const width = v.getUint32(16);
    const height = v.getUint32(20);
    checkSize(width, height);
    // acTL must precede the first IDAT in an animated PNG.
    for (let i = 33; i + 12 <= v.byteLength; i += v.getUint32(i) + 12) {
      const name = tag(i + 4);
      if (name === "acTL") throw Error("animated");
      if (name === "IDAT") return { width, height, mime: "image/png" };
    }
  }
  if (v.getUint16(0) === 0xffd8) {
    let i = 2;
    while (i + 4 < v.byteLength && v.getUint8(i) === 0xff) {
      while (v.getUint8(i) === 0xff) i++;
      const marker = v.getUint8(i++);
      if (marker === 0xda || marker === 0xd9) break;
      const length = v.getUint16(i);
      if (length < 2) break;
      // Skip EXIF, ICC, Huffman and quantization tables up to start-of-frame.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (length < 8) break;
        return { width: v.getUint16(i + 5), height: v.getUint16(i + 3), mime: "image/jpeg" };
      }
      i += length;
    }
  }
  if (tag(0) === "RIFF" && tag(8) === "WEBP") {
    const mime = "image/webp";
    switch (tag(12)) {
      case "VP8X": {
        if (v.getUint8(20) & 2) throw Error("animated");
        const u24 = (i: number) => v.getUint16(i, true) + v.getUint8(i + 2) * 65536;
        return { width: u24(24) + 1, height: u24(27) + 1, mime };
      }
      case "VP8L": {
        const bits = v.getUint32(21, true);
        return { width: (bits & 16383) + 1, height: ((bits >>> 14) & 16383) + 1, mime };
      }
      case "VP8 ":
        return { width: v.getUint16(26, true) & 16383, height: v.getUint16(28, true) & 16383, mime };
    }
  }
  if (tag(4) === "ftyp") return readAvif(v, fileSize, tag);
  throw Error("invalid");
}

async function inspect(file: Blob) {
  if (file.size > MAX_BYTES) throw Error("too_large");
  if (file.size < 20) throw Error("invalid");
  // Most files have dimensions in the first few bytes. Large embedded ICC or
  // EXIF records can push JPEG/PNG markers further into the file.
  const prefix = 65536;
  try {
    return readHeader(await file.slice(0, prefix).arrayBuffer(), file.size);
  } catch (error) {
    if (file.size <= prefix || (error instanceof Error && ["animated", "too_large"].includes(error.message)))
      throw error;
    return readHeader(await file.arrayBuffer(), file.size);
  }
}

export async function checkPhotoInput(file: Blob) {
  const info = await inspect(file);
  checkSize(info.width, info.height);
  if (info.mime === "image/avif") {
    const canvas = await decode(file);
    canvas.width = canvas.height = 1;
  }
}

export function blank(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export async function decode(file: Blob): Promise<HTMLCanvasElement> {
  let url: string | undefined;
  let bitmap: ImageBitmap | undefined;
  try {
    const info = await inspect(file);
    checkSize(info.width, info.height);
    const image = file.type === info.mime ? file : file.slice(0, file.size, info.mime);
    let source: ImageBitmap | HTMLImageElement;
    if (typeof createImageBitmap !== "undefined") {
      try {
        bitmap = await createImageBitmap(image, { imageOrientation: "from-image" });
      } catch {
        // Chromium's img fallback may hide a failed AV1 decode with blank pixels.
        if (info.mime === "image/avif") throw Error("invalid");
        // Fallback to the native <img> decoder for partial bitmap implementations.
      }
    }
    if (bitmap) {
      source = bitmap;
    } else {
      const img = new Image();
      url = URL.createObjectURL(image);
      img.src = url;
      await img.decode();
      source = img;
    }
    const w = source.width;
    const h = source.height;
    checkSize(w, h);
    // EXIF can rotate the image but must not silently lower its resolution.
    if (!((w === info.width && h === info.height) || (h === info.width && w === info.height)))
      throw Error("invalid");
    const canvas = blank(w, h);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw Error("too_large");
    ctx.drawImage(source, 0, 0);
    return canvas;
  } catch (error) {
    if (error instanceof Error && ["too_large", "animated"].includes(error.message)) throw error;
    throw Error("invalid");
  } finally {
    bitmap?.close();
    if (url) URL.revokeObjectURL(url);
  }
}
