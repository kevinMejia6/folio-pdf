// Recuperación local de pestañas por sesión del navegador. No modifica el PDF original.
import { app } from "../core/state.js";
import { openDocument, activate } from "./workspace.js";
import { toast } from "./dom.js";
const KEY = "folio.workspace.v1";
let dbPromise, session, restoring = false, failed = false;
try { session = sessionStorage.getItem(KEY); if (!session) { session = crypto.randomUUID(); sessionStorage.setItem(KEY, session); } } catch {}
function db() {
  return dbPromise ||= new Promise((resolve, reject) => {
    const request = indexedDB.open("folio-workspace", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function transaction(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction("drafts", mode), r = fn(t.objectStore("drafts"));
    t.oncomplete = () => resolve(r.result);
    t.onabort = t.onerror = () => reject(t.error || new Error("Almacenamiento no disponible"));
  });
}
const key = id => session + ":" + id;
function manifest() {
  if (!session || restoring) return;
  try { sessionStorage.setItem(KEY + ".tabs", JSON.stringify({ ids: app.tabs.map(t => t.id), active: app.active?.id || null })); } catch {}
}
function warn(error) {
  console.warn("Recuperación de sesión", error);
  if (!failed) { failed = true; toast("No se pudo guardar la sesión local. Descarga el PDF antes de recargar.", { type: "error", timeout: 6000 }); }
}
function persist(tab) {
  if (!session || restoring || !app.tabs.includes(tab)) return;
  try {
    const draft = { name: tab.name, bytes: tab.baseBytes.slice(), annots: structuredClone(tab.annots),
      forms: structuredClone(tab.pdf.annotationStorage.getAll() || {}), annotsDirty: tab.annotsDirty, formsDirty: tab.formsDirty,
      recentId: tab.recentId, serverFile: tab.serverFile || null, serverMtime: tab.serverMtime ?? null,
      view: { page: tab.page, scale: tab.viewer.currentScaleValue || "auto", rotation: tab.rotation } };
    transaction("readwrite", s => s.put(draft, key(tab.id))).catch(warn);
  } catch (e) { warn(e); }
}
export function initSession() {
  app.bus.on("tab-created", tab => {
    for (const event of ["dirty", "ready", "content", "page", "scale", "rotation"]) tab.events.on(event, () => persist(tab));
    persist(tab);
  });
  app.bus.on("tab-updated", tab => persist(tab));
  app.bus.on("active", manifest);
  app.bus.on("tab-closed", tab => {
    manifest();
    if (session && !restoring) transaction("readwrite", s => s.delete(key(tab.id))).catch(warn);
  });
  addEventListener("pagehide", () => { manifest(); });
}
export async function restoreSession() {
  if (!session) return;
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(KEY + ".tabs") || "null"); } catch { return; }
  if (!saved?.ids?.length) return;
  restoring = true;
  const restored = new Map();
  try {
    for (const id of saved.ids) {
      try {
        const draft = await transaction("readonly", s => s.get(key(id)));
        if (!draft?.bytes) continue;
        const tab = await openDocument({
          name: draft.name, bytes: draft.bytes, recentId: draft.recentId,
          serverFile: draft.serverFile || null, serverMtime: draft.serverMtime ?? null,
          recovery: { ...draft, id },
        });
        if (tab) restored.set(id, tab);
      } catch (e) { warn(e); }
    }
    activate(restored.get(saved.active) || null);
  } finally {
    restoring = false;
    manifest();
    for (const tab of app.tabs) persist(tab);
  }
}
