import {
  floodFillErase,
  autoRemoveOuterBackground,
  autoClearJarInterior,
  removeColorGlobal,
  applyEdgeDefringe,
  applyBrushStroke,
  computeAutoCropBounds,
} from '/jar-engine.js';

const $ = (id) => document.getElementById(id);

const jarState = {
  loaded: false,
  filename: 'hu-qua',
  fileSize: 0,
  width: 0,
  height: 0,
  origData: null, // Uint8ClampedArray
  workData: null, // Uint8ClampedArray
  undoStack: [],
  redoStack: [],
  tool: 'wand', // wand | erase | restore | pan
  spacePanning: false,
  tolerance: 32,
  feather: 14,
  glassAlphaPct: 0,
  contiguous: true,
  includeCheckerboard: true,
  brushSize: 28,
  brushSoftness: 0.35,
  backdrop: 'gifts',
  zoom: 1,
  panX: 0,
  panY: 0,
  comparingOriginal: false,
};

const jarCanvas = $('jarCanvas');
const jarCtx = jarCanvas.getContext('2d', { willReadFrequently: true });
const jarCanvasWrap = $('jarCanvasWrap');
const jarViewport = $('jarStageViewport');
const jarBrushCursor = $('jarBrushCursor');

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

function getTargetAlphaByte() {
  return Math.round((jarState.glassAlphaPct / 100) * 255);
}

function pushUndoSnapshot() {
  if (!jarState.workData) return;
  jarState.undoStack.push(new Uint8ClampedArray(jarState.workData));
  if (jarState.undoStack.length > 30) {
    jarState.undoStack.shift();
  }
  jarState.redoStack = [];
  updateUndoRedoButtons();
}

function updateUndoRedoButtons() {
  $('btnJarUndo').disabled = !jarState.loaded || jarState.undoStack.length === 0;
  $('btnJarRedo').disabled = !jarState.loaded || jarState.redoStack.length === 0;
}

function setJarActionsEnabled(enabled) {
  [
    'btnJarAutoAll',
    'btnJarAutoOuter',
    'btnJarAutoInterior',
    'btnJarAutoChecker',
    'btnJarRemoveWhite',
    'btnJarRemoveBlack',
    'btnJarCompareOrig',
    'btnJarResetOrig',
    'btnJarDefringe1',
    'btnJarDefringe2',
    'btnJarDecontam',
    'btnJarExport',
  ].forEach((id) => {
    const el = $(id);
    if (el) el.disabled = !enabled;
  });
  updateUndoRedoButtons();
}

function renderJarCanvas() {
  if (!jarState.loaded || !jarState.workData) return;
  const { width, height } = jarState;
  if (jarCanvas.width !== width || jarCanvas.height !== height) {
    jarCanvas.width = width;
    jarCanvas.height = height;
  }

  let srcBuf = jarState.comparingOriginal ? jarState.origData : jarState.workData;

  if (!jarState.comparingOriginal && jarState.backdrop === 'alpha') {
    const alphaBuf = new Uint8ClampedArray(srcBuf.length);
    for (let i = 0; i < srcBuf.length; i += 4) {
      const a = srcBuf[i + 3];
      alphaBuf[i] = a;
      alphaBuf[i + 1] = a;
      alphaBuf[i + 2] = a;
      alphaBuf[i + 3] = 255;
    }
    srcBuf = alphaBuf;
  }

  const imgData = new ImageData(srcBuf, width, height);
  jarCtx.putImageData(imgData, 0, 0);
}

function applyTransformCss() {
  jarCanvasWrap.style.transform = `translate(${jarState.panX}px, ${jarState.panY}px) scale(${jarState.zoom})`;
  $('jarZoomLabel').textContent = `${Math.round(jarState.zoom * 100)}%`;
  jarCanvas.style.imageRendering = jarState.zoom >= 2.5 ? 'pixelated' : 'auto';
}

function fitJarToViewport() {
  if (!jarState.loaded) return;
  const rect = jarViewport.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const pad = 40;
  const scaleX = (rect.width - pad) / jarState.width;
  const scaleY = (rect.height - pad) / jarState.height;
  jarState.zoom = Math.max(0.15, Math.min(2.0, Math.min(scaleX, scaleY)));
  jarState.panX = 0;
  jarState.panY = 0;
  applyTransformCss();
}

function updateJarBackdrop(mode) {
  jarState.backdrop = mode;
  const layer = $('jarBackdropLayer');
  const gifts = $('jarMockGifts');
  layer.className = 'jar-backdrop-layer';
  gifts.classList.add('hidden');

  if (mode === 'gifts') {
    layer.classList.add('backdrop-idol');
    gifts.classList.remove('hidden');
  } else if (mode === 'checker') {
    layer.classList.add('backdrop-checker');
  } else if (mode === 'black' || mode === 'alpha') {
    layer.classList.add('backdrop-black');
  } else if (mode === 'white') {
    layer.classList.add('backdrop-white');
  }
  renderJarCanvas();
}

function updateToolClass() {
  const activeTool = jarState.spacePanning ? 'pan' : jarState.tool;
  jarViewport.classList.remove('tool-wand', 'tool-erase', 'tool-restore', 'tool-pan');
  jarViewport.classList.add(`tool-${activeTool}`);

  document.querySelectorAll('#jarToolGroup .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.jartool === jarState.tool);
  });

  if (activeTool !== 'erase' && activeTool !== 'restore') {
    jarBrushCursor.classList.add('hidden');
  }
}

function loadImageFile(file) {
  if (!file || !file.type.startsWith('image/')) {
    if (!/\.(png|jpe?g|webp|bmp)$/i.test(file?.name || '')) {
      alert('Vui lòng chọn tệp ảnh (.png, .jpg, .webp).');
      return;
    }
  }

  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      // Cap extreme huge images (> 2400px) cleanly if needed while keeping standard sizes 1:1
      let w = img.naturalWidth;
      let h = img.naturalHeight;
      const maxDim = 2200;
      if (w > maxDim || h > maxDim) {
        const ratio = Math.min(maxDim / w, maxDim / h);
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
      }

      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const ctx = off.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const imgData = ctx.getImageData(0, 0, w, h);

      jarState.loaded = true;
      jarState.filename = file.name || 'hu-qua.png';
      jarState.fileSize = file.size || 0;
      jarState.width = w;
      jarState.height = h;
      jarState.origData = new Uint8ClampedArray(imgData.data);
      jarState.workData = new Uint8ClampedArray(imgData.data);
      jarState.undoStack = [];
      jarState.redoStack = [];

      $('jarInfoBox').classList.remove('hidden');
      $('jarFileName').textContent = jarState.filename;
      $('jarBadges').innerHTML = [
        `${w}×${h} px`,
        formatBytes(jarState.fileSize),
      ]
        .map((t) => `<span class="info-badge">${t}</span>`)
        .join('');

      const baseName = jarState.filename.replace(/\.[^.]+$/, '');
      $('inpJarOutputName').value = `${baseName}_trong_suot`;

      $('jarEmptyHint').classList.add('hidden');
      jarCanvasWrap.classList.remove('hidden');
      $('jarExportDoneBox').classList.add('hidden');
      setJarActionsEnabled(true);
      renderJarCanvas();
      fitJarToViewport();
      setStatusBadge('Đã tải ảnh hũ quà');
    };
    img.onerror = () => alert('Không đọc được ảnh này.');
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

// Dropzone & file input & paste
const jarDropZone = $('jarDropZone');
jarDropZone.addEventListener('click', () => $('jarFileInput').click());
jarDropZone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') $('jarFileInput').click();
});
jarDropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  jarDropZone.classList.add('dragover');
});
jarDropZone.addEventListener('dragleave', () => jarDropZone.classList.remove('dragover'));
jarDropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  jarDropZone.classList.remove('dragover');
  if (e.dataTransfer.files?.length) {
    loadImageFile(e.dataTransfer.files[0]);
  }
});
$('jarFileInput').addEventListener('change', (e) => {
  if (e.target.files?.length) {
    loadImageFile(e.target.files[0]);
    e.target.value = '';
  }
});

window.addEventListener('paste', (e) => {
  if ($('jarStudioView').classList.contains('hidden')) return;
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) {
        loadImageFile(file);
        e.preventDefault();
        break;
      }
    }
  }
});

// One-click automated jar actions
$('btnJarAutoAll').addEventListener('click', () => {
  if (!jarState.loaded) return;
  pushUndoSnapshot();
  autoRemoveOuterBackground(
    jarState.origData,
    jarState.workData,
    jarState.width,
    jarState.height,
    {
      tolerance: jarState.tolerance,
      feather: jarState.feather,
      includeCheckerboard: jarState.includeCheckerboard,
    }
  );
  const res = autoClearJarInterior(
    jarState.origData,
    jarState.workData,
    jarState.width,
    jarState.height,
    {
      targetAlpha: getTargetAlphaByte(),
      lumaThreshold: Math.max(150, 215 - jarState.tolerance * 0.8),
      maxSaturation: Math.max(35, Math.min(75, jarState.tolerance * 1.1)),
      feather: jarState.feather,
    }
  );
  applyEdgeDefringe(jarState.workData, jarState.width, jarState.height, {
    erodePx: 1,
    decontaminate: true,
  });
  renderJarCanvas();
  setStatusBadge(
    res.regionsCleared > 0
      ? `Đã tách nền + làm trong ${res.regionsCleared} vùng trong hũ`
      : 'Đã tách nền ngoài (dùng Đũa thần nếu lòng hũ chưa trong)'
  );
});

$('btnJarAutoOuter').addEventListener('click', () => {
  if (!jarState.loaded) return;
  pushUndoSnapshot();
  autoRemoveOuterBackground(
    jarState.origData,
    jarState.workData,
    jarState.width,
    jarState.height,
    {
      tolerance: jarState.tolerance,
      feather: jarState.feather,
      includeCheckerboard: jarState.includeCheckerboard,
    }
  );
  renderJarCanvas();
  setStatusBadge('Đã xóa nền ngoài hũ quà');
});

$('btnJarAutoInterior').addEventListener('click', () => {
  if (!jarState.loaded) return;
  pushUndoSnapshot();
  const res = autoClearJarInterior(
    jarState.origData,
    jarState.workData,
    jarState.width,
    jarState.height,
    {
      targetAlpha: getTargetAlphaByte(),
      lumaThreshold: Math.max(150, 215 - jarState.tolerance * 0.8),
      maxSaturation: Math.max(35, Math.min(75, jarState.tolerance * 1.1)),
      feather: jarState.feather,
    }
  );
  renderJarCanvas();
  setStatusBadge(
    res.regionsCleared > 0
      ? `Đã làm trong ${res.regionsCleared} vùng bên trong hũ`
      : 'Không thấy vùng trắng khép kín — hãy click Đũa thần trực tiếp vào lòng hũ'
  );
});

$('btnJarAutoChecker').addEventListener('click', () => {
  if (!jarState.loaded) return;
  pushUndoSnapshot();
  autoRemoveOuterBackground(
    jarState.origData,
    jarState.workData,
    jarState.width,
    jarState.height,
    {
      tolerance: Math.max(36, jarState.tolerance),
      feather: jarState.feather,
      includeCheckerboard: true,
    }
  );
  autoClearJarInterior(
    jarState.origData,
    jarState.workData,
    jarState.width,
    jarState.height,
    {
      targetAlpha: getTargetAlphaByte(),
      lumaThreshold: 175,
      maxSaturation: 40,
      feather: jarState.feather,
    }
  );
  renderJarCanvas();
  setStatusBadge('Đã xóa nền caro giả AI');
});

$('btnJarRemoveWhite').addEventListener('click', () => {
  if (!jarState.loaded) return;
  pushUndoSnapshot();
  removeColorGlobal(jarState.origData, jarState.workData, jarState.width, jarState.height, {
    mode: 'white',
    tolerance: jarState.tolerance,
    feather: jarState.feather,
    targetAlpha: getTargetAlphaByte(),
  });
  renderJarCanvas();
  setStatusBadge('Đã xóa toàn bộ vùng màu trắng');
});

$('btnJarRemoveBlack').addEventListener('click', () => {
  if (!jarState.loaded) return;
  pushUndoSnapshot();
  removeColorGlobal(jarState.origData, jarState.workData, jarState.width, jarState.height, {
    mode: 'black',
    tolerance: jarState.tolerance,
    feather: jarState.feather,
    targetAlpha: getTargetAlphaByte(),
  });
  renderJarCanvas();
  setStatusBadge('Đã xóa toàn bộ nền đen');
});

// Edge polish
$('btnJarDefringe1').addEventListener('click', () => {
  if (!jarState.loaded) return;
  pushUndoSnapshot();
  applyEdgeDefringe(jarState.workData, jarState.width, jarState.height, {
    erodePx: 1,
    decontaminate: true,
  });
  renderJarCanvas();
  setStatusBadge('Đã khử viền 1px');
});

$('btnJarDefringe2').addEventListener('click', () => {
  if (!jarState.loaded) return;
  pushUndoSnapshot();
  applyEdgeDefringe(jarState.workData, jarState.width, jarState.height, {
    erodePx: 2,
    decontaminate: true,
  });
  renderJarCanvas();
  setStatusBadge('Đã khử viền 2px');
});

$('btnJarDecontam').addEventListener('click', () => {
  if (!jarState.loaded) return;
  pushUndoSnapshot();
  applyEdgeDefringe(jarState.workData, jarState.width, jarState.height, {
    erodePx: 0,
    decontaminate: true,
  });
  renderJarCanvas();
  setStatusBadge('Đã khử ám màu viền');
});

// Undo / Redo / Compare / Reset
function undoJar() {
  if (!jarState.loaded || jarState.undoStack.length === 0) return;
  jarState.redoStack.push(new Uint8ClampedArray(jarState.workData));
  jarState.workData = jarState.undoStack.pop();
  updateUndoRedoButtons();
  renderJarCanvas();
}

function redoJar() {
  if (!jarState.loaded || jarState.redoStack.length === 0) return;
  jarState.undoStack.push(new Uint8ClampedArray(jarState.workData));
  jarState.workData = jarState.redoStack.pop();
  updateUndoRedoButtons();
  renderJarCanvas();
}

$('btnJarUndo').addEventListener('click', undoJar);
$('btnJarRedo').addEventListener('click', redoJar);

$('btnJarResetOrig').addEventListener('click', () => {
  if (!jarState.loaded) return;
  pushUndoSnapshot();
  jarState.workData = new Uint8ClampedArray(jarState.origData);
  renderJarCanvas();
  setStatusBadge('Đã khôi phục ảnh gốc');
});

const compareBtn = $('btnJarCompareOrig');
compareBtn.addEventListener('pointerdown', () => {
  if (!jarState.loaded) return;
  jarState.comparingOriginal = true;
  renderJarCanvas();
});
const stopCompare = () => {
  if (jarState.comparingOriginal) {
    jarState.comparingOriginal = false;
    renderJarCanvas();
  }
};
compareBtn.addEventListener('pointerup', stopCompare);
compareBtn.addEventListener('pointerleave', stopCompare);

// Keyboard shortcuts when Jar tab is active
window.addEventListener('keydown', (e) => {
  if ($('jarStudioView').classList.contains('hidden')) return;
  if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;

  if (e.code === 'Space' && !jarState.spacePanning) {
    e.preventDefault();
    jarState.spacePanning = true;
    updateToolClass();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) redoJar();
    else undoJar();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    redoJar();
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space' && jarState.spacePanning) {
    jarState.spacePanning = false;
    updateToolClass();
  }
});

// Canvas pointer interactions (Wand, Brush Erase/Restore, Pan)
function getImageCoordsFromEvent(e) {
  const rect = jarCanvas.getBoundingClientRect();
  const nx = (e.clientX - rect.left) / rect.width;
  const ny = (e.clientY - rect.top) / rect.height;
  return {
    ix: nx * jarState.width,
    iy: ny * jarState.height,
    inside: nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1,
  };
}

let activeStroke = null;
let panDrag = null;

jarViewport.addEventListener('pointerdown', (e) => {
  if (!jarState.loaded) return;
  const activeTool = jarState.spacePanning ? 'pan' : jarState.tool;

  if (activeTool === 'pan' || e.button === 1) {
    panDrag = {
      startX: e.clientX,
      startY: e.clientY,
      origPanX: jarState.panX,
      origPanY: jarState.panY,
    };
    jarViewport.classList.add('panning');
    jarViewport.setPointerCapture(e.pointerId);
    return;
  }

  const { ix, iy, inside } = getImageCoordsFromEvent(e);

  if (activeTool === 'wand') {
    if (!inside) return;
    pushUndoSnapshot();
    const res = floodFillErase(
      jarState.origData,
      jarState.workData,
      jarState.width,
      jarState.height,
      ix,
      iy,
      {
        tolerance: jarState.tolerance,
        feather: jarState.feather,
        targetAlpha: getTargetAlphaByte(),
        contiguous: jarState.contiguous,
        includeCheckerboard: jarState.includeCheckerboard,
      }
    );
    renderJarCanvas();
    setStatusBadge(`Đũa thần đã xử lý ${res.changedPixels.toLocaleString('vi-VN')} px`);
  } else if (activeTool === 'erase' || activeTool === 'restore') {
    pushUndoSnapshot();
    activeStroke = { lastX: ix, lastY: iy, mode: activeTool };
    applyBrushStroke(
      jarState.origData,
      jarState.workData,
      jarState.width,
      jarState.height,
      ix,
      iy,
      ix,
      iy,
      {
        mode: activeTool,
        radius: jarState.brushSize / 2,
        softness: jarState.brushSoftness,
        targetAlpha: getTargetAlphaByte(),
      }
    );
    renderJarCanvas();
    jarViewport.setPointerCapture(e.pointerId);
  }
});

jarViewport.addEventListener('pointermove', (e) => {
  if (!jarState.loaded) return;

  const activeTool = jarState.spacePanning ? 'pan' : jarState.tool;
  const { ix, iy, inside } = getImageCoordsFromEvent(e);
  $('jarCursorReadout').textContent = inside
    ? `${Math.floor(ix)}, ${Math.floor(iy)} px`
    : '—';

  if (activeTool === 'erase' || activeTool === 'restore') {
    const diameterPx = jarState.brushSize * jarState.zoom;
    jarBrushCursor.style.width = `${Math.max(4, diameterPx)}px`;
    jarBrushCursor.style.height = `${Math.max(4, diameterPx)}px`;
    jarBrushCursor.style.left = `${e.clientX}px`;
    jarBrushCursor.style.top = `${e.clientY}px`;
    jarBrushCursor.classList.toggle('restore', activeTool === 'restore');
    jarBrushCursor.classList.remove('hidden');
  } else {
    jarBrushCursor.classList.add('hidden');
  }

  if (panDrag) {
    jarState.panX = panDrag.origPanX + (e.clientX - panDrag.startX);
    jarState.panY = panDrag.origPanY + (e.clientY - panDrag.startY);
    applyTransformCss();
    return;
  }

  if (activeStroke) {
    applyBrushStroke(
      jarState.origData,
      jarState.workData,
      jarState.width,
      jarState.height,
      activeStroke.lastX,
      activeStroke.lastY,
      ix,
      iy,
      {
        mode: activeStroke.mode,
        radius: jarState.brushSize / 2,
        softness: jarState.brushSoftness,
        targetAlpha: getTargetAlphaByte(),
      }
    );
    activeStroke.lastX = ix;
    activeStroke.lastY = iy;
    renderJarCanvas();
  }
});

const endPointer = (e) => {
  if (panDrag) {
    panDrag = null;
    jarViewport.classList.remove('panning');
    try {
      jarViewport.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  }
  if (activeStroke) {
    activeStroke = null;
    try {
      jarViewport.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  }
};
jarViewport.addEventListener('pointerup', endPointer);
jarViewport.addEventListener('pointercancel', endPointer);
jarViewport.addEventListener('pointerleave', () => {
  jarBrushCursor.classList.add('hidden');
});

jarViewport.addEventListener(
  'wheel',
  (e) => {
    if (!jarState.loaded) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    jarState.zoom = Math.max(0.15, Math.min(8, jarState.zoom * factor));
    applyTransformCss();
  },
  { passive: false }
);

// Zoom buttons
$('btnJarZoomIn').addEventListener('click', () => {
  jarState.zoom = Math.min(8, jarState.zoom * 1.25);
  applyTransformCss();
});
$('btnJarZoomOut').addEventListener('click', () => {
  jarState.zoom = Math.max(0.15, jarState.zoom / 1.25);
  applyTransformCss();
});
$('btnJarZoomFit').addEventListener('click', fitJarToViewport);

// Backdrop selector
$('jarBackdropSelect').addEventListener('change', (e) => updateJarBackdrop(e.target.value));

// Tool buttons
document.querySelectorAll('#jarToolGroup .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    jarState.tool = btn.dataset.jartool;
    updateToolClass();
  });
});

// Sliders & checkboxes
$('rngJarTol').addEventListener('input', (e) => {
  jarState.tolerance = Number(e.target.value);
  $('valJarTol').textContent = String(jarState.tolerance);
});
$('rngJarFeather').addEventListener('input', (e) => {
  jarState.feather = Number(e.target.value);
  $('valJarFeather').textContent = String(jarState.feather);
});
$('rngJarGlassAlpha').addEventListener('input', (e) => {
  jarState.glassAlphaPct = Number(e.target.value);
  $('valJarGlassAlpha').textContent = `${jarState.glassAlphaPct}%`;
  document.querySelectorAll('[data-glassalpha]').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.glassalpha) === jarState.glassAlphaPct);
  });
});
document.querySelectorAll('[data-glassalpha]').forEach((btn) => {
  btn.addEventListener('click', () => {
    jarState.glassAlphaPct = Number(btn.dataset.glassalpha);
    $('rngJarGlassAlpha').value = String(jarState.glassAlphaPct);
    $('valJarGlassAlpha').textContent = `${jarState.glassAlphaPct}%`;
    document.querySelectorAll('[data-glassalpha]').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
  });
});

$('chkJarContiguous').addEventListener('change', (e) => {
  jarState.contiguous = e.target.checked;
});
$('chkJarChecker').addEventListener('change', (e) => {
  jarState.includeCheckerboard = e.target.checked;
});
$('rngJarBrushSize').addEventListener('input', (e) => {
  jarState.brushSize = Number(e.target.value);
  $('valJarBrushSize').textContent = `${jarState.brushSize} px`;
});
$('rngJarBrushSoft').addEventListener('input', (e) => {
  jarState.brushSoftness = Number(e.target.value) / 100;
  $('valJarBrushSoft').textContent = `${e.target.value}%`;
});

// Export transparent PNG
$('btnJarExport').addEventListener('click', async () => {
  if (!jarState.loaded || !jarState.workData) return;
  $('btnJarExport').disabled = true;
  setStatusBadge('Đang lưu PNG...', 'busy');

  try {
    const { width, height, workData } = jarState;
    const autoCrop = $('chkJarAutoCrop').checked;
    const cropPad = Math.max(0, Number($('inpJarCropPad').value) || 0);
    const bounds = autoCrop
      ? computeAutoCropBounds(workData, width, height, cropPad, 8)
      : { x: 0, y: 0, width, height, empty: false };

    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = width;
    srcCanvas.height = height;
    srcCanvas.getContext('2d').putImageData(new ImageData(workData, width, height), 0, 0);

    let outW = bounds.width;
    let outH = bounds.height;
    const maxSize = Number($('selJarMaxSize').value) || 0;
    if (maxSize > 0 && (outW > maxSize || outH > maxSize)) {
      const scale = Math.min(maxSize / outW, maxSize / outH);
      outW = Math.max(1, Math.round(outW * scale));
      outH = Math.max(1, Math.round(outH * scale));
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const outCtx = outCanvas.getContext('2d');
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    outCtx.drawImage(
      srcCanvas,
      bounds.x,
      bounds.y,
      bounds.width,
      bounds.height,
      0,
      0,
      outW,
      outH
    );

    const blob = await new Promise((resolve, reject) => {
      outCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Không tạo được PNG.'))), 'image/png');
    });

    const desiredName = $('inpJarOutputName').value.trim() || 'hu-qua-trong-suot';
    const res = await fetch(`/api/save-image?filename=${encodeURIComponent(desiredName)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: blob,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lưu ảnh thất bại.');

    $('jarExportDoneBox').classList.remove('hidden');
    $('jarExportDoneMeta').textContent = `${data.filename} • ${outW}×${outH} px • ${formatBytes(data.size)}`;
    $('btnJarDownload').href = `${data.url}?download=1`;
    $('btnJarDownload').download = data.filename;
    $('btnJarOpenFolder').onclick = () =>
      fetch('/api/open-output', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: data.filename }),
      });

    // Trigger immediate browser download as well
    const a = document.createElement('a');
    a.href = `${data.url}?download=1`;
    a.download = data.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();

    setStatusBadge('Đã lưu ảnh PNG trong suốt!');
    loadRecentJarOutputs();
  } catch (err) {
    setStatusBadge('Lỗi lưu PNG', 'err');
    alert(err.message);
  } finally {
    $('btnJarExport').disabled = false;
  }
});

async function loadRecentJarOutputs() {
  try {
    const res = await fetch('/api/outputs?kind=image');
    if (!res.ok) return;
    const data = await res.json();
    const list = $('jarRecentList');
    if (!data.files?.length) {
      list.innerHTML = '<div class="empty-hint">Chưa có ảnh PNG nào được xuất.</div>';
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
          <button class="btn btn-primary btn-xs btn-load-jar" type="button">Mở sửa</button>
          <a class="btn btn-ghost btn-xs" href="${f.url}?download=1" download="${f.filename}">Tải</a>
          <button class="btn btn-ghost btn-xs btn-folder" type="button">Thư mục</button>
        </div>
      `;
      item.querySelector('.btn-load-jar').addEventListener('click', async () => {
        const imgRes = await fetch(f.url);
        const blob = await imgRes.blob();
        loadImageFile(new File([blob], f.filename, { type: 'image/png' }));
      });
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

$('btnRefreshJarOutputs').addEventListener('click', loadRecentJarOutputs);

window.addEventListener('studio-tab-change', (e) => {
  if (e.detail?.tab === 'jar') {
    loadRecentJarOutputs();
    if (jarState.loaded) {
      setTimeout(fitJarToViewport, 20);
    }
  }
});

// Initialize Jar Studio
updateJarBackdrop('gifts');
updateToolClass();
loadRecentJarOutputs();
