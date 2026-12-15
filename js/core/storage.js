// Archivos recientes en IndexedDB (todo queda en este navegador).
const DB_NAME = "folio-pdf", STORE = "recents", MAX_RECENTS = 20, MAX_BYTES = 80 * 1024 * 1024;
let dbp;

function db() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out?.result ?? out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

/** Lista sin los bytes (más ligera), ordenada por apertura. */
export async function listRecents() {
  try {
    const all = await tx("readonly", (s) => s.getAll());
    return all.sort((a, b) => b.opened - a.opened)
      .map(({ blob, ...meta }) => ({ ...meta, hasData: !!blob }));
  } catch (e) { console.warn("Recientes no disponibles", e); return []; }
}

export async function getRecent(id) {
  return tx("readonly", (s) => s.get(id));
}

/**
 * Guarda o actualiza una entrada. `bytes` es opcional (sólo si cambian).
 * Identificamos el archivo por nombre + tamaño original para no duplicarlo.
 */
export async function putRecent({ id, name, size, pages, thumb, bytes, handle }) {
  try {
    const prev = id ? await getRecent(id) : null;
    const entry = { ...(prev || {}), id: id || crypto.randomUUID(), name, size, pages, opened: Date.now() };
    if (thumb) entry.thumb = thumb;
    if (handle) entry.handle = handle;
    if (bytes) {
      if (bytes.byteLength <= MAX_BYTES) { entry.blob = new Blob([bytes], { type: "application/pdf" }); entry.size = bytes.byteLength; }
      else delete entry.blob;
    }
    await tx("readwrite", (s) => s.put(entry));
    await prune();
    return entry.id;
  } catch (e) { console.warn("No se pudo guardar en recientes", e); return id; }
}

export async function findRecentByName(name, size) {
  const all = await listRecents();
  return all.find((r) => r.name === name && r.size === size)?.id || null;
}

export async function removeRecent(id) { await tx("readwrite", (s) => s.delete(id)); }
export async function clearRecents() { await tx("readwrite", (s) => s.clear()); }

async function prune() {
  const all = await listRecents();
  for (const r of all.slice(MAX_RECENTS)) await removeRecent(r.id);
}
