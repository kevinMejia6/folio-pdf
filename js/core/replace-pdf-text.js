import { PDFDocument, StandardFonts, degrees, rgb } from "../../vendor/pdf-lib.esm.min.js";
import { pdfjsLib } from "./pdfjs.js";
import { pageTextStreams, setPageStream, stripSelectedGlyphs, unsupportedText } from "./pdf-text-stream.js";

const { OPS, Util } = pdfjsLib;
const identity = [1, 0, 0, 1, 0, 0];
const translate = (matrix, x, y) => Util.transform(matrix, [1, 0, 0, 1, x, y]);
const normalized = (text) => text.normalize("NFKC").replace(/[\s\u00ad]/gu, "");

async function textRuns(page) {
  const { fnArray, argsArray } = await page.getOperatorList({ annotationMode: pdfjsLib.AnnotationMode.DISABLE });
  const runs = [], stack = [];
  let form = 0, text = identity, line = identity;
  let state = {
    ctm: identity, leading: 0, rise: 0, size: 0, charSpacing: 0, wordSpacing: 0,
    scale: 1, font: null, mode: 0, color: [0, 0, 0],
  };
  for (let i = 0; i < fnArray.length; i++) {
    const op = fnArray[i], args = argsArray[i];
    if (op === OPS.paintFormXObjectBegin || op === OPS.beginGroup) { form++; continue; }
    if (op === OPS.paintFormXObjectEnd || op === OPS.endGroup) { form--; continue; }
    if (form) continue;
    switch (op) {
      case OPS.save: stack.push({ ...state }); break;
      case OPS.restore: state = stack.pop() || state; break;
      case OPS.transform: state.ctm = Util.transform(state.ctm, args); break;
      case OPS.beginText: text = line = identity; break;
      case OPS.setTextMatrix: text = line = args; break;
      case OPS.setHScale: state.scale = args[0] / 100; break;
      case OPS.setCharSpacing: state.charSpacing = args[0]; break;
      case OPS.setWordSpacing: state.wordSpacing = args[0]; break;
      case OPS.setTextRise: state.rise = args[0]; break;
      case OPS.setTextRenderingMode: state.mode = args[0]; break;
      case OPS.setLeading: state.leading = args[0]; break;
      case OPS.setFillRGBColor: state.color = Array.from(args, (value) => value / 255); break;
      case OPS.setFont:
        state.font = page.commonObjs.has(args[0]) ? page.commonObjs.get(args[0]) : null;
        state.size = args[1];
        break;
      case OPS.setGState: {
        const font = args[0].find(([key]) => key === "Font")?.[1];
        if (font) {
          state.font = page.commonObjs.has(font[0]) ? page.commonObjs.get(font[0]) : null;
          state.size = font[1];
        }
        break;
      }
      case OPS.setLeadingMoveText: state.leading = -args[1];
        // TD también desplaza el origen de la línea.
      case OPS.moveText: text = line = translate(line, args[0], args[1]); break;
      case OPS.nextLine: text = line = translate(line, 0, -state.leading); break;
      case OPS.showText: {
        const glyphs = args[0];
        const run = { ...state, glyphs, matrix: Util.transform(state.ctm, text), positions: [] };
        runs.push(run);
        const factor = state.font?.fontMatrix?.[0] ?? .001;
        let cursor = 0;
        for (const [index, glyph] of glyphs.entries()) {
          if (typeof glyph === "number") {
            cursor -= glyph * state.size / 1000 * state.scale;
            continue;
          }
          const width = glyph.width * factor * state.size * state.scale;
          const advance = width + (state.charSpacing + (glyph.isSpace ? state.wordSpacing : 0)) * state.scale;
          if (!state.font?.vertical && !state.font?.isType3Font && state.size > 0 && state.mode === 0) {
            run.positions.push({ index, glyph, x: cursor, width });
          }
          cursor += advance;
        }
        text = translate(text, cursor, 0);
        break;
      }
    }
  }
  return runs;
}

function selectionGlyphs(runs, view, { boxes, text }) {
  const matches = [];
  for (const run of runs) {
    const project = (x, y) => view.convertToViewportPoint(...Util.applyTransform([x, y], run.matrix));
    for (const position of run.positions) {
      const [x, y] = project(position.x + position.width / 2, run.rise + run.size * .24);
      if (boxes.some(({ left, right, top, bottom }) => x > left - .35 && x < right + .35 && y > top - .5 && y < bottom + .5)) {
        matches.push({ run, ...position });
      }
    }
  }
  if (!matches.length || normalized(matches.map(({ glyph }) => glyph.unicode).join("")) !== normalized(text)) {
    throw unsupportedText();
  }
  return matches;
}

function replacementStyle(font) {
  const name = font?.name || "";
  const bold = font?.bold || /bold|demi|black/i.test(name);
  const italic = font?.italic || /italic|oblique/i.test(name);
  const variants = /courier|mono/i.test(name)
    ? [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique]
    : /times|cambria|georgia|garamond|\bserif/i.test(name)
      ? [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic]
      : [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique];
  return variants[Number(Boolean(bold)) + 2 * Number(Boolean(italic))];
}

export async function replacePdfText(bytes, pageProxy, view, selection, replacement) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const page = doc.getPage(pageProxy.pageNumber - 1);
  const { source, instructions } = pageTextStreams(doc, page);
  const runs = await textRuns(pageProxy);
  if (instructions.length !== runs.length) throw unsupportedText();
  const matches = selectionGlyphs(runs, view, selection);
  const byRun = new Map();
  for (const { run, index } of matches) {
    if (!byRun.has(run)) byRun.set(run, new Set());
    byRun.get(run).add(index);
  }
  const changes = [];
  for (const [index, run] of runs.entries()) {
    if (!byRun.has(run)) continue;
    const instruction = instructions[index];
    if (Math.abs((run.font?.fontMatrix?.[0] ?? .001) - .001) > .00001) throw unsupportedText();
    changes.push({ ...instruction, replacement: stripSelectedGlyphs(instruction, run, byRun.get(run)) });
  }
  let rebuilt = "", end = 0;
  for (const change of changes) {
    rebuilt += source.slice(end, change.start) + change.replacement;
    end = change.end;
  }
  rebuilt += source.slice(end);
  setPageStream(doc, page, rebuilt);

  if (replacement) {
    const first = matches[0], last = matches.at(-1);
    const point = ({ run, x }, offset = 0) => Util.applyTransform([x + offset, run.rise], run.matrix);
    const [x, y] = point(first);
    const [endX, endY] = point(last, last.width);
    const m = first.run.matrix;
    const angle = Math.atan2(m[1], m[0]);
    const [dx, dy] = [endX - x, endY - y];
    const width = dx * Math.cos(angle) + dy * Math.sin(angle);
    if (width <= 0 || Math.abs(-dx * Math.sin(angle) + dy * Math.cos(angle)) > 2) throw unsupportedText();
    const font = await doc.embedFont(replacementStyle(first.run.font));
    let size = first.run.size * Math.hypot(m[2], m[3]);
    try { size = Math.min(size, width / font.widthOfTextAtSize(replacement, 1)); }
    catch { throw new Error("La fuente de reemplazo admite letras latinas, números y signos comunes."); }
    if (size < Math.min(5, first.run.size * .6)) throw new Error("El texto nuevo es demasiado largo para el espacio seleccionado.");
    page.drawText(replacement, { x, y, font, size, rotate: degrees(angle * 180 / Math.PI), color: rgb(...first.run.color) });
  }
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}
