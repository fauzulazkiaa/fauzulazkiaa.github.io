// Peran Studio: untuk Mac atau laptop.
import * as C from './core.js';
import { createViewer } from './rtc.js';

export function renderStudio(room, ui) {
  const { app, onCleanup, bindControls, devicesHTML, header, keyboard } = ui;
  room.role = 'studio';
  room.setPresence({ role: 'studio', name: room.name });
  document.body.className = 'is-studio';
  app.innerHTML = `${header('<span class="muted small keys">Spasi mulai/jeda · ↑↓ kecepatan · ←→ mundur/maju · R rekam · G tandai take bagus</span>')}
  <main class="studio">
    <section class="col script-col">
      <div class="col-h"><b>Naskah</b><span class="muted small" id="sstat"></span></div>
      <textarea id="ed" spellcheck="false" placeholder="Tulis naskah di sini. Perubahan langsung terkirim ke semua HP."></textarea>
      <div class="muted small" id="scount"></div>
    </section>
    <section class="col ctl-col">
      <div class="col-h"><b>Ruang kontrol</b></div>
      <div class="peek tall" id="peek"><div class="peek-t" id="peekt"></div><div class="peek-line"></div></div>
      <div id="ctl"></div>
    </section>
    <section class="col cam-col">
      <div class="col-h"><b>Pratinjau kamera</b><span class="muted small">Untuk cek framing dan cahaya, bukan rekaman final</span></div>
      <div class="cams" id="cams"></div>
      <div class="col-h"><b>Daftar take</b><button class="chip" id="copy">Salin daftar</button></div>
      <div id="takes" class="takelist"></div>
      <div class="col-h"><b>Perangkat</b></div>
      <div id="devs"></div>
    </section>
  </main>`;
  ui.onCleanup(() => {});
  const hdr = app.querySelector('header');
  hdr.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => ui.goRole(''));
  const conn = hdr.querySelector('[data-conn]');
  const updConn = () => { const n = Object.keys(room.devices || {}).length; conn.className = 'conn ' + (room.connected ? 'ok' : 'off'); conn.textContent = room.connected ? `${n} perangkat` : 'Menyambung…'; };
  updConn(); onCleanup(room.sub('devices', updConn)); onCleanup(room.sub('conn', updConn));
  C.keepAwake(true);
  keyboard();

  // Kontrol
  const ctl = app.querySelector('#ctl');
  ctl.innerHTML = ui.controlsHTML({ withScript: false });
  bindControls(ctl);

  // Editor naskah: terkirim otomatis setelah berhenti mengetik.
  const ed = app.querySelector('#ed'), sstat = app.querySelector('#sstat'), scount = app.querySelector('#scount');
  let typing = null, lastSent = null;
  const count = () => { const w = C.countWords(ed.value); scount.textContent = `${w} kata · sekitar ${C.fmtDur(w / room.st.wpm * 60000)} pada ${room.st.wpm} kata/menit`; };
  const fromRoom = () => {
    const t = room.script?.text ?? '';
    if (document.activeElement === ed && typing) return;
    if (t !== ed.value && t !== lastSent) ed.value = t;
    else if (t !== ed.value && document.activeElement !== ed) ed.value = t;
    count();
  };
  fromRoom(); onCleanup(room.sub('script', fromRoom)); onCleanup(room.sub('state', count));
  ed.addEventListener('input', () => {
    sstat.textContent = 'Mengetik…'; count();
    clearTimeout(typing);
    typing = setTimeout(async () => {
      typing = null;
      lastSent = ed.value;
      localStorage.setItem('prompter:lastScript', ed.value);
      await room.sync.set('script', { text: ed.value, at: room.sync.now(), by: room.name });
      sstat.textContent = 'Terkirim ke semua';
    }, 700);
  });
  onCleanup(() => clearTimeout(typing));

  // Cuplikan prompter
  const peek = app.querySelector('#peek'), pt = app.querySelector('#peekt');
  let max = 1;
  const lay = () => {
    pt.innerHTML = (room.script?.text || '').split(/\n\s*\n/).map(p => `<p>${C.esc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('');
    const H = peek.clientHeight;
    pt.style.paddingTop = (H * room.vw.line) + 'px'; pt.style.paddingBottom = (H * (1 - room.vw.line)) + 'px';
    peek.querySelector('.peek-line').style.top = (H * room.vw.line) + 'px';
    max = Math.max(1, pt.offsetHeight - H);
  };
  lay(); onCleanup(room.sub('script', lay)); onCleanup(room.sub('view', lay));
  const ro = new ResizeObserver(lay); ro.observe(peek); onCleanup(() => ro.disconnect());
  let raf;
  const tick = () => { pt.style.transform = `translate3d(0,${(-C.posAt(room.st, room.sync.now(), room.words) * max).toFixed(1)}px,0)`; raf = requestAnimationFrame(tick); };
  tick(); onCleanup(() => cancelAnimationFrame(raf));

  // Pratinjau kamera
  const cams = app.querySelector('#cams');
  const viewer = window.RTCPeerConnection ? createViewer(room) : null;
  const tiles = {};
  const syncCams = () => {
    const d = room.devices || {};
    const camIds = Object.keys(d).filter(id => d[id].role === 'camera');
    Object.keys(tiles).forEach(id => { if (!camIds.includes(id)) { viewer && viewer.stop(id); tiles[id].remove(); delete tiles[id]; } });
    camIds.forEach(id => {
      if (tiles[id]) { tiles[id].querySelector('.cam-name').textContent = d[id].name || 'Kamera'; return; }
      const el = document.createElement('div');
      el.className = 'camtile';
      el.innerHTML = `<video playsinline muted autoplay></video><div class="cam-name">${C.esc(d[id].name || 'Kamera')}</div><div class="cam-st">Menyambung…</div><button class="chip" data-re>Sambung ulang</button>`;
      cams.appendChild(el);
      tiles[id] = el;
      const v = el.querySelector('video'), st = el.querySelector('.cam-st');
      const go = () => {
        if (!viewer) { st.textContent = 'Browser ini tidak mendukung pratinjau.'; return; }
        st.textContent = 'Menyambung…';
        viewer.watch(id, s => { v.srcObject = s; st.textContent = ''; }, state => {
          if (state === 'failed') st.textContent = 'Gagal tersambung. Pastikan Mac dan HP di Wi-Fi yang sama, lalu sambung ulang.';
          if (state === 'connected') st.textContent = '';
        });
      };
      el.querySelector('[data-re]').onclick = go;
      setTimeout(go, 300);
    });
    if (!camIds.length) cams.innerHTML = '<p class="muted small">Belum ada HP berperan Kamera. Pratinjau muncul otomatis saat ada.</p>';
    else { const p = cams.querySelector('p'); if (p) p.remove(); }
  };
  syncCams(); onCleanup(room.sub('devices', syncCams));
  onCleanup(() => viewer && viewer.stopAll());

  // Daftar take
  const tbox = app.querySelector('#takes');
  const takeRows = () => Object.values(room.takes || {}).filter(Boolean).sort((a, b) => b.n - a.n);
  const renderTakes = () => {
    const rows = takeRows();
    const s = room.st;
    const live = s.rec && s.rec.on ? `<div class="take live"><span>● Merekam take ${s.rec.n}</span></div>` : '';
    tbox.innerHTML = live + (rows.length ? rows.map(t => `<div class="take ${t.good ? 'good' : ''}">
      <button class="star" data-good="${t.n}" aria-label="Tandai take bagus">${t.good ? '★' : '☆'}</button>
      <span class="tn">Take ${t.n}</span><span class="muted small">${C.fmtDur(t.dur)} · ${C.esc(t.by || '')} · ${new Date(t.at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
      <input class="note" data-note="${t.n}" placeholder="Catatan" value="${C.esc(t.note || '')}"></div>`).join('') : (live ? '' : '<p class="muted small">Belum ada take. Rekam dari HP berperan Kamera atau tekan R.</p>'));
    tbox.querySelectorAll('[data-good]').forEach(b => b.onclick = () => { const n = b.dataset.good; room.sync.update('takes', { [`${n}/good`]: !(room.takes[n] && room.takes[n].good) }); });
    tbox.querySelectorAll('[data-note]').forEach(i => i.onchange = () => room.sync.update('takes', { [`${i.dataset.note}/note`]: i.value.slice(0, 200) }));
  };
  const maybeRender = () => { if (!tbox.contains(document.activeElement)) renderTakes(); };
  renderTakes(); onCleanup(room.sub('takes', maybeRender)); onCleanup(room.sub('state', maybeRender));
  app.querySelector('#copy').onclick = async () => {
    const text = takeRows().reverse().map(t => `Take ${t.n}\t${C.fmtDur(t.dur)}\t${t.good ? 'BAGUS' : ''}\t${t.note || ''}`).join('\n');
    try { await navigator.clipboard.writeText(text); app.querySelector('#copy').textContent = 'Tersalin'; } catch {}
  };

  // Perangkat
  const devs = app.querySelector('#devs');
  const upd = () => { devs.innerHTML = devicesHTML(); };
  upd(); onCleanup(room.sub('devices', upd));

  // Tombol tambahan Studio
  const keys = e => {
    if (e.target.closest('input,textarea,select')) return;
    if (e.key === 'r' || e.key === 'R') { const b = app.querySelector('[data-act="rec"]'); if (b && !b.hidden) { e.preventDefault(); b.click(); } }
    if (e.key === 'g' || e.key === 'G') { const t = takeRows()[0]; if (t) room.sync.update('takes', { [`${t.n}/good`]: !t.good }); }
  };
  window.addEventListener('keydown', keys);
  onCleanup(() => window.removeEventListener('keydown', keys));
}
