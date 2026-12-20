import { createSync } from './sync.js';
import * as C from './core.js';
import qrcode from 'qrcode-generator';
import { renderStudio } from './studio.js';
import { renderCamera } from './camera.js';

/* global __APP_VERSION__ */
const VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';
const CFG = window.PROMPTER_FIREBASE || null;
const app = document.getElementById('app');
const ROLE_LABEL = { prompter: 'Prompter', remote: 'Remote', camera: 'Kamera', studio: 'Studio', lobby: 'Memilih peran' };
const SAMPLE = 'Halo, ini naskah contoh.\n\nTempel naskahmu lewat tombol Edit naskah. Naskah langsung muncul di semua perangkat di ruangan ini.\n\nTekan tombol Mulai di Remote untuk menjalankan teks. Kalau ada HP Kamera, tombol itu sekaligus merekam.';
const DEV = new URLSearchParams(location.search).get('dev');
const K = k => `prompter:${k}${DEV ? ':' + DEV : ''}`;

// ---------- Selalu pakai versi terbaru ----------
async function checkVersion() {
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    const j = await r.json();
    if (j && j.v && j.v !== VERSION) {
      const tries = +(sessionStorage.getItem('prompter:reload:' + j.v) || 0);
      if (tries < 2) {
        sessionStorage.setItem('prompter:reload:' + j.v, tries + 1);
        const q = new URLSearchParams(location.search); q.set('v', j.v);
        location.replace(location.pathname + '?' + q.toString() + location.hash);
      }
    }
  } catch {}
}
checkVersion();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion(); });

let room = null;
let cleanup = [];
const onCleanup = fn => cleanup.push(fn);
function clearView() { cleanup.forEach(f => { try { f(); } catch {} }); cleanup = []; C.keepAwake(false); document.body.className = ''; document.querySelectorAll('.modal').forEach(m => m.remove()); }

// ---------- Ruangan ----------
function openRoom(code) {
  if (room && room.code === code) return room;
  if (room) room.close();
  const sync = createSync(code, CFG);
  const subs = {};
  const r = {
    code, sync, id: C.uid(), name: C.deviceName(), role: 'lobby',
    state: null, view: null, script: null, devices: {}, takes: {}, connected: false, loaded: {},
    sub(key, fn) { (subs[key] = subs[key] || []).push(fn); return () => { subs[key] = (subs[key] || []).filter(x => x !== fn); }; },
    emit(key) { (subs[key] || []).forEach(f => f()); },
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
  r.setPresence = sync.presence(r.id, { name: r.name, role: 'lobby', v: VERSION, desk: isDesktop() });
  localStorage.setItem(K('lastRoom'), code);
  room = r;
  return r;
}
function setRole(role) { room.role = role; room.setPresence({ role, name: room.name }); }

// ---------- Peran otomatis ----------
const isDesk = x => x && x.desk;
const isDesktop = () => !(navigator.maxTouchPoints > 0) && matchMedia('(pointer:fine)').matches && innerWidth >= 900;
function autoRole() {
  const mine = localStorage.getItem(K('myRole'));
  if (mine && ROLE_LABEL[mine]) return mine;
  if (isDesktop()) return 'studio';
  // Peran yang sudah dipakai perangkat lain. Perangkat yang masuk bersamaan dibagi berurutan.
  const d = room.devices || {};
  const taken = new Set(Object.entries(d).filter(([id, x]) => id !== room.id && x.role !== 'lobby').map(([, x]) => x.role));
  const free = ['prompter', 'camera', 'remote'].filter(r => !taken.has(r));
  const waiting = Object.entries(d).filter(([id, x]) => id === room.id || (x.role === 'lobby' && !isDesk(x))).map(([id]) => id).sort();
  const i = Math.max(0, waiting.indexOf(room.id));
  return free[i] || 'remote';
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
  if (r === 'camera') { setRole('camera'); return renderCamera(room, { app, onCleanup, recordToggle, mainAction, headerHTML: () => header(), bindHeader }); }
  if (r === 'studio') { setRole('studio'); return renderStudio(room, { app, onCleanup, openEditor, bindControls, controlsHTML, devicesHTML, header, bindHeader, keyboard, goRole, cameraStatusHTML }); }
  if (r === 'pilih') return renderLobby();
  return renderJoining();
}
window.addEventListener('hashchange', route);
const goRole = (role, remember = false) => {
  if (room.unsaved && room.role === 'camera' && !confirm('Ada take yang belum disimpan ke Foto. Take tetap ada di galeri HP ini. Lanjut?')) return;
  if (remember && role && role !== 'pilih') localStorage.setItem(K('myRole'), role);
  location.hash = `${room.code}${role ? '/' + role : ''}`;
};

// Menunggu daftar perangkat, lalu memilih peran sendiri.
function renderJoining() {
  setRole('lobby');
  app.innerHTML = `<main class="home"><div class="brand"><span class="dot"></span> Prompter</div><h1>Masuk ke ruangan ${C.esc(room.code)}…</h1><p class="muted" id="jmsg">Menyambung ke perangkat lain.</p></main>`;
  let done = false;
  const go = () => {
    if (done || !room.loaded.devices) return;
    done = true;
    location.replace(`#${room.code}/${autoRole()}`);
  };
  onCleanup(room.sub('devices', () => setTimeout(go, 300)));
  const t = setTimeout(() => { room.loaded.devices = true; go(); }, 4000);
  onCleanup(() => clearTimeout(t));
  setTimeout(go, 300);
}

// ---------- Beranda ----------
function renderHome() {
  const last = localStorage.getItem(K('lastRoom'));
  app.innerHTML = `
  <main class="home">
    <div class="brand"><span class="dot"></span> Prompter</div>
    <h1>Teleprompter untuk beberapa perangkat sekaligus.</h1>
    <p class="muted">Satu HP jadi layar teks, satu jadi kamera, satu jadi remote, dan laptop jadi studio. Semua tersambung lewat satu kode ruangan.</p>
    ${CFG ? '' : '<div class="banner bad">Sinkron antar-perangkat belum aktif di versi ini.</div>'}
    ${last && C.validCode(last) ? `<button class="btn primary wide" id="last">Masuk ke ruangan ${C.esc(last)}</button>` : ''}
    <button class="btn ${last ? '' : 'primary'} wide" id="create">Buat ruangan baru</button>
    <form id="join" class="join">
      <input id="code" inputmode="text" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="8" placeholder="Kode ruangan" aria-label="Kode ruangan">
      <button class="btn">Gabung</button>
    </form>
    <ol class="how">
      <li>Buat ruangan di satu perangkat.</li>
      <li>Di perangkat lain, pindai QR atau ketik kodenya.</li>
      <li>Peran dipilih otomatis dan diingat tiap perangkat. Bisa diganti kapan saja.</li>
    </ol>
    <p class="muted small ver">Versi ${C.esc(VERSION)}</p>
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
    <button class="chip" data-nav="pilih" title="Ganti peran">☰ ${C.esc(room.code)} · ${ROLE_LABEL[room.role] || ''}</button>
    <span class="conn" data-conn></span>
    <span class="spacer"></span>${extra}
  </header>`;
}
function connText() {
  const n = Object.keys(room.devices || {}).length;
  if (room.sync.mode === 'local') return ['bad', 'Tidak tersinkron'];
  if (!room.connected) return ['off', 'Menyambung…'];
  return ['ok', `Tersambung · ${n} perangkat`];
}
function bindHeader(root) {
  const upd = () => root.querySelectorAll('[data-conn]').forEach(c => { const [k, t] = connText(); c.className = 'conn ' + k; c.textContent = t; });
  upd();
  onCleanup(room.sub('devices', upd)); onCleanup(room.sub('conn', upd));
  root.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => goRole(b.dataset.nav));
}

function devicesHTML() {
  const d = room.devices || {};
  const ids = Object.keys(d).sort((a, b) => (d[a].name || '').localeCompare(d[b].name || ''));
  if (!ids.length) return '<p class="muted small">Belum ada perangkat.</p>';
  return `<ul class="devs">${ids.map(id => {
    const x = d[id];
    const cam = x.role === 'camera' && x.cam ? (x.cam.rec ? ' · <b class="red">merekam</b>' : x.cam.ready ? ` · siap ${C.esc(x.cam.fmt || '')}` : ' · kamera belum terbuka') : '';
    const old = x.v && x.v !== VERSION ? ' · <b class="red">versi lama</b>' : '';
    return `<li><span class="dn">${C.esc(x.name || 'Perangkat')}${id === room.id ? ' <em>(ini)</em>' : ''}</span><span class="dr r-${C.esc(x.role)}">${ROLE_LABEL[x.role] || '—'}${cam}${old}</span></li>`;
  }).join('')}</ul>`;
}
function cameras() { return Object.values(room.devices || {}).filter(x => x.role === 'camera'); }
function cameraCount() { return cameras().length; }
function cameraStatusHTML() {
  const cams = cameras();
  if (!cams.length) return '';
  return cams.map(c => `<span class="camstat ${c.cam && c.cam.rec ? 'rec' : ''}">${c.cam && c.cam.rec ? '● Merekam' : c.cam && c.cam.ready ? '● Siap' : '○ Kamera belum terbuka'} · ${C.esc(c.name || 'Kamera')}</span>`).join('');
}
const linkRec = () => localStorage.getItem(K('linkRec')) !== '0';

// Tombol utama: rekam + teks kalau ada kamera, selain itu hanya teks.
function mainAction(fromCamera = false) {
  if ((fromCamera || (cameraCount() > 0 && linkRec()))) return recordToggle();
  const s = room.st;
  if (s.rec && s.rec.on) return recordToggle();
  return room.actions.toggle();
}
function mainLabel() {
  const s = room.st;
  if (s.rec && s.rec.on) return `■ Stop rekam`;
  if (cameraCount() > 0 && linkRec()) return '● Rekam';
  return s.playing ? 'Jeda' : (C.posAt(s, room.sync.now(), room.words) > 0.001 ? 'Lanjut' : 'Mulai');
}

function controlsHTML({ withScript = true, withView = true } = {}) {
  return `<div class="ctl">
    <div class="camstats" data-camstat></div>
    <button class="btn primary big" data-act="main">Mulai</button>
    <div class="grid3">
      <button class="btn" data-act="back">↺ 5 dtk</button>
      <button class="btn" data-act="text">Jeda teks</button>
      <button class="btn" data-act="fwd">5 dtk ↻</button>
    </div>
    <div class="row stepper"><span class="lbl">Kecepatan</span>
      <button class="sq" data-act="slower" aria-label="Lebih lambat">−</button>
      <span class="val"><b data-out="wpm">130</b><small>kata/menit</small></span>
      <button class="sq" data-act="faster" aria-label="Lebih cepat">+</button></div>
    <label class="row"><span class="lbl">Posisi</span><input type="range" data-in="pos" min="0" max="1000" value="0"><span class="mini" data-out="left"></span></label>
    <div class="grid2"><button class="btn" data-act="reset">⇤ Ke awal</button>${withScript ? '<button class="btn" data-act="script">Edit naskah</button>' : '<span></span>'}</div>
    ${withView ? `
    <div class="row stepper"><span class="lbl">Ukuran huruf</span>
      <button class="sq" data-act="fontdown" aria-label="Huruf lebih kecil">−</button>
      <span class="val"><b data-out="font">44</b><small>px</small></span>
      <button class="sq" data-act="fontup" aria-label="Huruf lebih besar">+</button></div>
    <div class="row"><span class="lbl">Cermin</span><button class="switch" data-act="mirror" role="switch">Mati</button></div>
    <label class="row"><span class="lbl">Garis baca</span><input type="range" data-in="line" min="12" max="70" value="32"></label>` : ''}
    <div class="row seg"><span class="lbl">Hitung mundur</span>
      <button data-cd="0">Tanpa</button><button data-cd="3">3 dtk</button><button data-cd="5">5 dtk</button></div>
    <div class="row" data-linkrow><span class="lbl">Tombol utama ikut merekam</span><button class="switch" data-act="link" role="switch">Nyala</button></div>
  </div>`;
}

function doAct(act) {
  const A = room.actions, v = room.vw;
  switch (act) {
    case 'main': return mainAction();
    case 'text': return A.toggle();
    case 'back': return A.back(5);
    case 'fwd': return A.back(-5);
    case 'reset': return A.reset();
    case 'slower': return A.nudgeWpm(-10);
    case 'faster': return A.nudgeWpm(10);
    case 'fontdown': return room.sync.update('view', { font: C.clamp(v.font - 4, 16, 160) });
    case 'fontup': return room.sync.update('view', { font: C.clamp(v.font + 4, 16, 160) });
    case 'mirror': return room.sync.update('view', { mirror: !v.mirror });
    case 'script': return openEditor();
    case 'link': localStorage.setItem(K('linkRec'), linkRec() ? '0' : '1'); room.emit('state'); return;
  }
}

function bindControls(root) {
  const q = s => root.querySelector(s);
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-act],[data-cd]');
    if (!b || !root.contains(b)) return;
    if (b.dataset.cd != null) return room.actions.setCountdown(+b.dataset.cd);
    doAct(b.dataset.act);
  });
  const pos = q('[data-in="pos"]');
  let posBusy = false;
  if (pos) {
    pos.addEventListener('input', () => { posBusy = true; });
    pos.addEventListener('change', () => { room.actions.seek(pos.value / 1000); posBusy = false; });
  }
  const line = q('[data-in="line"]');
  if (line) line.addEventListener('change', () => room.sync.update('view', { line: line.value / 100 }));
  const refresh = () => {
    const s = room.st, v = room.vw;
    root.querySelectorAll('[data-act="main"]').forEach(t => { t.textContent = mainLabel(); t.classList.toggle('rec', !!(s.rec && s.rec.on) || (cameraCount() > 0 && linkRec())); t.classList.toggle('on', !!(s.rec && s.rec.on) || (!cameraCount() && s.playing)); });
    root.querySelectorAll('[data-act="text"]').forEach(t => { t.textContent = s.playing ? 'Jeda teks' : 'Jalankan teks'; });
    root.querySelectorAll('[data-out="wpm"]').forEach(w => { w.textContent = s.wpm; });
    root.querySelectorAll('[data-out="font"]').forEach(f => { f.textContent = v.font; });
    const m = q('[data-act="mirror"]'); if (m) { m.textContent = v.mirror ? 'Nyala' : 'Mati'; m.setAttribute('aria-checked', v.mirror); m.classList.toggle('on', v.mirror); }
    const l = q('[data-act="link"]'); if (l) { l.textContent = linkRec() ? 'Nyala' : 'Mati'; l.classList.toggle('on', linkRec()); }
    const lr = q('[data-linkrow]'); if (lr) lr.hidden = cameraCount() === 0;
    if (line && document.activeElement !== line) line.value = Math.round(v.line * 100);
    root.querySelectorAll('[data-cd]').forEach(b => b.classList.toggle('on', +b.dataset.cd === (s.cd || 0)));
    const cs = q('[data-camstat]'); if (cs) cs.innerHTML = cameraStatusHTML();
  };
  refresh();
  ['state', 'view', 'devices', 'script'].forEach(k => onCleanup(room.sub(k, refresh)));
  let raf;
  const loop = () => {
    const s = room.st, now = room.sync.now();
    const p = C.posAt(s, now, room.words);
    if (pos && !posBusy) pos.value = Math.round(p * 1000);
    const left = q('[data-out="left"]');
    if (left) {
      const cd = C.countdownLeft(s, now);
      left.textContent = cd > 0 ? `mulai ${Math.ceil(cd / 1000)}` : (s.rec && s.rec.on ? `rek ${C.fmtDur(now - s.rec.at)}` : `sisa ${C.fmtDur((1 - p) / C.rate(s, room.words) * 1000)}`);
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

// Keyboard dan clicker/pedal Bluetooth.
function keyboard() {
  const h = e => {
    if (e.target.closest('input,textarea,select,[contenteditable]')) return;
    const k = e.key;
    let done = true;
    if (k === ' ' || k === 'Enter' || k === 'MediaPlayPause') doAct('main');
    else if (k === 'p' || k === 'P') doAct('text');
    else if (k === 'ArrowUp') doAct('faster');
    else if (k === 'ArrowDown') doAct('slower');
    else if (k === 'ArrowLeft' || k === 'PageUp') doAct('back');
    else if (k === 'ArrowRight' || k === 'PageDown') doAct('fwd');
    else if (k === 'Home') doAct('reset');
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

// ---------- Ganti peran ----------
function renderLobby() {
  setRole('lobby');
  const url = `${location.origin}${location.pathname}#${room.code}`;
  const mine = localStorage.getItem(K('myRole'));
  app.innerHTML = `
  ${header()}
  <main class="lobby">
    <section class="codebox">
      <div><div class="muted small">Kode ruangan</div><div class="code">${C.esc(room.code)}</div>
      <button class="btn small" id="share">Bagikan link</button></div>
      <div class="qr" id="qr" aria-label="QR untuk bergabung"></div>
    </section>
    <h2>Perangkat ini jadi apa?</h2>
    <p class="muted small">Pilihanmu diingat. Lain kali perangkat ini langsung masuk ke peran yang sama.</p>
    <div class="roles">
      ${['prompter', 'camera', 'remote', 'studio'].map(r => `<button class="role ${mine === r ? 'on' : ''}" data-role="${r}"><b>${ROLE_LABEL[r]}</b><span>${{
        prompter: 'Layar teks bergulir untuk HP yang kamu baca.',
        camera: 'Rekam dari browser. Rekam dan teks jalan bersamaan.',
        remote: 'Rekam, jeda, dan atur kecepatan dari jauh.',
        studio: 'Untuk Mac atau laptop: editor naskah, kontrol, pratinjau kamera, daftar take.'
      }[r]}</span></button>`).join('')}
    </div>
    <section class="card">
      <div class="card-h"><b>Perangkat di ruangan</b></div>
      <div id="devs"></div>
      <label class="rename"><span class="muted small">Nama perangkat ini</span><input id="name" maxlength="24" value="${C.esc(room.name)}"></label>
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
  app.querySelectorAll('[data-role]').forEach(b => b.onclick = () => goRole(b.dataset.role, true));
  const devs = app.querySelector('#devs');
  const upd = () => { devs.innerHTML = devicesHTML(); };
  upd(); onCleanup(room.sub('devices', upd));
  const nm = app.querySelector('#name');
  nm.onchange = () => { const v = nm.value.trim().slice(0, 24); if (v) { localStorage.setItem('prompter:name', v); room.name = v; room.setPresence({ name: v }); } };
  app.querySelector('#edit').onclick = openEditor;
  app.querySelector('#leave').onclick = () => { localStorage.removeItem(K('lastRoom')); location.hash = ''; };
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
  <div class="prompter-view">
    <div class="stage" id="stage"><div class="text" id="txt"></div></div>
    <div class="readline" id="rl"><i></i><i></i></div>
    <div class="cd" id="cd" hidden></div>
    <div class="endtag" id="end" hidden>Selesai</div>
    <div class="recdot" id="recdot" hidden></div>
    <div class="ptools show" id="ptools">
      <div class="ptop">${header()}</div>
      <div class="pbar">
        <button class="pb" data-act="back" aria-label="Mundur 5 detik">↺</button>
        <button class="pb" data-act="slower" aria-label="Lebih lambat">−</button>
        <button class="pb main" data-act="main">Mulai</button>
        <button class="pb" data-act="faster" aria-label="Lebih cepat">+</button>
        <button class="pb" data-act="fwd" aria-label="Maju 5 detik">↻</button>
        <button class="pb" id="more" aria-label="Pengaturan">⋯</button>
      </div>
      <div class="pinfo"><span data-out="wpm">130</span> kata/menit · <span data-out="left"></span></div>
    </div>
    <div class="panel" id="panel" hidden>
      ${header('<button class="chip" id="close">Tutup</button>')}
      ${controlsHTML()}
      <p class="muted small tip">Ketuk layar untuk menjalankan atau menjeda teks. Geser ke atas atau bawah untuk mengatur posisi. Bisa juga pakai keyboard atau clicker Bluetooth.</p>
    </div>
  </div>`;
  C.keepAwake(true);
  keyboard();
  const $ = s => app.querySelector(s);
  const stage = $('#stage'), txt = $('#txt'), rl = $('#rl'), cd = $('#cd'), end = $('#end'), recdot = $('#recdot');
  const panel = $('#panel'), tools = $('#ptools');
  bindHeader(app); bindControls(panel); bindControls(tools);
  $('#more').onclick = () => { panel.hidden = false; };
  $('#close').onclick = () => { panel.hidden = true; };
  // Tombol muncul saat disentuh, hilang sendiri 3 detik kemudian saat teks berjalan.
  let hideT;
  const showTools = () => {
    tools.classList.add('show');
    clearTimeout(hideT);
    hideT = setTimeout(() => { if (room.st.playing) tools.classList.remove('show'); }, 3000);
  };
  tools.addEventListener('pointerdown', showTools);
  onCleanup(room.sub('state', () => { if (!room.st.playing) tools.classList.add('show'); else showTools(); }));
  onCleanup(() => clearTimeout(hideT));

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
  stage.addEventListener('pointerup', () => {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.moved && d.cur != null) room.actions.seek(d.cur);
    else room.actions.toggle();
    showTools();
  });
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
    const p = drag && drag.cur != null ? drag.cur : (wheelPos != null ? wheelPos : C.posAt(s, now, room.words));
    txt.style.transform = `translate3d(0,${(-p * max).toFixed(1)}px,0)`;
    const left = C.countdownLeft(s, now);
    cd.hidden = left <= 0;
    if (left > 0) cd.textContent = Math.ceil(left / 1000);
    end.hidden = !(p >= 0.999 && s.playing);
    const recOn = s.rec && s.rec.on;
    recdot.hidden = !recOn;
    if (recOn) recdot.textContent = `● REC ${C.fmtDur(now - s.rec.at)}`;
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
  const peek = app.querySelector('#peek'), pt = app.querySelector('#peekt');
  let max = 1;
  const lay = () => { pt.innerHTML = renderTextHTML(room.script?.text); pt.style.paddingTop = (peek.clientHeight * 0.4) + 'px'; pt.style.paddingBottom = (peek.clientHeight * 0.6) + 'px'; max = Math.max(1, pt.offsetHeight - peek.clientHeight); };
  lay(); onCleanup(room.sub('script', lay));
  const ro = new ResizeObserver(lay); ro.observe(peek); onCleanup(() => ro.disconnect());
  let raf;
  const tick = () => { const p = C.posAt(room.st, room.sync.now(), room.words); pt.style.transform = `translate3d(0,${(-p * max).toFixed(1)}px,0)`; raf = requestAnimationFrame(tick); };
  tick(); onCleanup(() => cancelAnimationFrame(raf));
}

// Kembali otomatis ke ruangan terakhir saat aplikasi dibuka tanpa kode.
if (!location.hash) {
  const last = localStorage.getItem(K('lastRoom'));
  if (last && C.validCode(last) && localStorage.getItem(K('myRole'))) history.replaceState(null, '', '#' + last);
}
route();
