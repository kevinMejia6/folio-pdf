// Riel y panel derecho: miniaturas, marcadores, comentarios y adjuntos.
import { app, actions } from "../core/state.js";
import { $, html, esc, formatWhen, formatBytes, openMenu, toast } from "./dom.js";
import { icon } from "./icons.js";

const PANELS = {
  comments: { title: "Comentarios", icon: "comments" },
  thumbs: { title: "Miniaturas de página", icon: "pages" },
  bookmarks: { title: "Marcadores", icon: "bookmark" },
  attachments: { title: "Archivos adjuntos", icon: "clip" },
};
const TYPE_LABEL = { highlight: "Resaltado", underline: "Subrayado", strikeout: "Tachado", ink: "Dibujo", note: "Nota" };
const TYPE_ICON = { highlight: "highlight", underline: "underline", strikeout: "strike", ink: "draw", note: "note" };
let current = null;
const cache = new WeakMap(); // tab -> { thumbs, bookmarks, attachments }

function store(tab) { if (!cache.has(tab)) cache.set(tab, {}); return cache.get(tab); }

function renderRail() {
  const rail = $("#rightRail");
  rail.innerHTML = Object.entries(PANELS).map(([k, p]) =>
    `<button class="rail-btn" data-panel="${k}" aria-pressed="${current === k}" data-tip="${p.title}" data-tip-pos="left" aria-label="${p.title}">${icon(p.icon)}</button>`).join("")
    + `<span class="w-6 h-px bg-line my-1"></span>
       <button class="rail-btn" data-act="props" data-tip="Propiedades del documento" data-tip-pos="left" aria-label="Propiedades">${icon("info")}</button>`;
}

export function showPanel(name, { toggle = false, silent = false } = {}) {
  if (toggle && current === name) name = null;
  current = name;
  if (innerWidth >= 768 && !silent) { app.prefs.rightPanel = name; app.savePrefs(); }
  renderRail();
  const panel = $("#rightPanel");
  panel.hidden = !name || !app.active;
  if (panel.hidden) { setTimeout(() => app.active?.viewer.update(), 0); return; }
  $("#rightTitle").textContent = PANELS[name].title;
  $("#rightActions").innerHTML = `<button class="ibtn" data-close-right aria-label="Cerrar panel">${icon("x")}</button>`;
  const body = $("#rightBody");
  body.replaceChildren();
  const tab = app.active;
  if (name === "thumbs") body.append(thumbsFor(tab));
  if (name === "bookmarks") body.append(bookmarksFor(tab));
  if (name === "attachments") body.append(attachmentsFor(tab));
  if (name === "comments") body.append(commentsFor(tab));
  setTimeout(() => app.active?.viewer.update(), 0);
}

/* ---------------- Miniaturas ---------------- */
function thumbsFor(tab) {
  const s = store(tab);
  if (s.thumbs && s.thumbsRot === tab.rotation) { setTimeout(() => markCurrentThumb(tab, true)); return s.thumbs; }
  s.thumbsRot = tab.rotation;
  const root = html('<div class="absolute inset-0 overflow-auto scroll-thin px-3 py-2 grid grid-cols-2 gap-x-2 content-start"></div>');
  const W = 104;
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) { io.unobserve(en.target); renderThumb(tab, en.target, W); }
  }, { root, rootMargin: "300px 0px" });
  tab.pdf.getPage(1).then((p) => {
    const vp = p.getViewport({ scale: 1, rotation: tab.rotation });
    const ratio = vp.height / vp.width;
    const frag = document.createDocumentFragment();
    for (let i = 1; i <= tab.numPages; i++) {
      const t = html(`<button class="thumb" data-page="${i}" aria-label="Página ${i}">
        <span class="frame" style="width:${W}px;height:${Math.round(W * ratio)}px"></span><span class="num">${i}</span></button>`);
      frag.append(t);
      io.observe(t);
    }
    root.append(frag);
    markCurrentThumb(tab, true);
  });
  root.addEventListener("click", (e) => { const t = e.target.closest(".thumb"); if (t) tab.goToPage(+t.dataset.page); });
  s.thumbs = root;
  return root;
}
async function renderThumb(tab, node, W) {
  try {
    const page = await tab.pdf.getPage(+node.dataset.page);
    const vp0 = page.getViewport({ scale: 1, rotation: tab.rotation });
    const dpr = Math.min(2, devicePixelRatio || 1);
    const vp = page.getViewport({ scale: (W / vp0.width) * dpr, rotation: tab.rotation });
    const c = document.createElement("canvas");
    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    c.style.width = `${W}px`; c.style.height = `${Math.round(vp0.height * (W / vp0.width))}px`;
    await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
    const f = node.querySelector(".frame");
    f.style.height = c.style.height;
    f.replaceChildren(c);
  } catch (e) { if (e?.name !== "RenderingCancelledException") console.warn(e); }
}
function markCurrentThumb(tab, scroll) {
  const root = store(tab).thumbs;
  if (!root) return;
  root.querySelector(".thumb.is-current")?.classList.remove("is-current");
  const cur = root.querySelector(`.thumb[data-page="${tab.page}"]`);
  cur?.classList.add("is-current");
  if (scroll && cur && root.isConnected) cur.scrollIntoView({ block: "nearest" });
}

/* ---------------- Marcadores ---------------- */
function bookmarksFor(tab) {
  const s = store(tab);
  if (s.bookmarks) return s.bookmarks;
  const root = html('<div class="absolute inset-0 overflow-auto scroll-thin p-2"><div class="p-4 text-muted text-sm2">Cargando…</div></div>');
  tab.pdf.getOutline().then((outline) => {
    root.replaceChildren();
    if (!outline?.length) {
      root.append(html(`<div class="p-6 text-center text-muted text-sm2"><div class="mx-auto mb-2 w-9 h-9 text-subtle">${icon("bookmark")}</div>Este documento no tiene marcadores.</div>`));
      return;
    }
    const build = (items, depth) => {
      const wrap = document.createElement("div");
      wrap.className = depth ? "bm-children" : "";
      for (const it of items) {
        const has = it.items?.length > 0;
        const node = html(`<div class="bm-node ${depth === 0 && it.items?.length && items.length < 12 ? "is-open" : ""}">
          <div class="bm-row" style="padding-left:${depth * 14 + 2}px" role="treeitem" tabindex="0">
            <span class="bm-toggle">${has ? icon("chevR") : ""}</span>
            <span class="pt-0.5 leading-snug ${it.bold ? "font-semibold" : ""} ${it.italic ? "italic" : ""}">${esc(it.title || "(sin título)")}</span>
          </div></div>`);
        const row = node.firstElementChild;
        row.addEventListener("click", (e) => {
          if (e.target.closest(".bm-toggle") && has) { node.classList.toggle("is-open"); return; }
          root.querySelector(".bm-row.is-current")?.classList.remove("is-current");
          row.classList.add("is-current");
          if (it.dest) tab.linkService.goToDestination(it.dest);
          else if (it.url) window.open(it.url, "_blank", "noopener,noreferrer");
          if (innerWidth < 768) showPanel(null);
        });
        row.addEventListener("keydown", (e) => {
          if (e.key === "Enter") row.click();
          if (e.key === "ArrowRight" && has) node.classList.add("is-open");
          if (e.key === "ArrowLeft") node.classList.remove("is-open");
        });
        if (has) node.append(build(it.items, depth + 1));
        wrap.append(node);
      }
      return wrap;
    };
    root.append(build(outline, 0));
  });
  s.bookmarks = root;
  return root;
}

/* ---------------- Adjuntos ---------------- */
function attachmentsFor(tab) {
  const s = store(tab);
  if (s.attachments) return s.attachments;
  const root = html('<div class="absolute inset-0 overflow-auto scroll-thin p-2"></div>');
  tab.pdf.getAttachments().then((att) => {
    const list = Object.values(att || {});
    if (!list.length) {
      root.append(html(`<div class="p-6 text-center text-muted text-sm2"><div class="mx-auto mb-2 w-9 h-9 text-subtle">${icon("clip")}</div>Este documento no tiene archivos adjuntos.</div>`));
      return;
    }
    for (const a of list) {
      const name = a.filename || "adjunto";
      const row = html(`<div class="flex items-center gap-2 px-2 py-2 rounded-md hover:bg-hover">
        <span class="w-5 h-5 text-muted shrink-0">${icon("file")}</span>
        <span class="flex-1 min-w-0"><span class="block truncate text-sm2">${esc(name)}</span><span class="text-2xs text-muted">${formatBytes(a.content?.byteLength)}</span></span>
        <button class="ibtn" aria-label="Guardar adjunto" data-tip="Guardar adjunto">${icon("download")}</button></div>`);
      row.querySelector("button").onclick = () => {
        const url = URL.createObjectURL(new Blob([a.content]));
        Object.assign(document.createElement("a"), { href: url, download: name }).click();
        setTimeout(() => URL.revokeObjectURL(url), 20000);
      };
      root.append(row);
    }
  });
  s.attachments = root;
  return root;
}

/* ---------------- Comentarios ---------------- */
function annotTop(a) {
  if (a.point) return a.point[1];
  if (a.quads) return Math.max(...a.quads.map((q) => q[1]));
  if (a.paths) return Math.max(...a.paths.flatMap((p) => p.filter((_, i) => i % 2)));
  return 0;
}

function commentsFor(tab) {
  const root = html(`<div class="absolute inset-0 flex flex-col">
    <div class="flex items-center gap-1 px-3 py-2 border-b border-line">
      <button class="btn-quiet h-7 px-2 gap-1 text-xs2" data-add-note>${icon("note", "w-4 h-4")} Añadir nota</button>
      <span class="flex-1"></span><span class="text-2xs text-muted" data-count></span>
    </div>
    <div class="flex-1 overflow-auto scroll-thin p-2 flex flex-col gap-2" data-list></div></div>`);
  const list = root.querySelector("[data-list]");
  const render = () => {
    const items = tab.annots.filter((a) => Object.hasOwn(TYPE_LABEL, a.type)).sort((a, b) => a.page - b.page || annotTop(b) - annotTop(a));
    root.querySelector("[data-count]").textContent = `${items.length} ${items.length === 1 ? "comentario" : "comentarios"}`;
    if (!items.length) {
      list.innerHTML = `<div class="p-6 text-center text-muted text-sm2"><div class="mx-auto mb-2 w-9 h-9 text-subtle">${icon("comments")}</div>
        Aún no hay comentarios.<br>Usa las herramientas de la izquierda para resaltar, subrayar, dibujar o añadir notas.</div>`;
      return;
    }
    list.replaceChildren(...items.map((a) => card(tab, a)));
  };
  root.querySelector("[data-add-note]").onclick = () => { actions.setTool("note"); toast("Haz clic en la página donde quieras colocar la nota."); };
  render();
  root._render = render;
  return root;
}

function card(tab, a) {
  const sel = tab.selectedAnnot === a.id;
  const c = html(`<div class="rounded-lg border ${sel ? "border-accent ring-1 ring-accent" : "border-line"} bg-panel p-2.5 cursor-pointer" data-id="${a.id}">
    <div class="flex items-center gap-2">
      <span class="w-6 h-6 rounded-full flex items-center justify-center shrink-0" style="background:${a.color}33;color:${a.color}">${icon(TYPE_ICON[a.type], "w-3.5 h-3.5")}</span>
      <div class="min-w-0 flex-1 leading-tight">
        <div class="text-xs2 font-semibold truncate">${esc(a.author || "Usuario")}</div>
        <div class="text-2xs text-muted">${TYPE_LABEL[a.type]} · Pág. ${a.page} · ${formatWhen(Date.parse(a.modified))}</div>
      </div>
      <button class="ibtn h-7 min-w-[1.75rem]" data-menu aria-label="Opciones">${icon("more")}</button>
    </div>
    ${a.text ? `<div class="mt-2 text-xs2 text-muted border-l-2 pl-2 line-clamp-3" style="border-color:${a.color}">${esc(a.text)}</div>` : ""}
    <textarea class="mt-2 w-full resize-none rounded-md border border-transparent hover:border-line focus:border-accent outline-none px-2 py-1 text-sm2 min-h-[2rem]" rows="1" placeholder="Añadir comentario…">${esc(a.contents)}</textarea>
  </div>`);
  const ta = c.querySelector("textarea");
  const fit = () => { ta.style.height = "auto"; ta.style.height = `${ta.scrollHeight + 2}px`; };
  requestAnimationFrame(fit);
  ta.addEventListener("input", fit);
  ta.addEventListener("change", () => { if (ta.value !== a.contents) tab.updateAnnot(a.id, { contents: ta.value }); });
  ta.addEventListener("keydown", (e) => { if (e.key === "Escape") ta.blur(); e.stopPropagation(); });
  c.addEventListener("click", (e) => {
    if (e.target.closest("[data-menu]")) {
      openMenu(e.target.closest("[data-menu]"), [
        { label: "Ir a la anotación", icon: "eye", action: () => reveal(tab, a) },
        { label: "Eliminar", icon: "trash", action: () => tab.removeAnnot(a.id) },
      ], { align: "right" });
      return;
    }
    if (e.target === ta) return;
    reveal(tab, a);
  });
  return c;
}

function reveal(tab, a) {
  const pv = tab.viewer.getPageView(a.page - 1);
  const vp = pv.viewport;
  let x = 0, y = 0;
  if (a.point) [x, y] = a.point;
  else if (a.quads) [x, y] = [a.quads[0][0], a.quads[0][1]];
  else if (a.paths) [x, y] = [a.paths[0][0], a.paths[0][1]];
  tab.viewer.scrollPageIntoView({ pageNumber: a.page, destArray: [null, { name: "XYZ" }, x - 40, y + 60, null], allowNegativeOffset: true });
  void vp;
  actions.selectAnnot(a.id);
}

function focusComment(id, focusText = true) {
  if (current !== "comments") showPanel("comments");
  const body = $("#rightBody");
  const c = body.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (!c) return;
  c.scrollIntoView({ block: "nearest" });
  if (focusText) c.querySelector("textarea")?.focus();
}

function refreshComments(tab) {
  if (current !== "comments" || tab !== app.active) return;
  const root = $("#rightBody").firstElementChild;
  if (root?._render) {
    const focused = document.activeElement?.closest?.("[data-id]")?.dataset.id;
    const isTa = document.activeElement?.tagName === "TEXTAREA";
    root._render();
    if (focused && isTa) root.querySelector(`[data-id="${CSS.escape(focused)}"] textarea`)?.focus();
  }
}

export function initSidePanels() {
  current = innerWidth >= 768 ? app.prefs.rightPanel : null;
  renderRail();
  $("#rightRail").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.panel) showPanel(b.dataset.panel, { toggle: true });
    if (b.dataset.act === "props") actions.properties();
  });
  $("#rightActions").addEventListener("click", (e) => { if (e.target.closest("[data-close-right]")) showPanel(null); });
  app.bus.on("active", (tab) => { if (tab) showPanel(current); });
  app.bus.on("tab-created", (tab) => {
    tab.events.on("page", () => tab === app.active && markCurrentThumb(tab, current === "thumbs"));
    tab.events.on("annots", () => refreshComments(tab));
    tab.events.on("content", () => {
      store(tab).thumbs = null;
      if (tab === app.active && current === "thumbs") showPanel("thumbs", { silent: true });
    });
    tab.events.on("rotation", () => { const s = store(tab); s.thumbs = null; if (tab === app.active && current === "thumbs") showPanel("thumbs"); });
  });
  app.bus.on("annot-selected", ({ tab }) => refreshComments(tab));
  app.bus.on("tab-closed", (tab) => cache.delete(tab));
  Object.assign(actions, { showPanel, focusComment, togglePanel: () => showPanel(current ? null : app.prefs.rightPanel || "thumbs") });
}
