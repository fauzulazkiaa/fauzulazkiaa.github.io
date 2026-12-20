// Peran Studio: khusus desktop. Editor naskah, pratinjau, kontrol, pengaturan, kamera, dan take.
import * as C from './core.js';
import { createViewer } from './rtc.js';

export function renderStudio(room, ui) {
  const { app, onCleanup, bindControls, controlsHTML, devicesHTML, header, keyboard, icon, mountText } = ui;
  document.body.className = 'is-studio';
  const tab = localStorage.getItem('prompter:studioTab') || 'cam';
  app.innerHTML = `${header(`<span class="keys"><kbd>Spasi</kbd> rekam <kbd>P</kbd> teks <kbd>↑↓</kbd> kecepatan <kbd>←→</kbd> 5 dtk <kbd>[ ]</kbd> paragraf <kbd>G</kbd> take bagus</span>`)}
  <main class="studio">
    <section class="col script-col">
      <div class="col-h">
        <b>${icon('file-text')} Naskah</b><span class="muted small" id="sstat"></span>
        <span class="spacer"></span>
        <button class="ibtn sm" id="imp" title="Impor .txt" aria-label="Impor file teks">${icon('file-up')}</button>
        <button class="ibtn sm" id="lib" title="Pustaka naskah" aria-label="Pustaka naskah">${icon('library')}</button>
        <input type="file" id="file" accept=".txt,text/plain" hidden>
      </div>
      <textarea id="ed" spellcheck="false" placeholder="Tulis naskah…"></textarea>
      <div class="col-f muted small"><span id="scount"></span><span>// catatan · [JEDA]</span></div>
    </section>
    <section class="col ctl-col">
      <div class="preview" id="pv"></div>
      <div id="ctl"></div>
    </section>
    <section class="col side-col">
      <div class="seg tabs" role="tablist">
        <button data-tab="cam" title="Kamera">${icon('video')}</button>
        <button data-tab="takes" title="Take">${icon('clapperboard')}</button>
        <button data-tab="look" title="Tampilan">${icon('palette')}</button>
        <button data-tab="motion" title="Gerak">${icon('gauge')}</button>
        <button data-tab="dev" title="Perangkat">${icon('users')}</button>
      </div>
      <div class="tabpane" id="pane-cam"><div class="cams" id="cams"></div></div>
      <div class="tabpane" id="pane-takes">
        <div class="col-h"><b>Take</b><span class="spacer"></span><button class="ibtn sm" id="csv" title="Ekspor CSV" aria-label="Ekspor CSV">${icon('download')}</button><button class="ibtn sm" id="copy" title="Salin" aria-label="Salin daftar">${icon('copy')}</button></div>
        <div id="takes" class="takelist"></div>
      </div>
      <div class="tabpane" id="pane-look"></div>
      <div class="tabpane" id="pane-motion"></div>
      <div class="tabpane" id="pane-dev"><div id="devs"></div></div>
    </section>
  </main>`;
  ui.bindHeader(app);
  C.keepAwake(true);
  keyboard();
  const $ = s => app.querySelector(s);

  // Tab samping
  const showTab = t => {
    localStorage.setItem('prompter:studioTab', t);
    app.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    app.querySelectorAll('.tabpane').forEach(p => { p.hidden = p.id !== 'pane-' + t; });
  };
  app.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => showTab(b.dataset.tab));
  showTab(tab);

  // Kontrol + pratinjau prompter
  $('#ctl').innerHTML = controlsHTML({ withScript: false });
  bindControls($('#ctl'));
  const tv = mountText($('#pv'), room, { scale: 0.45 });
  onCleanup(() => tv.destroy());
  let raf;
  const tick = () => { tv.tick(room.pos()); raf = requestAnimationFrame(tick); };
  tick(); onCleanup(() => cancelAnimationFrame(raf));

  // Editor: terkirim otomatis setelah berhenti mengetik.
  const ed = $('#ed'), sstat = $('#sstat'), scount = $('#scount');
  let typing = null;
  const count = () => { const w = C.parseScript(ed.value).words; scount.textContent = `${w} kata · ${C.fmtDur(w / room.st.wpm * 60000)} @ ${room.st.wpm} kpm`; };
  const fromRoom = () => { if (typing || document.activeElement === ed) return; const t = room.script?.text ?? ''; if (t !== ed.value) ed.value = t; count(); };
  fromRoom(); onCleanup(room.sub('script', fromRoom)); onCleanup(room.sub('state', count));
  ed.addEventListener('input', () => {
    sstat.textContent = '…'; count();
    clearTimeout(typing);
    typing = setTimeout(async () => { typing = null; await room.setText(ed.value); sstat.innerHTML = icon('check'); }, 600);
  });
  ed.addEventListener('blur', () => setTimeout(fromRoom, 800));
  onCleanup(() => clearTimeout(typing));

  // Impor .txt
  $('#imp').onclick = () => $('#file').click();
  $('#file').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    const t = (await f.text()).slice(0, 60000);
    ed.value = t; await room.setText(t); await room.actions.reset(); count(); e.target.value = '';
  };

  // Pustaka naskah (disimpan di ruangan)
  $('#lib').onclick = () => {
    const w = document.createElement('div');
    w.className = 'modal';
    const draw = () => {
      const lib = (room.script && room.script.library) || {};
      const items = Object.entries(lib).sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
      w.innerHTML = `<div class="sheet"><div class="sheet-h"><button class="ibtn" data-x aria-label="Tutup">${icon('x')}</button><b>Pustaka naskah</b><button class="ibtn primary" data-add title="Simpan naskah sekarang" aria-label="Simpan naskah sekarang">${icon('save')}</button></div>
        <div class="liblist">${items.length ? items.map(([id, it]) => `<div class="libitem"><div><b>${C.esc(it.name)}</b><span class="muted small">${C.parseScript(it.text).words} kata · ${new Date(it.at).toLocaleDateString('id-ID')}</span></div><button class="ibtn sm" data-load="${id}" title="Pakai" aria-label="Pakai">${icon('upload')}</button><button class="ibtn sm" data-del="${id}" title="Hapus" aria-label="Hapus">${icon('trash-2')}</button></div>`).join('') : '<p class="muted small">Kosong</p>'}</div></div>`;
      w.querySelector('[data-x]').onclick = () => w.remove();
      w.querySelector('[data-add]').onclick = async () => {
        const first = (ed.value.trim().split('\n')[0] || 'Naskah').replace(/^\/\/\s*/, '').slice(0, 40);
        const name = prompt('Nama naskah', first); if (!name) return;
        if (items.length >= 30) { alert('Pustaka penuh (30). Hapus salah satu dulu.'); return; }
        await room.sync.update('script', { ['library/' + Date.now().toString(36)]: { name: name.slice(0, 60), text: ed.value.slice(0, 60000), at: room.sync.now() } });
        draw();
      };
      w.querySelectorAll('[data-load]').forEach(b => b.onclick = async () => { const it = lib[b.dataset.load]; ed.value = it.text; await room.setText(it.text); await room.actions.reset(); count(); w.remove(); });
      w.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { if (!confirm('Hapus naskah ini dari pustaka?')) return; await room.sync.update('script', { ['library/' + b.dataset.del]: null }); draw(); });
    };
    document.body.appendChild(w);
    w.addEventListener('click', e => { if (e.target === w) w.remove(); });
    draw();
  };

  // Pengaturan tampilan
  const seg = (key, items, cur, kind = 'opt') => `<div class="seg">${items.map(([v, label]) => `<button data-${kind}="${key}" data-v="${v}" class="${String(cur) === String(v) ? 'on' : ''}">${label}</button>`).join('')}</div>`;
  const tog = (key, on, kind = 'opt') => `<button class="switch ${on ? 'on' : ''}" data-${kind}t="${key}" role="switch" aria-checked="${on}"></button>`;
  const drawLook = () => {
    const o = room.opts, v = room.vw;
    $('#pane-look').innerHTML = `
      <div class="setrow"><span>${icon('type')}Huruf</span>${seg('family', Object.entries(C.FAMILIES).map(([k, f]) => [k, f[1]]), o.family)}</div>
      <div class="setrow"><span>${icon('a-arrow-up')}Ukuran</span><input type="range" min="16" max="160" step="2" value="${v.font}" data-view="font"><b>${v.font}</b></div>
      <div class="setrow"><span>${icon('move-vertical')}Jarak baris</span><input type="range" min="1" max="2" step="0.05" value="${o.lh}" data-num="lh"><b>${o.lh}</b></div>
      <div class="setrow"><span>${icon('crop')}Margin</span><input type="range" min="0" max="25" step="1" value="${o.margin}" data-num="margin"><b>${o.margin}%</b></div>
      <div class="setrow"><span>${icon('palette')}Warna</span><div class="swatches">${Object.entries(C.THEMES).map(([k, [fg, bg, n]]) => `<button data-opt="theme" data-v="${k}" class="sw ${o.theme === k ? 'on' : ''}" style="--fg:${fg};--bg:${bg}" title="${n}" aria-label="${n}">A</button>`).join('')}</div></div>
      <div class="setrow"><span>${icon('flip-horizontal-2')}Cermin</span><button class="switch ${v.mirror ? 'on' : ''}" data-viewt="mirror" role="switch" aria-checked="${v.mirror}"></button></div>
      <div class="setrow"><span>${icon('flip-vertical-2')}Balik vertikal</span>${tog('flipV', o.flipV)}</div>
      <div class="setrow"><span>${icon('ruler')}Garis baca</span><input type="range" min="12" max="70" value="${Math.round(v.line * 100)}" data-view="line"><b>${Math.round(v.line * 100)}%</b></div>
      <div class="setrow"><span>${icon('eye')}Redupkan di luar garis</span>${tog('dim', o.dim)}</div>`;
    bindSettings($('#pane-look'));
  };
  const drawMotion = () => {
    const o = room.opts, s = room.st;
    $('#pane-motion').innerHTML = `
      <div class="setrow"><span>${icon('gauge')}Kecepatan</span><input type="range" min="60" max="260" step="5" value="${s.wpm}" data-wpm><b>${s.wpm}</b></div>
      <div class="setrow"><span>${icon('chevrons-up')}Mulai halus</span>${tog('smooth', o.smooth)}</div>
      <div class="setrow"><span>${icon('square')}Berhenti di akhir</span>${tog('autoStop', o.autoStop)}</div>
      <div class="setrow"><span>${icon('timer')}Hitung mundur</span>${seg('cd', [[0, 'Tanpa'], [3, '3'], [5, '5'], [10, '10']], s.cd, 'state')}</div>
      <p class="muted small">Berhenti di akhir juga menghentikan rekaman. Penanda [JEDA] di naskah menghentikan teks, rekaman tetap jalan.</p>`;
    bindSettings($('#pane-motion'));
  };
  function bindSettings(root) {
    root.querySelectorAll('[data-opt]').forEach(b => b.onclick = () => room.setOpt(b.dataset.opt, b.dataset.v));
    root.querySelectorAll('[data-optt]').forEach(b => b.onclick = () => room.setOpt(b.dataset.optt, !room.opts[b.dataset.optt]));
    root.querySelectorAll('[data-viewt]').forEach(b => b.onclick = () => room.sync.update('view', { [b.dataset.viewt]: !room.vw[b.dataset.viewt] }));
    root.querySelectorAll('[data-state]').forEach(b => b.onclick = () => room.actions.setCountdown(+b.dataset.v));
    root.querySelectorAll('input[type=range]').forEach(r => {
      const out = r.nextElementSibling;
      r.oninput = () => { if (out) out.textContent = r.dataset.view === 'line' ? r.value + '%' : r.dataset.num === 'margin' ? r.value + '%' : r.value; };
      r.onchange = () => {
        if (r.dataset.view === 'font') room.sync.update('view', { font: +r.value });
        else if (r.dataset.view === 'line') room.sync.update('view', { line: +r.value / 100 });
        else if (r.dataset.num) room.setOpt(r.dataset.num, +r.value);
        else if (r.dataset.wpm != null) room.actions.setWpm(+r.value);
      };
    });
  }
  const redrawSettings = () => { if (!app.querySelector('#pane-look input:active, #pane-motion input:active')) { drawLook(); drawMotion(); } };
  redrawSettings();
  ['opts', 'view', 'state'].forEach(k => onCleanup(room.sub(k, () => { if (!document.activeElement || !document.activeElement.matches('input[type=range]')) redrawSettings(); })));

  // Kamera: pratinjau langsung + kontrol jarak jauh
  const cams = $('#cams');
  const viewer = window.RTCPeerConnection ? createViewer(room) : null;
  const tiles = {};
  const tileStatus = (el, id, dev) => {
    const c = dev.cam || {};
    el.querySelector('.cam-name').innerHTML = `${c.rec ? '<b class="tag rec">REC</b>' : ''}<span>${C.esc(dev.name || 'Kamera')}</span><span class="tag">${c.ready ? C.esc(c.fmt || '') : 'mati'}</span>`;
    el.classList.toggle('rec', !!c.rec);
    const ctl = el.querySelector('.cam-ctl');
    const cur = dev.ctl || {};
    const lenses = c.lenses || [];
    ctl.innerHTML = `
      <div class="seg">${['720', '1080', '2160'].map(r => `<button data-cres="${r}" class="${(cur.res || c.res) === r ? 'on' : ''}">${r === '2160' ? '4K' : r + 'p'}</button>`).join('')}</div>
      <div class="seg">${[24, 30, 60].map(f => `<button data-cfps="${f}" class="${+(cur.fps || c.fps) === f ? 'on' : ''}">${f}</button>`).join('')}</div>
      ${lenses.length > 1 ? `<div class="seg">${lenses.map(l => `<button data-clens="${C.esc(l)}" class="${(cur.lens || c.lens) === l ? 'on' : ''}">${C.esc(l)}</button>`).join('')}</div>` : ''}`;
    const send = patch => room.sync.update('devices', { [`${id}/ctl`]: { ...(dev.ctl || {}), ...patch, at: room.sync.now() } });
    ctl.querySelectorAll('[data-cres]').forEach(b => b.onclick = () => send({ res: b.dataset.cres }));
    ctl.querySelectorAll('[data-cfps]').forEach(b => b.onclick = () => send({ fps: +b.dataset.cfps }));
    ctl.querySelectorAll('[data-clens]').forEach(b => b.onclick = () => send({ lens: b.dataset.clens }));
  };
  const syncCams = () => {
    const d = room.devices || {};
    const camIds = Object.keys(d).filter(id => d[id].role === 'camera');
    Object.keys(tiles).forEach(id => { if (!camIds.includes(id)) { viewer && viewer.stop(id); tiles[id].remove(); delete tiles[id]; } });
    camIds.forEach(id => {
      if (tiles[id]) { tileStatus(tiles[id], id, d[id]); return; }
      const el = document.createElement('div');
      el.className = 'camcard';
      el.innerHTML = `<div class="camtile"><video playsinline muted autoplay></video><div class="cam-st">${icon('video')}</div><button class="ibtn sm re" data-re title="Sambung ulang" aria-label="Sambung ulang">${icon('rotate-cw')}</button></div><div class="cam-name"></div><div class="cam-ctl"></div>`;
      cams.appendChild(el);
      tiles[id] = el;
      tileStatus(el, id, d[id]);
      const v = el.querySelector('video'), st = el.querySelector('.cam-st');
      const go = () => {
        if (!viewer) return;
        st.hidden = false;
        viewer.watch(id, s => { v.srcObject = s; st.hidden = true; }, state => { if (state === 'failed') { st.hidden = false; st.innerHTML = `${icon('wifi-off')}`; } });
      };
      el.querySelector('[data-re]').onclick = go;
      setTimeout(go, 300);
    });
    const empty = cams.querySelector('.empty');
    if (!camIds.length && !empty) cams.innerHTML = `<div class="empty">${icon('video')}<span>Belum ada kamera</span></div>`;
    if (camIds.length && empty) empty.remove();
  };
  syncCams(); onCleanup(room.sub('devices', syncCams));
  onCleanup(() => viewer && viewer.stopAll());

  // Take
  const tbox = $('#takes');
  const takeRows = () => Object.values(room.takes || {}).filter(Boolean).sort((a, b) => b.n - a.n);
  const renderTakes = () => {
    const rows = takeRows(), s = room.st;
    const live = s.rec && s.rec.on ? `<div class="take live">${icon('circle-dot')}<span>Take ${s.rec.n}</span></div>` : '';
    tbox.innerHTML = live + (rows.length ? rows.map(t => `<div class="take ${t.good ? 'good' : ''}">
      <button class="star" data-good="${t.n}" aria-label="Tandai bagus">${icon('star')}</button>
      <span class="tn">${t.n}</span><span class="muted small">${C.fmtDur(t.dur)} · ${new Date(t.at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
      <input class="note" data-note="${t.n}" placeholder="Catatan" value="${C.esc(t.note || '')}"></div>`).join('') : (live ? '' : `<div class="empty">${icon('clapperboard')}<span>Belum ada take</span></div>`));
    tbox.querySelectorAll('[data-good]').forEach(b => b.onclick = () => { const n = b.dataset.good; room.sync.update('takes', { [`${n}/good`]: !(room.takes[n] && room.takes[n].good) }); });
    tbox.querySelectorAll('[data-note]').forEach(i => i.onchange = () => room.sync.update('takes', { [`${i.dataset.note}/note`]: i.value.slice(0, 200) }));
  };
  const maybeRender = () => { if (!tbox.contains(document.activeElement)) renderTakes(); };
  renderTakes(); onCleanup(room.sub('takes', maybeRender)); onCleanup(room.sub('state', maybeRender));
  const rowsText = sep => [['Take', 'Durasi', 'Bagus', 'Catatan', 'Waktu'].join(sep), ...takeRows().reverse().map(t => [t.n, C.fmtDur(t.dur), t.good ? 'ya' : '', `"${(t.note || '').replace(/"/g, '""')}"`, new Date(t.at).toLocaleString('id-ID')].join(sep))].join('\n');
  $('#copy').onclick = async () => { try { await navigator.clipboard.writeText(rowsText('\t')); $('#copy').innerHTML = icon('check'); } catch {} };
  $('#csv').onclick = () => {
    const blob = new Blob([rowsText(',')], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `take-${room.code}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  // Perangkat
  const devs = $('#devs');
  const upd = () => { devs.innerHTML = devicesHTML(); };
  upd(); onCleanup(room.sub('devices', upd));

  const keys = e => {
    if (e.target.closest('input,textarea,select')) return;
    if (e.key === 'g' || e.key === 'G') { const t = takeRows()[0]; if (t) room.sync.update('takes', { [`${t.n}/good`]: !t.good }); }
  };
  window.addEventListener('keydown', keys);
  onCleanup(() => window.removeEventListener('keydown', keys));
}
