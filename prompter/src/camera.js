// Peran Kamera: rekam dari browser, galeri take, lensa, format, mikrofon, meter suara.
import * as C from './core.js';
import { startCameraShare } from './rtc.js';
import * as S from './store.js';

const RES = { '720': [1280, 720], '1080': [1920, 1080], '2160': [3840, 2160] };
const RES_LABEL = { '720': '720p', '1080': '1080p', '2160': '4K' };
const BITRATE = { '720': 8e6, '1080': 16e6, '2160': 45e6 };
const pref = (k, d) => localStorage.getItem('prompter:cam:' + k) ?? d;
const setPref = (k, v) => localStorage.setItem('prompter:cam:' + k, v);

function pickMime() {
  if (!window.MediaRecorder) return null;
  const opts = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return opts.find(t => MediaRecorder.isTypeSupported(t)) || '';
}

function lensOf(label) {
  const l = (label || '').toLowerCase();
  if (/ultra|ultra lebar|ultrawide/.test(l)) return { key: 'uw', name: '0.5×', order: 0 };
  if (/tele/.test(l)) return { key: 'tele', name: 'Tele', order: 3 };
  if (/triple|dual|ganda|tiga/.test(l)) return { key: 'auto', name: 'Auto', order: 2 };
  if (/front|depan|user|facing front/.test(l)) return null;
  return { key: 'wide', name: '1×', order: 1 };
}

export function renderCamera(room, ui) {
  const { app, onCleanup, mainAction, bindHeader, icon } = ui;
  const joinedAt = room.sync.now();
  let facing = pref('facing', 'environment');
  let res = pref('res', '1080');
  let fps = +pref('fps', '30');
  let lensId = pref('lens', '');
  let micId = pref('mic', '');
  let grid = pref('grid', '1') === '1';
  let showText = pref('text', '0') === '1';
  let frame = pref('frame', 'off');
  let levelOn = false, levelHandler = null;
  const FRAMES = ['off', '1:1', '4:5', '16:9'];
  let stream = null, rec = null, chunks = [], recStart = 0, recN = 0, torchOn = false, zoomVal = 1;
  let caps = {}, audioCtx = null, analyser = null, meterSrc = null;
  const mime = pickMime();

  app.innerHTML = `
  <div class="cam">
    <video id="v" playsinline muted autoplay></video>
    <div class="cam-grid" id="grid"></div>
    <div class="frame-guide" id="fguide" hidden></div>
    <div class="level" id="level" hidden><i></i></div>
    <div class="focus-ring" id="ring" hidden></div>
    <div class="cam-text" id="ctext" hidden><div class="cam-text-in" id="ctextin"></div></div>
    <div class="cd small" id="cd" hidden></div>
    <div class="cam-shade-t"></div><div class="cam-shade-b"></div>
    <div class="cam-msg" id="msg" hidden></div>
    <div class="cam-top">
      <button class="chip hide-rec" data-nav="pilih" aria-label="Ganti peran">${icon('video')}<span>${C.esc(room.code)}</span></button>
      <span class="conn hide-rec" data-conn></span>
      <span class="rec-time" id="rtime">00:00</span>
      <span class="spacer"></span>
      <span class="meter" title="Level suara">${icon('mic')}<span class="mbar"><i id="lvl"></i></span></span>
      <button class="ibtn glass hide-rec" id="set" aria-label="Pengaturan kamera">${icon('settings-2')}</button>
    </div>
    <div class="cam-tools hide-rec">
      <button class="tool fmt" id="fmt" aria-label="Format"></button>
      <button class="tool" id="gridb" aria-label="Grid">${icon('grid-3x3')}</button>
      <button class="tool" id="frameb" aria-label="Bingkai">${icon('crop')}<small id="frlab"></small></button>
      <button class="tool" id="levelb" aria-label="Level">${icon('ruler')}</button>
      <button class="tool" id="textb" aria-label="Teks di layar">${icon('scroll-text')}</button>
      <button class="tool" id="torch" hidden aria-label="Lampu">${icon('flashlight')}</button>
    </div>
    <div class="exp" id="exp" hidden>${icon('sun')}<input type="range" id="expr" aria-label="Eksposur"></div>
    <div class="cam-bottom">
      <div class="lenses hide-rec" id="lenses"></div>
      <div class="shutter-row">
        <button class="thumb hide-rec" id="gal" aria-label="Galeri take"><img id="gimg" alt="">${icon('images')}<span id="gcount"></span></button>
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

  const showMsg = (t, btn, fn) => {
    msg.hidden = !t;
    msg.innerHTML = t ? `<p>${t}</p>${btn ? `<button class="btn primary" id="retry">${btn}</button>` : ''}` : '';
    const r = msg.querySelector('#retry'); if (r) r.onclick = fn || start;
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
  };
  updChips();
  let lensItems = [], curLens = '';
  const presence = () => room.setPresence({ cam: { ready: !!stream, rec: !!rec, fmt: `${RES_LABEL[res]}·${fps}`, res, fps, n: recN || 0, lenses: lensItems.map(l => l.name), lens: curLens } });

  async function start() {
    if (rec) return;
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
    const [w, h] = RES[res];
    const video = { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: fps } };
    if (lensId && facing === 'environment') video.deviceId = { exact: lensId }; else video.facingMode = facing;
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    if (micId) audio.deviceId = { exact: micId };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video, audio });
    } catch (err) {
      // Coba ulang dengan permintaan yang lebih longgar.
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing }, audio: true });
        lensId = ''; setPref('lens', '');
      } catch {
        showMsg('Izinkan akses kamera dan mikrofon', 'Coba lagi');
        presence(); return;
      }
    }
    v.srcObject = stream;
    v.classList.toggle('selfie', facing === 'user');
    showMsg('');
    room.camStream = stream; room.emit('camstream');
    const vt = stream.getVideoTracks()[0];
    caps = (vt && vt.getCapabilities) ? vt.getCapabilities() : {};
    $('#torch').hidden = !caps.torch;
    torchOn = false;
    zoomVal = (vt.getSettings && vt.getSettings().zoom) || 1;
    setupExposure();
    applyWB();
    await buildLenses();
    setupMeter();
    updChips(); presence();
  }

  async function buildLenses() {
    const box = $('#lenses');
    const items = [];
    if (facing === 'environment') {
      try {
        const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
        const seen = new Set();
        devs.forEach(d => {
          const l = lensOf(d.label);
          if (!l || seen.has(l.key)) return;
          if (/front|depan/i.test(d.label)) return;
          seen.add(l.key);
          items.push({ type: 'lens', id: d.deviceId, name: l.name, order: l.order });
        });
      } catch {}
    }
    // Jika browser mendukung zoom (umumnya Chrome Android), tampilkan pilihan zoom.
    if (caps.zoom && caps.zoom.max > 1 && items.length < 2) {
      items.length = 0;
      [0.5, 1, 2, 3, 5, 10].filter(z => z >= caps.zoom.min - 0.01 && z <= caps.zoom.max + 0.01).forEach(z => items.push({ type: 'zoom', z, name: (z < 1 ? '0.5' : z) + '×', order: z }));
    }
    items.sort((a, b) => a.order - b.order);
    lensItems = items;
    const cur = stream.getVideoTracks()[0].getSettings();
    const on = items.find(it => (it.type === 'lens' && it.id === cur.deviceId) || (it.type === 'zoom' && Math.abs(it.z - zoomVal) < 0.05));
    curLens = on ? on.name : '';
    if (items.length < 2) { box.innerHTML = ''; return; }
    box.innerHTML = items.map((it, i) => `<button class="lens ${(it.type === 'lens' && it.id === cur.deviceId) || (it.type === 'zoom' && Math.abs(it.z - zoomVal) < 0.05) ? 'on' : ''}" data-i="${i}">${it.name}</button>`).join('');
    box.querySelectorAll('[data-i]').forEach(b => b.onclick = async () => {
      if (rec) return;
      const it = items[+b.dataset.i];
      await pickLens(it);
    });
  }

  function applyWB() {
    const vt = stream && stream.getVideoTracks()[0];
    if (!vt || !caps.whiteBalanceMode) return;
    const v = pref('wb', 'auto');
    const adv = v === 'auto' ? { whiteBalanceMode: 'continuous' } : { whiteBalanceMode: 'manual', colorTemperature: +v };
    vt.applyConstraints({ advanced: [adv] }).catch(() => {});
  }
  async function pickLens(it) {
    if (!it || rec) return;
    if (it.type === 'lens') { lensId = it.id; setPref('lens', lensId); return start(); }
    try { await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ zoom: it.z }] }); zoomVal = it.z; curLens = it.name; $('#lenses').querySelectorAll('.lens').forEach(x => x.classList.toggle('on', x.textContent === it.name)); presence(); } catch {}
  }
  function setupExposure() {
    const e = caps.exposureCompensation;
    const box = $('#exp'), r = $('#expr');
    if (!e || e.max <= e.min) { box.hidden = true; return; }
    r.min = e.min; r.max = e.max; r.step = e.step || 0.1; r.value = 0;
    r.oninput = () => stream.getVideoTracks()[0].applyConstraints({ advanced: [{ exposureCompensation: +r.value }] }).catch(() => {});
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

  // Ketuk untuk fokus (jika didukung browser).
  v.addEventListener('click', async e => {
    const r = v.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    const ring = $('#ring');
    ring.style.left = e.clientX + 'px'; ring.style.top = e.clientY + 'px'; ring.hidden = false;
    clearTimeout(ring._t); ring._t = setTimeout(() => { ring.hidden = true; }, 1200);
    if (caps.exposureCompensation) { $('#exp').hidden = false; clearTimeout($('#exp')._t); $('#exp')._t = setTimeout(() => { $('#exp').hidden = true; }, 5000); }
    const vt = stream && stream.getVideoTracks()[0];
    if (!vt) return;
    const adv = {};
    if (caps.focusMode && caps.focusMode.includes('single-shot')) adv.focusMode = 'single-shot';
    adv.pointsOfInterest = [{ x, y }];
    vt.applyConstraints({ advanced: [adv] }).catch(() => {});
  });

  start();

  $('#flip').onclick = () => { if (rec) return; facing = facing === 'user' ? 'environment' : 'user'; setPref('facing', facing); start(); };
  $('#gridb').onclick = () => { grid = !grid; setPref('grid', grid ? '1' : '0'); updChips(); };
  $('#textb').onclick = () => { showText = !showText; setPref('text', showText ? '1' : '0'); updChips(); layoutText(); };
  $('#torch').onclick = async () => { try { torchOn = !torchOn; await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: torchOn }] }); } catch { torchOn = false; } updChips(); };
  $('#fmt').onclick = () => openSettings();
  $('#set').onclick = () => openSettings();
  $('#frameb').onclick = () => { frame = FRAMES[(FRAMES.indexOf(frame) + 1) % FRAMES.length]; setPref('frame', frame); updChips(); };
  const note = t => window.dispatchEvent(new CustomEvent('prompter-toast', { detail: t }));
  $('#levelb').onclick = async () => {
    if (levelOn) { levelOn = false; window.removeEventListener('deviceorientation', levelHandler); updChips(); return; }
    let ok = true;
    try { if (window.DeviceOrientationEvent && DeviceOrientationEvent.requestPermission) ok = (await DeviceOrientationEvent.requestPermission()) === 'granted'; } catch { ok = false; }
    if (!ok) { note('Izinkan akses gerak dan orientasi untuk level'); return; }
    levelOn = true;
    let got = false;
    const li = $('#level i');
    li.style.transform = '';
    levelHandler = e => {
      if (e.gamma == null && e.beta == null) return;
      got = true;
      const ang = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
      let tilt = ang === 0 || ang === 180 ? (e.gamma || 0) : (e.beta || 0);
      if (ang === 180 || ang === -90 || ang === 270) tilt = -tilt;
      li.style.transform = `rotate(${(-tilt).toFixed(1)}deg)`;
      $('#level').classList.toggle('flat', Math.abs(tilt) < 1);
    };
    window.addEventListener('deviceorientation', levelHandler);
    setTimeout(() => { if (levelOn && !got) note('Sensor kemiringan tidak terbaca di perangkat ini'); }, 2500);
    updChips();
  };
  onCleanup(() => { if (levelHandler) window.removeEventListener('deviceorientation', levelHandler); });
  $('#rec').onclick = () => { resumeAudio(); mainAction(true); };
  $('#gal').onclick = () => openGallery();

  // Pengaturan format dan mikrofon.
  async function openSettings() {
    if (rec) return;
    let mics = [];
    try { mics = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput'); } catch {}
    const s = room.sync.now();
    const set = stream && stream.getVideoTracks()[0] ? stream.getVideoTracks()[0].getSettings() : {};
    const w = document.createElement('div');
    w.className = 'modal';
    w.innerHTML = `<div class="sheet">
      <div class="sheet-h"><span></span><b>Kamera</b><button class="ibtn" data-x aria-label="Selesai">${icon('check')}</button></div>
      <p class="muted small center">${set.width || '?'}×${set.height || '?'} · ${Math.round(set.frameRate || 0)} fps</p>
      <div class="setrow"><span>${icon('aperture')}Resolusi</span><div class="seg">${['720', '1080', '2160'].map(r => `<button data-res="${r}" class="${r === res ? 'on' : ''}">${RES_LABEL[r]}</button>`).join('')}</div></div>
      <div class="setrow"><span>${icon('gauge')}FPS</span><div class="seg">${[24, 30, 60].map(f => `<button data-fps="${f}" class="${f === fps ? 'on' : ''}">${f}</button>`).join('')}</div></div>
      ${caps.whiteBalanceMode && caps.whiteBalanceMode.includes('manual') && caps.colorTemperature ? `<label class="setrow"><span>${icon('thermometer')}White balance</span><select id="wb"><option value="auto">Otomatis</option>${[3200, 4000, 5000, 5600, 6500].filter(k => k >= caps.colorTemperature.min && k <= caps.colorTemperature.max).map(k => `<option value="${k}" ${String(k) === pref('wb', 'auto') ? 'selected' : ''}>${k}K</option>`).join('')}</select></label>` : ''}
      <label class="setrow"><span>${icon('mic')}Mikrofon</span><select id="mic"><option value="">Bawaan sistem</option>${mics.map(m => `<option value="${C.esc(m.deviceId)}" ${m.deviceId === micId ? 'selected' : ''}>${C.esc(m.label || 'Mikrofon')}</option>`).join('')}</select></label>

    </div>`;
    document.body.appendChild(w);
    let changed = false;
    w.querySelectorAll('[data-res]').forEach(b => b.onclick = () => { res = b.dataset.res; setPref('res', res); changed = true; w.querySelectorAll('[data-res]').forEach(x => x.classList.toggle('on', x === b)); });
    w.querySelectorAll('[data-fps]').forEach(b => b.onclick = () => { fps = +b.dataset.fps; setPref('fps', fps); changed = true; w.querySelectorAll('[data-fps]').forEach(x => x.classList.toggle('on', x === b)); });
    w.querySelector('#mic').onchange = e => { micId = e.target.value; setPref('mic', micId); changed = true; };
    const wb = w.querySelector('#wb');
    if (wb) wb.onchange = () => { setPref('wb', wb.value); applyWB(); };
    const close = () => { w.remove(); if (changed) start(); };
    w.querySelector('[data-x]').onclick = close;
    w.addEventListener('click', e => { if (e.target === w) close(); });
    void s;
  }

  // Rekaman
  function begin(n) {
    if (mime === null) { showMsg('Browser ini tidak bisa merekam video'); return; }
    if (!stream) { showMsg('Kamera belum terbuka. Take tidak terekam.', 'Buka kamera'); return; }
    chunks = [];
    try { rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: BITRATE[res] * (fps >= 50 ? 1.5 : 1), audioBitsPerSecond: 192000 }); }
    catch { try { rec = new MediaRecorder(stream); } catch { showMsg('Perekam tidak bisa dimulai.'); return; } }
    recN = n; recStart = room.sync.now();
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = finish;
    rec.start(1000);
    camEl.classList.add('recording');
    presence();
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
    const name = `take-${p(recN)}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.${ext}`;
    const thumb = await makeThumb(blob).catch(() => '');
    const take = { id: `${Date.now()}-${recN}`, n: recN, room: room.code, at: recStart, dur, type, name, size: blob.size, blob, thumb, saved: false };
    try { await S.putTake(take); } catch { memTakes.unshift(take); }
    room.sync.update('takes', { [recN]: { n: recN, dur, at: recStart, by: room.name, size: blob.size } });
    refreshThumb();
  }
  const memTakes = [];
  const getTakes = async () => { let a = []; try { a = await S.allTakes(); } catch {} return [...memTakes, ...a]; };

  function makeThumb(blob) {
    return new Promise((res, rej) => {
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
          res(c.toDataURL('image/jpeg', 0.7));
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
    room.unsaved = t.filter(x => !x.saved).length;
  }
  refreshThumb();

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
    w.className = 'modal';
    w.innerHTML = `<div class="sheet gallery"><div class="sheet-h"><span></span><b>Take</b><button class="ibtn" data-x aria-label="Tutup">${icon('x')}</button></div><div id="glist"></div><p class="muted small center" id="gusage"></p></div>`;
    document.body.appendChild(w);
    const close = () => { w.remove(); refreshThumb(); };
    w.querySelector('[data-x]').onclick = close;
    w.addEventListener('click', e => { if (e.target === w) close(); });
    const list = w.querySelector('#glist');
    const render = async () => {
      const takes = await getTakes();
      list.innerHTML = takes.length ? takes.map((t, i) => `<div class="gitem">
        <button class="gthumb" data-play="${i}" aria-label="Putar">${t.thumb ? `<img src="${t.thumb}" alt="">` : ''}<span>${icon('play')}</span></button>
        <div class="ginfo"><b>Take ${t.n}</b><span class="muted small">${C.fmtDur(t.dur)} · ${(t.size / 1e6).toFixed(t.size < 1e7 ? 1 : 0)} MB · ${new Date(t.at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
        <div class="gact"><button class="ibtn ${t.saved ? 'on' : 'primary'}" data-save="${i}" aria-label="Simpan ke Foto" title="Simpan ke Foto">${icon(t.saved ? 'check' : 'download')}</button><button class="ibtn" data-del="${i}" aria-label="Hapus" title="Hapus">${icon('trash-2')}</button></div></div></div>`).join('')
        : `<div class="empty">${icon('images')}<span>Belum ada take</span></div>`;
      list.querySelectorAll('[data-play]').forEach(b => b.onclick = () => play(takes[+b.dataset.play]));
      list.querySelectorAll('[data-save]').forEach(b => b.onclick = async () => { b.disabled = true; await saveTake(takes[+b.dataset.save]); render(); });
      list.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
        const t = takes[+b.dataset.del];
        if (!confirm(`Hapus take ${t.n} dari HP ini?${t.saved ? '' : ' Take ini belum disimpan ke Foto.'}`)) return;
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
    w.innerHTML = `<div class="playwrap"><video src="${u}" controls playsinline autoplay></video><button class="ibtn glass" data-x aria-label="Tutup">${icon('x')}</button></div>`;
    document.body.appendChild(w);
    const close = () => { w.querySelector('video').pause(); w.remove(); URL.revokeObjectURL(u); };
    w.querySelector('[data-x]').onclick = close;
  }

  // Teks kecil di layar kamera (berguna saat pakai kamera depan).
  const ctext = $('#ctext'), ctin = $('#ctextin');
  let tmax = 1;
  const layoutText = () => {
    ctin.innerHTML = room.parsed.html;
    const H = ctext.clientHeight;
    ctin.style.paddingTop = (H * 0.35) + 'px'; ctin.style.paddingBottom = (H * 0.65) + 'px';
    tmax = Math.max(1, ctin.offsetHeight - H);
  };
  layoutText(); onCleanup(room.sub('script', layoutText));

  // Kontrol dari Studio: resolusi, fps, lensa.
  let lastCtl = (room.devices[room.id] && room.devices[room.id].ctl && room.devices[room.id].ctl.at) || 0;
  const onCtl = async () => {
    const me = room.devices[room.id];
    const ctl = me && me.ctl;
    if (!ctl || !ctl.at || ctl.at <= lastCtl || rec) return;
    lastCtl = ctl.at;
    let restart = false;
    if (ctl.res && ctl.res !== res && RES[ctl.res]) { res = ctl.res; setPref('res', res); restart = true; }
    if (ctl.fps && +ctl.fps !== fps) { fps = +ctl.fps; setPref('fps', fps); restart = true; }
    if (restart) await start();
    if (ctl.lens && ctl.lens !== curLens) await pickLens(lensItems.find(l => l.name === ctl.lens));
  };
  onCleanup(room.sub('devices', onCtl));

  const onState = () => {
    const s = room.st, r = s.rec || {};
    if (r.on && !rec && (r.at || 0) >= joinedAt - 2000 && r.n !== recN) begin(r.n);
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
    const left = C.countdownLeft(s, now);
    const cd = $('#cd'); cd.hidden = left <= 0; if (left > 0) cd.textContent = Math.ceil(left / 1000);
    if (showText) ctin.style.transform = `translate3d(0,${(-room.pos(now) * tmax).toFixed(1)}px,0)`;
    raf = requestAnimationFrame(tick);
  };
  tick();
  onCleanup(startCameraShare(room));
  const onHide = () => { if (document.visibilityState === 'hidden' && rec) { /* browser bisa menghentikan kamera saat di latar belakang */ } };
  document.addEventListener('visibilitychange', onHide);
  onCleanup(() => {
    document.removeEventListener('visibilitychange', onHide);
    cancelAnimationFrame(raf);
    if (rec && rec.state !== 'inactive') rec.stop();
    if (stream) stream.getTracks().forEach(t => t.stop());
    room.camStream = null;
    try { audioCtx && audioCtx.close(); } catch {}
    room.setPresence({ cam: null });
  });
  window.onbeforeunload = () => rec ? 'Sedang merekam.' : undefined;
  onCleanup(() => { window.onbeforeunload = null; });
}
