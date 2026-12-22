// Read only narrow strips at native resolution. A warning never changes the
// first repair. Offer a touch-up only for contiguous, isolated one-pixel rims.
type Point = { x: number; y: number; rgb: number[] };
export type Detail = {
  x: number;
  y: number;
  width: number;
  height: number;
  risk: "fringe" | "texture" | null;
  points: Point[];
};
type Cell = {
  x: number;
  y: number;
  edges: number;
  rough: number;
  points: Point[];
};

export function inspect(
  photo: HTMLCanvasElement,
  readMask: (top: number, rows: number) => Uint8ClampedArray | undefined,
  rectangleSource?: HTMLCanvasElement,
): Detail | undefined {
  const { width: w, height: h } = photo;
  const ctx = photo.getContext("2d", { willReadFrequently: true })!;
  const input = rectangleSource?.getContext("2d", { willReadFrequently: true });
  const cells = new Map<number, Cell>();
  const rows = Math.max(8, Math.floor(192000 / w));
  const directions = [1, -1, w, -w];
  for (let top = 0; top < h; top += rows) {
    const first = Math.max(0, top - 3),
      end = Math.min(h, top + rows + 3);
    const mask = readMask(first, end - first);
    if (!mask) continue;
    let source: Uint8ClampedArray | undefined;
    let data: Uint8ClampedArray | undefined;
    for (let y = top; y < Math.min(h, top + rows); y++) {
      for (let x = 0, i = (y - first) * w; x < w; x++, i++) {
        if (mask[i * 4 + 3] < 128) continue;
        if (
          x > 0 &&
          x < w - 1 &&
          y > 0 &&
          y < h - 1 &&
          mask[i * 4 - 1] >= 128 &&
          mask[i * 4 + 7] >= 128 &&
          mask[(i - w) * 4 + 3] >= 128 &&
          mask[(i + w) * 4 + 3] >= 128
        )
          continue;
        const id = Math.floor(y / 72) * Math.ceil(w / 96) + Math.floor(x / 96);
        let cell = cells.get(id);
        if (!cell) {
          cell = { x, y, edges: 0, rough: 0, points: [] };
          cells.set(id, cell);
        }
        if (x < 2 || y < 2 || x >= w - 2 || y >= h - 2) continue;
        for (const step of directions) {
          const a = i * 4,
            b = (i + step) * 4,
            c = (i + step * 2) * 4;
          if (mask[b + 3] > 16 || mask[c + 3] > 16) continue;
          data ??= ctx.getImageData(0, first, w, end - first).data;
          if (data[a + 3] !== 255 || data[b + 3] !== 255 || data[c + 3] !== 255)
            continue;
          cell.edges++;
          if (Math.abs(data[a + 1] - data[b + 1]) > 32) cell.rough++;
          if (cell.points.length >= 512) continue;
          // A hand-drawn box can stop a pixel short. Inpainting may already
          // have spread that line inwards. Check both flanks on the original,
          // only on flat, opaque areas. Never copy the selected interior.
          if (input && x >= 3 && y >= 3 && x < w - 3 && y < h - 3) {
            source ??= input.getImageData(0, first, w, end - first).data;
            const d = c + step * 4;
            const middle =
              Math.abs(data[b + 1] - data[c + 1]) >= 22 &&
              Math.abs(source[a + 1] - data[c + 1]) <= 8
                ? b
                : c;
            const right = middle + step * 4;
            const sign = Math.sign(data[middle + 1] - data[right + 1]);
            if (
              source[a + 3] === 255 &&
              data[d + 3] === 255 &&
              mask[d + 3] <= 16 &&
              sign &&
              [0, 1, 2].every(
                (ch) =>
                  Math.abs(source![a + ch] - data![right + ch]) <= 8 &&
                  Math.abs(data![d + ch] - data![right + ch]) <= 8 &&
                  (middle === b ||
                    Math.abs(data![b + ch] - data![right + ch]) <= 8) &&
                  sign * (data![middle + ch] - data![right + ch]) >= 24,
              )
            ) {
              cell.points.push({
                x: (middle / 4) % w,
                y: first + Math.floor(middle / 4 / w),
                rgb: [data[right], data[right + 1], data[right + 2]],
              });
              continue;
            }
          }
          if (Math.abs(data[a + 1] - data[b + 1]) < 22) continue;
          // Similar flanks in all channels. Never interpolate across a color boundary.
          const sign = Math.sign(data[b + 1] - data[a + 1]);
          const rgb: number[] = [];
          for (let ch = 0; ch < 3; ch++) {
            const l = data[a + ch],
              m = data[b + ch],
              r = data[c + ch];
            if (
              Math.abs(l - r) > 24 ||
              sign * (m - l) < 18 ||
              sign * (m - r) < 18
            )
              break;
            rgb.push(Math.round((l + r) / 2));
          }
          if (rgb.length === 3)
            cell.points.push({
              x: (i + step) % w,
              y: first + Math.floor((i + step) / w),
              rgb,
            });
        }
      }
    }
  }
  let best = -1,
    detail: Detail | undefined;
  for (const cell of cells.values()) {
    const unique = new Map(cell.points.map((p) => [p.y * w + p.x, p]));
    const runs: Point[] = [];
    for (const [i, p] of unique) {
      if (
        [1, w, w - 1, w + 1].some((d) => unique.has(i - d) && unique.has(i + d))
      )
        runs.push(p);
    }
    const points = runs.length >= 5 ? runs : [];
    const rough = cell.edges >= 30 && cell.rough / cell.edges > 0.24;
    const score = points.length
      ? 1000 + points.length
      : (rough ? 500 : 0) + Math.min(400, cell.rough + cell.edges * 0.05);
    if (score <= best) continue;
    best = score;
    const width = Math.min(w, 210),
      height = Math.min(h, 150);
    const x = Math.min(
      w - width,
      Math.max(0, Math.floor(cell.x / 96) * 96 + 48 - Math.floor(width / 2)),
    );
    const y = Math.min(
      h - height,
      Math.max(0, Math.floor(cell.y / 72) * 72 + 36 - Math.floor(height / 2)),
    );
    detail = {
      x,
      y,
      width,
      height,
      risk: points.length ? "fringe" : rough ? "texture" : null,
      points,
    };
  }
  return detail;
}

export function paintTouchUp(
  ctx: CanvasRenderingContext2D,
  detail: Detail,
  crop = false,
) {
  const { x, y, width, height, points } = detail;
  const region = ctx.getImageData(crop ? 0 : x, crop ? 0 : y, width, height);
  for (const p of points)
    region.data.set(p.rgb, ((p.y - y) * width + p.x - x) * 4);
  ctx.putImageData(region, crop ? 0 : x, crop ? 0 : y);
}
