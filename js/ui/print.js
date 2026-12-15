// Impresión: se genera el PDF final (con formularios y anotaciones), se rasteriza
// cada página a 150 ppp y se envía al diálogo de impresión del navegador.
import { app, actions } from "../core/state.js";
import { pdfjsLib, DOC_OPTIONS } from "../core/pdfjs.js";
import { $, progressDialog, toast } from "./dom.js";

const DPI = 150;
let printing = false;

export async function printTab(tab = app.active) {
  if (!tab || printing) return;
  printing = true;
  const pd = progressDialog("Preparando la impresión…");
  const root = $("#printRoot");
  const urls = [];
  let doc;
  try {
    const bytes = await tab.buildBytes();
    doc = await pdfjsLib.getDocument({ ...DOC_OPTIONS, data: bytes }).promise;
    root.replaceChildren();
    for (let i = 1; i <= doc.numPages; i++) {
      pd.update((i - 1) / doc.numPages, `Página ${i} de ${doc.numPages}`);
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale: DPI / 72 });
      const c = document.createElement("canvas");
      c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp, intent: "print", annotationMode: pdfjsLib.AnnotationMode.ENABLE_STORAGE }).promise;
      const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.92));
      const url = URL.createObjectURL(blob);
      urls.push(url);
      const wrap = document.createElement("div");
      wrap.className = "pp";
      const img = new Image();
      img.src = url;
      wrap.append(img);
      root.append(wrap);
      page.cleanup();
    }
    await Promise.all([...root.querySelectorAll("img")].map((im) => im.decode().catch(() => {})));
    pd.close();
    const cleanup = () => { root.replaceChildren(); urls.forEach(URL.revokeObjectURL); printing = false; };
    addEventListener("afterprint", cleanup, { once: true });
    window.print();
    // Safari/Firefox pueden no disparar afterprint de forma fiable
    setTimeout(() => { if (printing) cleanup(); }, 60_000);
  } catch (e) {
    pd.close(); printing = false;
    console.error(e);
    toast(`No se pudo preparar la impresión: ${e.message || e}`, { type: "error", timeout: 6000 });
  } finally {
    doc?.destroy();
  }
}

export function initPrint() { actions.print = () => printTab(); }
