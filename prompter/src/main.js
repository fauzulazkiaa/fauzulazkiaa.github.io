import { createSync } from './sync.js';
import * as C from './core.js';
import qrcode from 'qrcode-generator';
import { renderStudio } from './studio.js';
import { startCameraShare } from './rtc.js';

const CFG = window.PROMPTER_FIREBASE || null;
const app = document.getElementById('app');
const ROLE_LABEL = { prompter: 'Prompter', remote: 'Remote', camera: 'Kamera', studio: 'Studio', lobby: 'Memilih peran' };
const SAMPLE = 'Halo, ini naskah contoh.\n\nTempel naskahmu lewat tombol Edit naskah. Naskah langsung muncul di semua HP yang ada di ruangan ini.\n\nTekan Mulai di Remote, atau ketuk layar Prompter, untuk menjalankan teks.';

let room = null;
let cleanup = [];
const onCleanup = fn => cleanup.push(fn);
function clearView() { cleanup.forEach(f => { try { f(); } catch {} }); cleanup = []; C.keepAwake(false); document.body.className = ''; }

// ---------- Ruangan ----------
function openRoom(code) {
  if (room && room.code === code) return room;
  if (room) room.close();
  const sync = createSync(code, CFG);
  const subs = {};
  const r = {
    code, sync, id: C.uid(), name: C.deviceName(), role: 'lobby',
    state: null, view: null, script: null, devices: {}, takes: {}, connected: false, loaded: {},
    sub(key, fn) { (subs[key] = subs[key] || []).push(fn); return () => { subs[key] = subs[key].filter(x => x !== fn); }; },
    emit(key) { (subs[key] || []).forEach(f => f()); (subs['*'] || []).forEach(f => f(key)); },
    get words() { return Math.max(1, C.countWords(r.script?.text)); },
    get st() { return { ...C.DEFAULT_STATE, ...(r.state || {}) }; },
    get vw() { return { ...C.DEFAULT_VIEW, ...(r.view || {}) }; },
    close() { sync.close(); }
  };
  r.actions = C.makeActions(sync, () => r.st, () => r.words);
  ['state', 'view', 'script', 'devices', 'takes'].forEach(key => sync.on(key, v => {
    r[key] = v || (key === 'devices' || key === 'takes' ? {} : null);
    const first = !r.loaded[key];
    r.loaded[key] = true;
    if (key === 'script' && first && !v) {
      sync.set('script', { text: localStorage.getItem('prompter:lastScript') || SAMPLE, at: sync.now(), by: r.name });
    }
    r.emit(key);
  }));
  sync.onConnection(ok => { r.connected = ok; r.emit('conn'); });
  r.setPresence = sync.presence(r.id, { name: r.name, role: 'lobby', ua: navigator.platform || '' });
  localStorage.setItem('prompter:lastRoom', code);
  room = r;
  return r;
}

function setRole(role) {
  room.role = role;
  room.setPresence({ role, name: room.name });
}

// ---------- Router ----------
function route() {
  clearView();
  const h = decodeURIComponent(location.hash.slice(1)).toUpperCase();
  const [code, role] = h.split('/');
  if (!C.validCode(code)) { if (room) { room.close(); room = null; } return renderHome(); }
  openRoom(code);
  const r = (role || '').toLowerCase();
  if (r === 'prompter') return renderPrompter();
  if (r === 'remote') return renderRemote();
  if (r === 'camera') return renderCamera();
  if (r === 'studio') return renderStudio(room, { app, onCleanup, openEditor, bindControls, controlsHTML, devicesHTML, header, keyboard, goRole });
  renderLobby();
}
window.addEventListener('hashchange', route);
const goRole = role => {
  if (room.unsaved && !confirm('Ada take yang belum disimpan di HP ini. Tetap keluar dan buang take itu?')) return;
  room.unsaved = 0;
  location.hash = `${room.code}${role ? '/' + role : ''}`;
};

function localBanner() {
  return CFG ? '' : `<div class="banner">Mode uji: belum tersambung ke Firebase, jadi ruangan hanya tersambung antar-tab di perangkat ini. Isi <code>config.js</code> supaya HP lain bisa bergabung.</div>`;
}

// ---------- Beranda ----------
function renderHome() {
  const last = localStorage.getItem('prompter:lastRoom');
  app.innerHTML = `
  <main class="home">
    <div class="brand"><span class="dot"></span> Prompter</div>
    <h1>Teleprompter untuk beberapa HP sekaligus.</h1>
    <p class="muted">Satu HP jadi layar teks, satu jadi remote, satu jadi kamera. Semua tersambung lewat satu kode ruangan.</p>
    ${localBanner()}
    <button class="btn primary wide" id="create">Buat ruangan baru</button>
    <form id="join" class="join">
      <input id="code" inputmode="text" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="8" placeholder="Kode ruangan" aria-label="Kode ruangan">
      <button class="btn">Gabung</button>
    </form>
    ${last && C.validCode(last) ? `<button class="btn ghost wide" id="last">Masuk lagi ke ruangan ${C.esc(last)}</button>` : ''}
    <ol class="how">
      <li>Buat ruangan di satu HP.</li>
      <li>Di HP lain, pindai QR atau ketik kodenya.</li>
      <li>Pilih peran tiap HP: Prompter, Remote, atau Kamera.</li>
    </ol>
  </main>`;
  app.querySelector('#create').onclick = () => { location.hash = C.newCode(); };
  app.querySelector('#join').onsubmit = e => {
    e.preventDefault();
    const c = app.querySelector('#code').value.trim().toUpperCase();
    if (C.validCode(c)) location.hash = c; else app.querySelector('#code').classList.add('bad');
  };
  const l = app.querySelector('#last'); if (l) l.onclick = () => { location.hash = last; };
}

// ---------- Komponen ----------
function header(extra = '') {
  return `<header class="bar">
    <button class="chip" data-nav="lobby" title="Ganti peran">← ${C.esc(room.code)}</button>
    <span class="conn" data-conn></span>
    <span class="spacer"></span>${extra}
  </header>`;
}
function bindHeader(root) {
  const c = root.querySelector('[data-conn]');
  const upd = () => {
    if (!c) return;
    const n = Object.keys(room.devices || {}).length;
    c.className = 'conn ' + (room.connected ? 'ok' : 'off');
    c.textContent = room.connected ? `${n} perangkat` : 'Menyambung…';
  };
  upd();
  onCleanup(room.sub('devices', upd)); onCleanup(room.sub('conn', upd));
  root.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => goRole(b.dataset.nav === 'lobby' ? '' : b.dataset.nav));
}

function devicesHTML() {
  const d = room.devices || {};
  const ids = Object.keys(d).sort((a, b) => (d[a].name || '').localeCompare(d[b].name || ''));
  if (!ids.length) return '<p class="muted small">Belum ada perangkat.</p>';
  return `<ul class="devs">${ids.map(id => `<li><span class="dn">${C.esc(d[id].name || 'Perangkat')}${id === room.id ? ' <em>(ini)</em>' : ''}</span><span class="dr ${C.esc(d[id].role)}">${ROLE_LABEL[d[id].role] || '—'}</span></li>`).join('')}</ul>`;
}

function cameraCount() {
  const d = room.devices || {};
  return Object.values(d).filter(x => x.role === 'camera').length;
}

function controlsHTML({ withScript = true, withRec = true, withView = true } = {}) {
  return `<div class="ctl">
    <button class="btn primary big" data-act="toggle">Mulai</button>
    <div class="grid2">
      <button class="btn" data-act="back">↺ Mundur 5 dtk</button>
      <button class="btn" data-act="reset">⇤ Ke awal</button>
    </div>
    <div class="row stepper"><span class="lbl">Kecepatan</span>
      <button class="sq" data-act="slower" aria-label="Lebih lambat">−</button>
      <span class="val"><b data-out="wpm">130</b><small>kata/menit</small></span>
      <button class="sq" data-act="faster" aria-label="Lebih cepat">+</button></div>
    <label class="row"><span class="lbl">Posisi</span><input type="range" data-in="pos" min="0" max="1000" value="0"><span class="mini" data-out="left"></span></label>
    ${withView ? `
    <div class="row stepper"><span class="lbl">Ukuran huruf</span>
      <button class="sq" data-act="fontdown" aria-label="Huruf lebih kecil">−</button>
      <span class="val"><b data-out="font">44</b><small>px</small></span>
      <button class="sq" data-act="fontup" aria-label="Huruf lebih besar">+</button></div>
    <div class="row"><span class="lbl">Cermin</span><button class="switch" data-act="mirror" role="switch">Mati</button></div>
    <label class="row"><span class="lbl">Garis baca</span><input type="range" data-in="line" min="12" max="70" value="32"></label>` : ''}
    <div class="row seg"><span class="lbl">Hitung mundur</span>
      <button data-cd="0">Tanpa</button><button data-cd="3">3 dtk</button><button data-cd="5">5 dtk</button></div>
    ${withRec ? `<button class="btn rec wide" data-act="rec" hidden>● Rekam di HP kamera</button>` : ''}
    ${withScript ? `<button class="btn ghost wide" data-act="script">Edit naskah</button>` : ''}
  </div>`;
}

function bindControls(root) {
  const A = room.actions;
  const q = s => root.querySelector(s);
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-act],[data-cd]');
    if (!b || !root.contains(b)) return;
    if (b.dataset.cd != null) return A.setCountdown(+b.dataset.cd);
    const v = room.vw;
    switch (b.dataset.act) {
      case 'toggle': return A.toggle();
      case 'back': return A.back(5);
      case 'reset': return A.reset();
      case 'slower': return A.nudgeWpm(-10);
      case 'faster': return A.nudgeWpm(10);
      case 'fontdown': return room.sync.update('view', { font: C.clamp(v.font - 4, 16, 160) });
      case 'fontup': return room.sync.update('view', { font: C.clamp(v.font + 4, 16, 160) });
      case 'mirror': return room.sync.update('view', { mirror: !v.mirror });
      case 'rec': return recordToggle();
      case 'script': return openEditor();
    }
  });
  const pos = q('[data-in="pos"]');
  let posBusy = false;
  if (pos) {
    pos.addEventListener('input', () => { posBusy = true; });
    pos.addEventListener('change', () => { A.seek(pos.value / 1000); posBusy = false; });
  }
  const line = q('[data-in="line"]');
  if (line) line.addEventListener('change', () => room.sync.update('view', { line: line.value / 100 }));
  const refresh = () => {
    const s = room.st, v = room.vw;
    const t = q('[data-act="toggle"]');
    if (t) {
      const rec = s.rec && s.rec.on;
      t.textContent = s.playing ? 'Jeda' : (C.posAt(s, room.sync.now(), room.words) > 0.001 ? 'Lanjut' : 'Mulai');
      t.classList.toggle('on', s.playing);
      t.disabled = !!rec && false;
    }
    const w = q('[data-out="wpm"]'); if (w) w.textContent = s.wpm;
    const f = q('[data-out="font"]'); if (f) f.textContent = v.font;
    const m = q('[data-act="mirror"]'); if (m) { m.textContent = v.mirror ? 'Nyala' : 'Mati'; m.setAttribute('aria-checked', v.mirror); m.classList.toggle('on', v.mirror); }
    if (line && document.activeElement !== line) line.value = Math.round(v.line * 100);
    root.querySelectorAll('[data-cd]').forEach(b => b.classList.toggle('on', +b.dataset.cd === (s.cd || 0)));
    const r = q('[data-act="rec"]');
    if (r) {
      const n = cameraCount();
      r.hidden = n === 0 && !(s.rec && s.rec.on);
      r.textContent = s.rec && s.rec.on ? `■ Stop rekam (take ${s.rec.n})` : `● Rekam di ${n > 1 ? n + ' HP kamera' : 'HP kamera'}`;
      r.classList.toggle('on', !!(s.rec && s.rec.on));
    }
  };
  refresh();
  onCleanup(room.sub('state', refresh)); onCleanup(room.sub('view', refresh)); onCleanup(room.sub('devices', refresh)); onCleanup(room.sub('script', refresh));
  let raf;
  const loop = () => {
    const s = room.st;
    const p = C.posAt(s, room.sync.now(), room.words);
    if (pos && !posBusy) pos.value = Math.round(p * 1000);
    const left = q('[data-out="left"]');
    if (left) {
      const cd = C.countdownLeft(s, room.sync.now());
      left.textContent = cd > 0 ? `mulai ${Math.ceil(cd / 1000)}` : `sisa ${C.fmtDur((1 - p) / C.rate(s, room.words) * 1000)}`;
    }
    raf = requestAnimationFrame(loop);
  };
  loop();
  onCleanup(() => cancelAnimationFrame(raf));
}

function recordToggle() {
  const s = room.st;
  const on = !(s.rec && s.rec.on);
  const n = room.sync.now();
  const rec = s.rec || {};
  if (on) {
    let pos = C.posAt(s, n, room.words);
    if (pos >= 0.999) pos = 0;
    return room.sync.update('state', { rec: { on: true, at: n, n: (rec.n || 0) + 1 }, playing: true, pos, t: n + (s.cd || 0) * 1000 });
  }
  return room.sync.update('state', { rec: { ...rec, on: false, end: n }, playing: false, pos: C.posAt(s, n, room.words), t: n });
}

// Tombol keyboard dan remote Bluetooth (pedal atau clicker).
function keyboard() {
  const h = e => {
    if (e.target.closest('input,textarea,select,[contenteditable]')) return;
    const A = room.actions;
    const k = e.key;
    let done = true;
    if (k === ' ' || k === 'Enter' || k === 'MediaPlayPause') A.toggle();
    else if (k === 'ArrowUp') A.nudgeWpm(10);
    else if (k === 'ArrowDown') A.nudgeWpm(-10);
    else if (k === 'ArrowLeft' || k === 'PageUp') A.back(5);
    else if (k === 'ArrowRight' || k === 'PageDown') A.back(-5);
    else if (k === 'Home') A.reset();
    else done = false;
    if (done) e.preventDefault();
  };
  window.addEventListener('keydown', h);
  onCleanup(() => window.removeEventListener('keydown', h));
}

// ---------- Editor naskah ----------
function openEditor() {
  const wrap = document.createElement('div');
  wrap.className = 'modal';
  wrap.innerHTML = `<div class="sheet">
    <div class="sheet-h"><b>Naskah</b><span class="muted small" data-count></span></div>
    <textarea spellcheck="false" placeholder="Tempel atau tulis naskah di sini…"></textarea>
    <p class="muted small">Baris kosong memisahkan paragraf. Naskah dikirim ke semua perangkat di ruangan ${C.esc(room.code)}.</p>
    <div class="grid2"><button class="btn ghost" data-x>Batal</button><button class="btn primary" data-save>Kirim ke semua</button></div>
  </div>`;
  document.body.appendChild(wrap);
  const ta = wrap.querySelector('textarea');
  ta.value = room.script?.text || '';
  const cnt = () => {
    const w = C.countWords(ta.value);
    wrap.querySelector('[data-count]').textContent = `${w} kata · sekitar ${C.fmtDur(w / room.st.wpm * 60000)} pada ${room.st.wpm} kata/menit`;
  };
  cnt(); ta.addEventListener('input', cnt);
  const close = () => wrap.remove();
  wrap.querySelector('[data-x]').onclick = close;
  wrap.addEventListener('click', e => { if (e.target === wrap) close(); });
  wrap.querySelector('[data-save]').onclick = async () => {
    const text = ta.value.replace(/\r\n/g, '\n');
    localStorage.setItem('prompter:lastScript', text);
    await room.sync.set('script', { text, at: room.sync.now(), by: room.name });
    await room.actions.reset();
    close();
  };
  setTimeout(() => ta.focus(), 50);
  return wrap;
}

// ---------- Lobi: pilih peran ----------
function renderLobby() {
  setRole('lobby');
  const url = `${location.origin}${location.pathname}#${room.code}`;
  app.innerHTML = `
  ${header()}
  <main class="lobby">
    ${localBanner()}
    <section class="codebox">
      <div><div class="muted small">Kode ruangan</div><div class="code">${C.esc(room.code)}</div>
      <button class="btn small" id="share">Bagikan link</button></div>
      <div class="qr" id="qr" aria-label="QR untuk bergabung"></div>
    </section>
    <h2>HP ini jadi apa?</h2>
    <div class="roles">
      <button class="role" data-role="prompter"><b>Prompter</b><span>Layar teks bergulir. Untuk HP yang kamu baca.</span></button>
      <button class="role" data-role="remote"><b>Remote</b><span>Mulai, jeda, dan atur kecepatan semua prompter.</span></button>
      <button class="role" data-role="camera"><b>Kamera</b><span>Rekam dari browser. Teks otomatis jalan saat rekam.</span></button>
      <button class="role" data-role="studio"><b>Studio</b><span>Untuk Mac atau laptop: editor naskah, ruang kontrol, pratinjau kamera, daftar take.</span></button>
    </div>
    <section class="card">
      <div class="card-h"><b>Perangkat di ruangan</b></div>
      <div id="devs"></div>
      <label class="rename"><span class="muted small">Nama HP ini</span><input id="name" maxlength="24" value="${C.esc(room.name)}"></label>
    </section>
    <button class="btn ghost wide" id="edit">Edit naskah</button>
    <button class="btn ghost wide" id="leave">Keluar dari ruangan</button>
  </main>`;
  bindHeader(app);
  try {
    const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
    app.querySelector('#qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  } catch {}
  app.querySelector('#share').onclick = async () => {
    try { if (navigator.share) await navigator.share({ title: 'Gabung ke Prompter', url }); else { await navigator.clipboard.writeText(url); app.querySelector('#share').textContent = 'Link disalin'; } } catch {}
  };
  app.querySelectorAll('[data-role]').forEach(b => b.onclick = () => goRole(b.dataset.role));
  const devs = app.querySelector('#devs');
  const upd = () => { devs.innerHTML = devicesHTML(); };
  upd(); onCleanup(room.sub('devices', upd));
  const nm = app.querySelector('#name');
  nm.onchange = () => { const v = nm.value.trim().slice(0, 24); if (v) { localStorage.setItem('prompter:name', v); room.name = v; room.setPresence({ name: v }); } };
  app.querySelector('#edit').onclick = openEditor;
  app.querySelector('#leave').onclick = () => { localStorage.removeItem('prompter:lastRoom'); location.hash = ''; };
}

// ---------- Prompter ----------
function renderTextHTML(text) {
  const paras = (text || '').replace(/\r\n/g, '\n').split(/\n\s*\n/);
  return paras.map(p => `<p>${C.esc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('');
}

function renderPrompter() {
  setRole('prompter');
  document.body.className = 'is-prompter';
  app.innerHTML = `
  <div class="prompter">
    <div class="stage" id="stage"><div class="text" id="txt"></div></div>
    <div class="readline" id="rl"><i></i><i></i></div>
    <div class="cd" id="cd" hidden></div>
    <div class="endtag" id="end" hidden>Selesai</div>
    <div class="recdot" id="recdot" hidden>● REC</div>
    <button class="fab" id="menu" aria-label="Pengaturan">⋯</button>
    <div class="panel" id="panel" hidden>
      ${header('<button class="chip" id="close">Tutup</button>')}
      ${controlsHTML({ withRec: true })}
      <p class="muted small tip">Ketuk layar untuk mulai atau jeda. Geser ke atas atau bawah untuk mengatur posisi. Bisa juga pakai keyboard atau clicker Bluetooth.</p>
    </div>
  </div>`;
  C.keepAwake(true);
  keyboard();
  const stage = app.querySelector('#stage'), txt = app.querySelector('#txt'), rl = app.querySelector('#rl');
  const cd = app.querySelector('#cd'), end = app.querySelector('#end'), recdot = app.querySelector('#recdot');
  const panel = app.querySelector('#panel');
  bindHeader(panel); bindControls(panel);
  app.querySelector('#menu').onclick = () => { panel.hidden = false; };
  panel.querySelector('#close').onclick = () => { panel.hidden = true; };
  let max = 1;
  const layout = () => {
    const v = room.vw;
    const H = stage.clientHeight;
    const lineY = Math.round(v.line * H);
    txt.style.fontSize = v.font + 'px';
    txt.style.paddingTop = Math.max(0, lineY - v.font * 0.62) + 'px';
    txt.style.paddingBottom = (H - lineY) + 'px';
    stage.classList.toggle('mirror', !!v.mirror);
    rl.style.top = lineY + 'px';
    max = Math.max(1, txt.offsetHeight - H);
  };
  const renderText = () => { txt.innerHTML = renderTextHTML(room.script?.text); layout(); };
  renderText();
  onCleanup(room.sub('script', renderText));
  onCleanup(room.sub('view', layout));
  const ro = new ResizeObserver(layout); ro.observe(stage); onCleanup(() => ro.disconnect());

  // Sentuh: ketuk untuk mulai/jeda, geser untuk atur posisi.
  let drag = null;
  stage.addEventListener('pointerdown', e => {
    drag = { y: e.clientY, p: C.posAt(room.st, room.sync.now(), room.words), moved: false, cur: null };
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', e => {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    if (Math.abs(dy) > 8) drag.moved = true;
    if (drag.moved) drag.cur = C.clamp(drag.p - dy / max, 0, 1);
  });
  const up = () => {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.moved && d.cur != null) room.actions.seek(d.cur);
    else room.actions.toggle();
  };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', () => { drag = null; });
  let wheelPos = null, wheelT;
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    if (wheelPos == null) wheelPos = C.posAt(room.st, room.sync.now(), room.words);
    wheelPos = C.clamp(wheelPos + e.deltaY / max, 0, 1);
    clearTimeout(wheelT);
    wheelT = setTimeout(() => { room.actions.seek(wheelPos); wheelPos = null; }, 150);
  }, { passive: false });

  let raf;
  const tick = () => {
    const now = room.sync.now();
    const s = room.st;
    let p = drag && drag.cur != null ? drag.cur : (wheelPos != null ? wheelPos : C.posAt(s, now, room.words));
    txt.style.transform = `translate3d(0,${(-p * max).toFixed(1)}px,0)`;
    const left = C.countdownLeft(s, now);
    cd.hidden = left <= 0;
    if (left > 0) cd.textContent = Math.ceil(left / 1000);
    end.hidden = !(p >= 0.999 && s.playing);
    recdot.hidden = !(s.rec && s.rec.on);
    raf = requestAnimationFrame(tick);
  };
  tick();
  onCleanup(() => cancelAnimationFrame(raf));
}

// ---------- Remote ----------
function renderRemote() {
  setRole('remote');
  document.body.className = 'is-remote';
  app.innerHTML = `${header()}
  <main class="remote">
    <div class="peek" id="peek"><div class="peek-t" id="peekt"></div><div class="peek-line"></div></div>
    ${controlsHTML()}
    <section class="card"><div class="card-h"><b>Perangkat</b></div><div id="devs"></div></section>
  </main>`;
  C.keepAwake(true);
  keyboard();
  bindHeader(app);
  bindControls(app.querySelector('.remote'));
  const devs = app.querySelector('#devs');
  const upd = () => { devs.innerHTML = devicesHTML(); };
  upd(); onCleanup(room.sub('devices', upd));
  // Cuplikan teks kecil supaya remote tahu posisi baca.
  const peek = app.querySelector('#peek'), pt = app.querySelector('#peekt');
  let max = 1;
  const lay = () => { pt.innerHTML = renderTextHTML(room.script?.text); pt.style.paddingTop = (peek.clientHeight * 0.4) + 'px'; pt.style.paddingBottom = (peek.clientHeight * 0.6) + 'px'; max = Math.max(1, pt.offsetHeight - peek.clientHeight); };
  lay(); onCleanup(room.sub('script', lay));
  const ro = new ResizeObserver(lay); ro.observe(peek); onCleanup(() => ro.disconnect());
  let raf;
  const tick = () => { const p = C.posAt(room.st, room.sync.now(), room.words); pt.style.transform = `translate3d(0,${(-p * max).toFixed(1)}px,0)`; raf = requestAnimationFrame(tick); };
  tick(); onCleanup(() => cancelAnimationFrame(raf));
}

// ---------- Kamera ----------
function pickMime() {
  const opts = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  if (!window.MediaRecorder) return null;
  return opts.find(t => MediaRecorder.isTypeSupported(t)) || '';
}
const RES = { '720': [1280, 720, 6e6], '1080': [1920, 1080, 12e6], '2160': [3840, 2160, 35e6] };

function renderCamera() {
  setRole('camera');
  document.body.className = 'is-camera';
  const joinedAt = room.sync.now();
  let facing = localStorage.getItem('prompter:facing') || 'user';
  let res = localStorage.getItem('prompter:res') || '1080';
  let stream = null, rec = null, chunks = [], recStart = 0, recN = 0;
  const takes = [];
  app.innerHTML = `
  <div class="camera">
    <video id="v" playsinline muted autoplay></video>
    <div class="cam-top">${header('<span class="chip warn" id="note">Kualitas di bawah Kamera bawaan</span>')}</div>
    <div class="recbadge" id="badge" hidden></div>
    <div class="cam-msg" id="msg" hidden></div>
    <div class="cam-bottom">
      <button class="chip" id="flip">Ganti kamera</button>
      <button class="recbtn" id="rec" aria-label="Rekam"><i></i></button>
      <select class="chip" id="res" aria-label="Resolusi"><option value="720">720p</option><option value="1080">1080p</option><option value="2160">4K</option></select>
    </div>
    <div class="takes" id="takes" hidden></div>
  </div>`;
  C.keepAwake(true);
  bindHeader(app);
  const v = app.querySelector('#v'), msg = app.querySelector('#msg'), badge = app.querySelector('#badge');
  const resSel = app.querySelector('#res'); resSel.value = res;
  app.querySelector('#note').onclick = () => alert('Rekaman dari browser memakai kompresi biasa, tanpa ProRes, HDR, atau stabilisasi penuh. Untuk hasil terbaik, rekam dengan aplikasi Kamera bawaan dan pakai HP ini sebagai Remote atau Prompter saja.');
  const showMsg = (t, btn) => { msg.hidden = !t; msg.innerHTML = t ? `<p>${t}</p>${btn ? `<button class="btn primary" id="retry">${btn}</button>` : ''}` : ''; const r = msg.querySelector('#retry'); if (r) r.onclick = start; };
  async function start() {
    if (rec) return;
    if (stream) stream.getTracks().forEach(t => t.stop());
    const [w, h] = RES[res];
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
      v.srcObject = stream;
      v.classList.toggle('selfie', facing === 'user');
      showMsg('');
      room.camStream = stream;
      room.emit('camstream');
    } catch (err) {
      showMsg('Kamera belum bisa dibuka. Izinkan akses kamera dan mikrofon untuk situs ini.', 'Coba lagi');
    }
  }
  start();
  app.querySelector('#flip').onclick = () => { facing = facing === 'user' ? 'environment' : 'user'; localStorage.setItem('prompter:facing', facing); start(); };
  resSel.onchange = () => { res = resSel.value; localStorage.setItem('prompter:res', res); start(); };
  app.querySelector('#rec').onclick = () => recordToggle();

  const mime = pickMime();
  function begin(n) {
    if (!stream || mime === null) { showMsg('Browser ini belum bisa merekam video.'); return; }
    chunks = [];
    try { rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: RES[res][2] }); }
    catch { rec = new MediaRecorder(stream); }
    recN = n; recStart = room.sync.now();
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => finish();
    rec.start(1000);
    app.querySelector('.camera').classList.add('recording');
  }
  function finish() {
    const type = (rec && rec.mimeType) || mime || 'video/mp4';
    const ext = type.includes('mp4') ? 'mp4' : 'webm';
    const dur = room.sync.now() - recStart;
    const blob = new Blob(chunks, { type });
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
    const file = new File([blob], `take-${String(recN).padStart(2, '0')}-${stamp}.${ext}`, { type });
    takes.unshift({ n: recN, dur, file, url: URL.createObjectURL(blob) });
    room.sync.update('takes', { [recN]: { n: recN, dur, at: recStart, by: room.name, size: blob.size } });
    rec = null; chunks = [];
    app.querySelector('.camera').classList.remove('recording');
    room.unsaved = takes.filter(t => !t.saved).length;
    renderTakes();
  }
  function renderTakes() {
    const box = app.querySelector('#takes');
    box.hidden = !takes.length;
    box.innerHTML = `<div class="takes-h"><b>Take di HP ini</b><span class="muted small">Simpan sebelum menutup halaman</span></div>` +
      takes.map((t, i) => `<div class="take"><span>${t.saved ? '✓ ' : ''}Take ${t.n} · ${C.fmtDur(t.dur)} · ${(t.file.size / 1e6).toFixed(0)} MB</span><button class="btn small primary" data-save="${i}">Simpan</button></div>`).join('');
    box.querySelectorAll('[data-save]').forEach(b => b.onclick = () => save(takes[+b.dataset.save]));
  }
  async function save(t) {
    t.saved = true; room.unsaved = takes.filter(x => !x.saved).length;
    try {
      if (navigator.canShare && navigator.canShare({ files: [t.file] })) { await navigator.share({ files: [t.file], title: t.file.name }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = t.url; a.download = t.file.name; document.body.appendChild(a); a.click(); a.remove();
  }
  const onState = () => {
    const s = room.st;
    const r = s.rec || {};
    if (r.on && !rec && (r.at || 0) >= joinedAt - 2000 && r.n !== recN) begin(r.n);
    if (!r.on && rec && rec.state !== 'inactive') rec.stop();
  };
  onCleanup(room.sub('state', onState));
  let raf;
  const tick = () => {
    if (rec) { badge.hidden = false; badge.textContent = `● REC ${C.fmtDur(room.sync.now() - recStart)} · Take ${recN}`; }
    else badge.hidden = true;
    raf = requestAnimationFrame(tick);
  };
  tick();
  // Pratinjau langsung ke Studio (WebRTC), hanya saat Studio memintanya.
  onCleanup(startCameraShare(room));
  onCleanup(() => {
    cancelAnimationFrame(raf);
    if (rec && rec.state !== 'inactive') rec.stop();
    if (stream) stream.getTracks().forEach(t => t.stop());
    room.camStream = null;
    takes.forEach(t => URL.revokeObjectURL(t.url));
  });
  window.onbeforeunload = () => takes.some(t => !t.saved) ? 'Ada take yang belum disimpan.' : undefined;
  onCleanup(() => { window.onbeforeunload = null; });
}

route();
if (/[?&]debug/.test(location.search)) setInterval(() => {
  const el = document.elementFromPoint(20, 200);
  const el2 = document.elementFromPoint(5, 8);
  document.title = 'DBG ' + (el ? el.tagName + '.' + el.className : 'none') + ' | ' + (el2 ? el2.tagName + '.' + el2.className + ':' + (el2.textContent || '').slice(0, 30) : 'none') + ' | ' + document.body.className + ' ' + innerWidth + 'x' + innerHeight;
}, 1000);
