// Penyimpanan lokal (IndexedDB): take di HP Kamera, take yang diterima Studio, dan LUT.
const DB = 'prompter';
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      const d = r.result;
      ['takes', 'inbox', 'luts'].forEach(n => { if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: 'id' }); });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
const op = async (store, mode, fn) => {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
    t.onerror = () => rej(t.error);
  });
};
const all = async store => {
  const d = await db();
  return new Promise((res, rej) => {
    const r = d.transaction(store).objectStore(store).getAll();
    r.onsuccess = () => res((r.result || []).sort((a, b) => (b.at || 0) - (a.at || 0)));
    r.onerror = () => rej(r.error);
  });
};
export const putTake = t => op('takes', 'readwrite', s => s.put(t));
export const delTake = id => op('takes', 'readwrite', s => s.delete(id));
export const allTakes = () => all('takes');
export const putInbox = t => op('inbox', 'readwrite', s => s.put(t));
export const delInbox = id => op('inbox', 'readwrite', s => s.delete(id));
export const allInbox = () => all('inbox');
export const putLut = l => op('luts', 'readwrite', s => s.put(l));
export const delLut = id => op('luts', 'readwrite', s => s.delete(id));
export const allLuts = () => all('luts');
export async function persist() { try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch {} }
export async function usage() { try { return await navigator.storage.estimate(); } catch { return null; } }
