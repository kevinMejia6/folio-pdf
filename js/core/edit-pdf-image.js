import { PDFDocument, PDFDict, PDFName, PDFRawStream } from "../../vendor/pdf-lib.esm.min.js";
import { pdfjsLib } from "./pdfjs.js";
import { pageTextStreams, setPageStream } from "./pdf-text-stream.js";

const { Util } = pdfjsLib;
const imageOps = new Set(["q", "Q", "cm", "Do"]);
const resourcesKey = PDFName.of("Resources");
const xObjectsKey = PDFName.of("XObject");

export async function imageAt(bytes, pageNumber, point) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const page = doc.getPage(pageNumber - 1);
  const resources = page.node.Resources();
  const xObjects = resources?.lookupMaybe(xObjectsKey, PDFDict);
  if (!xObjects) return null;
  let source, instructions;
  try { ({ source, instructions } = pageTextStreams(doc, page, imageOps)); }
  catch { return null; }
  let matrix = [1, 0, 0, 1, 0, 0];
  const stack = [];
  let hit = null;
  for (const instruction of instructions) {
    const { operator, operands } = instruction;
    if (operator === "q") stack.push(matrix);
    else if (operator === "Q") matrix = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (operator === "cm" && operands.length === 6 && operands.every(({ value }) => Number.isFinite(value))) {
      matrix = Util.transform(matrix, operands.map(({ value }) => value));
    } else if (operator === "Do" && operands.length === 1) {
      const token = source.slice(operands[0].start, operands[0].end);
      if (!token.startsWith("/")) continue;
      const object = xObjects.lookup(PDFName.of(token.slice(1)));
      if (!(object instanceof PDFRawStream) || object.dict.get(PDFName.of("Subtype")) !== PDFName.of("Image") ||
        object.dict.get(PDFName.of("ImageMask"))?.toString() === "true") continue;
      const [x, y] = Util.applyInverseTransform(point, matrix);
      if (x >= 0 && x <= 1 && y >= 0 && y <= 1) hit = { instruction, matrix };
    }
  }
  if (!hit) return null;
  return { doc, page, source, ...hit };
}

export async function applyImageEdit(target, file) {
  const { doc, page, source, instruction, matrix } = target;
  let operation = "";
  if (file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let image;
    if (bytes[0] === 0x89 && bytes[1] === 0x50) image = await doc.embedPng(bytes);
    else if (bytes[0] === 0xff && bytes[1] === 0xd8) image = await doc.embedJpg(bytes);
    else throw new Error("Elige una imagen PNG o JPG válida.");
    // Cada colocación recibe su propio nombre. Las demás copias siguen usando el recurso original.
    const resources = page.node.Resources().clone();
    const xObjects = resources.lookup(xObjectsKey, PDFDict).clone();
    const key = xObjects.uniqueKey("FolioImagen");
    xObjects.set(key, image.ref);
    resources.set(xObjectsKey, xObjects);
    page.node.set(resourcesKey, resources);
    const frameRatio = Math.hypot(matrix[0], matrix[1]) / Math.hypot(matrix[2], matrix[3]);
    const ratio = image.width / image.height / frameRatio;
    const w = Math.min(1, ratio), h = Math.min(1, 1 / ratio);
    const dimensions = [w, 0, 0, h, (1 - w) / 2, (1 - h) / 2].map((value) => value.toFixed(8));
    operation = `q ${dimensions.join(" ")} cm ${key} Do Q`;
  }
  setPageStream(doc, page, source.slice(0, instruction.start) + operation + source.slice(instruction.end));
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}
