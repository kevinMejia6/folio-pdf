// Carga de PDF.js (núcleo + componentes de visor). pdf_viewer.mjs espera
// encontrar la librería en globalThis.pdfjsLib, por eso se importa en dos pasos.
import * as pdfjsLib from "../../vendor/pdfjs/pdf.mjs";

globalThis.pdfjsLib = pdfjsLib;
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("../../vendor/pdfjs/pdf.worker.mjs", import.meta.url).href;

const viewerLib = await import("../../vendor/pdfjs/pdf_viewer.mjs");

export const DOC_OPTIONS = {
  cMapUrl: new URL("../../vendor/pdfjs/cmaps/", import.meta.url).href,
  cMapPacked: true,
  standardFontDataUrl: new URL("../../vendor/pdfjs/standard_fonts/", import.meta.url).href,
  isEvalSupported: false,
  enableXfa: false,
};

export { pdfjsLib, viewerLib };
