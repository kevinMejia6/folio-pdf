import { unzipSync } from "../../vendor/fflate/browser.js";
import { PDFDocument, StandardFonts, rgb } from "../../vendor/pdf-lib.esm.min.js";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const WS = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const RELS = "http://purl.oclc.org/ooxml/officeDocument/relationships";
const decoder = new TextDecoder();
const zipLimit = 180 * 1024 * 1024;

const nodes = (node) => [...(node?.children || [])];
const word = (node, name) => node?.localName === name && [W, WS].includes(node.namespaceURI);
const child = (node, name) => nodes(node).find((element) => word(element, name));
const attr = (node, name = "val") => node?.getAttributeNS(W, name) ?? node?.getAttributeNS(WS, name);
const prop = (node, name) => attr(child(node, name));
const pt = (value, fallback) => value == null || !Number.isFinite(Number(value)) ? fallback : Number(value) / 20;
const bound = (value, low, high) => Math.max(low, Math.min(high, value));
const enabled = (node) => node ? !["0", "false", "off", "none"].includes(attr(node)) : undefined;

function xml(parts, path, required = false) {
  const bytes = parts[path];
  if (!bytes && !required) return null;
  if (!bytes) throw new Error("Falta una parte obligatoria del DOCX.");
  const encoding = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le"
    : bytes[0] === 254 && bytes[1] === 255 ? "utf-16be" : "utf-8";
  const source = encoding === "utf-8" ? decoder.decode(bytes) : new TextDecoder(encoding).decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new Error("El DOCX contiene una declaración XML incompatible.");
  const root = new DOMParser().parseFromString(source, "application/xml").documentElement;
  if (root.localName === "parsererror" || root.querySelector("parsererror")) throw new Error("El DOCX contiene XML dañado.");
  return root;
}

function relationships(parts, directory, name = ".rels") {
  const path = `${directory}_rels/${name}`;
  return new Map(nodes(xml(parts, path)).filter((node) => node.localName === "Relationship").map((node) => [
    node.getAttribute("Id"), {
      type: node.getAttribute("Type") || "",
      target: node.getAttribute("TargetMode") === "External" ? null : node.getAttribute("Target"),
    },
  ]));
}

function partPath(directory, target) {
  if (!target || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(target)) return null;
  const url = new URL(target, `https://folio.invalid/${directory}`);
  return url.origin === "https://folio.invalid" ? decodeURIComponent(url.pathname.slice(1)) : null;
}

function readArchive(bytes) {
  let size = 0;
  try {
    const unpacked = unzipSync(bytes, { filter(entry) {
      size += entry.originalSize;
      if (size > zipLimit) throw new Error("El DOCX supera el límite de 180 MB descomprimido.");
      return /\.(xml|rels|png|jpe?g|bmp|gif|webp)$/i.test(entry.name);
    } });
    return Object.assign(Object.create(null), unpacked);
  } catch (error) {
    if (size > zipLimit) throw error;
    throw new Error("Elige un archivo DOCX válido y sin contraseña.", { cause: error });
  }
}

function styleResolver(styles) {
  const definitions = new Map(nodes(styles).filter((node) => word(node, "style")).map((node) => [attr(node, "styleId"), node]));
  const defaults = child(styles, "docDefaults");
  const defaultRun = child(child(defaults, "rPrDefault"), "rPr");
  const defaultParagraph = child(child(defaults, "pPrDefault"), "pPr");
  const normal = [...definitions.values()].find((node) => attr(node, "type") === "paragraph" && attr(node, "default") === "1");
  function inherit(id, seen = new Set()) {
    const style = definitions.get(id);
    if (!style || seen.has(id) || seen.size > 50) return [];
    seen.add(id);
    return [...inherit(prop(style, "basedOn"), seen), style];
  }
  return {
    paragraph(p) {
      const direct = child(p, "pPr");
      const chain = inherit(prop(direct, "pStyle") || attr(normal, "styleId"));
      return {
        paragraph: [defaultParagraph, ...chain.map((node) => child(node, "pPr")), direct],
        run: [defaultRun, ...chain.map((node) => child(node, "rPr"))],
      };
    },
    run(r, base) {
      const direct = child(r, "rPr");
      return [...base, ...inherit(prop(direct, "rStyle")).map((node) => child(node, "rPr")), direct];
    },
  };
}

const last = (properties, get, fallback) => properties.reduce((value, node) => get(node) ?? value, fallback);
const fontFamilies = {
  sans: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
  serif: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  mono: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
};

function runStyle(properties) {
  const family = last(properties, (p) => attr(child(p, "rFonts"), "ascii"), "");
  const bold = last(properties, (p) => enabled(child(p, "b")), false);
  const italic = last(properties, (p) => enabled(child(p, "i")), false);
  const set = /courier|mono|consolas/i.test(family) ? fontFamilies.mono
    : /times|cambria|georgia|garamond|baskerville|palatino/i.test(family) ? fontFamilies.serif : fontFamilies.sans;
  const color = last(properties, (p) => prop(p, "color"), "000000");
  const channels = /^[\da-f]{6}$/i.test(color) ? color.match(/../g).map((part) => parseInt(part, 16) / 255) : [0, 0, 0];
  return {
    fontName: set[Number(bold) + Number(italic) * 2],
    size: bound(Number(last(properties, (p) => prop(p, "sz"), 22)) / 2 || 11, 4, 144),
    color: rgb(...channels),
    underline: last(properties, (p) => enabled(child(p, "u")), false),
    strike: last(properties, (p) => enabled(child(p, "strike")), false),
  };
}

function paragraphStyle(properties) {
  const spacing = (name, fallback) => bound(pt(last(properties, (p) => attr(child(p, "spacing"), name)), fallback), 0, 144);
  return {
    align: last(properties, (p) => prop(p, "jc"), "left"),
    before: spacing("before", 0), after: spacing("after", 6),
    indent: bound(pt(last(properties, (p) => attr(child(p, "ind"), "left") ?? attr(child(p, "ind"), "start")), 0), 0, 240),
    newPage: last(properties, (p) => enabled(child(p, "pageBreakBefore")), false),
    numbered: properties.some((p) => child(p, "numPr")),
  };
}

function pageGeometry(body) {
  const section = child(body, "sectPr"), size = child(section, "pgSz"), margins = child(section, "pgMar");
  const width = bound(pt(attr(size, "w"), 612), 144, 1600);
  const height = bound(pt(attr(size, "h"), 792), 144, 1600);
  return {
    width, height, left: bound(pt(attr(margins, "left"), 54), 12, width / 3),
    right: bound(pt(attr(margins, "right"), 54), 12, width / 3),
    top: bound(pt(attr(margins, "top"), 54), 12, height / 3),
    bottom: bound(pt(attr(margins, "bottom"), 54), 12, height / 3),
  };
}

async function embedRaster(pdf, data, path) {
  if (data[0] === 137 && data[1] === 80) return pdf.embedPng(data);
  if (data[0] === 255 && data[1] === 216) return pdf.embedJpg(data);
  const extension = path.split(".").at(-1).toLowerCase();
  if (!["gif", "bmp", "webp"].includes(extension)) return null;
  const bitmap = await createImageBitmap(new Blob([data], { type: `image/${extension}` }));
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await pdf.embedPng(canvas.toDataURL("image/png"));
  } finally { bitmap.close(); }
}

const containerNames = ["hyperlink", "sdt", "sdtContent", "ins", "smartTag", "customXml", "fldSimple"];

function textTokens(text, style) {
  return (text.match(/[ \t\u00a0]+|[^ \t\u00a0]+/gu) || []).map((part) => ({
    ...style, text: part.replaceAll("\t", "    "),
  }));
}

function linesOf(tokens, width, maxHeight, defaultSize) {
  const lines = [];
  let line = [], used = 0, height = 0;
  const finish = () => {
    lines.push({ line, width: used, height: height || defaultSize });
    line = []; used = 0; height = 0;
  };
  for (const token of tokens) {
    if (token.break) {
      if (token.break === "line" || line.length) finish();
      if (token.break === "page") lines.push({ pageBreak: true, height: 0 });
      continue;
    }
    if (token.image) {
      const scale = Math.min(1, width / token.width, maxHeight / token.height);
      const piece = { ...token, width: token.width * scale, height: token.height * scale };
      if (line.length && used + piece.width > width) finish();
      line.push(piece); used += piece.width; height = Math.max(height, piece.height);
      continue;
    }
    const space = /^ +$/.test(token.text);
    const measure = (str) => token.font.widthOfTextAtSize(str, token.size);
    const append = (str, length) => {
      line.push({ ...token, text: str, width: length });
      used += length; height = Math.max(height, token.size);
    };
    const length = measure(token.text);
    if (used + length > width && line.length) finish();
    if (space && !line.length) continue;
    if (length <= width) append(token.text, length);
    else if (!space) {
      let part = "", length = 0;
      for (const char of token.text) {
        const charWidth = measure(char);
        if (part && length + charWidth > width) { append(part, length); finish(); part = ""; length = 0; }
        part += char; length += charWidth;
      }
      if (part) append(part, length);
    }
  }
  if (line.length || !lines.length) finish();
  return lines;
}

export async function docxToPdf(bytes, progress) {
  const parts = readArchive(bytes);
  const packageType = xml(parts, "[Content_Types].xml", true);
  const entry = [...relationships(parts, "").values()].find((rel) => rel.type.endsWith("/officeDocument"));
  const main = partPath("", entry?.target);
  if (!main || !nodes(packageType).some((node) =>
    node.getAttribute("PartName") === `/${main}` &&
    node.getAttribute("ContentType") === "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml")) {
    throw new Error("Elige un documento Word DOCX válido.");
  }
  const offset = main.lastIndexOf("/") + 1, directory = main.slice(0, offset);
  const rels = relationships(parts, directory, `${main.slice(offset)}.rels`);
  const stylePath = partPath(directory, [...rels.values()].find((rel) => rel.type.endsWith("/styles"))?.target);
  const root = xml(parts, main, true);
  const body = word(root, "document") && child(root, "body");
  if (!body) throw new Error("No se encontró el contenido del documento Word.");
  const styles = styleResolver(xml(parts, stylePath));
  const geometry = pageGeometry(body);
  const { width, height, left, right, top, bottom } = geometry;
  const contentWidth = width - left - right, contentHeight = height - top - bottom;
  const pdf = await PDFDocument.create();
  const images = new Map(), fonts = new Map(), charsets = new Map();
  const warnings = new Set();
  let page, y;
  const newPage = () => { page = pdf.addPage([width, height]); y = height - top; };
  newPage();
  const reserve = (amount) => { if (y - amount < bottom && y < height - top) newPage(); };

  async function readImage(node) {
    const blip = node.getElementsByTagNameNS("*", "blip")[0];
    const old = node.getElementsByTagNameNS("*", "imagedata")[0];
    const id = blip?.getAttributeNS(REL, "embed") || blip?.getAttributeNS(RELS, "embed") || old?.getAttributeNS(REL, "id");
    const path = partPath(directory, rels.get(id)?.target);
    if (path && parts[path] && !images.has(path)) {
      images.set(path, await embedRaster(pdf, parts[path], path).catch(() => null));
    }
    const image = images.get(path);
    if (!image) { warnings.add("Se omitieron imágenes vinculadas o incompatibles."); return null; }
    const extent = node.getElementsByTagNameNS("*", "extent")[0];
    return {
      image, width: bound(Number(extent?.getAttribute("cx")) / 12700 || image.width * 0.75, 1, 16000),
      height: bound(Number(extent?.getAttribute("cy")) / 12700 || image.height * 0.75, 1, 16000),
    };
  }

  async function resolveFont(style) {
    if (!fonts.has(style.fontName)) {
      const font = await pdf.embedFont(style.fontName);
      fonts.set(style.fontName, font);
      charsets.set(style.fontName, new Set(font.getCharacterSet()));
    }
    return { ...style, font: fonts.get(style.fontName) };
  }

  async function tokensOf(container, base) {
    const result = [];
    for (const node of nodes(container)) {
      if (word(node, "r")) {
        const style = await resolveFont(runStyle(styles.run(node, base)));
        const charset = charsets.get(style.fontName);
        for (const part of nodes(node)) {
          if (word(part, "t")) {
            const safe = Array.from(part.textContent.normalize("NFC"), (char) => {
              if (charset.has(char.codePointAt(0))) return char;
              warnings.add("Algunos caracteres fuera de las fuentes disponibles se sustituyeron por signos de interrogación.");
              return "?";
            }).join("");
            result.push(...textTokens(safe, style));
          } else if (word(part, "tab")) result.push({ ...style, text: "    " });
          else if (word(part, "br") || word(part, "cr")) result.push({ break: attr(part, "type") === "page" ? "page" : "line" });
          else if (word(part, "drawing") || word(part, "pict")) {
            const image = await readImage(part);
            if (image) result.push(image);
          }
        }
      } else if (containerNames.some((name) => word(node, name))) {
        result.push(...await tokensOf(node, base));
      }
    }
    return result;
  }

  async function layoutParagraph(p, available) {
    const properties = styles.paragraph(p);
    const format = paragraphStyle(properties.paragraph);
    const baseStyle = runStyle(properties.run);
    const tokens = await tokensOf(p, properties.run);
    if (format.numbered) tokens.unshift({ ...await resolveFont(baseStyle), text: "• " });
    const indent = Math.min(format.indent, available / 2);
    const lines = linesOf(tokens, available - indent, contentHeight - 16, baseStyle.size);
    if (format.newPage) lines.unshift({ pageBreak: true, height: 0 });
    const printLines = lines.filter((line) => !line.pageBreak);
    for (const line of printLines) Object.assign(line, { align: format.align, indent, height: Math.min(contentHeight, line.height * 1.17 + 1) });
    if (printLines.length) {
      printLines[0].before = format.before;
      printLines[0].height += format.before;
      printLines.at(-1).height += format.after;
    }
    return lines;
  }

  function drawLine(line, start, available, lineTop) {
    const offset = line.align === "center" ? (available - line.indent - line.width) / 2
      : ["right", "end"].includes(line.align) ? available - line.indent - line.width : 0;
    let x = start + line.indent + Math.max(0, offset);
    for (const token of line.line) {
      const top = lineTop - (line.before || 0);
      if (token.image) page.drawImage(token.image, { x, y: top - token.height, width: token.width, height: token.height });
      else {
        const { size, font, color } = token;
        const baseline = top - size;
        page.drawText(token.text, { x, y: baseline, size, font, color });
        for (const offset of [token.underline ? -size * 0.12 : null, token.strike ? size * 0.28 : null]) {
          if (offset != null && token.width > 0) page.drawLine({
            start: { x, y: baseline + offset }, end: { x: x + token.width, y: baseline + offset },
            thickness: 0.6, color,
          });
        }
      }
      x += token.width;
    }
  }

  async function drawTable(table) {
    for (const row of nodes(table).filter((node) => word(node, "tr"))) {
      const cells = nodes(row).filter((node) => word(node, "tc"));
      if (!cells.length) continue;
      const cellWidth = contentWidth / cells.length, padding = Math.min(5, cellWidth / 4);
      const layouts = [];
      for (const cell of cells) {
        const lines = [];
        for (const paragraph of nodes(cell).filter((node) => word(node, "p"))) {
          lines.push(...(await layoutParagraph(paragraph, cellWidth - 2 * padding)).filter((line) => !line.pageBreak));
        }
        layouts.push(lines);
      }
      const rowHeight = Math.max(12, ...layouts.map((lines) => lines.reduce((sum, line) => sum + line.height, 0))) + padding * 2;
      if (rowHeight > contentHeight) {
        warnings.add("Se reorganizaron filas de tabla más altas que una página.");
        for (const lines of layouts) for (const line of lines) {
          reserve(line.height);
          drawLine(line, left, contentWidth, y);
          y -= line.height;
        }
        continue;
      }
      reserve(rowHeight);
      layouts.forEach((lines, i) => {
        const x = left + i * cellWidth;
        page.drawRectangle({ x, y: y - rowHeight, width: cellWidth, height: rowHeight, borderWidth: 0.5, borderColor: rgb(0.65, 0.65, 0.65) });
        let lineTop = y - padding;
        for (const line of lines) {
          drawLine(line, x + padding, cellWidth - 2 * padding, lineTop);
          lineTop -= line.height;
        }
      });
      y -= rowHeight;
    }
    y -= 5;
  }

  async function renderBlocks(container, topLevel = false) {
    const blocks = nodes(container);
    for (const [index, block] of blocks.entries()) {
      if (topLevel) progress?.(index / blocks.length, `Bloque ${index + 1} de ${blocks.length}`);
      if (word(block, "p")) {
        for (const line of await layoutParagraph(block, contentWidth)) {
          if (line.pageBreak) { if (y < height - top) newPage(); continue; }
          reserve(line.height);
          drawLine(line, left, contentWidth, y);
          y -= line.height;
        }
      } else if (word(block, "tbl")) await drawTable(block);
      else if (containerNames.some((name) => word(block, name))) await renderBlocks(block);
    }
  }

  if ([...rels.values()].some((rel) => /\/(header|footer|footnotes|endnotes|chart)$/.test(rel.type))) {
    warnings.add("Los encabezados, pies, notas y gráficos de Word pueden omitirse.");
  }
  await renderBlocks(body, true);
  return { bytes: await pdf.save(), warning: [...warnings].join(" ") };
}
