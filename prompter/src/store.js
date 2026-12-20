// Penyimpanan take di perangkat (IndexedDB), supaya tidak hilang saat halaman tertutup.
const DB = 'prompter', ST = 'takes';
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST, { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
const tx = async (mode, fn) => {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(ST, mode);
    const out = fn(t.objectStore(ST));
    t.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
    t.onerror = () => rej(t.error);
  });
};
export const putTake = t => tx('readwrite', s => s.put(t));
export const delTake = id => tx('readwrite', s => s.delete(id));
export const allTakes = async () => {
  const d = await db();
  return new Promise((res, rej) => {
    const r = d.transaction(ST).objectStore(ST).getAll();
    r.onsuccess = () => res((r.result || []).sort((a, b) => b.at - a.at));
    r.onerror = () => rej(r.error);
  });
};
export async function persist() { try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch {} }
export async function usage() { try { const e = await navigator.storage.estimate(); return e; } catch { return null; } }
