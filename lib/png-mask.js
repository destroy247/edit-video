import zlib from 'node:zlib';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0, edge1, x) {
  if (edge1 <= edge0) {
    return x >= edge0 ? 1 : 0;
  }
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Compute normalized [0..1] alpha value at normalized canvas coordinates (nx, ny).
 * Keep 1:1 identical with the WebGL2 fragment shader in public/webgl-renderer.js.
 * ny = 0 is top, ny = 1 is bottom.
 */
export function computeMaskAlpha(nx, ny, maskConfig = {}) {
  const fadeMode = maskConfig.fadeMode ?? 'top';
  const fadeStart = Number(maskConfig.fadeStart ?? 43);
  const fadeBottom = Number(maskConfig.fadeBottom ?? 15);
  const fadeFeather = Number(maskConfig.fadeFeather ?? 21);
  const opacity = Number(maskConfig.opacity ?? 100);

  let m = 1;
  if (fadeMode === 'top') {
    const cut = clamp(fadeStart / 100, 0, 1);
    const feather = clamp(fadeFeather / 100, 0, 1);
    m = smoothstep(cut, Math.min(1, cut + feather), ny);
  } else if (fadeMode === 'bottom') {
    const cut = clamp(fadeStart / 100, 0, 1);
    const feather = clamp(fadeFeather / 100, 0, 1);
    m = smoothstep(cut, Math.min(1, cut + feather), 1 - ny);
  } else if (fadeMode === 'top-bottom') {
    const cutTop = clamp(fadeStart / 100, 0, 1);
    const cutBot = clamp(fadeBottom / 100, 0, 1);
    const feather = clamp(fadeFeather / 100, 0, 1);
    const mTop = smoothstep(cutTop, Math.min(1, cutTop + feather), ny);
    const mBot = smoothstep(cutBot, Math.min(1, cutBot + feather), 1 - ny);
    m = mTop * mBot;
  } else if (fadeMode === 'vignette') {
    const inset = clamp(fadeStart / 100, 0, 1) * 0.45;
    const feather = clamp(fadeFeather / 100, 0, 1) * 0.5;
    const mx =
      smoothstep(inset, inset + feather, nx) *
      smoothstep(inset, inset + feather, 1 - nx);
    const my =
      smoothstep(inset, inset + feather, ny) *
      smoothstep(inset, inset + feather, 1 - ny);
    m = mx * my;
  } else {
    // 'none'
    m = 1;
  }

  const opacityFactor = clamp(opacity / 100, 0, 1);
  return clamp(m * opacityFactor, 0, 1);
}

// Precompute CRC32 lookup table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = data.length;
  const chunk = Buffer.allocUnsafe(12 + len);
  chunk.writeUInt32BE(len, 0);
  chunk.write(type, 4, 4, 'ascii');
  if (len > 0) {
    data.copy(chunk, 8);
  }
  const crc = crc32(chunk.subarray(4, 8 + len));
  chunk.writeUInt32BE(crc, 8 + len);
  return chunk;
}

/**
 * Generates an 8-bit grayscale PNG buffer (colorType=0, bitDepth=8)
 * representing the gradient + opacity mask at (width x height).
 */
export function generateMaskPngBuffer(width, height, maskConfig = {}) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const fadeMode = maskConfig.fadeMode ?? 'top';

  const stride = w + 1; // 1 filter byte per scanline
  const raw = Buffer.allocUnsafe(stride * h);

  if (fadeMode === 'vignette') {
    for (let y = 0; y < h; y++) {
      const ny = h > 1 ? y / (h - 1) : 0;
      const rowOffset = y * stride;
      raw[rowOffset] = 0; // filter type 0 (None)
      for (let x = 0; x < w; x++) {
        const nx = w > 1 ? x / (w - 1) : 0;
        const a = computeMaskAlpha(nx, ny, maskConfig);
        raw[rowOffset + 1 + x] = Math.round(a * 255);
      }
    }
  } else {
    // Horizontal uniformity for top, bottom, top-bottom, none -> fast row fill
    for (let y = 0; y < h; y++) {
      const ny = h > 1 ? y / (h - 1) : 0;
      const a = computeMaskAlpha(0.5, ny, maskConfig);
      const byteVal = Math.round(a * 255);
      const rowOffset = y * stride;
      raw[rowOffset] = 0;
      raw.fill(byteVal, rowOffset + 1, rowOffset + 1 + w);
    }
  }

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // color type: grayscale
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const compressed = zlib.deflateSync(raw, { level: 6 });

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}
