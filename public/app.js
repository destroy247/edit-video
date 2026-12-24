import {
  VideoEffectRenderer,
  computeClientPlacement,
  sampleVideoColorAtCanvasPoint,
} from '/webgl-renderer.js';

const $ = (id) => document.getElementById(id);

const state = {
  media: null, // { id, originalName, probe, mediaUrl }
  settings: {
    outWidth: 720,
    outHeight: 1280,
    fps: 30,
    scale: 100,
    posX: 0,
    posY: 0,
    rotation: 0,
    flipH: false,
    flipV: false,
    keyMode: 'none',
    keyColor: '#00ff00',
    keySimilarity: 0.18,
    keyBlend: 0.08,
    keyDespill: 0.5,
    fadeMode: 'top',
    fadeStart: 43,
    fadeBottom: 15,
    fadeFeather: 21,
    opacity: 100,
    blur: 0,
    trimStart: 0,
    trimEnd: 0,
    fadeIn: 0,
    fadeOut: 0,
    mute: false,
    volume: 100,
    format: 'webm-vp9',
    quality: 'balanced',
  },
  eyedropperActive: false,
  backdropMode: 'idol',
  previewMute: false,
  currentJobId: null,
  pollTimer: null,
  verifyingOutputUrl: null,
};

const sourceVideo = $('sourceVideo');
const previewCanvas = $('previewCanvas');
const exportedPreviewVideo = $('exportedPreviewVideo');
const renderer = new VideoEffectRenderer(previewCanvas);

let rafId = null;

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

function getSourceDims() {
  const w = sourceVideo.videoWidth || state.media?.probe?.width || 720;
  const h = sourceVideo.videoHeight || state.media?.probe?.height || 1280;
  return { w, h };
}

function alignVideo(mode) {
  const { w, h } = getSourceDims();
  const { outWidth, outHeight, rotation } = state.settings;
  const swap = rotation === 90 || rotation === 270;
  const effW = swap ? h : w;
  const effH = swap ? w : h;

  const baseScale = outWidth / effW;
  const naturalHAt100 = effH * baseScale;

  if (mode === 'center') {
    state.settings.posX = 0;
    state.settings.posY = 0;
  } else if (mode === 'fit') {
    const fitPct = Math.min(100, (outHeight / naturalHAt100) * 100);
    state.settings.scale = Math.max(10, Math.round(fitPct));
    state.settings.posX = 0;
    state.settings.posY = 0;
  } else if (mode === 'fill') {
    const fillPct = Math.max(100, (outHeight / naturalHAt100) * 100);
    state.settings.scale = Math.min(300, Math.round(fillPct));
    state.settings.posX = 0;
    state.settings.posY = 0;
  } else if (mode === 'bottom') {
    state.settings.scale = 100;
    state.settings.posX = 0;
    const placement = computeClientPlacement(w, h, outWidth, outHeight, state.settings);
    const offsetPx = (outHeight - placement.drawH) / 2;
    state.settings.posY = Number(((offsetPx / outHeight) * 100).toFixed(1));
  } else if (mode === 'top') {
    state.settings.scale = 100;
    state.settings.posX = 0;
    const placement = computeClientPlacement(w, h, outWidth, outHeight, state.settings);
    const offsetPx = -(outHeight - placement.drawH) / 2;
    state.settings.posY = Number(((offsetPx / outHeight) * 100).toFixed(1));
  }
  syncUiFromState();
}

function applyPreset(name) {
  document.querySelectorAll('.preset-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.preset === name);
  });

  const s = state.settings;
  s.outWidth = 720;
  s.outHeight = 1280;
  s.fps = 30;
  s.rotation = 0;
  s.flipH = false;
  s.flipV = false;
  s.blur = 0;

  if (name === 'xuanma') {
    s.keyMode = 'none';
    s.fadeMode = 'top';
    s.fadeStart = 43;
    s.fadeFeather = 21;
    s.opacity = 100;
    alignVideo('bottom');
  } else if (name === 'fade-top-third') {
    s.keyMode = 'none';
    s.fadeMode = 'top';
    s.fadeStart = 33;
    s.fadeFeather = 20;
    s.opacity = 100;
    alignVideo('bottom');
  } else if (name === 'bottom-third-only') {
    s.keyMode = 'none';
    s.fadeMode = 'top';
    s.fadeStart = 55;
    s.fadeFeather = 18;
    s.opacity = 100;
    alignVideo('bottom');
  } else if (name === 'black-luma') {
    s.keyMode = 'black';
    s.keySimilarity = 0.14;
    s.keyBlend = 0.08;
    s.fadeMode = 'top';
    s.fadeStart = 25;
    s.fadeFeather = 20;
    s.opacity = 100;
    alignVideo('bottom');
  } else if (name === 'green-chroma') {
    s.keyMode = 'green';
    s.keySimilarity = 0.22;
    s.keyBlend = 0.08;
    s.keyDespill = 0.55;
    s.fadeMode = 'none';
    s.opacity = 100;
    alignVideo('bottom');
  } else if (name === 'full-soft') {
    s.keyMode = 'none';
    s.fadeMode = 'top';
    s.fadeStart = 25;
    s.fadeFeather = 25;
    s.opacity = 65;
    alignVideo('fill');
  }

  syncUiFromState();
}

function syncUiFromState() {
  const s = state.settings;
  $('phoneFrame').style.setProperty('--aspect', `${s.outWidth} / ${s.outHeight}`);
  $('aspectPreset').value = `${s.outWidth}x${s.outHeight}`;
  $('fpsSelect').value = String(s.fps);

  $('rngScale').value = s.scale;
  $('valScale').textContent = `${Math.round(s.scale)}%`;
  $('rngPosX').value = s.posX;
  $('valPosX').textContent = `${Number(s.posX).toFixed(1)}%`;
  $('rngPosY').value = s.posY;
  $('valPosY').textContent = `${Number(s.posY).toFixed(1)}%`;

  $('btnFlipH').classList.toggle('active', s.flipH);
  $('btnFlipV').classList.toggle('active', s.flipV);

  // Keying controls
  document.querySelectorAll('#keyModeGroup .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.key === s.keyMode);
  });
  $('keyControlsBox').classList.toggle('hidden', s.keyMode === 'none');
  $('customColorRow').classList.toggle('hidden', s.keyMode !== 'custom');
  $('despillRow').classList.toggle(
    'hidden',
    s.keyMode === 'black' || s.keyMode === 'white' || s.keyMode === 'none'
  );
  $('inpKeyColor').value = s.keyColor;
  $('rngKeySim').value = s.keySimilarity;
  $('valKeySim').textContent = Number(s.keySimilarity).toFixed(2);
  $('rngKeyBlend').value = s.keyBlend;
  $('valKeyBlend').textContent = Number(s.keyBlend).toFixed(2);
  $('rngKeyDespill').value = Math.round(s.keyDespill * 100);
  $('valKeyDespill').textContent = `${Math.round(s.keyDespill * 100)}%`;

  // Fade & Opacity & Blur
  document.querySelectorAll('#fadeModeGroup .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.fade === s.fadeMode);
  });
  $('fadeSlidersBox').classList.toggle('hidden', s.fadeMode === 'none');
  $('fadeRatioRow').classList.toggle('hidden', s.fadeMode === 'none');
  $('fadeBottomRow').classList.toggle('hidden', s.fadeMode !== 'top-bottom');

  $('lblFadeStart').textContent =
    s.fadeMode === 'bottom'
      ? 'Vị trí cắt mờ dưới'
      : s.fadeMode === 'vignette'
      ? 'Độ co viền ngoài'
      : 'Vị trí cắt mờ trên';

  $('rngFadeStart').value = s.fadeStart;
  $('valFadeStart').textContent = `${Math.round(s.fadeStart)}%`;
  $('rngFadeBottom').value = s.fadeBottom;
  $('valFadeBottom').textContent = `${Math.round(s.fadeBottom)}%`;
  $('rngFadeFeather').value = s.fadeFeather;
  $('valFadeFeather').textContent = `${Math.round(s.fadeFeather)}%`;
  $('rngOpacity').value = s.opacity;
  $('valOpacity').textContent = `${Math.round(s.opacity)}%`;
  $('rngBlur').value = s.blur;
  $('valBlur').textContent = `${Number(s.blur).toFixed(1)} px`;

  // Trim & Audio & Export
  $('inpTrimStart').value = Number(s.trimStart).toFixed(1);
  $('inpTrimEnd').value = Number(s.trimEnd).toFixed(1);
  $('rngFadeIn').value = s.fadeIn;
  $('valFadeIn').textContent = `${Number(s.fadeIn).toFixed(1)}s`;
  $('rngFadeOut').value = s.fadeOut;
  $('valFadeOut').textContent = `${Number(s.fadeOut).toFixed(1)}s`;
  $('chkKeepAudio').checked = !s.mute;
  $('rngVolume').value = s.volume;
  $('rngVolume').disabled = s.mute;
  $('valVolume').textContent = `${Math.round(s.volume)}%`;
  $('exportFormat').value = s.format;
  $('exportQuality').value = s.quality;

  updateGuideLines();
  updateTrimVisuals();
}

function updateGuideLines() {
  const showGuides = $('chkShowGuides').checked && !state.verifyingOutputUrl;
  const showThirds = $('chkShowThirds').checked;
  $('thirdsGrid').classList.toggle('hidden', !showThirds);

  const s = state.settings;
  const cutEl = $('fadeCutGuide');
  const featherEl = $('fadeFeatherGuide');
  const botEl = $('fadeBottomGuide');

  if (!showGuides || s.fadeMode === 'none' || s.fadeMode === 'vignette') {
    cutEl.classList.add('hidden');
    featherEl.classList.add('hidden');
    botEl.classList.add('hidden');
    return;
  }

  cutEl.classList.remove('hidden');
  featherEl.classList.remove('hidden');

  if (s.fadeMode === 'top') {
    const cutPct = s.fadeStart;
    const endPct = Math.min(100, s.fadeStart + s.fadeFeather);
    cutEl.style.top = `${cutPct}%`;
    featherEl.style.top = `${endPct}%`;
    $('cutGuideLabel').textContent = `Vùng ẩn trên: ${Math.round(cutPct)}%`;
    $('featherGuideLabel').textContent = `Chuyển mờ đến: ${Math.round(endPct)}%`;
    botEl.classList.add('hidden');
  } else if (s.fadeMode === 'bottom') {
    const cutPct = 100 - s.fadeStart;
    const endPct = Math.max(0, 100 - (s.fadeStart + s.fadeFeather));
    cutEl.style.top = `${cutPct}%`;
    featherEl.style.top = `${endPct}%`;
    $('cutGuideLabel').textContent = `Vùng ẩn dưới: ${Math.round(s.fadeStart)}%`;
    $('featherGuideLabel').textContent = `Chuyển mờ: ${Math.round(s.fadeFeather)}%`;
    botEl.classList.add('hidden');
  } else if (s.fadeMode === 'top-bottom') {
    const cutPct = s.fadeStart;
    const endPct = Math.min(100, s.fadeStart + s.fadeFeather);
    cutEl.style.top = `${cutPct}%`;
    featherEl.style.top = `${endPct}%`;
    $('cutGuideLabel').textContent = `Cắt trên: ${Math.round(cutPct)}%`;
    $('featherGuideLabel').textContent = `Chuyển mờ: ${Math.round(endPct)}%`;
    botEl.classList.remove('hidden');
    botEl.style.top = `${100 - s.fadeBottom}%`;
    $('bottomGuideLabel').textContent = `Cắt dưới: ${Math.round(s.fadeBottom)}%`;
  }
}

function updateTrimVisuals() {
  const dur = state.media?.probe?.duration || 0;
  if (dur <= 0) {
    $('trimHighlight').style.left = '0%';
    $('trimHighlight').style.width = '100%';
    $('trimHandleStart').style.left = '0%';
    $('trimHandleEnd').style.left = '100%';
    return;
  }
  const sPct = Math.max(0, Math.min(100, (state.settings.trimStart / dur) * 100));
  const ePct = Math.max(sPct, Math.min(100, (state.settings.trimEnd / dur) * 100));
  $('trimHighlight').style.left = `${sPct}%`;
  $('trimHighlight').style.width = `${ePct - sPct}%`;
  $('trimHandleStart').style.left = `${sPct}%`;
  $('trimHandleEnd').style.left = `${ePct}%`;
}

function updateBackdrop(mode) {
  state.backdropMode = mode;
  const layer = $('backdropLayer');
  const mock = $('mockIdolScene');
  const customImg = $('customBackdropImg');

  layer.className = 'backdrop-layer';
  mock.classList.add('hidden');
  customImg.classList.add('hidden');

  if (mode === 'idol') {
    layer.classList.add('backdrop-idol');
    mock.classList.remove('hidden');
  } else if (mode === 'custom-image') {
    layer.classList.add('backdrop-black');
    if (customImg.src) {
      customImg.classList.remove('hidden');
    } else {
      $('customBackdropInput').click();
    }
  } else if (mode === 'checker') {
    layer.classList.add('backdrop-checker');
  } else if (mode === 'black' || mode === 'alpha') {
    layer.classList.add('backdrop-black');
  } else if (mode === 'white') {
    layer.classList.add('backdrop-white');
  }
}

function computeTemporalFadeFactor(currentTime, duration, settings) {
  const dur = Math.max(0.05, Number(duration) || 0.05);
  const clipStart = Math.max(0, Math.min(dur - 0.05, Number(settings.trimStart) || 0));
  const rawEnd = Number(settings.trimEnd) || 0;
  const clipEnd = rawEnd > clipStart ? Math.min(rawEnd, dur) : dur;
  const clipDur = Math.max(0.05, clipEnd - clipStart);
  const relT = Math.max(0, Math.min(clipDur, currentTime - clipStart));

  const fadeIn = Math.max(0, Number(settings.fadeIn) || 0);
  const fadeOut = Math.max(0, Number(settings.fadeOut) || 0);
  const effIn = fadeIn > 0.01 ? Math.min(fadeIn, clipDur) : 0;
  const effOut = fadeOut > 0.01 ? Math.min(fadeOut, clipDur) : 0;

  const inFactor = effIn > 0 ? Math.min(1, relT / effIn) : 1;
  const outFactor = effOut > 0 ? Math.min(1, Math.max(0, clipDur - relT) / effOut) : 1;
  return Math.max(0, Math.min(1, inFactor * outFactor));
}

function renderLoop() {
  if (!state.verifyingOutputUrl) {
    const viewMode = state.backdropMode === 'alpha' ? 'alpha' : 'normal';

    if (state.media && sourceVideo.duration) {
      const dur = sourceVideo.duration || state.media.probe.duration || 0;
      const clipStart = Math.max(0, Number(state.settings.trimStart) || 0);
      const rawEnd = Number(state.settings.trimEnd) || 0;
      const clipEnd = rawEnd > clipStart ? Math.min(rawEnd, dur) : dur;

      if (!sourceVideo.paused) {
        const curNow = sourceVideo.currentTime || 0;
        if (curNow < clipStart - 0.05 || curNow >= clipEnd - 0.02) {
          sourceVideo.currentTime = clipStart;
        }
      }

      const cur = sourceVideo.currentTime || 0;
      const fadeFactor = computeTemporalFadeFactor(cur, dur, state.settings);
      const effectiveSettings =
        fadeFactor < 0.999
          ? { ...state.settings, opacity: state.settings.opacity * fadeFactor }
          : state.settings;

      renderer.render(sourceVideo, effectiveSettings, viewMode);

      sourceVideo.muted = state.previewMute || state.settings.mute;
      sourceVideo.volume = Math.max(
        0,
        Math.min(1, (Number(state.settings.volume ?? 100) / 100) * fadeFactor)
      );

      $('seekSlider').value = String(cur);
      $('timeReadout').textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
    } else {
      renderer.render(sourceVideo, state.settings, viewMode);
    }
  }
  rafId = requestAnimationFrame(renderLoop);
}

async function loadUploadedMediaIntoVideoStudio(data) {
  exitVerificationPreview();
  state.media = data;
  const p = data.probe;

  $('videoInfoBox').classList.remove('hidden');
  $('videoFileName').textContent = data.originalName;
  const badges = [
    `${p.width}×${p.height}`,
    `${p.duration.toFixed(1)}s`,
    `${Math.round(p.fps)} fps`,
    p.codec.toUpperCase(),
    p.hasAudio ? 'Có âm thanh' : 'Không âm thanh',
  ];
  if (p.hasAlpha) badges.push('Có Alpha');

  $('videoBadges').innerHTML = badges
    .map((b) => `<span class="info-badge ${b === 'Có Alpha' ? 'alpha' : ''}">${b}</span>`)
    .join('');

  const baseName = data.originalName.replace(/\.[^.]+$/, '');
  $('inpOutputName').value = `${baseName}_effect`;

  state.settings.trimStart = 0;
  state.settings.trimEnd = Number(p.duration.toFixed(2));
  $('inpTrimStart').max = p.duration.toFixed(2);
  $('inpTrimEnd').max = p.duration.toFixed(2);
  $('seekSlider').max = String(p.duration || 1);
  $('seekSlider').disabled = false;
  $('btnPlayPause').disabled = false;
  $('btnExport').disabled = false;
  $('emptyStageHint').classList.add('hidden');

  let playUrl = data.mediaUrl;
  if (!p.browserCompatible) {
    setStatusBadge('Đang tạo bản xem thử...', 'busy');
    try {
      const res = await fetch(`/api/make-preview/${data.id}`, { method: 'POST' });
      if (res.ok) {
        const prev = await res.json();
        playUrl = prev.previewUrl;
      }
    } catch {
      // fallback to raw url
    }
  }

  sourceVideo.src = playUrl;
  sourceVideo.loop = true;
  sourceVideo.muted = state.previewMute;
  sourceVideo.onloadedmetadata = () => {
    alignVideo('bottom');
    sourceVideo.currentTime = 0;
    sourceVideo.play().catch(() => {});
    $('btnPlayPause').textContent = '⏸ Tạm dừng';
    setStatusBadge('Đã sẵn sàng chỉnh sửa');
  };
}

// Upload flow with progress
function uploadVideoFile(file) {
  if (!file) return;
  exitVerificationPreview();
  $('uploadProgressBox').classList.remove('hidden');
  $('uploadProgressFill').style.width = '0%';
  $('uploadProgressText').textContent = 'Đang tải video lên...';
  setStatusBadge('Đang tải video...', 'busy');

  const xhr = new XMLHttpRequest();
  xhr.open('POST', `/api/upload?filename=${encodeURIComponent(file.name)}`);
  xhr.setRequestHeader('Content-Type', 'application/octet-stream');

  xhr.upload.onprogress = (e) => {
    if (e.lengthComputable) {
      const pct = Math.round((e.loaded / e.total) * 100);
      $('uploadProgressFill').style.width = `${pct}%`;
      $('uploadProgressText').textContent = `Đang tải lên... ${pct}%`;
    }
  };

  xhr.onload = async () => {
    $('uploadProgressBox').classList.add('hidden');
    if (xhr.status < 200 || xhr.status >= 300) {
      let msg = 'Tải video thất bại.';
      try {
        msg = JSON.parse(xhr.responseText).error || msg;
      } catch {
        // ignore
      }
      setStatusBadge('Lỗi tải video', 'err');
      alert(msg);
      return;
    }

    const data = JSON.parse(xhr.responseText);
    await loadUploadedMediaIntoVideoStudio(data);
  };

  xhr.onerror = () => {
    $('uploadProgressBox').classList.add('hidden');
    setStatusBadge('Lỗi kết nối', 'err');
    alert('Không thể kết nối tới máy chủ.');
  };

  xhr.send(file);
}

// Drag & Drop + File input
const dropZone = $('dropZone');
dropZone.addEventListener('click', () => $('fileInput').click());
dropZone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') $('fileInput').click();
});
dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('dragover');
});
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('dragover');
  if (e.dataTransfer.files?.length) {
    uploadVideoFile(e.dataTransfer.files[0]);
  }
});
$('fileInput').addEventListener('change', (e) => {
  if (e.target.files?.length) {
    uploadVideoFile(e.target.files[0]);
    e.target.value = '';
  }
});

// Canvas Drag to move, Wheel to zoom, Click for Eyedropper
let canvasDrag = null;
previewCanvas.addEventListener('pointerdown', (e) => {
  if (!state.media || state.verifyingOutputUrl) return;
  const rect = previewCanvas.getBoundingClientRect();

  if (state.eyedropperActive) {
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const picked = sampleVideoColorAtCanvasPoint(sourceVideo, nx, ny, state.settings);
    if (picked) {
      state.settings.keyColor = picked;
      state.eyedropperActive = false;
      previewCanvas.classList.remove('eyedropper');
      $('btnEyedropper').textContent = '🎯 Chấm trên video';
      syncUiFromState();
    }
    return;
  }

  canvasDrag = {
    startX: e.clientX,
    startY: e.clientY,
    origPosX: state.settings.posX,
    origPosY: state.settings.posY,
    width: rect.width,
    height: rect.height,
  };
  previewCanvas.classList.add('dragging');
  previewCanvas.setPointerCapture(e.pointerId);
});

previewCanvas.addEventListener('pointermove', (e) => {
  if (!canvasDrag) return;
  const dxPct = ((e.clientX - canvasDrag.startX) / canvasDrag.width) * 100;
  const dyPct = ((e.clientY - canvasDrag.startY) / canvasDrag.height) * 100;
  state.settings.posX = Number(Math.max(-80, Math.min(80, canvasDrag.origPosX + dxPct)).toFixed(1));
  state.settings.posY = Number(Math.max(-80, Math.min(80, canvasDrag.origPosY + dyPct)).toFixed(1));
  syncUiFromState();
});

previewCanvas.addEventListener('pointerup', (e) => {
  if (canvasDrag) {
    canvasDrag = null;
    previewCanvas.classList.remove('dragging');
    try {
      previewCanvas.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  }
});

previewCanvas.addEventListener(
  'wheel',
  (e) => {
    if (!state.media || state.verifyingOutputUrl) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 4 : -4;
    state.settings.scale = Math.max(10, Math.min(300, Math.round(state.settings.scale + delta)));
    syncUiFromState();
  },
  { passive: false }
);

// Draggable Fade Guide Lines
function setupGuideDrag(el, handleType) {
  let dragging = false;
  el.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    dragging = true;
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const frameRect = $('phoneFrame').getBoundingClientRect();
    const pct = Math.max(0, Math.min(100, ((e.clientY - frameRect.top) / frameRect.height) * 100));
    const s = state.settings;

    if (handleType === 'cut') {
      if (s.fadeMode === 'bottom') {
        s.fadeStart = Math.round(Math.max(0, Math.min(90, 100 - pct)));
      } else {
        s.fadeStart = Math.round(Math.max(0, Math.min(90, pct)));
      }
    } else if (handleType === 'feather') {
      if (s.fadeMode === 'bottom') {
        const endFromBottom = 100 - pct;
        s.fadeFeather = Math.round(Math.max(0, Math.min(60, endFromBottom - s.fadeStart)));
      } else {
        s.fadeFeather = Math.round(Math.max(0, Math.min(60, pct - s.fadeStart)));
      }
    } else if (handleType === 'bottom') {
      s.fadeBottom = Math.round(Math.max(0, Math.min(60, 100 - pct)));
    }
    syncUiFromState();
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

setupGuideDrag($('fadeCutGuide'), 'cut');
setupGuideDrag($('fadeFeatherGuide'), 'feather');
setupGuideDrag($('fadeBottomGuide'), 'bottom');

// Draggable Trim Handles
function setupTrimHandle(el, isStart) {
  let dragging = false;
  el.addEventListener('pointerdown', (e) => {
    if (!state.media) return;
    e.stopPropagation();
    dragging = true;
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!dragging || !state.media) return;
    const dur = state.media.probe.duration || 0;
    if (dur <= 0) return;
    const rect = $('timelineWrap').getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const t = Number((ratio * dur).toFixed(1));
    if (isStart) {
      state.settings.trimStart = Math.min(t, Math.max(0, state.settings.trimEnd - 0.2));
    } else {
      state.settings.trimEnd = Math.max(t, Math.min(dur, state.settings.trimStart + 0.2));
    }
    syncUiFromState();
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
setupTrimHandle($('trimHandleStart'), true);
setupTrimHandle($('trimHandleEnd'), false);

// Toolbar & Playback Events
$('backdropSelect').addEventListener('change', (e) => updateBackdrop(e.target.value));
$('customBackdropInput').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  $('customBackdropImg').src = url;
  $('backdropSelect').value = 'custom-image';
  updateBackdrop('custom-image');
});

$('chkShowGuides').addEventListener('change', updateGuideLines);
$('chkShowThirds').addEventListener('change', updateGuideLines);
$('btnResetTransform').addEventListener('click', () => alignVideo('bottom'));

$('btnPlayPause').addEventListener('click', () => {
  if (!state.media) return;
  if (sourceVideo.paused) {
    sourceVideo.play().catch(() => {});
    $('btnPlayPause').textContent = '⏸ Tạm dừng';
  } else {
    sourceVideo.pause();
    $('btnPlayPause').textContent = '▶ Phát';
  }
});

$('seekSlider').addEventListener('input', (e) => {
  if (!state.media) return;
  sourceVideo.currentTime = Number(e.target.value);
});

$('btnPreviewMute').addEventListener('click', () => {
  state.previewMute = !state.previewMute;
  sourceVideo.muted = state.previewMute;
  $('btnPreviewMute').textContent = state.previewMute ? '🔇' : '🔊';
});

// Preset buttons
document.querySelectorAll('.preset-btn').forEach((btn) => {
  btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
});

// Right Panel Controls
$('aspectPreset').addEventListener('change', (e) => {
  const [w, h] = e.target.value.split('x').map(Number);
  state.settings.outWidth = w;
  state.settings.outHeight = h;
  syncUiFromState();
});

$('fpsSelect').addEventListener('change', (e) => {
  state.settings.fps = Number(e.target.value);
});

$('rngScale').addEventListener('input', (e) => {
  state.settings.scale = Number(e.target.value);
  syncUiFromState();
});
$('rngPosX').addEventListener('input', (e) => {
  state.settings.posX = Number(e.target.value);
  syncUiFromState();
});
$('rngPosY').addEventListener('input', (e) => {
  state.settings.posY = Number(e.target.value);
  syncUiFromState();
});

document.querySelectorAll('[data-align]').forEach((btn) => {
  btn.addEventListener('click', () => alignVideo(btn.dataset.align));
});

$('btnFlipH').addEventListener('click', () => {
  state.settings.flipH = !state.settings.flipH;
  syncUiFromState();
});
$('btnFlipV').addEventListener('click', () => {
  state.settings.flipV = !state.settings.flipV;
  syncUiFromState();
});
$('btnRotate90').addEventListener('click', () => {
  state.settings.rotation = (state.settings.rotation + 90) % 360;
  syncUiFromState();
});

// Keying controls
document.querySelectorAll('#keyModeGroup .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.settings.keyMode = btn.dataset.key;
    state.eyedropperActive = false;
    previewCanvas.classList.remove('eyedropper');
    syncUiFromState();
  });
});

$('inpKeyColor').addEventListener('input', (e) => {
  state.settings.keyColor = e.target.value;
});

$('btnEyedropper').addEventListener('click', () => {
  state.eyedropperActive = !state.eyedropperActive;
  previewCanvas.classList.toggle('eyedropper', state.eyedropperActive);
  $('btnEyedropper').textContent = state.eyedropperActive
    ? 'Click vào màu nền trên video...'
    : '🎯 Chấm trên video';
});

$('rngKeySim').addEventListener('input', (e) => {
  state.settings.keySimilarity = Number(e.target.value);
  syncUiFromState();
});
$('rngKeyBlend').addEventListener('input', (e) => {
  state.settings.keyBlend = Number(e.target.value);
  syncUiFromState();
});
$('rngKeyDespill').addEventListener('input', (e) => {
  state.settings.keyDespill = Number(e.target.value) / 100;
  syncUiFromState();
});

// Fade & Opacity & Blur controls
document.querySelectorAll('#fadeModeGroup .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.settings.fadeMode = btn.dataset.fade;
    syncUiFromState();
  });
});

document.querySelectorAll('[data-faderatio]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const [cut, feather] = btn.dataset.faderatio.split(',').map(Number);
    if (state.settings.fadeMode === 'none') state.settings.fadeMode = 'top';
    state.settings.fadeStart = cut;
    state.settings.fadeFeather = feather;
    syncUiFromState();
  });
});

$('rngFadeStart').addEventListener('input', (e) => {
  state.settings.fadeStart = Number(e.target.value);
  syncUiFromState();
});
$('rngFadeBottom').addEventListener('input', (e) => {
  state.settings.fadeBottom = Number(e.target.value);
  syncUiFromState();
});
$('rngFadeFeather').addEventListener('input', (e) => {
  state.settings.fadeFeather = Number(e.target.value);
  syncUiFromState();
});
$('rngOpacity').addEventListener('input', (e) => {
  state.settings.opacity = Number(e.target.value);
  syncUiFromState();
});
$('rngBlur').addEventListener('input', (e) => {
  state.settings.blur = Number(e.target.value);
  syncUiFromState();
});

// Trim, Audio, Format
$('inpTrimStart').addEventListener('change', (e) => {
  const dur = state.media?.probe?.duration || 9999;
  state.settings.trimStart = Math.max(0, Math.min(Number(e.target.value) || 0, dur - 0.1));
  syncUiFromState();
});
$('inpTrimEnd').addEventListener('change', (e) => {
  const dur = state.media?.probe?.duration || 9999;
  state.settings.trimEnd = Math.max(
    state.settings.trimStart + 0.1,
    Math.min(Number(e.target.value) || dur, dur)
  );
  syncUiFromState();
});
$('rngFadeIn').addEventListener('input', (e) => {
  state.settings.fadeIn = Number(e.target.value);
  syncUiFromState();
});
$('rngFadeOut').addEventListener('input', (e) => {
  state.settings.fadeOut = Number(e.target.value);
  syncUiFromState();
});
$('chkKeepAudio').addEventListener('change', (e) => {
  state.settings.mute = !e.target.checked;
  syncUiFromState();
});
$('rngVolume').addEventListener('input', (e) => {
  state.settings.volume = Number(e.target.value);
  syncUiFromState();
});
$('exportFormat').addEventListener('change', (e) => {
  state.settings.format = e.target.value;
});
$('exportQuality').addEventListener('change', (e) => {
  state.settings.quality = e.target.value;
});

// Verification Preview Mode
function enterVerificationPreview(url, filename) {
  state.verifyingOutputUrl = url;
  if (state.backdropMode === 'alpha') {
    $('backdropSelect').value = 'idol';
    updateBackdrop('idol');
  }
  sourceVideo.pause();
  previewCanvas.classList.add('hidden');
  exportedPreviewVideo.src = url;
  exportedPreviewVideo.classList.remove('hidden');
  exportedPreviewVideo.play().catch(() => {});

  $('resultBanner').classList.remove('hidden');
  $('resultBannerText').textContent = `Đang xem thành phẩm: ${filename}`;
  $('bannerDownloadLink').href = `${url}?download=1`;
  $('bannerDownloadLink').download = filename;
  $('emptyStageHint').classList.add('hidden');
  updateGuideLines();
}

function exitVerificationPreview() {
  state.verifyingOutputUrl = null;
  exportedPreviewVideo.pause();
  exportedPreviewVideo.removeAttribute('src');
  exportedPreviewVideo.load();
  exportedPreviewVideo.classList.add('hidden');
  previewCanvas.classList.remove('hidden');
  $('resultBanner').classList.add('hidden');
  if (!state.media) {
    $('emptyStageHint').classList.remove('hidden');
  }
  updateGuideLines();
}

$('btnExitResultPreview').addEventListener('click', exitVerificationPreview);

// Export Execution
$('btnExport').addEventListener('click', async () => {
  if (!state.media) return;
  exitVerificationPreview();

  $('btnExport').disabled = true;
  $('exportDoneBox').classList.add('hidden');
  $('exportProgressBox').classList.remove('hidden');
  $('exportProgressFill').style.width = '0%';
  $('exportPercentText').textContent = '0%';
  $('exportStatusText').textContent = 'Đang khởi tạo FFmpeg...';
  $('exportMetaText').textContent = 'FPS: — • Tốc độ: —';
  setStatusBadge('Đang xuất video...', 'busy');

  try {
    const res = await fetch('/api/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mediaId: state.media.id,
        outputName: $('inpOutputName').value.trim(),
        settings: state.settings,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Không thể bắt đầu xuất video.');

    state.currentJobId = data.jobId;
    pollExportJob(data.jobId);
  } catch (err) {
    $('btnExport').disabled = false;
    $('exportProgressBox').classList.add('hidden');
    setStatusBadge('Lỗi xuất video', 'err');
    alert(err.message);
  }
});

function pollExportJob(jobId) {
  clearInterval(state.pollTimer);
  state.pollTimer = setInterval(async () => {
    try {
      const res = await fetch(`/api/jobs/${jobId}`);
      if (!res.ok) return;
      const job = await res.json();

      $('exportProgressFill').style.width = `${job.percent}%`;
      $('exportPercentText').textContent = `${job.percent}%`;
      $('exportMetaText').textContent = `FPS: ${job.fps || '—'} • Tốc độ: ${job.speed || '—'}`;

      if (job.status === 'completed') {
        clearInterval(state.pollTimer);
        state.currentJobId = null;
        $('btnExport').disabled = false;
        $('exportProgressBox').classList.add('hidden');
        $('exportDoneBox').classList.remove('hidden');
        setStatusBadge('Xuất video thành công!');

        const p = job.outputProbe;
        const dims = p ? `${p.width}×${p.height} ${p.codec.toUpperCase()}` : '';
        $('exportDoneMeta').textContent = `${job.outputFilename} • ${formatBytes(job.outputSize)} ${
          dims ? `• ${dims}` : ''
        }`;

        $('btnDownloadExported').href = `${job.outputUrl}?download=1`;
        $('btnDownloadExported').download = job.outputFilename;
        $('btnPreviewExported').onclick = () =>
          enterVerificationPreview(job.outputUrl, job.outputFilename);
        $('btnOpenExportedFolder').onclick = () => openOutputFolder(job.outputFilename);

        loadRecentOutputs();
      } else if (job.status === 'error' || job.status === 'cancelled') {
        clearInterval(state.pollTimer);
        state.currentJobId = null;
        $('btnExport').disabled = false;
        $('exportProgressBox').classList.add('hidden');
        if (job.status === 'error') {
          setStatusBadge('Xuất thất bại', 'err');
          alert(`Lỗi FFmpeg: ${job.error}`);
        } else {
          setStatusBadge('Đã hủy xuất');
        }
      }
    } catch {
      // ignore transient poll error
    }
  }, 400);
}

$('btnCancelExport').addEventListener('click', async () => {
  if (!state.currentJobId) return;
  await fetch(`/api/jobs/${state.currentJobId}/cancel`, { method: 'POST' });
});

async function openOutputFolder(filename = null) {
  await fetch('/api/open-output', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename }),
  });
}

$('btnOpenOutputTop').addEventListener('click', () => openOutputFolder());

async function loadRecentOutputs() {
  try {
    const res = await fetch('/api/outputs?kind=video');
    if (!res.ok) return;
    const data = await res.json();
    const list = $('recentOutputsList');
    if (!data.files?.length) {
      list.innerHTML = '<div class="empty-hint">Chưa có video nào được xuất.</div>';
      return;
    }
    list.innerHTML = '';
    for (const f of data.files.slice(0, 15)) {
      const item = document.createElement('div');
      item.className = 'recent-item';
      item.innerHTML = `
        <div class="recent-item-title" title="${f.filename}">${f.filename}</div>
        <div class="recent-item-meta">
          <span>${formatBytes(f.size)}</span>
          <span>${new Date(f.mtimeMs).toLocaleTimeString('vi-VN')}</span>
        </div>
        <div class="recent-item-actions">
          <button class="btn btn-primary btn-xs btn-view" type="button">Xem thử</button>
          <a class="btn btn-ghost btn-xs" href="${f.url}?download=1" download="${f.filename}">Tải</a>
          <button class="btn btn-ghost btn-xs btn-folder" type="button">Thư mục</button>
        </div>
      `;
      item.querySelector('.btn-view').addEventListener('click', () =>
        enterVerificationPreview(f.url, f.filename)
      );
      item.querySelector('.btn-folder').addEventListener('click', () =>
        openOutputFolder(f.filename)
      );
      list.appendChild(item);
    }
  } catch {
    // ignore
  }
}

$('btnRefreshOutputs').addEventListener('click', loadRecentOutputs);

// Mode tab switching (Video Effect Studio <-> Jar Studio <-> TikTok MP3/MP4 Studio)
function switchStudioTab(tab) {
  document.querySelectorAll('.mode-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  $('timelineStudioView').classList.toggle('hidden', tab !== 'timeline');
  $('videoStudioView').classList.toggle('hidden', tab !== 'video');
  $('jarStudioView').classList.toggle('hidden', tab !== 'jar');
  $('tiktokStudioView').classList.toggle('hidden', tab !== 'tiktok');

  if (tab !== 'video') {
    sourceVideo.pause();
    $('btnPlayPause').textContent = '▶ Phát';
  }
  window.dispatchEvent(new CustomEvent('studio-tab-change', { detail: { tab } }));
}

document.querySelectorAll('.mode-tab').forEach((tabBtn) => {
  tabBtn.addEventListener('click', () => switchStudioTab(tabBtn.dataset.tab));
});

window.addEventListener('load-media-into-video-studio', async (e) => {
  const data = e.detail;
  if (!data || !data.probe?.hasVideo) return;
  switchStudioTab('video');
  await loadUploadedMediaIntoVideoStudio(data);
});

// Initialize UI
syncUiFromState();
updateBackdrop('idol');
loadRecentOutputs();
rafId = requestAnimationFrame(renderLoop);

switchStudioTab('timeline');

