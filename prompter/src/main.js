import { createSync } from './sync.js';
import * as C from './core.js';
import qrcode from 'qrcode-generator';
import { renderStudio } from './studio.js';
import { renderCamera } from './camera.js';
import { icon } from './icons.js';
import { mountText } from './textview.js';

/* global __APP_VERSION__ */
const VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';
const CFG = window.PROMPTER_FIREBASE || null;
const app = document.getElementById('app');
const ROLE = {
  prompter: ['Prompter', 'scroll-text'], camera: ['Kamera', 'video'], remote: ['Remote', 'gamepad-2'],
  studio: ['Studio', 'monitor'], lobby: ['Memilih', 'ellipsis']
};
const SAMPLE = 'Halo, ini naskah contoh.\n\n// Baris yang diawali dua garis miring adalah catatan arahan.\nTekan tombol rekam untuk mulai. [JEDA] Teks berhenti di penanda jeda.\n\nLanjutkan dengan tombol putar.';
const DEV = new URLSearchParams(location.search).get('dev');
const K = k => `prompter:${k}${DEV ? ':' + DEV : ''}`;
const isDesktop = () => !(navigator.maxTouchPoints > 0) && matchMedia('(pointer:fine)').matches && innerWidth >= 900;
const getSetup = () => { try { return JSON.parse(localStorage.getItem(K('setup'))) || null; } catch { return null; } };
const setSetup = s => localStorage.setItem(K('setup'), JSON.stringify(s));

// ---------- Versi terbaru ----------
async function checkVersion() {
  try {
    const j = await (await fetch('version.json?t=' + Date.now(), { cache: 'no-store' })).json();
    if (j && j.v && j.v !== VERSION) {
      const key = 'prompter:reload:' + j.v, tries = +(sessionStorage.getItem(key) || 0);
      if (tries < 2) {
        sessionStorage.setItem(key, tries + 1);
        const q = new URLSearchParams(location.search); q.set('v', j.v);
        location.replace(location.pathname + '?' + q + location.hash);
      }
    }
  } catch {}
}
checkVersion();
// Pesan kesalahan singkat di layar.
function toast(msg) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.className = 'show';
  clearTimeout(t._h); t._h = setTimeout(() => { t.className = ''; }, 5000);
}
window.addEventListener('prompter-toast', e => toast(e.detail));
window.addEventListener('prompter-error', e => toast('Gagal sinkron · ' + e.detail));
window.addEventListener('error', e => toast('Error · ' + (e.message || '')));
window.addEventListener('unhandledrejection', e => toast('Error · ' + ((e.reason && (e.reason.code || e.reason.message)) || '')));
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
    parsed: C.parseScript(''),
    sub(key, fn) { (subs[key] = subs[key] || []).push(fn); return () => { subs[key] = (subs[key] || []).filter(x => x !== fn); }; },
    emit(key) { (subs[key] || []).forEach(f => f()); },
    get words() { return r.parsed.words; },
    get st() { return { ...C.DEFAULT_STATE, ...(r.state || {}) }; },
    get vw() { return { ...C.DEFAULT_VIEW, ...(r.view || {}) }; },
    get opts() { return { ...C.DEFAULT_OPTS, ...((r.script && r.script.opts) || {}) }; },
    pos(now = sync.now()) { return C.posAt(r.st, now, r.words, r.opts.smooth); },
    setOpt(k, v) { return sync.update('script', { ['opts/' + k]: v }); },
    setText(text) { localStorage.setItem('prompter:lastScript', text); return sync.update('script', { text, at: sync.now(), by: r.name }); },
    close() { sync.close(); }
  };
  r.actions = C.makeActions(sync, () => r.st, () => r.words);
  let lastText = null;
  ['state', 'view', 'script', 'devices', 'takes'].forEach(key => sync.on(key, v => {
    r[key] = v || (key === 'devices' || key === 'takes' ? {} : null);
    const first = !r.loaded[key];
    r.loaded[key] = true;
    if (key === 'script') {
      if (first && !(v && v.text)) {
        // Ruangan baru: isi naskah awal. Nilai barunya datang lewat event berikutnya.
        r.setText(localStorage.getItem('prompter:lastScript') || SAMPLE);
        if (r.script && r.script.text) return;
      }
      const t = (v && v.text) || '';
      if (t !== lastText) { lastText = t; r.parsed = C.parseScript(t); r.emit('script'); }
      r.emit('opts');
      return;
    }
    r.emit(key);
  }));
  sync.onConnection(ok => { r.connected = ok; r.emit('conn'); });
  r.sub('state', clapWatch);
  r.setPresence = sync.presence(r.id, { name: r.name, role: 'lobby', v: VERSION, desk: isDesktop() });
  localStorage.setItem(K('lastRoom'), code);
  room = r;
  startLeader(r);
  return r;
}
function setRole(role) { room.role = role; room.setPresence({ role, name: room.name }); }

// Satu perangkat (yang id-nya terkecil) menjalankan aturan otomatis: berhenti di [JEDA] dan di akhir naskah.
function startLeader(r) {
  let prev = null, endAt = 0;
  setInterval(() => {
    if (room !== r) return;
    const d = r.devices || {};
    const active = Object.keys(d).filter(id => d[id].role && d[id].role !== 'lobby').sort();
    if (!active.length || active[0] !== r.id) { prev = null; return; }
    const s = r.st, now = r.sync.now();
    if (!s.playing || C.countdownLeft(s, now) > 0) { prev = null; endAt = 0; return; }
    const p = r.pos(now);
    const sc = r.parsed.scenes[(s.rec && typeof s.rec.scene === 'number') ? s.rec.scene : -1];
    if (sc && sc.end < 0.999 && p >= sc.end - 1e-4 && (prev == null || prev < sc.end)) {
      prev = null;
      if (s.rec && s.rec.on) { recordToggle(); return; }
      r.sync.update('state', { playing: false, pos: sc.end, t: now }); return;
    }
    if (prev != null) {
      const m = r.parsed.markers.find(x => x > prev + 1e-6 && x <= p);
      if (m != null) { r.sync.update('state', { playing: false, pos: m, t: now }); prev = null; return; }
    }
    prev = p;
    if (p >= 0.999 && r.opts.autoStop) {
      if (!endAt) endAt = now;
      if (now - endAt > 1500) {
        endAt = 0;
        if (s.rec && s.rec.on) recordToggle(); else r.sync.update('state', { playing: false, pos: 1, t: now });
      }
    }
  }, 100);
}

// ---------- Router ----------
function route() {
  clearView();
  const h = decodeURIComponent(location.hash.slice(1)).toUpperCase();
  const [code, roleRaw] = h.split('/');
  const role = (roleRaw || '').toLowerCase();
  if (!C.validCode(code)) { if (room) { room.close(); room = null; } return renderStart(); }
  const setup = getSetup();
  if (!setup && role !== 'pilih') return renderStart(code);
  openRoom(code);
  if (role === 'prompter') return renderPrompter();
  if (role === 'remote') return renderRemote();
  if (role === 'camera') { setRole('camera'); return renderCamera(room, { app, onCleanup, recordToggle, mainAction, header, bindHeader, icon }); }
  if (role === 'studio') { setRole('studio'); return renderStudio(room, { app, onCleanup, openEditor, bindControls, controlsHTML, devicesHTML, header, bindHeader, keyboard, goRole, cameraStatusHTML, icon, mountText, recordToggle, precheck, healthTags, toast, pickScene, markGood, doAct }); }
  if (role === 'pilih') return renderLobby();
  location.replace(`#${code}/${setup.role}`);
}
window.addEventListener('hashchange', route);
const goRole = role => {
  if (room.unsaved && room.role === 'camera' && !confirm('Ada take yang belum disimpan ke Foto. Take tetap ada di galeri. Lanjut?')) return;
  if (role && role !== 'pilih') { const s = getSetup() || { count: 3 }; s.role = role; setSetup(s); }
  location.hash = `${room.code}${role ? '/' + role : ''}`;
};

// ---------- Layar awal ----------
const ROLE_SUB = { prompter: 'Teks untuk dibaca', camera: 'Merekam video', remote: 'Kendali dari jauh', studio: 'Ruang kendali di Mac' };
const ROLE_PRO = { prompter: 'Teks dan kendali sekaligus' };
const roleName = (r, count) => r === 'prompter' && count === 2 ? 'Prompter Pro' : ROLE[r][0];
const roleSub = (r, count) => r === 'prompter' && count === 2 ? ROLE_PRO.prompter : ROLE_SUB[r];
const squircle = (r, cls = '') => `<span class="sq-ic r-${r} ${cls}">${icon(ROLE[r][1])}</span>`;
const devIll = roles => `<div class="ill">${roles.map((r, i) => `<span class="dev ${r === 'studio' ? 'mac' : 'phone'} r-${r}" style="--i:${i}"><i>${icon(ROLE[r][1])}</i></span>`).join('')}</div>`;
function renderStart(joinCode) {
  const setup = getSetup();
  const desk = isDesktop();
  const last = localStorage.getItem(K('lastRoom'));
  let step = setup ? 'room' : (desk ? 'role' : 'count');
  let count = setup ? setup.count : (desk ? 3 : 0);
  let role = setup ? setup.role : '';
  const draw = () => {
    let body = '';
    const dots = desk ? '' : `<div class="steps">${['count', 'role', 'room'].map(s => `<i class="${s === step ? 'on' : ''}"></i>`).join('')}</div>`;
    if (step === 'count') {
      body = `<h1>Berapa perangkat?</h1>
        <div class="setups">
          <button class="setup" data-count="2">${devIll(['prompter', 'camera'])}<span class="setup-t"><b>2 perangkat</b><span>Prompter Pro + Kamera</span></span>${icon('chevron-right')}</button>
          <button class="setup" data-count="3">${devIll(['prompter', 'camera', 'remote'])}<span class="setup-t"><b>3 perangkat</b><span>Prompter + Kamera + Remote</span></span>${icon('chevron-right')}</button>
        </div>
        <p class="hint">${icon('monitor')}Punya Mac? Buka di Mac untuk Studio.</p>`;
    } else if (step === 'role') {
      const opts = desk ? ['studio', 'prompter'] : (count === 2 ? ['prompter', 'camera'] : ['prompter', 'camera', 'remote']);
      body = `${desk ? '' : `<button class="back" data-back aria-label="Kembali">${icon('chevron-left')}</button>`}<h1>${desk ? 'Mac ini sebagai' : 'HP ini sebagai'}</h1>
        <div class="list">${opts.map(r => `<button class="row" data-role="${r}">${squircle(r)}<span class="row-t"><b>${roleName(r, count)}</b><span>${roleSub(r, count)}</span></span>${icon('chevron-right')}</button>`).join('')}</div>`;
    } else {
      body = `<button class="back" data-back aria-label="Kembali">${icon('chevron-left')}</button>
        <div class="hero">${squircle(role, 'lg')}<h1>${roleName(role, count)}</h1>${desk ? '' : `<span class="pill-muted">${count} perangkat</span>`}</div>
        ${joinCode ? `<button class="btn primary wide" id="go">${icon('log-in')} Masuk ${C.esc(joinCode)}</button>` : `
        <div class="list">
          ${last && C.validCode(last) ? `<button class="row" id="last"><span class="sq-ic r-gray">${icon('history')}</span><span class="row-t"><b>${C.esc(last)}</b><span>Ruangan terakhir</span></span>${icon('chevron-right')}</button>` : ''}
          <button class="row" id="create"><span class="sq-ic r-green">${icon('plus')}</span><span class="row-t"><b>Ruangan baru</b><span>Buat kode baru</span></span>${icon('chevron-right')}</button>
        </div>
        <form id="join" class="join"><input id="code" inputmode="text" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="8" placeholder="Kode ruangan" aria-label="Kode ruangan"><button class="btn primary" aria-label="Gabung">${icon('arrow-right')}</button></form>`}
        ${CFG ? '' : '<div class="banner bad">Sinkron belum aktif</div>'}`;
    }
    app.innerHTML = `<main class="start">${dots}<div class="brand"><span class="logo">${icon('scroll-text')}</span>Prompter</div><div class="stepbody">${body}</div><p class="ver">${C.esc(VERSION)}</p></main>`;
    document.body.className = 'is-start';
    app.querySelectorAll('[data-count]').forEach(b => b.onclick = () => { count = +b.dataset.count; step = 'role'; draw(); });
    app.querySelectorAll('[data-role]').forEach(b => b.onclick = () => { role = b.dataset.role; setSetup({ count, role }); step = 'room'; draw(); });
    const back = app.querySelector('[data-back]');
    if (back) back.onclick = () => { step = step === 'room' ? 'role' : 'count'; draw(); };
    const enter = c => { location.hash = `${c}/${role}`; if (location.hash.slice(1).toUpperCase() === `${c}/${role}`.toUpperCase()) route(); };
    const g = app.querySelector('#go'); if (g) g.onclick = () => enter(joinCode);
    const l = app.querySelector('#last'); if (l) l.onclick = () => enter(last);
    const cr = app.querySelector('#create'); if (cr) cr.onclick = () => enter(C.newCode());
    const j = app.querySelector('#join');
    if (j) j.onsubmit = e => {
      e.preventDefault();
      const c = app.querySelector('#code').value.trim().toUpperCase();
      if (C.validCode(c)) enter(c); else app.querySelector('#code').classList.add('bad');
    };
  };
  draw();
}

// ---------- Komponen ----------
function header(extra = '') {
  const [, ic] = ROLE[room.role] || ROLE.lobby;
  return `<header class="bar">
    <button class="chip" data-nav="pilih" aria-label="Ganti peran"><span class="chip-ic r-${room.role}">${icon(ic)}</span><span>${C.esc(room.code)}</span></button>
    <span class="conn" data-conn></span>
    <span class="spacer"></span>${extra}
  </header>`;
}
function bindHeader(root) {
  const upd = () => root.querySelectorAll('[data-conn]').forEach(c => {
    const n = Object.keys(room.devices || {}).length;
    const k = room.sync.mode === 'local' ? 'bad' : (room.connected ? 'ok' : 'off');
    c.className = 'conn ' + k;
    c.innerHTML = `${icon(k === 'ok' ? 'wifi' : 'wifi-off')}<span>${k === 'ok' ? n : k === 'bad' ? 'Lokal' : '…'}</span>`;
    c.title = k === 'ok' ? `Tersambung, ${n} perangkat` : k === 'bad' ? 'Tidak tersinkron' : 'Menyambung';
  });
  upd();
  onCleanup(room.sub('devices', upd)); onCleanup(room.sub('conn', upd));
  root.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => goRole(b.dataset.nav));
}
const gb = n => n >= 1e9 ? `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB` : `${Math.round(n / 1e6)} MB`;
function healthTags(c) {
  const h = (c && c.health) || {};
  const out = [];
  if (h.batt != null) out.push(`<span class="tag ${h.batt < 20 && !h.chg ? 'warn' : ''}">${icon(h.chg ? 'battery-charging' : h.batt < 20 ? 'battery-low' : 'battery')}${h.batt}%</span>`);
  else if (c && c.ready) out.push(`<span class="tag dim" title="Browser di HP ini tidak memberi tahu sisa baterai">${icon('battery')}—</span>`);
  if (h.free != null) out.push(`<span class="tag ${h.free < 2e9 ? 'warn' : ''}">${icon('hard-drive')}${gb(h.free)}</span>`);
  if (h.mic) out.push(`<span class="tag ${h.ext ? 'ok' : ''}" title="${C.esc(h.mic)}">${icon('mic')}${h.ext ? 'Eksternal' : 'Bawaan'}</span>`);
  return out.join('');
}
function devicesHTML() {
  const d = room.devices || {};
  const ids = Object.keys(d).sort((a, b) => (d[a].name || '').localeCompare(d[b].name || ''));
  if (!ids.length) return '';
  return `<ul class="devs">${ids.map(id => {
    const x = d[id], [lab, ic] = ROLE[x.role] || ROLE.lobby;
    const st = x.role === 'camera' && x.cam ? (x.cam.rec ? '<span class="tag rec">REC</span>' : x.cam.ready ? `<span class="tag">${C.esc(x.cam.fmt || '')}</span>` : '<span class="tag warn">Kamera mati</span>') : '';
    const old = x.v && x.v !== VERSION ? '<span class="tag warn">Versi lama</span>' : '';
    return `<li><span class="sq-ic sm r-${x.role || 'lobby'}">${icon(ic)}</span><span class="dn"><b>${C.esc(x.name || 'Perangkat')}${id === room.id ? ' <em>· ini</em>' : ''}</b><span class="dtags">${st}${old}${x.role === 'camera' ? healthTags(x.cam) : ''}</span></span><span class="dr">${lab}</span></li>`;
  }).join('')}</ul>`;
}
function cameras() { return Object.values(room.devices || {}).filter(x => x.role === 'camera'); }
function cameraCount() { return cameras().length; }
function cameraStatusHTML() {
  return cameras().map(c => {
    const k = c.cam && c.cam.rec ? 'rec' : c.cam && c.cam.ready ? (c.cam.armed === false ? 'off' : 'ok') : 'off';
    return `<span class="camstat ${k}">${icon(c.cam && c.cam.armed === false ? 'video-off' : 'video')}<span>${C.esc(c.name || 'Kamera')}</span>${k === 'rec' ? '<b>REC</b>' : c.cam && c.cam.ready ? `<b>${C.esc(c.cam.fmt || '')}</b>` : '<b>—</b>'}</span>`;
  }).join('');
}
const linkRec = () => localStorage.getItem(K('linkRec')) !== '0';
const practice = () => !!(room.st.rec && room.st.rec.practice);
const curScene = () => { const r = room.st.rec || {}; return typeof r.scene === 'number' && r.scene >= 0 && r.scene < room.parsed.scenes.length ? r.scene : -1; };
function mainAction(fromCamera = false) {
  if (room.st.rec && room.st.rec.on) return recordToggle();
  if (fromCamera || recMode()) return recordToggle();
  return room.actions.toggle();
}
const recMode = () => cameraCount() > 0 && linkRec() && !practice();
function paraJump(dir) {
  const p = room.pos(), starts = room.parsed.paraStarts;
  if (dir > 0) { const n = starts.find(x => x > p + 0.002); return room.actions.seek(n != null ? n : 1); }
  const prev = starts.filter(x => x < p - 0.01); return room.actions.seek(prev.length ? prev[prev.length - 1] : 0);
}
function setRecFields(patch) {
  const r = room.st.rec || {};
  return room.sync.update('state', { rec: { on: !!r.on, at: r.at || 0, n: r.n || 0, ...r, ...patch } });
}
function togglePractice() { if (room.st.rec && room.st.rec.on) return; return setRecFields({ practice: !practice() }); }
async function pickScene(i) {
  if (room.st.rec && room.st.rec.on) return;
  const sc = room.parsed.scenes[i];
  await setRecFields({ scene: sc ? i : -1 });
  if (sc) await room.actions.seek(sc.start);
}
function markGood(n) {
  const rows = Object.values(room.takes || {}).filter(Boolean);
  const t = n != null ? room.takes[n] : rows.sort((a, b) => b.n - a.n)[0];
  if (!t) { toast('Belum ada take'); return; }
  const v = !t.good;
  room.sync.update('takes', { [`${t.n}/good`]: v });
  toast(v ? `Take ${t.n} ditandai bagus` : `Tanda take ${t.n} dihapus`);
}
function markFlub() {
  const r = room.st.rec || {};
  if (!r.on) { toast('Penanda salah ucap dipakai saat merekam'); return; }
  const ms = Math.max(0, Math.round(room.sync.now() - r.at));
  room.sync.update('takes', { [`${r.n}/marks/m${ms}`]: ms });
  toast(`Salah ucap ditandai di ${C.fmtDur(ms)}`);
}
function scenesHTML() {
  const sc = room.parsed.scenes;
  if (!sc.length) return '';
  const cur = curScene();
  return `<div class="scenes" data-scenes><button class="sc ${cur < 0 ? 'on' : ''}" data-act="scene" data-i="-1">Semua</button>${sc.map((x, i) => `<button class="sc ${cur === i ? 'on' : ''}" data-act="scene" data-i="${i}"><b>${C.sceneLabel(i)}</b>${C.esc(x.title)}</button>`).join('')}</div>`;
}

function controlsHTML({ withScript = true, withView = true, compact = false } = {}) {
  return `<div class="ctl ${compact ? 'compact' : ''}">
    <div class="camstats" data-camstat></div>
    <div class="modeseg seg" data-modeseg><button data-act="mode-rec">${icon('circle-dot')}Rekam</button><button data-act="mode-practice">${icon('graduation-cap')}Latihan</button></div>
    <div data-scenebox></div>
    <div class="transport">
      <button class="tbtn" data-act="para-prev" aria-label="Paragraf sebelumnya">${icon('skip-back')}</button>
      <button class="tbtn" data-act="back" aria-label="Mundur 5 detik">${icon('rotate-ccw')}</button>
      <button class="bigbtn" data-act="main" aria-label="Rekam atau mulai"></button>
      <button class="tbtn" data-act="fwd" aria-label="Maju 5 detik">${icon('rotate-cw')}</button>
      <button class="tbtn" data-act="para-next" aria-label="Paragraf berikutnya">${icon('skip-forward')}</button>
    </div>
    <div class="subtrans"><button class="pillbtn" data-act="text" aria-label="Jalankan atau jeda teks"></button><span class="mini" data-out="left"></span><button class="pillbtn" data-act="good" aria-label="Tandai take terakhir bagus">${icon('star')}Bagus</button></div>
    <input class="scrub" type="range" data-in="pos" min="0" max="1000" value="0" aria-label="Posisi">
    <div class="group">
      <div class="steprow">
        <span class="stp-ic" title="Kecepatan">${icon('gauge')}<span>Kecepatan</span></span>
        <button class="sq" data-act="slower" aria-label="Lebih lambat">${icon('minus')}</button>
        <span class="val"><b data-out="wpm">130</b><small>kpm</small></span>
        <button class="sq" data-act="faster" aria-label="Lebih cepat">${icon('plus')}</button>
      </div>
      ${withView ? `<div class="steprow">
        <span class="stp-ic" title="Ukuran huruf">${icon('type')}<span>Huruf</span></span>
        <button class="sq" data-act="fontdown" aria-label="Huruf lebih kecil">${icon('minus')}</button>
        <span class="val"><b data-out="font">44</b><small>pt</small></span>
        <button class="sq" data-act="fontup" aria-label="Huruf lebih besar">${icon('plus')}</button>
      </div>` : ''}
    </div>
    <div class="iconrow">
      <button class="ibtn" data-act="reset" aria-label="Ke awal" title="Ke awal">${icon('chevrons-up')}</button>
      ${withView ? `<button class="ibtn" data-act="mirror" aria-label="Cermin" title="Cermin">${icon('flip-horizontal-2')}</button>` : ''}
      <button class="ibtn" data-act="cd" aria-label="Hitung mundur" title="Hitung mundur">${icon('timer')}<small data-out="cd"></small></button>
      <button class="ibtn" data-act="link" aria-label="Tombol utama ikut merekam" title="Tombol utama ikut merekam" data-linkbtn>${icon('link')}</button>
      ${withScript ? `<button class="ibtn" data-act="script" aria-label="Edit naskah" title="Edit naskah">${icon('square-pen')}</button>` : ''}
    </div>
  </div>`;
}

function doAct(act, el) {
  const A = room.actions, v = room.vw, s = room.st;
  switch (act) {
    case 'main': return mainAction();
    case 'text': return A.toggle();
    case 'back': return A.back(5);
    case 'fwd': return A.back(-5);
    case 'para-prev': return paraJump(-1);
    case 'para-next': return paraJump(1);
    case 'reset': return A.reset();
    case 'slower': return A.nudgeWpm(-10);
    case 'faster': return A.nudgeWpm(10);
    case 'fontdown': return room.sync.update('view', { font: C.clamp(v.font - 4, 16, 160) });
    case 'fontup': return room.sync.update('view', { font: C.clamp(v.font + 4, 16, 160) });
    case 'mirror': return room.sync.update('view', { mirror: !v.mirror });
    case 'cd': return A.setCountdown(s.cd === 0 ? 3 : s.cd === 3 ? 5 : 0);
    case 'script': return openEditor();
    case 'good': return markGood();
    case 'flub': return markFlub();
    case 'mirror-quick': room.sync.update('view', { mirror: !v.mirror }); toast(!v.mirror ? 'Cermin aktif' : 'Cermin mati'); return;
    case 'practice': return togglePractice();
    case 'mode-rec': return practice() && togglePractice();
    case 'mode-practice': return !practice() && togglePractice();
    case 'scene': return pickScene(+(el && el.dataset.i));
    case 'link': localStorage.setItem(K('linkRec'), linkRec() ? '0' : '1'); room.emit('state'); return;
  }
}

function bindControls(root) {
  const q = s => root.querySelector(s);
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b || !root.contains(b)) return;
    doAct(b.dataset.act, b);
  });
  const pos = q('[data-in="pos"]');
  let posBusy = false;
  if (pos) {
    pos.addEventListener('input', () => { posBusy = true; });
    pos.addEventListener('change', () => { room.actions.seek(pos.value / 1000); posBusy = false; });
  }
  let lastScenes = '';
  const refresh = () => {
    const s = room.st, v = room.vw, recOn = !!(s.rec && s.rec.on), pr = practice();
    root.querySelectorAll('[data-act="main"]').forEach(t => {
      const rm = recMode() || recOn;
      t.className = `${t.classList.contains('pb') ? 'pb main' : 'bigbtn'}${t.classList.contains('sm') ? ' sm' : ''} ${rm ? 'rec' : 'play'} ${recOn || (!rm && s.playing) ? 'on' : ''}`;
      t.innerHTML = rm ? `<i class="recdot-ic"></i>` : icon(s.playing ? 'pause' : 'play');
    });
    root.querySelectorAll('[data-act="text"]').forEach(t => { t.innerHTML = t.classList.contains('pb') ? icon(s.playing ? 'pause' : 'play') : `${icon(s.playing ? 'pause' : 'play')}<span>Teks</span>`; t.hidden = !recMode() && !recOn; });
    root.querySelectorAll('[data-modeseg]').forEach(m => { m.hidden = cameraCount() === 0; m.children[0].classList.toggle('on', !pr); m.children[1].classList.toggle('on', pr); m.classList.toggle('locked', recOn); });
    root.querySelectorAll('[data-act="practice"]').forEach(b => { b.classList.toggle('on', pr); b.hidden = cameraCount() === 0; });
    const lastT = Object.values(room.takes || {}).filter(Boolean).sort((a, b) => b.n - a.n)[0];
    root.querySelectorAll('[data-act="good"]').forEach(b => { b.hidden = !lastT; b.classList.toggle('on', !!(lastT && lastT.good)); });
    root.querySelectorAll('[data-out="wpm"]').forEach(w => { w.textContent = s.wpm; });
    root.querySelectorAll('[data-out="font"]').forEach(f => { f.textContent = v.font; });
    root.querySelectorAll('[data-out="cd"]').forEach(f => { f.textContent = s.cd ? s.cd : ''; });
    root.querySelectorAll('[data-act="cd"]').forEach(b => b.classList.toggle('on', !!s.cd));
    root.querySelectorAll('[data-act="mirror"],[data-act="mirror-quick"]').forEach(b => b.classList.toggle('on', !!v.mirror));
    root.querySelectorAll('[data-act="flub"]').forEach(b => { b.hidden = !recOn; });
    root.querySelectorAll('[data-hide-rec]').forEach(b => { b.hidden = recOn || (b.dataset.act === 'good' && !lastT); });
    root.querySelectorAll('[data-linkbtn]').forEach(b => { b.classList.toggle('on', linkRec()); b.hidden = cameraCount() === 0; });
    const sh = scenesHTML();
    if (sh !== lastScenes) { lastScenes = sh; root.querySelectorAll('[data-scenebox]').forEach(x => { x.innerHTML = sh; }); }
    root.querySelectorAll('[data-scenes]').forEach(x => x.classList.toggle('locked', recOn));
    const cs = q('[data-camstat]'); if (cs) cs.innerHTML = cameraStatusHTML();
  };
  refresh();
  ['state', 'view', 'devices', 'script', 'takes'].forEach(k => onCleanup(room.sub(k, refresh)));
  let raf;
  const loop = () => {
    const s = room.st, now = room.sync.now();
    const p = room.pos(now);
    if (pos && !posBusy) pos.value = Math.round(p * 1000);
    root.querySelectorAll('[data-out="left"]').forEach(left => {
      const cv = C.cdView(s, now);
      left.textContent = cv ? (cv.breath ? 'Napas' : `${cv.num}`) : (s.rec && s.rec.on ? `● ${C.fmtDur(now - s.rec.at)}` : `−${C.fmtDur((1 - p) / C.rate(s, room.words) * 1000)}`);
      left.classList.toggle('red', !!(s.rec && s.rec.on));
    });
    raf = requestAnimationFrame(loop);
  };
  loop();
  onCleanup(() => cancelAnimationFrame(raf));
}

// ---------- Rekam: cek dulu, lalu mulai ----------
function precheck() {
  const out = [];
  const cams = Object.entries(room.devices || {}).filter(([, x]) => x.role === 'camera');
  cams.forEach(([id, c]) => {
    const nm = c.name || 'Kamera', cam = c.cam || {}, h = cam.health || {};
    if (cam.armed === false) return;
    if (!cam.ready) out.push([nm, 'video-off', 'Kamera belum menyala']);
    if (h.free != null && h.free < 2e9) out.push([nm, 'hard-drive', `Memori tinggal ${gb(h.free)}`]);
    if (h.batt != null && h.batt < 20 && !h.chg) out.push([nm, 'battery-low', `Baterai ${h.batt}%`]);
    if (room.opts.needExtMic && cam.ready && !h.ext) out.push([nm, 'mic-off', 'Mikrofon eksternal belum tersambung']);
    ((room.vision || {})[id] || []).forEach(([ic, t]) => out.push([nm, ic, t]));
  });
  return out;
}
function askPrecheck(list) {
  return new Promise(res => {
    const w = document.createElement('div');
    w.className = 'modal';
    w.innerHTML = `<div class="sheet alert"><div class="alert-ic">${icon('triangle-alert')}</div><b>Cek sebelum rekam</b>
      <ul class="checklist">${list.map(([n, ic, t]) => `<li>${icon(ic)}<span><b>${C.esc(n)}</b>${C.esc(t)}</span></li>`).join('')}</ul>
      <div class="alert-act"><button class="btn" data-no>Batal</button><button class="btn primary" data-yes>Tetap rekam</button></div></div>`;
    document.body.appendChild(w);
    const done = v => { w.remove(); res(v); };
    w.querySelector('[data-no]').onclick = () => done(false);
    w.querySelector('[data-yes]').onclick = () => done(true);
  });
}
async function recordToggle() {
  const s = room.st, n = room.sync.now(), rec = s.rec || {};
  if (!rec.on) {
    const warn = precheck();
    if (warn.length && !(await askPrecheck(warn))) return;
    const n2 = room.sync.now();
    let pos = room.pos(n2);
    const sc = room.parsed.scenes[curScene()];
    if (sc && (pos < sc.start - 1e-4 || pos >= sc.end - 0.002)) pos = sc.start;
    if (pos >= 0.999) pos = 0;
    const breath = Math.max(0, +room.opts.breath || 0) * 1000;
    return room.sync.update('state', { rec: { ...rec, on: true, at: n2, n: (rec.n || 0) + 1, practice: false, scene: curScene(), breath }, playing: true, pos, t: n2 + (s.cd || 0) * 1000 + breath });
  }
  return room.sync.update('state', { rec: { ...rec, on: false, end: n }, playing: false, pos: room.pos(n), t: n });
}

// ---------- Clap untuk sinkron audio ----------
let actx = null;
const unlockAudio = () => {
  try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch {}
};
window.addEventListener('pointerdown', unlockAudio, { capture: true });
function beep() {
  if (!actx) return;
  const t = actx.currentTime + 0.01;
  const o = actx.createOscillator(), g = actx.createGain();
  o.type = 'square'; o.frequency.value = 1000;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.6, t + 0.005); g.gain.setValueAtTime(0.6, t + 0.12); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 0.2);
  document.body.classList.add('clapflash'); setTimeout(() => document.body.classList.remove('clapflash'), 180);
}
let clapN = 0;
function clapWatch() {
  if (!room || room.role === 'camera' || room.role === 'lobby' || !room.opts.clap) return;
  const r = room.st.rec || {};
  if (!r.on || r.n === clapN) return;
  clapN = r.n;
  // Satu perangkat saja yang berbunyi: Studio dulu, lalu Prompter, lalu Remote.
  const d = room.devices || {};
  const order = ['studio', 'prompter', 'remote'];
  const ids = Object.keys(d).filter(id => order.includes(d[id].role)).sort((a, b) => order.indexOf(d[a].role) - order.indexOf(d[b].role) || a.localeCompare(b));
  if (ids[0] !== room.id) return;
  const at = (r.at || 0) + 900, wait = at - room.sync.now();
  if (wait > -300) setTimeout(beep, Math.max(0, wait));
}

function keyboard() {
  const h = e => {
    if (e.target.closest('input,textarea,select,[contenteditable]')) return;
    const map = { ' ': 'main', Enter: 'main', MediaPlayPause: 'main', p: 'text', P: 'text', ArrowUp: 'faster', ArrowDown: 'slower', ArrowLeft: 'back', PageUp: 'back', ArrowRight: 'fwd', PageDown: 'fwd', Home: 'reset', '[': 'para-prev', ']': 'para-next', g: 'good', G: 'good', l: 'practice', L: 'practice', m: 'flub', M: 'flub' };
    const a = map[e.key];
    if (a) { e.preventDefault(); doAct(a); }
  };
  window.addEventListener('keydown', h);
  onCleanup(() => window.removeEventListener('keydown', h));
}

// ---------- Editor naskah ----------
function openEditor() {
  const wrap = document.createElement('div');
  wrap.className = 'modal';
  wrap.innerHTML = `<div class="sheet">
    <div class="sheet-h"><button class="ibtn" data-x aria-label="Batal">${icon('x')}</button><b>Naskah</b><button class="ibtn primary" data-save aria-label="Simpan">${icon('check')}</button></div>
    <textarea spellcheck="false" placeholder="Tulis naskah…"></textarea>
    <div class="sheet-f muted small"><span data-count></span><span># adegan · // catatan · [JEDA]</span></div>
  </div>`;
  document.body.appendChild(wrap);
  const ta = wrap.querySelector('textarea');
  ta.value = room.script?.text || '';
  const cnt = () => { const st = C.scriptStats(ta.value, room.st.wpm); wrap.querySelector('[data-count]').innerHTML = `${st.words} kata · ${C.fmtDur(st.dur)} · ${st.sentences} kalimat${st.longs.length ? ` · <b class="warnt">${st.longs.length} terlalu panjang</b>` : ''}`; };
  cnt(); ta.addEventListener('input', cnt);
  const close = () => wrap.remove();
  wrap.querySelector('[data-x]').onclick = close;
  wrap.addEventListener('click', e => { if (e.target === wrap) close(); });
  wrap.querySelector('[data-save]').onclick = async () => { await room.setText(ta.value.replace(/\r\n/g, '\n')); await room.actions.reset(); close(); };
  setTimeout(() => ta.focus(), 50);
}

// ---------- Ganti peran ----------
function renderLobby() {
  setRole('lobby');
  document.body.className = 'is-lobby';
  const url = `${location.origin}${location.pathname}#${room.code}`;
  const setup = getSetup() || { count: 3 };
  const desk = isDesktop();
  const roles = desk ? ['studio', 'prompter'] : (setup.count === 2 ? ['prompter', 'camera'] : ['prompter', 'camera', 'remote']);
  app.innerHTML = `${header()}
  <main class="lobby">
    <section class="codebox">
      <div class="codeinfo"><span class="eyebrow">Ruangan</span><div class="code">${C.esc(room.code)}</div><button class="pillbtn" id="share">${icon('share')}<span>Bagikan</span></button></div>
      <div class="qr" id="qr"></div>
    </section>
    <h2 class="sec">Perangkat ini sebagai</h2>
    <div class="list">${roles.map(r => `<button class="row ${setup.role === r ? 'on' : ''}" data-role="${r}">${squircle(r)}<span class="row-t"><b>${roleName(r, desk ? 3 : setup.count)}</b><span>${roleSub(r, desk ? 3 : setup.count)}</span></span>${setup.role === r ? icon('check') : icon('chevron-right')}</button>`).join('')}</div>
    <h2 class="sec">Tersambung</h2>
    <section class="card"><div id="devs"></div>
      <label class="rename">${icon('pencil')}<input id="name" maxlength="24" value="${C.esc(room.name)}" aria-label="Nama perangkat"></label></section>
    <div class="list actions">
      <button class="row" id="edit"><span class="sq-ic sm r-orange">${icon('square-pen')}</span><span class="row-t"><b>Edit naskah</b></span>${icon('chevron-right')}</button>
      <button class="row" id="reset"><span class="sq-ic sm r-gray">${icon('users')}</span><span class="row-t"><b>Ubah jumlah perangkat</b></span>${icon('chevron-right')}</button>
      <button class="row" id="leave"><span class="sq-ic sm r-red">${icon('log-out')}</span><span class="row-t"><b>Keluar dari ruangan</b></span>${icon('chevron-right')}</button>
    </div>
  </main>`;
  bindHeader(app);
  try { const qr = qrcode(0, 'M'); qr.addData(url); qr.make(); app.querySelector('#qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); } catch {}
  app.querySelector('#share').onclick = async () => { try { if (navigator.share) await navigator.share({ title: 'Prompter', url }); else { await navigator.clipboard.writeText(url); toast('Tautan disalin'); } } catch {} };
  app.querySelectorAll('[data-role]').forEach(b => b.onclick = () => goRole(b.dataset.role));
  const devs = app.querySelector('#devs');
  const upd = () => { devs.innerHTML = devicesHTML(); };
  upd(); onCleanup(room.sub('devices', upd));
  const nm = app.querySelector('#name');
  nm.onchange = () => { const v = nm.value.trim().slice(0, 24); if (v) { localStorage.setItem('prompter:name', v); room.name = v; room.setPresence({ name: v }); } };
  app.querySelector('#edit').onclick = openEditor;
  app.querySelector('#reset').onclick = () => { localStorage.removeItem(K('setup')); location.hash = room.code; route(); };
  app.querySelector('#leave').onclick = () => { localStorage.removeItem(K('lastRoom')); location.hash = ''; };
}

// ---------- Prompter ----------
function renderPrompter() {
  setRole('prompter');
  document.body.className = 'is-prompter';
  const setup = getSetup() || {};
  const pro = () => setup.count === 2 || !Object.values(room.devices || {}).some(d => d.role === 'remote' || d.role === 'studio');
  app.innerHTML = `
  <div class="prompter-view">
    <div class="pv-text" id="tv"></div>
    <div class="tally"></div>
    <div class="cd" id="cd" hidden></div>
    <div class="recbadge" id="recbadge" hidden></div>
    <div class="ptools show" id="ptools">
      <div class="ptop">${header(`<span class="modepill" id="modepill" hidden>${icon('graduation-cap')}Latihan</span><span class="scenepill" id="scenepill" hidden></span><span class="camstats inline" data-camstat></span><button class="ibtn round glass" data-act="mirror-quick" aria-label="Cermin cepat">${icon('flip-horizontal-2')}</button>`)}</div>
      <div class="pbar" id="pbar"></div>
      <div class="pinfo"><span data-out="wpm">130</span> kpm · <span data-out="left"></span></div>
    </div>
    <div class="panel" id="panel" hidden>
      <div class="panel-in">
        <div class="grabber"></div>
        <div class="sheet-h"><span></span><b>Kendali</b><button class="ibtn round" id="close" aria-label="Tutup">${icon('x')}</button></div>
        ${controlsHTML()}
      </div>
    </div>
  </div>`;
  C.keepAwake(true);
  keyboard();
  const $ = s => app.querySelector(s);
  const tv = mountText($('#tv'), room);
  onCleanup(() => tv.destroy());
  const panel = $('#panel'), tools = $('#ptools'), pbar = $('#pbar');
  const drawBar = () => {
    pbar.innerHTML = pro()
      ? `<button class="pb" data-act="para-prev" aria-label="Paragraf sebelumnya">${icon('skip-back')}</button>
         <button class="pb" data-act="slower" aria-label="Lebih lambat">${icon('minus')}</button>
         <button class="pb main" data-act="main" aria-label="Rekam atau mulai"></button>
         <button class="pb" data-act="faster" aria-label="Lebih cepat">${icon('plus')}</button>
         <button class="pb" data-act="para-next" aria-label="Paragraf berikutnya">${icon('skip-forward')}</button>
         <span class="pb-sep"></span>
         <button class="pb" data-act="practice" aria-label="Mode latihan">${icon('graduation-cap')}</button>
         <button class="pb" data-act="good" data-hide-rec aria-label="Tandai take bagus">${icon('star')}</button>
         <button class="pb flub" data-act="flub" aria-label="Tandai salah ucap">${icon('flag')}</button>
         <button class="pb" id="more" aria-label="Kendali">${icon('sliders-horizontal')}</button>`
      : `<button class="pb main" data-act="main" aria-label="Mulai"></button>
         <button class="pb" id="more" aria-label="Kendali">${icon('sliders-horizontal')}</button>`;
    $('#more').onclick = () => { panel.hidden = false; requestAnimationFrame(() => panel.classList.add('open')); };
  };
  drawBar();
  onCleanup(room.sub('devices', () => { const was = pbar.children.length > 2; if (was !== pro()) { drawBar(); room.emit('state'); } }));
  bindHeader(app); bindControls(panel); bindControls(tools);
  const closePanel = () => { panel.classList.remove('open'); setTimeout(() => { panel.hidden = true; }, 250); };
  $('#close').onclick = closePanel;
  panel.addEventListener('click', e => { if (e.target === panel) closePanel(); });
  const pills = () => {
    $('#modepill').hidden = !practice();
    const i = curScene(), sp = $('#scenepill');
    sp.hidden = i < 0; if (i >= 0) sp.textContent = `${C.sceneLabel(i)} · ${room.parsed.scenes[i].title}`;
  };
  pills(); onCleanup(room.sub('state', pills)); onCleanup(room.sub('script', pills));
  let hideT;
  const showTools = () => { tools.classList.add('show'); clearTimeout(hideT); hideT = setTimeout(() => { if (room.st.playing) tools.classList.remove('show'); }, 3000); };
  tools.addEventListener('pointerdown', showTools);
  onCleanup(room.sub('state', () => { if (!room.st.playing) tools.classList.add('show'); else showTools(); }));
  onCleanup(() => clearTimeout(hideT));

  const stage = tv.stage;
  let drag = null;
  stage.addEventListener('pointerdown', e => { drag = { y: e.clientY, p: room.pos(), moved: false, cur: null }; stage.setPointerCapture(e.pointerId); });
  stage.addEventListener('pointermove', e => {
    if (!drag) return;
    let dy = e.clientY - drag.y; if (room.opts.flipV) dy = -dy;
    if (Math.abs(dy) > 8) drag.moved = true;
    if (drag.moved) drag.cur = C.clamp(drag.p - dy / tv.max, 0, 1);
  });
  stage.addEventListener('pointerup', () => {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.moved && d.cur != null) room.actions.seek(d.cur); else if (!tools.classList.contains('show')) showTools(); else room.actions.toggle();
    showTools();
  });
  stage.addEventListener('pointercancel', () => { drag = null; });
  let wheelPos = null, wheelT;
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    if (wheelPos == null) wheelPos = room.pos();
    wheelPos = C.clamp(wheelPos + e.deltaY / tv.max, 0, 1);
    clearTimeout(wheelT); wheelT = setTimeout(() => { room.actions.seek(wheelPos); wheelPos = null; }, 150);
  }, { passive: false });

  const cd = $('#cd'), rb = $('#recbadge'), view = $('.prompter-view');
  let raf;
  const tick = () => {
    const now = room.sync.now(), s = room.st;
    tv.tick(drag && drag.cur != null ? drag.cur : (wheelPos != null ? wheelPos : room.pos(now)));
    const cv = C.cdView(s, now);
    cd.hidden = !cv; if (cv) { cd.classList.toggle('breath', cv.breath); cd.innerHTML = cv.breath ? `<span class="br" style="--f:${cv.frac.toFixed(3)}"></span><small>Tarik napas</small>` : cv.num; }
    const recOn = s.rec && s.rec.on;
    view.classList.toggle('recording', !!recOn);
    rb.hidden = !recOn; if (recOn) rb.textContent = `● ${s.rec.scene >= 0 ? C.sceneLabel(s.rec.scene) + ' ' : ''}T${s.rec.n} · ${C.fmtDur(now - s.rec.at)}`;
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
    <div class="peek" id="peek"></div>
    <div class="camstats" data-camstat></div>
    <div class="modeseg seg" data-modeseg><button data-act="mode-rec">${icon('circle-dot')}Rekam</button><button data-act="mode-practice">${icon('graduation-cap')}Latihan</button></div>
    <div data-scenebox></div>
    <div class="wheel" id="wheel">
      <button class="wk top" data-act="faster" aria-label="Lebih cepat">${icon('plus')}</button>
      <button class="wk bottom" data-act="slower" aria-label="Lebih lambat">${icon('minus')}</button>
      <button class="wk left" data-act="para-prev" aria-label="Paragraf sebelumnya">${icon('skip-back')}</button>
      <button class="wk right" data-act="para-next" aria-label="Paragraf berikutnya">${icon('skip-forward')}</button>
      <button class="bigbtn" data-act="main" aria-label="Rekam atau mulai"></button>
      <span class="wheel-hint" id="whint"></span>
    </div>
    <div class="remote-info"><span class="val"><b data-out="wpm">130</b><small>kpm</small></span><span class="mini" data-out="left"></span></div>
    <div class="quick">
      <button class="qbtn" data-act="text" aria-label="Teks"></button>
      <button class="qbtn flub" data-act="flub" aria-label="Tandai salah ucap">${icon('flag')}<span>Salah</span></button>
      <button class="qbtn good" data-act="good" data-hide-rec aria-label="Take bagus">${icon('star')}<span>Bagus</span></button>
      <button class="qbtn" data-act="mirror-quick" data-hide-rec aria-label="Cermin">${icon('flip-horizontal-2')}<span>Cermin</span></button>
      <button class="qbtn" data-act="back" data-hide-rec aria-label="Mundur 5 detik">${icon('rotate-ccw')}<span>5 dtk</span></button>
      <button class="qbtn" id="more" aria-label="Lainnya">${icon('sliders-horizontal')}<span>Lainnya</span></button>
    </div>
    <h2 class="sec">Tersambung</h2>
    <section class="card"><div id="devs"></div></section>
  </main>
  <div class="panel" id="panel" hidden><div class="panel-in"><div class="grabber"></div><div class="sheet-h"><span></span><b>Kendali</b><button class="ibtn round" id="close" aria-label="Tutup">${icon('x')}</button></div>${controlsHTML()}</div></div>`;
  C.keepAwake(true);
  keyboard();
  bindHeader(app);
  const main = app.querySelector('.remote'), panel = app.querySelector('#panel');
  bindControls(main); bindControls(panel);
  app.querySelector('#more').onclick = () => { panel.hidden = false; requestAnimationFrame(() => panel.classList.add('open')); };
  const closePanel = () => { panel.classList.remove('open'); setTimeout(() => { panel.hidden = true; }, 250); };
  app.querySelector('#close').onclick = closePanel;
  panel.addEventListener('click', e => { if (e.target === panel) closePanel(); });
  const devs = app.querySelector('#devs');
  const upd = () => { devs.innerHTML = devicesHTML(); };
  upd(); onCleanup(room.sub('devices', upd));
  const tv = mountText(app.querySelector('#peek'), room, { scale: 0.42, applyMirror: false });
  onCleanup(() => tv.destroy());
  // Roda: putar di sekeliling tombol untuk menggeser teks.
  const wheel = app.querySelector('#wheel'), hint = app.querySelector('#whint');
  let spin = null;
  const ang = e => { const r = wheel.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)); };
  wheel.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    spin = { a: ang(e), p: room.pos(), cur: null };
    wheel.setPointerCapture(e.pointerId); wheel.classList.add('spinning');
  });
  wheel.addEventListener('pointermove', e => {
    if (!spin) return;
    let d = ang(e) - spin.a;
    if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
    spin.a = ang(e);
    // Satu putaran penuh = sekitar 15 detik bacaan.
    const perTurn = 15 * C.rate(room.st, room.words);
    spin.cur = C.clamp((spin.cur ?? spin.p) + d / (2 * Math.PI) * perTurn, 0, 1);
    hint.textContent = `${Math.round(spin.cur * 100)}%`;
  });
  const endSpin = () => { if (!spin) return; if (spin.cur != null) room.actions.seek(spin.cur); spin = null; wheel.classList.remove('spinning'); hint.textContent = ''; };
  wheel.addEventListener('pointerup', endSpin); wheel.addEventListener('pointercancel', endSpin);
  let raf;
  const tick = () => {
    tv.tick(spin && spin.cur != null ? spin.cur : room.pos());
    const s = room.st;
    main.classList.toggle('recording', !!(s.rec && s.rec.on));
    raf = requestAnimationFrame(tick);
  };
  tick(); onCleanup(() => cancelAnimationFrame(raf));
}

if (!location.hash) {
  const last = localStorage.getItem(K('lastRoom'));
  const s = getSetup();
  if (last && C.validCode(last) && s) history.replaceState(null, '', `#${last}/${s.role}`);
}
route();
