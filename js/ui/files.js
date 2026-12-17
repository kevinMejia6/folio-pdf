// Apertura de archivos: selector, arrastrar y soltar, recientes, servidor y guardado.
import { app, actions } from "../core/state.js";
import { getRecent, putRecent } from "../core/storage.js";
import {
  checkServerPdf,
  fetchServerPdf,
  sanitizeServerFilename,
  ServerStorageError,
  uploadServerPdf,
  validateServerFilename,
} from "../core/server-storage.js";
import { openDocument } from "./workspace.js";
import { $, esc, formatBytes, html, modal, progressDialog, toast } from "./dom.js";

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

export async function openServerPdf(name, opts = {}) {
  const existing = app.tabs.find((t) => t.serverFile && t.serverFile.toLowerCase() === name.toLowerCase());
  if (existing) {
    actions.activate(existing);
    return existing;
  }
  let pd = null;
  const timer = setTimeout(() => { pd = progressDialog(`Abriendo «${name}»…`); }, 250);
  try {
    const file = await fetchServerPdf(name);
    clearTimeout(timer);
    pd?.close();
    return openDocument({
      name: file.name,
      bytes: file.bytes,
      serverFile: file.name,
      serverMtime: file.mtimeMs,
      ...opts,
    });
  } catch (e) {
    clearTimeout(timer);
    pd?.close();
    console.error(e);
    toast(e.message || `No se pudo abrir «${name}» desde el servidor.`, { type: "error", timeout: 6000 });
    return null;
  }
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

/* ---------- Guardado / descarga local ---------- */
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
        if (!tab.serverFile) { tab.handle = h; tab.name = (await h.getFile()).name; }
        where = "disk";
      } catch (e) { if (e?.name === "AbortError") return false; throw e; }
    }
    if (where === "download") download(bytes, tab.name);
    if (!tab.serverFile) {
      tab.markSaved(bytes);
      await putRecent({ id: tab.recentId, name: tab.name, size: bytes.byteLength, pages: tab.numPages, bytes, handle: tab.handle || undefined });
      app.bus.emit("recents-changed");
      actions.renderTabs?.();
      toast(where === "disk" ? `Guardado «${tab.name}»` : `Descargado «${tab.name}» con los cambios`, { type: "ok" });
    } else {
      const suffix = tab.dirty ? " (los cambios siguen pendientes en el servidor)" : "";
      toast(`Copia local guardada: «${tab.name}»${suffix}`, { type: "ok" });
    }
    return true;
  } catch (e) {
    console.error(e);
    toast(`No se pudo guardar: ${e.message || e}`, { type: "error", timeout: 6000 });
    return false;
  }
}

/* ---------- Guardado en servidor (/api/pdfs) ---------- */
async function promptServerFilename(tab) {
  const initialName = sanitizeServerFilename(tab.serverFile || tab.name || "documento.pdf");
  const body = html(`<form class="space-y-3" novalidate>
    <label class="block text-muted">Nombre del archivo PDF
      <input class="field w-full mt-1.5" data-name type="text" autocomplete="off" maxlength="200" value="${esc(initialName)}">
    </label>
    <p class="text-2xs text-muted leading-relaxed">Se guardará en el almacenamiento del servidor. Compatible con Linux y Windows/Samba (sin caracteres &lt; &gt; : " / \\ | ? *).</p>
    <div data-collision class="rounded-lg border border-line bg-hover/70 p-3 space-y-2.5" hidden>
      <p class="text-sm2 font-semibold" data-collision-msg></p>
      <p class="text-xs2 text-muted">Puedes guardarlo con un nombre nuevo para evitar sobrescribir el existente.</p>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn-primary" data-use-suggested></button>
        <button type="button" class="btn-secondary" data-overwrite>Sobrescribir existente</button>
      </div>
    </div>
    <p class="text-xs2 text-danger" data-error role="alert" hidden></p>
    <div class="flex flex-wrap justify-end gap-2 pt-2">
      <button type="button" class="btn-secondary" data-cancel>Cancelar</button>
      <button type="submit" class="btn-primary" data-submit>Guardar en el servidor</button>
    </div>
  </form>`);

  return modal({
    title: "Guardar en el servidor",
    body,
    width: 480,
    onOpen(_dlg, close) {
      const input = $("[data-name]", body);
      const errEl = $("[data-error]", body);
      const colBox = $("[data-collision]", body);
      const colMsg = $("[data-collision-msg]", body);
      const btnSuggested = $("[data-use-suggested]", body);
      const btnOverwrite = $("[data-overwrite]", body);
      const btnSubmit = $("[data-submit]", body);
      let checking = false;
      let pendingCollision = null;

      const clearState = () => {
        errEl.hidden = true;
        errEl.textContent = "";
        colBox.hidden = true;
        pendingCollision = null;
      };
      const showError = (msg) => {
        errEl.textContent = msg;
        errEl.hidden = false;
      };

      // Selecciona solo el nombre sin .pdf para editar rápido.
      queueMicrotask(() => {
        input.focus();
        const dot = input.value.toLowerCase().lastIndexOf(".pdf");
        input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
      });

      input.addEventListener("input", clearState);
      $("[data-cancel]", body).onclick = () => close(null);

      btnSuggested.onclick = () => {
        if (!pendingCollision?.suggestedName) return;
        close({ name: pendingCollision.suggestedName, overwrite: false, force: false });
      };
      btnOverwrite.onclick = () => {
        if (!pendingCollision?.existingName) return;
        close({ name: pendingCollision.existingName, overwrite: true, force: true });
      };

      body.onsubmit = async (e) => {
        e.preventDefault();
        if (checking) return;
        clearState();
        const check = validateServerFilename(input.value);
        if (!check.ok) {
          showError(check.error);
          input.focus();
          return;
        }
        checking = true;
        btnSubmit.disabled = true;
        try {
          const info = await checkServerPdf(check.name);
          if (!body.isConnected) return;
          if (!info.available || !info.writable) {
            showError(info.reason || "El almacenamiento del servidor no está disponible.");
            return;
          }
          if (info.exists) {
            pendingCollision = info;
            colMsg.textContent = `Ya existe «${info.existingName}» en el servidor.`;
            btnSuggested.textContent = `Guardar como «${info.suggestedName}»`;
            colBox.hidden = false;
            return;
          }
          close({ name: info.name, overwrite: false, force: false });
        } catch (err) {
          if (body.isConnected) showError(err.message || "No se pudo verificar el nombre en el servidor.");
        } finally {
          checking = false;
          if (body.isConnected) btnSubmit.disabled = false;
        }
      };
    },
  });
}

async function resolveUploadConflict(err, name) {
  if (err.code === "FILE_EXISTS") {
    const existingName = err.data?.existingName || name;
    const suggestedName = err.data?.suggestedName;
    const choice = await modal({
      title: "El archivo ya existe",
      body: `<p class="text-muted leading-relaxed">Ya existe «${esc(existingName)}» en el servidor. ¿Deseas guardarlo con un nombre nuevo o sobrescribir el existente?</p>`,
      buttons: [
        { label: "Cancelar", value: "cancel" },
        { label: "Sobrescribir", value: "overwrite", cls: "btn-secondary" },
        ...(suggestedName ? [{ label: `Guardar como «${suggestedName}»`, value: "suggested", cls: "btn-primary" }] : []),
      ],
    });
    if (choice === "suggested" && suggestedName) return { name: suggestedName, overwrite: false, force: false };
    if (choice === "overwrite") return { name: existingName, overwrite: true, force: true };
    return null;
  }
  if (err.code === "MODIFIED_ON_SERVER") {
    const choice = await modal({
      title: "Archivo modificado en el servidor",
      body: `<p class="text-muted leading-relaxed">«${esc(name)}» fue modificado en el servidor desde que lo abriste. Sobrescribirlo reemplazará esos cambios.</p>`,
      buttons: [
        { label: "Cancelar", value: "cancel" },
        { label: "Sobrescribir de todos modos", value: "force", cls: "btn-danger" },
        { label: "Guardar con otro nombre", value: "rename", cls: "btn-primary" },
      ],
    });
    if (choice === "force") return { name, overwrite: true, force: true };
    if (choice === "rename") return { rename: true };
    return null;
  }
  return null;
}

export async function saveToServer(tab = app.active, { saveAs = false, prebuiltBytes = null } = {}) {
  if (!tab) return false;
  if (actions.commitPageEdit && !await actions.commitPageEdit(tab)) return false;

  let target;
  if (!saveAs && tab.serverFile) {
    target = { name: tab.serverFile, overwrite: true, force: false };
  } else {
    target = await promptServerFilename(tab);
    if (!target) return false;
  }

  let bytes = prebuiltBytes;
  if (!bytes) {
    const pdBuild = tab.numPages > 30 || tab.annots.length > 50 ? progressDialog("Preparando PDF…") : null;
    try {
      bytes = await tab.buildBytes();
    } catch (e) {
      pdBuild?.close();
      console.error(e);
      toast(e.message || "No se pudo generar el PDF.", { type: "error", timeout: 6000 });
      return false;
    }
    pdBuild?.close();
  }

  while (target) {
    const pd = progressDialog("Guardando en el servidor…");
    pd.update(null, target.name);
    try {
      const sameServerFile = tab.serverFile && tab.serverFile.toLowerCase() === target.name.toLowerCase();
      const result = await uploadServerPdf(target.name, bytes, {
        overwrite: target.overwrite,
        force: target.force,
        expectedMtime: target.overwrite && !target.force && sameServerFile ? tab.serverMtime : null,
        onProgress: (frac, loaded, total) => pd.update(frac, `${formatBytes(loaded)} de ${formatBytes(total)}`),
      });
      pd.close();

      tab.serverFile = result.name;
      tab.serverMtime = result.mtimeMs;
      tab.name = result.name;
      tab.handle = null;
      tab.markSaved(bytes);
      app.bus.emit("tab-updated", tab);
      app.bus.emit("server-files-changed");
      actions.renderTabs?.();
      toast(
        result.overwritten ? `Guardado en servidor «${result.name}»` : `Guardado en servidor como «${result.name}»`,
        { type: "ok" }
      );
      return true;
    } catch (err) {
      pd.close();
      if (err instanceof ServerStorageError && (err.code === "FILE_EXISTS" || err.code === "MODIFIED_ON_SERVER")) {
        const next = await resolveUploadConflict(err, target.name);
        if (!next) return false;
        if (next.rename) return saveToServer(tab, { saveAs: true, prebuiltBytes: bytes });
        target = next;
        continue;
      }
      console.error(err);
      toast(err.message || "No se pudo guardar en el servidor.", { type: "error", timeout: 6500 });
      return false;
    }
  }
  return false;
}

export function initFiles() {
  initDragDrop();
  Object.assign(actions, {
    open: pickAndOpen,
    openRecent,
    openServerPdf,
    save: (tab) => {
      const t = tab || app.active;
      return t?.serverFile ? saveToServer(t) : saveTab(t, "save");
    },
    saveLocal: (tab) => {
      const t = tab || app.active;
      return saveTab(t, t?.serverFile ? "download" : "save");
    },
    saveAs: () => saveTab(app.active, "saveAs"),
    download: () => saveTab(app.active, "download"),
    saveToServer: (tab, opts) => saveToServer(tab || app.active, opts),
    saveToServerAs: (tab) => saveToServer(tab || app.active, { saveAs: true }),
  });
}
