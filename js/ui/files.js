// Apertura de archivos: selector, arrastrar y soltar, recientes y guardado.
import { app, actions } from "../core/state.js";
import { getRecent, putRecent } from "../core/storage.js";
import { openDocument } from "./workspace.js";
import { $, toast, progressDialog } from "./dom.js";

const PDF_TYPES = [{ description: "Documentos PDF", accept: { "application/pdf": [".pdf"] } }];
const isPdf = (f) => f && (f.type === "application/pdf" || /\.pdf$/i.test(f.name));
const fsAccess = "showOpenFilePicker" in window;

async function openFiles(entries, opts = {}) {
  let last = null;
  for (const { file, handle } of entries) {
    if (!isPdf(file)) { toast(`«${file.name}» no es un archivo PDF.`, { type: "error" }); continue; }
    const bytes = new Uint8Array(await file.arrayBuffer());
    last = (await openDocument({ name: file.name, bytes, handle, ...opts })) || last;
  }
  return last;
}

/** Abre el selector de archivos del sistema. */
export async function pickAndOpen(opts = {}) {
  if (fsAccess) {
    try {
      const handles = await window.showOpenFilePicker({ types: PDF_TYPES, multiple: true, excludeAcceptAllOption: false });
      const entries = await Promise.all(handles.map(async (h) => ({ file: await h.getFile(), handle: h })));
      return openFiles(entries, opts);
    } catch (e) {
      if (e?.name === "AbortError") return null;
      console.warn("showOpenFilePicker falló, uso <input type=file>", e);
    }
  }
  const input = $("#fileInput");
  input.value = "";
  return new Promise((resolve) => {
    input.onchange = async () => resolve(openFiles([...input.files].map((file) => ({ file })), opts));
    input.click();
  });
}

export async function openRecent(id) {
  const existing = app.tabs.find((t) => t.recentId === id);
  if (existing) return actions.activate(existing);
  const entry = await getRecent(id);
  if (!entry) return toast("Este archivo ya no está en recientes.", { type: "error" });
  // Si guardamos el identificador del archivo y el permiso sigue vigente, leemos la versión actual del disco.
  if (entry.handle) {
    try {
      let perm = await entry.handle.queryPermission({ mode: "read" });
      if (perm === "prompt") perm = await entry.handle.requestPermission({ mode: "read" });
      if (perm === "granted") {
        const file = await entry.handle.getFile();
        return openDocument({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), handle: entry.handle, recentId: id });
      }
    } catch (e) { console.info("Archivo original no accesible; se usa la copia local", e); }
  }
  if (!entry.blob) return toast("No hay una copia local de este archivo (es demasiado grande). Ábrelo de nuevo desde el disco.", { type: "error", timeout: 5000 });
  return openDocument({ name: entry.name, bytes: new Uint8Array(await entry.blob.arrayBuffer()), recentId: id });
}

/* ---------- Arrastrar y soltar ---------- */
function initDragDrop() {
  const overlay = $("#dropOverlay");
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  addEventListener("dragenter", (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; overlay.hidden = false; });
  addEventListener("dragover", (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
  addEventListener("dragleave", (e) => { if (!hasFiles(e)) return; if (--depth <= 0) { depth = 0; overlay.hidden = true; } });
  addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0; overlay.hidden = true;
    const items = [...(e.dataTransfer.items || [])].filter((i) => i.kind === "file");
    // Hay que pedir los handles de forma síncrona dentro del evento.
    const handlePromises = items.map((i) => (i.getAsFileSystemHandle ? i.getAsFileSystemHandle().catch(() => null) : Promise.resolve(null)));
    const files = items.length ? items.map((i) => i.getAsFile()) : [...e.dataTransfer.files];
    Promise.all(handlePromises).then((handles) =>
      openFiles(files.map((file, k) => ({ file, handle: handles[k]?.kind === "file" ? handles[k] : null }))));
  });
}

/* ---------- Guardado / descarga ---------- */
export function download(bytes, name, type = "application/pdf") {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

async function writeToHandle(handle, bytes) {
  let perm = await handle.queryPermission({ mode: "readwrite" });
  if (perm === "prompt") perm = await handle.requestPermission({ mode: "readwrite" });
  if (perm !== "granted") return false;
  const w = await handle.createWritable();
  await w.write(bytes);
  await w.close();
  return true;
}

/**
 * mode: "save" (sobrescribe el original si el navegador lo permite, si no descarga),
 *       "saveAs" (elige destino), "download" (siempre descarga una copia).
 * Devuelve true si se guardó.
 */
export async function saveTab(tab = app.active, mode = "save") {
  if (!tab) return false;
  if (actions.commitPageEdit && !await actions.commitPageEdit(tab)) return false;
  const pd = tab.numPages > 30 || tab.annots.length > 50 ? progressDialog("Guardando…") : null;
  let bytes;
  try { bytes = await tab.buildBytes(); }
  catch (e) { pd?.close(); console.error(e); toast(e.message || "No se pudo guardar.", { type: "error", timeout: 6000 }); return false; }
  pd?.close();
  try {
    let where = "download";
    if (mode === "save" && tab.handle?.createWritable && (await writeToHandle(tab.handle, bytes))) where = "disk";
    else if (mode === "saveAs" && "showSaveFilePicker" in window) {
      try {
        const h = await window.showSaveFilePicker({ suggestedName: tab.name, types: PDF_TYPES });
        await writeToHandle(h, bytes);
        tab.handle = h; tab.name = (await h.getFile()).name; where = "disk";
      } catch (e) { if (e?.name === "AbortError") return false; throw e; }
    }
    if (where === "download") download(bytes, tab.name);
    tab.markSaved(bytes);
    await putRecent({ id: tab.recentId, name: tab.name, size: bytes.byteLength, pages: tab.numPages, bytes, handle: tab.handle || undefined });
    app.bus.emit("recents-changed");
    actions.renderTabs?.();
    toast(where === "disk" ? `Guardado «${tab.name}»` : `Descargado «${tab.name}» con los cambios`, { type: "ok" });
    return true;
  } catch (e) {
    console.error(e);
    toast(`No se pudo guardar: ${e.message || e}`, { type: "error", timeout: 6000 });
    return false;
  }
}

export function initFiles() {
  initDragDrop();
  Object.assign(actions, {
    open: pickAndOpen,
    openRecent,
    save: (tab) => saveTab(tab || app.active, "save"),
    saveAs: () => saveTab(app.active, "saveAs"),
    download: () => saveTab(app.active, "download"),
  });
}
