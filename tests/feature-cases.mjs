import { pdfjsLib, DOC_OPTIONS } from "../js/core/pdfjs.js";
import { extractFolioAnnots } from "../js/core/annotations-io.js";
import { openDocument } from "../js/ui/workspace.js";
import { PDFDocument, PDFName, StandardFonts, rgb } from "../vendor/pdf-lib.esm.min.js";
import docx from "../vendor/docx/index.iife.js";
import { unzipSync } from "../vendor/fflate/browser.js";

const find = (selector) => document.querySelector(selector);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fixture = (bytes, name, type) => new File([bytes], name, { type });
const dialog = (selector) => find(`[role=dialog] ${selector}`);
const getPdf = (bytes) => pdfjsLib.getDocument({ ...DOC_OPTIONS, data: bytes.slice() }).promise;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitFor(fn) {
  for (let i = 0; i < 200; i++) {
    const result = fn();
    if (result) return result;
    await delay(50);
  }
  throw new Error(`No apareció el resultado: ${document.querySelector("#toasts")?.textContent || fn}`);
}

function upload(input, ...files) {
  const data = new DataTransfer();
  for (const file of files) data.items.add(file);
  input.files = data.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

async function makePdf(labels, image) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const raster = image && await pdf.embedPng(image);
  for (const label of labels) {
    const page = pdf.addPage([340, 430]);
    if (label) page.drawText(label, { x: 32, y: 391, size: 19, font });
    if (raster) page.drawImage(raster, { x: 32, y: 310, width: 100, height: 40 });
  }
  return pdf.save();
}

function makeImage() {
  const canvas = document.createElement("canvas");
  canvas.width = 120;
  canvas.height = 48;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#d52032";
  ctx.fillRect(12, 6, 96, 36);
  return new Promise((resolve) => canvas.toBlob(async (blob) => resolve(new Uint8Array(await blob.arrayBuffer()))));
}

async function previewPixels() {
  const preview = dialog("img");
  await preview.decode();
  const canvas = document.createElement("canvas");
  canvas.width = preview.naturalWidth;
  canvas.height = preview.naturalHeight;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(preview, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

async function facts(bytes) {
  const pdf = await getPdf(bytes);
  try {
    const output = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const p = await pdf.getPage(n);
      const text = (await p.getTextContent()).items.map((item) => item.str).join(" ").replace(/\s+/g, " ");
      const ops = (await p.getOperatorList()).fnArray;
      output.push({ text, image: [pdfjsLib.OPS.paintImageXObject, pdfjsLib.OPS.paintInlineImageXObject].some((op) => ops.includes(op)) });
    }
    return output;
  } finally { await pdf.destroy(); }
}

async function checkStamp(bytes, corners, onImage) {
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(0), refs = page.node.Annots();
  const stamps = [];
  for (let i = 0; i < (refs?.size() || 0); i++) {
    const annot = doc.context.lookup(refs.get(i));
    if (annot.get(PDFName.of("Subtype")) === PDFName.of("Stamp")) stamps.push(annot);
  }
  assert(stamps.length === (corners ? 1 : 0), "El PDF debe tener exactamente los sellos esperados.");
  if (!corners) return;
  const form = stamps[0].lookup(PDFName.of("AP")).lookup(PDFName.of("N"));
  assert(form.dict.lookup(PDFName.of("Resources")).lookup(PDFName.of("XObject")).lookup(PDFName.of("Sig")),
    "El sello debe incorporar un objeto de imagen en su apariencia.");
  const pdf = await getPdf(bytes);
  try {
    const p = await pdf.getPage(1), viewport = p.getViewport({ scale: 1 });
    const canvas = document.createElement("canvas");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext("2d");
    await p.render({ canvasContext: ctx, viewport }).promise;
    const [x, y] = viewport.convertToViewportPoint((corners[2] + corners[4]) / 2, (corners[3] + corners[5]) / 2);
    const [r, g, b] = ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data;
    assert(r > 165 && g < 85 && b < 100, `PDF.js debe renderizar el sello incrustado en el punto guardado (${r},${g},${b}).`);
    onImage?.(canvas);
  } finally { await pdf.destroy(); }
}

export async function runFeatureCases(report, saveArtifact, showImage) {
  const downloads = [];
  const anchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download && this.href.startsWith("blob:")) downloads.push(fetch(this.href).then(async (r) => ({
      name: this.download, bytes: new Uint8Array(await r.arrayBuffer()),
    })));
    else anchorClick.call(this);
  };
  const nextDownload = async () => {
    const promise = await waitFor(() => downloads[0]);
    downloads.shift();
    const artifact = await promise;
    saveArtifact(artifact);
    return artifact;
  };
  const pointer = (target, type, x, y) => target.dispatchEvent(new PointerEvent(type, {
    pointerId: 99, pointerType: "mouse", button: 0, bubbles: true, clientX: x, clientY: y,
  }));
  function drag(selector, dx, dy) {
    const target = find(selector), layer = target.closest(".folio-layer");
    const capture = layer.setPointerCapture;
    // La captura real requiere eventos de hardware. La secuencia se entrega a su receptor.
    layer.setPointerCapture = () => {};
    try {
      const rect = target.getBoundingClientRect();
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      pointer(target, "pointerdown", x, y);
      pointer(layer, "pointermove", x + dx, y + dy);
      pointer(layer, "pointerup", x + dx, y + dy);
    } finally { layer.setPointerCapture = capture; }
  }

  try {
    const raster = await makeImage();
    const original = await makePdf(["Folio texto editable"], raster);
    const tab = await openDocument({ name: "prueba-folio.pdf", bytes: original });
    await waitFor(() => tab.container.querySelector(".folio-layer"));
    tab.setScale("page-fit");
    tab.rotate(90);
    await delay(250);
    find("#btnSignature").click();
    upload(dialog('input[type="file"]'), fixture(raster, "firma.png", "image/png"));
    await waitFor(() => !dialog("img").hidden && !dialog("button.btn-primary").disabled);
    assert((await previewPixels()).data[3] === 0, "La firma PNG debe conservar su transparencia.");
    dialog("button.btn-primary").click();
    await waitFor(() => folio.app.tool === "signature");
    const layer = tab.container.querySelector(".folio-layer");
    const rect = layer.getBoundingClientRect();
    pointer(layer, "pointerdown", rect.x + rect.width * 0.5, rect.y + rect.height * 0.55);
    const signature = () => folio.app.active.annots.find((item) => item.type === "signature");
    const before = signature().corners.slice();
    drag(".viewer-container:not([hidden]) .signature-image", 36, 25);
    const moved = signature().corners.slice();
    assert(Math.hypot(before[0] - moved[0], before[1] - moved[1]) > 10, "Arrastrar debe mover la firma.");
    drag(".viewer-container:not([hidden]) .signature-handle", 42, 17);
    const after = signature().corners.slice();
    const ratio = ([x, y, rx, ry, bx, by]) => Math.hypot(rx - x, ry - y) / Math.hypot(bx - x, by - y);
    assert(Math.hypot(after[2] - after[0], after[3] - after[1]) > Math.hypot(moved[2] - moved[0], moved[3] - moved[1]),
      "Arrastrar el tirador debe aumentar el tamaño.");
    assert(Math.abs(ratio(after) - 2.5) < 0.001, "La firma debe mantener su proporción.");
    await folio.actions.download();
    const signed = await nextDownload();
    await checkStamp(signed.bytes, after, (canvas) => showImage?.("Firma incrustada", canvas));
    const reopened = await openDocument({ name: "firma-reabierta.pdf", bytes: signed.bytes });
    reopened.setScale("page-fit");
    assert(JSON.stringify(signature().corners) === JSON.stringify(after), "La reapertura debe conservar la firma editable y sus coordenadas.");
    const pick = await waitFor(() => reopened.container.querySelector(".signature-image"));
    pick.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await waitFor(() => find('[aria-label="Eliminar firma"]')).then((button) => button.click());
    await folio.actions.download();
    await checkStamp((await nextDownload()).bytes, null);
    report("Firma PNG, vista girada, movimiento, proporción, render del PDF, reapertura y borrado");

    const jpegCanvas = document.createElement("canvas");
    jpegCanvas.width = 120; jpegCanvas.height = 60;
    const jpegCtx = jpegCanvas.getContext("2d");
    jpegCtx.fillStyle = "#f2e6d0";
    jpegCtx.fillRect(0, 0, 120, 60);
    const blank = await new Promise((resolve) => jpegCanvas.toBlob(resolve, "image/jpeg"));
    jpegCtx.fillStyle = "#183453";
    jpegCtx.fillRect(26, 23, 66, 14);
    const jpg = await new Promise((resolve) => jpegCanvas.toBlob(resolve, "image/jpeg"));

    find("#btnSignature").click();
    upload(dialog('input[type="file"]'), fixture(blank, "sin-trazo.jpg", "image/jpeg"));
    await waitFor(() => !dialog("[role=status]").hidden);
    assert(dialog("button.btn-primary").disabled, "Una imagen sin trazo debe mantener desactivada la colocación.");
    upload(dialog('input[type="file"]'), fixture(jpg, "firma.jpg", "image/jpeg"));
    await waitFor(() => !dialog("img").hidden);
    const { data: jpegPixels, width: jpegWidth } = await previewPixels();
    const ink = (30 * jpegWidth + 58) * 4;
    assert(jpegPixels[3] === 0 && jpegPixels[ink + 2] > jpegPixels[ink] && jpegPixels[ink + 3] > 245,
      "El fondo de color del JPG debe desaparecer y el trazo azul debe conservar su color.");
    report("JPG con fondo eliminado, tinta conservada y aviso para una imagen sin trazo");

    const textOption = dialog('input[value="text"]');
    textOption.click();
    const textInput = dialog('input[type="text"]');
    textInput.value = "María Pérez";
    textInput.dispatchEvent(new Event("input", { bubbles: true }));
    await waitFor(() => !dialog("img").hidden);
    const { data: textPixels } = await previewPixels();
    assert(textPixels[3] === 0 && textPixels.some((value, index) => index % 4 === 3 && value > 200),
      "La firma escrita debe tener trazo visible y fondo transparente.");
    const textImage = dialog("img").src;
    dialog("button.btn-primary").click();
    await waitFor(() => folio.app.tool === "signature");
    const textLayer = reopened.container.querySelector(".folio-layer");
    const textRect = textLayer.getBoundingClientRect();
    pointer(textLayer, "pointerdown", textRect.x + textRect.width * 0.5, textRect.y + textRect.height * 0.65);
    await folio.actions.download();
    const textPdf = await nextDownload();
    const { annots: textAnnots } = await extractFolioAnnots(textPdf.bytes);
    assert(textAnnots.length === 1 && textAnnots[0].type === "signature" && textAnnots[0].image === textImage,
      "El PDF reabierto debe conservar la firma escrita.");
    report("Firma escrita en cursiva con fondo transparente, guardada y reabierta en PDF");

    find("#tabHome").click();
    find("#homePdfWord").click();
    dialog('input[value="editable"]').click();
    upload(dialog('input[type="file"]'), fixture(original, "editable.pdf", "application/pdf"));
    dialog("button.btn-primary").click();
    const exported = await nextDownload();
    assert(exported.name === "editable.docx", "La descarga debe llevar la extensión DOCX.");
    const archive = unzipSync(exported.bytes);
    const main = new TextDecoder().decode(archive["word/document.xml"]);
    assert(archive["[Content_Types].xml"] && /<w:t[^>]*>Folio texto editable<\/w:t>/.test(main) &&
      Object.keys(archive).some((key) => /^word\/media\/.+\.png$/.test(key)) && /<w:drawing>/.test(main),
      "El DOCX debe contener texto editable y una imagen con referencia.");
    report("PDF a DOCX válido con texto editable e imagen");

    const design = await PDFDocument.create();
    const regular = await design.embedFont(StandardFonts.Helvetica);
    const bold = await design.embedFont(StandardFonts.HelveticaBold);
    const firstDesign = design.addPage([340, 430]);
    const coverGraphic = document.createElement("canvas");
    coverGraphic.width = 340; coverGraphic.height = 430;
    const coverCtx = coverGraphic.getContext("2d");
    coverCtx.fillStyle = "#e8f1f5";
    coverCtx.fillRect(0, 0, 340, 430);
    coverCtx.fillStyle = "#326c86";
    coverCtx.fillRect(0, 0, 340, 18);
    const cover = await design.embedPng(coverGraphic.toDataURL("image/png"));
    firstDesign.drawImage(cover, { x: 0, y: 0, width: 340, height: 430 });
    const banner = await design.embedPng(raster);
    firstDesign.drawImage(banner, { x: 0, y: 412, width: 340, height: 18 });
    firstDesign.drawText("Informe de entrega", { x: 35, y: 390, size: 20, font: bold });
    firstDesign.drawRectangle({ x: 32, y: 335, width: 272, height: 30, color: rgb(0.84, 0.91, 0.97) });
    const rule = (x1, y1, x2, y2) => firstDesign.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 0.7 });
    for (const y of [365, 335, 305, 275]) rule(32, y, 304, y);
    for (const x of [32, 304]) rule(x, 275, x, 365);
    for (const x of [150, 230]) rule(x, 275, x, 335);
    const entries = [
      ["Detalle del pedido", 112, 346, bold], ["Artículo", 39, 316, bold], ["Cantidad", 158, 316, bold],
      ["Precio", 239, 316, bold], ["Cámara", 39, 286, regular], ["19.50", 265, 286, regular],
    ];
    for (const [text, x, y, font] of entries) firstDesign.drawText(text, { x, y, font, size: 11 });
    firstDesign.drawText("Fin del detalle", { x: 35, y: 248, size: 11, font: regular });
    firstDesign.drawText("Texto corrido que empieza aquí", { x: 35, y: 220, size: 11, font: regular });
    firstDesign.drawText("y continúa en la siguiente línea.", { x: 35, y: 207, size: 11, font: regular });
    firstDesign.drawRectangle({ x: 310, y: 5, width: 20, height: 14, color: rgb(0.8, 0.1, 0.1) });
    const secondDesign = design.addPage([480, 260]);
    secondDesign.drawImage(banner, { x: 0, y: 242, width: 480, height: 18 });
    secondDesign.drawText("Página horizontal", { x: 45, y: 212, size: 20, font: bold });
    secondDesign.drawRectangle({ x: 450, y: 5, width: 20, height: 14, color: rgb(0.1, 0.35, 0.8) });
    const designBytes = await design.save();
    saveArtifact({ name: "diseno-referencia.pdf", bytes: designBytes });

    find("#homePdfWord").click();
    assert(dialog('input[value="flow"]').checked, "Documento Word normal debe ser el modo inicial.");
    dialog('input[value="visual"]').click();
    upload(dialog('input[type="file"]'), fixture(designBytes, "diseno-fiel.pdf", "application/pdf"));
    dialog("button.btn-primary").click();
    const visual = unzipSync((await nextDownload()).bytes);
    const visualXml = new TextDecoder().decode(visual["word/document.xml"]);
    assert((visualXml.match(/<wp:anchor /g) || []).length === 2 && (visualXml.match(/<w:sectPr>/g) || []).length === 2 &&
      visualXml.indexOf('name="Página 1"') < visualXml.indexOf('name="Página 2"') &&
      /w:w="6800" w:h="8600"/.test(visualXml) && /w:w="9600" w:h="5200"/.test(visualXml),
      "El DOCX visual debe conservar dos páginas, su orden y sus dimensiones.");
    const media = Object.keys(visual).filter((key) => /^word\/media\/.+\.png$/.test(key));
    assert(media.length === 2, "El DOCX visual debe incluir una imagen por página.");
    const rendered = [];
    for (const key of media) {
      const bitmap = await createImageBitmap(new Blob([visual[key]], { type: "image/png" }));
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width; canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(bitmap, 0, 0);
      const [r, , b] = ctx.getImageData(bitmap.width - 50, bitmap.height - 24, 1, 1).data;
      rendered.push({ landscape: bitmap.width > bitmap.height, marker: r > b ? "red" : "blue" });
      bitmap.close();
    }
    assert(rendered.some((page) => page.landscape && page.marker === "blue") &&
      rendered.some((page) => !page.landscape && page.marker === "red"),
      "Las imágenes deben conservar las marcas de color en su posición y la orientación de cada página.");
    report("PDF a Word conservando diseño, tamaño, orden y contenido visible de páginas vertical y horizontal");

    find("#homePdfWord").click();
    dialog('input[value="editable"]').click();
    upload(dialog('input[type="file"]'), fixture(designBytes, "tabla-editable.pdf", "application/pdf"));
    dialog("button.btn-primary").click();
    const tableDoc = unzipSync((await nextDownload()).bytes);
    const tableXml = new TextDecoder().decode(tableDoc["word/document.xml"]);
    const parsed = new DOMParser().parseFromString(tableXml, "application/xml");
    const get = (node, name) => [...node.getElementsByTagNameNS("*", name)];
    const table = get(parsed, "tbl")[0];
    assert(table, "La tabla delimitada del PDF debe convertirse en una tabla real de Word.");
    const cellText = get(table, "tr").map((row) => get(row, "tc").map((cell) => get(cell, "t").map((t) => t.textContent).join("")));
    assert(JSON.stringify(cellText) === JSON.stringify([["Detalle del pedido"], ["Artículo", "Cantidad", "Precio"], ["Cámara", "", "19.50"]]),
      `La tabla editable debe conservar el orden y la celda vacía: ${JSON.stringify(cellText)}`);
    assert(/<w:gridSpan w:val="3"/.test(tableXml) && /w:fill="D6E8F7"/i.test(tableXml) &&
      /<w:jc w:val="center"/.test(tableXml) && /<w:jc w:val="right"/.test(tableXml) &&
      tableXml.indexOf("Informe de entrega") < tableXml.indexOf("<w:tbl>") && tableXml.indexOf("Fin del detalle") > tableXml.indexOf("</w:tbl>"),
      `El DOCX editable debe conservar posición del título, encabezado combinado y relleno de la tabla. Relleno: ${tableXml.match(/w:fill="[^"]+"/g)}`);
    assert(/<wp:anchor [^>]*behindDoc="1"/.test(tableXml) &&
      /<wp:positionH relativeFrom="page"><wp:posOffset>0<\/wp:posOffset>/.test(tableXml) &&
      (tableXml.match(/<w:sectPr>/g) || []).length === 2,
      "El fondo de página completa debe quedar detrás del texto y anclado a la página original.");
    let coverWithoutTitle = false;
    for (const key of Object.keys(tableDoc).filter((key) => /^word\/media\/.+\.png$/.test(key))) {
      const bitmap = await createImageBitmap(new Blob([tableDoc[key]], { type: "image/png" }));
      if (bitmap.width === 680 && bitmap.height === 860) {
        const background = document.createElement("canvas");
        background.width = bitmap.width;
        background.height = bitmap.height;
        const ctx = background.getContext("2d");
        ctx.drawImage(bitmap, 0, 0);
        const titlePixels = ctx.getImageData(68, 45, 330, 38).data;
        coverWithoutTitle = titlePixels[2] > 225 && !titlePixels.some((value, index) => index % 4 === 0 && value < 200);
      }
      bitmap.close();
    }
    assert(coverWithoutTitle && /<w:framePr /.test(tableXml),
      "El fondo no debe llevar una segunda copia del título y el título se conserva como texto editable.");
    report("PDF a Word editable con tabla, encabezado combinado, columnas y celdas vacías en orden");

    find("#homePdfWord").click();
    upload(dialog('input[type="file"]'), fixture(designBytes, "word-normal.pdf", "application/pdf"));
    dialog("button.btn-primary").click();
    const flowArchive = unzipSync((await nextDownload()).bytes);
    const flowXml = new TextDecoder().decode(flowArchive["word/document.xml"]);
    assert(!/<w:framePr|<w:tblpPr|<wp:anchor/.test(flowXml), "Un Word normal no debe contener marcos ni tablas flotantes en las páginas de texto.");
    assert(!/<w:drawing/.test(flowXml), "Las franjas repetidas al principio de las páginas no deben interrumpir el flujo del texto.");
    const flowDocument = new DOMParser().parseFromString(flowXml, "application/xml");
    const flowText = get(flowDocument, "p").map((p) => get(p, "t").map((t) => t.textContent).join(""));
    assert(flowText.includes("Texto corrido que empieza aquí y continúa en la siguiente línea."),
      "Las líneas de un mismo párrafo deben poder editarse como un solo párrafo.");
    const flowTable = get(flowDocument, "tbl")[0];
    assert(flowTable && get(flowTable, "tr").length === 3 && get(flowTable, "tc").length === 7,
      "Se debe conservar una tabla de Word con sus filas y celdas editables.");
    report("Word normal con párrafos corridos, tabla nativa y sin marcos flotantes");



    const { Document, Packer, Paragraph, TextRun, ImageRun, Table, TableRow, TableCell } = docx;
    const word = await Packer.toArrayBuffer(new Document({ sections: [{ children: [
      new Paragraph({ alignment: "center", children: [new TextRun({ text: "Árbol y edición Word", bold: true, size: 38, color: "135991" })] }),
      new Paragraph({ children: [new ImageRun({ type: "png", data: raster, transformation: { width: 160, height: 64 } })] }),
      new Table({ rows: [new TableRow({ children: ["Celda uno", "Celda dos"].map((text) =>
        new TableCell({ children: [new Paragraph(text)] })) })] }),
      new Paragraph({ pageBreakBefore: true, text: "Segunda página" }),
    ] }] }));
    find("#homeWordPdf").click();
    upload(dialog("input"), fixture(word, "texto-imagen.docx"));
    dialog("button.btn-primary").click();
    const converted = await nextDownload();
    const pages = await facts(converted.bytes);
    assert(converted.name === "texto-imagen.pdf" && pages.length === 2, "El DOCX con un salto debe producir un PDF válido de dos páginas.");
    assert(pages[0].text.includes("Árbol y edición Word") && pages[0].text.includes("Celda dos") &&
      pages[0].image && pages[1].text.includes("Segunda página"), "El PDF debe conservar texto acentuado, tabla, imagen y salto de página.");
    if (showImage) {
      const rendered = await getPdf(converted.bytes);
      try {
        const first = await rendered.getPage(1), canvas = document.createElement("canvas");
        const viewport = first.getViewport({ scale: 0.8 });
        canvas.width = viewport.width; canvas.height = viewport.height;
        await first.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
        showImage("PDF convertido desde Word", canvas);
      } finally { await rendered.destroy(); }
    }
    report("DOCX a PDF válido con texto seleccionable, tabla, salto de página e imagen");

    find("#homePdfWord").click();
    dialog('input[value="editable"]').click();
    upload(dialog('input[type="file"]'), fixture(await makePdf([null], raster), "escaneado.pdf", "application/pdf"));
    dialog("button.btn-primary").click();
    const scan = unzipSync((await nextDownload()).bytes);
    assert(Object.keys(scan).some((key) => /^word\/media\/.+\.png$/.test(key)) && find("#toasts").textContent.includes("sin OCR"),
      "La página escaneada debe conservarse como imagen y advertir sobre OCR.");
    report("PDF escaneado convertido a imagen con aviso sin OCR");

    const heading = document.createElement("canvas");
    heading.width = 760;
    heading.height = 120;
    const headingContext = heading.getContext("2d");
    headingContext.fillStyle = "#fff";
    headingContext.fillRect(0, 0, heading.width, heading.height);
    headingContext.fillStyle = "#161616";
    headingContext.font = "bold 48px Arial";
    headingContext.fillText("CARACTERÍSTICAS TÉCNICAS", 24, 79);
    const mixed = await PDFDocument.create();
    const ocrPage = mixed.addPage([450, 430]);
    const nativeFont = await mixed.embedFont(StandardFonts.Helvetica);
    const headingImage = await mixed.embedPng(heading.toDataURL("image/png"));
    const photo = await mixed.embedPng(raster);
    ocrPage.drawImage(headingImage, { x: 30, y: 285, width: 380, height: 60 });
    ocrPage.drawText("Modelo Quest 3S", { x: 30, y: 365, size: 16, font: nativeFont });
    ocrPage.drawImage(photo, { x: 30, y: 200, width: 100, height: 40 });
    const scanCanvas = document.createElement("canvas");
    scanCanvas.width = 900;
    scanCanvas.height = 860;
    const scanContext = scanCanvas.getContext("2d");
    scanContext.fillStyle = "#fff";
    scanContext.fillRect(0, 0, 900, 860);
    scanContext.drawImage(heading, 60, 170);
    scanContext.fillStyle = "#d52032";
    scanContext.fillRect(60, 380, 200, 80);
    const scanImage = await mixed.embedPng(scanCanvas.toDataURL("image/png"));
    mixed.addPage([450, 430]).drawImage(scanImage, { x: 0, y: 0, width: 450, height: 430 });
    const mixedBytes = await mixed.save();
    assert(!(await facts(mixedBytes))[0].text.includes("TÉCNICAS"), "El título de prueba debe existir solo como imagen en el PDF.");
    for (const layout of ["flow", "editable"]) {
      find("#homePdfWord").click();
      dialog(`input[value="${layout}"]`).click();
      dialog("[data-word-ocr] input").click();
      upload(dialog('input[type="file"]'), fixture(mixedBytes, `titulos-ocr-${layout}.pdf`, "application/pdf"));
      dialog("button.btn-primary").click();
      const ocrDoc = unzipSync((await nextDownload()).bytes);
      const xml = new DOMParser().parseFromString(new TextDecoder().decode(ocrDoc["word/document.xml"]), "application/xml");
      const words = [...xml.getElementsByTagName("w:t")].map(({ textContent }) => textContent);
      const text = words.join(" ");
      assert((text.match(/CARACTERÍSTICAS/g) || []).length === 2 && (text.match(/TÉCNICAS/g) || []).length === 2 &&
        (text.match(/Modelo Quest 3S/g) || []).length === 1 && xml.getElementsByTagName("w:drawing").length === 2,
        `OCR ${layout} debe recuperar los dos títulos, conservar el texto nativo sin duplicarlo y mantener el gráfico. Texto: ${text}`);
    }
    report("OCR local en PDF mixto y página escaneada, con texto editable y gráficos conservados");

    const pendingCorners = tab.annots[0].corners.map((value, i) => i % 2 ? value : value + 8);
    tab.updateAnnot(tab.annots[0].id, { corners: pendingCorners });
    const first = await makePdf(["Primero A", "Primero B"]);
    const last = await makePdf(["Último"]);
    find("#homeMerge").click();
    upload(dialog("input"), fixture(first, "primero.pdf"), fixture(last, "último.pdf"), fixture(first, "quitar.pdf"));
    dialog("li:last-child [data-remove]").click();
    dialog("select").value = tab.id;
    dialog("select").dispatchEvent(new Event("change"));
    dialog("[data-add-tab]").click();
    dialog('li:last-child [data-move="-1"]').click();
    dialog("[data-merge-download]").click();
    const combined = await nextDownload();
    const merged = await facts(combined.bytes);
    assert(merged.map(({ text }) => text).join("|") === "Primero A|Primero B|Folio texto editable|Último", "Orden inesperado de las páginas del PDF unido.");
    assert(merged[2].image, "La unión debe conservar la imagen del PDF abierto.");
    const combinedDoc = await PDFDocument.load(combined.bytes);
    const annots = combinedDoc.getPage(2).node.Annots();
    assert(tab.dirty && annots?.size() === 1 && annots.lookup(0).get(PDFName.of("Subtype")) === PDFName.of("Stamp"),
      "La unión debe conservar la firma y los cambios pendientes de la pestaña.");
    const model = JSON.parse(annots.lookup(0).get(PDFName.of("FolioData")).decodeText());
    assert(JSON.stringify(model.corners) === JSON.stringify(pendingCorners), "La unión debe incorporar el último movimiento sin guardar.");
    find(`#docTabs [data-id="${tab.id}"]`).click();
    find('#toolsList [data-open="merge"]').click();
    assert(dialog("li").textContent.includes("PDF actual") && dialog("[data-merge-open]").disabled,
      "Unir desde una pestaña debe incluir el PDF actual y pedir un segundo documento.");
    upload(dialog("input"), fixture(last, "agregado.pdf"));
    assert(!dialog("[data-merge-open]").disabled, "Un solo PDF adicional debe habilitar la unión.");
    dialog("[data-merge-open]").click();
    const opened = await waitFor(() => folio.app.active?.name === "folios-unidos.pdf" && folio.app.active);
    const openedPages = await facts(opened.origBytes);
    assert(downloads.length === 0 && openedPages.map(({ text }) => text).join("|") === "Folio texto editable|Último" &&
      JSON.stringify(opened.annots[0]?.corners) === JSON.stringify(pendingCorners) && tab.dirty,
      "La unión debe abrirse sin descarga y conservar los cambios pendientes y la pestaña original.");
    report("PDF actual incluido automáticamente y unido con otro archivo sin guardar ni descargar");
    tab.markSaved(signed.bytes);

    report("Unión de archivos locales y pestaña abierta, con reordenación, eliminación y verificación de cada página");

    const sourceOrder = await openDocument({ name: "original-organizador.pdf", bytes: first });
    sourceOrder.addAnnot({ type: "note", page: 1, point: [45, 300], color: "#ffd43b", contents: "Pendiente antes de insertar" });
    const tabCount = folio.app.tabs.length;
    find('#toolsList [data-open="organize"]').click();
    assert(dialog("ol").children.length === 2 && dialog("[data-apply]").disabled, "El organizador debe listar el PDF activo.");
    upload(dialog("input"), fixture(last, "insertado.pdf"));
    await waitFor(() => dialog("ol")?.children.length === 3);
    dialog('[data-action="up"]').click();
    dialog('[data-action="rotate"]').click();
    dialog("[data-apply]").click();
    await waitFor(() => !sourceOrder.changingContent && sourceOrder.numPages === 3);
    const arrangedBytes = await sourceOrder.buildBytes();
    const arrangedPages = await facts(arrangedBytes);
    const arrangedDoc = await PDFDocument.load(arrangedBytes);
    assert(folio.app.active === sourceOrder && folio.app.tabs.length === tabCount && sourceOrder.dirty && downloads.length === 0 &&
      arrangedPages.map(({ text }) => text).join("|") === "Último|Primero A|Primero B" &&
      arrangedDoc.getPage(0).getRotation().angle === 90 &&
      sourceOrder.annots[0].page === 2 && sourceOrder.annots[0].contents === "Pendiente antes de insertar",
      "La inserción debe cambiar la misma pestaña, remapear las anotaciones pendientes y respetar el orden y giro.");
    assert(await sourceOrder.undo() && sourceOrder.numPages === 2 && sourceOrder.annots[0].page === 1,
      "Deshacer debe restaurar las páginas y anotaciones originales.");
    assert(await sourceOrder.redo() && sourceOrder.numPages === 3 && sourceOrder.annots[0].page === 2,
      "Rehacer debe restaurar la inserción y remapear las anotaciones.");
    find('#toolsList [data-open="organize"]').click();
    dialog('li:last-child button').click();
    dialog('[data-action="remove"]').click();
    dialog("[data-apply]").click();
    await waitFor(() => !sourceOrder.changingContent && sourceOrder.numPages === 2);
    assert((await facts(await sourceOrder.buildBytes())).map(({ text }) => text).join("|") === "Último|Primero A",
      "Quitar una página debe actualizar la misma pestaña.");
    sourceOrder.markSaved(await sourceOrder.buildBytes());
    report("Insertar, mover, girar y quitar páginas en la misma pestaña, con deshacer y rehacer");

    find('#toolsList [data-open="organize"]').click();
    dialog("li:first-child button").click();
    dialog('[data-action="blank"]').click();
    await waitFor(() => dialog("ol")?.children.length === 3);
    dialog("[data-apply]").click();
    await waitFor(() => !sourceOrder.changingContent && sourceOrder.numPages === 3);
    const blankBytes = await sourceOrder.buildBytes();
    assert(folio.app.active === sourceOrder && folio.app.tabs.length === tabCount && sourceOrder.dirty &&
      (await facts(blankBytes)).map(({ text }) => text).join("|") === "Último||Primero A",
      "La página en blanco debe quedar después de la seleccionada en la misma pestaña.");
    const blankDoc = await PDFDocument.load(blankBytes);
    assert(blankDoc.getPage(1).getWidth() === blankDoc.getPage(0).getHeight() &&
      blankDoc.getPage(1).getHeight() === blankDoc.getPage(0).getWidth(),
      "La página en blanco debe tomar el tamaño visible de la página seleccionada, incluso si está girada.");

    find('#toolsList [data-open="exportPages"]').click();
    dialog("[data-range] input").value = "4";
    dialog("[data-export]").click();
    assert(!dialog("[role=alert]").hidden && downloads.length === 0,
      "Extraer una página fuera de rango debe mostrar el error sin descargar.");
    dialog("[data-range] input").value = "3, 1";
    dialog("[data-export]").click();
    const extracted = await nextDownload();
    assert(extracted.name.endsWith("-extraido.pdf") &&
      (await facts(extracted.bytes)).map(({ text }) => text).join("|") === "Primero A|Último" &&
      sourceOrder.dirty && sourceOrder.numPages === 3 && folio.app.active === sourceOrder,
      "Extraer genera un PDF en el orden solicitado e incluye el documento pendiente sin modificarlo.");

    find('#toolsList [data-open="exportPages"]').click();
    dialog("select").value = "split";
    dialog("select").dispatchEvent(new Event("change", { bubbles: true }));
    dialog("[data-chunk] input").value = "2";
    dialog("[data-export]").click();
    const split = await nextDownload();
    const parts = unzipSync(split.bytes);
    assert(split.name.endsWith("-partes.zip") && Object.keys(parts).length === 2 &&
      (await facts(parts["parte-1.pdf"])).map(({ text }) => text).join("|") === "Último|" &&
      (await facts(parts["parte-2.pdf"])).map(({ text }) => text).join("|") === "Primero A",
      "Dividir debe producir un ZIP con dos PDF válidos y páginas en orden.");
    sourceOrder.markSaved(blankBytes);
    report("Página en blanco, extracción con orden elegido y división en PDF válidos dentro de un ZIP");

    const formDoc = await PDFDocument.create();
    const formPage = formDoc.addPage([340, 430]);
    const field = formDoc.getForm().createTextField("pedido");
    field.addToPage(formPage, { x: 35, y: 345, width: 200, height: 24 });
    const formTab = await openDocument({ name: "formulario-union-folio.pdf", bytes: await formDoc.save() });
    const fieldInput = await waitFor(() => formTab.container.querySelector('.annotationLayer input[name="pedido"]'));
    fieldInput.focus();
    fieldInput.value = "Pedido de prueba";
    fieldInput.dispatchEvent(new Event("input", { bubbles: true }));
    fieldInput.blur();
    const formBytes = await formTab.buildBytes();
    assert(formTab.formsDirty, "Serializar un formulario para exportarlo debe conservar el estado pendiente.");
    const { mergePdfs } = await import("../js/core/merge.js");
    const withForm = await mergePdfs([
      { name: "Formulario", read: () => formTab.buildBytes() },
      { name: "PDF normal", read: () => last },
    ]);
    const mergedForm = await facts(withForm);
    formTab.markSaved(formBytes);
    const persistedValue = (await PDFDocument.load(formBytes)).getForm().getTextField("pedido").getText();
    assert(mergedForm[0].text.includes("Pedido de prueba") && mergedForm[1].text === "Último",
      `La unión debe conservar el valor del formulario abierto. Valor fuente: ${persistedValue}. Páginas: ${JSON.stringify(mergedForm)}`);
    report("Unión con formulario abierto y conservación del valor pendiente");
    find('#toolsList [data-open="organize"]').click();
    upload(dialog("input"), fixture(last, "anexo-formulario.pdf"));
    await waitFor(() => dialog("ol")?.children.length === 2);
    dialog("[data-apply]").click();
    await waitFor(() => !formTab.changingContent && formTab.numPages === 2);
    const keptForm = (await PDFDocument.load(await formTab.buildBytes())).getForm();
    assert(keptForm.getTextField("pedido").getText() === "Pedido de prueba" && folio.app.active === formTab,
      "Insertar páginas debe mantener el campo del PDF actual editable y conservar el valor rellenado.");
    formTab.markSaved(await formTab.buildBytes());
    report("Inserción en formulario abierto con conservación del campo editable");


    const editTab = await openDocument({ name: "edicion-folio-prueba.pdf", bytes: await makePdf(["Uno", "Dos", "Tres"]) });
    await waitFor(() => editTab.container.querySelector(".folio-layer"));
    find('#quickTools [data-tool="text"]').click();
    const editLayer = editTab.container.querySelector(".folio-layer");
    const box = editLayer.getBoundingClientRect();
    pointer(editLayer, "pointerdown", box.x + box.width * 0.2, box.y + box.height * 0.25);
    dialog("textarea").value = "Texto colocado";
    dialog(".btn-primary").click();
    await waitFor(() => editTab.annots.length === 1);
    const editButton = await waitFor(() => find('[aria-label="Anotación seleccionada"] [data-act="edit"]'));
    editButton.click();
    dialog("textarea").value = "Texto actualizado";
    dialog(".btn-primary").click();
    await waitFor(() => editTab.annots[0].contents === "Texto actualizado");
    assert(editTab.container.querySelector('[data-text-type="freetext"]').textContent === "Texto actualizado",
      "El visor debe mostrar el texto editado.");
    report("Cuadro de texto añadido y editado desde el visor");

    find('#toolsList [data-open="footer"]').click();
    dialog("[data-template]").value = "Informe interno";
    dialog("[data-numbered]").checked = true;
    dialog("[data-from]").value = "2";
    dialog("select").value = "right";
    dialog(".btn-primary").click();
    await waitFor(() => editTab.annots.length === 3);
    editTab.undo();
    assert(editTab.annots.length === 1, "Deshacer debe retirar el pie de todas las páginas del intervalo.");
    editTab.redo();
    await folio.actions.download();
    const edited = await nextDownload();
    const { annots: editAnnots } = await extractFolioAnnots(edited.bytes);
    editAnnots.sort((a, b) => a.page - b.page);
    assert(editAnnots.length === 3 && editAnnots[0].contents === "Texto actualizado" &&
      editAnnots[1].contents === "Informe interno · Página 2 de 3" && editAnnots[2].contents === "Informe interno · Página 3 de 3",
      `El PDF guardado debe conservar el texto y los pies de página 2 y 3. Encontrado: ${editAnnots.map((a) => a.contents).join(" / ")}`);
    const renderedEdit = await getPdf(edited.bytes);
    try {
      const second = await renderedEdit.getPage(2);
      const viewport = second.getViewport({ scale: 1 });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width; canvas.height = viewport.height;
      const ctx = canvas.getContext("2d");
      await second.render({ canvasContext: ctx, viewport }).promise;
      const sample = ctx.getImageData(140, canvas.height - 40, canvas.width - 148, 32).data;
      assert(sample.some((value, i) => i % 4 === 0 && value < 175), "El pie debe dibujarse cerca del margen inferior.");
      showImage?.("Pie de página guardado", canvas);
    } finally { await renderedEdit.destroy(); }
    report("Pie numerado por intervalo, deshacer en bloque, guardado y render");

    find('#toolsList [data-open="pdfWord"]').click();
    dialog('input[value="editable"]').click();
    dialog(".btn-primary").click();
    const editedWord = unzipSync((await nextDownload()).bytes);
    const wordXml = new TextDecoder().decode(editedWord["word/document.xml"]);
    assert(wordXml.includes("Texto actualizado") && wordXml.includes("Informe interno") && wordXml.includes("Página 3 de 3"),
      "La conversión debe conservar el cuadro editado y los pies como texto en el DOCX.");
    report("PDF editado convertido a DOCX con el texto añadido y los pies");

    find('#toolsList [data-open="footer"]').click();
    dialog("[data-remove-footer]").click();
    await waitFor(() => editTab.annots.length === 1);
    editTab.undo();
    assert(editTab.annots.length === 3, "Se deben poder recuperar los pies eliminados.");

    const numbers = () => editTab.annots.filter(({ type }) => type === "pagenumber").sort((a, b) => a.page - b.page);
    find('#toolsList [data-open="pageNumbers"]').click();
    dialog("[data-format]").value = "pageOf";
    dialog("[data-place]").value = "top-right";
    dialog("[data-from]").value = "2";
    dialog("[data-start]").value = "1";
    dialog("[data-format]").dispatchEvent(new Event("change", { bubbles: true }));
    assert(dialog("[data-preview]").textContent.includes("Página 1 de 2"), "La vista previa debe mostrar el primer número y el total.");
    dialog(".btn-primary").click();
    await waitFor(() => numbers().length === 2);
    assert(numbers().map((a) => a.contents).join("|") === "Página 1 de 2|Página 2 de 2" && editTab.annots.length === 5,
      `La numeración debe empezar en la página 2 sin tocar el pie. Encontrado: ${numbers().map((a) => a.contents).join(" / ")}`);
    editTab.undo();
    assert(numbers().length === 0 && editTab.annots.length === 3, "Deshacer debe quitar la numeración de todas las páginas.");
    editTab.redo();
    await folio.actions.download();
    const numbered = await nextDownload();
    const savedNumbers = (await extractFolioAnnots(numbered.bytes)).annots.filter(({ type }) => type === "pagenumber");
    assert(savedNumbers.length === 2 && savedNumbers.every((a) => a.numbering?.format === "pageOf" && a.align === "right"),
      "El PDF guardado debe conservar la numeración y sus opciones para volver a editarla.");
    const renderedNumbers = await getPdf(numbered.bytes);
    try {
      const third = await renderedNumbers.getPage(3);
      const viewport = third.getViewport({ scale: 1 });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width; canvas.height = viewport.height;
      const ctx = canvas.getContext("2d");
      await third.render({ canvasContext: ctx, viewport }).promise;
      const corner = ctx.getImageData(canvas.width / 2, 8, canvas.width / 2 - 8, 36).data;
      assert(corner.some((value, i) => i % 4 === 0 && value < 175), "El número debe dibujarse en la esquina superior derecha.");
      showImage?.("Numeración guardada", canvas);
    } finally { await renderedNumbers.destroy(); }

    find('#toolsList [data-open="pageNumbers"]').click();
    assert(dialog("[data-from]").value === "2" && dialog("[data-place]").value === "top-right",
      "Al volver a abrir el diálogo deben aparecer las opciones aplicadas.");
    dialog("[data-format]").value = "plain";
    dialog("[data-start]").value = "10";
    dialog(".btn-primary").click();
    await waitFor(() => numbers()[0]?.contents === "10");
    assert(numbers().map((a) => a.contents).join("|") === "10|11", "Editar la numeración debe sustituir los números anteriores.");
    find('#toolsList [data-open="pageNumbers"]').click();
    dialog("[data-remove-numbers]").click();
    await waitFor(() => numbers().length === 0);
    assert(editTab.annots.length === 3, "Quitar la numeración debe conservar el pie y el cuadro de texto.");
    report("Numeración de páginas con formato, posición, primer número, edición, guardado y render");
    editTab.markSaved(edited.bytes);

    const native = await openDocument({ name: "texto-original-folio-prueba.pdf", bytes: await makePdf(["Antes frase vieja después"]) });
    const spanSelector = ".textLayer span:not(.markedContent)";
    async function selectText(text, tab = native) {
      const span = await waitFor(() => [...tab.container.querySelectorAll(spanSelector)].find((node) => node.textContent.includes(text)));
      const node = span.firstChild, start = node.textContent.indexOf(text);
      const range = document.createRange();
      range.setStart(node, start); range.setEnd(node, start + text.length);
      getSelection().removeAllRanges(); getSelection().addRange(range);
      const rect = range.getBoundingClientRect();
      pointer(span, "pointerup", rect.x + rect.width / 2, rect.y + rect.height / 2);
      return waitFor(() => find('[data-t="edit"]'));
    }
    (await selectText("frase vieja")).click();
    const replacement = dialog('input[type="text"]');
    assert(replacement.value === "frase vieja", "El editor debe abrir con la selección original.");
    replacement.value = "frase nueva";
    dialog(".btn-primary").click();
    await waitFor(() => native.undoStack.at(-1)?.kind === "content");
    await waitFor(() => [...native.container.querySelectorAll(spanSelector)].some((span) => span.textContent.includes("frase nueva")));

    await native.undo();
    assert((await facts(await native.buildBytes()))[0].text.includes("frase vieja"), "Deshacer debe restaurar el texto original.");
    await native.redo();
    await folio.actions.download();
    const replacedPdf = await nextDownload();
    const resultText = (await facts(replacedPdf.bytes))[0].text;
    assert(resultText.includes("Antes") && resultText.includes("después") && resultText.includes("frase nueva") && !resultText.includes("frase vieja"),
      `El reemplazo debe estar en el contenido del PDF y conservar el resto de la línea. Texto extraído: ${resultText}`);
    report("Texto original sustituido dentro del PDF, con deshacer y rehacer y verificación tras reabrir");

    const paperBytes = new Uint8Array(await (await fetch("/tests/fixtures/real/paper.pdf")).arrayBuffer());
    const paper = await openDocument({ name: "articulo-folio-prueba.pdf", bytes: paperBytes });
    const firstPage = await paper.pdf.getPage(1);
    const firstText = (await firstPage.getTextContent()).items.find(({ str }) => str?.includes("Attention"));
    assert(firstText, "La página real debe contener el título esperado.");
    (await selectText("Attention", paper)).click();
    dialog('input[type="text"]').value = "Revision";
    dialog(".btn-primary").click();
    await waitFor(() => paper.undoStack.at(-1)?.kind === "content");
    const modifiedPaper = await paper.buildBytes();
    const paperPdf = await getPdf(modifiedPaper);
    try {
      const modifiedPage = await (await paperPdf.getPage(1)).getTextContent();
      assert(modifiedPage.items.some(({ str }) => str?.includes("Revision")) &&
        !modifiedPage.items.some(({ str }) => str === firstText.str) && paperPdf.numPages === paper.numPages,
        "La sustitución debe funcionar en un PDF real y preservar sus páginas.");
    } finally { await paperPdf.destroy(); }
    paper.markSaved(modifiedPaper);
    report("Edición de una parte del título en un PDF real de varias páginas");

    const clickDoc = await PDFDocument.create();
    const clickPage = clickDoc.addPage([340, 430]);
    const clickFont = await clickDoc.embedFont(StandardFonts.HelveticaBold);
    const repeatedImage = await clickDoc.embedPng(raster);
    clickPage.drawText("Ficha original", { x: 32, y: 390, size: 19, font: clickFont });
    clickPage.drawRectangle({ x: 30, y: 315, width: 280, height: 32, borderWidth: 1 });
    clickPage.drawLine({ start: { x: 145, y: 315 }, end: { x: 145, y: 347 } });
    clickPage.drawText("Existencias", { x: 38, y: 327, size: 12, font: clickFont });
    clickPage.drawText("15 unidades", { x: 153, y: 327, size: 12, font: clickFont });
    clickPage.drawImage(repeatedImage, { x: 32, y: 215, width: 100, height: 40 });
    clickPage.drawImage(repeatedImage, { x: 175, y: 215, width: 100, height: 40 });
    const clickable = await openDocument({ name: "edicion-con-clic.pdf", bytes: await clickDoc.save() });
    const originalSpan = (text) => waitFor(() => [...clickable.container.querySelectorAll(spanSelector)]
      .find((node) => node.textContent.includes(text)));
    find('#toolsList [data-open="text"]').click();
    assert(!find("#editBar").hidden, "Editar PDF debe activar el modo de edición.");
    (await originalSpan("Ficha original")).click();
    let inline = find(".page-text-editor input");
    assert(inline === document.activeElement && inline.value === "Ficha original",
      "Un clic debe colocar el cursor en un editor sobre la página.");
    inline.value = "Ficha corregida";
    inline.form.requestSubmit();
    await originalSpan("Ficha corregida");
    (await originalSpan("15 unidades")).click();
    inline = find(".page-text-editor input");
    inline.value = "21 unidades";
    inline.form.requestSubmit();
    await originalSpan("21 unidades");
    (await originalSpan("Existencias")).click();
    inline = find(".page-text-editor input");
    inline.value = "No aplicar";
    inline.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    assert(!find(".page-text-editor"), "Esc debe cancelar el texto que todavía se está escribiendo.");

    async function clickImage(x) {
      const pv = clickable.viewer.getPageView(0);
      const canvas = await waitFor(() => pv.div.querySelector("canvas"));
      const [dx, dy] = pv.viewport.convertToViewportPoint(x, 235);
      const rect = canvas.getBoundingClientRect();
      canvas.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: rect.left + dx, clientY: rect.top + dy }));
      await waitFor(() => dialog("[data-replace-image]"));
    }
    const newPicture = document.createElement("canvas");
    newPicture.width = newPicture.height = 64;
    const pictureContext = newPicture.getContext("2d");
    pictureContext.fillStyle = "#0055cc";
    pictureContext.fillRect(0, 0, 64, 64);
    const newPictureBytes = await new Promise((resolve) => newPicture.toBlob(resolve, "image/png"));
    await clickImage(82);
    upload(dialog("input"), fixture(newPictureBytes, "reemplazo.png", "image/png"));
    dialog("[data-replace-image]").click();
    await waitFor(() => !clickable.changingContent && clickable.undoStack.length === 3);
    await originalSpan("Ficha corregida");
    async function imageColors(bytes) {
      const pdf = await getPdf(bytes);
      try {
        const page = await pdf.getPage(1), viewport = page.getViewport({ scale: 1 });
        const canvas = document.createElement("canvas");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext("2d");
        await page.render({ canvasContext: ctx, viewport }).promise;
        return [82, 49, 225].map((x) => [...ctx.getImageData(x, 195, 1, 1).data].slice(0, 3));
      } finally { await pdf.destroy(); }
    }
    const afterImageEdit = await imageColors(await clickable.buildBytes());
    assert(afterImageEdit[0][2] > 180 && afterImageEdit[1][0] > 245 && afterImageEdit[1][1] > 245 &&
      afterImageEdit[2][0] > 180 && afterImageEdit[2][1] < 80,
      "La nueva imagen debe conservar su proporción y cambiar solo la copia pulsada.");
    await clickImage(225);
    dialog("[data-remove-image]").click();
    await waitFor(() => !clickable.changingContent && clickable.undoStack.length === 4);
    await clickable.undo();
    assert((await imageColors(await clickable.buildBytes()))[2][1] < 80, "Deshacer debe restaurar la imagen quitada.");
    await clickable.redo();
    await originalSpan("21 unidades");
    (await originalSpan("21 unidades")).click();
    find(".page-text-editor input").value = "25 unidades";
    await folio.actions.download();
    const clickableDownload = await nextDownload();
    const reopenedClick = await openDocument({ name: "edicion-reabierta.pdf", bytes: clickableDownload.bytes });
    const savedClickText = (await facts(await reopenedClick.buildBytes()))[0].text;
    const savedClickImages = await imageColors(clickableDownload.bytes);
    assert(savedClickText.includes("Ficha corregida") && savedClickText.includes("Existencias") &&
      savedClickText.includes("25 unidades") && !savedClickText.includes("15 unidades") &&
      savedClickImages[0][2] > 180 && savedClickImages[2].every((channel) => channel > 245),
      "Al guardar y reabrir deben conservarse las ediciones del título, la celda y las imágenes.");
    find("[data-close-edit]").click();
    report("Edición por clic en título y celda, reemplazo y eliminación de imágenes, con guardado y reapertura");

  } finally { HTMLAnchorElement.prototype.click = anchorClick; }
}
