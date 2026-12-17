// Barra de documento, herramientas rápidas, barra de comentarios, navegación y zoom.
import { app, actions, PALETTE } from "../core/state.js";
import { $, $$, html, openMenu, promptDialog, toast } from "./dom.js";
import { icon } from "./icons.js";
import { refreshCapture } from "./annotlayer.js";

export const TOOLS = {
  select: { label: "Seleccionar texto", icon: "cursor", key: "V" },
  hand: { label: "Mano", icon: "hand", key: "H" },
  note: { label: "Añadir nota", icon: "note", key: "N" },
  highlight: { label: "Resaltar texto", icon: "highlight", key: "U" },
  underline: { label: "Subrayar texto", icon: "underline" },
  strikeout: { label: "Tachar texto", icon: "strike" },
  text: { label: "Añadir texto", icon: "text" },
  edit: { label: "Editar PDF", icon: "text" },
  signature: { label: "Colocar firma", icon: "draw" },
  draw: { label: "Dibujar", icon: "draw", key: "D" },
};
const COMMENT_TOOLS = ["note", "highlight", "underline", "strikeout", "draw"];
let commentMode = false;

/* ---------------- Herramientas ---------------- */
export function setTool(name) {
  if (!TOOLS[name]) return;
  app.tool = name;
  document.body.className = document.body.className.replace(/\btool-\w+/g, "").trim() + ` tool-${name}`;
  $("#editBar").hidden = name !== "edit";
  if (COMMENT_TOOLS.includes(name)) commentMode = true;
  refreshCapture();
  renderQuickTools();
  renderCommentBar();
  if (name !== "select") getSelection()?.removeAllRanges();
  app.bus.emit("tool", name);
}

function renderQuickTools() {
  const host = $("#quickTools");
  const list = ["select", "hand", null, "text", "note", "highlight", "draw"];
  host.innerHTML = list.map((t) => t === null
    ? '<span class="w-6 h-px md:w-6 md:h-px max-md:w-px max-md:h-6 bg-line self-center my-0.5 mx-0.5"></span>'
    : `<button class="ibtn h-9 w-9" data-tool="${t}" aria-pressed="${app.tool === t}" data-tip="${TOOLS[t].label}${TOOLS[t].key ? ` (${TOOLS[t].key})` : ""}" data-tip-pos="right" aria-label="${TOOLS[t].label}">${icon(TOOLS[t].icon)}</button>`).join("");
}

function renderCommentBar() {
  const bar = $("#commentBar");
  bar.hidden = !commentMode;
  if (!commentMode) return;
  const t = COMMENT_TOOLS.includes(app.tool) ? app.tool : null;
  const colorKey = t || "highlight";
  const cur = app.prefs.colors[colorKey];
  bar.innerHTML = `
    <span class="text-sm2 font-semibold px-2 shrink-0">Comentar</span>
    ${COMMENT_TOOLS.map((k) => `<button class="ibtn" data-tool="${k}" aria-pressed="${app.tool === k}" data-tip="${TOOLS[k].label}" aria-label="${TOOLS[k].label}">${icon(TOOLS[k].icon)}</button>`).join("")}
    <span class="w-px h-5 bg-line mx-1.5 shrink-0"></span>
    <span class="text-xs2 text-muted shrink-0 mr-1">Color</span>
    ${PALETTE.map((c) => `<button class="swatch ${c === cur ? "is-on" : ""}" style="background:${c}" data-color="${c}" aria-label="Color ${c}"></button>`).join("")}
    ${t === "draw" ? `<span class="w-px h-5 bg-line mx-1.5 shrink-0"></span>
      <label class="text-xs2 text-muted shrink-0 flex items-center gap-1.5">Grosor
      <select id="drawWidth" class="field h-7 px-1.5">${[1, 2, 3, 5, 8, 12].map((w) => `<option value="${w}" ${w === app.prefs.drawWidth ? "selected" : ""}>${w} pt</option>`).join("")}</select></label>` : ""}
    <span class="flex-1"></span>
    <button class="btn-quiet shrink-0" data-close-comment>Cerrar</button>`;
  bar.dataset.colorKey = colorKey;
}

/* ---------------- Página y zoom ---------------- */
function updatePageUI(tab = app.active) {
  if (!tab) return;
  const n = tab.page, N = tab.numPages;
  const input = $("#pageInput");
  if (document.activeElement !== input) input.value = n;
  input.style.width = `${Math.max(2, String(N).length) + 1.6}ch`;
  $("#pageCount").textContent = `/ ${N}`;
  $("#btnPrev").disabled = n <= 1;
  $("#btnNext").disabled = n >= N;
}
function updateZoomUI(tab = app.active) {
  if (!tab?.viewer) return;
  $("#zoomLabel").textContent = `${Math.round(tab.scale * 100)} %`;
  const isWidth = tab.viewer.currentScaleValue === "page-width";
  $("#btnFit").innerHTML = icon(isWidth ? "fitPage" : "fitWidth");
  $("#btnFit").dataset.tip = isWidth ? "Ajustar página completa (Mod+0)" : "Ajustar al ancho (Mod+2)";
}
function updateUndoUI(tab = app.active) {
  $("#btnUndo").disabled = !tab?.undoStack.length;
  $("#btnRedo").disabled = !tab?.redoStack.length;
}
function updateSaveUI(tab = app.active) {
  if (!tab) return;
  const titleEl = $("#docTitle");
  titleEl.textContent = tab.name;
  titleEl.title = tab.serverFile ? `${tab.name} (Servidor)` : tab.name;
  const btnServer = $("#btnSaveServer");
  if (btnServer) {
    btnServer.dataset.tip = tab.serverFile ? "Guardar en el servidor (Mod+S)" : "Guardar en el servidor…";
  }
  const btnLocal = $("#btnSave");
  if (btnLocal) {
    btnLocal.dataset.tip = tab.serverFile ? "Descargar copia local" : "Guardar / descargar local (Mod+S)";
  }
}

function zoomMenu(anchor) {
  const tab = app.active;
  if (!tab) return;
  const v = tab.viewer.currentScaleValue;
  const pct = (p) => ({ label: `${p} %`, checked: Math.abs(tab.scale * 100 - p) < 0.5 && !isNaN(v), action: () => tab.setScale(p / 100) });
  openMenu(anchor, [
    { label: "Ajustar página completa", checked: v === "page-fit", kbd: "Mod+0", action: () => tab.setScale("page-fit") },
    { label: "Ajustar al ancho", checked: v === "page-width", kbd: "Mod+2", action: () => tab.setScale("page-width") },
    { label: "Tamaño real", checked: v === "page-actual" || (Math.abs(tab.scale - 1) < 0.005 && !isNaN(v)), kbd: "Mod+1", action: () => tab.setScale("page-actual") },
    { label: "Automático", checked: v === "auto", action: () => tab.setScale("auto") },
    { sep: true },
    ...[50, 75, 100, 125, 150, 200, 300, 400].map(pct),
    { sep: true },
    { label: "Zoom personalizado…", action: async () => {
      const r = await promptDialog("Zoom personalizado", { label: "Porcentaje (10–800):", value: String(Math.round(tab.scale * 100)) });
      const n = parseFloat(r);
      if (n >= 10 && n <= 800) tab.setScale(n / 100); else if (r != null) toast("Introduce un valor entre 10 y 800.", { type: "error" });
    } },
  ], { minWidth: 230 });
}

export function moreMenu(anchor) {
  const tab = app.active;
  if (!tab) return;
  const L = tab.layout;
  openMenu(anchor, [
    ...(innerWidth < 640 ? [
      { label: "Deshacer", icon: "undo", kbd: "Mod+Z", disabled: !tab.undoStack.length, action: () => tab.undo() },
      { label: "Rehacer", icon: "redo", kbd: "Mod+Shift+Z", disabled: !tab.redoStack.length, action: () => tab.redo() },
      { sep: true },
    ] : []),
    { label: "Girar a la derecha", icon: "rotCW", kbd: "Mod+Shift+=", action: () => tab.rotate(90) },
    { label: "Girar a la izquierda", icon: "rotCCW", kbd: "Mod+Shift+-", action: () => tab.rotate(-90) },
    { sep: true },
    { header: "Vista de página" },
    { label: "Desplazamiento continuo", checked: L === "continuous", action: () => tab.setLayout("continuous") },
    { label: "Una página", checked: L === "single", action: () => tab.setLayout("single") },
    { label: "Dos páginas", checked: L === "two", action: () => tab.setLayout("two") },
    { sep: true },
    { label: "Pantalla completa", icon: "fullscreen", kbd: "Mod+L", action: () => actions.fullscreen() },
    { label: "Modo lectura", icon: "book", kbd: "Mod+H", action: () => actions.readingMode() },
    { sep: true },
    { label: "Editar PDF", icon: "text", action: () => actions.editPdf() },
    { label: "Pie de página", icon: "footer", action: () => actions.footer() },
    { label: "Numerar páginas", icon: "numbers", action: () => actions.pageNumbers() },
    { label: "PDF a Word", icon: "file", action: () => actions.pdfWord() },
    { label: "Word a PDF", icon: "file", action: () => actions.wordPdf() },
    { label: "Organizar páginas", icon: "layout", action: () => actions.organizePages() },
    { label: "Extraer o dividir PDF", icon: "pages", action: () => actions.exportPages() },
    { label: "Unir PDF", icon: "pages", action: () => actions.merge() },
    { sep: true },
    { label: "Buscar texto", icon: "search", kbd: "Mod+F", action: () => actions.search() },
    { label: "Imprimir…", icon: "print", kbd: "Mod+P", action: () => actions.print() },
    { label: tab.serverFile ? "Guardar en el servidor" : "Guardar en el servidor…", icon: "cloudUp", kbd: tab.serverFile ? "Mod+S" : undefined, action: () => actions.saveToServer() },
    ...(tab.serverFile ? [{ label: "Guardar en el servidor como…", icon: "cloudUp", action: () => actions.saveToServerAs() }] : []),
    ...(!tab.serverFile ? [
      { label: "Guardar local", icon: "save", kbd: "Mod+S", action: () => actions.saveLocal() },
      { label: "Guardar como…", icon: "save", kbd: "Mod+Shift+S", action: () => actions.saveAs() },
    ] : [
      { label: "Guardar copia local como…", icon: "save", kbd: "Mod+Shift+S", action: () => actions.saveAs() },
    ]),
    { label: "Descargar una copia", icon: "download", action: () => actions.download() },
    { sep: true },
    { label: "Miniaturas de página", icon: "pages", action: () => actions.showPanel("thumbs") },
    { label: "Marcadores", icon: "bookmark", action: () => actions.showPanel("bookmarks") },
    { label: "Comentarios", icon: "comments", action: () => actions.showPanel("comments") },
    { label: "Archivos adjuntos", icon: "clip", action: () => actions.showPanel("attachments") },
    { sep: true },
    { label: "Propiedades del documento…", icon: "info", kbd: "Mod+D", action: () => actions.properties() },
  ], { align: "right", minWidth: 260 });
}

/* ---------------- Paneles y modos ---------------- */
function toggleToolsPanel(force) {
  const p = $("#toolsPanel");
  const show = force ?? p.hidden;
  p.hidden = !show;
  if (innerWidth >= 768 && force === undefined) { app.prefs.toolsPanel = show; app.savePrefs(); }
  $("#btnToolsPanel").setAttribute("aria-pressed", String(show));
  setTimeout(() => app.active?.viewer.update(), 0);
}

function readingMode() {
  document.body.classList.toggle("reading-mode");
  const on = document.body.classList.contains("reading-mode");
  toast(on ? "Modo lectura activado. Pulsa Mod+H o Esc para salir.".replace("Mod+", /Mac/.test(navigator.platform) ? "⌘" : "Ctrl+") : "Modo lectura desactivado");
  setTimeout(() => app.active?.viewer.update(), 0);
}

export function initViewerUI() {
  setTool("select");
  if (innerWidth < 768 || !app.prefs.toolsPanel) $("#toolsPanel").hidden = true;
  $("#btnToolsPanel").setAttribute("aria-pressed", String(!$("#toolsPanel").hidden));

  $("#quickTools").addEventListener("click", (e) => { const b = e.target.closest("[data-tool]"); if (b?.dataset.tool === "text") actions.addText(); else if (b) setTool(b.dataset.tool); });
  $("[data-close-edit]").onclick = () => actions.editPdf();
  $("#commentBar").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.tool) setTool(b.dataset.tool);
    else if (b.dataset.color) {
      const key = $("#commentBar").dataset.colorKey;
      app.prefs.colors[key] = b.dataset.color; app.savePrefs(); renderCommentBar();
    } else if ("closeComment" in b.dataset) { commentMode = false; setTool("select"); }
  });
  $("#commentBar").addEventListener("change", (e) => {
    if (e.target.id === "drawWidth") { app.prefs.drawWidth = Number(e.target.value); app.savePrefs(); }
  });

  const T = () => app.active;
  $("#btnPrev").onclick = () => T()?.prevPage();
  $("#btnNext").onclick = () => T()?.nextPage();
  $("#btnZoomIn").onclick = $("#btnZoomIn2").onclick = () => T()?.zoomBy(1);
  $("#btnZoomOut").onclick = $("#btnZoomOut2").onclick = () => T()?.zoomBy(-1);
  $("#btnFit").onclick = () => T()?.setScale(T().viewer.currentScaleValue === "page-width" ? "page-fit" : "page-width");
  $("#btnZoomMenu").onclick = (e) => zoomMenu(e.currentTarget);
  $("#btnMore").onclick = (e) => moreMenu(e.currentTarget);
  $("#btnSaveServer").onclick = () => actions.saveToServer();
  $("#btnSave").onclick = () => actions.saveLocal();
  $("#btnPrint").onclick = () => actions.print();
  $("#btnSearch").onclick = () => actions.search();
  $("#btnUndo").onclick = () => T()?.undo();
  $("#btnRedo").onclick = () => T()?.redo();
  $("#btnToolsPanel").onclick = () => toggleToolsPanel();
  $("[data-close-tools]").onclick = () => toggleToolsPanel(false);

  const input = $("#pageInput");
  const go = () => {
    const t = T(); if (!t) return;
    const n = parseInt(input.value, 10);
    if (n >= 1 && n <= t.numPages) t.goToPage(n); else { toast(`Introduce un número entre 1 y ${t.numPages}.`, { type: "error" }); }
    updatePageUI();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); go(); T()?.container.focus({ preventScroll: true }); }
    if (e.key === "Escape") { updatePageUI(); input.blur(); }
  });
  input.addEventListener("focus", () => input.select());
  input.addEventListener("blur", () => updatePageUI());

  // Zoom con Ctrl/⌘ + rueda (y gesto de pellizco del trackpad)
  $("#viewerHost").addEventListener("wheel", (e) => {
    const t = T();
    if (!t || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0025));
    const next = Math.min(8, Math.max(0.1, t.scale * factor));
    t.viewer.updateScale?.({ scaleFactor: next / t.scale, origin: [e.clientX, e.clientY] }) ?? (t.viewer.currentScale = next);
  }, { passive: false });

  // Recalcula los zooms relativos (automático, ajustar ancho/página) cuando cambia el área visible
  let lastW = 0, lastH = 0;
  new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (Math.abs(width - lastW) < 2 && Math.abs(height - lastH) < 2) return;
    lastW = width; lastH = height;
    const t = T();
    const v = t?.viewer?.currentScaleValue;
    if (t && ["auto", "page-width", "page-fit"].includes(v)) t.viewer.currentScaleValue = v;
  }).observe($("#viewerHost"));

  app.bus.on("tab-created", (tab) => {
    tab.events.on("content-error", (error) => toast(error.message, { type: "error" }));
    tab.events.on("page", () => tab === app.active && updatePageUI(tab));
    tab.events.on("scale", () => tab === app.active && updateZoomUI(tab));
    tab.events.on("ready", () => { if (tab === app.active) { updatePageUI(tab); updateZoomUI(tab); } });
    tab.events.on("annots", () => tab === app.active && updateUndoUI(tab));
  });
  app.bus.on("active", (tab) => {
    if (!tab) return;
    updateSaveUI(tab);
    updatePageUI(tab); updateZoomUI(tab); updateUndoUI(tab);
  });
  app.bus.on("tab-updated", (tab) => {
    if (tab !== app.active) return;
    document.title = `${tab.name} — BTECH PDF`;
    updateSaveUI(tab);
  });

  Object.assign(actions, {
    setTool,
    readingMode,
    toggleToolsPanel,
    commentMode: (on = true) => {
      commentMode = on;
      if (!on && COMMENT_TOOLS.includes(app.tool)) setTool("select"); else renderCommentBar();
    },
    fullscreen: () => app.active?.enterFullscreen().catch(() => toast("El navegador no permite la pantalla completa aquí.", { type: "error" })),
  });
  renderQuickTools();
}
