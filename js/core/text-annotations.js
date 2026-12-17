import { StandardFonts, StandardFontEmbedder } from "../../vendor/pdf-lib.esm.min.js";

export const TEXT_FONTS = {
  folio: {
    pdf: StandardFonts.CourierOblique,
    da: "/CourObl",
    cssFamily: '"Courier New", Courier, "Liberation Mono", monospace',
    cssStyle: "italic",
    label: "Foliador (Courier cursiva)",
  },
  helvetica: {
    pdf: StandardFonts.Helvetica,
    da: "/Helv",
    cssFamily: "Helvetica, Arial, sans-serif",
    cssStyle: "normal",
    label: "Estándar (Helvetica)",
  },
};

const embedders = new Map();
function getEmbedder(fontKey) {
  const key = fontKey && TEXT_FONTS[fontKey] ? fontKey : "helvetica";
  if (!embedders.has(key)) embedders.set(key, StandardFontEmbedder.for(TEXT_FONTS[key].pdf));
  return embedders.get(key);
}
export function textFontSpec(fontKey) {
  return TEXT_FONTS[fontKey] || TEXT_FONTS.helvetica;
}
const measure = (text, size, fontKey) => getEmbedder(fontKey).widthOfTextAtSize(text, size);
export const TEXT_LIMIT = 2000;
export const TEXT_TYPES = new Set(["freetext", "footer", "pagenumber"]);
export const ALIGNMENTS = ["left", "center", "right"];

export function normalizeText(text) {
  return text.normalize("NFC").replace(/\r\n?/g, "\n").replace(/\t/g, "    ").trim();
}

export function supportsText(text, fontKey = "helvetica") {
  try { getEmbedder(fontKey).encodeText(text.replaceAll("\n", "")); return true; }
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

export function textLayout({ contents, width, fontSize, align = "left", font = "helvetica" }) {
  const lines = [];
  for (const paragraph of contents.split("\n")) {
    let line = "";
    for (const token of paragraph.trim().match(/\S+\s*/gu) || []) {
      if (line && measure((line + token).trimEnd(), fontSize, font) > width) {
        lines.push(line.trimEnd());
        line = "";
      }
      for (const character of token) {
        if (line && measure((line + character).trimEnd(), fontSize, font) > width) {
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
      const length = measure(text, fontSize, font);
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
