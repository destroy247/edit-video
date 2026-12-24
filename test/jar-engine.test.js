import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  floodFillErase,
  autoRemoveOuterBackground,
  autoClearJarInterior,
  removeColorGlobal,
  applyEdgeDefringe,
  applyBrushStroke,
  computeAutoCropBounds,
} from '../public/jar-engine.js';
import { generateMaskPngBuffer } from '../lib/png-mask.js';
import { createServer } from '../server.js';

function createJarTestBuffer(w = 100, h = 100, { checkerboard = false } = {}) {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let r = 255;
      let g = 255;
      let b = 255;

      if (checkerboard) {
        const isDarkTile = ((Math.floor(x / 8) + Math.floor(y / 8)) % 2) === 1;
        r = g = b = isDarkTile ? 210 : 255;
      }

      // Jar rectangle: x in [20..79], y in [20..79], 4px dark gold rim, white interior
      const inOuter = x >= 20 && x <= 79 && y >= 20 && y <= 79;
      const inInner = x >= 25 && x <= 74 && y >= 25 && y <= 74;

      if (inOuter && !inInner) {
        // Dark brown/gold jar outline
        r = 120;
        g = 80;
        b = 30;
      } else if (inInner) {
        // Opaque white AI interior
        r = 250;
        g = 250;
        b = 250;
      }

      // Small 3x3 white specular highlight on top-left rim (21..23, 21..23) -> should be preserved!
      if (x >= 21 && x <= 23 && y >= 21 && y <= 23) {
        r = 255;
        g = 255;
        b = 255;
      }

      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = b;
      buf[i + 3] = 255;
    }
  }
  return buf;
}

const alphaAt = (buf, w, x, y) => buf[(y * w + x) * 4 + 3];

test('Unit 1: autoRemoveOuterBackground + autoClearJarInterior removes outer bg and clears jar interior while keeping rim and tiny highlight', () => {
  const w = 100;
  const h = 100;
  const orig = createJarTestBuffer(w, h, { checkerboard: false });
  const work = new Uint8ClampedArray(orig);

  autoRemoveOuterBackground(orig, work, w, h, { tolerance: 32, feather: 10 });
  assert.equal(alphaAt(work, w, 5, 5), 0, 'Outer background should be transparent');
  assert.equal(alphaAt(work, w, 20, 50), 255, 'Jar rim should remain opaque');
  assert.equal(alphaAt(work, w, 50, 50), 255, 'Interior still opaque before interior clear');

  const res = autoClearJarInterior(orig, work, w, h, {
    targetAlpha: 0,
    lumaThreshold: 190,
    maxSaturation: 40,
    feather: 8,
  });
  assert.ok(res.regionsCleared >= 1);
  assert.equal(alphaAt(work, w, 50, 50), 0, 'Jar interior should be cleared');
  assert.equal(alphaAt(work, w, 20, 50), 255, 'Jar rim should stay opaque');
  assert.equal(alphaAt(work, w, 22, 22), 255, 'Small rim specular highlight should stay preserved');

  // Glass tint mode (targetAlpha = 40)
  const workGlass = new Uint8ClampedArray(orig);
  autoRemoveOuterBackground(orig, workGlass, w, h, { tolerance: 32, feather: 10 });
  autoClearJarInterior(orig, workGlass, w, h, { targetAlpha: 40 });
  assert.equal(alphaAt(workGlass, w, 50, 50), 40, 'Jar interior should hold 40/255 glass tint');
});

test('Unit 2: Fake AI checkerboard removal and floodFillErase contiguous vs global', () => {
  const w = 100;
  const h = 100;
  const orig = createJarTestBuffer(w, h, { checkerboard: true });
  const work = new Uint8ClampedArray(orig);

  autoRemoveOuterBackground(orig, work, w, h, {
    tolerance: 32,
    feather: 10,
    includeCheckerboard: true,
  });
  // Both white and gray checkerboard tiles outside should be removed
  assert.equal(alphaAt(work, w, 2, 2), 0);
  assert.equal(alphaAt(work, w, 10, 2), 0);
  assert.equal(alphaAt(work, w, 20, 50), 255);

  // Contiguous wand click inside jar clears only inside, not anything outside if work was fresh
  const work2 = new Uint8ClampedArray(orig);
  floodFillErase(orig, work2, w, h, 50, 50, {
    tolerance: 25,
    feather: 8,
    contiguous: true,
  });
  assert.equal(alphaAt(work2, w, 50, 50), 0);
  assert.equal(alphaAt(work2, w, 2, 2), 255, 'Contiguous fill inside should not leak outside rim');

  // Global white removal clears both outside white and inside white
  const work3 = new Uint8ClampedArray(orig);
  removeColorGlobal(orig, work3, w, h, { mode: 'white', tolerance: 30, feather: 5 });
  assert.equal(alphaAt(work3, w, 50, 50), 0);
  assert.equal(alphaAt(work3, w, 2, 2), 0);
  assert.equal(alphaAt(work3, w, 20, 50), 255);
});

test('Unit 3: applyBrushStroke (erase & restore), applyEdgeDefringe, and computeAutoCropBounds', () => {
  const w = 60;
  const h = 60;
  const orig = createJarTestBuffer(w, h);
  const work = new Uint8ClampedArray(orig);

  // Brush erase over center (hard)
  applyBrushStroke(orig, work, w, h, 30, 30, 35, 30, { mode: 'erase', radius: 6, softness: 0 });
  assert.equal(alphaAt(work, w, 32, 30), 0);

  // Brush restore brings it back (hard)
  applyBrushStroke(orig, work, w, h, 30, 30, 35, 30, { mode: 'restore', radius: 6, softness: 0 });
  assert.equal(alphaAt(work, w, 32, 30), 255);

  // Soft brush erase (default UI softness = 0.35)
  applyBrushStroke(orig, work, w, h, 30, 30, 30, 30, { mode: 'erase', radius: 10, softness: 0.35 });
  assert.equal(alphaAt(work, w, 30, 30), 0, 'Soft brush center should erase to 0');
  const edgeA = alphaAt(work, w, 38, 30); // normD = 0.8 -> inside feather [0.65..1.0]
  assert.ok(edgeA > 0 && edgeA < 255, `Expected feathered edge alpha between 1 and 254, got ${edgeA}`);

  // Soft brush restore (softness = 1.0)
  applyBrushStroke(orig, work, w, h, 30, 30, 30, 30, { mode: 'restore', radius: 10, softness: 1.0 });
  assert.equal(alphaAt(work, w, 30, 30), 255, 'Soft brush center should restore to 255');

  // Auto-crop after clearing outer bg on 100x100 jar
  const orig100 = createJarTestBuffer(100, 100);
  const work100 = new Uint8ClampedArray(orig100);
  autoRemoveOuterBackground(orig100, work100, 100, 100, { tolerance: 30, feather: 0 });
  const bounds = computeAutoCropBounds(work100, 100, 100, 5, 8);
  assert.equal(bounds.empty, false);
  assert.equal(bounds.x, 15);
  assert.equal(bounds.y, 15);
  assert.equal(bounds.width, 70);
  assert.equal(bounds.height, 70);

  // Edge defringe shrinks 1px halo
  const beforeEdge = alphaAt(work100, 100, 20, 50);
  applyEdgeDefringe(work100, 100, 100, { erodePx: 1, decontaminate: true });
  assert.ok(alphaAt(work100, 100, 20, 50) < beforeEdge);
});

test('Integration 4: Save PNG via /api/save-image, filter /api/outputs?kind=image, and download /api/output/:filename', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ves-jar-'));
  const tempDir = path.join(workDir, 'temp');
  const outputDir = path.join(workDir, 'output');
  const { server, cleanup } = createServer({ tempDir, outputDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Invalid non-PNG rejected
    const badRes = await fetch(`${baseUrl}/api/save-image?filename=bad.png`, {
      method: 'POST',
      body: Buffer.from('not-a-png'),
    });
    assert.equal(badRes.status, 400);

    // Valid PNG save
    const pngBuf = generateMaskPngBuffer(32, 32, { fadeMode: 'none', opacity: 100 });
    const saveRes = await fetch(`${baseUrl}/api/save-image?filename=hu-qua-test.png`, {
      method: 'POST',
      body: pngBuf,
    });
    assert.equal(saveRes.status, 200);
    const saved = await saveRes.json();
    assert.equal(saved.filename, 'hu-qua-test.png');
    assert.equal(saved.size, pngBuf.length);

    // Filtered listing for images
    const listImgRes = await fetch(`${baseUrl}/api/outputs?kind=image`);
    assert.equal(listImgRes.status, 200);
    const listImg = await listImgRes.json();
    assert.equal(listImg.files.length, 1);
    assert.equal(listImg.files[0].kind, 'image');
    assert.equal(listImg.files[0].filename, 'hu-qua-test.png');

    // Filtered listing for videos should exclude PNG
    const listVidRes = await fetch(`${baseUrl}/api/outputs?kind=video`);
    const listVid = await listVidRes.json();
    assert.equal(listVid.files.length, 0);

    // Download saved PNG
    const dlRes = await fetch(`${baseUrl}${saved.url}`);
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.headers.get('content-type'), 'image/png');
    const dlBuf = Buffer.from(await dlRes.arrayBuffer());
    assert.deepEqual(dlBuf, pngBuf);
  } finally {
    cleanup();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});
