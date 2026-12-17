// Capa de anotaciones propia sobre cada página de PDF.js.
// Las coordenadas del modelo están en espacio de usuario PDF; aquí se convierten
// con el viewport de la página (escala 1 + rotación actual) y se dibujan en un SVG
// con viewBox, de modo que el zoom no obliga a recalcular nada.
import { app, actions, PALETTE } from "../core/state.js";
import { quadGeometry } from "../core/annotations-io.js";
import { TEXT_TYPES, textFontSpec, textLayout, textPoint } from "../core/text-annotations.js";
import { $, html, esc } from "./dom.js";
import { placeSignature, renderSignature, startSignatureDrag } from "./signature-layer.js";
import { icon } from "./icons.js";

const SVGNS = "http://www.w3.org/2000/svg";
const MARKUP = new Set(["highlight", "underline", "strikeout"]);
const CAPTURE = new Set(["draw", "note", "text", "signature"]);   // herramientas que capturan el puntero sobre la página
const layers = new WeakMap(); // pageView -> {root, svg}

const vp1 = (pv) => pv.viewport.clone({ scale: 1 });

function ensureLayer(tab, pv) {
  if (!pv?.pdfPage) return null;
  let L = layers.get(pv);
  if (!L) {
    const root = document.createElement("div");
    root.className = "folio-layer";
    const svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("preserveAspectRatio", "none");
    root.append(svg);
    L = { root, svg, pv, tab };
    layers.set(pv, L);
    bindLayer(tab, L);
  }
  if (L.root.parentNode !== pv.div) pv.div.append(L.root);
  L.root.classList.toggle("is-capturing", CAPTURE.has(app.tool));
  return L;
}

function pageViews(tab) {
  const out = [];
  for (let i = 0; i < tab.numPages; i++) { const pv = tab.viewer.getPageView(i); if (pv) out.push(pv); }
  return out;
}

/* ------------------------- dibujo ------------------------- */
function el(name, attrs) {
  const n = document.createElementNS(SVGNS, name);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  return n;
}
const pt = (vp, x, y) => vp.convertToViewportPoint(x, y);

function drawLayer(tab, pv) {
  const L = ensureLayer(tab, pv);
  if (!L) return;
  const vp = vp1(pv);
  const { svg, root } = L;
  svg.setAttribute("viewBox", `0 0 ${vp.width} ${vp.height}`);
  svg.replaceChildren();
  root.querySelectorAll(".note").forEach((n) => n.remove());
  const pageNo = pv.id;
  for (const a of tab.annots) {
    if (a.page !== pageNo) continue;
    const sel = tab.selectedAnnot === a.id;
    if (a.type === "note") {
      const [x, y] = pt(vp, ...a.point);
      const n = html(`<button class="note ${sel ? "is-sel" : ""}" data-id="${a.id}" aria-label="Nota${a.contents ? ": " + esc(a.contents.slice(0, 60)) : ""}" title="${esc(a.contents || "Nota")}">${noteIcon(a.color)}</button>`);
      n.style.left = `${(x / vp.width) * 100}%`;
      n.style.top = `${(y / vp.height) * 100}%`;
      root.append(n);
      continue;
    }
    const g = el("g", { "data-id": a.id });
    if (TEXT_TYPES.has(a.type)) {
      renderText(g, vp, a, sel);
      svg.append(g);
      continue;
    }
    if (a.type === "signature") {
      renderSignature(g, vp, a, sel);
      svg.append(g);
      continue;
    }
    if (MARKUP.has(a.type)) {
      for (const q of a.quads) {
        const { tl, tr, bl, br, h } = quadGeometry(q);
        const P = [tl, tr, br, bl].map(([x, y]) => pt(vp, x, y));
        const d = `M${P.map((p) => p.join(",")).join("L")}Z`;
        if (a.type === "highlight") {
          g.append(el("path", { d, fill: a.color, "fill-opacity": a.opacity, class: "shape blend" }));
        } else {
          const w = Math.max(0.6, h / 14);
          let p0, p1;
          if (a.type === "underline") {
            const t = (w * 1.2) / (h || 1);
            p0 = pt(vp, bl[0] + (tl[0] - bl[0]) * t, bl[1] + (tl[1] - bl[1]) * t);
            p1 = pt(vp, br[0] + (tr[0] - br[0]) * t, br[1] + (tr[1] - br[1]) * t);
          } else {
            p0 = pt(vp, (tl[0] + bl[0]) / 2, (tl[1] + bl[1]) / 2);
            p1 = pt(vp, (tr[0] + br[0]) / 2, (tr[1] + br[1]) / 2);
          }
          g.append(el("path", { d, fill: "transparent", class: "shape" }));
          g.append(el("line", { x1: p0[0], y1: p0[1], x2: p1[0], y2: p1[1], stroke: a.color, "stroke-width": w, "stroke-opacity": a.opacity }));
        }
      }
    } else if (a.type === "ink") {
      for (const p of a.paths) {
        let d = "";
        for (let i = 0; i < p.length; i += 2) { const [x, y] = pt(vp, p[i], p[i + 1]); d += `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`; }
        if (p.length === 2) d += "l0.01,0";
        g.append(el("path", { d, fill: "none", stroke: "transparent", "stroke-width": a.width + 8, "stroke-linecap": "round", class: "shape hit" }));
        g.append(el("path", { d, fill: "none", stroke: a.color, "stroke-width": a.width, "stroke-opacity": a.opacity, "stroke-linecap": "round", "stroke-linejoin": "round" }));
      }
    }
    svg.append(g);
    if (sel) {
      const b = g.getBBox?.();
      if (b && b.width + b.height > 0) svg.append(el("rect", { x: b.x - 3, y: b.y - 3, width: b.width + 6, height: b.height + 6, class: "sel-box", rx: 2 }));
    }
  }
}

function renderText(group, viewport, annot, selected) {
  group.setAttribute("class", "folio-text");
  group.setAttribute("data-text-type", annot.type);
  const { height, lines } = textLayout(annot);
  const p = (x, y) => pt(viewport, ...textPoint(annot, x, y));
  const unit = viewport.userUnit;
  const [x, y] = p(0, 0), [rx, ry] = p(1, 0);
  const angle = Math.atan2(ry - y, rx - x) * 180 / Math.PI;
  group.setAttribute("transform", `translate(${x} ${y}) rotate(${angle})`);
  group.append(el("rect", {
    x: 0, y: 0, width: annot.width * unit, height: height * unit,
    class: selected ? "folio-text-hit sel-box" : "folio-text-hit",
  }));
  const fontSpec = textFontSpec(annot.font);
  for (const line of lines) {
    if (!line.text) continue;
    const text = el("text", {
      x: line.x * unit, y: line.y * unit, fill: annot.color,
      "font-family": fontSpec.cssFamily, "font-style": fontSpec.cssStyle, "font-size": annot.fontSize * unit,
      textLength: line.length * unit, lengthAdjust: "spacingAndGlyphs",
    });
    text.textContent = line.text;
    group.append(text);
  }
}

function noteIcon(color) {
  return `<svg width="22" height="22" viewBox="0 0 24 24"><path d="M3 4.5h18v12.5H11l-5 4v-4H3z" fill="${color}" stroke="#3b3b3b" stroke-width="1.1" stroke-linejoin="round"/><path d="M7 9h10M7 12.5h7" stroke="#3b3b3b" stroke-width="1.2" stroke-linecap="round"/></svg>`;
}

export function redraw(tab, pageNo = null) {
  for (const pv of pageViews(tab)) {
    if (pageNo && pv.id !== pageNo) continue;
    if (pv.div.isConnected && (pv.renderingState > 0 || layers.has(pv))) drawLayer(tab, pv);
  }
  updateSelToolbar(tab);
}

/* ------------------------- coordenadas ------------------------- */
function clientToPdf(L, cx, cy) {
  const r = L.root.getBoundingClientRect();
  const vp = vp1(L.pv);
  const vx = ((cx - r.left) / r.width) * vp.width;
  const vy = ((cy - r.top) / r.height) * vp.height;
  return vp.convertToPdfPoint(vx, vy);
}

/** Crea resaltado/subrayado/tachado a partir de la selección de texto actual. */
export function markupFromSelection(tab, type) {
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
  const range = sel.getRangeAt(0);
  const anc = range.commonAncestorContainer;
  const ancEl = anc.nodeType === 1 ? anc : anc.parentElement;
  if (!tab.container.contains(ancEl)) return false;
  const text = sel.toString().replace(/\s+/g, " ").trim();
  let rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
  if (!rects.length) return false;
  const hs = rects.map((r) => r.height).sort((a, b) => a - b);
  const med = hs[Math.floor(hs.length / 2)];
  rects = rects.filter((r) => r.height < med * 2.6);
  const created = [];
  for (const pv of pageViews(tab)) {
    if (!pv.div.isConnected || !pv.textLayer) continue;
    const pr = pv.div.getBoundingClientRect();
    const mine = rects.filter((r) => {
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      return cx >= pr.left && cx <= pr.right && cy >= pr.top && cy <= pr.bottom;
    });
    if (!mine.length) continue;
    // Fusiona rectángulos de una misma línea
    mine.sort((a, b) => a.top - b.top || a.left - b.left);
    const lines = [];
    for (const r of mine) {
      const last = lines[lines.length - 1];
      const h = Math.min(r.height, last?.height ?? r.height);
      if (last && Math.abs(r.top - last.top) < h * 0.5 && Math.abs(r.bottom - last.bottom) < h * 0.5 && r.left <= last.right + h * 1.2 && r.right >= last.left - h * 1.2) {
        last.left = Math.min(last.left, r.left); last.right = Math.max(last.right, r.right);
        last.top = Math.min(last.top, r.top); last.bottom = Math.max(last.bottom, r.bottom);
        last.height = last.bottom - last.top;
      } else lines.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height });
    }
    const L = ensureLayer(tab, pv);
    const quads = lines.map((r) => {
      const tl = clientToPdf(L, r.left, r.top), tr = clientToPdf(L, r.right, r.top);
      const bl = clientToPdf(L, r.left, r.bottom), br = clientToPdf(L, r.right, r.bottom);
      return [...tl, ...tr, ...bl, ...br].map((n) => Math.round(n * 100) / 100);
    });
    created.push(tab.addAnnot({
      type, page: pv.id, quads, text, color: app.prefs.colors[type], opacity: 1, author: app.prefs.author,
    }));
  }
  sel.removeAllRanges();
  return created.length > 0;
}

/* ------------------------- interacción ------------------------- */
function bindLayer(tab, L) {
  let drawing = null;
  let signatureDrag = null;
  L.root.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const pointer = (vp) => pt(vp, ...clientToPdf(L, e.clientX, e.clientY));
    const hit = e.target.closest("[data-id]");
    const annot = hit && tab.getAnnot(hit.dataset.id);
    if (app.tool === "select" && annot?.type === "signature") {
      e.preventDefault();
      e.stopPropagation();
      select(tab, annot.id);
      L.root.setPointerCapture(e.pointerId);
      const vp = vp1(L.pv);
      signatureDrag = {
        id: e.pointerId, annot, vp,
        drag: startSignatureDrag(vp, pointer(vp), annot, e.target.classList.contains("signature-handle")),
      };
      return;
    }
    if (app.tool === "signature" && tab.pendingSignature) {
      e.preventDefault();
      e.stopPropagation();
      const vp = vp1(L.pv);
      const a = tab.addAnnot({
        type: "signature", page: L.pv.id, color: "#1473e6", contents: "Firma visual",
        ...placeSignature(vp, pointer(vp), tab.pendingSignature),
      });
      actions.setTool("select");
      select(tab, a.id);
      return;
    }
    if (app.tool === "text") {
      e.preventDefault();
      e.stopPropagation();
      const view = vp1(L.pv);
      const [x, y] = pointer(view);
      actions.setTool("select");
      actions.editText(tab, { view, page: L.pv.id, x, y });
      return;
    }
    if (app.tool === "draw") {
      e.preventDefault();
      L.root.setPointerCapture(e.pointerId);
      const p = clientToPdf(L, e.clientX, e.clientY);
      const vp = vp1(L.pv);
      const live = el("path", { fill: "none", stroke: app.prefs.colors.draw, "stroke-width": app.prefs.drawWidth, "stroke-linecap": "round", "stroke-linejoin": "round" });
      L.svg.append(live);
      drawing = { pts: [...p], live, vp, d: `M${pt(vp, ...p).join(",")}` };
    } else if (app.tool === "note") {
      e.preventDefault();
      const [x, y] = clientToPdf(L, e.clientX - 11, e.clientY - 11);
      const a = tab.addAnnot({ type: "note", page: L.pv.id, point: [x, y], color: app.prefs.colors.note, author: app.prefs.author });
      select(tab, a.id);
      actions.setTool("select");
      actions.focusComment?.(a.id);
    }
  });
  L.root.addEventListener("pointermove", (e) => {
    if (signatureDrag?.id === e.pointerId) {
      const { vp, drag, annot } = signatureDrag;
      const group = L.svg.querySelector(`[data-id="${CSS.escape(annot.id)}"]`);
      const next = drag.update(pt(vp, ...clientToPdf(L, e.clientX, e.clientY)));
      signatureDrag.next = next;
      if (group) renderSignature(group, vp, next, true);
    }
    if (!drawing) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of evs.length ? evs : [e]) {
      const p = clientToPdf(L, ev.clientX, ev.clientY);
      drawing.pts.push(...p);
      drawing.d += `L${pt(drawing.vp, ...p).map((n) => n.toFixed(2)).join(",")}`;
    }
    drawing.live.setAttribute("d", drawing.d);
  });
  const finish = (e) => {
    if (signatureDrag?.id === e.pointerId) {
      const { annot, next } = signatureDrag;
      signatureDrag = null;
      if (e.type === "pointerup" && next) tab.updateAnnot(annot.id, { corners: next.corners });
      else drawLayer(tab, L.pv);
    }
    if (!drawing) return;
    const { pts, live } = drawing;
    drawing = null;
    live.remove();
    tab.addAnnot({
      type: "ink", page: L.pv.id, paths: [simplify(pts, 0.35).map((n) => Math.round(n * 100) / 100)],
      width: app.prefs.drawWidth, color: app.prefs.colors.draw, opacity: 1, author: app.prefs.author,
    });
  };
  L.root.addEventListener("pointerup", finish);
  L.root.addEventListener("pointercancel", finish);
  L.root.addEventListener("dblclick", (e) => {
    if (app.tool !== "select") return;
    const id = e.target.closest(".folio-text")?.dataset.id;
    const annot = id && tab.getAnnot(id);
    if (annot?.type === "freetext") actions.editText(tab, { view: vp1(L.pv), annot });
    if (annot?.type === "footer") actions.footer();
    if (annot?.type === "pagenumber") actions.pageNumbers();
  });
  L.root.addEventListener("click", (e) => {
    const hit = e.target.closest("[data-id]");
    if (app.tool === "edit" && e.target.closest(".folio-text")) {
      e.stopPropagation();
      if (!actions.canStartPageEdit()) return;
      const annot = hit && tab.getAnnot(hit.dataset.id);
      if (annot?.type === "freetext") actions.editText(tab, { view: vp1(L.pv), annot });
      if (annot?.type === "footer") actions.footer();
      if (annot?.type === "pagenumber") actions.pageNumbers();
      return;
    }
    if (hit && (app.tool === "select" || hit.classList.contains("note"))) {
      e.stopPropagation();
      select(tab, hit.dataset.id);
      if (hit.classList.contains("note")) actions.focusComment?.(hit.dataset.id, false);
    }
  });
}

// Simplificación Ramer–Douglas–Peucker sobre lista plana [x,y,x,y…]
function simplify(flat, eps) {
  const P = [];
  for (let i = 0; i < flat.length; i += 2) P.push([flat[i], flat[i + 1]]);
  if (P.length < 3) return flat;
  const keep = new Uint8Array(P.length); keep[0] = keep[P.length - 1] = 1;
  const stack = [[0, P.length - 1]];
  while (stack.length) {
    const [s, t] = stack.pop();
    let max = 0, idx = -1;
    const [x1, y1] = P[s], [x2, y2] = P[t];
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
    for (let i = s + 1; i < t; i++) {
      const d = Math.abs(dy * P[i][0] - dx * P[i][1] + x2 * y1 - y2 * x1) / len;
      if (d > max) { max = d; idx = i; }
    }
    if (max > eps) { keep[idx] = 1; stack.push([s, idx], [idx, t]); }
  }
  return P.filter((_, i) => keep[i]).flat();
}

/* ------------------------- selección de anotaciones ------------------------- */
let selBar = null;
export function select(tab, id) {
  if (tab.selectedAnnot === id) return;
  const prev = tab.selectedAnnot && tab.getAnnot(tab.selectedAnnot);
  tab.selectedAnnot = id;
  if (prev) redraw(tab, prev.page);
  const a = id && tab.getAnnot(id);
  if (a) redraw(tab, a.page);
  else updateSelToolbar(tab);
  app.bus.emit("annot-selected", { tab, id });
}

function updateSelToolbar(tab) {
  const a = tab === app.active && tab.selectedAnnot && tab.getAnnot(tab.selectedAnnot);
  if (!a) { selBar?.remove(); selBar = null; return; }
  const pv = tab.viewer.getPageView(a.page - 1);
  const target = pv?.div.querySelector(`.folio-layer [data-id="${CSS.escape(a.id)}"]`);
  if (!target) { selBar?.remove(); selBar = null; return; }
  if (!selBar) {
    selBar = html(`<div class="fixed z-40 flex items-center gap-1 p-1 rounded-lg bg-panel border border-line shadow-pop" role="toolbar" aria-label="Anotación seleccionada"></div>`);
    document.body.append(selBar);
  }
  selBar.innerHTML = a.type === "signature"
    ? `<span class="text-xs2 text-muted px-2">Firma visual</span>
       <button class="ibtn" data-act="delete" aria-label="Eliminar firma" data-tip="Eliminar firma (Supr)">${icon("trash")}</button>`
    : TEXT_TYPES.has(a.type)
      ? `<button class="btn-quiet" data-act="edit">${{ footer: "Editar pie", pagenumber: "Editar numeración" }[a.type] || "Editar texto"}</button>
         <button class="ibtn" data-act="delete" aria-label="Eliminar texto" data-tip="Eliminar (Supr)">${icon("trash")}</button>`
      : `${PALETTE.slice(0, 6).map((c) => `<button class="swatch ${c === a.color ? "is-on" : ""}" style="background:${c}" data-color="${c}" aria-label="Color ${c}"></button>`).join("")}
    <span class="w-px h-5 bg-line mx-0.5"></span>
    <button class="ibtn" data-act="comment" data-tip="Comentario">${icon("comments")}</button>
    <button class="ibtn" data-act="delete" data-tip="Eliminar (Supr)">${icon("trash")}</button>`;
  selBar.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.color) tab.updateAnnot(a.id, { color: b.dataset.color });
    else if (b.dataset.act === "delete") tab.removeAnnot(a.id);
    else if (b.dataset.act === "edit") a.type === "footer" ? actions.footer() : a.type === "pagenumber" ? actions.pageNumbers() : actions.editText(tab, { view: vp1(pv), annot: a });
    else if (b.dataset.act === "comment") actions.focusComment?.(a.id);
  };
  const r = target.getBoundingClientRect();
  const host = $("#viewerHost").getBoundingClientRect();
  const w = selBar.offsetWidth;
  let top = r.top - 44;
  if (top < host.top + 4) top = r.bottom + 8;
  selBar.style.left = `${Math.max(host.left + 4, Math.min(r.left + r.width / 2 - w / 2, host.right - w - 4))}px`;
  selBar.style.top = `${top}px`;
  selBar.hidden = r.bottom < host.top || r.top > host.bottom;
}

/* ------------------------- popup de selección de texto ------------------------- */
let textPop = null;
function hideTextPop() { textPop?.remove(); textPop = null; }

function textRangeTarget(tab, range) {
  const page = (node) => node.parentElement?.closest(".textLayer")?.closest(".page");
  const element = page(range.startContainer);
  if (!element || page(range.endContainer) !== element || !tab.container.contains(element)) return null;
  const pageNumber = Number(element.dataset.pageNumber);
  const pv = tab.viewer.getPageView(pageNumber - 1), view = vp1(pv);
  const area = pv.div.querySelector(".folio-layer")?.getBoundingClientRect();
  if (!area?.width || !area?.height) return null;
  const boxes = [...range.getClientRects()].filter((r) => r.width > .5 && r.height > .5).map((r) => ({
    left: (r.left - area.left) * view.width / area.width,
    right: (r.right - area.left) * view.width / area.width,
    top: (r.top - area.top) * view.height / area.height,
    bottom: (r.bottom - area.top) * view.height / area.height,
  }));
  const text = range.toString().trim();
  if (!text || !boxes.length) return null;
  const first = boxes[0];
  if (boxes.some((box) => Math.min(box.bottom, first.bottom) - Math.max(box.top, first.top) < .4 * (first.bottom - first.top))) return null;
  return { text, boxes, view, pageNumber };
}

function currentTextSelection(tab) {
  const selection = getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  return textRangeTarget(tab, selection.getRangeAt(0));
}

export function editSelectedText(tab = app.active) {
  if (!tab) return;
  const target = currentTextSelection(tab);
  if (!target) {
    actions.textSelectionHint();
    return;
  }
  hideTextPop();
  getSelection()?.removeAllRanges();
  actions.replaceOriginalText(tab, target);
}

function showTextPop(tab) {
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return hideTextPop();
  const r = sel.getRangeAt(0).getBoundingClientRect();
  if (!r.width && !r.height) return hideTextPop();
  hideTextPop();
  textPop = html(`<div class="fixed z-40 flex items-center gap-0.5 p-1 rounded-lg bg-panel border border-line shadow-pop" role="toolbar" aria-label="Acciones de texto">
    <button class="ibtn" data-t="highlight" data-tip="Resaltar texto">${icon("highlight")}</button>
    <button class="ibtn" data-t="underline" data-tip="Subrayar texto">${icon("underline")}</button>
    <button class="ibtn" data-t="strikeout" data-tip="Tachar texto">${icon("strike")}</button>
    <span class="w-px h-5 bg-line mx-0.5"></span>
    ${currentTextSelection(tab) ? '<button class="btn-quiet" data-t="edit">Editar selección</button>' : ""}
    <button class="ibtn" data-t="copy" data-tip="Copiar (Mod+C)">${icon("copy")}</button></div>`);
  document.body.append(textPop);
  const w = textPop.offsetWidth;
  let top = r.top - 46;
  if (top < 56) top = r.bottom + 8;
  textPop.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8))}px`;
  textPop.style.top = `${top}px`;
  textPop.addEventListener("pointerdown", (e) => e.preventDefault()); // conserva la selección
  textPop.addEventListener("click", async (e) => {
    const t = e.target.closest("button")?.dataset.t;
    if (!t) return;
    if (t === "edit") return editSelectedText(tab);
    if (t === "copy") {
      const txt = getSelection().toString();
      try { await navigator.clipboard.writeText(txt); } catch { document.execCommand("copy"); }
      getSelection().removeAllRanges();
    } else markupFromSelection(tab, t);
    hideTextPop();
  });
}

/* ------------------------- conexión con cada pestaña ------------------------- */
export function attachAnnotLayer(tab) {
  const bus = tab.eventBus;
  const onPage = ({ source }) => drawLayer(tab, source);
  bus.on("pagerender", onPage);
  bus.on("pagerendered", onPage);
  const all = () => requestAnimationFrame(() => redraw(tab));
  bus.on("scalechanging", all);
  bus.on("rotationchanging", all);
  bus.on("textlayerrendered", ({ source }) => ensureLayer(tab, source));
  tab.events.on("annots", (op) => {
    const pages = new Set([op.annot?.page, op.before?.page, op.after?.page].filter(Boolean));
    if (pages.size) for (const p of pages) redraw(tab, p); else redraw(tab);
  });

  const c = tab.container;
  c.addEventListener("scroll", () => { if (selBar) updateSelToolbar(tab); hideTextPop(); }, { passive: true });
  c.addEventListener("pointerup", (e) => {
    if (e.button !== 0) return;
    setTimeout(() => {
      if (MARKUP.has(app.tool)) { markupFromSelection(tab, app.tool); return; }
      if (app.tool === "select") showTextPop(tab);
    }, 0);
  });
  c.addEventListener("pointerdown", (e) => {
    if (!e.target.closest(".folio-layer [data-id]") && tab.selectedAnnot) select(tab, null);
    if (textPop && !textPop.contains(e.target)) hideTextPop();
  });
  c.addEventListener("click", (event) => {
    if (app.tool !== "edit" || tab !== app.active || tab.changingContent ||
      event.target.closest(".page-text-editor,.annotationLayer,.folio-layer [data-id]")) return;
    const element = event.target.closest(".page[data-page-number]");
    if (!element || !actions.canStartPageEdit()) return;
    const span = event.target.closest(".textLayer span:not(.markedContent)");
    if (span?.textContent.trim()) {
      const range = document.createRange();
      range.selectNodeContents(span);
      const target = textRangeTarget(tab, range);
      if (!target) return;
      const caret = document.caretRangeFromPoint?.(event.clientX, event.clientY);
      const offset = caret?.startContainer === span.firstChild ? caret.startOffset : target.text.length;
      actions.editTextOnPage(tab, target, element, range.getBoundingClientRect(), span, offset);
      return;
    }
    const pv = tab.viewer.getPageView(Number(element.dataset.pageNumber) - 1);
    const layer = ensureLayer(tab, pv);
    if (layer) actions.editImageOnPage(tab, pv.id, clientToPdf(layer, event.clientX, event.clientY));
  });

  // Herramienta Mano: arrastrar para desplazar
  let drag = null;
  c.addEventListener("pointerdown", (e) => {
    if (app.tool !== "hand" || e.button !== 0 || e.target.closest("input,textarea,select,a,.annotationLayer section")) return;
    drag = { x: e.clientX, y: e.clientY, sl: c.scrollLeft, st: c.scrollTop };
    c.classList.add("is-grabbing");
    c.setPointerCapture(e.pointerId);
  });
  c.addEventListener("pointermove", (e) => {
    if (!drag) return;
    c.scrollLeft = drag.sl - (e.clientX - drag.x);
    c.scrollTop = drag.st - (e.clientY - drag.y);
  });
  const end = () => { drag = null; c.classList.remove("is-grabbing"); };
  c.addEventListener("pointerup", end);
  c.addEventListener("pointercancel", end);
}

export function refreshCapture() {
  const on = CAPTURE.has(app.tool);
  document.querySelectorAll(".folio-layer").forEach((n) => n.classList.toggle("is-capturing", on));
  hideTextPop();
}

export function initAnnotUI() {
  app.bus.on("active", (tab) => {
    hideTextPop();
    selBar?.remove(); selBar = null;
    if (tab) updateSelToolbar(tab);
  });
  addEventListener("resize", () => app.active && updateSelToolbar(app.active));
  actions.editSelectedText = editSelectedText;
  actions.markupSelection = (type) => app.active && markupFromSelection(app.active, type);
  actions.selectAnnot = (id) => app.active && select(app.active, id);
}
