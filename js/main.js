// Punto de entrada de Folio PDF.
import { app, actions } from "./core/state.js";
import { $, $$, initTooltips, openMenu, promptDialog, modal, toast } from "./ui/dom.js";
import { icon, logo } from "./ui/icons.js";
import { activate, closeTab, renderTabs } from "./ui/workspace.js";
import { initSession, restoreSession } from "./ui/session.js";
import { initFiles } from "./ui/files.js";
import { initInstall, installApp } from "./ui/install.js";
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
  const item = (label, icon, action, kbd, needsDoc = true) => ({ label, icon, action, kbd, disabled: needsDoc && !tab });
  const recents = (actions.getRecents?.() || []).slice(0, 5);
  const groups = [
    ["Archivo", "folder", [
      item("Abrir PDF local…", "folder", () => actions.open(), "Mod+O", false),
      item("Documentos en el servidor", "server", () => { activate(null); actions.refreshServerPdfs?.(); }, null, false),
      { sep: true },
      item(tab?.serverFile ? "Guardar en el servidor" : "Guardar en el servidor…", "cloudUp", () => actions.saveToServer(), tab?.serverFile ? "Mod+S" : null),
      ...(tab?.serverFile ? [item("Guardar en el servidor como…", "cloudUp", () => actions.saveToServerAs())] : []),
      ...(!tab?.serverFile ? [
        item("Guardar local", "save", () => actions.saveLocal(), "Mod+S"),
        item("Guardar como…", "save", () => actions.saveAs(), "Mod+Shift+S"),
      ] : [
        item("Guardar copia local como…", "save", () => actions.saveAs(), "Mod+Shift+S"),
      ]),
      item("Descargar una copia", "download", () => actions.download()),
      item("Imprimir…", "print", () => actions.print(), "Mod+P"),
      item("Cerrar pestaña", "x", () => closeTab(), "Alt+W"),
      ...(recents.length ? [{ sep: true }, { header: "Recientes" }, ...recents.map(r => item(r.name, "file", () => actions.openRecent(r.id), null, false))] : [])
    ]],
    ["Editar y firmar", "text", [
      item("Editar texto e imágenes", "text", () => actions.editPdf()),
      item("Comentar", "note", () => actions.openCommentPanel()),
      item("Rellenar formulario", "form", () => actions.openFillPanel()),
      item("Agregar firma", "draw", () => actions.signature())
    ]],
    ["Páginas y foliado", "numbers", [
      item("Numerar páginas", "numbers", () => actions.pageNumbers()),
      item("Pie de página", "footer", () => actions.footer()),
      item("Organizar páginas", "layout", () => actions.organizePages()),
      item("Extraer o dividir PDF", "pages", () => actions.exportPages()),
      item("Unir PDF", "pages", () => actions.merge(), null, false)
    ]],
    ["Convertir archivos", "file", [
      item("PDF a Word", "file", () => actions.pdfWord(), null, false),
      item("Word a PDF", "file", () => actions.wordPdf(), null, false),
      item("Imágenes a PDF", "pages", () => actions.imagesPdf(), null, false)
    ]],
    ["Vista y navegación", "book", [
      item("Buscar texto", "search", () => actions.search(), "Mod+F"),
      item("Miniaturas", "pages", () => actions.showPanel("thumbs")),
      item("Marcadores", "bookmark", () => actions.showPanel("bookmarks")),
      item("Pantalla completa", "fullscreen", () => actions.fullscreen()),
      item("Propiedades", "info", () => actions.properties(), "Mod+D")
    ]],
    ["Preferencias y ayuda", "help", [
      { header: "Tema" },
      { label: "Claro", checked: app.prefs.theme === "light", action: () => setTheme("light") },
      { label: "Oscuro", checked: app.prefs.theme === "dark", action: () => setTheme("dark") },
      { label: "Usar el del sistema", checked: app.prefs.theme === "system", action: () => setTheme("system") },
      { sep: true },
      item("Autor de comentarios…", "user", async () => {
        const n = await promptDialog("Autor de los comentarios", { label: "Nombre que se guardará en tus anotaciones:", value: app.prefs.author });
        if (n != null && n.trim()) { app.prefs.author = n.trim().slice(0, 80); app.savePrefs(); toast("Nombre de autor actualizado", { type: "ok" }); }
      }, null, false),
      item("Atajos de teclado", "keyboard", () => actions.shortcuts(), "?", false),
      item("Acerca de BTECH PDF", "help", about, null, false)
    ]]
  ];
  const showGroup = (name, items) => openMenu(anchor, [
    { label: "Volver al menú principal", icon: "chevL", action: showRoot },
    { sep: true }, { header: name }, ...items
  ], { minWidth: 300 });
  const showRoot = () => openMenu(anchor, [
    { header: "BTECH PDF · Menú principal" },
    item("Abrir PDF…", "folder", () => actions.open(), "Mod+O", false),
    item(tab?.serverFile ? "Guardar en el servidor" : "Guardar en el servidor…", "cloudUp", () => actions.saveToServer(), tab?.serverFile ? "Mod+S" : null),
    item(tab?.serverFile ? "Descargar copia local" : "Guardar local", tab?.serverFile ? "download" : "save", () => actions.saveLocal(), tab?.serverFile ? null : "Mod+S"),
    item("Instalar aplicación", "download", installApp, null, false),
    { sep: true }, { header: "Categorías" },
    ...groups.map(([name, ico, items]) => ({ label: name + "  ›", icon: ico, action: () => showGroup(name, items) }))
  ], { minWidth: 300 });
  showRoot();
}

function about() {
  modal({
    title: "Acerca de Folio PDF",
    body: `<div class="flex items-start gap-4"><div class="shrink-0">${logo(48)}</div><div class="leading-relaxed text-muted">
      <p><b class="text-ink">BTECH PDF 1.0</b> — visor y anotador de PDF que funciona por completo en tu navegador.</p>
      <p class="mt-2">Renderizado con PDF.js (Mozilla, Apache 2.0) y guardado de anotaciones con pdf-lib (MIT). Procesamiento en tu navegador con almacenamiento privado en tu servidor.</p></div></div>`,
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
  initInstall();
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
