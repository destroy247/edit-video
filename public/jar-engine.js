function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0, edge1, x) {
  if (edge1 <= edge0) return x >= edge0 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function rgbDist(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db) / 1.7320508;
}

function getLuma(r, g, b) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function getSat(r, g, b) {
  return Math.max(r, g, b) - Math.min(r, g, b);
}

function computeMatchDist(r, g, b, seedR, seedG, seedB, tolerance, includeCheckerboard, seedIsChecker) {
  const d = rgbDist(r, g, b, seedR, seedG, seedB);
  if (includeCheckerboard && seedIsChecker) {
    const luma = getLuma(r, g, b);
    const sat = getSat(r, g, b);
    const maxAllowedSat = Math.max(28, tolerance * 0.65);
    if (sat <= maxAllowedSat) {
      if (luma >= 175) {
        return 0;
      }
      if (luma >= 150) {
        return Math.min(d, (175 - luma) * 1.4);
      }
    }
  }
  return d;
}

function applyAlphaAt(workData, idx4, dist, tolerance, feather, targetAlpha) {
  const curA = workData[idx4 + 3];
  if (curA <= targetAlpha) return false;
  let newA = curA;
  if (dist <= tolerance) {
    newA = targetAlpha;
  } else if (feather > 0 && dist < tolerance + feather) {
    const t = (dist - tolerance) / feather;
    newA = Math.round(targetAlpha + t * (curA - targetAlpha));
  } else {
    return false;
  }
  if (newA < curA) {
    workData[idx4 + 3] = newA;
    return true;
  }
  return false;
}

export function floodFillErase(origData, workData, width, height, startX, startY, opts = {}) {
  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sx >= width || sy < 0 || sy >= height) return { changedPixels: 0 };

  const tolerance = clamp(Number(opts.tolerance ?? 32), 1, 200);
  const feather = clamp(Number(opts.feather ?? 14), 0, 100);
  const targetAlpha = clamp(Math.round(Number(opts.targetAlpha ?? 0)), 0, 255);
  const contiguous = opts.contiguous !== false;
  const includeCheckerboard = Boolean(opts.includeCheckerboard);

  const startIdx4 = (sy * width + sx) * 4;
  const seedR = opts.seedColor ? opts.seedColor[0] : origData[startIdx4];
  const seedG = opts.seedColor ? opts.seedColor[1] : origData[startIdx4 + 1];
  const seedB = opts.seedColor ? opts.seedColor[2] : origData[startIdx4 + 2];

  const seedIsChecker = getLuma(seedR, seedG, seedB) >= 160 && getSat(seedR, seedG, seedB) <= 28;
  let changedPixels = 0;

  if (!contiguous) {
    const total = width * height;
    for (let p = 0; p < total; p++) {
      const i4 = p * 4;
      if (workData[i4 + 3] <= targetAlpha) continue;
      const dist = computeMatchDist(
        origData[i4],
        origData[i4 + 1],
        origData[i4 + 2],
        seedR,
        seedG,
        seedB,
        tolerance,
        includeCheckerboard,
        seedIsChecker
      );
      if (applyAlphaAt(workData, i4, dist, tolerance, feather, targetAlpha)) {
        changedPixels++;
      }
    }
    return { changedPixels };
  }

  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const expandLimit = tolerance + feather * 0.65;

  const startPos = sy * width + sx;
  const startDist = computeMatchDist(
    origData[startIdx4],
    origData[startIdx4 + 1],
    origData[startIdx4 + 2],
    seedR,
    seedG,
    seedB,
    tolerance,
    includeCheckerboard,
    seedIsChecker
  );
  if (startDist > expandLimit) return { changedPixels: 0 };

  let head = 0;
  let tail = 0;
  visited[startPos] = 1;
  queue[tail++] = startPos;

  while (head < tail) {
    const pos = queue[head++];
    const i4 = pos * 4;
    const dist = computeMatchDist(
      origData[i4],
      origData[i4 + 1],
      origData[i4 + 2],
      seedR,
      seedG,
      seedB,
      tolerance,
      includeCheckerboard,
      seedIsChecker
    );
    if (applyAlphaAt(workData, i4, dist, tolerance, feather, targetAlpha)) {
      changedPixels++;
    }

    if (dist > expandLimit) continue;

    const x = pos % width;
    const y = (pos - x) / width;

    const neighbors = [
      x > 0 ? pos - 1 : -1,
      x + 1 < width ? pos + 1 : -1,
      y > 0 ? pos - width : -1,
      y + 1 < height ? pos + width : -1,
    ];

    for (let k = 0; k < 4; k++) {
      const nPos = neighbors[k];
      if (nPos < 0 || visited[nPos]) continue;
      visited[nPos] = 1;
      const n4 = nPos * 4;
      const nDist = computeMatchDist(
        origData[n4],
        origData[n4 + 1],
        origData[n4 + 2],
        seedR,
        seedG,
        seedB,
        tolerance,
        includeCheckerboard,
        seedIsChecker
      );
      if (nDist <= tolerance + feather) {
        queue[tail++] = nPos;
      }
    }
  }

  return { changedPixels };
}

export function autoRemoveOuterBackground(origData, workData, width, height, opts = {}) {
  if (width <= 0 || height <= 0) return { changedPixels: 0 };
  const tolerance = clamp(Number(opts.tolerance ?? 32), 1, 200);
  const feather = clamp(Number(opts.feather ?? 14), 0, 100);
  const includeCheckerboard = opts.includeCheckerboard !== false;

  // Find dominant color along outer 4 edges
  const buckets = new Map();
  let neutralLightCount = 0;
  let borderTotal = 0;

  const inspectBorder = (x, y) => {
    const i4 = (y * width + x) * 4;
    if (origData[i4 + 3] < 20) return;
    const r = origData[i4];
    const g = origData[i4 + 1];
    const b = origData[i4 + 2];
    borderTotal++;
    if (getLuma(r, g, b) >= 170 && getSat(r, g, b) <= 28) {
      neutralLightCount++;
    }
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    let entry = buckets.get(key);
    if (!entry) {
      entry = { count: 0, sumR: 0, sumG: 0, sumB: 0 };
      buckets.set(key, entry);
    }
    entry.count++;
    entry.sumR += r;
    entry.sumG += g;
    entry.sumB += b;
  };

  for (let x = 0; x < width; x++) {
    inspectBorder(x, 0);
    if (height > 1) inspectBorder(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    inspectBorder(0, y);
    if (width > 1) inspectBorder(width - 1, y);
  }

  if (borderTotal === 0) return { changedPixels: 0 };

  let best = null;
  for (const entry of buckets.values()) {
    if (!best || entry.count > best.count) best = entry;
  }
  const domR = Math.round(best.sumR / best.count);
  const domG = Math.round(best.sumG / best.count);
  const domB = Math.round(best.sumB / best.count);
  const borderIsCheckerOrLight =
    includeCheckerboard &&
    (neutralLightCount / borderTotal >= 0.45 ||
      (getLuma(domR, domG, domB) >= 165 && getSat(domR, domG, domB) <= 28));

  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  const expandLimit = tolerance + feather * 0.65;

  const seedBorder = (x, y) => {
    const pos = y * width + x;
    if (visited[pos]) return;
    const i4 = pos * 4;
    if (origData[i4 + 3] < 10) {
      visited[pos] = 1;
      queue[tail++] = pos;
      return;
    }
    const dist = computeMatchDist(
      origData[i4],
      origData[i4 + 1],
      origData[i4 + 2],
      domR,
      domG,
      domB,
      tolerance,
      includeCheckerboard,
      borderIsCheckerOrLight
    );
    if (dist <= tolerance + feather) {
      visited[pos] = 1;
      queue[tail++] = pos;
    }
  };

  for (let x = 0; x < width; x++) {
    seedBorder(x, 0);
    if (height > 1) seedBorder(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    seedBorder(0, y);
    if (width > 1) seedBorder(width - 1, y);
  }

  let changedPixels = 0;
  while (head < tail) {
    const pos = queue[head++];
    const i4 = pos * 4;
    const dist =
      origData[i4 + 3] < 10
        ? 0
        : computeMatchDist(
            origData[i4],
            origData[i4 + 1],
            origData[i4 + 2],
            domR,
            domG,
            domB,
            tolerance,
            includeCheckerboard,
            borderIsCheckerOrLight
          );

    if (applyAlphaAt(workData, i4, dist, tolerance, feather, 0)) {
      changedPixels++;
    }

    if (dist > expandLimit) continue;

    const x = pos % width;
    const y = (pos - x) / width;
    const neighbors = [
      x > 0 ? pos - 1 : -1,
      x + 1 < width ? pos + 1 : -1,
      y > 0 ? pos - width : -1,
      y + 1 < height ? pos + width : -1,
    ];

    for (let k = 0; k < 4; k++) {
      const nPos = neighbors[k];
      if (nPos < 0 || visited[nPos]) continue;
      visited[nPos] = 1;
      const n4 = nPos * 4;
      const nDist =
        origData[n4 + 3] < 10
          ? 0
          : computeMatchDist(
              origData[n4],
              origData[n4 + 1],
              origData[n4 + 2],
              domR,
              domG,
              domB,
              tolerance,
              includeCheckerboard,
              borderIsCheckerOrLight
            );
      if (nDist <= tolerance + feather) {
        queue[tail++] = nPos;
      }
    }
  }

  return { changedPixels, seedColor: [domR, domG, domB] };
}

export function autoClearJarInterior(origData, workData, width, height, opts = {}) {
  const targetAlpha = clamp(Math.round(Number(opts.targetAlpha ?? 0)), 0, 255);
  const lumaThreshold = clamp(Number(opts.lumaThreshold ?? 185), 80, 250);
  const maxSaturation = clamp(Number(opts.maxSaturation ?? 45), 5, 120);
  const feather = clamp(Number(opts.feather ?? 14), 0, 80);
  const minAreaRatio = clamp(Number(opts.minAreaRatio ?? 0.015), 0.001, 0.5);

  // Bounding box of currently opaque pixels
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i4 = (y * width + x) * 4;
      if (workData[i4 + 3] > 20) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    return { clearedPixels: 0, regionsCleared: 0 };
  }

  const bboxArea = (maxX - minX + 1) * (maxY - minY + 1);
  const minPixels = Math.max(40, Math.floor(bboxArea * minAreaRatio));
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);

  const isInteriorCandidate = (pos) => {
    const i4 = pos * 4;
    if (workData[i4 + 3] <= 20) return false;
    const r = origData[i4];
    const g = origData[i4 + 1];
    const b = origData[i4 + 2];
    return getLuma(r, g, b) >= lumaThreshold && getSat(r, g, b) <= maxSaturation;
  };

  let clearedPixels = 0;
  let regionsCleared = 0;

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const startPos = y * width + x;
      if (visited[startPos] || !isInteriorCandidate(startPos)) continue;

      let head = 0;
      let tail = 0;
      let touchesEdge = false;
      visited[startPos] = 1;
      queue[tail++] = startPos;

      while (head < tail) {
        const pos = queue[head++];
        const px = pos % width;
        const py = (pos - px) / width;
        if (px === 0 || px === width - 1 || py === 0 || py === height - 1) {
          touchesEdge = true;
        }

        const neighbors = [
          px > 0 ? pos - 1 : -1,
          px + 1 < width ? pos + 1 : -1,
          py > 0 ? pos - width : -1,
          py + 1 < height ? pos + width : -1,
        ];
        for (let k = 0; k < 4; k++) {
          const nPos = neighbors[k];
          if (nPos < 0 || visited[nPos]) continue;
          if (isInteriorCandidate(nPos)) {
            visited[nPos] = 1;
            queue[tail++] = nPos;
          }
        }
      }

      if (touchesEdge || tail < minPixels) continue;

      regionsCleared++;
      const compSet = new Uint8Array(total);
      for (let i = 0; i < tail; i++) {
        const pos = queue[i];
        compSet[pos] = 1;
        const i4 = pos * 4;
        if (workData[i4 + 3] > targetAlpha) {
          workData[i4 + 3] = targetAlpha;
          clearedPixels++;
        }
      }

      // Smooth 1-ring feather along the immediate inner contour
      if (feather > 0) {
        const featherBand = feather * 2.2;
        for (let i = 0; i < tail; i++) {
          const pos = queue[i];
          const px = pos % width;
          const py = (pos - px) / width;
          const neighbors = [
            px > 0 ? pos - 1 : -1,
            px + 1 < width ? pos + 1 : -1,
            py > 0 ? pos - width : -1,
            py + 1 < height ? pos + width : -1,
          ];
          for (let k = 0; k < 4; k++) {
            const nPos = neighbors[k];
            if (nPos < 0 || compSet[nPos]) continue;
            const n4 = nPos * 4;
            const curA = workData[n4 + 3];
            if (curA <= targetAlpha) continue;
            const r = origData[n4];
            const g = origData[n4 + 1];
            const b = origData[n4 + 2];
            const luma = getLuma(r, g, b);
            const sat = getSat(r, g, b);
            if (sat <= maxSaturation + 20 && luma >= lumaThreshold - featherBand) {
              const t = clamp((lumaThreshold - luma) / featherBand, 0, 1);
              const newA = Math.round(targetAlpha + t * (curA - targetAlpha));
              if (newA < curA) {
                workData[n4 + 3] = newA;
                clearedPixels++;
              }
            }
          }
        }
      }
    }
  }

  return { clearedPixels, regionsCleared };
}

export function removeColorGlobal(origData, workData, width, height, opts = {}) {
  const mode = opts.mode || 'white';
  const tolerance = clamp(Number(opts.tolerance ?? 32), 1, 200);
  const feather = clamp(Number(opts.feather ?? 14), 0, 100);
  const targetAlpha = clamp(Math.round(Number(opts.targetAlpha ?? 0)), 0, 255);

  if (mode === 'color') {
    return floodFillErase(origData, workData, width, height, 0, 0, {
      ...opts,
      contiguous: false,
    });
  }

  let changedPixels = 0;
  const total = width * height;
  for (let p = 0; p < total; p++) {
    const i4 = p * 4;
    const curA = workData[i4 + 3];
    if (curA <= targetAlpha) continue;
    const r = origData[i4];
    const g = origData[i4 + 1];
    const b = origData[i4 + 2];
    const luma = getLuma(r, g, b);
    const sat = getSat(r, g, b);

    let dist = 255;
    if (mode === 'white') {
      if (sat <= Math.max(35, tolerance * 0.9)) {
        dist = 255 - luma;
      }
    } else if (mode === 'black') {
      if (sat <= Math.max(40, tolerance)) {
        dist = luma;
      }
    }

    if (applyAlphaAt(workData, i4, dist, tolerance, feather, targetAlpha)) {
      changedPixels++;
    }
  }
  return { changedPixels };
}

export function applyEdgeDefringe(workData, width, height, opts = {}) {
  const erodePx = clamp(Math.round(Number(opts.erodePx ?? 1)), 0, 5);
  const decontaminate = opts.decontaminate !== false;
  const total = width * height;

  for (let pass = 0; pass < erodePx; pass++) {
    const alphaCopy = new Uint8Array(total);
    for (let p = 0; p < total; p++) alphaCopy[p] = workData[p * 4 + 3];

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const pos = y * width + x;
        const a = alphaCopy[pos];
        if (a === 0) continue;

        let minN = a;
        if (x > 0 && alphaCopy[pos - 1] < minN) minN = alphaCopy[pos - 1];
        if (x + 1 < width && alphaCopy[pos + 1] < minN) minN = alphaCopy[pos + 1];
        if (y > 0 && alphaCopy[pos - width] < minN) minN = alphaCopy[pos - width];
        if (y + 1 < height && alphaCopy[pos + width] < minN) minN = alphaCopy[pos + width];

        if (minN < a) {
          workData[pos * 4 + 3] = Math.round(minN * 0.7 + a * 0.3);
        }
      }
    }
  }

  if (decontaminate) {
    const srcCopy = new Uint8ClampedArray(workData);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i4 = (y * width + x) * 4;
        const a = srcCopy[i4 + 3];
        if (a === 0 || a >= 245) continue;

        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let count = 0;
        for (let dy = -2; dy <= 2; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -2; dx <= 2; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const n4 = (ny * width + nx) * 4;
            if (srcCopy[n4 + 3] >= 245) {
              sumR += srcCopy[n4];
              sumG += srcCopy[n4 + 1];
              sumB += srcCopy[n4 + 2];
              count++;
            }
          }
        }
        if (count > 0) {
          const cleanR = sumR / count;
          const cleanG = sumG / count;
          const cleanB = sumB / count;
          const blend = 0.85;
          workData[i4] = Math.round(srcCopy[i4] * (1 - blend) + cleanR * blend);
          workData[i4 + 1] = Math.round(srcCopy[i4 + 1] * (1 - blend) + cleanG * blend);
          workData[i4 + 2] = Math.round(srcCopy[i4 + 2] * (1 - blend) + cleanB * blend);
        }
      }
    }
  }
}

export function applyBrushStroke(origData, workData, width, height, x0, y0, x1, y1, opts = {}) {
  const mode = opts.mode === 'restore' ? 'restore' : 'erase';
  const radius = clamp(Number(opts.radius ?? 24), 1, 300);
  const softness = clamp(Number(opts.softness ?? 0.35), 0, 1);
  const targetAlpha = clamp(Math.round(Number(opts.targetAlpha ?? 0)), 0, 255);

  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  const stepDist = Math.max(1, radius * 0.25);
  const steps = Math.max(1, Math.ceil(dist / stepDist));
  const rCeil = Math.ceil(radius);

  for (let s = 0; s <= steps; s++) {
    const t = steps === 0 ? 0 : s / steps;
    const cx = x0 + dx * t;
    const cy = y0 + dy * t;

    const minX = Math.max(0, Math.floor(cx - rCeil));
    const maxX = Math.min(width - 1, Math.ceil(cx + rCeil));
    const minY = Math.max(0, Math.floor(cy - rCeil));
    const maxY = Math.min(height - 1, Math.ceil(cy + rCeil));

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d > radius) continue;
        const normD = d / radius;
        const w = softness > 0.01 ? 1 - smoothstep(1 - softness, 1, normD) : 1;
        if (w <= 0) continue;

        const i4 = (y * width + x) * 4;
        if (mode === 'erase') {
          const curA = workData[i4 + 3];
          if (curA <= targetAlpha) continue;
          const nextA = Math.round(curA + (targetAlpha - curA) * w);
          workData[i4 + 3] = Math.min(curA, Math.max(targetAlpha, nextA));
        } else {
          workData[i4] = Math.round(workData[i4] + (origData[i4] - workData[i4]) * w);
          workData[i4 + 1] = Math.round(workData[i4 + 1] + (origData[i4 + 1] - workData[i4 + 1]) * w);
          workData[i4 + 2] = Math.round(workData[i4 + 2] + (origData[i4 + 2] - workData[i4 + 2]) * w);
          workData[i4 + 3] = Math.round(workData[i4 + 3] + (origData[i4 + 3] - workData[i4 + 3]) * w);
        }
      }
    }
  }
}

export function computeAutoCropBounds(workData, width, height, padding = 10, alphaThreshold = 8) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = workData[(y * width + x) * 4 + 3];
      if (a > alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { x: 0, y: 0, width, height, empty: true };
  }

  const pad = Math.max(0, Math.round(padding));
  const x = Math.max(0, minX - pad);
  const y = Math.max(0, minY - pad);
  const right = Math.min(width, maxX + 1 + pad);
  const bottom = Math.min(height, maxY + 1 + pad);
  return {
    x,
    y,
    width: Math.max(1, right - x),
    height: Math.max(1, bottom - y),
    empty: false,
  };
}
