import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { computeMaskAlpha, generateMaskPngBuffer } from '../lib/png-mask.js';
import { buildExportArgs, probeVideo, resolveBinaries } from '../lib/ffmpeg-builder.js';
import { createServer } from '../server.js';

function runExec(bin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true });
    const stdout = [];
    const stderr = [];
    child.stdout.on('data', (d) => stdout.push(d));
    child.stderr.on('data', (d) => stderr.push(d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve({
          stdout: Buffer.concat(stdout).toString('utf8'),
          stderr: Buffer.concat(stderr).toString('utf8'),
        });
      } else {
        reject(new Error(`${path.basename(bin)} failed (${code}): ${Buffer.concat(stderr).toString('utf8')}`));
      }
    });
  });
}

test('Unit 1: png-mask.js computes exact smoothstep alpha and valid PNG', async () => {
  const xuanMaCfg = { fadeMode: 'top', fadeStart: 43, fadeFeather: 21, opacity: 100 };
  assert.equal(computeMaskAlpha(0.5, 0.0, xuanMaCfg), 0);
  assert.equal(computeMaskAlpha(0.5, 0.43, xuanMaCfg), 0);
  const mid = computeMaskAlpha(0.5, 0.535, xuanMaCfg);
  assert.ok(Math.abs(mid - 0.5) < 0.01, `Expected ~0.5 at midpoint, got ${mid}`);
  assert.equal(computeMaskAlpha(0.5, 0.70, xuanMaCfg), 1);

  const halfOpacity = computeMaskAlpha(0.5, 0.70, { ...xuanMaCfg, opacity: 50 });
  assert.equal(halfOpacity, 0.5);

  assert.equal(computeMaskAlpha(0.5, 0.95, { fadeMode: 'bottom', fadeStart: 20, fadeFeather: 20, opacity: 100 }), 0);
  assert.equal(computeMaskAlpha(0.5, 0.1, { fadeMode: 'bottom', fadeStart: 20, fadeFeather: 20, opacity: 100 }), 1);
  assert.equal(computeMaskAlpha(0.5, 0.5, { fadeMode: 'top-bottom', fadeStart: 20, fadeBottom: 20, fadeFeather: 15, opacity: 100 }), 1);
  assert.equal(computeMaskAlpha(0.0, 0.5, { fadeMode: 'vignette', fadeStart: 20, fadeFeather: 20, opacity: 100 }), 0);
  assert.equal(computeMaskAlpha(0.5, 0.5, { fadeMode: 'vignette', fadeStart: 20, fadeFeather: 20, opacity: 100 }), 1);
  assert.equal(computeMaskAlpha(0.1, 0.1, { fadeMode: 'none', opacity: 100 }), 1);

  const png = generateMaskPngBuffer(72, 128, xuanMaCfg);
  assert.deepEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  assert.equal(png.toString('ascii', 12, 16), 'IHDR');
  assert.equal(png.readUInt32BE(16), 72);
  assert.equal(png.readUInt32BE(20), 128);

  // Verify FFmpeg decodes our generated grayscale PNG cleanly
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ves-mask-'));
  try {
    const pngPath = path.join(tmpDir, 'mask.png');
    const rawPath = path.join(tmpDir, 'mask.raw');
    fs.writeFileSync(pngPath, png);
    const { ffmpeg } = resolveBinaries();
    await runExec(ffmpeg, ['-y', '-v', 'error', '-i', pngPath, '-f', 'rawvideo', '-pix_fmt', 'gray', rawPath]);
    const raw = fs.readFileSync(rawPath);
    assert.equal(raw.length, 72 * 128);
    assert.equal(raw[0], 0);
    assert.equal(raw[127 * 72 + 36], 255);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Unit 2: ffmpeg-builder.js constructs expected args for VP9, VP8, keying, trim, and WebM alpha input', () => {
  const probeMp4 = { width: 1280, height: 720, duration: 10, fps: 30, codec: 'h264', hasAudio: true, hasAlpha: false };
  const built1 = buildExportArgs({
    inputPath: 'in.mp4',
    maskPath: 'mask.png',
    outputPath: 'out.webm',
    probe: probeMp4,
    settings: {
      outWidth: 720,
      outHeight: 1280,
      fps: 30,
      scale: 100,
      posX: 0,
      posY: 0,
      keyMode: 'green',
      keySimilarity: 0.2,
      keyBlend: 0.08,
      keyDespill: 0.6,
      blur: 2,
      trimStart: 1,
      trimEnd: 5,
      fadeIn: 0.5,
      fadeOut: 0.5,
      mute: false,
      volume: 120,
      format: 'webm-vp9',
      quality: 'high',
    },
  });

  const fg = built1.args[built1.args.indexOf('-filter_complex') + 1];
  assert.match(fg, /trim=start=1\.000:end=5\.000/);
  assert.match(fg, /colorkey=color=0x00FF00:similarity=0\.2000:blend=0\.0800/);
  assert.match(fg, /despill=type=green:mix=0\.6000/);
  assert.match(fg, /gblur=sigma=2\.00/);
  assert.match(fg, /fade=t=in:st=0:d=0\.500:alpha=1/);
  assert.match(fg, /fade=t=out:st=3\.500:d=0\.500:alpha=1/);
  assert.match(fg, /blend=all_mode=multiply:shortest=1/);
  assert.match(fg, /volume=1\.200/);
  assert.ok(built1.args.includes('libvpx-vp9'));
  assert.ok(built1.args.includes('libopus'));
  assert.ok(built1.args.includes('alpha_mode=1'));

  const probeWebm = { width: 720, height: 1280, duration: 5, fps: 30, codec: 'vp9', hasAudio: false, hasAlpha: true };
  const built2 = buildExportArgs({
    inputPath: 'in.webm',
    maskPath: 'mask.png',
    outputPath: 'out2.webm',
    probe: probeWebm,
    settings: {
      keyMode: 'black',
      mute: true,
      format: 'webm-vp8',
      quality: 'fast',
    },
  });
  assert.equal(built2.args[0], '-c:v');
  assert.equal(built2.args[1], 'libvpx-vp9');
  assert.equal(built2.args[2], '-i');
  const fg2 = built2.args[built2.args.indexOf('-filter_complex') + 1];
  assert.match(fg2, /setpts=PTS-STARTPTS/);
  assert.match(fg2, /lumakey=threshold=0/);
  assert.ok(built2.args.includes('libvpx'));
  assert.ok(built2.args.includes('-an'));

  // Short clip with fadeOut > duration should clamp rather than skip
  const probeShort = { width: 720, height: 1280, duration: 1.5, fps: 30, codec: 'h264', hasAudio: true, hasAlpha: false };
  const built3 = buildExportArgs({
    inputPath: 'short.mp4',
    maskPath: 'mask.png',
    outputPath: 'out3.webm',
    probe: probeShort,
    settings: { fadeIn: 0, fadeOut: 1.9, mute: false },
  });
  const fg3 = built3.args[built3.args.indexOf('-filter_complex') + 1];
  assert.match(fg3, /setpts=PTS-STARTPTS/);
  assert.match(fg3, /fade=t=out:st=0\.000:d=1\.500:alpha=1/);
  assert.match(fg3, /afade=t=out:st=0\.000:d=1\.500/);
});

test('Integration 3: End-to-end API upload, Range streaming, Xuan Ma export, and Green Chroma Key export', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ves-e2e-'));
  const tempDir = path.join(workDir, 'temp');
  const outputDir = path.join(workDir, 'output');
  const { ffmpeg, ffprobe } = resolveBinaries();

  const { server, cleanup } = createServer({ tempDir, outputDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Generate synthetic 1.5s 1280x720 MP4: top half bright green (#00FF00), bottom half red (#FF2020), stereo audio
    const srcMp4 = path.join(workDir, 'synthetic.mp4');
    await runExec(ffmpeg, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x00FF00:s=1280x360:d=1.5:r=30',
      '-f',
      'lavfi',
      '-i',
      'color=c=0xFF2020:s=1280x360:d=1.5:r=30',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1.5:sample_rate=48000',
      '-filter_complex',
      '[0:v][1:v]vstack=inputs=2[v];[2:a]aformat=channel_layouts=stereo[a]',
      '-map',
      '[v]',
      '-map',
      '[a]',
      '-c:v',
      'libopenh264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      srcMp4,
    ]);

    // Upload video
    const mp4Buf = fs.readFileSync(srcMp4);
    const upRes = await fetch(`${baseUrl}/api/upload?filename=synthetic.mp4`, {
      method: 'POST',
      body: mp4Buf,
    });
    assert.equal(upRes.status, 200);
    const uploaded = await upRes.json();
    assert.equal(uploaded.probe.width, 1280);
    assert.equal(uploaded.probe.height, 720);
    assert.equal(uploaded.probe.hasAudio, true);

    // Verify Range 206 support on /api/media/:id
    const rangeRes = await fetch(`${baseUrl}${uploaded.mediaUrl}`, {
      headers: { Range: 'bytes=0-1023' },
    });
    assert.equal(rangeRes.status, 206);
    const rangeBuf = Buffer.from(await rangeRes.arrayBuffer());
    assert.equal(rangeBuf.length, 1024);

    async function runExportAndWait(outputName, settings) {
      const expRes = await fetch(`${baseUrl}/api/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaId: uploaded.id, outputName, settings }),
      });
      assert.equal(expRes.status, 200);
      const { jobId } = await expRes.json();

      for (let i = 0; i < 120; i++) {
        const jobRes = await fetch(`${baseUrl}/api/jobs/${jobId}`);
        const job = await jobRes.json();
        if (job.status === 'completed') return job;
        if (job.status === 'error') throw new Error(`Export failed: ${job.error}`);
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error('Export timed out');
    }

    // Export A: Xuan Ma preset (720x1280, fadeMode top 43% + feather 21%, scaled to fill 9:16)
    const jobA = await runExportAndWait('xuanma_test', {
      outWidth: 720,
      outHeight: 1280,
      fps: 30,
      scale: 316,
      posX: 0,
      posY: 0,
      keyMode: 'none',
      fadeMode: 'top',
      fadeStart: 43,
      fadeFeather: 21,
      opacity: 100,
      format: 'webm-vp9',
      quality: 'fast',
    });

    const outPathA = path.join(outputDir, jobA.outputFilename);
    assert.ok(fs.existsSync(outPathA));

    // Verify ffprobe metadata of Export A
    const { stdout: ffprobeJsonStr } = await runExec(ffprobe, [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_streams',
      outPathA,
    ]);
    const ffprobeData = JSON.parse(ffprobeJsonStr);
    const vStream = ffprobeData.streams.find((s) => s.codec_type === 'video');
    const aStream = ffprobeData.streams.find((s) => s.codec_type === 'audio');
    assert.equal(vStream.codec_name, 'vp9');
    assert.equal(vStream.width, 720);
    assert.equal(vStream.height, 1280);
    assert.equal(String(vStream.tags?.ALPHA_MODE ?? vStream.tags?.alpha_mode), '1');
    assert.equal(aStream.codec_name, 'opus');

    // Decode 1 frame alpha channel to raw file (bypassing shell binary pipe)
    const rawAlphaA = path.join(workDir, 'alphaA.raw');
    await runExec(ffmpeg, [
      '-y',
      '-v',
      'error',
      '-c:v',
      'libvpx-vp9',
      '-i',
      outPathA,
      '-ss',
      '0.5',
      '-vframes',
      '1',
      '-vf',
      'alphaextract',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'gray',
      rawAlphaA,
    ]);
    const bufA = fs.readFileSync(rawAlphaA);
    assert.equal(bufA.length, 720 * 1280);
    const alphaTop = bufA[100 * 720 + 360];
    const alphaMid = bufA[680 * 720 + 360];
    const alphaBot = bufA[1100 * 720 + 360];
    assert.equal(alphaTop, 0, `Expected y=100 alpha=0, got ${alphaTop}`);
    assert.ok(alphaMid > 20 && alphaMid < 235, `Expected smooth transition at y=680, got ${alphaMid}`);
    assert.ok(alphaBot >= 250, `Expected opaque bottom at y=1100, got ${alphaBot}`);

    // Export B: Green Screen Chroma Key + 70% Opacity (centered)
    const jobB = await runExportAndWait('chroma_test', {
      outWidth: 720,
      outHeight: 1280,
      fps: 30,
      scale: 100,
      posX: 0,
      posY: 0,
      keyMode: 'green',
      keySimilarity: 0.25,
      keyBlend: 0.05,
      keyDespill: 0.5,
      fadeMode: 'none',
      opacity: 70,
      format: 'webm-vp9',
      quality: 'fast',
    });

    const outPathB = path.join(outputDir, jobB.outputFilename);
    const rawAlphaB = path.join(workDir, 'alphaB.raw');
    await runExec(ffmpeg, [
      '-y',
      '-v',
      'error',
      '-c:v',
      'libvpx-vp9',
      '-i',
      outPathB,
      '-ss',
      '0.5',
      '-vframes',
      '1',
      '-vf',
      'alphaextract',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'gray',
      rawAlphaB,
    ]);
    const bufB = fs.readFileSync(rawAlphaB);
    const greenPixelAlpha = bufB[500 * 720 + 360]; // upper half of centered 720x406 video
    const redPixelAlpha = bufB[760 * 720 + 360]; // lower half of centered 720x406 video
    assert.ok(greenPixelAlpha <= 5, `Expected green keyed out (<=5), got ${greenPixelAlpha}`);
    assert.ok(
      Math.abs(redPixelAlpha - 178) <= 20,
      `Expected ~178 (70% opacity) on red pixel, got ${redPixelAlpha}`
    );

    // Export C: Temporal Fade In (0.5s) + Fade Out (0.6s) on 1.5s clip
    const jobC = await runExportAndWait('fade_inout_test', {
      outWidth: 720,
      outHeight: 1280,
      fps: 30,
      scale: 316,
      posX: 0,
      posY: 0,
      keyMode: 'none',
      fadeMode: 'none',
      opacity: 100,
      fadeIn: 0.5,
      fadeOut: 0.6,
      format: 'webm-vp9',
      quality: 'fast',
    });

    const outPathC = path.join(outputDir, jobC.outputFilename);
    const sampleAlphaAt = async (ts) => {
      const rawP = path.join(workDir, `alphaC_${ts}.raw`);
      await runExec(ffmpeg, [
        '-y',
        '-v',
        'error',
        '-c:v',
        'libvpx-vp9',
        '-i',
        outPathC,
        '-ss',
        String(ts),
        '-vframes',
        '1',
        '-vf',
        'alphaextract',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'gray',
        rawP,
      ]);
      const buf = fs.readFileSync(rawP);
      return buf[640 * 720 + 360];
    };

    const aStart = await sampleAlphaAt('0.0');
    const aMid = await sampleAlphaAt('0.75');
    const aEnd = await sampleAlphaAt('1.42');
    assert.ok(aStart <= 15, `Expected fade-in start alpha <= 15, got ${aStart}`);
    assert.ok(aMid >= 240, `Expected middle alpha >= 240, got ${aMid}`);
    assert.ok(aEnd <= 40, `Expected fade-out end alpha <= 40, got ${aEnd}`);
  } finally {
    cleanup();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});
