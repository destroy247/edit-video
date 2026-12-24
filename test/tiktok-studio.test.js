import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { extractTikTokUrl, resolveTikTokMedia } from '../lib/tiktok-downloader.js';
import { buildConvertArgs, probeMedia, resolveBinaries } from '../lib/ffmpeg-builder.js';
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

test('Unit 1: extractTikTokUrl extracts URLs from share text and rejects invalid inputs', () => {
  assert.equal(
    extractTikTokUrl('https://www.tiktok.com/@idol/video/7401234567890123456'),
    'https://www.tiktok.com/@idol/video/7401234567890123456'
  );
  assert.equal(
    extractTikTokUrl('Xem video hay lắm nè! https://vt.tiktok.com/ZS2abcd12/ 😍🔥'),
    'https://vt.tiktok.com/ZS2abcd12/'
  );
  assert.equal(
    extractTikTokUrl('Link: https://vm.tiktok.com/ZM8xyz999/.'),
    'https://vm.tiktok.com/ZM8xyz999/'
  );
  assert.equal(extractTikTokUrl('https://youtube.com/watch?v=123'), null);
  assert.equal(extractTikTokUrl(''), null);
});

test('Unit 2: resolveTikTokMedia parses HD video, relative URLs, photo-post audio, and API errors', async () => {
  const mockFetchOk = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      code: 0,
      data: {
        id: '7401234',
        title: 'Nhạc remix cực cháy',
        author: { nickname: 'Idol Xinh', unique_id: 'idol_xinh' },
        cover: '/cover/7401234.jpg',
        duration: 15,
        hdplay: '/video/hd/7401234.mp4',
        play: '/video/sd/7401234.mp4',
        music: 'https://cdn.example.com/music.mp3',
      },
    }),
  });

  const info = await resolveTikTokMedia('https://www.tiktok.com/@idol_xinh/video/7401234', {
    fetchImpl: mockFetchOk,
  });
  assert.equal(info.id, '7401234');
  assert.equal(info.authorId, 'idol_xinh');
  assert.equal(info.videoUrl, 'https://www.tikwm.com/video/hd/7401234.mp4');
  assert.equal(info.cover, 'https://www.tikwm.com/cover/7401234.jpg');
  assert.equal(info.isPhotoPost, false);

  const mockPhotoOnly = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      code: 0,
      data: {
        id: '999',
        title: 'Ảnh slide',
        author: { unique_id: 'slide_user' },
        images: ['https://img.example.com/1.jpg'],
        music: '/music/999.mp3',
      },
    }),
  });
  const photoInfo = await resolveTikTokMedia('https://vt.tiktok.com/abc/', {
    fetchImpl: mockPhotoOnly,
  });
  assert.equal(photoInfo.isPhotoPost, true);
  assert.equal(photoInfo.musicUrl, 'https://www.tikwm.com/music/999.mp3');

  const mockErr = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ code: -1, msg: 'Video not found' }),
  });
  await assert.rejects(
    () => resolveTikTokMedia('https://vt.tiktok.com/bad/', { fetchImpl: mockErr }),
    /Video not found/
  );
});

test('Unit 3: buildConvertArgs creates valid args for MP3, accurate MP4, fast-copy MP4, and muted MP4', () => {
  const probe = { hasVideo: true, hasAudio: true, duration: 10, width: 720, height: 1280 };

  const mp3 = buildConvertArgs({
    inputPath: 'in.mp4',
    outputPath: 'out.mp3',
    probe,
    settings: {
      format: 'mp3',
      bitrate: '320k',
      trimStart: 1.5,
      trimEnd: 6.5,
      fadeIn: 0.5,
      fadeOut: 1.0,
      volume: 150,
    },
  });
  assert.ok(mp3.args.includes('-vn'));
  assert.ok(mp3.args.includes('libmp3lame'));
  assert.ok(mp3.args.includes('320k'));
  const af = mp3.args[mp3.args.indexOf('-af') + 1];
  assert.match(af, /atrim=start=1\.500:end=6\.500,asetpts=PTS-STARTPTS/);
  assert.match(af, /volume=1\.500/);
  assert.match(af, /afade=t=in:st=0:d=0\.500/);
  assert.match(af, /afade=t=out:st=4\.000:d=1\.000/);

  const mp4Acc = buildConvertArgs({
    inputPath: 'in.mp4',
    outputPath: 'out.mp4',
    probe,
    settings: {
      format: 'mp4',
      fastCopy: false,
      trimStart: 2,
      trimEnd: 8,
      fadeIn: 0.5,
      fadeOut: 0.5,
      mute: false,
    },
  });
  assert.ok(mp4Acc.args.includes('libopenh264'));
  assert.ok(mp4Acc.args.includes('aac'));
  const fc = mp4Acc.args[mp4Acc.args.indexOf('-filter_complex') + 1];
  assert.match(fc, /trim=start=2\.000:end=8\.000,setpts=PTS-STARTPTS/);
  assert.match(fc, /fade=t=in:st=0:d=0\.500/);
  assert.match(fc, /fade=t=out:st=5\.500:d=0\.500/);

  const mp4Fast = buildConvertArgs({
    inputPath: 'in.mp4',
    outputPath: 'out_fast.mp4',
    probe,
    settings: {
      format: 'mp4',
      fastCopy: true,
      trimStart: 1,
      trimEnd: 5,
      volume: 100,
      fadeIn: 0,
      fadeOut: 0,
      mute: false,
    },
  });
  assert.ok(mp4Fast.args.includes('-c'));
  assert.ok(mp4Fast.args.includes('copy'));
  assert.ok(mp4Fast.args.includes('-ss'));
  assert.ok(mp4Fast.args.includes('-t'));

  const mp4Muted = buildConvertArgs({
    inputPath: 'in.mp4',
    outputPath: 'out_mute.mp4',
    probe,
    settings: { format: 'mp4', mute: true },
  });
  assert.ok(mp4Muted.args.includes('-an'));
});

test('Integration 4: Upload synthetic MP4, trim & convert to MP3 and MP4 via /api/convert, list and download', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ves-tk-'));
  const tempDir = path.join(workDir, 'temp');
  const outputDir = path.join(workDir, 'output');
  const { ffmpeg } = resolveBinaries();

  const { server, cleanup } = createServer({ tempDir, outputDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const srcMp4 = path.join(workDir, 'tk_sample.mp4');
    await runExec(ffmpeg, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x3366FF:s=360x640:d=2.0:r=30',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=523:duration=2.0:sample_rate=48000',
      '-c:v',
      'libopenh264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      srcMp4,
    ]);

    const upRes = await fetch(`${baseUrl}/api/upload?allowAudio=1&filename=tk_sample.mp4`, {
      method: 'POST',
      body: fs.readFileSync(srcMp4),
    });
    assert.equal(upRes.status, 200);
    const uploaded = await upRes.json();
    assert.equal(uploaded.probe.hasVideo, true);
    assert.equal(uploaded.probe.hasAudio, true);

    async function convertAndWait(outputName, settings) {
      const res = await fetch(`${baseUrl}/api/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaId: uploaded.id, outputName, settings }),
      });
      assert.equal(res.status, 200);
      const { jobId } = await res.json();

      for (let i = 0; i < 120; i++) {
        const jRes = await fetch(`${baseUrl}/api/jobs/${jobId}`);
        const job = await jRes.json();
        if (job.status === 'completed') return job;
        if (job.status === 'error') throw new Error(`Convert failed: ${job.error}`);
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new Error('Convert timed out');
    }

    // 1. Convert to trimmed MP3
    const mp3Job = await convertAndWait('nhac_cat_test', {
      format: 'mp3',
      bitrate: '192k',
      trimStart: 0.3,
      trimEnd: 1.5,
      fadeIn: 0.2,
      fadeOut: 0.3,
      volume: 110,
    });
    assert.ok(mp3Job.outputFilename.endsWith('.mp3'));
    const mp3Path = path.join(outputDir, mp3Job.outputFilename);
    const mp3Probe = await probeMedia(mp3Path);
    assert.equal(mp3Probe.hasVideo, false);
    assert.equal(mp3Probe.hasAudio, true);
    assert.equal(mp3Probe.audioCodec, 'mp3');
    assert.ok(mp3Probe.duration >= 1.0 && mp3Probe.duration <= 1.4, `Expected ~1.2s, got ${mp3Probe.duration}`);

    // 2. Convert to trimmed MP4
    const mp4Job = await convertAndWait('video_cat_test', {
      format: 'mp4',
      fastCopy: false,
      trimStart: 0.2,
      trimEnd: 1.4,
      fadeIn: 0.1,
      fadeOut: 0.1,
      volume: 100,
    });
    assert.ok(mp4Job.outputFilename.endsWith('.mp4'));
    const mp4Path = path.join(outputDir, mp4Job.outputFilename);
    const mp4Probe = await probeMedia(mp4Path);
    assert.equal(mp4Probe.hasVideo, true);
    assert.equal(mp4Probe.codec, 'h264');
    assert.equal(mp4Probe.audioCodec, 'aac');
    assert.ok(mp4Probe.duration >= 1.0 && mp4Probe.duration <= 1.4, `Expected ~1.2s, got ${mp4Probe.duration}`);

    const edited = buildConvertArgs({
      inputPath: srcMp4, outputPath: path.join(workDir,'edited.mp4'), probe: await probeMedia(srcMp4),
      settings: {format:'mp4',fastCopy:true,trimStart:0.2,trimEnd:1.7,fadeOut:0.2,
        edit:{speed:150,zoom:123,mirror:true,brightness:109,contrast:103,saturation:110}}
    });
    assert.equal(edited.targetDuration, 1);
    await runExec(ffmpeg,edited.args);
    const result = await probeMedia(path.join(workDir,'edited.mp4'));
    assert.ok(Math.abs(result.duration-1)<0.12);
    assert.equal(result.width,360);
    assert.equal(result.height,640);
    assert.ok(result.hasAudio);

    // 3. List outputs filtered by kind=audio,mp4
    const listRes = await fetch(`${baseUrl}/api/outputs?kind=audio,mp4`);
    assert.equal(listRes.status, 200);
    const list = await listRes.json();
    assert.equal(list.files.length, 2);
    const kinds = new Set(list.files.map((f) => f.kind));
    assert.ok(kinds.has('audio') && kinds.has('mp4'));

    // 4. Download MP3 with audio/mpeg Content-Type
    const dlMp3 = await fetch(`${baseUrl}${mp3Job.outputUrl}`);
    assert.equal(dlMp3.status, 200);
    assert.equal(dlMp3.headers.get('content-type'), 'audio/mpeg');
  } finally {
    cleanup();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});
