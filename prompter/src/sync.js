// Lapisan sinkron: Firebase Realtime Database, atau mode uji lokal (antar-tab di satu perangkat).
import { initializeApp } from 'firebase/app';
import {
  getDatabase, ref, onValue, update, set, remove, push, onDisconnect,
  serverTimestamp, query, limitToLast, onChildAdded
} from 'firebase/database';

const KEYS = ['state', 'view', 'script', 'devices', 'takes'];

export function createSync(code, cfg) {
  return cfg && cfg.databaseURL ? firebaseSync(code, cfg) : localSync(code);
}

function report(key, e) {
  console.error('sync', key, e);
  window.dispatchEvent(new CustomEvent('prompter-error', { detail: `${key}: ${(e && (e.code || e.message)) || e}` }));
}

function firebaseSync(code, cfg) {
  const app = initializeApp(cfg);
  const db = getDatabase(app);
  const root = `rooms/${code}`;
  let offset = 0;
  const unsubs = [];
  unsubs.push(onValue(ref(db, '.info/serverTimeOffset'), s => { offset = s.val() || 0; }));
  let me = null, meInfo = null;
  const connCbs = [];
  unsubs.push(onValue(ref(db, '.info/connected'), s => {
    const ok = !!s.val();
    connCbs.forEach(cb => cb(ok));
    if (ok && me) {
      onDisconnect(me).remove();
      set(me, { ...meInfo, seen: serverTimestamp() });
    }
  }));
  let beat = null;
  return {
    mode: 'firebase',
    now: () => Date.now() + offset,
    on(key, cb) {
      const u = onValue(ref(db, `${root}/${key}`), s => cb(s.val()));
      unsubs.push(u);
      return u;
    },
    onConnection(cb) { connCbs.push(cb); },
    update(key, partial) { try { return update(ref(db, `${root}/${key}`), JSON.parse(JSON.stringify(partial))).catch(e => report(key, e)); } catch (e) { report(key, e); return Promise.resolve(); } },
    set(key, val) { return set(ref(db, `${root}/${key}`), val).catch(e => report(key, e)); },
    // Pesan sekali-kirim (untuk pratinjau kamera). Hanya pesan baru yang diteruskan.
    send(channel, msg) {
      return push(ref(db, `${root}/msgs/${channel}`), { ...msg, at: serverTimestamp() });
    },
    listen(channel, cb) {
      const since = Date.now() + offset - 5000;
      const q = query(ref(db, `${root}/msgs/${channel}`), limitToLast(20));
      const u = onChildAdded(q, s => {
        const v = s.val();
        if (v && (v.at || 0) >= since) cb(v);
      });
      unsubs.push(u);
      return u;
    },
    clear(channel) { return remove(ref(db, `${root}/msgs/${channel}`)); },
    presence(id, info) {
      me = ref(db, `${root}/devices/${id}`);
      meInfo = info;
      onDisconnect(me).remove();
      set(me, { ...info, seen: serverTimestamp() });
      clearInterval(beat);
      beat = setInterval(() => update(me, { seen: serverTimestamp() }), 30000);
      return next => { next = JSON.parse(JSON.stringify(next)); meInfo = { ...meInfo, ...next }; update(me, { ...next, seen: serverTimestamp() }); };
    },
    close() {
      clearInterval(beat);
      if (me) remove(me);
      unsubs.forEach(u => u());
    }
  };
}

function localSync(code) {
  const ch = new BroadcastChannel('prompter:' + code);
  const k = key => `prompter:${code}:${key}`;
  const read = key => { try { return JSON.parse(localStorage.getItem(k(key))); } catch { return null; } };
  const subs = {};
  const msgSubs = {};
  const emit = key => (subs[key] || []).forEach(cb => cb(read(key)));
  ch.onmessage = e => {
    const d = e.data || {};
    if (d.type === 'key') emit(d.key);
    if (d.type === 'msg') (msgSubs[d.channel] || []).forEach(cb => cb(d.msg));
  };
  const write = (key, val) => {
    localStorage.setItem(k(key), JSON.stringify(val));
    ch.postMessage({ type: 'key', key });
    emit(key);
  };
  let beat = null, meId = null, meInfo = null;
  const beatFn = () => {
    const d = read('devices') || {};
    const now = Date.now();
    for (const id in d) if (now - (d[id].seen || 0) > 8000) delete d[id];
    if (meId) d[meId] = { ...meInfo, seen: now };
    write('devices', d);
  };
  return {
    mode: 'local',
    now: () => Date.now(),
    on(key, cb) {
      (subs[key] = subs[key] || []).push(cb);
      setTimeout(() => cb(read(key)), 0);
      return () => { subs[key] = subs[key].filter(x => x !== cb); };
    },
    onConnection(cb) { setTimeout(() => cb(true), 0); },
    update(key, partial) {
      const obj = { ...(read(key) || {}) };
      for (const [path, val] of Object.entries(partial)) {
        const parts = path.split('/');
        let o = obj;
        for (let i = 0; i < parts.length - 1; i++) { o[parts[i]] = { ...(o[parts[i]] || {}) }; o = o[parts[i]]; }
        o[parts[parts.length - 1]] = val;
      }
      write(key, obj);
      return Promise.resolve();
    },
    set(key, val) { write(key, val); return Promise.resolve(); },
    send(channel, msg) { ch.postMessage({ type: 'msg', channel, msg: { ...msg, at: Date.now() } }); return Promise.resolve(); },
    listen(channel, cb) { (msgSubs[channel] = msgSubs[channel] || []).push(cb); },
    clear() { return Promise.resolve(); },
    presence(id, info) {
      meId = id; meInfo = info;
      clearInterval(beat);
      beatFn();
      beat = setInterval(beatFn, 2500);
      return next => { meInfo = { ...meInfo, ...next }; beatFn(); };
    },
    close() {
      clearInterval(beat);
      if (meId) { const d = read('devices') || {}; delete d[meId]; write('devices', d); }
      ch.close();
    }
  };
}

export { KEYS };
