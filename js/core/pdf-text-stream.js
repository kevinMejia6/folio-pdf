// Analiza las cadenas y matrices de los operadores de texto del contenido PDF.
import { PDFArray, PDFName, PDFRawStream, PDFRef, decodePDFRawStream } from "../../vendor/pdf-lib.esm.min.js";

import { removeUnreferencedObjects } from "./annotations-io.js";

const space = /[\x00\t\n\f\r ]/;
const delimiter = /[()[\]<>/%{}]/;
const show = new Set(["Tj", "TJ", "'", '"']);
const number = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
export const unsupportedText = () => new Error("No se pudo asociar esta selección al texto original del PDF. Prueba con una selección más corta de la misma línea.");

function byteString(bytes) {
  let result = "";
  for (let i = 0; i < bytes.length; i += 8192) result += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return result;
}

function parseOperators(source, included = show) {
  let cursor = 0;
  function skip() {
    while (cursor < source.length) {
      if (space.test(source[cursor])) { cursor++; continue; }
      if (source[cursor] !== "%") return;
      while (cursor < source.length && !/[\r\n]/.test(source[cursor])) cursor++;
    }
  }
  function token(depth = 0) {
    if (depth > 30) throw unsupportedText();
    skip();
    const start = cursor;
    const first = source[cursor++];
    if (first === "(") {
      const bytes = [];
      let nesting = 1;
      while (cursor < source.length && nesting) {
        const char = source[cursor++];
        if (char === "\\") {
          const next = source[cursor++];
          if (next === "\r" || next === "\n") {
            if (next === "\r" && source[cursor] === "\n") cursor++;
          } else if (/[0-7]/.test(next || "")) {
            let octal = next;
            while (octal.length < 3 && /[0-7]/.test(source[cursor] || "")) octal += source[cursor++];
            bytes.push(parseInt(octal, 8) & 255);
          } else bytes.push(({ n: 10, r: 13, t: 9, b: 8, f: 12 })[next] ?? next?.charCodeAt(0));
        } else if (char === "(") { nesting++; bytes.push(40); }
        else if (char === ")") { if (--nesting) bytes.push(41); }
        else if (char === "\r") { if (source[cursor] === "\n") cursor++; bytes.push(10); }
        else bytes.push(char.charCodeAt(0));
      }
      if (nesting) throw unsupportedText();
      return { bytes, start, end: cursor };
    }
    if (first === "<" && source[cursor] !== "<") {
      const end = source.indexOf(">", cursor);
      if (end < 0) throw unsupportedText();
      let hex = source.slice(cursor, end).replace(/[\x00\t\n\f\r ]/g, "");
      if (!/^[\da-f]*$/i.test(hex)) throw unsupportedText();
      if (hex.length % 2) hex += "0";
      const bytes = (hex.match(/../g) || []).map((part) => parseInt(part, 16));
      cursor = end + 1;
      return { bytes, start, end: cursor };
    }
    if (first === "[" || (first === "<" && source[cursor] === "<")) {
      const closing = first === "[" ? "]" : ">>";
      if (first === "<") cursor++;
      const items = [];
      skip();
      while (cursor < source.length && !source.startsWith(closing, cursor)) { items.push(token(depth + 1)); skip(); }
      if (cursor >= source.length) throw unsupportedText();
      cursor += closing.length;
      return first === "[" ? { items, start, end: cursor } : { property: true, start, end: cursor };
    }
    if (first !== "/" && delimiter.test(first || "")) throw unsupportedText();
    while (cursor < source.length && !space.test(source[cursor]) && !delimiter.test(source[cursor])) cursor++;
    const raw = source.slice(start, cursor);
    if (number.test(raw)) return { value: Number(raw), start, end: cursor };
    if (first === "/" || ["true", "false", "null"].includes(raw)) return { property: true, start, end: cursor };
    return { operator: raw, start, end: cursor };
  }

  let operands = [];
  const result = [], marked = [];
  skip();
  while (cursor < source.length) {
    const value = token();
    if (value.operator) {
      if (value.operator === "BI") throw unsupportedText();
      if (value.operator === "BDC" || value.operator === "BMC") {
        const properties = operands[1];
        marked.push(marked.at(-1) || (properties && /\/ActualText\b/.test(source.slice(properties.start, properties.end))));
      } else if (value.operator === "EMC") marked.pop();
      if (included.has(value.operator)) result.push({
        ...value, operands, start: operands[0]?.start ?? value.start, hasActualText: Boolean(marked.at(-1)),
      });
      operands = [];
    } else operands.push(value);
    skip();
  }
  return result;
}

export function pageTextStreams(doc, page, included) {
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray
    ? Array.from({ length: contents.size() }, (_, index) => contents.lookup(index))
    : [contents];
  let size = 0;
  const sources = streams.map((stream) => {
    if (!(stream instanceof PDFRawStream)) throw unsupportedText();
    const bytes = decodePDFRawStream(stream).decode();
    size += bytes.length;
    if (size > 24_000_000) throw unsupportedText();
    return byteString(bytes);
  });
  const source = sources.join("\n");
  const instructions = parseOperators(source, included);
  return { source, instructions };
}

const hex = (bytes) => `<${bytes.map((b) => b.toString(16).padStart(2, "0")).join("")}>`;
const decimal = (value) => Math.round(value * 1e6) / 1e6;

function encodedGlyphs(bytes, glyphs, cursor) {
  // Las codificaciones PDF comunes usan uno o dos bytes por glifo.
  for (const width of [1, 2]) {
    if (bytes.length % width) continue;
    const groups = [];
    for (let i = 0; i < bytes.length; i += width) groups.push(bytes.slice(i, i + width));
    if (groups.every((group, i) => {
      const glyph = glyphs[cursor + i];
      return typeof glyph === "object" && glyph.originalCharCode === (width === 1 ? group[0] : group[0] * 256 + group[1]);
    })) return groups;
  }
  throw unsupportedText();
}

export function stripSelectedGlyphs(instruction, run, selected) {
  const { glyphs, size, charSpacing, wordSpacing } = run;
  const { operator, operands } = instruction;
  if (instruction.hasActualText) throw unsupportedText();
  const strings = operator === "TJ" ? operands[0]?.items : [operands.at(-1)];
  if (!strings) throw unsupportedText();
  const output = [];
  let cursor = 0;
  for (const item of strings) {
    if (typeof item?.value === "number") {
      if (item.value !== glyphs[cursor++]) throw unsupportedText();
      output.push(item.value);
      continue;
    }
    if (!item?.bytes) throw unsupportedText();
    let preserved = [];
    const flush = () => { if (preserved.length) output.push(hex(preserved)); preserved = []; };
    for (const group of encodedGlyphs(item.bytes, glyphs, cursor)) {
      const glyph = glyphs[cursor];
      if (selected.has(cursor++)) {
        flush();
        output.push(decimal(-glyph.width - 1000 * (charSpacing + (group.length === 1 && group[0] === 32 ? wordSpacing : 0)) / size));
      } else preserved.push(...group);
    }
    flush();
  }
  if (cursor !== glyphs.length) throw unsupportedText();
  const prefix = operator === "'" ? "T* " : operator === '"' ? `${operands[0].value} Tw ${operands[1].value} Tc T* ` : "";
  return `${prefix}[${output.join(" ")}] TJ`;
}

export function setPageStream(doc, page, source) {
  const bytes = Uint8Array.from(source, (char) => char.charCodeAt(0));
  const key = PDFName.of("Contents");
  const original = page.node.get(key);
  const contents = page.node.Contents();
  const candidates = new Set((contents instanceof PDFArray ? [original, ...contents.asArray()] : [original])
    .filter((object) => object instanceof PDFRef));
  page.node.set(key, doc.context.register(doc.context.flateStream(bytes)));
  removeUnreferencedObjects(doc.context, candidates);
}
