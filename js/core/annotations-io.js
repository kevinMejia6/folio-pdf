// Lectura/escritura de anotaciones en el PDF con pdf-lib.
// Las anotaciones se guardan como anotaciones PDF estándar (Highlight, Underline,
// StrikeOut, Ink, Text) con su flujo de apariencia (/AP), de modo que cualquier lector
// (Acrobat, Preview, Chrome…) las muestra. Además se adjunta /FolioData con el modelo
// en JSON para que Folio pueda volver a editarlas al reabrir el archivo.
import {
  PDFDocument, PDFName, PDFHexString, PDFString, PDFDict, PDFRef, PDFArray, PDFStream,
} from "../../vendor/pdf-lib.esm.min.js";

import { ALIGNMENTS, supportsText, TEXT_FONTS, TEXT_LIMIT, TEXT_TYPES, textFontSpec, textLayout, textPoint } from "./text-annotations.js";
import { sanitizeNumbering } from "./page-numbers.js";

const MARK = "FolioData";
const TYPES = new Set(["highlight", "underline", "strikeout", "ink", "note", "signature", ...TEXT_TYPES]);
const SUBTYPE = { highlight: "Highlight", underline: "Underline", strikeout: "StrikeOut", ink: "Ink", note: "Text", signature: "Stamp", freetext: "FreeText", footer: "FreeText", pagenumber: "FreeText" };

const f = (n) => (Math.round(n * 100) / 100).toString();
function rgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  const v = m ? parseInt(m[1], 16) : 0xffe14d;
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

function containsMarker(bytes) {
  // Búsqueda rápida de "/FolioData" en los bytes (escribimos sin flujos de objetos).
  const needle = [47, 70, 111, 108, 105, 111, 68, 97, 116, 97];
  outer: for (let i = 0, n = bytes.length - needle.length; i <= n; i++) {
    if (bytes[i] !== 47) continue;
    for (let j = 1; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

const isNumArr = (a) => Array.isArray(a) && a.every((n) => typeof n === "number" && Number.isFinite(n));

function sanitize(raw, pageNumber) {
  if (!raw || !TYPES.has(raw.type)) return null;
  const a = {
    id: typeof raw.id === "string" ? raw.id.slice(0, 64) : crypto.randomUUID(),
    type: raw.type,
    page: pageNumber,
    color: /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color : "#ffe14d",
    opacity: typeof raw.opacity === "number" ? Math.min(1, Math.max(0.05, raw.opacity)) : 1,
    contents: typeof raw.contents === "string" ? raw.contents : "",
    text: typeof raw.text === "string" ? raw.text.slice(0, 4000) : "",
    author: typeof raw.author === "string" ? raw.author.slice(0, 120) : "",
    created: typeof raw.created === "string" ? raw.created : new Date().toISOString(),
    modified: typeof raw.modified === "string" ? raw.modified : new Date().toISOString(),
  };
  if (a.type === "ink") {
    if (!Array.isArray(raw.paths) || !raw.paths.every(isNumArr)) return null;
    a.paths = raw.paths; a.width = typeof raw.width === "number" ? raw.width : 2;
  } else if (TEXT_TYPES.has(a.type)) {
    if (!isNumArr(raw.point) || raw.point.length !== 2 ||
        !isNumArr([raw.angle, raw.width, raw.fontSize, raw.maxHeight]) ||
        raw.width <= 0 || raw.fontSize <= 0 || raw.maxHeight <= 0) return null;
    const fontKey = raw.font && TEXT_FONTS[raw.font] ? raw.font : "helvetica";
    a.contents = a.contents.slice(0, TEXT_LIMIT);
    if (!a.contents || !supportsText(a.contents, fontKey)) return null;
    Object.assign(a, {
      point: raw.point, angle: raw.angle, width: raw.width, fontSize: raw.fontSize, maxHeight: raw.maxHeight,
      align: ALIGNMENTS.includes(raw.align) ? raw.align : "left",
      ...(fontKey !== "helvetica" ? { font: fontKey } : {}),
    });
    if (a.type === "footer") {
      a.template = typeof raw.template === "string" ? raw.template.slice(0, 180) : a.contents;
      a.numbered = raw.numbered === true;
    }
    if (a.type === "pagenumber") {
      a.numbering = sanitizeNumbering(raw.numbering);
      if (!a.numbering) return null;
    }
  } else if (a.type === "signature") {
    if (!isNumArr(raw.corners) || raw.corners.length !== 6 ||
        typeof raw.image !== "string" || raw.image.length > 12_000_000 ||
        !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(raw.image)) return null;
    if (raw.corners.some((value) => Math.abs(value) > 1e8)) return null;
    const [x, y, right, top, left, bottom] = raw.corners;
    if (Math.abs((right - x) * (bottom - y) - (top - y) * (left - x)) < 0.01) return null;
    a.corners = raw.corners;
    a.image = raw.image;
  } else if (a.type === "note") {
    if (!isNumArr(raw.point) || raw.point.length !== 2) return null;
    a.point = raw.point;
  } else {
    if (!Array.isArray(raw.quads) || !raw.quads.every((q) => isNumArr(q) && q.length === 8)) return null;
    a.quads = raw.quads;
  }
  return a;
}

/**
 * Si el PDF contiene anotaciones creadas por Folio, las extrae (para que sigan siendo
 * editables) y devuelve una copia del PDF sin ellas. Si no, devuelve los bytes tal cual.
 */
export async function extractFolioAnnots(bytes, { keepAppearances = false } = {}) {
  if (!containsMarker(bytes)) return { bytes, annots: [] };
  let doc;
  try { doc = await PDFDocument.load(bytes, { updateMetadata: false }); }
  catch (e) { console.warn("No se pudieron importar anotaciones (¿PDF cifrado?)", e); return { bytes, annots: [] }; }
  const annots = [];
  const ids = new Set();
  const signatureObjects = new Set();
  const ctx = doc.context;
  doc.getPages().forEach((page, idx) => {
    const arr = page.node.Annots();
    if (!arr) return;
    for (let i = arr.size() - 1; i >= 0; i--) {
      const ref = arr.get(i);
      const dict = ref instanceof PDFRef ? ctx.lookup(ref) : ref;
      if (!(dict instanceof PDFDict)) continue;
      const data = dict.get(PDFName.of(MARK));
      if (!data) continue;
      try {
        const a = sanitize(JSON.parse(data.decodeText()), idx + 1);
        if (!a) continue;
        if (ids.has(a.id)) a.id = crypto.randomUUID();
        ids.add(a.id);
        annots.unshift(a);
      } catch { continue; }
      if (keepAppearances) continue;
      arr.remove(i);
      const ap = dict.lookup(PDFName.of("AP"));
      const n = ap instanceof PDFDict ? ap.get(PDFName.of("N")) : null;
      if (dict.get(PDFName.of("Name")) === PDFName.of("FolioSignature")) {
        if (ref instanceof PDFRef) signatureObjects.add(ref);
        if (n instanceof PDFRef) collectSignatureObjects(ctx, n, signatureObjects);
      } else {
        if (n instanceof PDFRef) ctx.delete(n);
        if (ref instanceof PDFRef) ctx.delete(ref);
      }
    }
  });
  if (keepAppearances || !annots.length) return { bytes, annots };
  removeUnreferencedObjects(ctx, signatureObjects);
  const out = await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
  return { bytes: out, annots };
}

function collectSignatureObjects(ctx, appearanceRef, candidates) {
  const appearance = ctx.lookup(appearanceRef);
  if (!(appearance instanceof PDFStream)) return;
  candidates.add(appearanceRef);
  const resources = appearance.dict.lookup(PDFName.of("Resources"));
  const images = resources instanceof PDFDict && resources.lookup(PDFName.of("XObject"));
  const imageRef = images instanceof PDFDict && images.get(PDFName.of("Sig"));
  if (!(imageRef instanceof PDFRef)) return;
  const image = ctx.lookup(imageRef);
  if (!(image instanceof PDFStream) || image.dict.get(PDFName.of("Subtype")) !== PDFName.of("Image")) return;
  candidates.add(imageRef);
  const mask = image.dict.get(PDFName.of("SMask"));
  if (mask instanceof PDFRef) candidates.add(mask);
}

export function removeUnreferencedObjects(ctx, candidates) {
  if (!candidates.size) return;
  // Conserva cualquier recurso compartido con el resto del documento.
  const needed = new Set(), seen = new Set();
  function visit(object) {
    if (seen.has(object)) return;
    seen.add(object);
    if (object instanceof PDFRef && candidates.has(object)) {
      needed.add(object);
      visit(ctx.lookup(object));
    } else if (object instanceof PDFDict) {
      for (const value of object.values()) visit(value);
    } else if (object instanceof PDFArray) {
      for (const value of object.asArray()) visit(value);
    } else if (object instanceof PDFStream) visit(object.dict);
  }
  for (const [ref, object] of ctx.enumerateIndirectObjects()) {
    if (!candidates.has(ref)) visit(object);
  }
  for (const ref of candidates) if (!needed.has(ref)) ctx.delete(ref);
}

function bboxOf(points, pad = 0) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    x0 = Math.min(x0, points[i]); x1 = Math.max(x1, points[i]);
    y0 = Math.min(y0, points[i + 1]); y1 = Math.max(y1, points[i + 1]);
  }
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}

// Cuadriláteros en el orden de Acrobat: (x1,y1)=sup-izq, (x2,y2)=sup-der, (x3,y3)=inf-izq, (x4,y4)=inf-der
export function quadGeometry(q) {
  const [x1, y1, x2, y2, x3, y3, x4, y4] = q;
  const h = Math.hypot(x1 - x3, y1 - y3);
  return { tl: [x1, y1], tr: [x2, y2], bl: [x3, y3], br: [x4, y4], h };
}

async function signatureAppearance(doc, a) {
  const [x, y, rx, ry, bx, by] = a.corners;
  const dx = rx - x, dy = ry - y;
  const rect = bboxOf([...a.corners, bx + dx, by + dy]);
  const image = await doc.embedPng(a.image);
  const matrix = [dx, dy, x - bx, y - by, bx, by].map(f).join(" ");
  return { rect, ops: `q ${matrix} cm /Sig Do Q`, resources: { XObject: { Sig: image.ref } } };
}

function textAppearance(a, font) {
  const { height, lines } = textLayout(a);
  const rect = bboxOf([[0, 0], [a.width, 0], [0, height], [a.width, height]]
    .flatMap(([x, y]) => textPoint(a, x, y)), 0.3);
  const col = rgb(a.color).map(f).join(" ");
  const cos = f(Math.cos(a.angle)), sin = f(Math.sin(a.angle));
  const ops = lines.filter(({ text }) => text).map(({ text, x, y }) => {
    const origin = textPoint(a, x, y).map(f).join(" ");
    return `${cos} ${sin} ${-Number(sin)} ${cos} ${origin} Tm ${font.encodeText(text)} Tj`;
  }).join("\n");
  return {
    rect,
    ops: `BT /FolioText ${f(a.fontSize)} Tf ${col} rg\n${ops}\nET`,
    resources: { Font: { FolioText: font.ref } },
  };
}

function appearance(a) {
  const [r, g, b] = rgb(a.color);
  const col = `${f(r)} ${f(g)} ${f(b)}`;
  let ops = "", rect, gs = null;
  if (a.type === "highlight") {
    rect = bboxOf(a.quads.flat(), 1);
    gs = { BM: "Multiply", ca: a.opacity, CA: a.opacity };
    ops = `/GS0 gs ${col} rg\n` + a.quads.map((q) => {
      const { tl, tr, bl, br } = quadGeometry(q);
      return `${f(tl[0])} ${f(tl[1])} m ${f(tr[0])} ${f(tr[1])} l ${f(br[0])} ${f(br[1])} l ${f(bl[0])} ${f(bl[1])} l h f`;
    }).join("\n");
  } else if (a.type === "underline" || a.type === "strikeout") {
    rect = bboxOf(a.quads.flat(), 1);
    gs = { ca: a.opacity, CA: a.opacity };
    ops = `/GS0 gs ${col} RG\n` + a.quads.map((q) => {
      const { tl, tr, bl, br, h } = quadGeometry(q);
      const w = Math.max(0.6, h / 14);
      let p0, p1;
      if (a.type === "underline") {
        const t = (w * 1.2) / (h || 1);
        p0 = [bl[0] + (tl[0] - bl[0]) * t, bl[1] + (tl[1] - bl[1]) * t];
        p1 = [br[0] + (tr[0] - br[0]) * t, br[1] + (tr[1] - br[1]) * t];
      } else {
        p0 = [(tl[0] + bl[0]) / 2, (tl[1] + bl[1]) / 2];
        p1 = [(tr[0] + br[0]) / 2, (tr[1] + br[1]) / 2];
      }
      return `${f(w)} w ${f(p0[0])} ${f(p0[1])} m ${f(p1[0])} ${f(p1[1])} l S`;
    }).join("\n");
  } else if (a.type === "ink") {
    rect = bboxOf(a.paths.flat(), a.width + 1);
    gs = { ca: a.opacity, CA: a.opacity };
    ops = `/GS0 gs ${col} RG ${f(a.width)} w 1 J 1 j\n` + a.paths.map((p) => {
      let s = `${f(p[0])} ${f(p[1])} m`;
      for (let i = 2; i < p.length; i += 2) s += ` ${f(p[i])} ${f(p[i + 1])} l`;
      if (p.length === 2) s += ` ${f(p[0] + 0.01)} ${f(p[1])} l`;
      return s + " S";
    }).join("\n");
  } else {
    const [x, y] = a.point;
    rect = [x, y - 20, x + 20, y];
    // Bocadillo de comentario
    ops = `${col} rg 0.25 0.25 0.25 RG 0.8 w
${f(x + 1.5)} ${f(y - 1.5)} m ${f(x + 18.5)} ${f(y - 1.5)} l ${f(x + 18.5)} ${f(y - 13)} l ${f(x + 9)} ${f(y - 13)} l ${f(x + 5)} ${f(y - 18)} l ${f(x + 5.5)} ${f(y - 13)} l ${f(x + 1.5)} ${f(y - 13)} l h B
0.3 0.3 0.3 RG 0.9 w ${f(x + 5)} ${f(y - 5.5)} m ${f(x + 15)} ${f(y - 5.5)} l S ${f(x + 5)} ${f(y - 9)} m ${f(x + 12)} ${f(y - 9)} l S`;
  }
  return { ops, rect, gs };
}

/**
 * Añade las anotaciones del modelo al PDF (bytes ya con los formularios guardados por PDF.js).
 */
export async function writeAnnots(bytes, annots) {
  if (!annots.length) return bytes;
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const ctx = doc.context;
  const pages = doc.getPages();
  const embeddedFonts = new Map();
  for (const a of annots) {
    if (!TEXT_TYPES.has(a.type)) continue;
    const key = a.font && TEXT_FONTS[a.font] ? a.font : "helvetica";
    if (!embeddedFonts.has(key)) embeddedFonts.set(key, await doc.embedFont(TEXT_FONTS[key].pdf));
  }
  for (const a of annots) {
    const page = pages[a.page - 1];
    if (!page) continue;
    const fontKey = a.font && TEXT_FONTS[a.font] ? a.font : "helvetica";
    const { ops, rect, gs, resources: assets } = a.type === "signature"
      ? await signatureAppearance(doc, a) : TEXT_TYPES.has(a.type) ? textAppearance(a, embeddedFonts.get(fontKey)) : appearance(a);
    const resources = assets ?? (gs ? { ExtGState: { GS0: { Type: "ExtGState", ...gs } } } : {});
    const ap = ctx.register(ctx.stream(ops, {
      Type: "XObject", Subtype: "Form", FormType: 1, BBox: rect, Resources: resources,
    }));
    const [r, g, b] = rgb(a.color);
    const now = new Date(a.modified || Date.now());
    const dict = {
      Type: "Annot",
      Subtype: SUBTYPE[a.type],
      Rect: rect,
      C: [r, g, b],
      CA: a.opacity,
      F: a.type === "note" ? 28 : 4,
      P: page.ref,
      NM: PDFString.of(a.id),
      M: PDFString.fromDate(now),
      CreationDate: PDFString.fromDate(new Date(a.created || now)),
      T: PDFHexString.fromText(a.author || ""),
      Contents: PDFHexString.fromText(a.contents || ""),
      AP: { N: ap },
      [MARK]: PDFHexString.fromText(JSON.stringify({ ...a, page: undefined })),
    };
    if (TEXT_TYPES.has(a.type)) {
      const spec = textFontSpec(fontKey);
      dict.DA = PDFString.of(`${spec.da} ${f(a.fontSize)} Tf ${[r, g, b].map(f).join(" ")} rg`);
      dict.BS = { W: 0 };
      dict.Q = ALIGNMENTS.indexOf(a.align);
    }
    if (a.type === "signature") dict.Name = "FolioSignature";
    if (a.quads) dict.QuadPoints = a.quads.flat().map((n) => Math.round(n * 100) / 100);
    if (a.type === "ink") {
      dict.InkList = a.paths.map((p) => p.map((n) => Math.round(n * 100) / 100));
      dict.BS = { Type: "Border", W: a.width, S: "S" };
    }
    if (a.type === "note") { dict.Name = "Comment"; dict.Open = false; }
    const ref = ctx.register(ctx.obj(dict));
    page.node.addAnnot(ref);
  }
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}

