// Atajos de teclado (inspirados en los de Acrobat Reader) y su diálogo de ayuda.
import { app, actions } from "../core/state.js";
import { isTyping, menuIsOpen, modal, kbd, esc } from "./dom.js";
import { activate, closeTab } from "./workspace.js";

export const SHORTCUTS = [
  ["Archivo", [
    ["Mod+O", "Abrir archivo"], ["Mod+S", "Guardar"], ["Mod+Shift+S", "Guardar como…"], ["Mod+P", "Imprimir"],
    ["Alt+W", "Cerrar pestaña"], ["Alt+1…9", "Ir a la pestaña n.º (Alt+0: Inicio)"], ["Mod+D", "Propiedades del documento"],
  ]],
  ["Navegación", [
    ["→ / ←", "Página siguiente / anterior"], ["Inicio / Fin", "Primera / última página"], ["Av Pág / Re Pág", "Desplazar una pantalla"],
    ["Mod+Shift+N", "Ir a la página…"], ["Mod+F", "Buscar texto"], ["F3 / Mayús+F3", "Siguiente / anterior resultado"],
  ]],
  ["Vista", [
    ["Mod+= / Mod+-", "Ampliar / reducir"], ["Mod+0", "Ajustar página completa"], ["Mod+1", "Tamaño real"], ["Mod+2", "Ajustar al ancho"],
    ["Mod+Shift+= / Mod+Shift+-", "Girar a la derecha / izquierda"], ["Mod+L", "Pantalla completa"], ["Mod+H", "Modo lectura"],
    ["F4", "Mostrar u ocultar panel derecho"], ["Mayús+F4", "Mostrar u ocultar herramientas"],
  ]],
  ["Herramientas", [
    ["V", "Seleccionar texto"], ["H", "Mano"], ["N", "Añadir nota"], ["U", "Resaltar texto"], ["D", "Dibujar"],
    ["Supr", "Eliminar anotación seleccionada"], ["Mod+Z / Mod+Shift+Z", "Deshacer / rehacer"], ["Esc", "Volver a Seleccionar / cerrar"],
  ]],
];

export function showShortcuts() {
  const body = `<div class="grid sm:grid-cols-2 gap-x-8">${SHORTCUTS.map(([g, list]) => `
    <div><h3 class="mt-3 mb-1 text-xs2 font-semibold uppercase tracking-wide text-subtle">${g}</h3>
    ${list.map(([k, d]) => `<div class="flex items-center justify-between gap-3 py-1 border-b border-line last:border-0">
      <span>${esc(d)}</span><kbd class="shrink-0 px-1.5 py-0.5 rounded border border-line bg-hover text-2xs font-sans">${esc(kbd(k))}</kbd></div>`).join("")}</div>`).join("")}</div>
    <p class="mt-4 text-2xs text-muted">Algunos atajos del sistema (como Ctrl+W o Ctrl+Tab) los reserva el navegador; por eso Folio usa Alt+W y Alt+número.</p>`;
  modal({ title: "Atajos de teclado", body, width: 760 });
}

export function initShortcuts() {
  actions.shortcuts = showShortcuts;
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || menuIsOpen() || document.querySelector('[role="dialog"]')) return;
    const mod = e.ctrlKey || e.metaKey;
    const tab = app.active;
    const k = e.key;
    const typing = isTyping();
    const stop = () => { e.preventDefault(); e.stopPropagation(); };

    // Globales (funcionan también sin documento)
    if (mod && !e.shiftKey && k.toLowerCase() === "o") { stop(); actions.open(); return; }
    if (e.altKey && !mod && /^Digit\d$/.test(e.code)) {
      stop(); const n = +e.code.slice(5);
      activate(n === 0 ? null : app.tabs[n - 1] || app.active); return;
    }
    if (!typing && !mod && k === "?") { stop(); showShortcuts(); return; }
    if (!tab) return;

    if (mod) {
      const lk = k.toLowerCase();
      if (lk === "s") { stop(); e.shiftKey ? actions.saveAs() : actions.save(); return; }
      if (lk === "p") { stop(); actions.print(); return; }
      if (lk === "f") { stop(); actions.search(); return; }
      if (lk === "g") { stop(); actions.findNext(e.shiftKey); return; }
      if (lk === "d") { stop(); actions.properties(); return; }
      if (lk === "l") { stop(); actions.fullscreen(); return; }
      if (lk === "h") { stop(); actions.readingMode(); return; }
      if (lk === "n" && e.shiftKey) { stop(); document.getElementById("pageInput").focus(); return; }
      if (e.shiftKey && (k === "+" || k === "=" || e.code === "Equal")) { stop(); tab.rotate(90); return; }
      if (e.shiftKey && (k === "-" || k === "_" || e.code === "Minus")) { stop(); tab.rotate(-90); return; }
      if (k === "+" || k === "=" || e.code === "NumpadAdd") { stop(); tab.zoomBy(1); return; }
      if (k === "-" || e.code === "NumpadSubtract") { stop(); tab.zoomBy(-1); return; }
      if (k === "0") { stop(); tab.setScale("page-fit"); return; }
      if (k === "1") { stop(); tab.setScale("page-actual"); return; }
      if (k === "2") { stop(); tab.setScale("page-width"); return; }
      if (!typing && lk === "z") { stop(); e.shiftKey ? tab.redo() : tab.undo(); return; }
      if (!typing && lk === "y") { stop(); tab.redo(); return; }
      return;
    }
    if (e.altKey && e.code === "KeyW") { stop(); closeTab(tab); return; }
    if (k === "F3") { stop(); actions.findNext(e.shiftKey); return; }
    if (k === "F4") { stop(); e.shiftKey ? actions.toggleToolsPanel() : actions.togglePanel(); return; }
    if (typing) return;

    if (k === "Escape") {
      if (document.fullscreenElement) return;
      if (actions.closeSearch()) return stop();
      if (document.body.classList.contains("reading-mode")) { stop(); actions.readingMode(); return; }
      if (tab.selectedAnnot) { actions.selectAnnot(null); return stop(); }
      if (app.tool !== "select") { actions.setTool("select"); return stop(); }
      return;
    }
    if ((k === "Delete" || k === "Backspace") && tab.selectedAnnot) { stop(); tab.removeAnnot(tab.selectedAnnot); return; }
    const toolKeys = { v: "select", h: "hand", n: "note", u: "highlight", d: "draw" };
    if (!e.altKey && toolKeys[k.toLowerCase()] && k.length === 1) { stop(); actions.setTool(toolKeys[k.toLowerCase()]); return; }

    const single = tab.layout === "single" || document.fullscreenElement === tab.container;
    const c = tab.container;
    if (k === "ArrowRight" && (single || c.scrollWidth <= c.clientWidth + 1)) { stop(); tab.nextPage(); return; }
    if (k === "ArrowLeft" && (single || c.scrollWidth <= c.clientWidth + 1)) { stop(); tab.prevPage(); return; }
    if (k === "Home") { stop(); tab.goToPage(1); return; }
    if (k === "End") { stop(); tab.goToPage(tab.numPages); return; }
    if (k === "PageDown" || k === "PageUp" || (k === " " && document.activeElement !== c)) {
      stop();
      const down = k === "PageDown" || (k === " " && !e.shiftKey);
      if (single) down ? tab.nextPage() : tab.prevPage();
      else c.scrollBy({ top: (down ? 1 : -1) * c.clientHeight * 0.9 });
      return;
    }
    if ((k === "ArrowDown" || k === "ArrowUp") && single) { stop(); k === "ArrowDown" ? tab.nextPage() : tab.prevPage(); }
  });
}
