// Peran Kamera: rekam dari browser, zoom mulus, galeri take, level, tally, slate,
// kiriman take ke Studio, dan kontrol jarak jauh dari Studio.
import * as C from './core.js';
import { startCameraShare, sendTake } from './rtc.js';
import * as S from './store.js';

const RES = { '720': [1280, 720], '1080': [1920, 1080], '2160': [3840, 2160] };
const RES_LABEL = { '720': '720p', '1080': '1080p', '2160': '4K' };
const BITRATE = { '720': 8e6, '1080': 16e6, '2160': 45e6 };
const pref = (k, d) => localStorage.getItem('prompter:cam:' + k) ?? d;
const setPref = (k, v) => localStorage.setItem('prompter:cam:' + k, v);
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const MULTI = /triple|tiga|dual wide|lebar ganda|ganda lebar|dual|ganda/i;
const WIDEMULTI = /triple|tiga|dual wide|lebar ganda|ganda lebar|ultra/i;
const FRONT = /front|depan|user|facetime/i;

function pickMime() {
  if (!window.MediaRecorder) return null;
  const opts = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return opts.find(t => MediaRecorder.isTypeSupported(t)) || '';
}
const isExtMic = label => !!label && !/(iphone|ipad|built.?in|bawaan|internal|default|^microphone$|^mikrofon$|android)/i.test(label);
const ease = x => x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
const fmtZ = z => (z < 1 ? z.toFixed(1).replace(/^0/, '') : (Math.abs(z - Math.round(z)) < 0.05 ? String(Math.round(z)) : z.toFixed(1))) + '×';

export function renderCamera(room, ui) {
  const { app, onCleanup, mainAction, bindHeader, icon } = ui;
  const joinedAt = room.sync.now();
  let facing = pref('facing', 'environment');
  let res = pref('res', '1080');
  let fps = +pref('fps', '30');
  let micId = pref('mic', '');
  let rearDev = pref('rearDev', '');
  let grid = pref('grid', '1') === '1';
  let showText = pref('text', '0') === '1';
  let frame = pref('frame', 'off');
  let levelOn = false;
  const FRAMES = ['off', '1:1', '4:5', '16:9'];
  let stream = null, rec = null, chunks = [], recStart = 0, recN = 0, recScene = -1, torchOn = false;
  let caps = {}, audioCtx = null, analyser = null, meterSrc = null;
  let zoom = { ok: false, base: 1, min: 1, max: 1, cur: 1 };
  let armed = true;
  const mime = pickMime();

  app.innerHTML = `
  <div class="cam">
    <video id="v" playsinline muted autoplay></video>
    <canvas class="freeze" id="frz" hidden></canvas>
    <div class="cam-grid" id="grid"></div>
    <div class="frame-guide" id="fguide" hidden></div>
    <div class="level" id="level" hidden><i class="lv-l"></i><i class="lv-c"></i><i class="lv-r"></i></div>
    <div class="focus-ring" id="ring" hidden></div>
    <div class="cam-text" id="ctext" hidden><div class="cam-text-in" id="ctextin"></div></div>
    <div class="cd small" id="cd" hidden></div>
    <div class="cam-shade-t"></div><div class="cam-shade-b"></div>
    <div class="tally"></div>
    <div class="slate" id="slate" hidden></div>
    <div class="cam-msg" id="msg" hidden></div>
    <div class="cam-top">
      <button class="chip hide-rec" data-nav="pilih" aria-label="Ganti peran">${icon('video')}<span>${C.esc(room.code)}</span></button>
      <span class="conn hide-rec" data-conn></span>
      <span class="rec-time" id="rtime">00:00</span>
      <span class="spacer"></span>
      <span class="badge-sm" id="disarm" title="Tidak ikut merekam" hidden>${icon('video-off')}</span>
      <span class="meter" title="Level suara">${icon('mic')}<span class="mbar"><i id="lvl"></i></span></span>
      <button class="ibtn glass round hide-rec" id="set" aria-label="Pengaturan kamera">${icon('settings-2')}</button>
    </div>
    <div class="cam-tools hide-rec">
      <button class="tool fmt" id="fmt" aria-label="Format"></button>
      <button class="tool" id="gridb" aria-label="Grid">${icon('grid-3x3')}</button>
      <button class="tool" id="frameb" aria-label="Bingkai">${icon('crop')}<small id="frlab"></small></button>
      <button class="tool" id="levelb" aria-label="Level">${icon('ruler')}</button>
      <button class="tool" id="textb" aria-label="Teks di layar">${icon('scroll-text')}</button>
      <button class="tool" id="torch" hidden aria-label="Lampu">${icon('flashlight')}</button>
    </div>
    <div class="zoom-pop" id="zpop" hidden></div>
    <div class="exp" id="exp" hidden>${icon('sun')}<input type="range" id="expr" aria-label="Eksposur"></div>
    <div class="cam-bottom">
      <div class="zoombar" id="zbar" hidden>
        <div class="lenses" id="lenses"></div>
        <div class="zdial" id="zdial" hidden><input type="range" id="zr" min="0" max="1000" aria-label="Zoom"></div>
      </div>
      <div class="shutter-row">
        <button class="thumb hide-rec" id="gal" aria-label="Galeri take"><img id="gimg" alt="">${icon('images')}<span id="gcount"></span><i class="sendring" id="sring" hidden></i></button>
        <button class="recbtn" id="rec" aria-label="Rekam"><i></i></button>
        <button class="roundbtn hide-rec" id="flip" aria-label="Ganti kamera">${icon('switch-camera')}</button>
      </div>
    </div>
  </div>`;
  document.body.className = 'is-camera';
  C.keepAwake(true);
  bindHeader(app);
  S.persist();
  const $ = s => app.querySelector(s);
  const v = $('#v'), msg = $('#msg'), camEl = $('.cam');
  const note = t => window.dispatchEvent(new CustomEvent('prompter-toast', { detail: t }));

  // Cegah Safari memperbesar atau memperkecil halaman saat layar dicubit.
  const stopGesture = e => e.preventDefault();
  document.addEventListener('gesturestart', stopGesture);
  document.addEventListener('gesturechange', stopGesture);
  onCleanup(() => { document.removeEventListener('gesturestart', stopGesture); document.removeEventListener('gesturechange', stopGesture); });

  const showMsg = (t, btn, fn) => {
    msg.hidden = !t;
    msg.innerHTML = t ? `<p>${t}</p>${btn ? `<button class="btn primary" id="retry">${btn}</button>` : ''}` : '';
    const r = msg.querySelector('#retry'); if (r) r.onclick = fn || (() => start());
  };
  const updChips = () => {
    $('#fmt').innerHTML = `<b>${RES_LABEL[res]}</b><small>${fps}</small>`;
    $('#gridb').classList.toggle('on', grid); $('#grid').hidden = !grid;
    $('#textb').classList.toggle('on', showText); $('#ctext').hidden = !showText;
    $('#torch').classList.toggle('on', torchOn);
    $('#frlab').textContent = frame === 'off' ? '' : frame;
    $('#frameb').classList.toggle('on', frame !== 'off');
    const fg = $('#fguide'); fg.hidden = frame === 'off';
    if (frame !== 'off') { const [a, b] = frame.split(':').map(Number); fg.style.setProperty('--ar', `${a}/${b}`); fg.style.setProperty('--arn', a / b); }
    $('#levelb').classList.toggle('on', levelOn); $('#level').hidden = !levelOn;
    $('#disarm').hidden = armed;
  };
  updChips();

  // ---------- Status untuk Studio ----------
  let health = {};
  let curVals = {};
  const capsInfo = () => {
    const c = caps || {}, o = {};
    const rng = x => x && typeof x.min === 'number' && x.max > x.min ? [x.min, x.max, x.step || 0] : null;
    if (zoom.ok) o.zoom = [+(zoom.min / zoom.base).toFixed(2), +(zoom.max / zoom.base).toFixed(2)];
    o.presets = presets();
    if (rng(c.exposureCompensation)) o.ec = rng(c.exposureCompensation);
    if (rng(c.iso)) o.iso = rng(c.iso);
    if (rng(c.exposureTime)) o.et = rng(c.exposureTime);
    if (rng(c.colorTemperature)) o.wbk = rng(c.colorTemperature);
    if (rng(c.focusDistance)) o.focus = rng(c.focusDistance);
    if (c.torch) o.torch = true;
    return o;
  };
  const presence = () => room.setPresence({ cam: {
    ready: !!stream, rec: !!rec, fmt: `${RES_LABEL[res]}·${fps}`, res, fps, n: recN || 0, facing, armed,
    lenses: presets().map(fmtZ), lens: zoom.ok ? fmtZ(zoom.cur / zoom.base) : '',
    zoomNow: +(zoom.cur / zoom.base).toFixed(2), caps: capsInfo(), cur: { ...curVals, torch: torchOn }, health
  } });

  async function readHealth() {
    const h = {};
    try { const e = await navigator.storage.estimate(); if (e && e.quota) h.free = Math.max(0, e.quota - (e.usage || 0)); } catch {}
    try { if (navigator.getBattery) { const b = await navigator.getBattery(); h.batt = Math.round(b.level * 100); h.chg = !!b.charging; } } catch {}
    const at = stream && stream.getAudioTracks()[0];
    h.mic = at ? (at.label || 'Mikrofon') : '';
    h.ext = isExtMic(h.mic);
    health = h; presence();
  }
  const hT = setInterval(readHealth, 20000);
  onCleanup(() => clearInterval(hT));

  // ---------- Kamera ----------
  const frz = $('#frz');
  function freeze() {
    try {
      if (!v.videoWidth) return;
      frz.width = 320; frz.height = Math.round(320 * v.videoHeight / v.videoWidth);
      frz.getContext('2d').drawImage(v, 0, 0, frz.width, frz.height);
      frz.classList.toggle('selfie', v.classList.contains('selfie'));
      frz.hidden = false; frz.classList.remove('out');
    } catch {}
  }
  function unfreeze() {
    if (frz.hidden || frz.classList.contains('out')) return;
    frz.classList.add('out');
    setTimeout(() => { frz.hidden = true; frz.classList.remove('out'); }, 350);
  }
  async function pickRearDevice() {
    try {
      const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput' && d.label && !FRONT.test(d.label));
      const best = devs.find(d => /triple|tiga/i.test(d.label)) || devs.find(d => /dual wide|lebar ganda|ganda lebar/i.test(d.label)) || devs.find(d => MULTI.test(d.label));
      return best ? best.deviceId : '';
    } catch { return ''; }
  }
  let starting = false;
  async function start(opts = {}) {
    if (rec || starting) return;
    starting = true;
    if (stream) { freeze(); stream.getTracks().forEach(t => t.stop()); }
    stream = null;
    const [w, h] = RES[res];
    const video = { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: fps } };
    if (facing === 'environment' && rearDev) video.deviceId = { exact: rearDev }; else video.facingMode = facing;
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    if (micId) audio.deviceId = { exact: micId };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video, audio });
    } catch (err) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing }, audio: true });
        if (facing === 'environment') { rearDev = ''; setPref('rearDev', ''); }
      } catch {
        starting = false; unfreeze();
        showMsg('Izinkan akses kamera dan mikrofon', 'Coba lagi');
        presence(); return;
      }
    }
    // Kamera belakang: pakai kamera gabungan iPhone agar perpindahan lensa mulus.
    if (facing === 'environment' && !rearDev && !opts.noPick) {
      const best = await pickRearDevice();
      const curId = stream.getVideoTracks()[0].getSettings().deviceId;
      if (best && best !== curId) { rearDev = best; setPref('rearDev', best); starting = false; return start({ noPick: true }); }
      if (best) { rearDev = best; setPref('rearDev', best); }
    }
    v.srcObject = stream;
    v.classList.toggle('selfie', facing === 'user');
    showMsg('');
    v.onplaying = () => setTimeout(unfreeze, 120);
    setTimeout(unfreeze, 1500);
    room.camStream = stream; room.emit('camstream');
    const vt = stream.getVideoTracks()[0];
    caps = (vt && vt.getCapabilities) ? vt.getCapabilities() : {};
    $('#torch').hidden = !caps.torch;
    torchOn = false;
    setupZoom(vt);
    setupExposure();
    applyWB();
    setupMeter();
    starting = false;
    updChips(); readHealth(); presence();
  }

  // ---------- Zoom ----------
  function setupZoom(vt) {
    const z = caps.zoom;
    const label = (vt && vt.label) || '';
    if (z && z.max > z.min) {
      const base = facing === 'environment' && IOS && z.min >= 1 && WIDEMULTI.test(label) ? 2 : 1;
      const set = vt.getSettings ? vt.getSettings() : {};
      zoom = { ok: true, base, min: z.min, max: z.max, cur: set.zoom || z.min };
      // Mulai di 1× seperti app Kamera.
      if (base === 2 && Math.abs(zoom.cur - 2) > 0.01) { applyZoom(2); zoom.cur = 2; }
    } else zoom = { ok: false, base: 1, min: 1, max: 1, cur: 1 };
    drawLenses();
  }
  function presets() {
    if (!zoom.ok) return [];
    const lo = zoom.min / zoom.base, hi = zoom.max / zoom.base;
    const list = [0.5, 1, 2, 3, 5].filter(x => x >= lo - 0.01 && x <= hi + 0.01);
    if (!list.length || list[0] > lo + 0.05) list.unshift(+lo.toFixed(1));
    return list;
  }
  let zBusy = false, zWant = null;
  async function applyZoom(z) {
    if (!stream) return;
    zWant = C.clamp(z, zoom.min, zoom.max);
    if (zBusy) return;
    zBusy = true;
    while (zWant != null) {
      const t = zWant; zWant = null;
      try { await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ zoom: t }] }); } catch {}
    }
    zBusy = false;
  }
  let ramp = null;
  function zoomTo(disp, animate = true) {
    if (!zoom.ok) return;
    const target = C.clamp(disp * zoom.base, zoom.min, zoom.max);
    cancelAnimationFrame(ramp);
    if (!animate) { applyZoom(target); zoom.cur = target; markLens(); return; }
    const from = zoom.cur, t0 = performance.now(), dur = 420;
    const step = now => {
      const k = Math.min(1, (now - t0) / dur);
      // Dirambat secara logaritmik supaya perubahan terasa rata.
      const z = from * Math.pow(target / from, ease(k));
      zoom.cur = z; applyZoom(z); markLens();
      if (k < 1) ramp = requestAnimationFrame(step); else presence();
    };
    ramp = requestAnimationFrame(step);
  }
  function drawLenses() {
    const box = $('#lenses');
    const ps = presets();
    $('#zbar').hidden = !zoom.ok;
    if (!zoom.ok) { box.innerHTML = ''; return; }
    box.innerHTML = ps.map((p, i) => `<button class="lens" data-i="${i}">${fmtZ(p)}</button>`).join('');
    box.querySelectorAll('[data-i]').forEach(b => b.onclick = () => {
      const p = ps[+b.dataset.i];
      if (Math.abs(zoom.cur / zoom.base - p) < 0.05 || ps.length === 1) { toggleDial(); return; }
      zoomTo(p);
    });
    markLens();
  }
  function markLens() {
    const ps = presets(); if (!ps.length) return;
    const d = zoom.cur / zoom.base;
    let k = 0; ps.forEach((p, i) => { if (d >= p - 0.05) k = i; });
    $('#lenses').querySelectorAll('.lens').forEach((b, i) => {
      b.classList.toggle('on', i === k);
      b.textContent = i === k ? fmtZ(Math.abs(d - ps[i]) < 0.05 ? ps[i] : d) : fmtZ(ps[i]).replace('×', '');
    });
    const zr = $('#zr');
    if (zoom.ok && document.activeElement !== zr) zr.value = Math.round(1000 * Math.log(zoom.cur / zoom.min) / Math.log(zoom.max / zoom.min));
  }
  function toggleDial(force) {
    const dl = $('#zdial');
    dl.hidden = force != null ? !force : !dl.hidden;
    $('#lenses').classList.toggle('dim', !dl.hidden);
    clearTimeout(dl._t);
    if (!dl.hidden) dl._t = setTimeout(() => toggleDial(false), 4000);
  }
  $('#zr').addEventListener('input', e => {
    const k = +e.target.value / 1000;
    const z = zoom.min * Math.pow(zoom.max / zoom.min, k);
    cancelAnimationFrame(ramp); zoom.cur = z; applyZoom(z); markLens(); showZoomPop();
    toggleDial(true);
  });
  $('#zr').addEventListener('change', () => presence());
  const zpop = $('#zpop');
  function showZoomPop() {
    zpop.hidden = false; zpop.textContent = fmtZ(zoom.cur / zoom.base);
    clearTimeout(zpop._t); zpop._t = setTimeout(() => { zpop.hidden = true; }, 900);
  }
  // Cubit untuk zoom.
  const pts = new Map();
  let pinch = null, pinchEnd = 0;
  camEl.addEventListener('pointerdown', e => {
    pts.set(e.pointerId, e);
    if (pts.size === 2 && zoom.ok) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, z: zoom.cur }; cancelAnimationFrame(ramp); }
  });
  camEl.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, e);
    if (pinch && pts.size === 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const z = C.clamp(pinch.z * Math.pow(d / pinch.d, 1.2), zoom.min, zoom.max);
      zoom.cur = z; applyZoom(z); markLens(); showZoomPop();
    }
  });
  const ptrEnd = e => { pts.delete(e.pointerId); if (pts.size < 2 && pinch) { pinch = null; pinchEnd = Date.now(); presence(); } };
  camEl.addEventListener('pointerup', ptrEnd); camEl.addEventListener('pointercancel', ptrEnd);

  // ---------- Eksposur, white balance, fokus ----------
  const applyAdv = adv => { const vt = stream && stream.getVideoTracks()[0]; if (vt) return vt.applyConstraints({ advanced: [adv] }).catch(() => {}); };
  function applyWB() {
    if (!stream || !caps.whiteBalanceMode) return;
    const val = pref('wb', 'auto');
    applyAdv(val === 'auto' ? { whiteBalanceMode: 'continuous' } : { whiteBalanceMode: 'manual', colorTemperature: +val });
    curVals.wbk = val;
  }
  const keepExp = () => { const ex = $('#exp'); clearTimeout(ex._t); ex._t = setTimeout(() => { ex.hidden = true; }, 4000); };
  function setupExposure() {
    const e = caps.exposureCompensation;
    const r = $('#expr');
    if (!e || e.max <= e.min) { $('#exp').hidden = true; return; }
    r.min = e.min; r.max = e.max; r.step = e.step || 0.1; r.value = curVals.ec || 0;
    r.oninput = () => { applyAdv({ exposureCompensation: +r.value }); curVals.ec = +r.value; keepExp(); };
    r.onchange = () => presence();
  }

  function setupMeter() {
    try {
      const at = stream.getAudioTracks()[0];
      if (!at) return;
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (meterSrc) try { meterSrc.disconnect(); } catch {}
      meterSrc = audioCtx.createMediaStreamSource(new MediaStream([at]));
      analyser = audioCtx.createAnalyser(); analyser.fftSize = 512;
      meterSrc.connect(analyser);
    } catch {}
  }
  const resumeAudio = () => { if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume(); };
  camEl.addEventListener('pointerdown', resumeAudio);

  function focusAt(x, y, cx, cy) {
    const ring = $('#ring');
    const r = camEl.getBoundingClientRect();
    ring.style.left = (cx - r.left) + 'px'; ring.style.top = (cy - r.top) + 'px'; ring.hidden = false;
    ring.style.animation = 'none'; void ring.offsetWidth; ring.style.animation = '';
    clearTimeout(ring._t); ring._t = setTimeout(() => { ring.hidden = true; }, 1200);
    if (caps.exposureCompensation) { $('#exp').hidden = false; keepExp(); }
    const adv = { pointsOfInterest: [{ x, y }] };
    if (caps.focusMode && caps.focusMode.includes('single-shot')) adv.focusMode = 'single-shot';
    applyAdv(adv);
  }
  v.addEventListener('click', e => {
    if (pinch || Date.now() - pinchEnd < 400) return;
    const r = v.getBoundingClientRect();
    focusAt((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, e.clientX, e.clientY);
  });

  start();

  // ---------- Tombol ----------
  $('#flip').onclick = () => { if (rec) return; facing = facing === 'user' ? 'environment' : 'user'; setPref('facing', facing); start(); };
  $('#gridb').onclick = () => { grid = !grid; setPref('grid', grid ? '1' : '0'); updChips(); };
  $('#textb').onclick = () => { showText = !showText; setPref('text', showText ? '1' : '0'); updChips(); layoutText(); };
  $('#torch').onclick = async () => { torchOn = !torchOn; try { await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: torchOn }] }); } catch { torchOn = false; } updChips(); presence(); };
  $('#fmt').onclick = () => openSettings();
  $('#set').onclick = () => openSettings();
  $('#frameb').onclick = () => { frame = FRAMES[(FRAMES.indexOf(frame) + 1) % FRAMES.length]; setPref('frame', frame); updChips(); };

  // ---------- Level (pakai gravitasi, dihaluskan) ----------
  let g = null, motionH = null, gotMotion = false;
  const lvEl = $('#level');
  const onMotion = e => {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null) return;
    gotMotion = true;
    let x = a.x, y = a.y, z = a.z || 0;
    if (IOS) { x = -x; y = -y; z = -z; }
    if (!g) g = { x, y, z };
    const k = 0.12;
    g.x += (x - g.x) * k; g.y += (y - g.y) * k; g.z += (z - g.z) * k;
  };
  let lvRaf;
  const lvTick = () => {
    if (g) {
      lvEl.classList.toggle('flatphone', Math.abs(g.z) > 8.6);
      const ang = (screen.orientation && screen.orientation.angle) ?? (window.orientation || 0);
      let deg = Math.atan2(g.x, g.y) * 180 / Math.PI - ang;
      deg = ((deg + 540) % 360) - 180;
      if (deg > 90) deg -= 180; else if (deg < -90) deg += 180;
      lvEl.querySelector('.lv-c').style.transform = `rotate(${deg.toFixed(2)}deg)`;
      lvEl.classList.toggle('flat', Math.abs(deg) < 1);
    }
    lvRaf = requestAnimationFrame(lvTick);
  };
  $('#levelb').onclick = async () => {
    if (levelOn) { levelOn = false; window.removeEventListener('devicemotion', motionH); cancelAnimationFrame(lvRaf); updChips(); return; }
    let ok = true;
    try { if (window.DeviceMotionEvent && DeviceMotionEvent.requestPermission) ok = (await DeviceMotionEvent.requestPermission()) === 'granted'; } catch { ok = false; }
    if (!ok) { note('Izinkan akses gerak dan orientasi untuk level'); return; }
    levelOn = true; g = null; gotMotion = false;
    motionH = onMotion;
    window.addEventListener('devicemotion', motionH);
    lvTick();
    setTimeout(() => { if (levelOn && !gotMotion) note('Sensor kemiringan tidak terbaca di perangkat ini'); }, 2500);
    updChips();
  };
  onCleanup(() => { if (motionH) window.removeEventListener('devicemotion', motionH); cancelAnimationFrame(lvRaf); });
  $('#rec').onclick = () => { resumeAudio(); mainAction(true); };
  $('#gal').onclick = () => openGallery();

  // ---------- Pengaturan ----------
  async function openSettings() {
    if (rec) return;
    let mics = [];
    try { mics = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput'); } catch {}
    const set = stream && stream.getVideoTracks()[0] ? stream.getVideoTracks()[0].getSettings() : {};
    const w = document.createElement('div');
    w.className = 'modal dark';
    w.innerHTML = `<div class="sheet">
      <div class="grabber"></div>
      <div class="sheet-h"><span></span><b>Kamera</b><button class="ibtn round" data-x aria-label="Selesai">${icon('check')}</button></div>
      <p class="muted small center">${set.width || '?'}×${set.height || '?'} · ${Math.round(set.frameRate || 0)} fps${health.free ? ` · sisa ${(health.free / 1e9).toFixed(1)} GB` : ''}</p>
      <div class="group">
        <div class="setrow"><span>${icon('aperture')}Resolusi</span><div class="seg">${['720', '1080', '2160'].map(r => `<button data-res="${r}" class="${r === res ? 'on' : ''}">${RES_LABEL[r]}</button>`).join('')}</div></div>
        <div class="setrow"><span>${icon('gauge')}FPS</span><div class="seg">${[24, 30, 60].map(f => `<button data-fps="${f}" class="${f === fps ? 'on' : ''}">${f}</button>`).join('')}</div></div>
        ${caps.whiteBalanceMode && caps.whiteBalanceMode.includes('manual') && caps.colorTemperature ? `<label class="setrow"><span>${icon('thermometer')}White balance</span><select id="wb"><option value="auto">Otomatis</option>${[3200, 4000, 5000, 5600, 6500].filter(k => k >= caps.colorTemperature.min && k <= caps.colorTemperature.max).map(k => `<option value="${k}" ${String(k) === pref('wb', 'auto') ? 'selected' : ''}>${k}K</option>`).join('')}</select></label>` : ''}
        <label class="setrow"><span>${icon('mic')}Mikrofon</span><select id="mic"><option value="">Bawaan sistem</option>${mics.map(m => `<option value="${C.esc(m.deviceId)}" ${m.deviceId === micId ? 'selected' : ''}>${C.esc(m.label || 'Mikrofon')}</option>`).join('')}</select></label>
      </div>
    </div>`;
    document.body.appendChild(w);
    let changed = false;
    w.querySelectorAll('[data-res]').forEach(b => b.onclick = () => { res = b.dataset.res; setPref('res', res); changed = true; w.querySelectorAll('[data-res]').forEach(x => x.classList.toggle('on', x === b)); });
    w.querySelectorAll('[data-fps]').forEach(b => b.onclick = () => { fps = +b.dataset.fps; setPref('fps', fps); changed = true; w.querySelectorAll('[data-fps]').forEach(x => x.classList.toggle('on', x === b)); });
    w.querySelector('#mic').onchange = e => { micId = e.target.value; setPref('mic', micId); changed = true; };
    const wb = w.querySelector('#wb');
    if (wb) wb.onchange = () => { setPref('wb', wb.value); applyWB(); presence(); };
    const close = () => { w.classList.add('closing'); setTimeout(() => w.remove(), 200); if (changed) start(); };
    w.querySelector('[data-x]').onclick = close;
    w.addEventListener('click', e => { if (e.target === w) close(); });
  }

  // ---------- Rekaman ----------
  function begin(n, scene) {
    if (mime === null) { showMsg('Browser ini tidak bisa merekam video'); return; }
    if (!stream) { showMsg('Kamera belum terbuka. Take tidak terekam.', 'Buka kamera'); return; }
    chunks = [];
    try { rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: BITRATE[res] * (fps >= 50 ? 1.5 : 1), audioBitsPerSecond: 192000 }); }
    catch { try { rec = new MediaRecorder(stream); } catch { showMsg('Perekam tidak bisa dimulai.'); return; } }
    recN = n; recScene = scene == null ? -1 : scene; recStart = room.sync.now();
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = finish;
    rec.start(1000);
    camEl.classList.add('recording');
    toggleDial(false);
    showSlate();
    presence();
  }
  function showSlate() {
    const s = $('#slate');
    const sc = recScene >= 0 && room.parsed.scenes[recScene] ? room.parsed.scenes[recScene].title : '';
    s.innerHTML = `<div class="slate-in">${icon('clapperboard')}<div class="slate-n">${recScene >= 0 ? `<b>${C.sceneLabel(recScene)}</b>` : ''}<b>T${recN}</b></div>${sc ? `<div class="slate-s">${C.esc(sc)}</div>` : ''}<div class="slate-d">${C.esc(room.name)} · ${new Date().toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div></div>`;
    s.hidden = false; s.classList.remove('out');
    clearTimeout(s._t); s._t = setTimeout(() => { s.classList.add('out'); setTimeout(() => { s.hidden = true; }, 400); }, 1600);
  }
  async function finish() {
    const type = (rec && rec.mimeType) || mime || 'video/mp4';
    const ext = type.includes('mp4') ? 'mp4' : 'webm';
    const dur = room.sync.now() - recStart;
    const blob = new Blob(chunks, { type });
    rec = null; chunks = [];
    camEl.classList.remove('recording');
    presence();
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    const sc = recScene >= 0 ? `${C.sceneLabel(recScene)}-` : '';
    const who = (room.name || 'kamera').replace(/[^a-z0-9]+/gi, '').slice(0, 12);
    const name = `${sc}T${p(recN)}-${who}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.${ext}`;
    const thumb = await makeThumb(blob).catch(() => '');
    const take = { id: `${Date.now()}-${recN}-${room.id}`, n: recN, scene: recScene, room: room.code, at: recStart, dur, type, name, size: blob.size, blob, thumb, saved: false, sent: false };
    try { await S.putTake(take); } catch { memTakes.unshift(take); }
    room.sync.update('takes', { [`${recN}/n`]: recN, [`${recN}/dur`]: dur, [`${recN}/at`]: recStart, [`${recN}/by`]: room.name, [`${recN}/size`]: blob.size, [`${recN}/scene`]: recScene });
    refreshThumb();
    readHealth();
    setTimeout(pump, 800);
  }
  const memTakes = [];
  const getTakes = async () => { let a = []; try { a = await S.allTakes(); } catch {} return [...memTakes, ...a]; };

  function makeThumb(blob) {
    return new Promise((res2, rej) => {
      const vv = document.createElement('video');
      vv.muted = true; vv.playsInline = true; vv.preload = 'auto';
      const url = URL.createObjectURL(blob);
      vv.src = url;
      const done = () => {
        try {
          const c = document.createElement('canvas');
          const w = 240, h = Math.round(240 * (vv.videoHeight || 16) / (vv.videoWidth || 9));
          c.width = w; c.height = h;
          c.getContext('2d').drawImage(vv, 0, 0, w, h);
          res2(c.toDataURL('image/jpeg', 0.7));
        } catch (e) { rej(e); }
        URL.revokeObjectURL(url);
      };
      vv.onloadeddata = () => { vv.currentTime = Math.min(0.5, (vv.duration || 1) / 2); };
      vv.onseeked = done;
      vv.onerror = () => { URL.revokeObjectURL(url); rej(new Error('thumb')); };
      setTimeout(() => rej(new Error('timeout')), 6000);
    });
  }
  async function refreshThumb() {
    const t = await getTakes();
    const img = $('#gimg');
    if (!img) return;
    img.src = t[0] && t[0].thumb ? t[0].thumb : '';
    img.hidden = !(t[0] && t[0].thumb);
    $('#gcount').textContent = t.length ? t.length : '';
    $('#gal').classList.toggle('empty', !t.length);
    room.unsaved = t.filter(x => !x.saved && !x.sent).length;
  }
  refreshThumb();

  // ---------- Kirim take ke Studio ----------
  let sending = false;
  const sring = $('#sring');
  async function pump() {
    if (sending || rec || !room.opts.autoSend) return;
    const dc = Object.values(room.takeChannels || {}).find(d => d.readyState === 'open');
    if (!dc) return;
    const t = (await getTakes()).slice().reverse().find(x => !x.sent && x.blob);
    if (!t) return;
    sending = true; sring.hidden = false; sring.style.setProperty('--p', 0);
    try {
      await sendTake(dc, t, { name: t.name, mime: t.type, n: t.n, scene: t.scene, dur: t.dur, at: t.at, by: room.name }, p => sring.style.setProperty('--p', p.toFixed(3)));
      t.sent = true;
      try { await S.putTake(t); } catch {}
      room.sync.update('takes', { [`${t.n}/sent`]: true });
    } catch {}
    sending = false; sring.hidden = true;
    refreshThumb();
    setTimeout(pump, 500);
  }
  onCleanup(room.sub('takechan', () => setTimeout(pump, 500)));
  onCleanup(room.sub('opts', () => setTimeout(pump, 500)));

  async function saveTake(t) {
    const file = new File([t.blob], t.name, { type: t.type });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); }
      else { const u = URL.createObjectURL(t.blob); const a = document.createElement('a'); a.href = u; a.download = t.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 10000); }
      t.saved = true; try { await S.putTake(t); } catch {}
      return true;
    } catch (e) { return false; }
  }

  async function openGallery() {
    if (rec) return;
    const w = document.createElement('div');
    w.className = 'modal dark';
    w.innerHTML = `<div class="sheet gallery"><div class="grabber"></div><div class="sheet-h"><span></span><b>Take</b><button class="ibtn round" data-x aria-label="Tutup">${icon('x')}</button></div><div id="glist"></div><p class="muted small center" id="gusage"></p></div>`;
    document.body.appendChild(w);
    const close = () => { w.classList.add('closing'); setTimeout(() => w.remove(), 200); refreshThumb(); };
    w.querySelector('[data-x]').onclick = close;
    w.addEventListener('click', e => { if (e.target === w) close(); });
    const list = w.querySelector('#glist');
    const render = async () => {
      const takes = await getTakes();
      list.innerHTML = takes.length ? takes.map((t, i) => `<div class="gitem">
        <button class="gthumb" data-play="${i}" aria-label="Putar">${t.thumb ? `<img src="${t.thumb}" alt="">` : ''}<span>${icon('play')}</span></button>
        <div class="ginfo"><b>${t.scene >= 0 ? C.sceneLabel(t.scene) + ' · ' : ''}Take ${t.n}</b><span class="muted small">${C.fmtDur(t.dur)} · ${(t.size / 1e6).toFixed(t.size < 1e7 ? 1 : 0)} MB · ${new Date(t.at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
        <span class="gflags">${t.sent ? `<span class="flag ok">${icon('monitor-check')}Studio</span>` : ''}${t.saved ? `<span class="flag ok">${icon('check')}Foto</span>` : ''}</span>
        <div class="gact"><button class="ibtn ${t.saved ? 'on' : 'primary'}" data-save="${i}" aria-label="Simpan ke Foto" title="Simpan ke Foto">${icon(t.saved ? 'check' : 'download')}</button><button class="ibtn" data-del="${i}" aria-label="Hapus" title="Hapus">${icon('trash-2')}</button></div></div></div>`).join('')
        : `<div class="empty">${icon('images')}<span>Belum ada take</span></div>`;
      list.querySelectorAll('[data-play]').forEach(b => b.onclick = () => play(takes[+b.dataset.play]));
      list.querySelectorAll('[data-save]').forEach(b => b.onclick = async () => { b.disabled = true; await saveTake(takes[+b.dataset.save]); render(); });
      list.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
        const t = takes[+b.dataset.del];
        if (!confirm(`Hapus take ${t.n} dari HP ini?${t.saved || t.sent ? '' : ' Take ini belum disimpan ke Foto atau Studio.'}`)) return;
        const mi = memTakes.indexOf(t); if (mi >= 0) memTakes.splice(mi, 1); else await S.delTake(t.id).catch(() => {});
        render();
      });
      const u = await S.usage();
      if (u && u.quota) w.querySelector('#gusage').textContent = `${(u.usage / 1e9).toFixed(1)} / ${(u.quota / 1e9).toFixed(0)} GB`;
    };
    render();
  }
  function play(t) {
    const u = URL.createObjectURL(t.blob);
    const w = document.createElement('div');
    w.className = 'modal player';
    w.innerHTML = `<div class="playwrap"><video src="${u}" controls playsinline autoplay></video><button class="ibtn glass round" data-x aria-label="Tutup">${icon('x')}</button></div>`;
    document.body.appendChild(w);
    const close = () => { w.querySelector('video').pause(); w.remove(); URL.revokeObjectURL(u); };
    w.querySelector('[data-x]').onclick = close;
  }

  // ---------- Teks kecil di layar kamera ----------
  const ctext = $('#ctext'), ctin = $('#ctextin');
  let tmax = 1;
  const layoutText = () => {
    ctin.innerHTML = room.parsed.html;
    const H = ctext.clientHeight;
    ctin.style.paddingTop = (H * 0.35) + 'px'; ctin.style.paddingBottom = (H * 0.65) + 'px';
    tmax = Math.max(1, ctin.offsetHeight - H);
  };
  layoutText(); onCleanup(room.sub('script', layoutText));

  // ---------- Kontrol dari Studio ----------
  const me = () => (room.devices || {})[room.id] || {};
  let lastCtl = (me().ctl && me().ctl.at) || 0;
  const applied = {};
  const onCtl = async () => {
    const ctl = me().ctl;
    if (!ctl || !ctl.at || ctl.at <= lastCtl) return;
    lastCtl = ctl.at;
    const ch = k => ctl[k] !== undefined && JSON.stringify(ctl[k]) !== JSON.stringify(applied[k]);
    const mark = k => { applied[k] = ctl[k]; };
    if (ch('arm')) { armed = ctl.arm !== false; mark('arm'); updChips(); }
    if (!rec) {
      let restart = false;
      if (ch('res') && RES[ctl.res]) { res = ctl.res; setPref('res', res); restart = true; mark('res'); }
      if (ch('fps') && [24, 30, 60].includes(+ctl.fps)) { fps = +ctl.fps; setPref('fps', fps); restart = true; mark('fps'); }
      if (ch('facing') && ['user', 'environment'].includes(ctl.facing)) { facing = ctl.facing; setPref('facing', facing); restart = true; mark('facing'); }
      if (restart) await start();
    }
    if (ch('zoom') && zoom.ok) { zoomTo(+ctl.zoom); mark('zoom'); }
    if (ch('ec') && caps.exposureCompensation) { applyAdv({ exposureCompensation: +ctl.ec }); curVals.ec = +ctl.ec; $('#expr').value = +ctl.ec; mark('ec'); }
    if ((ch('iso') || ch('et')) && (caps.iso || caps.exposureTime)) {
      const autoIso = ctl.iso == null || ctl.iso === 'auto', autoEt = ctl.et == null || ctl.et === 'auto';
      if (autoIso && autoEt) applyAdv({ exposureMode: 'continuous' });
      else { const a = { exposureMode: 'manual' }; if (caps.iso && !autoIso) a.iso = +ctl.iso; if (caps.exposureTime && !autoEt) a.exposureTime = +ctl.et; applyAdv(a); }
      curVals.iso = ctl.iso; curVals.et = ctl.et; mark('iso'); mark('et');
    }
    if (ch('wbk')) { setPref('wb', ctl.wbk === 'auto' ? 'auto' : String(ctl.wbk)); applyWB(); mark('wbk'); }
    if (ch('focus') && caps.focusDistance) { if (ctl.focus === 'auto') applyAdv({ focusMode: 'continuous' }); else applyAdv({ focusMode: 'manual', focusDistance: +ctl.focus }); curVals.focus = ctl.focus; mark('focus'); }
    if (ch('poi') && ctl.poi) { const r = camEl.getBoundingClientRect(); focusAt(ctl.poi.x, ctl.poi.y, r.left + ctl.poi.x * r.width, r.top + ctl.poi.y * r.height); mark('poi'); }
    if (ch('torch') && caps.torch) { torchOn = !!ctl.torch; applyAdv({ torch: torchOn }); mark('torch'); updChips(); }
    presence();
  };
  onCleanup(room.sub('devices', onCtl));

  const onState = () => {
    const s = room.st, r = s.rec || {};
    if (r.on && !rec && armed && !r.practice && (r.at || 0) >= joinedAt - 2000 && r.n !== recN) begin(r.n, r.scene);
    if (!r.on && rec && rec.state !== 'inactive') rec.stop();
  };
  onCleanup(room.sub('state', onState));

  let raf;
  const buf = new Uint8Array(256);
  const tick = () => {
    const now = room.sync.now();
    $('#rtime').textContent = rec ? C.fmtDur(now - recStart).padStart(5, '0') : '00:00';
    if (analyser) {
      analyser.getByteTimeDomainData(buf);
      let peak = 0; for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128));
      const lv = Math.min(1, peak / 100);
      const el = $('#lvl'); el.style.width = (lv * 100).toFixed(0) + '%'; el.classList.toggle('hot', lv > 0.9);
    }
    const s = room.st;
    const cv = C.cdView(s, now), cd = $('#cd'); cd.hidden = !cv; if (cv) { cd.classList.toggle('breath', cv.breath); cd.innerHTML = cv.breath ? `<span class="br" style="--f:${cv.frac.toFixed(3)}"></span>` : cv.num; }
    if (showText) ctin.style.transform = `translate3d(0,${(-room.pos(now) * tmax).toFixed(1)}px,0)`;
    raf = requestAnimationFrame(tick);
  };
  tick();
  onCleanup(startCameraShare(room));
  onCleanup(() => {
    cancelAnimationFrame(raf); cancelAnimationFrame(ramp);
    if (rec && rec.state !== 'inactive') rec.stop();
    if (stream) stream.getTracks().forEach(t => t.stop());
    room.camStream = null;
    try { audioCtx && audioCtx.close(); } catch {}
    room.setPresence({ cam: null });
  });
  window.onbeforeunload = () => rec ? 'Sedang merekam.' : undefined;
  onCleanup(() => { window.onbeforeunload = null; });
}
