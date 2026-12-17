// Numeración de páginas: formatos y colocación de los números sobre cada página.
// Los números se guardan como cuadros de texto de Folio (tipo "pagenumber"), así que
// se dibujan con texto vectorial y se pueden volver a editar al reabrir el PDF.
import { ALIGNMENTS, TEXT_FONTS, textFrame, textLayout } from "./text-annotations.js";

const pad7 = (n) => String(n).padStart(7, "0");

export const NUMBER_FORMATS = {
  folio7: { label: "0000001, 0000002, 0000003… (7 dígitos)", text: (n) => pad7(n) },
  plain: { label: "1, 2, 3…", text: (n) => `${n}` },
  page: { label: "Página 1, Página 2…", text: (n) => `Página ${n}` },
  pageOf: { label: "Página 1 de 10", text: (n, total) => `Página ${n} de ${total}` },
  slash: { label: "1 / 10", text: (n, total) => `${n} / ${total}` },
  dashes: { label: "- 1 -", text: (n) => `- ${n} -` },
};
export const POSITIONS = ["bottom", "top"];
export const SIZE_RANGE = [6, 24];

export function pageNumberText(format, number, total) {
  return (NUMBER_FORMATS[format] || NUMBER_FORMATS.folio7).text(number, total);
}

/** Valida y completa las opciones; lanza un Error con un mensaje para el usuario. */
export function checkNumbering(options, numPages) {
  const { format, position, align, start, from, to, size, parity = "all", font = "folio" } = options;
  if (!NUMBER_FORMATS[format]) throw new Error("Elige un formato de numeración.");
  if (!TEXT_FONTS[font]) throw new Error("Elige una fuente válida.");
  if (!POSITIONS.includes(position) || !ALIGNMENTS.includes(align)) throw new Error("Elige una posición válida.");
  if (![from, to].every(Number.isInteger) || from < 1 || from > to || to > numPages) {
    throw new Error(`Elige un intervalo entre 1 y ${numPages}.`);
  }
  if (!Number.isInteger(start) || start < 0 || start > 9999999) throw new Error("El primer número debe ser un entero entre 0 y 9999999.");
  if (!Number.isInteger(size) || size < SIZE_RANGE[0] || size > SIZE_RANGE[1]) {
    throw new Error(`Elige un tamaño entre ${SIZE_RANGE[0]} y ${SIZE_RANGE[1]}.`);
  }
  if (!["all", "odd", "even"].includes(parity)) throw new Error("Elige las páginas a numerar.");
  if (!selectedNumberPages(from, to, parity).length) throw new Error("No hay páginas seleccionadas en el intervalo.");
  return { format, position, align, start, from, to, size, font, ...(parity === "all" ? {} : { parity }) };
}

export function selectedNumberPages(from, to, parity = "all") {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to - from > 1000000) return [];
  const pages = [];
  for (let page = from; page <= to; page++) {
    if (parity === "all" || (parity === "odd" && page % 2 === 1) || (parity === "even" && page % 2 === 0)) pages.push(page);
  }
  return pages;
}

/**
 * Crea un cuadro de texto por página del intervalo. `getViewport(page)` devuelve el
 * viewport a escala 1 de esa página (con su giro), como hace PDF.js.
 */
export async function pageNumberFrames(options, numPages, getViewport) {
  const numbering = checkNumbering(options, numPages);
  const { format, position, align, start, from, to, size, font } = numbering;
  const pages = selectedNumberPages(from, to, numbering.parity);
  const total = start + pages.length - 1;
  const frames = [];
  for (const [index, page] of pages.entries()) {
    const view = await getViewport(page);
    const contents = pageNumberText(format, start + index, total);
    const fontSize = Math.min(size, view.width / 8, view.height / 8);
    const margin = Math.min(24, view.width / 10, view.height / 10);
    const width = view.width - 2 * margin;
    const height = textLayout({ contents, width: width / view.userUnit, fontSize: fontSize / view.userUnit, font }).height * view.userUnit;
    if (height + margin * 2 > view.height) throw new Error(`El número no cabe en la página ${page}. Reduce el tamaño.`);
    const top = position === "top" ? margin : view.height - margin - height;
    frames.push({ ...textFrame(view, margin, top, width, fontSize, height), page, contents, align, font, numbering });
  }
  return frames;
}

/** Devuelve opciones válidas a partir de los datos guardados en un PDF, o null. */
export function sanitizeNumbering(raw) {
  if (!raw || typeof raw !== "object") return null;
  try { return checkNumbering(raw, Number.MAX_SAFE_INTEGER); } catch { return null; }
}
