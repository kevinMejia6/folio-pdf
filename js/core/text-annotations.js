import { StandardFonts, StandardFontEmbedder } from "../../vendor/pdf-lib.esm.min.js";

const font = StandardFontEmbedder.for(StandardFonts.Helvetica);
const measure = (text, size) => font.widthOfTextAtSize(text, size);
export const TEXT_LIMIT = 2000;
export const TEXT_TYPES = new Set(["freetext", "footer", "pagenumber"]);
export const ALIGNMENTS = ["left", "center", "right"];

export function normalizeText(text) {
  return text.normalize("NFC").replace(/\r\n?/g, "\n").replace(/\t/g, "    ").trim();
}

export function supportsText(text) {
  try { font.encodeText(text.replaceAll("\n", "")); return true; }
  catch { return false; }
}

export function textFrame(viewport, x, y, width, fontSize, height) {
  const unit = viewport.userUnit;
  const pad = Math.min(4, viewport.width / 8, viewport.height / 8);
  const fitWidth = Math.min(width, viewport.width - 2 * pad);
  const left = Math.max(pad, Math.min(x, viewport.width - fitWidth - pad));
  const top = Math.max(pad, Math.min(y, viewport.height - height - pad));
  return {
    point: viewport.convertToPdfPoint(left, top),
    angle: viewport.rotation * Math.PI / 180,
    width: fitWidth / unit,
    fontSize: fontSize / unit,
    maxHeight: (viewport.height - top - pad) / unit,
  };
}

export function textLayout({ contents, width, fontSize, align = "left" }) {
  const lines = [];
  for (const paragraph of contents.split("\n")) {
    let line = "";
    for (const token of paragraph.trim().match(/\S+\s*/gu) || []) {
      if (line && measure((line + token).trimEnd(), fontSize) > width) {
        lines.push(line.trimEnd());
        line = "";
      }
      for (const character of token) {
        if (line && measure((line + character).trimEnd(), fontSize) > width) {
          lines.push(line.trimEnd());
          line = "";
        }
        line += character;
      }
    }
    lines.push(line.trimEnd());
  }
  const leading = fontSize * 1.2;
  return {
    height: lines.length * leading,
    lines: lines.map((text, index) => {
      const length = measure(text, fontSize);
      const x = align === "right" ? width - length : align === "center" ? (width - length) / 2 : 0;
      return { text, x, y: fontSize * 0.87 + leading * index, length };
    }),
  };
}

export function textPoint(annotation, x, y) {
  const [ox, oy] = annotation.point;
  const cos = Math.cos(annotation.angle), sin = Math.sin(annotation.angle);
  return [ox + x * cos + y * sin, oy + x * sin - y * cos];
}
