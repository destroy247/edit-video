import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function parseFrameRate(rateStr) {
  if (!rateStr || typeof rateStr !== 'string') return 30;
  if (rateStr.includes('/')) {
    const [num, den] = rateStr.split('/').map(Number);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      const fps = num / den;
      return fps > 0 && fps <= 240 ? fps : 30;
    }
  }
  const n = Number(rateStr);
  return Number.isFinite(n) && n > 0 && n <= 240 ? n : 30;
}

function parseHexColor(hexStr) {
  const cleaned = String(hexStr || '#00ff00')
    .trim()
    .replace(/^#/, '')
    .replace(/^0x/i, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    return { hex: cleaned.toUpperCase(), r, g, b };
  }
  return { hex: '00FF00', r: 0, g: 255, b: 0 };
}

function findFirstExisting(candidates, fallback) {
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return fallback;
}

export function resolveBinaries() {
  const ffmpeg = findFirstExisting(
    [
      path.resolve(__dirname, '..', 'bin', 'ffmpeg.exe'),
      path.resolve(__dirname, '..', '..', 'ffmpeg.exe'),
    ],
    'ffmpeg'
  );
  const ffprobe = findFirstExisting(
    [
      path.resolve(__dirname, '..', 'bin', 'ffprobe.exe'),
      path.resolve(__dirname, '..', '..', 'ffprobe.exe'),
    ],
    'ffprobe'
  );
  return { ffmpeg, ffprobe };
}

export function probeMedia(filePath) {
  const { ffprobe } = resolveBinaries();
  return new Promise((resolve, reject) => {
    const args = [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      filePath,
    ];
    const child = spawn(ffprobe, args, { windowsHide: true });
    const stdoutChunks = [];
    const stderrChunks = [];

    child.stdout.on('data', (d) => stdoutChunks.push(d));
    child.stderr.on('data', (d) => stderrChunks.push(d));
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code !== 0) {
        const errText = Buffer.concat(stderrChunks).toString('utf8').trim();
        return reject(new Error(`ffprobe exited with code ${code}: ${errText}`));
      }
      try {
        const json = JSON.parse(Buffer.concat(stdoutChunks).toString('utf8'));
        const streams = Array.isArray(json.streams) ? json.streams : [];
        const vStream = streams.find((s) => s.codec_type === 'video');
        const aStream = streams.find((s) => s.codec_type === 'audio');
        if (!vStream && !aStream) {
          return reject(new Error('Không tìm thấy luồng video hoặc âm thanh trong tệp này.'));
        }
        const format = json.format || {};
        const refStream = vStream || aStream;

        let duration = Number(format.duration || refStream.duration || 0);
        if (!Number.isFinite(duration) || duration <= 0) {
          const tagDur = refStream.tags?.DURATION || refStream.tags?.duration;
          if (typeof tagDur === 'string') {
            const parts = tagDur.split(':').map(Number);
            if (parts.length === 3 && parts.every(Number.isFinite)) {
              duration = parts[0] * 3600 + parts[1] * 60 + parts[2];
            }
          }
        }
        if (!Number.isFinite(duration) || duration < 0) duration = 0;

        const codec = String(vStream?.codec_name || '').toLowerCase();
        const audioCodec = String(aStream?.codec_name || '').toLowerCase();
        const pixFmt = String(vStream?.pix_fmt || '').toLowerCase();
        const tags = vStream?.tags || {};
        const alphaTag = String(tags.ALPHA_MODE ?? tags.alpha_mode ?? '');
        const hasAlpha = Boolean(vStream) && (pixFmt.includes('a') || alphaTag === '1');

        const ext = path.extname(filePath).toLowerCase();
        const formatName = String(format.format_name || '').toLowerCase();
        const containerOk =
          ['.mp4', '.mov', '.webm', '.m4v', '.mp3', '.m4a', '.wav'].includes(ext) ||
          formatName.includes('mp4') ||
          formatName.includes('webm') ||
          formatName.includes('mp3');
        const codecOk = !vStream || ['h264', 'vp8', 'vp9'].includes(codec);

        resolve({
          hasVideo: Boolean(vStream),
          hasAudio: Boolean(aStream),
          width: Number(vStream?.width) || 0,
          height: Number(vStream?.height) || 0,
          duration,
          fps: vStream
            ? Number(parseFrameRate(vStream.avg_frame_rate || vStream.r_frame_rate).toFixed(3))
            : 0,
          codec,
          audioCodec,
          sampleRate: Number(aStream?.sample_rate) || 0,
          pixFmt,
          hasAlpha,
          browserCompatible: containerOk && codecOk,
        });
      } catch (err) {
        reject(new Error(`Không đọc được thông tin tệp media: ${err.message}`));
      }
    });
  });
}

export async function probeVideo(filePath) {
  const info = await probeMedia(filePath);
  if (!info.hasVideo) {
    throw new Error('Không tìm thấy luồng video trong tệp này.');
  }
  return info;
}

export function computePlacement(srcW, srcH, outW, outH, transform = {}) {
  const rotation = ((Number(transform.rotation ?? 0) % 360) + 360) % 360;
  const swap = rotation === 90 || rotation === 270;
  const effSrcW = Math.max(1, swap ? srcH : srcW);
  const effSrcH = Math.max(1, swap ? srcW : srcH);

  const scale = clamp(Number(transform.scale ?? 100), 10, 400);
  const posX = Number(transform.posX ?? 0);
  const posY = Number(transform.posY ?? 0);

  const fitScale = outW / effSrcW;
  const drawW = Math.max(2, Math.round((effSrcW * fitScale * (scale / 100)) / 2) * 2);
  const drawH = Math.max(2, Math.round((effSrcH * fitScale * (scale / 100)) / 2) * 2);

  const x = Math.round((outW - drawW) / 2 + (posX / 100) * outW);
  const y = Math.round((outH - drawH) / 2 + (posY / 100) * outH);

  return { effSrcW, effSrcH, drawW, drawH, x, y };
}

export function buildExportArgs({ inputPath, maskPath, outputPath, probe, settings = {} }) {
  const outW = Math.max(2, Math.round(Number(settings.outWidth ?? 720) / 2) * 2);
  const outH = Math.max(2, Math.round(Number(settings.outHeight ?? 1280) / 2) * 2);
  const fps = clamp(Math.round(Number(settings.fps ?? 30)), 10, 60);

  const rawDuration = Number(probe?.duration || 0);
  let trimStart = clamp(Number(settings.trimStart ?? 0), 0, Math.max(0, rawDuration - 0.1));
  let trimEnd =
    settings.trimEnd != null && Number(settings.trimEnd) > 0
      ? clamp(Number(settings.trimEnd), trimStart + 0.1, rawDuration || Number(settings.trimEnd))
      : rawDuration;
  const useTrim = rawDuration > 0 && (trimStart > 0.01 || (trimEnd > 0 && trimEnd < rawDuration - 0.05));
  const targetDuration = useTrim
    ? Math.max(0.1, trimEnd - trimStart)
    : Math.max(0.1, rawDuration || 1);

  const { drawW, drawH, x, y } = computePlacement(
    probe?.width || outW,
    probe?.height || outH,
    outW,
    outH,
    settings
  );

  const args = [];
  // Crucial: decode WebM VP9/VP8 explicitly with libvpx-vp9/libvpx so alpha channel is preserved
  if (probe?.codec === 'vp9') {
    args.push('-c:v', 'libvpx-vp9');
  } else if (probe?.codec === 'vp8') {
    args.push('-c:v', 'libvpx');
  }
  args.push('-i', inputPath);
  args.push('-loop', '1', '-r', String(fps), '-i', maskPath);

  // Build [0:v] foreground chain
  const fgSteps = [];
  if (useTrim) {
    fgSteps.push(`trim=start=${trimStart.toFixed(3)}:end=${trimEnd.toFixed(3)},setpts=PTS-STARTPTS`);
  } else {
    fgSteps.push('setpts=PTS-STARTPTS');
  }
  fgSteps.push(`fps=${fps}`, 'format=rgba');

  const rotation = ((Number(settings.rotation ?? 0) % 360) + 360) % 360;
  if (rotation === 90) fgSteps.push('transpose=1');
  else if (rotation === 180) fgSteps.push('hflip', 'vflip');
  else if (rotation === 270) fgSteps.push('transpose=2');

  if (settings.flipH) fgSteps.push('hflip');
  if (settings.flipV) fgSteps.push('vflip');

  fgSteps.push(`scale=${drawW}:${drawH}:flags=lanczos`);

  // Background removal / keying
  const keyMode = settings.keyMode || 'none';
  const sim = clamp(Number(settings.keySimilarity ?? 0.18), 0.001, 1);
  const blend = clamp(Number(settings.keyBlend ?? 0.08), 0, 1);
  const despill = clamp(Number(settings.keyDespill ?? 0.5), 0, 1);

  if (keyMode === 'green' || keyMode === 'blue' || keyMode === 'custom') {
    const defaultColor = keyMode === 'blue' ? '#0000FF' : '#00FF00';
    const parsed = parseHexColor(keyMode === 'custom' ? settings.keyColor : defaultColor);
    fgSteps.push(
      `colorkey=color=0x${parsed.hex}:similarity=${sim.toFixed(4)}:blend=${blend.toFixed(4)}`
    );

    if (despill > 0) {
      let despillType = null;
      if (keyMode === 'green') despillType = 'green';
      else if (keyMode === 'blue') despillType = 'blue';
      else if (parsed.g > parsed.r + 25 && parsed.g >= parsed.b) despillType = 'green';
      else if (parsed.b > parsed.r + 25 && parsed.b > parsed.g) despillType = 'blue';

      if (despillType) {
        fgSteps.push(`despill=type=${despillType}:mix=${despill.toFixed(4)}:expand=0`);
      }
    }
  } else if (keyMode === 'black') {
    fgSteps.push(`lumakey=threshold=0:tolerance=${sim.toFixed(4)}:softness=${blend.toFixed(4)}`);
  } else if (keyMode === 'white') {
    fgSteps.push(`lumakey=threshold=1:tolerance=${sim.toFixed(4)}:softness=${blend.toFixed(4)}`);
  }

  const blur = clamp(Number(settings.blur ?? 0), 0, 40);
  if (blur > 0.05) {
    fgSteps.push(`gblur=sigma=${blur.toFixed(2)}`);
  }

  const fadeIn = clamp(Number(settings.fadeIn ?? 0), 0, 10);
  const fadeOut = clamp(Number(settings.fadeOut ?? 0), 0, 10);
  const effectiveFadeIn = fadeIn > 0.01 ? Math.min(fadeIn, targetDuration) : 0;
  const effectiveFadeOut = fadeOut > 0.01 ? Math.min(fadeOut, targetDuration) : 0;

  let postMergeChain = '';
  if (effectiveFadeIn > 0.01) {
    postMergeChain += `,fade=t=in:st=0:d=${effectiveFadeIn.toFixed(3)}:alpha=1`;
  }
  if (effectiveFadeOut > 0.01) {
    const outStart = Math.max(0, targetDuration - effectiveFadeOut);
    postMergeChain += `,fade=t=out:st=${outStart.toFixed(3)}:d=${effectiveFadeOut.toFixed(3)}:alpha=1`;
  }

  const filterParts = [
    `[0:v]${fgSteps.join(',')}[fg]`,
    `color=c=black@0.0:s=${outW}x${outH}:r=${fps},format=rgba[bg]`,
    `[bg][fg]overlay=x=${x}:y=${y}:format=rgb:eof_action=endall,format=rgba[comp]`,
    `[comp]split[rgb][a1]`,
    `[a1]alphaextract,format=gray[va]`,
    `[1:v]format=gray[m]`,
    `[va][m]blend=all_mode=multiply:shortest=1,format=gray[amul]`,
    `[rgb][amul]alphamerge${postMergeChain},format=yuva420p[vout]`,
  ];

  const keepAudio = Boolean(probe?.hasAudio) && !settings.mute;
  if (keepAudio) {
    const aSteps = [];
    if (useTrim) {
      aSteps.push(`atrim=start=${trimStart.toFixed(3)}:end=${trimEnd.toFixed(3)},asetpts=PTS-STARTPTS`);
    } else {
      aSteps.push('asetpts=PTS-STARTPTS');
    }
    const vol = clamp(Number(settings.volume ?? 100) / 100, 0, 3);
    aSteps.push(`volume=${vol.toFixed(3)}`);
    if (effectiveFadeIn > 0.01) {
      aSteps.push(`afade=t=in:st=0:d=${effectiveFadeIn.toFixed(3)}`);
    }
    if (effectiveFadeOut > 0.01) {
      const outStart = Math.max(0, targetDuration - effectiveFadeOut);
      aSteps.push(`afade=t=out:st=${outStart.toFixed(3)}:d=${effectiveFadeOut.toFixed(3)}`);
    }
    filterParts.push(`[0:a]${aSteps.join(',')}[aout]`);
  }

  args.push('-filter_complex', filterParts.join(';'));
  args.push('-map', '[vout]');

  const format = settings.format || 'webm-vp9';
  const quality = settings.quality || 'balanced';

  if (format === 'webm-vp8') {
    const crf = quality === 'high' ? 18 : quality === 'fast' ? 30 : 24;
    args.push(
      '-c:v',
      'libvpx',
      '-pix_fmt',
      'yuva420p',
      '-auto-alt-ref',
      '0',
      '-crf',
      String(crf),
      '-b:v',
      '2M',
      '-deadline',
      'good',
      '-cpu-used',
      '2',
      '-metadata:s:v:0',
      'alpha_mode=1'
    );
  } else {
    const crf = quality === 'high' ? 24 : quality === 'fast' ? 34 : 30;
    const cpuUsed = quality === 'high' ? 2 : quality === 'fast' ? 4 : 3;
    args.push(
      '-c:v',
      'libvpx-vp9',
      '-pix_fmt',
      'yuva420p',
      '-auto-alt-ref',
      '0',
      '-crf',
      String(crf),
      '-b:v',
      '0',
      '-row-mt',
      '1',
      '-deadline',
      'good',
      '-cpu-used',
      String(cpuUsed),
      '-metadata:s:v:0',
      'alpha_mode=1'
    );
  }

  if (keepAudio) {
    args.push('-map', '[aout]', '-c:a', 'libopus', '-b:a', '128k', '-ar', '48000', '-ac', '2');
  } else {
    args.push('-an');
  }

  args.push('-progress', 'pipe:1', '-nostats', '-y', outputPath);

  return { args, targetDuration, outW, outH, fps, placement: { drawW, drawH, x, y } };
}

export function buildConvertArgs({ inputPath, outputPath, probe, settings = {} }) {
  const format = settings.format === 'mp3' ? 'mp3' : 'mp4';
  const edit = format === 'mp4' ? settings.edit || {} : {};
  const value = (key, min, max) => Number.isFinite(edit[key]) ? clamp(edit[key], min, max) / 100 : 1;
  const speed = value('speed', 50, 200);
  const zoom = value('zoom', 100, 200);
  const brightness = value('brightness', 50, 150);
  const contrast = value('contrast', 50, 150);
  const saturation = value('saturation', 0, 200);
  const rawDuration = Number(probe?.duration || 0);
  const trimStart = clamp(Number(settings.trimStart ?? 0), 0, Math.max(0, rawDuration - 0.05));
  const trimEnd =
    settings.trimEnd != null && Number(settings.trimEnd) > 0
      ? clamp(Number(settings.trimEnd), trimStart + 0.05, rawDuration || Number(settings.trimEnd))
      : rawDuration;
  const useTrim =
    rawDuration > 0 && (trimStart > 0.01 || (trimEnd > 0 && trimEnd < rawDuration - 0.05));
  const sourceDuration = useTrim
    ? Math.max(0.05, trimEnd - trimStart)
    : Math.max(0.05, rawDuration || 1);
  const targetDuration = sourceDuration / speed;

  const fadeIn = clamp(Number(settings.fadeIn ?? 0), 0, 10);
  const fadeOut = clamp(Number(settings.fadeOut ?? 0), 0, 10);
  const effectiveFadeIn = fadeIn > 0.01 ? Math.min(fadeIn, targetDuration) : 0;
  const effectiveFadeOut = fadeOut > 0.01 ? Math.min(fadeOut, targetDuration) : 0;
  const vol = clamp(Number(settings.volume ?? 100) / 100, 0, 3);

  const buildAudioSteps = () => {
    const aSteps = [];
    if (useTrim) {
      aSteps.push(`atrim=start=${trimStart.toFixed(3)}:end=${trimEnd.toFixed(3)},asetpts=PTS-STARTPTS`);
    } else {
      aSteps.push('asetpts=PTS-STARTPTS');
    }
    if (speed !== 1) aSteps.push(`atempo=${speed}`);
    aSteps.push(`volume=${vol.toFixed(3)}`);
    if (effectiveFadeIn > 0.01) {
      aSteps.push(`afade=t=in:st=0:d=${effectiveFadeIn.toFixed(3)}`);
    }
    if (effectiveFadeOut > 0.01) {
      const outStart = Math.max(0, targetDuration - effectiveFadeOut);
      aSteps.push(`afade=t=out:st=${outStart.toFixed(3)}:d=${effectiveFadeOut.toFixed(3)}`);
    }
    return aSteps;
  };

  if (format === 'mp3') {
    if (probe && probe.hasAudio === false) {
      throw new Error('Video này không có luồng âm thanh để xuất sang MP3.');
    }
    const validBitrates = ['128k', '192k', '320k'];
    const bitrate = validBitrates.includes(settings.bitrate) ? settings.bitrate : '192k';
    const aChain = buildAudioSteps().join(',');
    const args = [
      '-i',
      inputPath,
      '-vn',
      '-af',
      aChain,
      '-c:a',
      'libmp3lame',
      '-b:a',
      bitrate,
      '-ar',
      '44100',
      '-ac',
      '2',
      '-progress',
      'pipe:1',
      '-nostats',
      '-y',
      outputPath,
    ];
    return { args, targetDuration, format };
  }

  if (probe && probe.hasVideo === false) {
    throw new Error('Tệp chỉ có âm thanh, không thể xuất sang MP4. Hãy chọn xuất MP3.');
  }

  const fastEligible =
    !edit.mirror && [speed, zoom, brightness, contrast, saturation].every(v => v === 1) &&
    Boolean(settings.fastCopy) &&
    !settings.mute &&
    Math.abs(vol - 1) < 0.01 &&
    effectiveFadeIn === 0 &&
    effectiveFadeOut === 0;

  if (fastEligible) {
    const args = [];
    if (trimStart > 0.01) {
      args.push('-ss', trimStart.toFixed(3));
    }
    args.push('-i', inputPath);
    if (useTrim) {
      args.push('-t', targetDuration.toFixed(3));
    }
    args.push(
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      '-progress',
      'pipe:1',
      '-nostats',
      '-y',
      outputPath
    );
    return { args, targetDuration, format };
  }

  const vSteps = [];
  if (useTrim) {
    vSteps.push(`trim=start=${trimStart.toFixed(3)}:end=${trimEnd.toFixed(3)},setpts=PTS-STARTPTS`);
  } else {
    vSteps.push('setpts=PTS-STARTPTS');
  }
  if (speed !== 1) vSteps.push(`setpts=PTS/${speed}`);
  if (edit.mirror) vSteps.push('hflip');
  if (zoom > 1) {
    vSteps.push(`scale=ceil(iw*${zoom}/2)*2:ceil(ih*${zoom}/2)*2`,
      `crop=trunc(iw/${zoom}/2)*2:trunc(ih/${zoom}/2)*2`, 'setsar=1');
  }
  if (brightness !== 1 || contrast !== 1) {
    const expr = `(clipval*${brightness}-127.5)*${contrast}+127.5`;
    vSteps.push(`lutrgb=r='${expr}':g='${expr}':b='${expr}'`);
  }
  if (saturation !== 1) {
    // CSS saturate() uses these luminance weights for each RGB row.
    const matrix = ['r','g','b'].flatMap((row,i) => ['r','g','b'].map((col,j) =>
      row + col + '=' + ((1-saturation)*[.213,.715,.072][j] + (i === j ? saturation : 0))));
    vSteps.push('colorchannelmixer=' + matrix.join(':'));
  }
  vSteps.push('scale=trunc(iw/2)*2:trunc(ih/2)*2', 'format=yuv420p');
  if (effectiveFadeIn > 0.01) {
    vSteps.push(`fade=t=in:st=0:d=${effectiveFadeIn.toFixed(3)}`);
  }
  if (effectiveFadeOut > 0.01) {
    const outStart = Math.max(0, targetDuration - effectiveFadeOut);
    vSteps.push(`fade=t=out:st=${outStart.toFixed(3)}:d=${effectiveFadeOut.toFixed(3)}`);
  }

  const filterParts = [`[0:v]${vSteps.join(',')}[vout]`];
  const keepAudio = Boolean(probe?.hasAudio) && !settings.mute;
  if (keepAudio) {
    filterParts.push(`[0:a]${buildAudioSteps().join(',')}[aout]`);
  }

  const args = [
    '-i',
    inputPath,
    '-filter_complex',
    filterParts.join(';'),
    '-map',
    '[vout]',
    '-c:v',
    'libopenh264',
    '-b:v',
    '4M',
    '-pix_fmt',
    'yuv420p',
  ];

  if (keepAudio) {
    args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', '192k');
  } else {
    args.push('-an');
  }

  args.push('-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', '-y', outputPath);
  return { args, targetDuration, format };
}
