function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function hexToRgb01(hex) {
  const cleaned = String(hex || '#00ff00').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return [
      parseInt(cleaned.slice(0, 2), 16) / 255,
      parseInt(cleaned.slice(2, 4), 16) / 255,
      parseInt(cleaned.slice(4, 6), 16) / 255,
    ];
  }
  return [0, 1, 0];
}

export function computeClientPlacement(srcW, srcH, outW, outH, settings = {}) {
  const rotation = ((Number(settings.rotation ?? 0) % 360) + 360) % 360;
  const swap = rotation === 90 || rotation === 270;
  const effSrcW = Math.max(1, swap ? srcH : srcW);
  const effSrcH = Math.max(1, swap ? srcW : srcH);

  const scale = clamp(Number(settings.scale ?? 100), 10, 400);
  const posX = Number(settings.posX ?? 0);
  const posY = Number(settings.posY ?? 0);

  const fitScale = outW / effSrcW;
  const drawW = Math.max(2, Math.round((effSrcW * fitScale * (scale / 100)) / 2) * 2);
  const drawH = Math.max(2, Math.round((effSrcH * fitScale * (scale / 100)) / 2) * 2);

  const x = Math.round((outW - drawW) / 2 + (posX / 100) * outW);
  const y = Math.round((outH - drawH) / 2 + (posY / 100) * outH);

  return { effSrcW, effSrcH, drawW, drawH, x, y, rotation };
}

const VERT_SRC = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2((a_pos.x + 1.0) * 0.5, (1.0 - a_pos.y) * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform vec2 u_outSize;
uniform vec4 u_rect;        // x, y, drawW, drawH in output pixel space
uniform int u_rotation;     // 0, 90, 180, 270
uniform int u_flipH;
uniform int u_flipV;

uniform int u_keyMode;      // 0=none, 1=green, 2=blue, 3=custom, 4=black, 5=white
uniform vec3 u_keyColor;
uniform float u_keySim;
uniform float u_keyBlend;
uniform float u_keyDespill;
uniform int u_despillType;  // 0=none, 1=green, 2=blue

uniform float u_blur;       // sigma in px

uniform int u_fadeMode;     // 0=none, 1=top, 2=bottom, 3=top-bottom, 4=vignette
uniform float u_fadeStart;  // 0..1
uniform float u_fadeBottom; // 0..1
uniform float u_fadeFeather;// 0..1
uniform float u_opacity;    // 0..1

uniform int u_viewMode;     // 0=normal, 1=alpha

float smoothStepExact(float edge0, float edge1, float x) {
  if (edge1 <= edge0) {
    return x >= edge0 ? 1.0 : 0.0;
  }
  float t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

vec2 toSourceUV(vec2 uv) {
  vec2 s = uv;
  if (u_flipH == 1) s.x = 1.0 - s.x;
  if (u_flipV == 1) s.y = 1.0 - s.y;

  if (u_rotation == 90) {
    return vec2(s.y, 1.0 - s.x);
  } else if (u_rotation == 180) {
    return vec2(1.0 - s.x, 1.0 - s.y);
  } else if (u_rotation == 270) {
    return vec2(1.0 - s.y, s.x);
  }
  return s;
}

vec4 sampleVideo(vec2 uvRect) {
  if (u_blur <= 0.05) {
    return texture(u_tex, toSourceUV(uvRect));
  }
  vec2 texel = (u_blur * 1.15) / max(u_rect.zw, vec2(1.0));
  vec4 acc = vec4(0.0);
  float wSum = 0.0;
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      float w = (dx == 0 && dy == 0) ? 4.0 : ((dx == 0 || dy == 0) ? 2.0 : 1.0);
      vec2 suv = clamp(uvRect + vec2(float(dx), float(dy)) * texel, 0.0, 1.0);
      acc += texture(u_tex, toSourceUV(suv)) * w;
      wSum += w;
    }
  }
  return acc / wSum;
}

float computeMask(vec2 nxny) {
  float m = 1.0;
  if (u_fadeMode == 1) {
    m = smoothStepExact(u_fadeStart, min(1.0, u_fadeStart + u_fadeFeather), nxny.y);
  } else if (u_fadeMode == 2) {
    m = smoothStepExact(u_fadeStart, min(1.0, u_fadeStart + u_fadeFeather), 1.0 - nxny.y);
  } else if (u_fadeMode == 3) {
    float mTop = smoothStepExact(u_fadeStart, min(1.0, u_fadeStart + u_fadeFeather), nxny.y);
    float mBot = smoothStepExact(u_fadeBottom, min(1.0, u_fadeBottom + u_fadeFeather), 1.0 - nxny.y);
    m = mTop * mBot;
  } else if (u_fadeMode == 4) {
    float inset = u_fadeStart * 0.45;
    float feather = u_fadeFeather * 0.5;
    float mx = smoothStepExact(inset, inset + feather, nxny.x) *
               smoothStepExact(inset, inset + feather, 1.0 - nxny.x);
    float my = smoothStepExact(inset, inset + feather, nxny.y) *
               smoothStepExact(inset, inset + feather, 1.0 - nxny.y);
    m = mx * my;
  }
  return clamp(m * u_opacity, 0.0, 1.0);
}

void main() {
  vec2 px = v_uv * u_outSize;
  vec2 uvRect = (px - u_rect.xy) / max(u_rect.zw, vec2(1.0));

  float maskA = computeMask(v_uv);

  if (uvRect.x < 0.0 || uvRect.x > 1.0 || uvRect.y < 0.0 || uvRect.y > 1.0) {
    if (u_viewMode == 1) {
      outColor = vec4(0.0, 0.0, 0.0, 1.0);
    } else {
      outColor = vec4(0.0, 0.0, 0.0, 0.0);
    }
    return;
  }

  vec4 texel = sampleVideo(uvRect);
  vec3 rgb = texel.rgb;
  float srcA = texel.a;
  float kAlpha = 1.0;

  if (u_keyMode == 1 || u_keyMode == 2 || u_keyMode == 3) {
    float dist = length(rgb - u_keyColor) / 1.7320508;
    if (u_keyBlend <= 0.0001) {
      kAlpha = dist >= u_keySim ? 1.0 : 0.0;
    } else {
      kAlpha = clamp((dist - u_keySim) / u_keyBlend, 0.0, 1.0);
    }
    if (u_keyDespill > 0.0 && u_despillType != 0) {
      if (u_despillType == 1) {
        float avgRB = 0.5 * (rgb.r + rgb.b);
        if (rgb.g > avgRB) {
          rgb.g = mix(rgb.g, avgRB, u_keyDespill);
        }
      } else if (u_despillType == 2) {
        float avgRG = 0.5 * (rgb.r + rgb.g);
        if (rgb.b > avgRG) {
          rgb.b = mix(rgb.b, avgRG, u_keyDespill);
        }
      }
    }
  } else if (u_keyMode == 4 || u_keyMode == 5) {
    float luma = dot(rgb, vec3(0.299, 0.587, 0.114));
    float dist = (u_keyMode == 4) ? luma : (1.0 - luma);
    if (u_keyBlend <= 0.0001) {
      kAlpha = dist >= u_keySim ? 1.0 : 0.0;
    } else {
      kAlpha = clamp((dist - u_keySim) / u_keyBlend, 0.0, 1.0);
    }
  }

  float finalAlpha = clamp(srcA * kAlpha * maskA, 0.0, 1.0);

  if (u_viewMode == 1) {
    outColor = vec4(vec3(finalAlpha), 1.0);
  } else {
    outColor = vec4(rgb, finalAlpha);
  }
}
`;

export class VideoEffectRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = null;
    this.program = null;
    this.texture = null;
    this.vao = null;
    this.uniforms = {};
    this.use2D = false;
    this.ctx2d = null;
    this._init();
  }

  _init() {
    const gl = this.canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
    });
    if (!gl) {
      this.use2D = true;
      this.ctx2d = this.canvas.getContext('2d');
      return;
    }
    this.gl = gl;

    const vs = this._compileShader(gl.VERTEX_SHADER, VERT_SRC);
    const fs = this._compileShader(gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || 'WebGL link failed');
    }
    this.program = prog;

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );
    const loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.vao = vao;

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 0])
    );
    this.texture = tex;

    const uNames = [
      'u_tex',
      'u_outSize',
      'u_rect',
      'u_rotation',
      'u_flipH',
      'u_flipV',
      'u_keyMode',
      'u_keyColor',
      'u_keySim',
      'u_keyBlend',
      'u_keyDespill',
      'u_despillType',
      'u_blur',
      'u_fadeMode',
      'u_fadeStart',
      'u_fadeBottom',
      'u_fadeFeather',
      'u_opacity',
      'u_viewMode',
    ];
    for (const name of uNames) {
      this.uniforms[name] = gl.getUniformLocation(prog, name);
    }
  }

  _compileShader(type, source) {
    const gl = this.gl;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`Shader compile error: ${log}`);
    }
    return shader;
  }

  render(videoEl, settings = {}, viewMode = 'normal') {
    const outW = Math.max(2, Math.round(Number(settings.outWidth ?? 720)));
    const outH = Math.max(2, Math.round(Number(settings.outHeight ?? 1280)));

    if (this.canvas.width !== outW || this.canvas.height !== outH) {
      this.canvas.width = outW;
      this.canvas.height = outH;
    }

    const hasVideo = videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0;

    if (this.use2D) {
      const ctx = this.ctx2d;
      if (!ctx) return;
      ctx.clearRect(0, 0, outW, outH);
      if (!hasVideo) return;
      const p = computeClientPlacement(
        videoEl.videoWidth,
        videoEl.videoHeight,
        outW,
        outH,
        settings
      );
      ctx.save();
      ctx.globalAlpha = clamp(Number(settings.opacity ?? 100) / 100, 0, 1);
      ctx.drawImage(videoEl, p.x, p.y, p.drawW, p.drawH);
      ctx.restore();
      return;
    }

    const gl = this.gl;
    gl.viewport(0, 0, outW, outH);
    gl.clearColor(0, 0, 0, viewMode === 'alpha' ? 1 : 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (!hasVideo) return;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, videoEl);

    const p = computeClientPlacement(
      videoEl.videoWidth,
      videoEl.videoHeight,
      outW,
      outH,
      settings
    );

    const keyModeMap = { none: 0, green: 1, blue: 2, custom: 3, black: 4, white: 5 };
    const fadeModeMap = { none: 0, top: 1, bottom: 2, 'top-bottom': 3, vignette: 4 };

    const keyModeStr = settings.keyMode || 'none';
    const keyModeInt = keyModeMap[keyModeStr] ?? 0;

    let keyRgb = [0, 1, 0];
    if (keyModeStr === 'blue') keyRgb = [0, 0, 1];
    else if (keyModeStr === 'custom') keyRgb = hexToRgb01(settings.keyColor);

    let despillType = 0;
    if (keyModeStr === 'green') despillType = 1;
    else if (keyModeStr === 'blue') despillType = 2;
    else if (keyModeStr === 'custom') {
      const [r, g, b] = keyRgb;
      if (g * 255 > r * 255 + 25 && g >= b) despillType = 1;
      else if (b * 255 > r * 255 + 25 && b > g) despillType = 2;
    }

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    gl.uniform1i(this.uniforms.u_tex, 0);
    gl.uniform2f(this.uniforms.u_outSize, outW, outH);
    gl.uniform4f(this.uniforms.u_rect, p.x, p.y, p.drawW, p.drawH);
    gl.uniform1i(this.uniforms.u_rotation, p.rotation);
    gl.uniform1i(this.uniforms.u_flipH, settings.flipH ? 1 : 0);
    gl.uniform1i(this.uniforms.u_flipV, settings.flipV ? 1 : 0);

    gl.uniform1i(this.uniforms.u_keyMode, keyModeInt);
    gl.uniform3f(this.uniforms.u_keyColor, keyRgb[0], keyRgb[1], keyRgb[2]);
    gl.uniform1f(this.uniforms.u_keySim, clamp(Number(settings.keySimilarity ?? 0.18), 0.001, 1));
    gl.uniform1f(this.uniforms.u_keyBlend, clamp(Number(settings.keyBlend ?? 0.08), 0, 1));
    gl.uniform1f(this.uniforms.u_keyDespill, clamp(Number(settings.keyDespill ?? 0.5), 0, 1));
    gl.uniform1i(this.uniforms.u_despillType, despillType);

    gl.uniform1f(this.uniforms.u_blur, clamp(Number(settings.blur ?? 0), 0, 40));

    gl.uniform1i(this.uniforms.u_fadeMode, fadeModeMap[settings.fadeMode ?? 'top'] ?? 1);
    gl.uniform1f(this.uniforms.u_fadeStart, clamp(Number(settings.fadeStart ?? 43) / 100, 0, 1));
    gl.uniform1f(this.uniforms.u_fadeBottom, clamp(Number(settings.fadeBottom ?? 15) / 100, 0, 1));
    gl.uniform1f(this.uniforms.u_fadeFeather, clamp(Number(settings.fadeFeather ?? 21) / 100, 0, 1));
    gl.uniform1f(this.uniforms.u_opacity, clamp(Number(settings.opacity ?? 100) / 100, 0, 1));

    gl.uniform1i(this.uniforms.u_viewMode, viewMode === 'alpha' ? 1 : 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }
}

/**
 * Samples the un-keyed source video pixel color at normalized canvas coords (nx, ny)
 * for accurate Eyedropper picking.
 */
export function sampleVideoColorAtCanvasPoint(videoEl, nx, ny, settings = {}) {
  if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth) return null;
  const outW = Math.max(2, Math.round(Number(settings.outWidth ?? 720)));
  const outH = Math.max(2, Math.round(Number(settings.outHeight ?? 1280)));
  const p = computeClientPlacement(
    videoEl.videoWidth,
    videoEl.videoHeight,
    outW,
    outH,
    settings
  );

  const px = clamp(nx, 0, 1) * outW;
  const py = clamp(ny, 0, 1) * outH;
  let u = (px - p.x) / Math.max(1, p.drawW);
  let v = (py - p.y) / Math.max(1, p.drawH);
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;

  if (settings.flipH) u = 1 - u;
  if (settings.flipV) v = 1 - v;

  let su = u;
  let sv = v;
  if (p.rotation === 90) {
    su = v;
    sv = 1 - u;
  } else if (p.rotation === 180) {
    su = 1 - u;
    sv = 1 - v;
  } else if (p.rotation === 270) {
    su = 1 - v;
    sv = u;
  }

  const sx = clamp(Math.floor(su * videoEl.videoWidth), 0, videoEl.videoWidth - 1);
  const sy = clamp(Math.floor(sv * videoEl.videoHeight), 0, videoEl.videoHeight - 1);

  const off = document.createElement('canvas');
  off.width = 1;
  off.height = 1;
  const ctx = off.getContext('2d');
  ctx.drawImage(videoEl, sx, sy, 1, 1, 0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  const toHex = (n) => n.toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}
