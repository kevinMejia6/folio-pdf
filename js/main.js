// Punto de entrada de Folio PDF.
import { app, actions } from "./core/state.js";
import { $, $$, initTooltips, openMenu, promptDialog, modal, toast } from "./ui/dom.js";
import { icon, logo } from "./ui/icons.js";
import { activate, closeTab, renderTabs } from "./ui/workspace.js";
import { initSession, restoreSession } from "./ui/session.js";
import { initFiles } from "./ui/files.js";
import { initHome } from "./ui/home.js";
import { initViewerUI } from "./ui/viewer-ui.js";
import { initSidePanels } from "./ui/sidepanels.js";
import { initToolsPanel } from "./ui/toolspanel.js";
import { initSearch } from "./ui/search.js";
import { initPrint } from "./ui/print.js";
import { initProperties } from "./ui/properties.js";
import { initShortcuts } from "./ui/shortcuts.js";
import { initTextEditing } from "./ui/text-editing.js";
import { initPageNumbers } from "./ui/page-numbers.js";
import { initPageExport } from "./ui/page-export.js";
import { initPageOrganizer } from "./ui/page-organizer.js";
import { initDocumentTools } from "./ui/document-tools.js";
import { attachAnnotLayer, initAnnotUI } from "./ui/annotlayer.js";

/* ---------- Iconos declarativos en el HTML ---------- */
function hydrateIcons(root = document) {
  $$("[data-icon]", root).forEach((n) => { n.innerHTML = icon(n.dataset.icon); n.classList.add("inline-flex"); });
  $$("[data-logo]", root).forEach((n) => { n.innerHTML = logo(26); });
}

/* ---------- Tema ---------- */
const mq = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const t = app.prefs.theme;
  const dark = t === "dark" || (t === "system" && mq.matches);
  document.documentElement.classList.toggle("dark", dark);
  $('meta[name="theme-color"]').content = dark ? "#262626" : "#ffffff";
  $("#btnTheme").innerHTML = icon(dark ? "sun" : "moon");
  $("#btnTheme").dataset.tip = dark ? "Cambiar a tema claro" : "Cambiar a tema oscuro";
}
function setTheme(t) { app.prefs.theme = t; app.savePrefs(); applyTheme(); }

/* ---------- Menú principal ---------- */
function mainMenu(anchor) {
  const tab = app.active;
  const recents = (actions.getRecents?.() || []).slice(0, 5);
  openMenu(anchor, [
    { label: "Abrir…", icon: "folder", kbd: "Mod+O", action: () => actions.open() },
    ...(recents.length ? [{ header: "Recientes" }, ...recents.map((r) => ({ label: r.name, icon: "file", action: () => actions.openRecent(r.id) }))] : []),
    { sep: true },
    { label: "Guardar", icon: "save", kbd: "Mod+S", disabled: !tab, action: () => actions.save() },
    { label: "Guardar como…", icon: "save", kbd: "Mod+Shift+S", disabled: !tab, action: () => actions.saveAs() },
    { label: "Descargar una copia", icon: "download", disabled: !tab, action: () => actions.download() },
    { label: "Editar texto del PDF…", icon: "text", disabled: !tab, action: () => actions.editPdf() },
    { label: "Pie de página…", icon: "footer", disabled: !tab, action: () => actions.footer() },
    { label: "Numerar páginas…", icon: "numbers", disabled: !tab, action: () => actions.pageNumbers() },
    { label: "Agregar firma…", icon: "draw", disabled: !tab, action: () => actions.signature() },
    { label: "PDF a Word…", icon: "file", action: () => actions.pdfWord() },
    { label: "Word a PDF…", icon: "file", action: () => actions.wordPdf() },
    { label: "Unir PDF…", icon: "pages", action: () => actions.merge() },
    { label: "Imprimir…", icon: "print", kbd: "Mod+P", disabled: !tab, action: () => actions.print() },
    { label: "Cerrar pestaña", icon: "x", kbd: "Alt+W", disabled: !tab, action: () => closeTab() },
    { sep: true },
    { label: "Propiedades del documento…", icon: "info", kbd: "Mod+D", disabled: !tab, action: () => actions.properties() },
    { sep: true },
    { header: "Tema" },
    { label: "Claro", checked: app.prefs.theme === "light", action: () => setTheme("light") },
    { label: "Oscuro", checked: app.prefs.theme === "dark", action: () => setTheme("dark") },
    { label: "Usar el del sistema", checked: app.prefs.theme === "system", action: () => setTheme("system") },
    { sep: true },
    { label: "Nombre del autor de comentarios…", icon: "user", action: async () => {
      const n = await promptDialog("Autor de los comentarios", { label: "Nombre que se guardará en tus anotaciones:", value: app.prefs.author });
      if (n != null && n.trim()) { app.prefs.author = n.trim().slice(0, 80); app.savePrefs(); toast("Nombre de autor actualizado", { type: "ok" }); }
    } },
    { label: "Atajos de teclado", icon: "keyboard", kbd: "?", action: () => actions.shortcuts() },
    { label: "Acerca de Folio", icon: "help", action: about },
  ], { minWidth: 280 });
}

function about() {
  modal({
    title: "Acerca de Folio PDF",
    body: `<div class="flex items-start gap-4"><div class="shrink-0">${logo(48)}</div><div class="leading-relaxed text-muted">
      <p><b class="text-ink">Folio PDF 1.0</b> — visor y anotador de PDF que funciona por completo en tu navegador.</p>
      <p class="mt-2">Renderizado con PDF.js (Mozilla, Apache 2.0) y guardado de anotaciones con pdf-lib (MIT). Tus archivos nunca salen de este equipo.</p></div></div>`,
    buttons: [{ label: "Cerrar", value: true, cls: "btn-primary" }],
  });
}

/* ---------- Adaptación móvil: cerrar paneles flotantes al tocar fuera ---------- */
function initResponsive() {
  // Al cruzar el punto de corte, los paneles pasan de acoplados a flotantes (y al revés).
  matchMedia("(max-width: 767px)").addEventListener("change", (e) => {
    if (e.matches) { actions.toggleToolsPanel(false); actions.showPanel(null, { silent: true }); }
    else { actions.toggleToolsPanel(app.prefs.toolsPanel !== false); if (app.prefs.rightPanel) actions.showPanel(app.prefs.rightPanel); }
  });
  document.addEventListener("pointerdown", (e) => {
    if (innerWidth >= 768) return;
    const tp = $("#toolsPanel"), rp = $("#rightPanel");
    if (!tp.hidden && !tp.contains(e.target) && !e.target.closest("#btnToolsPanel,.menu")) actions.toggleToolsPanel(false);
    if (!rp.hidden && !rp.contains(e.target) && !e.target.closest("#btnMore,.menu,[role=dialog]")) actions.showPanel(null);
  });
}

function init() {
  hydrateIcons();
  initTooltips();
  applyTheme();
  mq.addEventListener("change", applyTheme);

  // Cada pestaña nueva recibe su capa de anotaciones
  app.bus.on("tab-created", attachAnnotLayer);

  initFiles();
  initDocumentTools();
  initPageOrganizer();
  initPageExport();
  initTextEditing();
  initPageNumbers();
  initHome();
  initViewerUI();
  initAnnotUI();
  initSidePanels();
  initToolsPanel();
  initSearch();
  initPrint();
  initProperties();
  initShortcuts();
  initResponsive();
  actions.activate = activate;
  actions.renderTabs = renderTabs;

  $("#btnMenu").onclick = (e) => mainMenu(e.currentTarget);
  $("#tabHome").onclick = () => activate(null);
  $("#btnOpenTop").onclick = () => actions.open();
  $("#btnHelp").onclick = () => actions.shortcuts();
  $("#btnTheme").onclick = () => setTheme(document.documentElement.classList.contains("dark") ? "light" : "dark");

  addEventListener("beforeunload", (e) => {
    if (app.tabs.some((t) => t.dirty)) { e.preventDefault(); e.returnValue = ""; }
  });

  initSession();
  // Abrir un PDF pasado por URL (?file=ruta relativa del mismo origen), útil para pruebas.
  const f = new URLSearchParams(location.search).get("file");
  if (f && !/^[a-z]+:/i.test(f)) {
    fetch(f, { mode: "same-origin", redirect: "error" }).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
      .then((b) => import("./ui/workspace.js").then((m) => m.openDocument({ name: f.split("/").pop(), bytes: new Uint8Array(b) })))
      .catch((e) => toast(`No se pudo cargar ${f}: ${e.message}`, { type: "error" }));
  } else { void restoreSession(); }
  window.folio = { app, actions }; // acceso de depuración / pruebas
}

init();
