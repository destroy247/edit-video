const $ = (id) => document.getElementById(id);

const tkState = {
  media: null, // { id, originalName, title, author, authorId, cover, probe, isAudioOnly, mediaUrl }
  format: 'mp3', // 'mp3' | 'mp4'
  bitrate: '192k',
  mp4Mode: 'accurate', // 'accurate' | 'fast'
  trimStart: 0,
  trimEnd: 0,
  fadeIn: 0,
  fadeOut: 0,
  volume: 100,
  muteAudio: false,
  previewMute: false,
  currentJobId: null,
  pollTimer: null,
};

const tkVideo = $('tkPreviewVideo');

function formatTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function setStatusBadge(text, type = 'ok') {
  const el = $('statusBadge');
  if (!el) return;
  el.textContent = text;
  if (type === 'busy') {
    el.style.background = 'rgba(59, 130, 246, 0.18)';
    el.style.color = '#93c5fd';
    el.style.borderColor = 'rgba(59, 130, 246, 0.45)';
  } else if (type === 'err') {
    el.style.background = 'rgba(239, 68, 68, 0.18)';
    el.style.color = '#fca5a5';
    el.style.borderColor = 'rgba(239, 68, 68, 0.45)';
  } else {
    el.style.background = 'rgba(16, 185, 129, 0.14)';
    el.style.color = '#6ee7b7';
    el.style.borderColor = 'rgba(16, 185, 129, 0.35)';
  }
}

function computeTkFadeFactor(currentTime, duration) {
  const dur = Math.max(0.05, Number(duration) || 0.05);
  const clipStart = Math.max(0, Math.min(dur - 0.05, tkState.trimStart));
  const clipEnd = tkState.trimEnd > clipStart ? Math.min(tkState.trimEnd, dur) : dur;
  const clipDur = Math.max(0.05, (clipEnd - clipStart)/tkVideo.playbackRate);
  const relT = Math.max(0, Math.min(clipDur, (currentTime - clipStart)/tkVideo.playbackRate));

  const effIn = tkState.fadeIn > 0.01 ? Math.min(tkState.fadeIn, clipDur) : 0;
  const effOut = tkState.fadeOut > 0.01 ? Math.min(tkState.fadeOut, clipDur) : 0;

  const inFactor = effIn > 0 ? Math.min(1, relT / effIn) : 1;
  const outFactor = effOut > 0 ? Math.min(1, Math.max(0, clipDur - relT) / effOut) : 1;
  return Math.max(0, Math.min(1, inFactor * outFactor));
}

function syncTkUi() {
  renderEdit();
  document.querySelectorAll('#tkFormatGroup .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tkfmt === tkState.format);
  });
  $('tkMp3Opts').classList.toggle('hidden', tkState.format !== 'mp3');
  $('tkMp4Opts').classList.toggle('hidden', tkState.format !== 'mp4');
  $('tkMuteRow').classList.toggle('hidden', tkState.format !== 'mp4');

  const extLabel = tkState.format === 'mp3' ? '.mp3' : '.mp4';
  $('lblTkOutputName').textContent = `Tên tệp xuất ra (${extLabel})`;
  $('btnTkExport').textContent = tkState.format === 'mp3' ? '⚡ Xuất Nhạc MP3' : '⚡ Xuất Video MP4';

  $('inpTkTrimStart').value = Number(tkState.trimStart).toFixed(1);
  $('inpTkTrimEnd').value = Number(tkState.trimEnd).toFixed(1);
  $('rngTkFadeIn').value = tkState.fadeIn;
  $('valTkFadeIn').textContent = `${Number(tkState.fadeIn).toFixed(1)}s`;
  $('rngTkFadeOut').value = tkState.fadeOut;
  $('valTkFadeOut').textContent = `${Number(tkState.fadeOut).toFixed(1)}s`;
  $('rngTkVolume').value = tkState.volume;
  $('valTkVolume').textContent = `${Math.round(tkState.volume)}%`;
  $('chkTkMuteAudio').checked = tkState.muteAudio;

  const dur = tkState.media?.probe?.duration || 0;
  if (dur > 0) {
    const cutLen = Math.max(0.1, tkState.trimEnd - tkState.trimStart);
    $('tkCutSummaryBadge').textContent = `Đoạn cắt: ${cutLen.toFixed(1)}s`;
    const sPct = Math.max(0, Math.min(100, (tkState.trimStart / dur) * 100));
    const ePct = Math.max(sPct, Math.min(100, (tkState.trimEnd / dur) * 100));
    $('tkTrimHighlight').style.left = `${sPct}%`;
    $('tkTrimHighlight').style.width = `${ePct - sPct}%`;
    $('tkTrimHandleStart').style.left = `${sPct}%`;
    $('tkTrimHandleEnd').style.left = `${ePct}%`;
  } else {
    $('tkCutSummaryBadge').textContent = 'Đoạn cắt: —';
    $('tkTrimHighlight').style.left = '0%';
    $('tkTrimHighlight').style.width = '100%';
    $('tkTrimHandleStart').style.left = '0%';
    $('tkTrimHandleEnd').style.left = '100%';
  }
}

function loadTkMedia(data) {
  tkState.media = data;
  edit = original;
  comparing = false;
  past.length = future.length = 0;
  const p = data.probe;

  $('tkInfoBox').classList.remove('hidden');
  $('tkTitleText').textContent = data.title || data.originalName || 'TikTok Media';
  $('tkAuthorText').textContent = data.authorId
    ? `@${data.authorId} (Đã gỡ logo)`
    : data.author || 'Tệp từ máy';

  if (data.cover) {
    $('tkCoverThumb').src = data.cover;
    $('tkCoverThumb').classList.remove('hidden');
  } else {
    $('tkCoverThumb').classList.add('hidden');
  }

  const badges = [];
  if (p.hasVideo) badges.push(`${p.width}×${p.height}`);
  badges.push(`${p.duration.toFixed(1)}s`);
  if (p.hasAudio) badges.push(`Audio ${p.audioCodec?.toUpperCase() || 'OK'}`);
  if (data.size) badges.push(formatBytes(data.size));
  $('tkBadges').innerHTML = badges.map((b) => `<span class="info-badge">${b}</span>`).join('');

  $('btnTkSendToEffect').classList.toggle('hidden', !p.hasVideo);

  const mp4Btn = document.querySelector('#tkFormatGroup [data-tkfmt="mp4"]');
  const mp3Btn = document.querySelector('#tkFormatGroup [data-tkfmt="mp3"]');
  if (mp4Btn) mp4Btn.disabled = !p.hasVideo;
  if (mp3Btn) mp3Btn.disabled = !p.hasAudio;
  if (!p.hasVideo) tkState.format = 'mp3';
  else tkState.format = 'mp4';

  const baseName = (data.originalName || 'tiktok').replace(/\.[^.]+$/, '');
  $('inpTkOutputName').value = `${baseName}_cut`;

  tkState.trimStart = 0;
  tkState.trimEnd = Number(p.duration.toFixed(2));
  $('inpTkTrimStart').max = p.duration.toFixed(2);
  $('inpTkTrimEnd').max = p.duration.toFixed(2);
  $('tkSeekSlider').max = String(p.duration || 1);
  $('tkSeekSlider').disabled = false;
  $('btnTkPlayPause').disabled = false;
  $('btnTkMarkStart').disabled = false;
  $('btnTkMarkEnd').disabled = false;
  $('btnTkResetTrim').disabled = false;
  $('btnTkExport').disabled = false;
  $('tkDoneBox').classList.add('hidden');
  $('tkEmptyHint').classList.add('hidden');

  if (p.hasVideo) {
    tkVideo.classList.remove('hidden');
    $('tkAudioCoverCard').classList.add('hidden');
  } else {
    tkVideo.classList.add('hidden');
    $('tkAudioCoverCard').classList.remove('hidden');
    $('tkAudioTitle').textContent = data.title || data.originalName;
    $('tkAudioSub').textContent = data.authorId ? `@${data.authorId}` : 'Tệp âm thanh';
  }

  tkVideo.src = data.mediaUrl;
  tkVideo.loop = true;
  tkVideo.muted = tkState.previewMute;
  tkVideo.onloadedmetadata = () => {
    tkVideo.currentTime = 0;
    tkVideo.play().catch(() => {});
    $('btnTkPlayPause').textContent = '⏸ Tạm dừng';
    setStatusBadge('Đã tải xong, sẵn sàng cắt!');
  };

  syncTkUi();
}

async function fetchTikTokFromInput() {
  const url = $('tkUrlInput').value.trim();
  if (!url) {
    alert('Vui lòng dán link video TikTok vào ô trước.');
    return;
  }

  $('btnTkFetch').disabled = true;
  $('tkFetchBusy').classList.remove('hidden');
  $('tkFetchBusyText').textContent = 'Đang lấy video không logo từ TikTok...';
  setStatusBadge('Đang tải TikTok...', 'busy');

  try {
    const res = await fetch('/api/tiktok/fetch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Không lấy được video từ TikTok.');
    loadTkMedia(data);
  } catch (err) {
    setStatusBadge('Lỗi tải link TikTok', 'err');
    alert(err.message);
  } finally {
    $('btnTkFetch').disabled = false;
    $('tkFetchBusy').classList.add('hidden');
  }
}

$('btnTkFetch').addEventListener('click', fetchTikTokFromInput);
$('tkUrlInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') fetchTikTokFromInput();
});

$('btnTkPaste').addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (text) {
      $('tkUrlInput').value = text.trim();
      if (/tiktok\.com/i.test(text)) {
        fetchTikTokFromInput();
      }
    }
  } catch {
    $('tkUrlInput').focus();
    alert('Trình duyệt không cho đọc clipboard tự động — bạn hãy bấm Ctrl+V vào ô link.');
  }
});

// Local file upload (MP4 / MP3) into TikTok Studio
function uploadLocalMediaForTk(file) {
  if (!file) return;
  $('tkFetchBusy').classList.remove('hidden');
  $('tkFetchBusyText').textContent = 'Đang nạp tệp từ máy...';
  setStatusBadge('Đang nạp tệp...', 'busy');

  const xhr = new XMLHttpRequest();
  xhr.open('POST', `/api/upload?allowAudio=1&filename=${encodeURIComponent(file.name)}`);
  xhr.setRequestHeader('Content-Type', 'application/octet-stream');
  xhr.onload = () => {
    $('tkFetchBusy').classList.add('hidden');
    if (xhr.status < 200 || xhr.status >= 300) {
      let msg = 'Nạp tệp thất bại.';
      try {
        msg = JSON.parse(xhr.responseText).error || msg;
      } catch {
        // ignore
      }
      setStatusBadge('Lỗi nạp tệp', 'err');
      alert(msg);
      return;
    }
    const data = JSON.parse(xhr.responseText);
    loadTkMedia({ ...data, title: data.originalName });
  };
  xhr.onerror = () => {
    $('tkFetchBusy').classList.add('hidden');
    setStatusBadge('Lỗi kết nối', 'err');
  };
  xhr.send(file);
}

const tkDropZone = $('tkDropZone');
tkDropZone.addEventListener('click', () => $('tkFileInput').click());
tkDropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  tkDropZone.classList.add('dragover');
});
tkDropZone.addEventListener('dragleave', () => tkDropZone.classList.remove('dragover'));
tkDropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  tkDropZone.classList.remove('dragover');
  if (e.dataTransfer.files?.length) uploadLocalMediaForTk(e.dataTransfer.files[0]);
});
$('tkFileInput').addEventListener('change', (e) => {
  if (e.target.files?.length) {
    uploadLocalMediaForTk(e.target.files[0]);
    e.target.value = '';
  }
});

// Send downloaded TikTok video directly to Tab 1 (Video Effect Studio)
$('btnTkSendToEffect').addEventListener('click', () => {
  if (!tkState.media || !tkState.media.probe?.hasVideo) return;
  tkVideo.pause();
  $('btnTkPlayPause').textContent = '▶ Phát đoạn cắt';
  window.dispatchEvent(
    new CustomEvent('load-media-into-video-studio', { detail: tkState.media })
  );
});

// Playback & live Fade In/Out preview loop
function tkRenderLoop() {
  const isVisible = !$('tiktokStudioView').classList.contains('hidden');
  if (isVisible && tkState.media && tkVideo.duration) {
    const dur = tkVideo.duration || tkState.media.probe.duration || 0;
    const clipStart = Math.max(0, tkState.trimStart);
    const clipEnd = tkState.trimEnd > clipStart ? Math.min(tkState.trimEnd, dur) : dur;

    if (!tkVideo.paused) {
      const curNow = tkVideo.currentTime || 0;
      if (curNow < clipStart - 0.05 || curNow >= clipEnd - 0.02) {
        tkVideo.currentTime = clipStart;
      }
    }

    const cur = tkVideo.currentTime || 0;
    const fadeFactor = computeTkFadeFactor(cur, dur);
    tkVideo.muted = tkState.previewMute || (tkState.format === 'mp4' && tkState.muteAudio);
    tkVideo.volume = Math.max(0, Math.min(1, (tkState.volume / 100) * fadeFactor));
    tkVideo.style.opacity = tkState.format === 'mp4' ? String(fadeFactor) : '1';

    $('tkSeekSlider').value = String(cur);
    $('tkTimeReadout').textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
  }
  requestAnimationFrame(tkRenderLoop);
}

// Trim Handles
function setupTkTrimHandle(el, isStart) {
  let dragging = false;
  el.addEventListener('pointerdown', (e) => {
    if (!tkState.media) return;
    e.stopPropagation();
    dragging = true;
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!dragging || !tkState.media) return;
    const dur = tkState.media.probe.duration || 0;
    if (dur <= 0) return;
    const rect = $('tkTimelineWrap').getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const t = Number((ratio * dur).toFixed(1));
    if (isStart) {
      tkState.trimStart = Math.min(t, Math.max(0, tkState.trimEnd - 0.2));
      tkVideo.currentTime = tkState.trimStart;
    } else {
      tkState.trimEnd = Math.max(t, Math.min(dur, tkState.trimStart + 0.2));
    }
    syncTkUi();
  });
  el.addEventListener('pointerup', (e) => {
    if (dragging) {
      dragging = false;
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  });
}
setupTkTrimHandle($('tkTrimHandleStart'), true);
setupTkTrimHandle($('tkTrimHandleEnd'), false);

// Controls & Playback buttons
$('btnTkPlayPause').addEventListener('click', () => {
  if (!tkState.media) return;
  if (tkVideo.paused) {
    tkVideo.play().catch(() => {});
    $('btnTkPlayPause').textContent = '⏸ Tạm dừng';
  } else {
    tkVideo.pause();
    $('btnTkPlayPause').textContent = '▶ Phát đoạn cắt';
  }
});

$('tkSeekSlider').addEventListener('input', (e) => {
  if (!tkState.media) return;
  tkVideo.currentTime = Number(e.target.value);
});

$('btnTkMute').addEventListener('click', () => {
  tkState.previewMute = !tkState.previewMute;
  $('btnTkMute').textContent = tkState.previewMute ? '🔇' : '🔊';
});

$('btnTkMarkStart').addEventListener('click', () => {
  if (!tkState.media) return;
  const cur = Number((tkVideo.currentTime || 0).toFixed(1));
  tkState.trimStart = Math.min(cur, Math.max(0, tkState.trimEnd - 0.2));
  syncTkUi();
});

$('btnTkMarkEnd').addEventListener('click', () => {
  if (!tkState.media) return;
  const dur = tkState.media.probe.duration || 0;
  const cur = Number((tkVideo.currentTime || 0).toFixed(1));
  tkState.trimEnd = Math.max(tkState.trimStart + 0.2, Math.min(cur, dur));
  syncTkUi();
});

$('btnTkResetTrim').addEventListener('click', () => {
  if (!tkState.media) return;
  tkState.trimStart = 0;
  tkState.trimEnd = Number((tkState.media.probe.duration || 0).toFixed(2));
  syncTkUi();
});

document.querySelectorAll('#tkFormatGroup .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    tkState.format = btn.dataset.tkfmt;
    syncTkUi();
  });
});

$('selTkBitrate').addEventListener('change', (e) => {
  tkState.bitrate = e.target.value;
});
$('selTkMp4Mode').addEventListener('change', (e) => {
  tkState.mp4Mode = e.target.value;
});

$('inpTkTrimStart').addEventListener('change', (e) => {
  const dur = tkState.media?.probe?.duration || 9999;
  tkState.trimStart = Math.max(0, Math.min(Number(e.target.value) || 0, dur - 0.1));
  syncTkUi();
});
$('inpTkTrimEnd').addEventListener('change', (e) => {
  const dur = tkState.media?.probe?.duration || 9999;
  tkState.trimEnd = Math.max(
    tkState.trimStart + 0.1,
    Math.min(Number(e.target.value) || dur, dur)
  );
  syncTkUi();
});

$('rngTkFadeIn').addEventListener('input', (e) => {
  tkState.fadeIn = Number(e.target.value);
  syncTkUi();
});
$('rngTkFadeOut').addEventListener('input', (e) => {
  tkState.fadeOut = Number(e.target.value);
  syncTkUi();
});
$('rngTkVolume').addEventListener('input', (e) => {
  tkState.volume = Number(e.target.value);
  syncTkUi();
});
$('chkTkMuteAudio').addEventListener('change', (e) => {
  tkState.muteAudio = e.target.checked;
  syncTkUi();
});

// Convert / Export MP3 or MP4
$('btnTkExport').addEventListener('click', async () => {
  if (!tkState.media) return;
  $('btnTkExport').disabled = true;
  $('tkDoneBox').classList.add('hidden');
  $('tkProgressBox').classList.remove('hidden');
  $('tkProgressFill').style.width = '0%';
  $('tkPercentText').textContent = '0%';
  $('tkMetaText').textContent = 'Đang khởi chạy FFmpeg...';
  setStatusBadge(`Đang xuất ${tkState.format.toUpperCase()}...`, 'busy');

  try {
    const res = await fetch('/api/convert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mediaId: tkState.media.id,
        outputName: $('inpTkOutputName').value.trim(),
        settings: {
          format: tkState.format,
          edit,
          bitrate: tkState.bitrate,
          fastCopy: tkState.format === 'mp4' && tkState.mp4Mode === 'fast',
          trimStart: tkState.trimStart,
          trimEnd: tkState.trimEnd,
          fadeIn: tkState.fadeIn,
          fadeOut: tkState.fadeOut,
          volume: tkState.volume,
          mute: tkState.format === 'mp4' ? tkState.muteAudio : false,
        },
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Không thể chuyển đổi tệp.');
    tkState.currentJobId = data.jobId;
    pollTkJob(data.jobId);
  } catch (err) {
    $('btnTkExport').disabled = false;
    $('tkProgressBox').classList.add('hidden');
    setStatusBadge('Lỗi chuyển đổi', 'err');
    alert(err.message);
  }
});

function pollTkJob(jobId) {
  clearInterval(tkState.pollTimer);
  tkState.pollTimer = setInterval(async () => {
    try {
      const res = await fetch(`/api/jobs/${jobId}`);
      if (!res.ok) return;
      const job = await res.json();
      $('tkProgressFill').style.width = `${job.percent}%`;
      $('tkPercentText').textContent = `${job.percent}%`;
      $('tkMetaText').textContent = `Tốc độ: ${job.speed || '—'}`;

      if (job.status === 'completed') {
        clearInterval(tkState.pollTimer);
        tkState.currentJobId = null;
        $('btnTkExport').disabled = false;
        $('tkProgressBox').classList.add('hidden');
        $('tkDoneBox').classList.remove('hidden');
        setStatusBadge('Xuất tệp thành công!');

        const dur = job.outputProbe?.duration ? `${job.outputProbe.duration.toFixed(1)}s` : '';
        $('tkDoneMeta').textContent = `${job.outputFilename} • ${formatBytes(job.outputSize)} ${
          dur ? `• ${dur}` : ''
        }`;
        $('btnTkDownload').href = `${job.outputUrl}?download=1`;
        $('btnTkDownload').download = job.outputFilename;
        $('btnTkPreviewOut').onclick = () => previewExportedTkFile(job.outputUrl, job.outputFilename);
        $('btnTkOpenFolder').onclick = () =>
          fetch('/api/open-output', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename: job.outputFilename }),
          });

        loadRecentTkOutputs();
      } else if (job.status === 'error' || job.status === 'cancelled') {
        clearInterval(tkState.pollTimer);
        tkState.currentJobId = null;
        $('btnTkExport').disabled = false;
        $('tkProgressBox').classList.add('hidden');
        if (job.status === 'error') {
          setStatusBadge('Chuyển đổi thất bại', 'err');
          alert(`Lỗi FFmpeg: ${job.error}`);
        } else {
          setStatusBadge('Đã hủy');
        }
      }
    } catch {
      // ignore
    }
  }, 350);
}

$('btnTkCancel').addEventListener('click', async () => {
  if (!tkState.currentJobId) return;
  await fetch(`/api/jobs/${tkState.currentJobId}/cancel`, { method: 'POST' });
});

function previewExportedTkFile(url, filename) {
  tkVideo.pause();
  const dialog = document.createElement('dialog');
  dialog.style.cssText = 'margin:auto;background:#101622;color:white;border:0;border-radius:12px;padding:16px';
  const player = document.createElement(filename.toLowerCase().endsWith('.mp3') ? 'audio' : 'video');
  player.style.cssText = 'display:block;max-width:85vw;max-height:75vh;margin:12px auto';
  player.controls = true;
  player.src = url;
  const close = document.createElement('button');
  close.className = 'seg-btn';
  close.textContent = '??ng b?n xu?t';
  close.onclick = () => dialog.close();
  dialog.onclose = () => { player.pause(); dialog.remove(); };
  dialog.append(filename, player, close);
  document.body.append(dialog);
  dialog.showModal();
  player.play().catch(() => {});
}

async function loadRecentTkOutputs() {
  try {
    const res = await fetch('/api/outputs?kind=audio,mp4');
    if (!res.ok) return;
    const data = await res.json();
    const list = $('tkRecentList');
    if (!data.files?.length) {
      list.innerHTML = '<div class="empty-hint">Chưa có tệp MP3 hoặc MP4 nào được xuất.</div>';
      return;
    }
    list.innerHTML = '';
    for (const f of data.files.slice(0, 15)) {
      const item = document.createElement('div');
      item.className = 'recent-item';
      item.innerHTML = `
        <div class="recent-item-title" title="${f.filename}">${f.filename}</div>
        <div class="recent-item-meta">
          <span>${f.kind === 'audio' ? 'MP3' : 'MP4'} • ${formatBytes(f.size)}</span>
          <span>${new Date(f.mtimeMs).toLocaleTimeString('vi-VN')}</span>
        </div>
        <div class="recent-item-actions">
          <button class="btn btn-primary btn-xs btn-play" type="button">Nghe / Xem</button>
          <a class="btn btn-ghost btn-xs" href="${f.url}?download=1" download="${f.filename}">Tải</a>
          <button class="btn btn-ghost btn-xs btn-folder" type="button">Thư mục</button>
        </div>
      `;
      item.querySelector('.btn-play').addEventListener('click', () =>
        previewExportedTkFile(f.url, f.filename)
      );
      item.querySelector('.btn-folder').addEventListener('click', () =>
        fetch('/api/open-output', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: f.filename }),
        })
      );
      list.appendChild(item);
    }
  } catch {
    // ignore
  }
}

$('btnRefreshTkOutputs').addEventListener('click', loadRecentTkOutputs);

window.addEventListener('studio-tab-change', (e) => {
  if (e.detail?.tab !== 'tiktok') {
    tkVideo.pause();
    $('btnTkPlayPause').textContent = '▶ Phát đoạn cắt';
  } else {
    loadRecentTkOutputs();
  }
});

﻿const controls = [
  ['brightness','Độ sáng',50,150],
  ['contrast','Tương phản',50,150],
  ['saturation','Bão hòa',0,200],
  ['zoom','Phóng giữa khung',100,200],
  ['speed','Tốc độ',50,200],
];
const original = {brightness:100, contrast:100, saturation:100, zoom:100, speed:100, mirror:false};
let edit = original;
let comparing = false;
const past = [], future = [];
const looks = {'Gốc':[100,100,100], 'Trong trẻo':[109,103,110], 'Rực rỡ':[103,115,140], 'Đen trắng':[102,118,0]};
function commitEdit(next) {
  comparing = false;
  if (Object.keys(original).some(k => next[k] !== edit[k])) {
    past.push(edit);
    if (past.length > 80) past.shift();
    future.length = 0;
    edit = next;
  }
  syncTkUi();
}
for (const [name, values] of Object.entries(looks)) {
  const button = document.createElement('button');
  button.className = 'seg-btn';
  button.textContent = name;
  button.onclick = () => {
    const [brightness,contrast,saturation] = values;
    commitEdit({...edit,brightness,contrast,saturation});
  };
  $('looks').append(button);
}
for (const [key,title,min,max] of controls) {
  const row = document.createElement('div');
  row.innerHTML = '<label for="'+key+'Edit">'+title+'<output id="'+key+'Value"></output></label><input type="range" id="'+key+'Edit" min="'+min+'" max="'+max+'" step="'+(key==='speed'?5:1)+'">';
  $('editSliders').append(row);
  const slider = $(key+'Edit');
  slider.oninput = () => {
    comparing = false;
    renderEdit({...edit,[key]:slider.valueAsNumber});
  };
  slider.onchange = () => commitEdit({...edit,[key]:slider.valueAsNumber});
}
$('mirror').onclick = () => commitEdit({...edit,mirror:!edit.mirror});
$('resetEdit').onclick = () => commitEdit(original);
$('compare').onclick = () => { comparing = !comparing; renderEdit(); };
function restoreEdit(from,to) {
  if (!from.length) return;
  to.push(edit);
  edit = from.pop();
  comparing = false;
  syncTkUi();
}
$('undoEdit').onclick = () => restoreEdit(past,future);
$('redoEdit').onclick = () => restoreEdit(future,past);
function renderEdit(current = edit) {
  const active = tkState.format === 'mp4';
  const view = active && !comparing ? current : original;
  const scale = view.zoom/100;
  tkVideo.style.transform = 'scale('+(view.mirror?-scale:scale)+','+scale+')';
  tkVideo.style.clipPath = 'inset('+(50-50/scale)+'%)';
  tkVideo.style.filter = 'brightness('+view.brightness+'%) contrast('+view.contrast+'%) saturate('+view.saturation+'%)';
  tkVideo.defaultPlaybackRate = tkVideo.playbackRate = view.speed/100;
  for (const [key] of controls) {
    $(key+'Edit').value = current[key];
    $(key+'Value').textContent = key==='speed' ? (current[key]/100).toFixed(2)+'×' : current[key]+'%';
  }
  for (const button of $('looks').children) {
    const [b,c,s] = looks[button.textContent];
    button.classList.toggle('active', b===current.brightness && c===current.contrast && s===current.saturation);
  }
  $('mirror').classList.toggle('active',current.mirror);
  $('compare').textContent = comparing ? 'Trở lại bản chỉnh' : 'Xem bản gốc';
  $('undoEdit').disabled = !past.length;
  $('redoEdit').disabled = !future.length;
  const changed = Object.keys(original).some(k => current[k] !== original[k]);
  const accurate = changed || tkState.muteAudio || tkState.volume!==100 || tkState.fadeIn || tkState.fadeOut;
  $('selTkMp4Mode').disabled = !!accurate;
  $('selTkMp4Mode').value = accurate ? 'accurate' : tkState.mp4Mode;
  const seconds = Math.max(0,tkState.trimEnd-tkState.trimStart)*100/current.speed;
  $('editSummary').textContent = (comparing?'Đang xem hình gốc · ':'')+'Bản xuất '+seconds.toFixed(2)+' giây'+(accurate?' · Mã hóa H.264':'');
}

// Initialize
syncTkUi();
loadRecentTkOutputs();
requestAnimationFrame(tkRenderLoop);
