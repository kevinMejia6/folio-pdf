import docx from "../../vendor/docx/index.iife.js";
import { pdfjsLib, DOC_OPTIONS } from "./pdfjs.js";
import { extractFolioAnnots } from "./annotations-io.js";
import { findGrid, gridCells } from "./pdf-table-grid.js";
import { TEXT_TYPES, textLayout, textPoint } from "./text-annotations.js";

const { OPS, Util, ImageKind } = pdfjsLib;
const {
  Document, Packer, Paragraph, TextRun, ImageRun, Table, TableRow, TableCell,
  TableLayoutType, WidthType, HeightRule, AlignmentType, VerticalAlign, ShadingType, Tab, TabStopType,
  HorizontalPositionRelativeFrom, VerticalPositionRelativeFrom, TextWrappingType, SectionType,
  FrameAnchorType, FrameWrap, TableAnchorType, OverlapType,
} = docx;
const px = 96 / 72;
const margin = 28;

async function canvasPng(canvas) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("No se pudo codificar una imagen del PDF.");
  return new Uint8Array(await blob.arrayBuffer());
}

async function renderPage(page, viewport, { preserveLayout = false, graphicsOnly = false } = {}) {
  const scale = Math.min(preserveLayout ? 2.5 : 2, 3600 / Math.max(viewport.width, viewport.height));
  const view = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(view.width);
  canvas.height = Math.ceil(view.height);
  const ctx = canvas.getContext("2d", graphicsOnly ? { willReadFrequently: true } : undefined);
  if (graphicsOnly) ctx[Symbol.for("folio.pdf.graphics-only")] = true;
  await page.render({
    canvasContext: ctx, viewport: view, background: "#ffffff",
    annotationMode: pdfjsLib.AnnotationMode.ENABLE_STORAGE,
  }).promise;
  return canvas;
}

function coverGrid(canvas, viewport, grid) {
  const ctx = canvas.getContext("2d");
  const sx = canvas.width / viewport.width, sy = canvas.height / viewport.height;
  const { left, right, top, bottom } = grid;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(left * sx, top * sy, (right - left) * sx, (bottom - top) * sy);
}

async function imagePng(image) {
  if (!image?.width || !image.height || image.width * image.height > 24_000_000) return null;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d");
  if (image.bitmap) ctx.drawImage(image.bitmap, 0, 0);
  else {
    const output = ctx.createImageData(image.width, image.height);
    const { data, kind } = image;
    if (kind === ImageKind.RGBA_32BPP) output.data.set(data);
    else if (kind === ImageKind.RGB_24BPP || kind === ImageKind.GRAYSCALE_1BPP) {
      for (let y = 0; y < image.height; y++) {
        for (let x = 0; x < image.width; x++) {
          const i = y * image.width + x;
          if (kind === ImageKind.RGB_24BPP) {
            output.data[4 * i] = data[3 * i];
            output.data[4 * i + 1] = data[3 * i + 1];
            output.data[4 * i + 2] = data[3 * i + 2];
          } else {
            const bit = data[y * Math.ceil(image.width / 8) + (x >> 3)] & (128 >> (x & 7));
            output.data.fill(bit ? 255 : 0, 4 * i, 4 * i + 3);
          }
          output.data[4 * i + 3] = 255;
        }
      }
    } else return null;
    ctx.putImageData(output, 0, 0);
  }
  return canvasPng(canvas);
}

async function pageImages(page, viewport, { fnArray, argsArray }) {
  const stack = [], images = [];
  const cache = new Map();
  let matrix = viewport.transform, skipped = false;
  async function addImage(image, placement) {
    if (!cache.has(image)) cache.set(image, await imagePng(image));
    const data = cache.get(image);
    if (!data) { skipped = true; return; }
    const [x, y, right, bottom] = Util.getAxialAlignedBoundingBox([0, 0, 1, 1], placement);
    if (right > x && bottom > y) images.push({ data, x, y, width: right - x, height: bottom - y });
  }
  async function imageObject(id) {
    const objects = id.startsWith("g_") ? page.commonObjs : page.objs;
    if (objects.has(id)) return objects.get(id);
    return new Promise((resolve) => {
      const timeout = setTimeout(() => resolve(null), 2500);
      objects.get(id, (value) => { clearTimeout(timeout); resolve(value); });
    });
  }
  // PDF.js entrega los datos de imagen de forma asíncrona, aparte de los operadores.
  const objects = new Map();
  fnArray.forEach((op, index) => {
    if (op !== OPS.paintImageXObject && op !== OPS.paintImageXObjectRepeat) return;
    const id = argsArray[index][0];
    if (!objects.has(id)) objects.set(id, imageObject(id));
  });
  for (let i = 0; i < fnArray.length; i++) {
    const op = fnArray[i], args = argsArray[i];
    switch (op) {
      case OPS.save:
      case OPS.paintFormXObjectBegin:
      case OPS.beginGroup:
        stack.push(matrix);
        if (op === OPS.paintFormXObjectBegin && args[0]) matrix = Util.transform(matrix, args[0]);
        break;
      case OPS.restore:
      case OPS.paintFormXObjectEnd:
      case OPS.endGroup:
        matrix = stack.pop() || viewport.transform;
        break;
      case OPS.transform:
        matrix = Util.transform(matrix, args);
        break;
      case OPS.paintImageXObject:
        await addImage(await objects.get(args[0]), matrix);
        break;
      case OPS.paintImageXObjectRepeat: {
        const [id, sx, sy, positions] = args;
        const image = await objects.get(id);
        for (let j = 0; j < positions.length; j += 2) {
          await addImage(image, Util.transform(matrix, [sx, 0, 0, sy, positions[j], positions[j + 1]]));
        }
        break;
      }
      case OPS.paintInlineImageXObject:
        await addImage(args[0], matrix);
        break;
      case OPS.paintInlineImageXObjectGroup:
      case OPS.paintImageMaskXObject:
      case OPS.paintImageMaskXObjectGroup:
      case OPS.paintImageMaskXObjectRepeat:
        skipped = true;
        break;
    }
  }
  return { images, skipped };
}

function textLines(content, page, viewport) {
  const items = content.items.filter((item) => item.str?.trim()).map((item) => {
    const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
    const size = Math.max(5, Math.min(144, Math.hypot(item.transform[2], item.transform[3]) * viewport.userUnit));
    const font = page.commonObjs.has(item.fontName) ? page.commonObjs.get(item.fontName) : null;
    const family = content.styles[item.fontName]?.fontFamily;
    return { x, y, size, width: item.width * viewport.userUnit, font, family, text: item.str, rtl: item.dir === "rtl" };
  });
  return groupLines(items);
}

function groupLines(items) {
  items.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const item of items) {
    const last = lines.at(-1);
    if (last && Math.abs(item.y - last.y) < Math.max(2, item.size * 0.25)) {
      last.items.push(item);
      last.x = Math.min(last.x, item.x);
    } else lines.push({ x: item.x, y: item.y, items: [item] });
  }
  return lines;
}

function wordRun(item, prefix = "", scale = 1) {
  const name = item.font?.name || "";
  return new TextRun({
    text: prefix + item.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ""),
    size: Math.max(2, Math.round(item.size * scale * 2)), rightToLeft: item.rtl,
    bold: !!item.font?.bold || /bold|demi|black/i.test(name),
    italics: !!item.font?.italic || /italic|oblique/i.test(name),
    font: item.family === "serif" ? "Times New Roman" : item.family === "monospace" ? "Courier New" : "Arial",
  });
}

function flowParagraphs(lines, { cellWidth } = {}) {
  const cell = cellWidth != null;
  const blocks = [];
  const textOf = (line) => line.items.map((item) => item.text).join(" ").trim();
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    const previous = blocks.at(-1), size = Math.max(...line.items.map((item) => item.size));
    const text = textOf(line);
    const marker = /^(?:[•✓–—]|[a-z0-9]{1,3}[.)])\s+/i.test(text);
    const similar = previous && Math.abs(size - previous.size) < 1.6 && line.y - previous.last.y < size * 1.72;
    const continuation = similar && !marker &&
      Math.abs(line.x - previous.x) < Math.max(10, size) &&
      !(previous.heading || (!cell && size > 15));
    if (continuation) {
      previous.lines.push(line);
      previous.last = line;
    } else {
      blocks.push({ x: line.x, y: line.y, last: line, size, lines: [line], heading: !cell && size >= 15 && text.length < 110 });
    }
  }
  return blocks.map(({ x, y, size, lines: paragraphLines, heading }) => {
    const children = [];
    const numeric = cell && paragraphLines.length === 1 && /^[+−-]?[\s$€£₡]*\d[\d,.%\s$€£₡]*$/.test(textOf(paragraphLines[0]));
    const right = numeric ? Math.max(...paragraphLines[0].items.map((item) => item.x + item.width)) : 0;
    const scale = numeric ? Math.max(.65, Math.min(1, (cellWidth - 3) / Math.max(1, (right - x) * 1.08))) : 1;
    for (const [index, line] of paragraphLines.entries()) {
      const items = [...line.items];
      const rtl = items.every((item) => item.rtl);
      if (rtl) items.reverse();
      for (const [i, item] of items.entries()) {
        const previous = items[i - 1];
        const gap = previous ? rtl ? previous.x - item.x - item.width : item.x - previous.x - previous.width : 0;
        const space = (!i && index > 0 && !item.text.startsWith(" ")) ||
          (gap > item.size * .18 && !previous?.text.endsWith(" ") && !item.text.startsWith(" "));
        children.push(wordRun(numeric ? { ...item, text: item.text.replaceAll(" ", "\u00a0") } : item,
          space ? (numeric ? "\u00a0" : " ") : "", scale));
      }
    }
    return {
      x, y,
      paragraph: new Paragraph({
        children,
        keepNext: heading,
        alignment: numeric ? AlignmentType.RIGHT : undefined,
        spacing: { before: heading ? 100 : 0, after: cell ? 32 : 95 },
      }),
    };
  });
}

function editableLine(line, width, placement = null, cell = null) {
  const items = line.items.sort((a, b) => a.x - b.x);
  const size = Math.max(...items.map((item) => item.size));
  const rtl = items.every((item) => item.rtl);
  if (rtl) items.reverse();
  const tabs = [];
  const left = Math.min(...items.map((item) => item.x));
  const right = Math.max(...items.map((item) => item.x + item.width));
  const leftGap = cell ? left - cell.left : 0;
  const rightGap = cell ? cell.right - right : 0;
  const cellWidth = cell ? cell.right - cell.left : 0;
  const centered = Math.min(leftGap, rightGap) > 5 && Math.abs(leftGap - rightGap) <= Math.max(5, cellWidth * 0.08);
  const rightAligned = !centered && rightGap + 5 < leftGap && rightGap <= Math.max(16, cellWidth * 0.27);
  const alignment = centered ? AlignmentType.CENTER : rightAligned ? AlignmentType.RIGHT : AlignmentType.LEFT;
  const cellIndent = (gap) => Math.round(Math.max(0, gap - 4) * 20);
  const pageScale = placement?.scale ?? 1;
  const frameWidth = placement ? Math.max(4, width - left * pageScale - 2) : 0;
  const frame = placement ? {
    anchor: { horizontal: FrameAnchorType.PAGE, vertical: FrameAnchorType.PAGE },
    position: { x: Math.round(left * pageScale * 20), y: Math.round(Math.max(0, placement.top) * 20) },
    width: Math.round(frameWidth * 20), wrap: FrameWrap.THROUGH, anchorLock: true,
  } : undefined;
  const runs = items.flatMap((item, i) => {
    const prior = items[i - 1];
    const gap = prior ? (rtl ? prior.x - item.x - item.width : item.x - prior.x - prior.width) : 0;
    const prefix = gap > item.size * 0.18 && !prior?.text.endsWith(" ") && !item.text.startsWith(" ") ? " " : "";
    const tab = !cell && !rtl && gap > Math.max(13, item.size * 1.6) && item.x < width - margin;
    if (tab) tabs.push({ type: TabStopType.LEFT, position: Math.round((item.x - left) * pageScale * 20) });
    const run = wordRun(item, tab ? "" : prefix, pageScale);
    return tab ? [new TextRun({ children: [new Tab()] }), run] : [run];
  });
  return new Paragraph({
    bidirectional: rtl, alignment: cell ? alignment : undefined, tabStops: tabs, frame,
    indent: {
      left: cell && alignment === AlignmentType.LEFT ? cellIndent(leftGap) : 0,
      right: cell && rightAligned ? cellIndent(rightGap) : 0,
    },
    spacing: placement ? {
      before: 0, after: 0, line: Math.round(size * pageScale * 1.13 * 20), lineRule: docx.LineRuleType.EXACT,
    } : { before: 0, after: 0 },
    widowControl: false,
    children: runs,
  });
}

function detectedTable(grid, lines, images, width, pageScale, flow) {
  if (!grid) return null;
  const inside = ({ x, y }) => x >= grid.left - 1 && x < grid.right && y >= grid.top && y < grid.bottom;
  const text = lines.flatMap(({ items }) => items).filter(inside);
  if (!text.length || (!flow && (text.length > 120 || grid.xs.length > 12))) return null;
  let fits = true;
  const tableImages = images.filter((image) => inside({ x: image.x + image.width / 2, y: image.y + image.height / 2 }) &&
    image.width < grid.right - grid.left && image.height < grid.bottom - grid.top);
  const available = flow ? width - margin * 2 : width - grid.left * pageScale;
  const factor = Math.min(pageScale, available / (grid.right - grid.left));
  const columnWidths = grid.xs.slice(1).map((x, index) => Math.round((x - grid.xs[index]) * factor * 20));
  const rows = grid.ys.slice(1).map((bottom, index) => {
    const top = grid.ys[index], band = text.filter((item) => item.y >= top && item.y < bottom);
    const cells = gridCells(grid, top, bottom).map((cell) => {
      const left = grid.xs[cell.column], right = grid.xs[cell.end];
      const contains = (x) => x >= left - (cell.column === 0 ? 1 : 0) && x < right;
      const items = band.filter((item) => contains(item.x));
      const cellImages = tableImages.filter((image) => contains(image.x + image.width / 2) &&
        image.y + image.height / 2 >= top && image.y + image.height / 2 < bottom);
      const cellLines = groupLines(items);
      const limit = Math.max(1, (right - left) * factor - 6);
      const pictures = cellImages.map((image) => ({ ...image, paragraph: imageParagraph(image, limit, flow ? 300 : Math.max(2, bottom - top - 4)) }));
      if (flow) {
        const children = [...flowParagraphs(cellLines, { cellWidth: limit }), ...pictures]
          .sort((a, b) => a.y - b.y).map((entry) => entry.paragraph);
        return makeCell(cell, children, columnWidths);
      }
      const blocks = [...cellLines, ...pictures].sort((a, b) => a.y - b.y);
      const contentHeight = blocks.reduce((total, block) => total + (block.items
        ? Math.max(...block.items.map((item) => item.size)) * 1.23 : Math.min(block.height, bottom - top - 4)), 0);
      if (contentHeight + 2 > (bottom - top) * pageScale) fits = false;
      if (items.some((item) => item.width > right - left + 1)) fits = false;
      const children = blocks.map((block) => block.items ? editableLine(block, width, null, { left, right })
        : block.paragraph);
      return makeCell(cell, children, columnWidths);
    });
    return new TableRow({ children: cells, ...(flow ? {} : { cantSplit: true, height: { value: Math.round((bottom - top) * pageScale * 20), rule: HeightRule.EXACT } }) });
  });
  if (!fits) return null;
  const table = new Table({
    rows, columnWidths, layout: TableLayoutType.FIXED,
    float: flow ? undefined : {
      horizontalAnchor: TableAnchorType.PAGE, verticalAnchor: TableAnchorType.PAGE,
      absoluteHorizontalPosition: Math.round(grid.left * pageScale * 20),
      absoluteVerticalPosition: Math.round(grid.top * pageScale * 20),
      overlap: OverlapType.OVERLAP,
    },
    width: { type: WidthType.DXA, size: columnWidths.reduce((a, b) => a + b, 0) },
    margins: { left: 55, right: 55, top: 0, bottom: 0 },
  });
  return { x: grid.left, y: grid.top, table, text: new Set(text), images: new Set(tableImages) };
}

function makeCell({ column, end, fill }, children, columnWidths) {
  return new TableCell({
    width: { type: WidthType.DXA, size: columnWidths.slice(column, end).reduce((a, b) => a + b, 0) },
    columnSpan: end - column,
    verticalAlign: VerticalAlign.CENTER,
    shading: fill ? { type: ShadingType.CLEAR, fill: fill.slice(2) } : undefined,
    children: children.length ? children : [new Paragraph("")],
  });
}

function imageParagraph(image, maxWidth, maxHeight) {
  const scale = Math.min(1, maxWidth / image.width, maxHeight / image.height);
  return new Paragraph({
    spacing: { after: 0 },
    children: [new ImageRun({
      type: "png", data: image.data,
      transformation: {
        width: Math.max(1, Math.round(image.width * scale * px)),
        height: Math.max(1, Math.round(image.height * scale * px)),
      },
    })],
  });
}

function pageProperties(width, height, padding) {
  return {
    type: SectionType.NEXT_PAGE,
    page: {
      size: {
        width: Math.round(Math.min(width, height) * 20),
        height: Math.round(Math.max(width, height) * 20),
        orientation: width > height ? "landscape" : "portrait",
      },
      margin: { top: padding * 20, bottom: padding * 20, left: padding * 20, right: padding * 20, header: 0, footer: 0 },
    },
  };
}

function positionedPage(data, width, height, { behindDocument = false, altText } = {}) {
  return new Paragraph({
    spacing: { before: 0, after: 0, line: 20, lineRule: docx.LineRuleType.EXACT },
    children: [new ImageRun({
      type: "png", data, altText,
      transformation: { width: width * px, height: height * px },
      floating: {
        horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: 0 },
        verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: 0 },
        wrap: { type: TextWrappingType.NONE }, allowOverlap: true, lockAnchor: true, behindDocument,
      },
    })],
  });
}

async function visualPage(page, viewport, width, height) {
  return positionedPage(await canvasPng(await renderPage(page, viewport, { preserveLayout: true })), width, height, {
    altText: { name: `Página ${page.pageNumber}`, title: `Página ${page.pageNumber} del PDF` },
  });
}

async function marginalGraphic(image, viewport) {
  const nearEdge = image.y < viewport.height * .1 || image.y + image.height > viewport.height * .90;
  if (!nearEdge || image.width < viewport.width * .65 || image.height > viewport.height * .22) return null;
  const hash = await crypto.subtle.digest("SHA-256", image.data);
  return String.fromCharCode(...new Uint8Array(hash));
}

export async function pdfToDocx(bytes, progress, { layout = "flow", ocr = false } = {}) {
  const visual = layout === "visual", flow = layout === "flow";
  const { annots } = visual ? { annots: [] } : await extractFolioAnnots(bytes, { keepAppearances: true });
  const addedText = new Map();
  for (const annot of annots) {
    if (!TEXT_TYPES.has(annot.type)) continue;
    if (!addedText.has(annot.page)) addedText.set(annot.page, []);
    for (const line of textLayout(annot).lines) {
      if (!line.text) continue;
      const [x, y] = textPoint(annot, line.x, line.y);
      addedText.get(annot.page).push({
        str: line.text, transform: [1, 0, 0, annot.fontSize, x, y], width: line.length,
      });
    }
  }
  const task = pdfjsLib.getDocument({ ...DOC_OPTIONS, fontExtraProperties: true, data: bytes.slice() });
  let recognition, worker, ocrFailed = false;
  try {
    const pdf = await task.promise;
    const sections = [];
    const marginalGraphics = new Map();
    let scanned = 0, missingImages = false, removedBackgrounds = false, flowSection = null;
    let recovered = 0, retained = false;
    for (let index = 1; index <= pdf.numPages; index++) {
      progress?.((index - 1) / pdf.numPages, `Página ${index} de ${pdf.numPages}`);
      const page = await pdf.getPage(index);
      const viewport = page.getViewport({ scale: 1 });
      const pageScale = Math.min(1, 1580 / Math.max(viewport.width, viewport.height));
      const width = Math.max(1, viewport.width * pageScale), height = Math.max(1, viewport.height * pageScale);
      if (visual) {
        sections.push({ properties: pageProperties(width, height, 0), children: [await visualPage(page, viewport, width, height)] });
        page.cleanup();
        continue;
      }
      const content = await page.getTextContent();
      content.items.push(...(addedText.get(index) || []));
      const operators = (ocr || content.items.some((item) => item.str?.trim()))
        ? await page.getOperatorList({ annotationMode: pdfjsLib.AnnotationMode.DISABLE }) : null;
      const native = textLines(content, page, viewport).flatMap(({ items }) => items);
      let graphics, recognized;
      if (ocr && !ocrFailed) {
        progress?.((index - 1) / pdf.numPages, `Reconociendo texto en la página ${index} de ${pdf.numPages}…`);
        try {
          recognition ||= await import("./word-ocr.js");
          worker ||= await recognition.createWordOcr();
          graphics = await renderPage(page, viewport, { graphicsOnly: true, preserveLayout: true });
          recognized = await recognition.recognizeGraphics(worker, graphics, viewport, native);
          recovered += recognized.items.length;
          retained ||= recognized.retained;
        } catch {
          ocrFailed = true;
          graphics = undefined;
        }
      }
      const lines = groupLines([...native, ...(recognized?.items || [])]);
      const children = [];
      if (!lines.length) {
        scanned++;
        flowSection = null;
        children.push(await visualPage(page, viewport, width, height));
      } else {
        const grid = findGrid(operators, viewport, { allowOpenEdges: flow });
        const foundImages = flow || grid ? await pageImages(page, viewport, operators) : { images: [], skipped: false };
        const picturesToCopy = flow ? foundImages.images.filter((image) => {
          const coversContent = image.width >= viewport.width * .75 && image.height >= viewport.height * .30;
          const overlapsText = native.some(({ y, x }) => y >= image.y && y <= image.y + image.height &&
            x >= image.x && x <= image.x + image.width);
          if (coversContent && overlapsText) { removedBackgrounds = true; return false; }
          return true;
        }) : foundImages.images;
        const images = [];
        for (const image of picturesToCopy) {
          const crop = recognized?.regions.length
            ? recognition.cleanedGraphic(graphics, viewport, image, recognized.regions)
            : undefined;
          if (crop === undefined) images.push(image);
          else if (crop) {
            const { canvas, ...placement } = crop;
            images.push({ ...placement, data: await canvasPng(canvas) });
          }
        }
        const table = detectedTable(grid, lines, images, width, pageScale, flow);
        missingImages ||= Boolean((flow || table) && foundImages.skipped);
        if (flow) {
          const outside = table ? groupLines(lines.flatMap((line) => line.items).filter((item) => !table.text.has(item))) : lines;
          const pictures = await Promise.all(images.filter((image) => !table?.images.has(image)).map(async (image) => {
            const key = await marginalGraphic(image, viewport);
            if (key) marginalGraphics.set(key, (marginalGraphics.get(key) || 0) + 1);
            return { x: image.x, y: image.y, graphic: key,
              paragraph: imageParagraph(image, width - 2 * margin, Math.max(20, height - 2 * margin - 18)) };
          }));
          const blocks = [...flowParagraphs(outside), ...pictures, ...(table ? [table] : [])].sort((a, b) => a.y - b.y || a.x - b.x);
          const pageSize = `${Math.round(width * 20)}:${Math.round(height * 20)}`;
          if (flowSection?.size !== pageSize) {
            flowSection = { size: pageSize, properties: pageProperties(width, height, margin), blocks: [] };
            sections.push(flowSection);
          }
          flowSection.blocks.push(...blocks);
          page.cleanup();
          continue;
        }
        graphics ||= await renderPage(page, viewport, { graphicsOnly: true });
        if (table) coverGrid(graphics, viewport, grid);
        const background = await canvasPng(graphics);
        // El dibujo de fondo y los marcos usan coordenadas de página, sin consumir espacio del texto.
        children.push(positionedPage(background, width, height, { behindDocument: true }));
        const blocks = table
          ? [...groupLines(lines.flatMap((line) => line.items).filter((item) => !table.text.has(item))), table]
          : lines;
        blocks.sort((a, b) => a.y - b.y || a.x - b.x);
        for (const block of blocks) {
          if (block.table) children.push(block.table);
          else {
            const size = Math.max(...block.items.map((item) => item.size));
            children.push(editableLine(block, width, { top: (block.y - size * .94) * pageScale, scale: pageScale }));
          }
        }
      }
      sections.push({ properties: pageProperties(width, height, margin), children });
      page.cleanup();
    }
    for (const section of sections) {
      if (!section.blocks) continue;
      section.children = section.blocks.filter(({ graphic }) => {
        if ((marginalGraphics.get(graphic) || 0) < 2) return true;
        removedBackgrounds = true;
        return false;
      }).map((entry) => entry.table || entry.paragraph);
    }
    const warning = [
      scanned ? `${scanned} página(s) sin texto recuperable se guardaron como imágenes${ocr ? "" : ", sin OCR"}.` : "",
      recovered ? `OCR recuperó ${recovered} palabras. Revisa el resultado, especialmente nombres y cifras.` : "",
      retained ? "Algunos textos sobre fondos complejos pueden seguir como gráficos en el Word." : "",
      ocrFailed ? "El OCR local no pudo completar el reconocimiento." : "",
      missingImages ? "Algunas imágenes o máscaras no se pudieron recuperar." : "",
      removedBackgrounds ? "Se omitieron fondos superpuestos y gráficos repetidos de los márgenes para mantener el flujo de Word." : "",
    ].filter(Boolean).join(" ");
    return { bytes: await Packer.toArrayBuffer(new Document({ sections })), warning };
  } catch (error) {
    if (error.name === "PasswordException") throw new Error("La conversión no admite PDF protegidos por contraseña.", { cause: error });
    throw error;
  } finally {
    await worker?.terminate();
    await task.destroy();
  }
}
