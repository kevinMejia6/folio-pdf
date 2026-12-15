// Buscador flotante con resultados resaltados (PDFFindController de PDF.js).
import { app, actions } from "../core/state.js";
import { $, openMenu, debounce } from "./dom.js";
import { icon } from "./icons.js";

const opts = { caseSensitive: false, entireWord: false, matchDiacritics: false };
let box, input, label;

function dispatch(type, findPrevious = false) {
  const tab = app.active;
  if (!tab) return;
  const query = input.value;
  if (!query) { tab.eventBus.dispatch("findbarclose", { source: box }); label.textContent = ""; return; }
  tab.eventBus.dispatch("find", { source: box, type, query, ...opts, highlightAll: true, findPrevious });
}

function setLabel({ current = 0, total = 0 } = {}, state) {
  if (!input.value) { label.textContent = ""; return; }
  if (state === 3 && !total) { label.textContent = "Buscando…"; return; }
  if (!total) { label.textContent = "Sin resultados"; label.classList.add("text-danger"); return; }
  label.classList.remove("text-danger");
  label.textContent = `${current || "—"} de ${total}${total >= 1000 ? "+" : ""}`;
}

export function openSearch() {
  if (!app.active) return;
  box.hidden = false;
  input.focus(); input.select();
  if (input.value) dispatch("again");
}
export function closeSearch(tab = app.active) {
  if (box.hidden) return false;
  box.hidden = true;
  tab?.eventBus.dispatch("findbarclose", { source: box });
  tab?.container.focus({ preventScroll: true });
  return true;
}

export function initSearch() {
  box = $("#searchBox");
  box.innerHTML = `
    <div class="flex items-center gap-1">
      <div class="relative flex-1 min-w-0">
        <span class="absolute left-2 top-1/2 -translate-y-1/2 w-4 h-4 text-subtle">${icon("search")}</span>
        <input id="findInput" type="search" class="field w-full pl-8 pr-20" placeholder="Buscar texto" aria-label="Buscar texto" autocomplete="off" spellcheck="false">
        <span id="findCount" class="absolute right-2 top-1/2 -translate-y-1/2 text-2xs text-muted tabular-nums pointer-events-none" aria-live="polite"></span>
      </div>
      <button class="ibtn" id="findPrev" data-tip="Anterior (Mayús+Intro)" aria-label="Resultado anterior">${icon("chevU")}</button>
      <button class="ibtn" id="findNext" data-tip="Siguiente (Intro)" aria-label="Resultado siguiente">${icon("chevD")}</button>
      <button class="ibtn" id="findOpts" data-tip="Opciones" aria-label="Opciones de búsqueda" aria-haspopup="menu">${icon("more")}</button>
      <button class="ibtn" id="findClose" data-tip="Cerrar (Esc)" aria-label="Cerrar búsqueda">${icon("x")}</button>
    </div>`;
  input = $("#findInput");
  label = $("#findCount");
  const live = debounce(() => dispatch(""), 180);
  input.addEventListener("input", live);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); dispatch("again", e.shiftKey); }
    if (e.key === "Escape") { e.preventDefault(); closeSearch(); }
  });
  $("#findNext").onclick = () => dispatch("again", false);
  $("#findPrev").onclick = () => dispatch("again", true);
  $("#findClose").onclick = () => closeSearch();
  $("#findOpts").onclick = (e) => openMenu(e.currentTarget, [
    { label: "Coincidir mayúsculas y minúsculas", checked: opts.caseSensitive, action: () => { opts.caseSensitive = !opts.caseSensitive; dispatch(""); } },
    { label: "Solo palabras completas", checked: opts.entireWord, action: () => { opts.entireWord = !opts.entireWord; dispatch(""); } },
    { label: "Distinguir acentos", checked: opts.matchDiacritics, action: () => { opts.matchDiacritics = !opts.matchDiacritics; dispatch(""); } },
  ], { align: "right", minWidth: 270 });

  app.bus.on("tab-created", (tab) => {
    tab.eventBus.on("updatefindmatchescount", ({ matchesCount }) => tab === app.active && setLabel(matchesCount));
    tab.eventBus.on("updatefindcontrolstate", ({ state, matchesCount }) => tab === app.active && setLabel(matchesCount, state));
  });
  app.bus.on("deactivate", (tab) => closeSearch(tab));
  Object.assign(actions, {
    search: openSearch, closeSearch,
    findNext: (prev) => { if (box.hidden || !input.value) openSearch(); else dispatch("again", prev); },
  });
}
