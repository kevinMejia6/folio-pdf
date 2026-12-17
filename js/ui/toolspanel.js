// Panel izquierdo "Todas las herramientas" con vistas de detalle (Comentar, Rellenar formulario).
import { app, actions } from "../core/state.js";
import { $, html, esc } from "./dom.js";
import { icon } from "./icons.js";
import { TOOLS } from "./viewer-ui.js";

const LIST = [
  { id: "imagesPdf", label: "Imágenes a PDF", desc: "Une fotos en un solo documento", icon: "pages", color: "#0E7490" },
  { id: "comment", label: "Comentar", desc: "Notas, resaltados y dibujos", icon: "note", color: "#B45309" },
  { id: "fill", label: "Rellenar formulario", desc: "Completa los campos del PDF", icon: "form", color: "#7C3AED" },
  { id: "text", label: "Editar PDF", desc: "Haz clic para editar texto o imágenes", icon: "text", color: "#2563EB" },
  { id: "footer", label: "Pie de página", desc: "Texto y numeración en varias páginas", icon: "footer", color: "#0F766E" },
  { id: "pageNumbers", label: "Numerar páginas", desc: "Formato, posición y primer número", icon: "numbers", color: "#BE185D" },
  { id: "signature", label: "Agregar firma", desc: "Imagen PNG o JPG", icon: "draw", color: "#9333EA" },
  { id: "pdfWord", label: "PDF a Word", desc: "Conserva diseño o edita texto", icon: "file", color: "#185ABD" },
  { id: "wordPdf", label: "Word a PDF", desc: "Convierte un archivo DOCX", icon: "file", color: "#C2410C" },
  { id: "organize", label: "Organizar páginas", desc: "Inserta, mueve, gira o quita páginas", icon: "layout", color: "#047857" },
  { id: "exportPages", label: "Extraer o dividir PDF", desc: "Exporta páginas o partes del PDF", icon: "pages", color: "#A16207" },
  { id: "merge", label: "Unir PDF", desc: "Combina varios documentos", icon: "pages", color: "#4338CA" },
  { id: "search", label: "Buscar texto", desc: "Encuentra palabras o frases", icon: "search", color: "#0369A1" },
  { id: "pages", label: "Ver páginas", desc: "Miniaturas y marcadores", icon: "pages", color: "#475569" },
  { id: "print", label: "Imprimir", desc: "Con comentarios y formularios", icon: "print", color: "#52525B" },
  { id: "saveServer", label: "Guardar en el servidor", desc: "Guarda el PDF en el servidor", icon: "cloudUp", color: "#0284C7" },
  { id: "save", label: "Descargar con cambios", desc: "Guarda o descarga copia local", icon: "download", color: "#15803D" },
  { id: "props", label: "Propiedades", desc: "Metadatos del documento", icon: "info", color: "#64748B" },
];

const GROUPS = [
  ["Edición y firma", ["text", "comment", "fill", "signature"]],
  ["Páginas y foliado", ["pageNumbers", "footer", "organize", "exportPages", "merge"]],
  ["Conversión", ["pdfWord", "wordPdf", "imagesPdf"]],
  ["Navegación", ["search", "pages", "props"]],
  ["Guardar e imprimir", ["saveServer", "save", "print"]]
];
const TOOL_ALIASES = {"pageNumbers":"foliar folio numeracion correlativo numero azul","footer":"pie encabezado texto inferior numeracion","imagesPdf":"fotos imagen jpg jpeg png convertir combinar unir","merge":"juntar combinar fusionar fichas tecnicas","signature":"firmar rubrica","text":"modificar cambiar imagen texto","exportPages":"separar cortar extraer dividir","organize":"ordenar rotar eliminar insertar mover","saveServer":"servidor nube subir almacenar guardar","save":"descargar exportar guardar local","pdfWord":"docx convertir","wordPdf":"docx convertir","comment":"anotar subrayar resaltar","fill":"formulario completar","pages":"miniaturas marcadores","search":"encontrar buscar palabras"};
const normalizeSearch = value => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function renderList() {
  const host = $("#toolsList");
  const terms = normalizeSearch($("#toolSearch")?.value || "").trim().split(/\s+/).filter(Boolean);
  const groups = GROUPS.map(([name, ids]) => [name, ids.filter(id => {
    const t = LIST.find(item => item.id === id);
    const haystack = normalizeSearch([name, t.label, t.desc, TOOL_ALIASES[id] || ""].join(" "));
    return terms.every(term => haystack.includes(term));
  })]).filter(([, ids]) => ids.length);
  const count = groups.reduce((sum, [, ids]) => sum + ids.length, 0);
  $("#toolSearchStatus").textContent = terms.length ? count + (count === 1 ? " herramienta encontrada" : " herramientas encontradas") : "";
  $("#clearToolSearch").hidden = !$("#toolSearch").value;
  host.innerHTML = groups.map(([name, ids], i) => `
    <section aria-labelledby="tools-group-${i}" style="padding:5px 0 9px;border-bottom:1px solid var(--c-line);margin-bottom:8px">
      <h3 id="tools-group-${i}" class="text-muted font-semibold" style="font-size:11px;letter-spacing:.07em;text-transform:uppercase;padding:6px 10px">${name}</h3>
      ${ids.map(id => LIST.find(t => t.id === id)).map(t => `
      <button class="flex items-center gap-3 w-full px-2 py-2 rounded-lg text-left hover:bg-hover" data-open="${t.id}" title="${esc(t.desc)}">
        <span class="w-9 h-9 rounded-lg flex items-center justify-center shrink-0" style="background:${t.color};color:#fff">${icon(t.icon, "w-5 h-5")}</span>
        <span class="min-w-0"><span class="block text-sm2 font-semibold">${t.label}</span><span class="block text-2xs text-muted truncate">${t.desc}</span></span>
      </button>`).join("")}
    </section>`).join("") || '<p class="text-muted" style="padding:16px 8px;text-align:center">No encontramos herramientas. Prueba otra palabra.</p>';
}

function detail(title, bodyEl) {
  $("#toolsHome").hidden = true;
  const d = $("#toolsDetail");
  d.hidden = false;
  d.replaceChildren(html(`<div class="panel-title gap-1 pl-1"><button class="ibtn" data-back aria-label="Volver">${icon("chevL")}</button>${esc(title)}</div>`), bodyEl);
  d.querySelector("[data-back]").onclick = back;
}
function back() {
  $("#toolsDetail").hidden = true;
  $("#toolsHome").hidden = false;
  if (openDetail === "comment") actions.commentMode(false);
  openDetail = null;
}
let openDetail = null;

function commentDetail() {
  openDetail = "comment";
  actions.commentMode(true);
  const body = html(`<div class="px-2 pb-3 flex flex-col gap-0.5 overflow-auto scroll-thin"></div>`);
  const render = () => {
    body.innerHTML = ["note", "highlight", "underline", "strikeout", "draw", null, "select", "hand"].map((k) => k === null
      ? '<div class="menu-sep mx-2"></div>'
      : `<button class="flex items-center gap-3 w-full h-10 px-3 rounded-lg text-left text-sm2 ${app.tool === k ? "bg-sel text-accent font-semibold" : "hover:bg-hover"}" data-tool="${k}">
          ${icon(TOOLS[k].icon, "w-[1.125rem] h-[1.125rem]")}<span>${TOOLS[k].label}</span>${TOOLS[k].key ? `<span class="ml-auto text-2xs text-subtle">${TOOLS[k].key}</span>` : ""}</button>`).join("")
      + `<div class="menu-sep mx-2"></div>
         <button class="flex items-center gap-3 w-full h-10 px-3 rounded-lg text-left text-sm2 hover:bg-hover" data-panel>${icon("comments", "w-[1.125rem] h-[1.125rem]")}Ver lista de comentarios</button>
         <p class="px-3 pt-3 text-2xs text-muted leading-relaxed">Para resaltar, subrayar o tachar, elige la herramienta y arrastra sobre el texto. También puedes seleccionar texto y usar el menú que aparece.</p>`;
  };
  render();
  body.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b?.dataset.tool) actions.setTool(b.dataset.tool);
    if (b && "panel" in b.dataset) actions.showPanel("comments");
  });
  const off = app.bus.on("tool", () => { if (body.isConnected) render(); else off(); });
  detail("Comentar", body);
}

async function fillDetail() {
  openDetail = "fill";
  actions.setTool("select");
  const tab = app.active;
  const body = html(`<div class="flex-1 min-h-0 flex flex-col"><div class="px-4 py-6 text-muted text-sm2">Analizando formulario…</div></div>`);
  detail("Rellenar formulario", body);
  const fields = (await tab.pdf.getFieldObjects().catch(() => null)) || {};
  const hasXfa = tab.pdf.isPureXfa;
  const entries = [];
  for (const [name, arr] of Object.entries(fields)) {
    for (const f of arr) {
      if (!f.id || f.type === "button" && !f.checkBox && !f.radioButton) continue;
      if (f.page == null || f.page < 0) continue;
      entries.push({ name, id: f.id, type: f.type, page: f.page + 1, readOnly: f.readOnly });
    }
  }
  const seen = new Set();
  const uniq = entries.filter((e) => (e.type === "radiobutton" ? !seen.has(e.name) && seen.add(e.name) : true));
  const typeLbl = { text: "Texto", checkbox: "Casilla", radiobutton: "Opción", combobox: "Lista desplegable", listbox: "Lista", signature: "Firma" };
  body.innerHTML = `
    <div class="px-4 pb-3">
      ${uniq.length
        ? `<p class="text-sm2 text-muted leading-relaxed">Este documento tiene <b class="text-ink">${uniq.length}</b> campos interactivos. Haz clic en un campo de la página para escribir; los valores se guardan al descargar.</p>`
        : `<p class="text-sm2 text-muted leading-relaxed">${hasXfa ? "Este formulario usa XFA, que no se admite." : "Este documento no contiene campos de formulario interactivos (AcroForm)."}</p>`}
      <label class="flex items-center gap-2 mt-3 text-sm2 cursor-pointer select-none">
        <input type="checkbox" id="chkFieldHl" class="w-4 h-4 accent-[var(--c-accent)]" ${app.prefs.highlightFields ? "checked" : ""}> Resaltar campos
      </label>
    </div>
    <div class="flex-1 min-h-0 overflow-auto scroll-thin px-2 pb-3 border-t border-line pt-2" data-list></div>`;
  const list = body.querySelector("[data-list]");
  list.innerHTML = uniq.map((e) => `<button class="flex items-center gap-2 w-full px-2 py-1.5 rounded-md text-left hover:bg-hover" data-id="${esc(e.id)}" data-page="${e.page}">
      <span class="flex-1 min-w-0"><span class="block text-sm2 truncate">${esc(e.name)}</span><span class="block text-2xs text-muted">${typeLbl[e.type] || e.type} · Pág. ${e.page}${e.readOnly ? " · solo lectura" : ""}</span></span></button>`).join("");
  list.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-id]");
    if (!b) return;
    tab.goToPage(+b.dataset.page);
    const tryFocus = (n = 0) => {
      const elx = tab.container.querySelector(`[data-element-id="${CSS.escape(b.dataset.id)}"]`);
      if (elx) { elx.scrollIntoView({ block: "center", behavior: "smooth" }); elx.focus({ preventScroll: true }); }
      else if (n < 20) setTimeout(() => tryFocus(n + 1), 100);
    };
    tryFocus();
  });
  body.querySelector("#chkFieldHl").onchange = (e) => {
    app.prefs.highlightFields = e.target.checked; app.savePrefs();
    document.body.classList.toggle("no-field-highlight", !e.target.checked);
  };
}

function run(id) {
  if (!app.active) return;
  if (id === "comment") commentDetail();
  else if (id === "fill") fillDetail();
  else if (id === "text") actions.editPdf();
  else if (id === "footer") actions.footer();
  else if (id === "pageNumbers") actions.pageNumbers();
  else if (id === "signature") actions.signature();
  else if (id === "pdfWord") actions.pdfWord();
  else if (id === "wordPdf") actions.wordPdf();
  else if (id === "imagesPdf") actions.imagesPdf();
  else if (id === "organize") actions.organizePages();
  else if (id === "exportPages") actions.exportPages();
  else if (id === "merge") actions.merge();
  else if (id === "search") actions.search();
  else if (id === "pages") actions.showPanel("thumbs");
  else if (id === "print") actions.print();
  else if (id === "saveServer") actions.saveToServer();
  else if (id === "save") actions.saveLocal();
  else if (id === "props") actions.properties();
  if (innerWidth < 768 && (id !== "comment" && id !== "fill")) actions.toggleToolsPanel(false);
}

export function initToolsPanel() {
  const search = html(`<div style="position:sticky;top:0;z-index:5;background:var(--c-panel);padding:4px 12px 8px">
    <div style="position:relative;display:flex;align-items:center">
      <span style="position:absolute;left:10px;width:17px;height:17px;color:var(--c-muted);pointer-events:none">${icon("search")}</span>
      <input id="toolSearch" type="search" class="field" placeholder="Buscar herramientas…" aria-label="Buscar herramientas" autocomplete="off" style="width:100%;height:2.25rem;padding-left:34px;padding-right:34px;border-radius:8px">
      <button id="clearToolSearch" type="button" class="ibtn" aria-label="Limpiar búsqueda" style="position:absolute;right:2px;min-width:28px" hidden>${icon("x")}</button>
    </div>
    <div id="toolSearchStatus" role="status" class="text-muted" style="font-size:.72rem;padding-top:4px"></div>
  </div>`);
  $("#toolsList").before(search);
  const input = $("#toolSearch");
  input.addEventListener("input", renderList);
  $("#clearToolSearch").onclick = () => { input.value = ""; renderList(); input.focus(); };
  input.addEventListener("keydown", e => {
    if (e.key === "Escape" && input.value) { e.stopPropagation(); input.value = ""; renderList(); }
    if (e.key === "Enter") { e.preventDefault(); const matches = $("#toolsList").querySelectorAll("[data-open]"); if (matches.length === 1) matches[0].click(); }
  });
  renderList();
  document.body.classList.toggle("no-field-highlight", !app.prefs.highlightFields);
  $("#toolsList").addEventListener("click", (e) => { const b = e.target.closest("[data-open]"); if (b) run(b.dataset.open); });
  app.bus.on("active", (tab) => { if (openDetail === "fill" && tab) fillDetail(); });
  actions.startTool = (id) => {
    if (id === "note") { actions.toggleToolsPanel(innerWidth >= 768); commentDetail(); actions.showPanel("comments"); }
    else if (id === "fill") { actions.toggleToolsPanel(true); fillDetail(); }
    else if (id === "search") actions.search();
  };
  actions.openFillPanel = () => { actions.toggleToolsPanel(true); fillDetail(); };
  actions.openCommentPanel = () => { actions.toggleToolsPanel(true); commentDetail(); };
}
