import {speechService,voices} from './lib/speech.js';
import {accelerate,capabilities} from './lib/accelerate.js';
import { timelineArgs } from './lib/timeline.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generateMaskPngBuffer } from './lib/png-mask.js';
import {
  resolveBinaries,
  probeVideo,
  probeMedia,
  buildExportArgs,
  buildConvertArgs,
} from './lib/ffmpeg-builder.js';
import { resolveTikTokMedia, downloadMediaToFile } from './lib/tiktok-downloader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
};

function sanitizeBaseName(name) {
  const base = path.basename(String(name || 'hieu-ung-idol'), path.extname(String(name || '')));
  const cleaned = base
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'hieu-ung-idol';
}

function uniqueOutputPathWithExt(outputDir, desiredBaseName, ext) {
  const cleanBase = sanitizeBaseName(desiredBaseName);
  const safeExt = ext.startsWith('.') ? ext : `.${ext}`;
  let candidate = `${cleanBase}${safeExt}`;
  let fullPath = path.join(outputDir, candidate);
  let index = 1;
  while (fs.existsSync(fullPath)) {
    candidate = `${cleanBase} (${index})${safeExt}`;
    fullPath = path.join(outputDir, candidate);
    index += 1;
  }
  return { filename: candidate, fullPath };
}

function uniqueOutputPath(outputDir, desiredBaseName) {
  return uniqueOutputPathWithExt(outputDir, desiredBaseName, '.webm');
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readRawBody(req, maxBytes = 50 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Tệp ảnh quá lớn (tối đa 50MB).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Dữ liệu yêu cầu quá lớn.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('JSON không hợp lệ.'));
      }
    });
    req.on('error', reject);
  });
}

function serveFileWithRange(req, res, filePath, { downloadName = null } = {}) {
  if (!fs.existsSync(filePath)) {
    sendJson(res, 404, { error: 'Không tìm thấy tệp.' });
    return;
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    sendJson(res, 404, { error: 'Không tìm thấy tệp.' });
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const totalSize = stat.size;
  const rangeHeader = req.headers.range;

  const baseHeaders = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
  };

  if (downloadName) {
    const encoded = encodeURIComponent(downloadName);
    baseHeaders['Content-Disposition'] = `attachment; filename*=UTF-8''${encoded}`;
  }

  if (rangeHeader && rangeHeader.startsWith('bytes=')) {
    const [startStr, endStr] = rangeHeader.replace(/^bytes=/, '').split('-');
    let start = startStr === '' ? 0 : parseInt(startStr, 10);
    let end = endStr === '' ? totalSize - 1 : parseInt(endStr, 10);

    if (startStr === '' && endStr !== '') {
      // suffix-byte-range-spec: bytes=-500
      const suffixLen = parseInt(endStr, 10);
      start = Math.max(0, totalSize - suffixLen);
      end = totalSize - 1;
    }

    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end >= totalSize ||
      start > end
    ) {
      res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
      res.end();
      return;
    }

    const chunkSize = end - start + 1;
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${totalSize}`,
      'Content-Length': chunkSize,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'Content-Length': totalSize,
  });
  fs.createReadStream(filePath).pipe(res);
}

export function createServer(options = {}) {
  const rootDir = __dirname;
  const tempDir = options.tempDir || path.join(rootDir, 'temp');
  const outputDir = options.outputDir || path.join(rootDir, 'output');
  const publicDir = options.publicDir || path.join(rootDir, 'public');

  fs.mkdirSync(tempDir, { recursive: true });
  fs.mkdirSync(outputDir, { recursive: true });

  const mediaStore = new Map();
  const jobStore = new Map();
  const activeProcesses = new Set();

  function safeUnlink(p) {
    if (!p) return;
    try {
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch {
      // ignore cleanup error
    }
  }

  function cleanup() {
    for (const child of activeProcesses) {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    activeProcesses.clear();
  }

  function startFfmpegJob({ jobId, args, targetDuration, outputFilename, outputPath, cleanupPath = null }) {
    const job = {
      id: jobId,
      status: 'running',
      percent: 0,
      fps: 0,
      speed: '',
      elapsedMs: 0,
      startedAt: Date.now(),
      targetDuration,
      outputFilename,
      outputPath,
      outputUrl: `/api/output/${encodeURIComponent(outputFilename)}`,
      outputSize: 0,
      outputProbe: null,
      error: null,
      cancelled: false,
      process: null,
    };
    jobStore.set(jobId, job);

    const { ffmpeg } = resolveBinaries();
    const child = spawn(ffmpeg, args, { windowsHide: true });
    job.process = child;
    activeProcesses.add(child);

    let progressBuf = '';
    let stderrTail = '';

    child.stdout.on('data', (chunk) => {
      progressBuf += chunk.toString('utf8');
      const lines = progressBuf.split(/\r?\n/);
      progressBuf = lines.pop() || '';
      for (const line of lines) {
        const eq = line.indexOf('=');
        if (eq === -1) continue;
        const key = line.slice(0, eq).trim();
        const val = line.slice(eq + 1).trim();
        if (key === 'out_time_us' || key === 'out_time_ms') {
          const us = Number(val);
          if (Number.isFinite(us) && us >= 0) {
            const sec = us / 1_000_000;
            job.percent = Math.min(99, Math.round((sec / Math.max(0.1, targetDuration)) * 100));
          }
        } else if (key === 'fps') {
          const f = Number(val);
          if (Number.isFinite(f)) job.fps = f;
        } else if (key === 'speed') {
          job.speed = val;
        }
      }
      job.elapsedMs = Date.now() - job.startedAt;
    });

    child.stderr.on('data', (chunk) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2500);
    });

    child.on('error', (err) => {
      activeProcesses.delete(child);
      safeUnlink(cleanupPath);
      safeUnlink(outputPath);
      job.status = 'error';
      job.error = err.message;
      job.elapsedMs = Date.now() - job.startedAt;
      job.process = null;
    });

    child.on('close', async (code) => {
      activeProcesses.delete(child);
      safeUnlink(cleanupPath);
      job.process = null;
      job.elapsedMs = Date.now() - job.startedAt;

      if (job.cancelled) {
        safeUnlink(outputPath);
        job.status = 'cancelled';
        return;
      }

      if (code === 0 && fs.existsSync(outputPath)) {
        const stat = fs.statSync(outputPath);
        job.outputSize = stat.size;
        try {
          job.outputProbe = await probeMedia(outputPath);
        } catch {
          job.outputProbe = null;
        }
        job.percent = 100;
        job.status = 'completed';
      } else {
        safeUnlink(outputPath);
        job.status = 'error';
        job.error = `FFmpeg kết thúc với mã lỗi ${code}: ${stderrTail.trim()}`;
      }
    });

    return job;
  }

  const speech=speechService({tempDir,mediaStore,activeProcesses});
  const renders = new Map();
  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const pathname = decodeURIComponent(reqUrl.pathname);

      if(pathname==='/api/speech/voices'&&req.method==='GET'){
        sendJson(res,200,{voices:voices()});return;
      }
      if(pathname==='/api/speech'&&req.method==='POST'){
        if(req.headers.origin && req.headers.origin!=='http://'+req.headers.host){
          sendJson(res,403,{error:'Yêu cầu ngoài ứng dụng.'});return;
        }
        try{
          const result=await speech(await readJsonBody(req,4194304),res);
          if(!res.destroyed)sendJson(res,200,result);
        }catch(error){if(!res.destroyed)sendJson(res,400,{error:error.message})}
        return;
      }
      // Static frontend routes
      if (req.method === 'GET' && !pathname.startsWith('/api/')) {
        const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const resolved = path.resolve(publicDir, rel);
        if (!resolved.startsWith(path.resolve(publicDir))) {
          sendJson(res, 403, { error: 'Truy cập bị từ chối.' });
          return;
        }
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
          sendJson(res, 404, { error: 'Không tìm thấy tài nguyên.' });
          return;
        }
        const ext = path.extname(resolved).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-cache',
        });
        fs.createReadStream(resolved).pipe(res);
        return;
      }

      // Upload video stream
      if (req.method === 'POST' && pathname === '/api/upload') {
        const rawFilename = reqUrl.searchParams.get('filename') || 'video.mp4';
        const safeName = path.basename(rawFilename);
        const ext = path.extname(safeName).toLowerCase() || '.mp4';
        const id = crypto.randomUUID();
        const filePath = path.join(tempDir, `${id}${ext}`);

        await new Promise((resolve, reject) => {
          const writeStream = fs.createWriteStream(filePath);
          req.on('error', reject);
          writeStream.on('error', reject);
          writeStream.on('finish', resolve);
          req.pipe(writeStream);
        });

        const stat = fs.statSync(filePath);
        if (stat.size === 0) {
          safeUnlink(filePath);
          sendJson(res, 400, { error: 'Tệp video rỗng.' });
          return;
        }

        const allowAudio = reqUrl.searchParams.get('allowAudio') === '1';
        let probe;
        try {
          probe = allowAudio ? await probeMedia(filePath) : await probeVideo(filePath);
        } catch (err) {
          safeUnlink(filePath);
          sendJson(res, 400, { error: err.message });
          return;
        }

        const record = {
          id,
          originalName: safeName,
          filePath,
          previewPath: null,
          size: stat.size,
          probe,
          createdAt: Date.now(),
        };
        mediaStore.set(id, record);

        sendJson(res, 200, {
          id,
          originalName: safeName,
          size: stat.size,
          probe,
          mediaUrl: `/api/media/${id}`,
        });
        return;
      }

      // Generate browser-compatible preview if needed (e.g., MKV/HEVC)
      if (req.method === 'POST' && pathname.startsWith('/api/make-preview/')) {
        const id = pathname.slice('/api/make-preview/'.length);
        const media = mediaStore.get(id);
        if (!media) {
          sendJson(res, 404, { error: 'Không tìm thấy video nguồn.' });
          return;
        }
        if (media.previewPath && fs.existsSync(media.previewPath)) {
          sendJson(res, 200, { previewUrl: `/api/media/${id}?preview=1` });
          return;
        }

        const previewPath = path.join(tempDir, `preview_${id}.mp4`);
        const { ffmpeg } = resolveBinaries();
        await new Promise((resolve, reject) => {
          const args = [
            '-i',
            media.filePath,
            '-vf',
            'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-c:v',
            'libopenh264',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-movflags',
            '+faststart',
            '-y',
            previewPath,
          ];
          const child = spawn(ffmpeg, args, { windowsHide: true });
          activeProcesses.add(child);
          const errs = [];
          child.stderr.on('data', (d) => errs.push(d));
          child.on('error', (err) => {
            activeProcesses.delete(child);
            reject(err);
          });
          child.on('close', (code) => {
            activeProcesses.delete(child);
            if (code === 0) resolve();
            else reject(new Error(Buffer.concat(errs).toString('utf8').slice(-400)));
          });
        });

        media.previewPath = previewPath;
        sendJson(res, 200, { previewUrl: `/api/media/${id}?preview=1` });
        return;
      }

      // Serve uploaded media with Range support
      if (req.method === 'GET' && pathname.startsWith('/api/media/')) {
        const id = pathname.slice('/api/media/'.length);
        const media = mediaStore.get(id);
        if (!media) {
          sendJson(res, 404, { error: 'Không tìm thấy video nguồn.' });
          return;
        }
        const usePreview = reqUrl.searchParams.get('preview') === '1' && media.previewPath;
        const target = usePreview ? media.previewPath : media.filePath;
        serveFileWithRange(req, res, target);
        return;
      }

      // Start export job
      if (req.method === 'POST' && pathname === '/api/export') {
        const body = await readJsonBody(req);
        const media = mediaStore.get(body.mediaId);
        if (!media) {
          sendJson(res, 404, { error: 'Không tìm thấy video nguồn. Hãy tải video lên lại.' });
          return;
        }

        const settings = body.settings || {};
        const jobId = crypto.randomUUID();
        const desiredName =
          body.outputName ||
          `${path.basename(media.originalName, path.extname(media.originalName))}_effect`;
        const { filename: outputFilename, fullPath: outputPath } = uniqueOutputPath(
          outputDir,
          desiredName
        );
        const maskPath = path.join(tempDir, `mask_${jobId}.png`);

        const outW = Math.max(2, Math.round(Number(settings.outWidth ?? 720) / 2) * 2);
        const outH = Math.max(2, Math.round(Number(settings.outHeight ?? 1280) / 2) * 2);

        const maskPng = generateMaskPngBuffer(outW, outH, {
          fadeMode: settings.fadeMode ?? 'top',
          fadeStart: settings.fadeStart ?? 43,
          fadeBottom: settings.fadeBottom ?? 15,
          fadeFeather: settings.fadeFeather ?? 21,
          opacity: settings.opacity ?? 100,
        });
        fs.writeFileSync(maskPath, maskPng);

        const { args, targetDuration } = buildExportArgs({
          inputPath: media.filePath,
          maskPath,
          outputPath,
          probe: media.probe,
          settings,
        });

        startFfmpegJob({
          jobId,
          args,
          targetDuration,
          outputFilename,
          outputPath,
          cleanupPath: maskPath,
        });

        sendJson(res, 200, { jobId, outputFilename });
        return;
      }

      // Fetch TikTok video/music without watermark/logo/userid
      if (req.method === 'POST' && pathname === '/api/tiktok/fetch') {
        const body = await readJsonBody(req);
        const info = await resolveTikTokMedia(body.url || '');
        const downloadUrl = info.videoUrl || info.videoSdUrl || info.musicUrl;
        const isAudioDownload = !info.videoUrl && !info.videoSdUrl;
        const ext = isAudioDownload ? '.mp3' : '.mp4';
        const id = crypto.randomUUID();
        const filePath = path.join(tempDir, `${id}${ext}`);

        let dlSize = 0;
        try {
          const dlRes = await downloadMediaToFile(downloadUrl, filePath);
          dlSize = dlRes.size;
        } catch (err) {
          if (info.videoSdUrl && info.videoSdUrl !== downloadUrl) {
            const dlRes = await downloadMediaToFile(info.videoSdUrl, filePath);
            dlSize = dlRes.size;
          } else {
            throw err;
          }
        }

        let probe;
        try {
          probe = await probeMedia(filePath);
        } catch (err) {
          safeUnlink(filePath);
          sendJson(res, 400, { error: err.message });
          return;
        }

        const safeTitle = sanitizeBaseName(
          info.authorId ? `${info.authorId}_${info.title}` : info.title
        ).slice(0, 80);
        const originalName = `${safeTitle}${ext}`;

        mediaStore.set(id, {
          id,
          originalName,
          filePath,
          previewPath: null,
          size: dlSize,
          probe,
          createdAt: Date.now(),
        });

        sendJson(res, 200, {
          id,
          originalName,
          title: info.title,
          author: info.author,
          authorId: info.authorId,
          cover: info.cover,
          size: dlSize,
          probe,
          isAudioOnly: !probe.hasVideo,
          mediaUrl: `/api/media/${id}`,
        });
        return;
      }

      // Convert / Trim media to MP3 or MP4
      if (req.method === 'POST' && pathname === '/api/convert') {
        const body = await readJsonBody(req);
        const media = mediaStore.get(body.mediaId);
        if (!media) {
          sendJson(res, 404, { error: 'Không tìm thấy tệp nguồn. Hãy tải lại link hoặc video.' });
          return;
        }

        const settings = body.settings || {};
        const format = settings.format === 'mp3' ? 'mp3' : 'mp4';
        const ext = format === 'mp3' ? '.mp3' : '.mp4';
        const desiredName =
          body.outputName ||
          `${path.basename(media.originalName, path.extname(media.originalName))}_cut`;
        const { filename: outputFilename, fullPath: outputPath } = uniqueOutputPathWithExt(
          outputDir,
          desiredName,
          ext
        );

        let built;
        try {
          built = buildConvertArgs({
            inputPath: media.filePath,
            outputPath,
            probe: media.probe,
            settings,
          });
        } catch (err) {
          sendJson(res, 400, { error: err.message });
          return;
        }

        const jobId = crypto.randomUUID();
        startFfmpegJob({
          jobId,
          args: built.args,
          targetDuration: built.targetDuration,
          outputFilename,
          outputPath,
        });

        sendJson(res, 200, { jobId, outputFilename });
        return;
      }

      if(req.method==='GET'&&pathname==='/api/engine'){
        sendJson(res,200,await capabilities());return;
      }
      if (req.method === 'POST' && pathname === '/api/timeline') {
        const body = await readJsonBody(req);
        const {filename,fullPath} = uniqueOutputPathWithExt(outputDir, sanitizeBaseName(body.name || 'Timeline'), '.mp4');
        const base = timelineArgs(body, mediaStore, fullPath);
        const {args,direct,label}=await accelerate(base,body,mediaStore);
        const jobId = crypto.randomUUID();
        const job = startFfmpegJob({jobId,args,targetDuration:body.frames/body.fps,outputFilename:filename,outputPath:fullPath});
        if(direct){sendJson(res,200,{jobId,direct,label});return}
        const child = job.process;
        const state = {child, busy:false, index:0, total:body.frames};
        renders.set(jobId,state);
        const timer = setTimeout(()=>child.kill(),120000);
        state.timer = timer;
        child.stdin.on('error',()=>child.kill());
        child.once('close',()=>{clearTimeout(timer); renders.delete(jobId)});
        sendJson(res,200,{jobId,direct,label});
        return;
      }
      if (req.method === 'POST' && pathname.startsWith('/api/timeline/')) {
        const id = pathname.slice('/api/timeline/'.length);
        const state = renders.get(id);
        const index = Number(reqUrl.searchParams.get('index'));
        const count = Number(reqUrl.searchParams.get('count'));
        if (!state || state.busy || state.index!==index || !Number.isInteger(count) || count<1 || count>12 || index+count>state.total) {
          sendJson(res,400,{error:jobStore.get(id)?.error || 'Phiên xuất đã dừng hoặc sai thứ tự khung hình.'});
          return;
        }
        state.busy = true;
        try {
          for await (const chunk of req) {
            await new Promise((resolve,reject)=>state.child.stdin.write(chunk,err=>err?reject(err):resolve()));
          }
          state.index += count;
          state.timer.refresh();
          if (state.index===state.total) {
            clearTimeout(state.timer);
            state.child.stdin.end();
          }
          sendJson(res,200,{ok:true});
        } catch (err) {
          state.child.kill();
          throw err;
        } finally {state.busy=false}
        return;
      }

      // Job status
      if (req.method === 'GET' && pathname.startsWith('/api/jobs/')) {
        const jobId = pathname.slice('/api/jobs/'.length);
        const job = jobStore.get(jobId);
        if (!job) {
          sendJson(res, 404, { error: 'Không tìm thấy tác vụ xuất video.' });
          return;
        }
        sendJson(res, 200, {
          id: job.id,
          status: job.status,
          percent: job.percent,
          fps: job.fps,
          speed: job.speed,
          elapsedMs: job.status === 'running' ? Date.now() - job.startedAt : job.elapsedMs,
          outputFilename: job.outputFilename,
          outputUrl: job.outputUrl,
          outputSize: job.outputSize,
          outputProbe: job.outputProbe,
          error: job.error,
        });
        return;
      }

      // Cancel job
      if (req.method === 'POST' && pathname.startsWith('/api/jobs/') && pathname.endsWith('/cancel')) {
        const jobId = pathname.slice('/api/jobs/'.length, -'/cancel'.length);
        const job = jobStore.get(jobId);
        if (!job) {
          sendJson(res, 404, { error: 'Không tìm thấy tác vụ.' });
          return;
        }
        job.cancelled = true;
        if (job.process) {
          try {
            job.process.kill('SIGTERM');
          } catch {
            // ignore
          }
        }
        job.status = 'cancelled';
        sendJson(res, 200, { ok: true });
        return;
      }

      // Save transparent PNG image (Jar Studio)
      if (req.method === 'POST' && pathname === '/api/save-image') {
        const rawName = reqUrl.searchParams.get('filename') || 'hu-qua';
        const bodyBuf = await readRawBody(req, 50 * 1024 * 1024);
        if (
          bodyBuf.length < 8 ||
          bodyBuf[0] !== 0x89 ||
          bodyBuf[1] !== 0x50 ||
          bodyBuf[2] !== 0x4e ||
          bodyBuf[3] !== 0x47
        ) {
          sendJson(res, 400, { error: 'Dữ liệu ảnh PNG không hợp lệ.' });
          return;
        }
        const { filename, fullPath } = uniqueOutputPathWithExt(outputDir, rawName, '.png');
        fs.writeFileSync(fullPath, bodyBuf);
        sendJson(res, 200, {
          filename,
          size: bodyBuf.length,
          url: `/api/output/${encodeURIComponent(filename)}`,
        });
        return;
      }

      // List exported outputs (supports optional ?kind=video|image|audio|mp4 or comma-separated)
      if (req.method === 'GET' && pathname === '/api/outputs') {
        const kindParam = reqUrl.searchParams.get('kind');
        const allowedKinds = kindParam
          ? new Set(kindParam.split(',').map((s) => s.trim()).filter(Boolean))
          : null;
        const entries = fs.readdirSync(outputDir, { withFileTypes: true });
        const files = entries
          .filter((e) => {
            if (!e.isFile()) return false;
            const lower = e.name.toLowerCase();
            return (
              lower.endsWith('.webm') ||
              lower.endsWith('.png') ||
              lower.endsWith('.mp3') ||
              lower.endsWith('.mp4')
            );
          })
          .map((e) => {
            const full = path.join(outputDir, e.name);
            const st = fs.statSync(full);
            const lower = e.name.toLowerCase();
            let kind = 'video';
            if (lower.endsWith('.png')) kind = 'image';
            else if (lower.endsWith('.mp3')) kind = 'audio';
            else if (lower.endsWith('.mp4')) kind = 'mp4';
            return {
              filename: e.name,
              kind,
              size: st.size,
              mtimeMs: st.mtimeMs,
              url: `/api/output/${encodeURIComponent(e.name)}`,
            };
          })
          .filter((item) => !allowedKinds || allowedKinds.has(item.kind))
          .sort((a, b) => b.mtimeMs - a.mtimeMs);
        sendJson(res, 200, { outputDir, files });
        return;
      }

      // Serve exported output with Range + optional download
      if (req.method === 'GET' && pathname.startsWith('/api/output/')) {
        const rawName = pathname.slice('/api/output/'.length);
        const safeName = path.basename(rawName);
        const target = path.resolve(outputDir, safeName);
        if (!target.startsWith(path.resolve(outputDir))) {
          sendJson(res, 403, { error: 'Truy cập bị từ chối.' });
          return;
        }
        const download = reqUrl.searchParams.get('download') === '1';
        serveFileWithRange(req, res, target, {
          downloadName: download ? safeName : null,
        });
        return;
      }

      // Open output folder or select file in Windows Explorer
      if (req.method === 'POST' && pathname === '/api/open-output') {
        const body = await readJsonBody(req);
        const filename = body.filename ? path.basename(String(body.filename)) : null;
        const target = filename ? path.resolve(outputDir, filename) : path.resolve(outputDir);
        if (!target.startsWith(path.resolve(outputDir))) {
          sendJson(res, 403, { error: 'Đường dẫn không hợp lệ.' });
          return;
        }
        if (process.platform === 'win32') {
          const args =
            filename && fs.existsSync(target) ? [`/select,${target}`] : [path.resolve(outputDir)];
          spawn('explorer.exe', args, { detached: true, stdio: 'ignore', windowsHide: false }).unref();
        }
        sendJson(res, 200, { ok: true, path: target });
        return;
      }

      sendJson(res, 404, { error: 'API không tồn tại.' });
    } catch (err) {
      sendJson(res, 500, { error: err?.message || 'Lỗi máy chủ nội bộ.' });
    }
  });

  server.on('close', cleanup);
  return { server, tempDir, outputDir, cleanup };
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const port = Number(process.env.PORT || 3849);
  const host = '127.0.0.1';
  const { server, outputDir, cleanup } = createServer();

  process.on('SIGINT', () => {
    cleanup();
    server.close(() => process.exit(0));
  });
  process.on('SIGTERM', () => {
    cleanup();
    server.close(() => process.exit(0));
  });

  if(process.env.TIKLIVE_DESKTOP){
    process.stdin.resume();
    process.stdin.on('end',()=>{cleanup();server.closeAllConnections();server.close(()=>process.exit(0))});
  }
  server.listen(port, host, () => {
    if(process.env.TIKLIVE_DESKTOP){console.log('http://'+host+':'+port+'/');return}
    console.log('====================================================');
    console.log('  Edit Video — Tác giả: hlm');
    console.log(`  Mo trinh duyet tai: http://${host}:${port}`);
    console.log(`  Thu muc xuat file: ${outputDir}`);
    console.log('====================================================');
  });
}
