// Pantalla de inicio: abrir archivos, documentos del servidor y lista de recientes locales.
import { app, actions } from "../core/state.js";
import { listRecents, removeRecent, clearRecents } from "../core/storage.js";
import { listServerPdfs, serverPdfDownloadUrl } from "../core/server-storage.js";
import { $, html, esc, formatBytes, formatDate, formatWhen, openMenu, confirmDialog } from "./dom.js";
import { icon } from "./icons.js";

let recents = [], page = 1, pageSize = 5, refreshVersion = 0;
let serverFiles = [], serverMeta = { available: true, writable: true, reason: null };
let serverPage = 1, serverPageSize = 10, serverRefreshVersion = 0;

function renderPager(nav, currentPage, totalPages, onSelect) {
  nav.replaceChildren();
  const addPage = (label, target, disabled, current = false) => {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = label; b.disabled = disabled;
    b.className = "folio-page-btn";
    if (current) b.setAttribute("aria-current", "page");
    b.setAttribute("aria-label", label === "‹" ? "Página anterior" : label === "›" ? "Página siguiente" : `Página ${target}`);
    b.onclick = () => { onSelect(target); nav.querySelector("[aria-current=page]")?.focus(); };
    nav.append(b);
  };
  addPage("‹", currentPage - 1, currentPage === 1);
  // Muestra ventana compacta si hay muchas páginas en el servidor.
  const windowPages = [];
  for (let p = 1; p <= totalPages; p++) {
    if (p === 1 || p === totalPages || Math.abs(p - currentPage) <= 2) windowPages.push(p);
    else if (windowPages.at(-1) !== "…") windowPages.push("…");
  }
  for (const p of windowPages) {
    if (p === "…") {
      const span = document.createElement("span");
      span.className = "px-1 text-subtle";
      span.textContent = "…";
      nav.append(span);
    } else {
      addPage(String(p), p, false, p === currentPage);
    }
  }
  addPage("›", currentPage + 1, currentPage === totalPages);
}

/* ---------------- Documentos en el servidor ---------------- */
export async function renderServerFiles() {
  const version = ++serverRefreshVersion;
  const result = await listServerPdfs();
  if (version !== serverRefreshVersion) return;
  serverMeta = { available: result.available, writable: result.writable, reason: result.reason };
  serverFiles = result.files;
  renderServerPage();
}

function downloadServerFile(name) {
  const a = Object.assign(document.createElement("a"), {
    href: serverPdfDownloadUrl(name),
    download: name,
  });
  document.body.append(a);
  a.click();
  a.remove();
}

function renderServerPage() {
  const filterInput = $("#serverFilter");
  const list = $("#serverList");
  const emptyEl = $("#serverEmpty");
  const emptyText = emptyEl.querySelector("span");
  const q = filterInput.value.trim().toLowerCase();
  list.replaceChildren();

  if (!serverMeta.available) {
    $("#serverTotal").textContent = "Almacenamiento en servidor no disponible";
    emptyText.textContent = serverMeta.reason || "El directorio de almacenamiento del servidor no está disponible.";
    emptyEl.hidden = false;
    $("#serverPager").hidden = true;
    return;
  }

  const items = q ? serverFiles.filter((f) => f.name.toLowerCase().includes(q)) : serverFiles;
  emptyEl.hidden = items.length > 0;
  if (!items.length && q) {
    emptyText.textContent = "Ningún PDF del servidor coincide con la búsqueda.";
  } else {
    emptyText.textContent = "Aún no hay PDFs guardados en el servidor. Abre un documento y pulsa «Guardar en el servidor».";
  }

  const totalLabel = `${serverFiles.length} ${serverFiles.length === 1 ? "documento" : "documentos"} en el servidor`;
  $("#serverTotal").textContent = serverMeta.writable ? totalLabel : `${totalLabel} (solo lectura)`;

  const pages = Math.max(1, Math.ceil(items.length / serverPageSize));
  serverPage = Math.max(1, Math.min(serverPage, pages));
  const offset = (serverPage - 1) * serverPageSize;
  $("#serverPager").hidden = !items.length;
  $("#serverRange").textContent = items.length
    ? `${offset + 1}–${Math.min(offset + serverPageSize, items.length)} de ${items.length} documentos`
    : "";
  renderPager($("#serverPageButtons"), serverPage, pages, (target) => {
    serverPage = target;
    renderServerPage();
  });

  for (const f of items.slice(offset, offset + serverPageSize)) {
    const exactDate = formatDate(new Date(f.mtimeMs));
    const row = html(`<div role="listitem" class="group grid grid-cols-[1fr_40px] sm:grid-cols-[1fr_170px_100px_40px] gap-3 px-4 py-2.5 items-center border-b border-line last:border-0 hover:bg-hover cursor-pointer" tabindex="0" data-server-file="${esc(f.name)}">
      <div class="flex items-center gap-3 min-w-0">
        <span class="w-8 h-9 flex items-center justify-center rounded border border-line bg-app text-danger shrink-0">${icon("file")}</span>
        <div class="min-w-0">
          <div class="truncate text-sm2 font-semibold" title="${esc(f.name)}">${esc(f.name)}</div>
          <div class="sm:hidden text-2xs text-muted">${formatWhen(f.mtimeMs)} · ${formatBytes(f.size)}</div>
        </div>
      </div>
      <span class="hidden sm:block text-sm2 text-muted" title="${esc(exactDate)}">${formatWhen(f.mtimeMs)}</span>
      <span class="hidden sm:block text-sm2 text-muted tabular-nums">${formatBytes(f.size)}</span>
      <button class="ibtn opacity-60 group-hover:opacity-100" data-more aria-label="Opciones de ${esc(f.name)}">${icon("more")}</button>
    </div>`);
    row.addEventListener("click", (e) => {
      const m = e.target.closest("[data-more]");
      if (m) {
        openMenu(m, [
          { label: "Abrir en el visor", icon: "folder", action: () => actions.openServerPdf(f.name) },
          { label: "Descargar copia local", icon: "download", action: () => downloadServerFile(f.name) },
        ], { align: "right" });
        return;
      }
      actions.openServerPdf(f.name);
    });
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target === row) actions.openServerPdf(f.name);
    });
    list.append(row);
  }
}

/* ---------------- Documentos recientes locales ---------------- */
export async function renderRecents() {
  const version = ++refreshVersion;
  const fresh = await listRecents();
  if (version !== refreshVersion) return;
  recents = fresh;
  renderPage();
}

function renderPage() {
  const q = $("#recentFilter").value.trim().toLowerCase();
  const items = q ? recents.filter((r) => r.name.toLowerCase().includes(q)) : recents;
  const list = $("#recentList");
  list.replaceChildren();
  $("#recentEmpty").hidden = items.length > 0;
  if (!items.length && q) { $("#recentEmpty").hidden = false; $("#recentEmpty").lastChild.textContent = " Ningún archivo reciente coincide con la búsqueda."; }
  else $("#recentEmpty").lastChild.textContent = " Aún no hay archivos recientes. Abre un PDF para empezar.";
  $("#btnClearRecents").hidden = !recents.length;
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  page = Math.max(1, Math.min(page, pages));
  const offset = (page - 1) * pageSize;
  $("#recentTotal").textContent = `${recents.length} ${recents.length === 1 ? "documento guardado" : "documentos guardados"} en este navegador`;
  $("#recentPager").hidden = !items.length;
  $("#recentRange").textContent = items.length ? `${offset + 1}–${Math.min(offset + pageSize, items.length)} de ${items.length} documentos` : "";
  renderPager($("#recentPageButtons"), page, pages, (target) => {
    page = target;
    renderPage();
  });
  for (const r of items.slice(offset, offset + pageSize)) {
    const row = html(`<div role="listitem" class="group grid grid-cols-[1fr_40px] sm:grid-cols-[1fr_110px_160px_90px_40px] gap-3 px-4 py-2 items-center border-b border-line last:border-0 hover:bg-hover cursor-pointer" tabindex="0" data-id="${r.id}">
      <div class="flex items-center gap-3 min-w-0">
        ${r.thumb ? `<img src="${r.thumb}" alt="" class="w-8 h-10 object-cover object-top rounded-sm border border-line bg-white shrink-0">` : `<span class="w-8 h-10 flex items-center justify-center text-danger shrink-0">${icon("file")}</span>`}
        <div class="min-w-0"><div class="truncate text-sm2 font-semibold">${esc(r.name)}</div>
          <div class="sm:hidden text-2xs text-muted">${formatWhen(r.opened)} · ${formatBytes(r.size)}</div></div>
      </div>
      <span class="hidden sm:block text-sm2 text-muted">${r.pages ?? "—"}</span>
      <span class="hidden sm:block text-sm2 text-muted">${formatWhen(r.opened)}</span>
      <span class="hidden sm:block text-sm2 text-muted">${formatBytes(r.size)}</span>
      <button class="ibtn opacity-60 group-hover:opacity-100" data-more aria-label="Opciones de ${esc(r.name)}">${icon("more")}</button>
    </div>`);
    row.addEventListener("click", (e) => {
      const m = e.target.closest("[data-more]");
      if (m) {
        openMenu(m, [
          { label: "Abrir", icon: "folder", action: () => actions.openRecent(r.id) },
          { label: "Quitar de recientes", icon: "trash", action: async () => { await removeRecent(r.id); renderRecents(); } },
        ], { align: "right" });
        return;
      }
      actions.openRecent(r.id);
    });
    row.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === row) actions.openRecent(r.id); });
    list.append(row);
  }
}

export function initHome() {
  $("#homeDrop").onclick = () => actions.open();
  document.querySelectorAll("[data-start-tool]").forEach((b) => {
    b.onclick = () => actions.open({ startTool: b.dataset.startTool });
  });
  $("#serverFilter").addEventListener("input", () => { serverPage = 1; renderServerPage(); });
  $("#serverPageSize").addEventListener("change", (e) => { serverPageSize = Number(e.target.value) || 10; serverPage = 1; renderServerPage(); });
  $("#btnRefreshServer").onclick = () => renderServerFiles();

  $("#recentFilter").addEventListener("input", () => { page = 1; renderPage(); });
  $("#recentPageSize").addEventListener("change", (e) => { pageSize = Number(e.target.value) || 5; page = 1; renderPage(); });
  $("#homeNumber").onclick = async () => {
    if (app.active) { actions.pageNumbers(); return; }
    const tab = await actions.open();
    if (tab) actions.pageNumbers();
  };
  $("#btnClearRecents").onclick = async () => {
    if (await confirmDialog("Borrar recientes", "Se quitarán todos los archivos de la lista de recientes y sus copias guardadas en este navegador. Los archivos originales no se modifican.", { ok: "Borrar", danger: true })) {
      await clearRecents(); renderRecents();
    }
  };
  app.bus.on("recents-changed", renderRecents);
  app.bus.on("server-files-changed", renderServerFiles);
  app.bus.on("active", (t) => { if (!t) { renderRecents(); renderServerFiles(); } });
  actions.getRecents = () => recents;
  actions.getServerPdfs = () => serverFiles;
  actions.refreshServerPdfs = renderServerFiles;
  renderServerFiles();
  renderRecents();
}
