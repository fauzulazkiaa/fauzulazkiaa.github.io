// Peran Studio (khusus desktop): naskah dan adegan, monitor kamera dengan LUT dan skop,
// kontrol kamera jarak jauh, take yang terkirim dari HP, cek sebelum rekam, tampilan, gerak.
import * as C from './core.js';
import { createViewer } from './rtc.js';
import * as S from './store.js';
import { createMonitor, createScopes, BUILTIN, genLut, parseCube, analyzeFrame } from './monitor.js';

const pref = (k, d) => localStorage.getItem('prompter:studio:' + k) ?? d;
const setPref = (k, v) => localStorage.setItem('prompter:studio:' + k, v);
const gb = n => n >= 1e9 ? `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB` : `${Math.round(n / 1e6)} MB`;
const fmtZ = z => (z < 1 ? z.toFixed(1).replace(/^0/, '') : (Math.abs(z - Math.round(z)) < 0.05 ? String(Math.round(z)) : z.toFixed(1))) + '×';

export function renderStudio(room, ui) {
  const { app, onCleanup, bindControls, devicesHTML, keyboard, icon, mountText, precheck, healthTags, toast } = ui;
  document.body.className = 'is-studio';
  let tab = pref('tab', 'cam');
  let sel = pref('sel', '');
  app.innerHTML = `
  <header class="sbar" id="sbar">
    <div class="sbar-l">
      <button class="chip" data-nav="pilih" aria-label="Ganti peran"><span class="chip-ic r-studio">${icon('monitor')}</span><span>${C.esc(room.code)}</span></button>
      <span class="conn" data-conn></span>
      <div class="modeseg seg" data-modeseg><button data-act="mode-rec">${icon('circle-dot')}Rekam</button><button data-act="mode-practice">${icon('graduation-cap')}Latihan</button></div>
    </div>
    <div class="sbar-c">
      <button class="tbtn sm" data-act="para-prev" aria-label="Paragraf sebelumnya" title="[">${icon('skip-back')}</button>
      <button class="tbtn sm" data-act="back" aria-label="Mundur 5 detik" title="←">${icon('rotate-ccw')}</button>
      <button class="bigbtn sm" data-act="main" aria-label="Rekam atau mulai" title="Spasi"></button>
      <button class="tbtn sm" data-act="fwd" aria-label="Maju 5 detik" title="→">${icon('rotate-cw')}</button>
      <button class="tbtn sm" data-act="para-next" aria-label="Paragraf berikutnya" title="]">${icon('skip-forward')}</button>
      <div class="tc"><span class="tc-take" id="tctake">T—</span><span class="mini" data-out="left"></span></div>
    </div>
    <div class="sbar-r">
      <button class="pillbtn" data-act="text" aria-label="Teks" title="P"></button>
      <button class="pillbtn flub" data-act="flub" aria-label="Tandai salah ucap" title="M">${icon('flag')}Salah</button>
      <button class="pillbtn" data-act="good" aria-label="Take bagus" title="G">${icon('star')}Bagus</button>
      <button class="tbtn sm" data-act="mirror-quick" aria-label="Cermin cepat" title="Cermin">${icon('flip-horizontal-2')}</button>
      <button class="checkpill" id="checkpill" aria-label="Cek sebelum rekam"></button>
    </div>
    <input class="scrub" type="range" data-in="pos" min="0" max="1000" value="0" aria-label="Posisi">
  </header>
  <main class="studio">
    <aside class="pane left">
      <div class="pane-h"><b>${icon('file-text')}Naskah</b><span class="muted small" id="sstat"></span><span class="spacer"></span>
        <button class="ibtn sm" id="imp" title="Impor .txt" aria-label="Impor file teks">${icon('file-up')}</button>
        <button class="ibtn sm" id="lib" title="Pustaka naskah" aria-label="Pustaka naskah">${icon('library')}</button>
        <input type="file" id="file" accept=".txt,text/plain" hidden></div>
      <textarea id="ed" spellcheck="false" placeholder="Tulis naskah…&#10;&#10;# Pembuka&#10;Halo semua…&#10;&#10;# Isi&#10;// catatan arahan&#10;Kalimat berikutnya. [JEDA]"></textarea>
      <div class="pane-f muted small"><span id="scount"></span><span># adegan · // catatan · [JEDA]</span></div>
      <div class="sstats" id="sstats"></div>
      <div class="pane-h"><b>${icon('list-video')}Adegan</b></div>
      <div class="scenelist" id="scenelist"></div>
    </aside>
    <section class="s-center">
      <div class="viewer" id="viewer">
        <video id="vv" playsinline muted autoplay></video>
        <canvas id="vc" hidden></canvas>
        <div class="vgrid" id="vgrid" hidden></div>
        <div class="vempty" id="vempty">${icon('video')}<span>Belum ada kamera</span></div>
        <div class="vlabel" id="vlabel"></div>
        <div class="vtools">
          <select id="lutsel" aria-label="LUT"></select>
          <button class="vt" data-mon="fc" title="False color">${icon('palette')}<span>False color</span></button>
          <button class="vt" data-mon="zebra" title="Zebra">${icon('align-justify')}<span>Zebra</span></button>
          <button class="vt" data-mon="peak" title="Focus peaking">${icon('focus')}<span>Peaking</span></button>
          <button class="vt" data-mon="grid" title="Grid">${icon('grid-3x3')}</button>
          <button class="vt" id="lutimp" title="Impor LUT .cube">${icon('file-up')}<span>LUT</span></button>
          <input type="file" id="lutfile" accept=".cube" hidden>
        </div>
        <span class="vhint">${icon('crosshair')}Klik gambar untuk fokus</span>
        <div class="vwarn" id="vwarn"></div>
      </div>
      <div class="strip" id="strip"></div>
      <div class="scopes">
        <div class="scope"><span>Histogram</span><canvas id="hist" width="320" height="110"></canvas></div>
        <div class="scope"><span>Waveform</span><canvas id="wave" width="320" height="110"></canvas></div>
        <div class="scope pv"><span>Prompter</span><div class="preview" id="pv"></div></div>
      </div>
    </section>
    <aside class="pane right">
      <div class="seg tabs" role="tablist">
        <button data-tab="cam" title="Kamera">${icon('video')}</button>
        <button data-tab="takes" title="Take">${icon('clapperboard')}</button>
        <button data-tab="rec" title="Rekam">${icon('list-checks')}</button>
        <button data-tab="look" title="Tampilan">${icon('type')}</button>
        <button data-tab="motion" title="Gerak">${icon('gauge')}</button>
        <button data-tab="dev" title="Perangkat">${icon('users')}</button>
      </div>
      <div class="tabpane" id="pane-cam"></div>
      <div class="tabpane" id="pane-takes"></div>
      <div class="tabpane" id="pane-rec"></div>
      <div class="tabpane" id="pane-look"></div>
      <div class="tabpane" id="pane-motion"></div>
      <div class="tabpane" id="pane-dev"><div id="devs"></div></div>
    </aside>
  </main>`;
  ui.bindHeader(app);
  C.keepAwake(true);
  keyboard();
  const $ = s => app.querySelector(s);
  bindControls($('#sbar'));

  // ---------- Tab ----------
  const showTab = t => {
    tab = t; setPref('tab', t);
    app.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    app.querySelectorAll('.tabpane').forEach(p => { p.hidden = p.id !== 'pane-' + t; });
  };
  app.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => showTab(b.dataset.tab));
  showTab(tab);

  // ---------- Pratinjau prompter ----------
  const tv = mountText($('#pv'), room, { scale: 0.3 });
  onCleanup(() => tv.destroy());
  let raf;
  const tick = () => {
    tv.tick(room.pos());
    const r = room.st.rec || {};
    $('#tctake').textContent = r.on ? `${r.scene >= 0 ? C.sceneLabel(r.scene) + ' ' : ''}T${r.n}` : `T${(r.n || 0) + 1}`;
    $('#tctake').classList.toggle('rec', !!r.on);
    $('#viewer').classList.toggle('recording', !!r.on);
    raf = requestAnimationFrame(tick);
  };
  tick(); onCleanup(() => cancelAnimationFrame(raf));

  // ---------- Naskah ----------
  const ed = $('#ed'), sstat = $('#sstat'), scount = $('#scount');
  let typing = null;
  const count = () => {
    const st = C.scriptStats(ed.value, room.st.wpm);
    scount.textContent = `${st.words} kata · ${C.fmtDur(st.dur)}`;
    const box = $('#sstats');
    box.innerHTML = `<div class="statrow"><span><b>${st.sentences}</b>kalimat</span><span><b>${st.avg ? st.avg.toFixed(1) : '0'}</b>kata/kalimat</span><span class="${st.longs.length ? 'warnt' : ''}"><b>${st.longs.length}</b>terlalu panjang</span></div>` +
      (st.longs.length ? `<div class="longs">${st.longs.slice(0, 6).map((l, i) => `<button class="longrow" data-long="${i}" title="Pilih kalimat ini di naskah"><span class="lw">${l.words}</span><span class="lt">${C.esc(l.text.length > 90 ? l.text.slice(0, 90) + '…' : l.text)}</span></button>`).join('')}${st.longs.length > 6 ? `<span class="muted small">dan ${st.longs.length - 6} lagi</span>` : ''}<p class="muted small">Lebih dari 22 kata biasanya tidak muat satu napas. Pecah jadi dua kalimat.</p></div>` : '');
    box.querySelectorAll('[data-long]').forEach(b => b.onclick = () => {
      const l = st.longs[+b.dataset.long], words = l.text.split(' ').slice(0, 4);
      const re = new RegExp(words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'));
      const m = re.exec(ed.value); if (!m) return;
      ed.focus(); ed.setSelectionRange(m.index, Math.min(ed.value.length, m.index + l.text.length + 8));
      const lh = parseFloat(getComputedStyle(ed).lineHeight) || 20; ed.scrollTop = Math.max(0, ed.value.slice(0, m.index).split('\n').length * lh - ed.clientHeight / 3);
    });
  };
  const fromRoom = () => { if (typing || document.activeElement === ed) return; const t = room.script?.text ?? ''; if (t !== ed.value) ed.value = t; count(); };
  fromRoom(); onCleanup(room.sub('script', fromRoom)); onCleanup(room.sub('state', count));
  ed.addEventListener('input', () => {
    sstat.textContent = '…'; count();
    clearTimeout(typing);
    typing = setTimeout(async () => { typing = null; await room.setText(ed.value); sstat.innerHTML = icon('check'); }, 600);
  });
  ed.addEventListener('blur', () => setTimeout(fromRoom, 800));
  onCleanup(() => clearTimeout(typing));
  $('#imp').onclick = () => $('#file').click();
  $('#file').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    const t = (await f.text()).slice(0, 60000);
    ed.value = t; await room.setText(t); await room.actions.reset(); count(); e.target.value = '';
  };

  // Adegan
  const drawScenes = () => {
    const sc = room.parsed.scenes, r = room.st.rec || {};
    const cur = typeof r.scene === 'number' ? r.scene : -1;
    const takes = Object.values(room.takes || {}).filter(Boolean);
    $('#scenelist').innerHTML = sc.length ? `<button class="scrow ${cur < 0 ? 'on' : ''}" data-sc="-1"><b>Semua</b><span class="muted small">${takes.length} take</span></button>` + sc.map((x, i) => {
      const tk = takes.filter(t => t.scene === i), good = tk.some(t => t.good);
      return `<button class="scrow ${cur === i ? 'on' : ''}" data-sc="${i}"><span class="scn">${C.sceneLabel(i)}</span><span class="sct"><b>${C.esc(x.title)}</b><span class="muted small">${x.words} kata · ${C.fmtDur(x.words / room.st.wpm * 60000)} · ${tk.length} take</span></span>${good ? icon('star', 'gold') : ''}</button>`;
    }).join('') : `<p class="muted small pad">Awali baris dengan <b>#</b> untuk membagi naskah per adegan, lalu rekam ulang satu adegan saja.</p>`;
    $('#scenelist').querySelectorAll('[data-sc]').forEach(b => b.onclick = () => ui.pickScene(+b.dataset.sc));
  };
  drawScenes(); ['script', 'state', 'takes'].forEach(k => onCleanup(room.sub(k, drawScenes)));

  // Pustaka naskah (disimpan di ruangan)
  $('#lib').onclick = () => {
    const w = document.createElement('div');
    w.className = 'modal';
    const draw = () => {
      const lib = (room.script && room.script.library) || {};
      const items = Object.entries(lib).sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
      w.innerHTML = `<div class="sheet"><div class="sheet-h"><button class="ibtn round" data-x aria-label="Tutup">${icon('x')}</button><b>Pustaka naskah</b><button class="ibtn round primary" data-add title="Simpan naskah sekarang" aria-label="Simpan naskah sekarang">${icon('save')}</button></div>
        <div class="liblist">${items.length ? items.map(([id, it]) => `<div class="libitem"><div><b>${C.esc(it.name)}</b><span class="muted small">${C.parseScript(it.text).words} kata · ${new Date(it.at).toLocaleDateString('id-ID')}</span></div><button class="ibtn sm" data-load="${id}" title="Pakai" aria-label="Pakai">${icon('upload')}</button><button class="ibtn sm" data-del="${id}" title="Hapus" aria-label="Hapus">${icon('trash-2')}</button></div>`).join('') : '<p class="muted small">Kosong</p>'}</div></div>`;
      w.querySelector('[data-x]').onclick = () => w.remove();
      w.querySelector('[data-add]').onclick = async () => {
        const first = (ed.value.trim().split('\n')[0] || 'Naskah').replace(/^(\/\/|#)\s*/, '').slice(0, 40);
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

  // ---------- Kamera: pratinjau, pemilihan, monitor ----------
  const streams = {};
  const strip = $('#strip');
  const tiles = {};
  const vv = $('#vv'), vc = $('#vc');
  let monitor = null, scopes = null;
  const mon = { fc: false, zebra: false, peak: false, grid: pref('grid', '0') === '1' };
  let luts = {};
  let lutKey = pref('lut', '');
  // Take dari HP
  const recv = {};
  let dirHandle = null;
  const onTake = async (camId, meta, blob) => {
    const item = { id: meta.id, name: meta.name, n: meta.n, scene: meta.scene, dur: meta.dur, at: meta.at, by: meta.by, size: blob.size, type: meta.mime, blob, got: Date.now() };
    try { await S.putInbox(item); } catch { memInbox.unshift(item); }
    if (dirHandle) await writeToFolder(item).catch(() => {});
    toast(`Take ${meta.n} dari ${meta.by || 'kamera'} masuk`);
    drawTakes();
  };
  const onProgress = (camId, meta, p) => { if (p == null) delete recv[meta.id]; else recv[meta.id] = { ...meta, p, camId }; drawRecv(); };
  const memInbox = [];
  const viewer = window.RTCPeerConnection ? createViewer(room, { onTake, onProgress }) : null;
  onCleanup(() => viewer && viewer.stopAll());

  const camIds = () => { const d = room.devices || {}; return Object.keys(d).filter(id => d[id].role === 'camera'); };
  function watch(id) {
    if (!viewer) return;
    const tile = tiles[id];
    tile && tile.classList.add('connecting');
    viewer.watch(id, s => { streams[id] = s; const v = tile && tile.querySelector('video'); if (v) v.srcObject = s; tile && tile.classList.remove('connecting', 'failed'); if (id === sel) showSel(); },
      state => { if (state === 'failed' || state === 'disconnected') tile && tile.classList.add('failed'); });
  }
  function showSel() {
    const ids = camIds();
    if (!ids.includes(sel)) { sel = ids[0] || ''; setPref('sel', sel); }
    Object.entries(tiles).forEach(([id, t]) => t.classList.toggle('sel', id === sel));
    $('#vempty').hidden = !!sel;
    const s = streams[sel];
    if (vv.srcObject !== (s || null)) vv.srcObject = s || null;
    const d = (room.devices || {})[sel];
    $('#vlabel').innerHTML = d ? `${d.cam && d.cam.rec ? '<b class="tag rec">REC</b>' : ''}<b>${C.esc(d.name || 'Kamera')}</b><span>${C.esc((d.cam && d.cam.fmt) || '')}${d.cam && d.cam.lens ? ' · ' + C.esc(d.cam.lens) : ''}</span>` : '';
    drawCamPane();
  }
  const syncCams = () => {
    const d = room.devices || {};
    const ids = camIds();
    Object.keys(tiles).forEach(id => { if (!ids.includes(id)) { viewer && viewer.stop(id); tiles[id].remove(); delete tiles[id]; delete streams[id]; } });
    ids.forEach(id => {
      if (!tiles[id]) {
        const el = document.createElement('button');
        el.className = 'stile';
        el.innerHTML = `<video playsinline muted autoplay></video><span class="st-name"></span><span class="st-rec">REC</span><span class="st-off">${icon('video-off')}</span><span class="st-re" title="Sambung ulang">${icon('rotate-cw')}</span>`;
        el.onclick = e => { if (e.target.closest('.st-re')) { watch(id); return; } sel = id; setPref('sel', id); showSel(); };
        strip.appendChild(el);
        tiles[id] = el;
        setTimeout(() => watch(id), 300);
      }
      const x = d[id], c = x.cam || {};
      const t = tiles[id];
      t.querySelector('.st-name').textContent = x.name || 'Kamera';
      t.classList.toggle('rec', !!c.rec);
      t.classList.toggle('disarmed', c.armed === false);
      t.classList.toggle('dead', !c.ready);
    });
    strip.hidden = ids.length < 2;
    showSel();
  };

  // Monitor (WebGL) dan skop
  try { monitor = createMonitor(vc, vv); } catch { monitor = null; }
  scopes = createScopes($('#hist'), $('#wave'), vv);
  onCleanup(() => { monitor && monitor.destroy(); scopes && scopes.destroy(); });
  const applyMon = () => {
    const l = lutKey && luts[lutKey] ? luts[lutKey].lut : null;
    if (monitor) monitor.set({ lut: l, fc: mon.fc, zebra: mon.zebra, peak: mon.peak });
    const on = monitor && monitor.active();
    vc.hidden = !on; vv.classList.toggle('under', !!on);
    $('#vgrid').hidden = !mon.grid;
    app.querySelectorAll('[data-mon]').forEach(b => b.classList.toggle('on', !!mon[b.dataset.mon]));
    if (!monitor) app.querySelectorAll('[data-mon="fc"],[data-mon="zebra"],[data-mon="peak"],#lutsel,#lutimp').forEach(b => { b.disabled = true; b.title = 'Browser ini tidak mendukung WebGL2'; });
  };
  app.querySelectorAll('[data-mon]').forEach(b => b.onclick = () => { const k = b.dataset.mon; mon[k] = !mon[k]; if (k === 'fc' && mon.fc) mon.zebra = false; if (k === 'grid') setPref('grid', mon.grid ? '1' : '0'); applyMon(); });
  async function loadLuts() {
    luts = {};
    Object.entries(BUILTIN).forEach(([k, [name, fn]]) => { luts['b:' + k] = { name, lut: genLut(fn) }; });
    try { (await S.allLuts()).forEach(l => { try { luts['u:' + l.id] = { name: l.name, lut: parseCube(l.text), user: l.id }; } catch {} }); } catch {}
    const sel2 = $('#lutsel');
    sel2.innerHTML = `<option value="">Tanpa LUT</option><optgroup label="Bawaan">${Object.entries(luts).filter(([k]) => k.startsWith('b:')).map(([k, l]) => `<option value="${k}">${C.esc(l.name)}</option>`).join('')}</optgroup>${Object.keys(luts).some(k => k.startsWith('u:')) ? `<optgroup label="Impor">${Object.entries(luts).filter(([k]) => k.startsWith('u:')).map(([k, l]) => `<option value="${k}">${C.esc(l.name)}</option>`).join('')}</optgroup>` : ''}`;
    if (!luts[lutKey]) lutKey = '';
    sel2.value = lutKey;
    applyMon();
  }
  $('#lutsel').onchange = e => { lutKey = e.target.value; setPref('lut', lutKey); applyMon(); };
  $('#lutimp').onclick = () => $('#lutfile').click();
  $('#lutfile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const text = await f.text();
      parseCube(text);
      const id = Date.now().toString(36);
      await S.putLut({ id, name: f.name.replace(/\.cube$/i, '').slice(0, 40), text, at: Date.now() });
      lutKey = 'u:' + id; setPref('lut', lutKey);
      await loadLuts();
      toast('LUT dipasang di monitor');
    } catch (err) { toast(err.message || 'LUT tidak terbaca'); }
  };
  loadLuts();

  // Klik gambar untuk fokus di kamera terpilih.
  $('#viewer').addEventListener('click', e => {
    if (!sel || e.target.closest('.vtools')) return;
    const r = vv.getBoundingClientRect();
    const vw = vv.videoWidth || 16, vh = vv.videoHeight || 9;
    const scale = Math.min(r.width / vw, r.height / vh), dw = vw * scale, dh = vh * scale;
    const x = (e.clientX - r.left - (r.width - dw) / 2) / dw, y = (e.clientY - r.top - (r.height - dh) / 2) / dh;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    send(sel, { poi: { x: +x.toFixed(3), y: +y.toFixed(3), t: Date.now() } });
    const ring = document.createElement('span'); ring.className = 'vring'; ring.style.left = (e.clientX - $('#viewer').getBoundingClientRect().left) + 'px'; ring.style.top = (e.clientY - $('#viewer').getBoundingClientRect().top) + 'px';
    $('#viewer').appendChild(ring); setTimeout(() => ring.remove(), 900);
  });

  // ---------- Inspector kamera ----------
  const send = (id, patch) => { const dev = (room.devices || {})[id] || {}; return room.sync.update('devices', { [`${id}/ctl`]: { ...(dev.ctl || {}), ...patch, at: room.sync.now() } }); };
  const seg = (items, cur, attr) => `<div class="seg">${items.map(([v, l]) => `<button ${attr}="${v}" class="${String(cur) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const slider = (key, [mn, mx, st], val, fmt, autoOn) => `<div class="ctlrow"><div class="ctlhead"><span>${fmt.label}</span>${autoOn != null ? `<button class="mini-sw ${autoOn ? 'on' : ''}" data-auto="${key}">Auto</button>` : ''}<b data-val="${key}">${autoOn ? 'Auto' : fmt.show(val)}</b></div><input type="range" min="${mn}" max="${mx}" step="${st || (mx - mn) / 100}" value="${val}" data-sl="${key}" ${autoOn ? 'disabled' : ''}></div>`;
  let camPaneBusy = false;
  function drawCamPane() {
    if (camPaneBusy) return;
    const box = $('#pane-cam');
    const d = (room.devices || {})[sel];
    if (!d) { box.innerHTML = `<div class="empty">${icon('video')}<span>Belum ada kamera</span><small class="muted">Buka peran Kamera di HP dengan kode ${C.esc(room.code)}</small></div>`; return; }
    const c = d.cam || {}, cap = c.caps || {}, cur = d.ctl || {}, now = c.cur || {};
    const zoomV = c.zoomNow || 1;
    const lacks = [];
    if (!cap.iso) lacks.push('ISO'); if (!cap.et) lacks.push('shutter'); if (!cap.focus) lacks.push('fokus manual'); if (!cap.wbk) lacks.push('white balance manual');
    box.innerHTML = `
      <div class="insp-h">${icon('video')}<b>${C.esc(d.name || 'Kamera')}</b><span class="spacer"></span><span class="muted small">${C.esc(c.fmt || '')}</span></div>
      <div class="dtags">${healthTags(c)}</div>
      <div class="group">
        <div class="setrow"><span>${icon('circle-dot')}Ikut merekam</span><button class="switch ${c.armed !== false ? 'on' : ''}" data-arm role="switch" aria-checked="${c.armed !== false}"></button></div>
        <div class="setrow"><span>${icon('switch-camera')}Kamera</span>${seg([['environment', 'Belakang'], ['user', 'Depan']], c.facing || 'environment', 'data-facing')}</div>
        <div class="setrow"><span>${icon('aperture')}Resolusi</span>${seg([['720', '720p'], ['1080', '1080p'], ['2160', '4K']], c.res || cur.res, 'data-res')}</div>
        <div class="setrow"><span>${icon('gauge')}FPS</span>${seg([[24, '24'], [30, '30'], [60, '60']], c.fps || cur.fps, 'data-fps')}</div>
      </div>
      ${cap.zoom ? `<div class="group"><div class="ctlrow"><div class="ctlhead"><span>${icon('zoom-in')}Zoom</span><b data-val="zoom">${fmtZ(zoomV)}</b></div>
        <div class="zps">${(cap.presets || []).map(z => `<button class="zp ${Math.abs(zoomV - z) < 0.05 ? 'on' : ''}" data-zoom="${z}">${fmtZ(z)}</button>`).join('')}</div>
        <input type="range" min="0" max="1000" value="${Math.round(1000 * Math.log(zoomV / cap.zoom[0]) / Math.log(cap.zoom[1] / cap.zoom[0]))}" data-zsl></div></div>` : ''}
      <div class="group">
        ${cap.ec ? slider('ec', cap.ec, now.ec ?? 0, { label: `${icon('sun')}Eksposur`, show: v => (v > 0 ? '+' : '') + (+v).toFixed(1) }) : ''}
        ${cap.iso ? slider('iso', cap.iso, typeof now.iso === 'number' ? now.iso : Math.round(cap.iso[0] * 2), { label: `${icon('sun-dim')}ISO`, show: v => Math.round(v) }, now.iso == null || now.iso === 'auto') : ''}
        ${cap.et ? slider('et', cap.et, typeof now.et === 'number' ? now.et : cap.et[0] * 10, { label: `${icon('timer')}Shutter`, show: v => `1/${Math.max(1, Math.round(10000 / v))}` }, now.et == null || now.et === 'auto') : ''}
        ${cap.focus ? slider('focus', cap.focus, typeof now.focus === 'number' ? now.focus : cap.focus[0], { label: `${icon('focus')}Fokus`, show: v => (+v).toFixed(2) }, now.focus == null || now.focus === 'auto') : ''}
        ${cap.wbk ? slider('wbk', cap.wbk, now.wbk && now.wbk !== 'auto' ? +now.wbk : 5600, { label: `${icon('thermometer')}White balance`, show: v => Math.round(v) + 'K' }, !now.wbk || now.wbk === 'auto') : ''}
        ${cap.torch ? `<div class="setrow"><span>${icon('flashlight')}Senter</span><button class="switch ${now.torch ? 'on' : ''}" data-torch role="switch"></button></div>` : ''}
        <div class="setrow"><span>${icon('crosshair')}Fokus titik</span><span class="muted small">Klik gambar di monitor</span></div>
      </div>
      <p class="muted small pad">${lacks.length ? `Browser di HP ini tidak membuka ${lacks.join(', ')}. ` : ''}Bukaan lensa HP tetap dan tidak bisa diatur.</p>`;
    box.querySelector('[data-arm]').onclick = () => send(sel, { arm: c.armed === false });
    box.querySelectorAll('[data-facing]').forEach(b => b.onclick = () => send(sel, { facing: b.dataset.facing }));
    box.querySelectorAll('[data-res]').forEach(b => b.onclick = () => send(sel, { res: b.dataset.res }));
    box.querySelectorAll('[data-fps]').forEach(b => b.onclick = () => send(sel, { fps: +b.dataset.fps }));
    box.querySelectorAll('[data-zoom]').forEach(b => b.onclick = () => send(sel, { zoom: +b.dataset.zoom }));
    const zs = box.querySelector('[data-zsl]');
    if (zs) {
      const zv = () => cap.zoom[0] * Math.pow(cap.zoom[1] / cap.zoom[0], zs.value / 1000);
      zs.oninput = () => { camPaneBusy = true; box.querySelector('[data-val="zoom"]').textContent = fmtZ(zv()); };
      zs.onchange = () => { camPaneBusy = false; send(sel, { zoom: +zv().toFixed(2) }); };
    }
    box.querySelectorAll('[data-sl]').forEach(r => {
      const k = r.dataset.sl;
      r.oninput = () => { camPaneBusy = true; const b = box.querySelector(`[data-val="${k}"]`); if (b) b.textContent = k === 'ec' ? ((r.value > 0 ? '+' : '') + (+r.value).toFixed(1)) : k === 'et' ? `1/${Math.max(1, Math.round(10000 / r.value))}` : k === 'wbk' ? Math.round(r.value) + 'K' : k === 'focus' ? (+r.value).toFixed(2) : Math.round(r.value); };
      r.onchange = () => {
        camPaneBusy = false;
        const patch = { [k]: +r.value };
        if (k === 'iso' || k === 'et') { patch.iso = k === 'iso' ? +r.value : (now.iso ?? 'auto'); patch.et = k === 'et' ? +r.value : (now.et ?? 'auto'); }
        send(sel, patch);
      };
    });
    box.querySelectorAll('[data-auto]').forEach(b => b.onclick = () => {
      const k = b.dataset.auto, isAuto = b.classList.contains('on');
      const inp = box.querySelector(`[data-sl="${k}"]`);
      const val = isAuto ? +inp.value : 'auto';
      const patch = { [k]: val };
      if (k === 'iso' || k === 'et') { patch.iso = k === 'iso' ? val : (now.iso ?? 'auto'); patch.et = k === 'et' ? val : (now.et ?? 'auto'); }
      send(sel, patch);
    });
    const tb = box.querySelector('[data-torch]'); if (tb) tb.onclick = () => send(sel, { torch: !now.torch });
  }
  syncCams(); onCleanup(room.sub('devices', syncCams));
  // ---------- Cek wajah: gelap, terlalu terang, kurang tajam ----------
  room.vision = {};
  const vstate = {};
  async function visionTick() {
    const ids = camIds();
    const out = {};
    for (const id of ids) {
      const d = (room.devices || {})[id] || {};
      if (!d.cam || !d.cam.ready) continue;
      const v = id === sel ? vv : tiles[id] && tiles[id].querySelector('video');
      let r = null;
      try { r = await analyzeFrame(v); } catch {}
      if (!r) continue;
      const st = vstate[id] = vstate[id] || { dark: 0, bright: 0, soft: 0, peak: [] };
      const now = Date.now();
      st.peak = st.peak.filter(p => now - p.t < 120000); st.peak.push({ t: now, v: r.sharp });
      const peak = Math.max(...st.peak.map(p => p.v));
      const isDark = r.mean < 70, isBright = r.clip > 0.2;
      const isSoft = r.contrast > 8 && (r.sharp < 0.004 || (peak > 0.012 && r.sharp < peak * 0.35));
      st.dark = isDark ? st.dark + 1 : 0; st.bright = isBright ? st.bright + 1 : 0; st.soft = isSoft ? st.soft + 1 : 0;
      const w = [];
      if (st.dark >= 3) w.push(['sun-dim', 'Wajah terlalu gelap']);
      if (st.bright >= 3) w.push(['sun', 'Wajah terlalu terang']);
      if (st.soft >= 3) w.push(['focus', 'Wajah kurang tajam, coba ketuk untuk fokus']);
      if (w.length) out[id] = w;
    }
    const before = JSON.stringify(room.vision);
    room.vision = out;
    if (JSON.stringify(out) !== before) room.emit('vision');
    const vw = $('#vwarn');
    if (vw) vw.innerHTML = (out[sel] || []).map(([ic, t]) => `<span class="vw">${icon(ic)}${C.esc(t)}</span>`).join('');
  }
  const visT = setInterval(() => { visionTick().catch(() => {}); }, 1000);
  onCleanup(() => { clearInterval(visT); room.vision = {}; });
  // Gambar ulang inspector saat data kamera berubah (tidak saat slider sedang digeser).
  onCleanup(room.sub('devices', () => { if (!camPaneBusy) drawCamPane(); }));

  // ---------- Take ----------
  async function writeToFolder(item) {
    const fh = await dirHandle.getFileHandle(item.name, { create: true });
    const w = await fh.createWritable(); await w.write(item.blob); await w.close();
    item.saved = true; try { await S.putInbox(item); } catch {}
  }
  const getInbox = async () => { let a = []; try { a = await S.allInbox(); } catch {} return [...memInbox, ...a]; };
  function drawRecv() {
    const box = $('#recv'); if (!box) return;
    const items = Object.values(recv);
    box.innerHTML = items.map(x => `<div class="recvrow">${icon('download')}<span>${C.esc(x.by || 'Kamera')} · T${x.n}</span><span class="bar"><i style="width:${Math.round(x.p * 100)}%"></i></span><b>${Math.round(x.p * 100)}%</b></div>`).join('');
  }
  let takesBusy = false;
  async function drawTakes() {
    if (takesBusy) return;
    const box = $('#pane-takes');
    if (box.contains(document.activeElement) && document.activeElement.matches('input')) return;
    const meta = Object.values(room.takes || {}).filter(Boolean).sort((a, b) => b.n - a.n);
    const inbox = await getInbox();
    const s = room.st;
    const live = s.rec && s.rec.on ? `<div class="take live">${icon('circle-dot')}<span>${s.rec.scene >= 0 ? C.sceneLabel(s.rec.scene) + ' · ' : ''}Take ${s.rec.n} sedang direkam</span></div>` : '';
    const fsOK = 'showDirectoryPicker' in window;
    box.innerHTML = `
      <div class="pane-h"><b>${icon('clapperboard')}Take</b><span class="spacer"></span>
        ${fsOK ? `<button class="pillbtn ${dirHandle ? 'on' : ''}" id="pickdir" title="Simpan otomatis ke folder">${icon('folder-down')}${dirHandle ? C.esc(dirHandle.name).slice(0, 14) : 'Folder'}</button>` : ''}
        <button class="ibtn sm" id="csv" title="Ekspor CSV" aria-label="Ekspor CSV">${icon('file-spreadsheet')}</button></div>
      <div id="recv"></div>
      ${live}
      <div class="takelist">${meta.length ? meta.map(t => {
        const files = inbox.filter(f => f.n === t.n);
        return `<div class="take ${t.good ? 'good' : ''}">
          <button class="star" data-good="${t.n}" aria-label="Tandai bagus">${icon('star')}</button>
          <div class="tk"><b>${t.scene >= 0 ? C.sceneLabel(t.scene) + ' · ' : ''}Take ${t.n}</b><span class="muted small">${C.fmtDur(t.dur)} · ${new Date(t.at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}${t.sent ? ' · terkirim' : ''}</span>${marksOf(t).length ? `<span class="marks">${marksOf(t).map(ms => `<span class="mark" title="Salah ucap">${icon('flag')}${C.fmtDur(ms)}</span>`).join('')}</span>` : ''}</div>
          <div class="tkf">${files.map(f => `<button class="fbtn" data-play="${C.esc(f.id)}" title="Putar ${C.esc(f.name)}">${icon('play')}${C.esc((f.by || '').slice(0, 10))}</button><button class="ibtn sm" data-dl="${C.esc(f.id)}" title="Unduh">${icon('download')}</button>`).join('')}</div>
          <input class="note" data-note="${t.n}" placeholder="Catatan" value="${C.esc(t.note || '')}"></div>`;
      }).join('') : (live ? '' : `<div class="empty">${icon('clapperboard')}<span>Belum ada take</span></div>`)}</div>
      ${inbox.length ? `<p class="muted small pad">${inbox.length} file di Mac ini · ${gb(inbox.reduce((a, f) => a + (f.size || 0), 0))} <button class="linkbtn" id="clearinbox">Hapus semua</button></p>` : ''}`;
    drawRecv();
    box.querySelectorAll('[data-good]').forEach(b => b.onclick = () => ui.markGood(+b.dataset.good));
    box.querySelectorAll('[data-note]').forEach(i => i.onchange = () => room.sync.update('takes', { [`${i.dataset.note}/note`]: i.value.slice(0, 200) }));
    box.querySelectorAll('[data-dl]').forEach(b => b.onclick = () => { const f = inbox.find(x => x.id === b.dataset.dl); if (!f) return; const a = document.createElement('a'); a.href = URL.createObjectURL(f.blob); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); });
    box.querySelectorAll('[data-play]').forEach(b => b.onclick = () => { const f = inbox.find(x => x.id === b.dataset.play); if (f) playFile(f); });
    const pd = box.querySelector('#pickdir');
    if (pd) pd.onclick = async () => {
      try {
        dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
        for (const f of inbox.filter(x => !x.saved)) await writeToFolder(f).catch(() => {});
        toast('Take baru tersimpan otomatis ke folder ini'); drawTakes();
      } catch {}
    };
    const ci = box.querySelector('#clearinbox');
    if (ci) ci.onclick = async () => { if (!confirm('Hapus semua file take dari Mac ini? File di HP tetap ada.')) return; for (const f of inbox) await S.delInbox(f.id).catch(() => {}); memInbox.length = 0; drawTakes(); };
    box.querySelector('#csv').onclick = () => {
      const rows = [['Adegan', 'Take', 'Durasi', 'Bagus', 'Salah di', 'Catatan', 'Waktu'].join(','), ...meta.slice().reverse().map(t => [t.scene >= 0 ? C.sceneLabel(t.scene) : '', t.n, C.fmtDur(t.dur), t.good ? 'ya' : '', `"${marksOf(t).map(C.fmtDur).join(' ')}"`, `"${(t.note || '').replace(/"/g, '""')}"`, new Date(t.at).toLocaleString('id-ID')].join(','))].join('\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows], { type: 'text/csv' })); a.download = `take-${room.code}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    };
  }
  function marksOf(t) { return Object.values((t && t.marks) || {}).filter(x => typeof x === 'number').sort((a, b) => a - b); }
  function playFile(f) {
    const u = URL.createObjectURL(f.blob);
    const w = document.createElement('div');
    w.className = 'modal player';
    w.innerHTML = `<div class="playwrap"><video src="${u}" controls playsinline autoplay></video><button class="ibtn glass round" data-x aria-label="Tutup">${icon('x')}</button></div>`;
    document.body.appendChild(w);
    const close = () => { w.querySelector('video').pause(); w.remove(); URL.revokeObjectURL(u); };
    w.querySelector('[data-x]').onclick = close;
    w.addEventListener('click', e => { if (e.target === w) close(); });
  }
  drawTakes(); onCleanup(room.sub('takes', drawTakes)); onCleanup(room.sub('state', () => { const r = room.st.rec || {}; if (r.on !== takesBusy) drawTakes(); }));

  // ---------- Rekam: cek dan opsi ----------
  const tog = (key, on) => `<button class="switch ${on ? 'on' : ''}" data-optt="${key}" role="switch" aria-checked="${on}"></button>`;
  function drawRec() {
    const list = precheck(), o = room.opts;
    const cams = camIds().map(id => room.devices[id]);
    $('#pane-rec').innerHTML = `
      <div class="pane-h"><b>${icon('list-checks')}Cek sebelum rekam</b></div>
      ${cams.length ? `<ul class="checklist ${list.length ? '' : 'ok'}">${list.length ? list.map(([n, ic, t]) => `<li class="warn">${icon(ic)}<span><b>${C.esc(n)}</b>${C.esc(t)}</span></li>`).join('') : `<li>${icon('circle-check')}<span><b>Semua siap</b>${cams.length} kamera</span></li>`}</ul>
        ${cams.map(c => `<div class="camhealth"><span class="sq-ic sm r-camera">${icon('video')}</span><b>${C.esc(c.name || 'Kamera')}</b><span class="dtags">${healthTags(c.cam)}</span></div>`).join('')}` : `<div class="empty">${icon('video')}<span>Belum ada kamera</span></div>`}
      <div class="group">
        <div class="setrow"><span>${icon('mic')}Wajib mikrofon eksternal</span>${tog('needExtMic', o.needExtMic)}</div>
        <div class="setrow"><span>${icon('audio-lines')}Bunyi clap di awal take</span>${tog('clap', o.clap)}</div>
        <div class="setrow"><span>${icon('send')}Kirim take ke Mac otomatis</span>${tog('autoSend', o.autoSend)}</div>
      </div>
      <p class="muted small pad">Wajah dicek tiap detik dari gambar pratinjau: terlalu gelap, terlalu terang, atau kurang tajam. Clap berbunyi dari Studio sekitar 1 detik setelah rekam mulai. Sisa baterai hanya terbaca di Chrome Android, iPhone tidak memberikannya ke browser.</p>`;
    $('#pane-rec').querySelectorAll('[data-optt]').forEach(b => b.onclick = () => room.setOpt(b.dataset.optt, !room.opts[b.dataset.optt]));
    const cp = $('#checkpill');
    cp.className = 'checkpill ' + (list.length ? 'warn' : 'ok');
    cp.innerHTML = list.length ? `${icon('triangle-alert')}${list.length}` : `${icon('circle-check')}Siap`;
    cp.hidden = !cams.length;
  }
  $('#checkpill').onclick = () => showTab('rec');
  drawRec(); ['devices', 'opts', 'vision'].forEach(k => onCleanup(room.sub(k, drawRec)));

  // ---------- Tampilan dan gerak ----------
  const segO = (key, items, cur, kind = 'opt') => `<div class="seg">${items.map(([v, label]) => `<button data-${kind}="${key}" data-v="${v}" class="${String(cur) === String(v) ? 'on' : ''}">${label}</button>`).join('')}</div>`;
  const drawLook = () => {
    const o = room.opts, v = room.vw;
    $('#pane-look').innerHTML = `
      <div class="pane-h"><b>${icon('type')}Tampilan teks</b></div>
      <div class="group">
        <div class="setrow"><span>${icon('type')}Huruf</span>${segO('family', Object.entries(C.FAMILIES).map(([k, f]) => [k, f[1]]), o.family)}</div>
        <div class="setrow"><span>${icon('a-arrow-up')}Ukuran</span><input type="range" min="16" max="160" step="2" value="${v.font}" data-view="font"><b>${v.font}</b></div>
        <div class="setrow"><span>${icon('move-vertical')}Jarak baris</span><input type="range" min="1" max="2" step="0.05" value="${o.lh}" data-num="lh"><b>${o.lh}</b></div>
        <div class="setrow"><span>${icon('crop')}Margin</span><input type="range" min="0" max="25" step="1" value="${o.margin}" data-num="margin"><b>${o.margin}%</b></div>
        <div class="setrow"><span>${icon('palette')}Warna</span><div class="swatches">${Object.entries(C.THEMES).map(([k, [fg, bg, n]]) => `<button data-opt="theme" data-v="${k}" class="sw ${o.theme === k ? 'on' : ''}" style="--fg:${fg};--bg:${bg}" title="${n}" aria-label="${n}">A</button>`).join('')}</div></div>
      </div>
      <div class="group">
        <div class="setrow"><span>${icon('flip-horizontal-2')}Cermin</span><button class="switch ${v.mirror ? 'on' : ''}" data-viewt="mirror" role="switch" aria-checked="${v.mirror}"></button></div>
        <div class="setrow"><span>${icon('flip-vertical-2')}Balik vertikal</span>${tog('flipV', o.flipV)}</div>
        <div class="setrow"><span>${icon('ruler')}Garis baca</span><input type="range" min="12" max="70" value="${Math.round(v.line * 100)}" data-view="line"><b>${Math.round(v.line * 100)}%</b></div>
        <div class="setrow"><span>${icon('eye')}Redupkan di luar garis</span>${tog('dim', o.dim)}</div>
      </div>`;
    bindSettings($('#pane-look'));
  };
  const drawMotion = () => {
    const o = room.opts, s = room.st;
    $('#pane-motion').innerHTML = `
      <div class="pane-h"><b>${icon('gauge')}Gerak</b></div>
      <div class="group">
        <div class="setrow"><span>${icon('gauge')}Kecepatan</span><input type="range" min="60" max="260" step="5" value="${s.wpm}" data-wpm><b>${s.wpm}</b></div>
        <div class="setrow"><span>${icon('chevrons-up')}Mulai halus</span>${tog('smooth', o.smooth)}</div>
        <div class="setrow"><span>${icon('square')}Berhenti di akhir</span>${tog('autoStop', o.autoStop)}</div>
        <div class="setrow"><span>${icon('timer')}Hitung mundur</span>${segO('cd', [[0, 'Tanpa'], [3, '3'], [5, '5'], [10, '10']], s.cd, 'state')}</div>
        <div class="setrow"><span>${icon('wind')}Jeda napas saat rekam</span>${segO('breath', [[0, 'Tanpa'], [2, '2 dtk'], [3, '3 dtk'], [5, '5 dtk']], o.breath == null ? 3 : o.breath)}</div>
        <div class="setrow"><span>${icon('link')}Tombol utama ikut merekam</span><button class="switch ${localStorage.getItem('prompter:linkRec') !== '0' ? 'on' : ''}" data-act="link" role="switch"></button></div>
      </div>
      <p class="muted small pad">Jeda napas memberi hening sebentar setelah hitung mundur, sebelum teks bergerak, supaya awal take bersih untuk dipotong. Penanda [JEDA] menghentikan teks, rekaman tetap jalan. Saat satu adegan dipilih, teks dan rekaman berhenti di akhir adegan itu.</p>
      <div class="pane-h"><b>${icon('keyboard')}Tombol keyboard</b></div>
      <div class="keys"><span><kbd>Spasi</kbd>Rekam</span><span><kbd>P</kbd>Teks</span><span><kbd>↑↓</kbd>Kecepatan</span><span><kbd>←→</kbd>5 detik</span><span><kbd>[ ]</kbd>Paragraf</span><span><kbd>G</kbd>Take bagus</span><span><kbd>L</kbd>Latihan</span><span><kbd>M</kbd>Salah ucap</span></div>`;
    bindSettings($('#pane-motion'));
    const lk = $('#pane-motion').querySelector('[data-act="link"]');
    if (lk) lk.onclick = () => { ui.doAct('link'); drawMotion(); };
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
  const redrawSettings = () => { if (!document.activeElement || !document.activeElement.matches('input[type=range]')) { drawLook(); drawMotion(); } };
  redrawSettings();
  ['opts', 'view', 'state'].forEach(k => onCleanup(room.sub(k, redrawSettings)));

  // ---------- Perangkat ----------
  const devs = $('#devs');
  const upd = () => { devs.innerHTML = `<div class="pane-h"><b>${icon('users')}Perangkat</b></div>` + devicesHTML(); };
  upd(); onCleanup(room.sub('devices', upd));
}
