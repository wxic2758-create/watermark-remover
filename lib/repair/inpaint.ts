/**
 * Local exemplar-based inpainting, adapted from the owner's DeWatermarkNow
 * editor. Region buffers are private copies, transferred to a worker when
 * available. Only selected pixels may change.
 */
export interface Region {
  guided?: boolean;
  darkBand?: boolean;
  data: Uint8ClampedArray<ArrayBuffer>;
  mask: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
  spanX: number;
  spanY: number;
}

const clampInt = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const clampByte = (v: number) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

function checkAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("AbortError", "AbortError");
}

/**
 * Harmonic (Laplace SOR) fallback for tiny ROIs or degenerate masks where
 * no full source patch fits (e.g. a 5x5 image with a 3x3 mask).
 */
function harmonicFill(rgba: Uint8ClampedArray, mask: Uint8Array, w: number, h: number, iterations = 80) {
  const n = w * h;
  const rBuf = new Float32Array(n);
  const gBuf = new Float32Array(n);
  const bBuf = new Float32Array(n);
  const aBuf = new Float32Array(n);

  // Compute mean of known pixels to initialize masked pixels well.
  let sumR = 0,
    sumG = 0,
    sumB = 0,
    sumA = 0,
    known = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (mask[i] === 0) {
      rBuf[i] = rgba[o];
      gBuf[i] = rgba[o + 1];
      bBuf[i] = rgba[o + 2];
      aBuf[i] = rgba[o + 3];
      sumR += rgba[o];
      sumG += rgba[o + 1];
      sumB += rgba[o + 2];
      sumA += rgba[o + 3];
      known++;
    }
  }
  if (known === 0) throw Error("full_mask");

  const mR = sumR / known;
  const mG = sumG / known;
  const mB = sumB / known;
  const mA = sumA / known;

  const unknownIndices: number[] = [];
  for (let i = 0; i < n; i++) {
    if (mask[i] !== 0) {
      rBuf[i] = mR;
      gBuf[i] = mG;
      bBuf[i] = mB;
      aBuf[i] = mA;
      unknownIndices.push(i);
    }
  }

  // Seed boundary-inward by BFS average first for fast convergence.
  const seeded = new Uint8Array(n);
  for (let i = 0; i < n; i++) seeded[i] = mask[i] === 0 ? 1 : 0;
  let remaining = unknownIndices.length;
  let passGuard = 0;
  while (remaining > 0 && passGuard++ < w + h + 2) {
    let progressed = 0;
    for (let u = 0; u < unknownIndices.length; u++) {
      const idx = unknownIndices[u];
      if (seeded[idx]) continue;
      const x = idx % w;
      const y = (idx - x) / w;
      let sr = 0,
        sg = 0,
        sb = 0,
        sa = 0,
        cnt = 0;
      if (x > 0 && seeded[idx - 1]) {
        sr += rBuf[idx - 1];
        sg += gBuf[idx - 1];
        sb += bBuf[idx - 1];
        sa += aBuf[idx - 1];
        cnt++;
      }
      if (x < w - 1 && seeded[idx + 1]) {
        sr += rBuf[idx + 1];
        sg += gBuf[idx + 1];
        sb += bBuf[idx + 1];
        sa += aBuf[idx + 1];
        cnt++;
      }
      if (y > 0 && seeded[idx - w]) {
        sr += rBuf[idx - w];
        sg += gBuf[idx - w];
        sb += bBuf[idx - w];
        sa += aBuf[idx - w];
        cnt++;
      }
      if (y < h - 1 && seeded[idx + w]) {
        sr += rBuf[idx + w];
        sg += gBuf[idx + w];
        sb += bBuf[idx + w];
        sa += aBuf[idx + w];
        cnt++;
      }
      if (cnt > 0) {
        rBuf[idx] = sr / cnt;
        gBuf[idx] = sg / cnt;
        bBuf[idx] = sb / cnt;
        aBuf[idx] = sa / cnt;
        seeded[idx] = 2;
        progressed++;
      }
    }
    if (progressed === 0) break;
    for (let u = 0; u < unknownIndices.length; u++) {
      const idx = unknownIndices[u];
      if (seeded[idx] === 2) {
        seeded[idx] = 1;
        remaining--;
      }
    }
  }

  const omega = 1.65;
  for (let iter = 0; iter < iterations; iter++) {
    for (let u = 0; u < unknownIndices.length; u++) {
      const idx = unknownIndices[u];
      const x = idx % w;
      const y = (idx - x) / w;
      let sr = 0,
        sg = 0,
        sb = 0,
        sa = 0,
        cnt = 0;
      if (x > 0) {
        sr += rBuf[idx - 1];
        sg += gBuf[idx - 1];
        sb += bBuf[idx - 1];
        sa += aBuf[idx - 1];
        cnt++;
      }
      if (x < w - 1) {
        sr += rBuf[idx + 1];
        sg += gBuf[idx + 1];
        sb += bBuf[idx + 1];
        sa += aBuf[idx + 1];
        cnt++;
      }
      if (y > 0) {
        sr += rBuf[idx - w];
        sg += gBuf[idx - w];
        sb += bBuf[idx - w];
        sa += aBuf[idx - w];
        cnt++;
      }
      if (y < h - 1) {
        sr += rBuf[idx + w];
        sg += gBuf[idx + w];
        sb += bBuf[idx + w];
        sa += aBuf[idx + w];
        cnt++;
      }
      if (cnt > 0) {
        const inv = 1 / cnt;
        rBuf[idx] += omega * (sr * inv - rBuf[idx]);
        gBuf[idx] += omega * (sg * inv - gBuf[idx]);
        bBuf[idx] += omega * (sb * inv - bBuf[idx]);
        aBuf[idx] += omega * (sa * inv - aBuf[idx]);
      }
    }
  }

  for (let u = 0; u < unknownIndices.length; u++) {
    const idx = unknownIndices[u];
    const o = idx * 4;
    rgba[o] = clampByte(rBuf[idx]);
    rgba[o + 1] = clampByte(gBuf[idx]);
    rgba[o + 2] = clampByte(bBuf[idx]);
    rgba[o + 3] = clampByte(aBuf[idx]);
  }
}

/**
 * Edge-preserving Gradient-Domain Poisson Seam Blending.
 *
 * Uses the source-patch correspondences recorded during Criminisi fill to
 * eliminate brightness steps along the mask boundary and subtle patch seams
 * while preserving crisp internal textures and sharp structural edges.
 */
function poissonSeamBlend(
  data: Uint8ClampedArray,
  origData: Uint8ClampedArray,
  origMask: Uint8Array,
  srcMapX: Int32Array,
  srcMapY: Int32Array,
  w: number,
  h: number,
  maskSpan: number,
) {
  const n = w * h;
  const unknownIdx: number[] = [];
  for (let i = 0; i < n; i++) {
    if (origMask[i] === 1) unknownIdx.push(i);
  }
  if (unknownIdx.length === 0) return;

  const rBuf = new Float32Array(n);
  const gBuf = new Float32Array(n);
  const bBuf = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    rBuf[i] = data[o];
    gBuf[i] = data[o + 1];
    bBuf[i] = data[o + 2];
  }

  const divR = new Float32Array(unknownIdx.length);
  const divG = new Float32Array(unknownIdx.length);
  const divB = new Float32Array(unknownIdx.length);
  const deg = new Uint8Array(unknownIdx.length);

  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ] as const;

  for (let u = 0; u < unknownIdx.length; u++) {
    const p = unknownIdx[u];
    const px = p % w;
    const py = (p - px) / w;
    const po = p * 4;
    const sx = srcMapX[p];
    const sy = srcMapY[p];
    const hasSrcP = sx >= 0 && sy >= 0;

    let drSum = 0;
    let dgSum = 0;
    let dbSum = 0;
    let dCount = 0;

    for (let d = 0; d < 4; d++) {
      const dx = dirs[d][0];
      const dy = dirs[d][1];
      const qx = px + dx;
      const qy = py + dy;
      if (qx < 0 || qx >= w || qy < 0 || qy >= h) continue;
      dCount++;
      const q = qy * w + qx;
      const qo = q * 4;

      if (origMask[q] === 0) {
        // Outer boundary edge: preserve the source patch's natural gradient across the seam.
        if (hasSrcP) {
          const nsx = sx + dx;
          const nsy = sy + dy;
          if (nsx >= 0 && nsx < w && nsy >= 0 && nsy < h && origMask[nsy * w + nsx] === 0) {
            const sIdx = (sy * w + sx) * 4;
            const nsIdx = (nsy * w + nsx) * 4;
            drSum += origData[sIdx] - origData[nsIdx];
            dgSum += origData[sIdx + 1] - origData[nsIdx + 1];
            dbSum += origData[sIdx + 2] - origData[nsIdx + 2];
          }
        }
      } else {
        // Internal edge between two masked pixels.
        const exR = data[po] - data[qo];
        const exG = data[po + 1] - data[qo + 1];
        const exB = data[po + 2] - data[qo + 2];

        const qsx = srcMapX[q];
        const qsy = srcMapY[q];
        const samePatch = hasSrcP && qsx >= 0 && qsx - sx === dx && qsy - sy === dy;

        if (samePatch) {
          drSum += exR;
          dgSum += exG;
          dbSum += exB;
        } else {
          // Seam between two different patches: smooth small tone jumps, preserve sharp edges.
          let smR = 0,
            smG = 0,
            smB = 0,
            smCnt = 0;
          if (hasSrcP) {
            const nsx = sx + dx;
            const nsy = sy + dy;
            if (nsx >= 0 && nsx < w && nsy >= 0 && nsy < h && origMask[nsy * w + nsx] === 0) {
              const sIdx = (sy * w + sx) * 4;
              const nsIdx = (nsy * w + nsx) * 4;
              smR += origData[sIdx] - origData[nsIdx];
              smG += origData[sIdx + 1] - origData[nsIdx + 1];
              smB += origData[sIdx + 2] - origData[nsIdx + 2];
              smCnt++;
            }
          }
          if (qsx >= 0 && qsy >= 0) {
            const psx = qsx - dx;
            const psy = qsy - dy;
            if (psx >= 0 && psx < w && psy >= 0 && psy < h && origMask[psy * w + psx] === 0) {
              const psIdx = (psy * w + psx) * 4;
              const qsIdx = (qsy * w + qsx) * 4;
              smR += origData[psIdx] - origData[qsIdx];
              smG += origData[psIdx + 1] - origData[qsIdx + 1];
              smB += origData[psIdx + 2] - origData[qsIdx + 2];
              smCnt++;
            }
          }

          if (smCnt > 0) {
            smR /= smCnt;
            smG /= smCnt;
            smB /= smCnt;
            const diffSq = exR * exR + exG * exG + exB * exB;
            const blend = Math.exp(-diffSq / 900);
            drSum += blend * smR + (1 - blend) * exR;
            dgSum += blend * smG + (1 - blend) * exG;
            dbSum += blend * smB + (1 - blend) * exB;
          } else {
            drSum += exR;
            dgSum += exG;
            dbSum += exB;
          }
        }
      }
    }

    divR[u] = drSum;
    divG[u] = dgSum;
    divB[u] = dbSum;
    deg[u] = dCount;
  }

  const iters = clampInt(Math.round(maskSpan * 0.7), 28, 64);
  const omega = 1.7;

  for (let iter = 0; iter < iters; iter++) {
    for (let u = 0; u < unknownIdx.length; u++) {
      const p = unknownIdx[u];
      const dCount = deg[u];
      if (dCount === 0) continue;
      const px = p % w;
      const py = (p - px) / w;
      let sr = divR[u];
      let sg = divG[u];
      let sb = divB[u];
      if (px > 0) {
        sr += rBuf[p - 1];
        sg += gBuf[p - 1];
        sb += bBuf[p - 1];
      }
      if (px < w - 1) {
        sr += rBuf[p + 1];
        sg += gBuf[p + 1];
        sb += bBuf[p + 1];
      }
      if (py > 0) {
        sr += rBuf[p - w];
        sg += gBuf[p - w];
        sb += bBuf[p - w];
      }
      if (py < h - 1) {
        sr += rBuf[p + w];
        sg += gBuf[p + w];
        sb += bBuf[p + w];
      }
      const inv = 1 / dCount;
      rBuf[p] += omega * (sr * inv - rBuf[p]);
      gBuf[p] += omega * (sg * inv - gBuf[p]);
      bBuf[p] += omega * (sb * inv - bBuf[p]);
    }
  }

  for (let u = 0; u < unknownIdx.length; u++) {
    const p = unknownIdx[u];
    const o = p * 4;
    // Softly bound extreme Poisson drift so outlier edges never create halos.
    const maxShift = 72;
    const rr = clampInt(
      Math.round(rBuf[p]),
      Math.max(0, data[o] - maxShift),
      Math.min(255, data[o] + maxShift),
    );
    const gg = clampInt(
      Math.round(gBuf[p]),
      Math.max(0, data[o + 1] - maxShift),
      Math.min(255, data[o + 1] + maxShift),
    );
    const bb = clampInt(
      Math.round(bBuf[p]),
      Math.max(0, data[o + 2] - maxShift),
      Math.min(255, data[o + 2] + maxShift),
    );
    data[o] = rr;
    data[o + 1] = gg;
    data[o + 2] = bb;
  }
}

/**
 * Runs Criminisi Exemplar-Based Inpainting + Poisson Seam Blending on a single ROI.
 * Modifies `roiData` in place (only pixels where `roiMask[i] === 1`).
 */
async function inpaintRoiCore(
  roiData: Uint8ClampedArray,
  roiMask: Uint8Array,
  w: number,
  h: number,
  maskW: number,
  maskH: number,
  options: {
    cooperative: boolean;
    signal?: AbortSignal;
    onSubProgress?: (frac: number) => void;
  },
) {
  const n = w * h;
  const origMask = roiMask;
  const fillMask = new Uint8Array(n);
  let remaining = 0;

  for (let i = 0; i < n; i++) {
    if (roiMask[i] > 0) {
      origMask[i] = 1; // Normalize byte and boolean masks.
      fillMask[i] = 1;
      remaining++;
    }
  }
  if (remaining === 0) return;
  const initialRemaining = remaining;

  // Choose adaptive patch radius, shrinking if needed so valid source patches exist.
  const maxFitR = Math.floor((Math.min(w, h) - 2) / 3);
  let r = clampInt(Math.round(Math.min(maskW, maskH) * 0.16), 3, 5);
  r = clampInt(r, 1, Math.max(1, maxFitR));

  // Build summed-area table (integral image) of origMask to test valid source patches in O(1).
  const stride = w + 1;
  const sat = new Int32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const srcRow = y * w;
    const dstRow = (y + 1) * stride;
    const prevRow = y * stride;
    for (let x = 0; x < w; x++) {
      rowSum += origMask[srcRow + x];
      sat[dstRow + x + 1] = sat[prevRow + x + 1] + rowSum;
    }
  }

  const validSource = new Uint8Array(n);
  let validCount = 0;
  const buildValidSources = (rad: number) => {
    validSource.fill(0);
    validCount = 0;
    if (w < 2 * rad + 1 || h < 2 * rad + 1) return 0;
    for (let y = rad; y < h - rad; y++) {
      const y0 = y - rad;
      const y1 = y + rad + 1;
      const row0 = y0 * stride;
      const row1 = y1 * stride;
      const outRow = y * w;
      for (let x = rad; x < w - rad; x++) {
        const x0 = x - rad;
        const x1 = x + rad + 1;
        const sum = sat[row1 + x1] - sat[row0 + x1] - sat[row1 + x0] + sat[row0 + x0];
        if (sum === 0) {
          validSource[outRow + x] = 1;
          validCount++;
        }
      }
    }
    return validCount;
  };

  while (r >= 1 && buildValidSources(r) < 4) {
    r--;
  }

  // Fallback for ultra-tiny ROIs (like 5x5 with almost all pixels masked).
  if (r < 1 || validCount === 0) {
    harmonicFill(roiData, origMask, w, h, 80);
    options.onSubProgress?.(1);
    return;
  }

  // Only original known pixels are eligible sources. They are never overwritten.
  const origData = roiData;
  const confidence = new Float32Array(n);
  const gray = new Float32Array(n);
  const srcMapX = new Int32Array(n).fill(-1);
  const srcMapY = new Int32Array(n).fill(-1);

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (origMask[i] === 0) {
      confidence[i] = 1;
      gray[i] = 0.299 * roiData[o] + 0.587 * roiData[o + 1] + 0.114 * roiData[o + 2];
    }
  }

  // Frontier bookkeeping (incremental updates within affected bounding box).
  const isFrontier = new Uint8Array(n);
  const priority = new Float32Array(n);
  const patchConf = new Float32Array(n);
  const frontierList: number[] = [];

  const computePriorityAt = (px: number, py: number, idx: number) => {
    // 1. Confidence term C(p)
    let cSum = 0;
    let total = 0;
    const y0 = Math.max(0, py - r);
    const y1 = Math.min(h - 1, py + r);
    const x0 = Math.max(0, px - r);
    const x1 = Math.min(w - 1, px + r);
    for (let y = y0; y <= y1; y++) {
      const row = y * w;
      for (let x = x0; x <= x1; x++) {
        const q = row + x;
        if (fillMask[q] === 0) cSum += confidence[q];
        total++;
      }
    }
    const conf = total > 0 ? cSum / total : 0;
    patchConf[idx] = conf;

    // 2. Boundary normal n_p via 3x3 Sobel on fillMask (0 = known, 1 = unknown)
    const mAt = (x: number, y: number) => fillMask[clampInt(y, 0, h - 1) * w + clampInt(x, 0, w - 1)];
    const tl = mAt(px - 1, py - 1),
      tc = mAt(px, py - 1),
      tr = mAt(px + 1, py - 1);
    const ml = mAt(px - 1, py),
      mr = mAt(px + 1, py);
    const bl = mAt(px - 1, py + 1),
      bc = mAt(px, py + 1),
      br = mAt(px + 1, py + 1);
    let nx = tr + 2 * mr + br - (tl + 2 * ml + bl);
    let ny = bl + 2 * bc + br - (tl + 2 * tc + tr);
    const nLen = Math.hypot(nx, ny);
    if (nLen > 1e-5) {
      nx /= nLen;
      ny /= nLen;
    } else {
      nx = 1;
      ny = 0;
    }

    // 3. Strongest incoming isophote (-Iy, Ix) from known pixels near p
    let bestMagSq = -1;
    let bestGx = 0;
    let bestGy = 0;
    const gy0 = Math.max(1, py - Math.min(r, 3));
    const gy1 = Math.min(h - 2, py + Math.min(r, 3));
    const gx0 = Math.max(1, px - Math.min(r, 3));
    const gx1 = Math.min(w - 2, px + Math.min(r, 3));
    for (let y = gy0; y <= gy1; y++) {
      const row = y * w;
      for (let x = gx0; x <= gx1; x++) {
        const q = row + x;
        if (fillMask[q] !== 0) continue;
        if (
          fillMask[q - 1] !== 0 ||
          fillMask[q + 1] !== 0 ||
          fillMask[q - w] !== 0 ||
          fillMask[q + w] !== 0
        ) {
          continue;
        }
        const gx = (gray[q + 1] - gray[q - 1]) * 0.5;
        const gy = (gray[q + w] - gray[q - w]) * 0.5;
        const magSq = gx * gx + gy * gy;
        if (magSq > bestMagSq) {
          bestMagSq = magSq;
          bestGx = gx;
          bestGy = gy;
        }
      }
    }

    // Isophote is orthogonal to gradient: (-bestGy, bestGx)
    const dataTerm = bestMagSq > 0 ? Math.abs(-bestGy * nx + bestGx * ny) / 255 + 0.015 : 0.015;
    priority[idx] = (conf + 0.001) * dataTerm;
  };

  const refreshRegion = (rx0: number, ry0: number, rx1: number, ry1: number) => {
    const x0 = Math.max(0, rx0);
    const y0 = Math.max(0, ry0);
    const x1 = Math.min(w - 1, rx1);
    const y1 = Math.min(h - 1, ry1);

    for (let y = y0; y <= y1; y++) {
      const row = y * w;
      for (let x = x0; x <= x1; x++) {
        const idx = row + x;
        if (fillMask[idx] === 0) {
          isFrontier[idx] = 0;
          continue;
        }
        const touchesKnown =
          (x > 0 && fillMask[idx - 1] === 0) ||
          (x < w - 1 && fillMask[idx + 1] === 0) ||
          (y > 0 && fillMask[idx - w] === 0) ||
          (y < h - 1 && fillMask[idx + w] === 0);

        if (touchesKnown) {
          if (!isFrontier[idx]) {
            isFrontier[idx] = 1;
            frontierList.push(idx);
          }
          computePriorityAt(x, y, idx);
        } else {
          isFrontier[idx] = 0;
        }
      }
    }
  };

  refreshRegion(0, 0, w - 1, h - 1);

  // Reusable scratch buffers for patch matching.
  const patchSide = 2 * r + 1;
  const maxPatchPix = patchSide * patchSide;
  const tOff = new Int32Array(maxPatchPix);
  const tR = new Float32Array(maxPatchPix);
  const tG = new Float32Array(maxPatchPix);
  const tB = new Float32Array(maxPatchPix);
  const tA = new Float32Array(maxPatchPix);
  const tW = new Float32Array(maxPatchPix);

  const searchRadius = clampInt(Math.max(maskW, maskH) + 32, 42, 92);
  let lastYield = performance.now();
  let steps = 0;
  const maxSteps = initialRemaining + 64;

  // Track top-3 coarse candidates for fine refinement.
  const topX = new Int32Array(3);
  const topY = new Int32Array(3);
  const topE = new Float64Array(3);

  while (remaining > 0 && steps++ < maxSteps) {
    // Compact frontierList and find highest priority boundary pixel.
    let bestIdx = -1;
    let bestPri = -1;
    let writePos = 0;
    for (let i = 0; i < frontierList.length; i++) {
      const idx = frontierList[i];
      if (!isFrontier[idx] || fillMask[idx] === 0) continue;
      frontierList[writePos++] = idx;
      const p = priority[idx];
      if (p > bestPri) {
        bestPri = p;
        bestIdx = idx;
      }
    }
    frontierList.length = writePos;
    if (bestIdx < 0) break;

    const px = bestIdx % w;
    const py = (bestIdx - px) / w;

    // Gather known pixels in target patch around (px, py).
    let knownLen = 0;
    for (let dy = -r; dy <= r; dy++) {
      const ty = py + dy;
      if (ty < 0 || ty >= h) continue;
      const row = ty * w;
      for (let dx = -r; dx <= r; dx++) {
        const tx = px + dx;
        if (tx < 0 || tx >= w) continue;
        const q = row + tx;
        if (fillMask[q] === 0) {
          const o = q * 4;
          tOff[knownLen] = dy * w + dx;
          tR[knownLen] = roiData[o];
          tG[knownLen] = roiData[o + 1];
          tB[knownLen] = roiData[o + 2];
          tA[knownLen] = roiData[o + 3];
          tW[knownLen] = origMask[q] === 0 ? 1.25 : 0.85;
          knownLen++;
        }
      }
    }

    // Determine local search window, expanding to full ROI if needed.
    let sx0 = Math.max(r, px - searchRadius);
    let sx1 = Math.min(w - 1 - r, px + searchRadius);
    let sy0 = Math.max(r, py - searchRadius);
    let sy1 = Math.min(h - 1 - r, py + searchRadius);

    const searchArea = (sx1 - sx0 + 1) * (sy1 - sy0 + 1);
    const coarseStep = searchArea > 14000 ? 3 : searchArea > 3600 ? 2 : 1;
    const distWeight = 0.02 * Math.max(1, knownLen);

    topE[0] = Infinity;
    topE[1] = Infinity;
    topE[2] = Infinity;
    topX[0] = -1;
    topX[1] = -1;
    topX[2] = -1;

    const runSearch = (xStart: number, xEnd: number, yStart: number, yEnd: number, step: number) => {
      let worstTop = topE[2];
      for (let sy = yStart; sy <= yEnd; sy += step) {
        const sRow = sy * w;
        const dyDist = sy - py;
        const dyDistSq = dyDist * dyDist;
        for (let sx = xStart; sx <= xEnd; sx += step) {
          const sCenter = sRow + sx;
          if (!validSource[sCenter]) continue;

          const dxDist = sx - px;
          let err = distWeight * (dxDist * dxDist + dyDistSq);
          if (err >= worstTop) continue;

          for (let k = 0; k < knownLen; k++) {
            const sIdx = (sCenter + tOff[k]) * 4;
            const dr = origData[sIdx] - tR[k];
            const dg = origData[sIdx + 1] - tG[k];
            const db = origData[sIdx + 2] - tB[k];
            const da = origData[sIdx + 3] - tA[k];
            err += tW[k] * (2 * dr * dr + 4 * dg * dg + 3 * db * db + 4 * da * da);
            if (err >= worstTop) break;
          }

          if (err < worstTop) {
            if (err < topE[0]) {
              topE[2] = topE[1];
              topX[2] = topX[1];
              topY[2] = topY[1];
              topE[1] = topE[0];
              topX[1] = topX[0];
              topY[1] = topY[0];
              topE[0] = err;
              topX[0] = sx;
              topY[0] = sy;
            } else if (err < topE[1]) {
              topE[2] = topE[1];
              topX[2] = topX[1];
              topY[2] = topY[1];
              topE[1] = err;
              topX[1] = sx;
              topY[1] = sy;
            } else {
              topE[2] = err;
              topX[2] = sx;
              topY[2] = sy;
            }
            worstTop = topE[2];
          }
        }
      }
    };

    runSearch(sx0, sx1, sy0, sy1, coarseStep);

    // Fallback to full ROI search if local window contained no valid source patches.
    if (topX[0] < 0) {
      sx0 = r;
      sx1 = w - 1 - r;
      sy0 = r;
      sy1 = h - 1 - r;
      runSearch(sx0, sx1, sy0, sy1, Math.max(1, coarseStep));
      if (topX[0] < 0 && coarseStep > 1) {
        runSearch(sx0, sx1, sy0, sy1, 1);
      }
    }

    if (topX[0] < 0) {
      // No valid exemplar found anywhere; finish remaining pixels harmonically.
      harmonicFill(roiData, fillMask, w, h, 40);
      break;
    }

    // Stage 2: Exact stride-1 refinement around top coarse candidates.
    let bestSx = topX[0];
    let bestSy = topY[0];
    let bestErr = topE[0];

    if (coarseStep > 1) {
      for (let c = 0; c < 3; c++) {
        const cx = topX[c];
        if (cx < 0) continue;
        const cy = topY[c];
        const rx0 = Math.max(r, cx - coarseStep);
        const rx1 = Math.min(w - 1 - r, cx + coarseStep);
        const ry0 = Math.max(r, cy - coarseStep);
        const ry1 = Math.min(h - 1 - r, cy + coarseStep);
        for (let sy = ry0; sy <= ry1; sy++) {
          const sRow = sy * w;
          const dyDist = sy - py;
          const dyDistSq = dyDist * dyDist;
          for (let sx = rx0; sx <= rx1; sx++) {
            const sCenter = sRow + sx;
            if (!validSource[sCenter]) continue;
            const dxDist = sx - px;
            let err = distWeight * (dxDist * dxDist + dyDistSq);
            if (err >= bestErr) continue;
            for (let k = 0; k < knownLen; k++) {
              const sIdx = (sCenter + tOff[k]) * 4;
              const dr = origData[sIdx] - tR[k];
              const dg = origData[sIdx + 1] - tG[k];
              const db = origData[sIdx + 2] - tB[k];
              const da = origData[sIdx + 3] - tA[k];
              err += tW[k] * (2 * dr * dr + 4 * dg * dg + 3 * db * db + 4 * da * da);
              if (err >= bestErr) break;
            }
            if (err < bestErr) {
              bestErr = err;
              bestSx = sx;
              bestSy = sy;
            }
          }
        }
      }
    }

    // Paste matched exemplar patch into unknown pixels of target patch.
    const nextConf = Math.max(0.05, patchConf[bestIdx] * 0.99);
    for (let dy = -r; dy <= r; dy++) {
      const ty = py + dy;
      if (ty < 0 || ty >= h) continue;
      const sy = bestSy + dy;
      const tRow = ty * w;
      const sRow = sy * w;
      for (let dx = -r; dx <= r; dx++) {
        const tx = px + dx;
        if (tx < 0 || tx >= w) continue;
        const dst = tRow + tx;
        if (fillMask[dst] === 1) {
          const sx = bestSx + dx;
          const so = (sRow + sx) * 4;
          const to = dst * 4;
          roiData[to] = origData[so];
          roiData[to + 1] = origData[so + 1];
          roiData[to + 2] = origData[so + 2];
          roiData[to + 3] = origData[so + 3];
          gray[dst] = 0.299 * origData[so] + 0.587 * origData[so + 1] + 0.114 * origData[so + 2];
          srcMapX[dst] = sx;
          srcMapY[dst] = sy;
          fillMask[dst] = 0;
          confidence[dst] = nextConf;
          isFrontier[dst] = 0;
          remaining--;
        }
      }
    }

    // Incrementally update frontier & priorities around the filled patch.
    refreshRegion(px - r - 2, py - r - 2, px + r + 2, py + r + 2);

    // Yield periodically to keep the browser UI responsive and report live progress.
    if ((steps & 7) === 0) {
      const now = performance.now();
      if (now - lastYield >= 12) {
        checkAborted(options.signal);
        options.onSubProgress?.(((initialRemaining - remaining) / initialRemaining) * 0.88);
        if (options.cooperative) await new Promise<void>((resolve) => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
    }
  }

  checkAborted(options.signal);
  options.onSubProgress?.(0.9);

  // Seamless edge-preserving Poisson blending to remove boundary tone steps & patch seams.
  poissonSeamBlend(roiData, origData, origMask, srcMapX, srcMapY, w, h, Math.max(maskW, maskH));
  options.onSubProgress?.(1);
}

/**
 * Downscales an ROI cleanly without leaking masked (watermark) pixel colors
 * into surrounding known pixels.
 */
function downscaleRoi(
  srcData: Uint8ClampedArray,
  srcMask: Uint8Array,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): { data: Uint8ClampedArray; mask: Uint8Array } {
  const data = new Uint8ClampedArray(dw * dh * 4);
  const mask = new Uint8Array(dw * dh);
  const scaleX = sw / dw;
  const scaleY = sh / dh;
  let knownDown = 0;

  for (let dy = 0; dy < dh; dy++) {
    const sy0 = Math.floor(dy * scaleY);
    const sy1 = Math.min(sh, Math.max(sy0 + 1, Math.ceil((dy + 1) * scaleY)));
    for (let dx = 0; dx < dw; dx++) {
      const sx0 = Math.floor(dx * scaleX);
      const sx1 = Math.min(sw, Math.max(sx0 + 1, Math.ceil((dx + 1) * scaleX)));

      let kR = 0,
        kG = 0,
        kB = 0,
        kA = 0,
        kCnt = 0;
      let mCnt = 0;

      for (let sy = sy0; sy < sy1; sy++) {
        const row = sy * sw;
        for (let sx = sx0; sx < sx1; sx++) {
          const i = row + sx;

          if (srcMask[i] > 0) {
            mCnt++;
          } else {
            const o = i * 4;
            kR += srcData[o];
            kG += srcData[o + 1];
            kB += srcData[o + 2];
            kA += srcData[o + 3];
            kCnt++;
          }
        }
      }

      const dIdx = dy * dw + dx;
      const doff = dIdx * 4;
      if (mCnt > 0) {
        mask[dIdx] = 1;
      } else {
        knownDown++;
      }
      if (kCnt > 0) {
        data[doff] = Math.round(kR / kCnt);
        data[doff + 1] = Math.round(kG / kCnt);
        data[doff + 2] = Math.round(kB / kCnt);
        data[doff + 3] = Math.round(kA / kCnt);
      }
    }
  }

  // Safety guard: if conservative dilation masked every pixel, unmask pixels with known support.
  if (knownDown === 0) {
    for (let dy = 0; dy < dh; dy++) {
      const sy0 = Math.floor(dy * scaleY);
      const sy1 = Math.min(sh, Math.max(sy0 + 1, Math.ceil((dy + 1) * scaleY)));
      for (let dx = 0; dx < dw; dx++) {
        const sx0 = Math.floor(dx * scaleX);
        const sx1 = Math.min(sw, Math.max(sx0 + 1, Math.ceil((dx + 1) * scaleX)));
        let hasKnown = false;
        for (let sy = sy0; sy < sy1 && !hasKnown; sy++) {
          const row = sy * sw;
          for (let sx = sx0; sx < sx1; sx++) {
            if (srcMask[row + sx] === 0) {
              hasKnown = true;
              break;
            }
          }
        }
        if (hasKnown) mask[dy * dw + dx] = 0;
      }
    }
  }
  return { data, mask };
}

/**
 * Bilinearly upscales an inpainted ROI back into native masked pixels,
 * followed by a two-pass inner-rim blend against original boundary pixels.
 */
function upscaleRoiInto(
  dstData: Uint8ClampedArray,
  dstMask: Uint8Array,
  dw: number,
  dh: number,
  smallData: Uint8ClampedArray,
  sw: number,
  sh: number,
) {
  const scaleX = sw / dw;
  const scaleY = sh / dh;

  for (let y = 0; y < dh; y++) {
    const fy = (y + 0.5) * scaleY - 0.5;
    const y0 = clampInt(Math.floor(fy), 0, sh - 1);
    const y1 = Math.min(sh - 1, y0 + 1);
    const wy = clampInt(Math.round((fy - y0) * 1024), 0, 1024) / 1024;
    const invWy = 1 - wy;
    const row0 = y0 * sw;
    const row1 = y1 * sw;
    const dRow = y * dw;

    for (let x = 0; x < dw; x++) {
      const dIdx = dRow + x;
      if (dstMask[dIdx] === 0) continue;

      const fx = (x + 0.5) * scaleX - 0.5;
      const x0 = clampInt(Math.floor(fx), 0, sw - 1);
      const x1 = Math.min(sw - 1, x0 + 1);
      const wx = Math.max(0, Math.min(1, fx - x0));
      const invWx = 1 - wx;

      const o00 = (row0 + x0) * 4;
      const o10 = (row0 + x1) * 4;
      const o01 = (row1 + x0) * 4;
      const o11 = (row1 + x1) * 4;

      const w00 = invWx * invWy;
      const w10 = wx * invWy;
      const w01 = invWx * wy;
      const w11 = wx * wy;

      const doff = dIdx * 4;
      dstData[doff] = clampByte(
        smallData[o00] * w00 + smallData[o10] * w10 + smallData[o01] * w01 + smallData[o11] * w11,
      );
      dstData[doff + 1] = clampByte(
        smallData[o00 + 1] * w00 +
          smallData[o10 + 1] * w10 +
          smallData[o01 + 1] * w01 +
          smallData[o11 + 1] * w11,
      );
      dstData[doff + 2] = clampByte(
        smallData[o00 + 2] * w00 +
          smallData[o10 + 2] * w10 +
          smallData[o01 + 2] * w01 +
          smallData[o11 + 2] * w11,
      );
      dstData[doff + 3] = clampByte(
        smallData[o00 + 3] * w00 +
          smallData[o10 + 3] * w10 +
          smallData[o01 + 3] * w01 +
          smallData[o11 + 3] * w11,
      );
    }
  }

  // One forward and one backward pass soften the inner seam without a
  // second full-size RGBA copy. The mask still fences every write.
  for (const step of [1, -1]) {
    for (let i = step === 1 ? 0 : dw * dh - 1; i >= 0 && i < dw * dh; i += step) {
      if (!dstMask[i]) continue;
      const x = i % dw;
      const left = x > 0 && !dstMask[i - 1];
      const right = x + 1 < dw && !dstMask[i + 1];
      const top = i >= dw && !dstMask[i - dw];
      const bottom = i + dw < dw * dh && !dstMask[i + dw];
      if (!(left || right || top || bottom)) continue;
      const weight = 3 + Number(left) + Number(right) + Number(top) + Number(bottom);
      for (let k = 0; k < 4; k++) {
        const o = 4 * i + k;
        let sum = dstData[o] * 3;
        if (left) sum += dstData[o - 4];
        if (right) sum += dstData[o + 4];
        if (top) sum += dstData[o - dw * 4];
        if (bottom) sum += dstData[o + dw * 4];
        dstData[o] = clampByte(sum / weight);
      }
    }
  }
}

// Flat backgrounds need no patch search, including pure transparent mattes.
function solidFill(data: Uint8ClampedArray, mask: Uint8Array) {
  const rgba = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  const first = mask.indexOf(0);
  if (first < 0) throw Error("full_mask");
  const color = rgba[first];
  for (let i = first + 1; i < mask.length; i++) {
    if (!mask[i] && rgba[i] !== color) return false;
  }
  for (let i = 0; i < mask.length; i++) if (mask[i]) rgba[i] = color;
  return true;
}

// Screenshots often contain simple CSS gradients. Fit a color plane to the
// unmarked pixels only. Use it only when it explains *every* known channel
// within one quantization step, so photos keep the texture-matching path.
function gradientFill(data: Uint8ClampedArray, mask: Uint8Array, width: number) {
  if (mask.length > 1_000_000) return false;
  const values = new Float64Array(3);
  const xValues = new Float64Array(3);
  const yValues = new Float64Array(3);
  let n = 0,
    xSum = 0,
    ySum = 0,
    xx = 0,
    xy = 0,
    yy = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const x = i % width,
      y = (i - x) / width;
    n++;
    xSum += x;
    ySum += y;
    xx += x * x;
    xy += x * y;
    yy += y * y;
    for (let k = 0; k < 3; k++) {
      const v = data[i * 4 + k];
      values[k] += v;
      xValues[k] += v * x;
      yValues[k] += v * y;
    }
  }
  if (n < 8) return false;
  const mx = xSum / n,
    my = ySum / n;
  xx -= xSum * mx;
  yy -= ySum * my;
  xy -= xSum * my;
  const determinant = xx * yy - xy * xy;
  if (determinant <= 0.001) return false;
  for (let k = 0; k < 3; k++) {
    const x = xValues[k] - values[k] * mx;
    const y = yValues[k] - values[k] * my;
    xValues[k] = (x * yy - y * xy) / determinant;
    yValues[k] = (y * xx - x * xy) / determinant;
    values[k] /= n;
  }
  for (const write of [false, true]) {
    for (let i = 0; i < mask.length; i++) {
      if (Boolean(mask[i]) !== write) continue;
      const x = i % width,
        y = (i - x) / width;
      for (let k = 0; k < 3; k++) {
        const predicted = values[k] + xValues[k] * (x - mx) + yValues[k] * (y - my);
        if (write) data[i * 4 + k] = clampByte(predicted);
        else if (Math.abs(data[i * 4 + k] - predicted) > 1) return false;
      }
      if (write) data[i * 4 + 3] = 255;
    }
  }
  return true;
}

export async function fill(
  region: Region,
  onProgress: (ratio: number) => void,
  cooperative = false,
  signal?: AbortSignal,
) {
  const { data, mask, width, height, spanX, spanY } = region;
  checkAborted(signal);
  if (mask.length !== width * height || data.length !== mask.length * 4) throw Error("invalid");
  if (solidFill(data, mask)) return;
  let count = 0;
  let hasAlpha = false;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) count++;
    else if (data[4 * i + 3] !== 255) hasAlpha = true;
  }
  if (!count || (!hasAlpha && gradientFill(data, mask, width))) return;
  const guided = region.guided && !hasAlpha && count <= 160000 && mask.length <= 3000000;
  // Work in premultiplied color when there is transparency. This avoids
  // interpolating transparent black into light opaque edges.
  if (hasAlpha) {
    for (let i = 0; i < mask.length; i++) {
      if (mask[i]) continue;
      const o = 4 * i;
      const alpha = data[o + 3] / 255;
      for (let k = 0; k < 3; k++) data[o + k] *= alpha;
    }
  }
  // Preserve fine detail in long narrow stamps, while capping the working
  // set on dense selections and large rectangular crops.
  const scale = Math.min(
    1,
    Math.sqrt(36000 / count),
    Math.sqrt(350000 / mask.length),
    960 / Math.max(spanX, spanY),
  );
  const options = { signal, cooperative, onSubProgress: onProgress };
  if (cooperative) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    checkAborted(signal);
  }
  if (scale < 1) {
    const sw = Math.min(width, Math.max(12, Math.round(width * scale)));
    const sh = Math.min(height, Math.max(12, Math.round(height * scale)));
    const small = downscaleRoi(data, mask, width, height, sw, sh);
    checkAborted(signal);
    await inpaintRoiCore(
      small.data,
      small.mask,
      sw,
      sh,
      Math.max(4, Math.round(spanX * scale)),
      Math.max(4, Math.round(spanY * scale)),
      options,
    );
    checkAborted(signal);
    upscaleRoiInto(data, mask, width, height, small.data, sw, sh);
  } else {
    await inpaintRoiCore(data, mask, width, height, spanX, spanY, options);
  }
  // Preserve manual brush repairs and alpha handling. Bound the extra
  // full-resolution pass on large photos, especially on the UI fallback.
  if (guided && texturedBoundary(data, mask, width, height)) {
    if (spanX > spanY * 2 && count < 44000 && mask.length < 470000) voteDetail(data, mask, width, height);
  } else if (guided) {
    refineStrokes(data, mask, width, height);
    if (region.darkBand) continueBand(data, mask, width, height);
  }
  if (hasAlpha) {
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const o = 4 * i;
      const factor = data[o + 3] ? 255 / data[o + 3] : 0;
      for (let k = 0; k < 3; k++) data[o + k] *= factor;
    }
  }
  checkAborted(signal);
}

interface Bound {
  x: number;
  y: number;
  width: number;
  height: number;
  spanX: number;
  spanY: number;
  count: number;
}

/**
 * Split on unmarked horizontal and vertical bands. Only read full-color
 * pixels around the selections. Even a very fragmented mask uses O(width)
 * working memory and a bounded number of regions.
 */
export function findRegions(mask: Uint8Array, width: number, height: number): Bound[] {
  const bands: Bound[] = [];
  const gap = 40;
  const min = new Int32Array(width).fill(height);
  const max = new Int32Array(width);
  const hits = new Int32Array(width);
  let rowStart = 0;
  let y1 = -1;

  function finishBand(nextRow: number) {
    let colStart = 0;
    let x0 = -1;
    let x1 = -1;
    let top = height;
    let bottom = -1;
    let count = 0;
    for (let x = 0; x <= width; x++) {
      if (x !== width && !hits[x]) continue;
      if (x0 >= 0 && (x === width || x - x1 > gap)) {
        const spanX = x1 - x0 + 1;
        const spanY = bottom - top + 1;
        const pad = clampInt(Math.round(Math.max(spanX, spanY) * 1.35), 48, 132);
        const left = Math.max(colStart, x0 - pad);
        const upper = Math.max(rowStart, top - pad);
        bands.push({
          x: left,
          y: upper,
          width: Math.min(x, x1 + pad + 1) - left,
          height: Math.min(nextRow, bottom + pad + 1) - upper,
          spanX,
          spanY,
          count,
        });
        colStart = x1 + 1;
        x0 = -1;
        top = height;
        bottom = -1;
        count = 0;
      }
      if (hits[x]) {
        if (x0 < 0) x0 = x;
        x1 = x;
        top = Math.min(top, min[x]);
        bottom = Math.max(bottom, max[x]);
        count += hits[x];
      }
    }
    hits.fill(0);
    min.fill(height);
    rowStart = y1 + 1;
  }

  for (let y = 0; y < height; y++) {
    const start = y * width;
    for (let x = 0; x < width; x++) {
      if (!mask[start + x]) continue;
      if (y1 >= 0 && y - y1 > gap) finishBand(y);
      y1 = y;
      if (!hits[x]) min[x] = y;
      max[x] = y;
      hits[x]++;
    }
  }
  if (y1 >= 0) finishBand(height);
  return bands;
}

export function cropMask(mask: Uint8Array, stride: number, box: Bound) {
  const local = new Uint8Array(box.width * box.height);
  for (let y = 0; y < box.height; y++) {
    const i = (box.y + y) * stride + box.x;
    local.set(mask.subarray(i, i + box.width), y * box.width);
  }
  return local;
}

/** Pure entry for the reproducible image quality fixtures. */
export async function inpaintImageDataAsync(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
) {
  if (width * height !== mask.length || rgba.length !== mask.length * 4) throw Error("invalid");
  const out = rgba.slice();
  for (const box of findRegions(mask, width, height)) {
    const data = new Uint8ClampedArray(box.width * box.height * 4);
    const local = cropMask(mask, width, box);
    for (let y = 0; y < box.height; y++) {
      const i = ((box.y + y) * width + box.x) * 4;
      data.set(rgba.subarray(i, i + box.width * 4), y * box.width * 4);
    }
    await fill({ ...box, data, mask: local }, () => {});
    for (let y = 0; y < box.height; y++) {
      const i = (box.y + y) * width + box.x;
      for (let x = 0; x < box.width; x++) {
        const p = y * box.width + x;
        if (local[p]) out.set(data.subarray(p * 4, p * 4 + 4), (i + x) * 4);
      }
    }
  }
  return out;
}

// Guide thin strokes with pairs of known pixels. Prefer short continuations
// whose colors agree along both ends. Never propagate a synthesized pixel
// into the next estimate, or read through a different masked stroke.
const axes = [
  [1, 0],
  [0, 1],
  [1, 1],
  [-1, 1],
  [2, 1],
  [-2, 1],
  [1, 2],
  [-1, 2],
];
function refineStrokes(data: Uint8ClampedArray, mask: Uint8Array, w: number, h: number) {
  // Do not average a thin coherent seam into its brighter surroundings.
  // Read from the completed patch before any directional adjustments.
  const seams = new Uint8Array(mask.length);
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const p = y * w + x;
      if (!mask[p]) continue;
      const i = p * 4 + 1;
      for (const step of [4, w * 4, (w + 1) * 4, (w - 1) * 4]) {
        const across = step === 4 ? w * 4 : step === w * 4 ? 4 : step === (w + 1) * 4 ? (w - 1) * 4 : (w + 1) * 4;
        const d = data[i] - data[i - 2 * across];
        if (Math.abs(d) < 38 || (data[i] - data[i + 2 * across]) * Math.sign(d) < 38) continue;
        if (Math.max(Math.abs(data[i - step] - data[i]), Math.abs(data[i + step] - data[i])) < Math.abs(d) * 0.7) {
          seams[p] = 1;
          break;
        }
      }
    }
  }
  function distance(i: number, j: number) {
    return (
      (Math.abs(data[i] - data[j]) + 2 * Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2])) / 4
    );
  }
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p] || seams[p]) continue;
    const x = p % w,
      y = Math.floor(p / w);
    let weight = 0,
      r = 0,
      g = 0,
      b = 0,
      best = Infinity;
    for (const [dx, dy] of axes) {
      const step = dx + w * dy;
      let a = 1,
        c = 1;
      const limit = Math.max(Math.abs(dx), dy) === 1 ? 64 : 32;
      while (a <= limit && mask[p - step * a]) a++;
      while (c <= limit && mask[p + step * c]) c++;
      if (
        a > limit ||
        c > limit ||
        a + c > limit ||
        x - dx * (a + 1) < 0 ||
        x - dx * (a + 1) >= w ||
        x + dx * (c + 1) < 0 ||
        x + dx * (c + 1) >= w ||
        y - dy * (a + 1) < 0 ||
        y + dy * (c + 1) >= h ||
        mask[p - step * (a + 1)] ||
        mask[p + step * (c + 1)]
      )
        continue;
      const left = 4 * (p - step * a),
        right = 4 * (p + step * c);
      const delta = distance(left, right);
      const err = delta + 0.65 * (distance(left, left - step * 4) + distance(right, right + step * 4));
      if (err === 0 && distance(4 * p, left) === 0) {
        weight = 0;
        break;
      }
      const span = (a + c) * Math.hypot(dx, dy);
      const cost = err + span * 0.6;
      best = Math.min(best, cost);
      const k = 1 / ((5 + cost) ** 3 * (a + c));
      weight += k * (a + c);
      r += k * (data[left] * c + data[right] * a);
      g += k * (data[left + 1] * c + data[right + 1] * a);
      b += k * (data[left + 2] * c + data[right + 2] * a);
    }
    if (!weight) continue;
    const mix = 0.95 / (1 + (best / 40) ** 2);
    const i = p * 4;
    data[i] += mix * (r / weight - data[i]);
    data[i + 1] += mix * (g / weight - data[i + 1]);
    data[i + 2] += mix * (b / weight - data[i + 2]);
  }
  limitSpikes(data, mask, w, h, seams);
}

// Restrict isolated salt-and-pepper artifacts without flattening an edge.
// Opposing gradients limit the adjustment at sharp transitions.
function limitSpikes(data: Uint8ClampedArray, mask: Uint8Array, w: number, h: number, seams: Uint8Array) {
  const row = new Uint8ClampedArray(w * 4);
  const above = data.slice(0, w * 4);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      if (!mask[p] || seams[p]) continue;
      for (let c = 0; c < 3; c++) {
        const k = 4 * p + c;
        const a = data[k - 4],
          b = data[k + 4],
          u = above[x * 4 + c],
          v = data[k + 4 * w];
        const mean = (a + b + u + v) * 0.25;
        const gap = Math.abs(a - b) + Math.abs(u - v);
        const mix = gap > 96 ? 0 : 0.65 / (1 + (gap / 36) ** 2);
        row[x * 4 + c] = data[k] + mix * (mean - data[k]);
      }
    }
    above.set(data.subarray(y * w * 4, (y + 1) * w * 4));
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      if (mask[p] && !seams[p]) for (let c = 0; c < 3; c++) data[4 * p + c] = row[x * 4 + c];
    }
  }
}

// Grain on both sides of a selection is evidence for keeping the exemplar
// texture. Sample known triplets perpendicular to the mask boundary.
function texturedBoundary(data: Uint8ClampedArray, mask: Uint8Array, w: number, h: number) {
  let samples = 0,
    grain = 0;
  for (let y = 2; y < h - 2; y++)
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      if (mask[i]) continue;
      const step = mask[i + 1] ? -1 : mask[i - 1] ? 1 : mask[i + w] ? -w : mask[i - w] ? w : 0;
      if (!step || mask[i + step] || mask[i + 2 * step]) continue;
      const k = 4 * i + 1;
      if (Math.abs(data[k] - 2 * data[k + 4 * step] + data[k + 8 * step]) > 10) grain++;
      samples++;
    }
  return samples >= 40 && grain > samples * 0.5;
}

// Track a frame or similar continuous edge across a dark horizontal
// caption. Match profiles on both sides, then interpolate along the shift.
function continueBand(data: Uint8ClampedArray, mask: Uint8Array, w: number, h: number) {
  let t = h,
    b = 0,
    l = w,
    r = 0;
  for (let i = 0; i < mask.length; i++)
    if (mask[i]) {
      const x = i % w,
        y = Math.floor(i / w);
      t = Math.min(t, y);
      b = Math.max(b, y);
      l = Math.min(l, x);
      r = Math.max(r, x);
    }
  if (t < 3 || b >= h - 3 || b - t < 7 || b - t > 128 || r - l < (b - t) * 3) return;
  const g = (x: number, y: number) => data[(y * w + x) * 4 + 1];
  const lim = Math.min(15, Math.ceil((b - t) / 4));
  for (let x = Math.max(l, lim + 10); x <= Math.min(r, w - lim - 11); x++) {
    let score = Infinity,
      shift = 0,
      range = 0;
    for (let d = -lim; d <= lim; d++) {
      let cost = d * d * 1.5,
        contrast = 0;
      for (let u = -9; u <= 9; u++) {
        const a = g(x + u, t - 1) - g(x + u - 1, t - 1),
          z = g(x + u + d, b + 1) - g(x + u + d - 1, b + 1);
        cost += Math.abs(a - z);
        contrast += Math.min(Math.abs(a), Math.abs(z));
      }
      if (cost < score) {
        score = cost;
        shift = d;
        range = contrast;
      }
    }
    const sharp = range > 95;
    if (!sharp) shift = 0;
    for (let y = t; y <= b; y++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      const f = (y - t + 1) / (b - t + 2),
        a = x - f * shift,
        z = a + shift;
      for (let c = 0; c < 3; c++) {
        const sample = (u: number, v: number) => {
          const j = (v * w + Math.floor(u)) * 4 + c;
          if (sharp) return data[j] + (data[j + 4] - data[j]) * (u - Math.floor(u));
          let sum = 0;
          for (let dx = -4; dx <= 4; dx++)
            for (let dy = 0; dy < 3; dy++) sum += data[j + 4 * (dx + (v < t ? -dy : dy) * w)];
          return sum / 27;
        };
        const value = sample(a, t - 1) * (1 - f) + sample(z, b + 1) * f;
        data[i * 4 + c] += (sharp ? 1 : 0.8) * (value - data[i * 4 + c]);
      }
    }
  }
}

// Sample only intact neighborhoods. Neighboring overlapping windows vote
// on a common displacement to avoid square seams across hair and grain.
function voteDetail(data: Uint8ClampedArray, mask: Uint8Array, w: number, h: number) {
  const stride = w + 1;
  const integral = new Int32Array(stride * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += mask[y * w + x] ? 1 : 0;
      integral[(y + 1) * stride + x + 1] = row + integral[y * stride + x + 1];
    }
  }
  const radius = 8;
  function marked(x: number, y: number) {
    const i = (y - radius) * stride + x - radius;
    return integral[i] + integral[i + 17 * stride + 17] - integral[i + 17] - integral[i + 17 * stride];
  }
  const votes = new Float32Array(w * h * 4);
  const above = new Int32Array(w);
  for (let y = radius; y < h - radius; y += 7) {
    let prev = 0;
    for (let x = radius; x < w - radius; x += 7) {
      if (!marked(x, y)) continue;
      const p = y * w + x;
      let best = Infinity,
        offset = 0;
      function probe(dx: number, dy: number) {
        const u = x + dx,
          v = y + dy;
        if (u < radius || v < radius || u >= w - radius || v >= h - radius || marked(u, v)) return;
        const d = dy * w + dx;
        let cost = (dx * dx + dy * dy) * 0.28;
        for (let j = -8; j <= 8; j += 3)
          for (let i = -8; i <= 8; i += 3) {
            const q = p + j * w + i,
              a = q * 4,
              b = (q + d) * 4;
            const delta =
              Math.abs(data[a] - data[b]) +
              Math.abs(data[a + 1] - data[b + 1]) * 2 +
              Math.abs(data[a + 2] - data[b + 2]);
            cost += delta * delta * (mask[q] ? 0.085 : 0.6);
            if (cost >= best) return;
          }
        best = cost;
        offset = d;
      }
      for (const d of [prev, above[x]])
        if (d) {
          const shift = Math.round(d / w);
          probe(d - shift * w, shift);
        }
      if (offset) best *= 0.68;
      for (let r = 14; r <= 98; r += 14)
        for (let t = -r; t < r; t += 7) {
          probe(t, -r);
          probe(r, t);
          probe(-t, r);
          probe(-r, -t);
        }
      if (!offset) continue;
      const dy = Math.round(offset / w),
        dx = offset - dy * w;
      for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) probe(dx + i, dy + j);
      above[x] = prev = offset;
      for (let j = -8; j <= 8; j++)
        for (let i = -8; i <= 8; i++) {
          const q = p + j * w + i;
          if (!mask[q]) continue;
          const weight = ((9 - Math.abs(i)) * (9 - Math.abs(j))) ** 2 / (best + 10000);
          votes[q * 4 + 3] += weight;
          for (let c = 0; c < 3; c++) votes[q * 4 + c] += weight * data[(q + offset) * 4 + c];
        }
    }
  }
  for (let i = 0; i < mask.length; i++) {
    const weight = votes[i * 4 + 3];
    if (weight) for (let c = i * 4; c < i * 4 + 3; c++) data[c] += 0.78 * (votes[c] / weight - data[c]);
  }
}
