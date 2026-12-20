// Monitor Studio: LUT 3D, false color, zebra, focus peaking (WebGL2) dan skop (histogram, waveform).
// Semua hanya untuk pratinjau di Studio. Rekaman di HP tidak berubah.

const VS = `#version 300 es
in vec2 p; out vec2 uv;
void main(){ uv = vec2(p.x*.5+.5, .5-p.y*.5); gl_Position = vec4(p,0.,1.); }`;
const FS = `#version 300 es
precision highp float; precision highp sampler3D;
uniform sampler2D v; uniform sampler3D lut;
uniform float useLut, lutN, fc, zebra, peak, t; uniform vec2 px;
in vec2 uv; out vec4 o;
float luma(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }
vec3 falseColor(float y){
  if (y < .02) return vec3(.45,.1,.75);
  if (y < .10) return vec3(.1,.35,.95);
  if (y < .38) return vec3(y*1.4);
  if (y < .48) return vec3(.15,.8,.3);
  if (y < .68) return vec3(y);
  if (y < .78) return vec3(1.,.55,.75);
  if (y < .94) return vec3(y*.95);
  if (y < .99) return vec3(1.,.9,.1);
  return vec3(1.,.15,.1);
}
void main(){
  vec3 c = texture(v, uv).rgb;
  vec3 g = c;
  if (useLut > .5) { vec3 s = c*((lutN-1.)/lutN) + .5/lutN; g = texture(lut, s).rgb; }
  float y = luma(c);
  if (fc > .5) g = falseColor(y);
  if (zebra > .5 && y > .95) { float s = step(.5, fract((gl_FragCoord.x + gl_FragCoord.y + t*40.)/14.)); g = mix(g, vec3(s), .75); }
  if (peak > .5) {
    float tl=luma(texture(v,uv+px*vec2(-1,-1)).rgb), tc=luma(texture(v,uv+px*vec2(0,-1)).rgb), tr=luma(texture(v,uv+px*vec2(1,-1)).rgb);
    float ml=luma(texture(v,uv+px*vec2(-1,0)).rgb), mr=luma(texture(v,uv+px*vec2(1,0)).rgb);
    float bl=luma(texture(v,uv+px*vec2(-1,1)).rgb), bc=luma(texture(v,uv+px*vec2(0,1)).rgb), br=luma(texture(v,uv+px*vec2(1,1)).rgb);
    float gx = -tl-2.*ml-bl+tr+2.*mr+br, gy = -tl-2.*tc-tr+bl+2.*bc+br;
    if (sqrt(gx*gx+gy*gy) > .42) g = vec3(1.,.2,.25);
  }
  o = vec4(g, 1.);
}`;

// LUT bawaan, dibuat dengan rumus (bukan disalin dari mana pun).
const sCurve = x => x < 0.5 ? 0.5 * Math.pow(2 * x, 1.35) : 1 - 0.5 * Math.pow(2 - 2 * x, 1.35);
const cl = x => Math.min(1, Math.max(0, x));
export const BUILTIN = {
  kontras: ['Kontras', (r, g, b) => [sCurve(r), sCurve(g), sCurve(b)]],
  hangat: ['Hangat', (r, g, b) => [cl(r * 1.06 + 0.02), cl(g * 1.01), cl(b * 0.9)]],
  dingin: ['Dingin', (r, g, b) => [cl(r * 0.92), cl(g * 1.0), cl(b * 1.08 + 0.02)]],
  film: ['Film', (r, g, b) => { const y = 0.2126 * r + 0.7152 * g + 0.0722 * b; const k = sCurve(y) - y; return [cl(0.04 + r * 0.94 + k + (y > 0.5 ? 0.03 : -0.01)), cl(0.04 + g * 0.94 + k), cl(0.06 + b * 0.92 + k + (y < 0.5 ? 0.03 : -0.02))]; }],
  bw: ['Hitam putih', (r, g, b) => { const y = sCurve(0.2126 * r + 0.7152 * g + 0.0722 * b); return [y, y, y]; }]
};
export function genLut(fn, N = 25) {
  const d = new Float32Array(N * N * N * 3);
  let i = 0;
  for (let b = 0; b < N; b++) for (let g = 0; g < N; g++) for (let r = 0; r < N; r++) {
    const o = fn(r / (N - 1), g / (N - 1), b / (N - 1));
    d[i++] = o[0]; d[i++] = o[1]; d[i++] = o[2];
  }
  return { N, data: d };
}
// File .cube (format umum dari Resolve, Premiere, dll.)
export function parseCube(text) {
  let N = 0; const vals = [];
  let dmin = [0, 0, 0], dmax = [1, 1, 1];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const up = line.toUpperCase();
    if (up.startsWith('LUT_3D_SIZE')) { N = parseInt(line.split(/\s+/)[1], 10); continue; }
    if (up.startsWith('DOMAIN_MIN')) { dmin = line.split(/\s+/).slice(1).map(Number); continue; }
    if (up.startsWith('DOMAIN_MAX')) { dmax = line.split(/\s+/).slice(1).map(Number); continue; }
    if (/^[A-Z_]/.test(up)) continue;
    const p = line.split(/\s+/).map(Number);
    if (p.length >= 3 && p.every(x => !isNaN(x))) vals.push(p[0], p[1], p[2]);
  }
  if (!N || N < 2 || N > 129 || vals.length !== N * N * N * 3) throw new Error('Bukan LUT 3D .cube yang valid');
  const d = new Float32Array(vals);
  if (dmin.some(x => x !== 0) || dmax.some(x => x !== 1)) for (let i = 0; i < d.length; i++) d[i] = (d[i] - dmin[i % 3]) / ((dmax[i % 3] - dmin[i % 3]) || 1);
  return { N, data: d };
}

export function createMonitor(canvas, video) {
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: false });
  if (!gl) return null;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog); gl.useProgram(prog);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = n => gl.getUniformLocation(prog, n);
  const vtex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, vtex);
  [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(k => gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const ltex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, ltex);
  [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R].forEach(k => gl.texParameteri(gl.TEXTURE_3D, k, gl.CLAMP_TO_EDGE));
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, 2, 2, 2, 0, gl.RGB, gl.FLOAT, genLut((r, g, b) => [r, g, b], 2).data);
  gl.uniform1i(U('v'), 0); gl.uniform1i(U('lut'), 1);
  let opts = { lut: null, fc: false, zebra: false, peak: false };
  let lutN = 2, raf = 0, alive = true;
  const frame = () => {
    if (!alive) return;
    if (video.readyState >= 2 && video.videoWidth) {
      const w = video.videoWidth, h = video.videoHeight;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, vtex);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video); } catch {}
      gl.uniform1f(U('useLut'), opts.lut ? 1 : 0); gl.uniform1f(U('lutN'), lutN);
      gl.uniform1f(U('fc'), opts.fc ? 1 : 0); gl.uniform1f(U('zebra'), opts.zebra ? 1 : 0); gl.uniform1f(U('peak'), opts.peak ? 1 : 0);
      gl.uniform1f(U('t'), performance.now() / 1000); gl.uniform2f(U('px'), 1 / w, 1 / h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    raf = requestAnimationFrame(frame);
  };
  frame();
  return {
    set(o) {
      if ('lut' in o && o.lut !== opts.lut) {
        if (o.lut) { lutN = o.lut.N; gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, ltex); gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, lutN, lutN, lutN, 0, gl.RGB, gl.FLOAT, o.lut.data); }
      }
      opts = { ...opts, ...o };
    },
    active() { return !!(opts.lut || opts.fc || opts.zebra || opts.peak); },
    destroy() { alive = false; cancelAnimationFrame(raf); try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch {} }
  };
}

// Skop: histogram (RGB + luma) dan waveform luma.
export function createScopes(histC, waveC, video) {
  const sc = document.createElement('canvas'); sc.width = 160; sc.height = 90;
  const sx = sc.getContext('2d', { willReadFrequently: true });
  const hx = histC.getContext('2d'), wx = waveC.getContext('2d');
  let t = 0, alive = true;
  const draw = () => {
    if (!alive) return;
    if (video.readyState >= 2 && video.videoWidth) {
      try {
        sx.drawImage(video, 0, 0, sc.width, sc.height);
        const d = sx.getImageData(0, 0, sc.width, sc.height).data;
        const B = 64, hr = new Uint32Array(B), hg = new Uint32Array(B), hb = new Uint32Array(B);
        const W = waveC.width, H = waveC.height;
        wx.fillStyle = '#0b0b0c'; wx.fillRect(0, 0, W, H);
        wx.strokeStyle = 'rgba(255,255,255,.08)'; wx.lineWidth = 1;
        [0.25, 0.5, 0.75].forEach(k => { wx.beginPath(); wx.moveTo(0, H * k); wx.lineTo(W, H * k); wx.stroke(); });
        wx.fillStyle = 'rgba(120,255,160,.35)';
        for (let y = 0; y < sc.height; y++) for (let x = 0; x < sc.width; x++) {
          const i = (y * sc.width + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
          hr[r >> 2]++; hg[g >> 2]++; hb[b >> 2]++;
          const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
          wx.fillRect(x / sc.width * W, (1 - l) * (H - 2), 1.5, 1.5);
        }
        const HW = histC.width, HH = histC.height;
        hx.fillStyle = '#0b0b0c'; hx.fillRect(0, 0, HW, HH);
        const max = Math.max(1, ...hr, ...hg, ...hb) * 0.9;
        hx.globalCompositeOperation = 'lighter';
        [[hr, 'rgba(255,70,70,.7)'], [hg, 'rgba(70,255,120,.6)'], [hb, 'rgba(80,140,255,.7)']].forEach(([h, col]) => {
          hx.fillStyle = col; hx.beginPath(); hx.moveTo(0, HH);
          for (let k = 0; k < B; k++) hx.lineTo(k / (B - 1) * HW, HH - Math.min(1, h[k] / max) * HH);
          hx.lineTo(HW, HH); hx.closePath(); hx.fill();
        });
        hx.globalCompositeOperation = 'source-over';
      } catch {}
    }
    t = setTimeout(() => requestAnimationFrame(draw), 140);
  };
  draw();
  return { destroy() { alive = false; clearTimeout(t); } };
}

// Cek gambar sebelum rekam: terang wajah dan ketajaman.
// Memakai deteksi wajah bawaan browser jika ada, jika tidak memakai area tengah atas (posisi wajah umum).
let fd = null;
try { if ('FaceDetector' in window) fd = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 1 }); } catch { fd = null; }
const ac = document.createElement('canvas');
const ax = ac.getContext('2d', { willReadFrequently: true });
export async function analyzeFrame(video, blur = 0) {
  if (!video || video.readyState < 2 || !video.videoWidth) return null;
  const W = 192, H = Math.max(2, Math.round(W * video.videoHeight / video.videoWidth));
  ac.width = W; ac.height = H;
  ax.filter = blur ? `blur(${blur}px)` : 'none';
  ax.drawImage(video, 0, 0, W, H);
  let box = null;
  if (fd) {
    try {
      const f = await fd.detect(ac);
      if (f && f[0]) { const b = f[0].boundingBox; box = { x: b.x, y: b.y, w: b.width, h: b.height }; }
    } catch { fd = null; }
  }
  const face = !!box;
  if (!box) box = H > W ? { x: W * 0.25, y: H * 0.18, w: W * 0.5, h: H * 0.35 } : { x: W * 0.3, y: H * 0.15, w: W * 0.4, h: H * 0.55 };
  const x0 = Math.max(1, Math.floor(box.x)), y0 = Math.max(1, Math.floor(box.y));
  const x1 = Math.min(W - 2, Math.ceil(box.x + box.w)), y1 = Math.min(H - 2, Math.ceil(box.y + box.h));
  if (x1 - x0 < 6 || y1 - y0 < 6) return null;
  const d = ax.getImageData(0, 0, W, H).data;
  const L = (x, y) => { const i = (y * W + x) * 4; return 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; };
  let n = 0, sum = 0, sum2 = 0, clip = 0, lap = 0, lap2 = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const v = L(x, y);
    sum += v; sum2 += v * v; n++;
    if (v > 247) clip++;
    const l = 4 * v - L(x - 1, y) - L(x + 1, y) - L(x, y - 1) - L(x, y + 1);
    lap += l; lap2 += l * l;
  }
  const mean = sum / n, varL = Math.max(1, sum2 / n - mean * mean);
  const varLap = lap2 / n - (lap / n) ** 2;
  // Ketajaman relatif terhadap kontras, supaya tidak tertipu cahaya.
  const sharp = varLap / varL;
  return { mean, clip: clip / n, sharp, contrast: Math.sqrt(varL), face };
}
