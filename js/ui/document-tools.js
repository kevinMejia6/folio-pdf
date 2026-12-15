import { app, actions } from "../core/state.js";
import { $, html, modal, progressDialog, toast } from "./dom.js";
import { download } from "./files.js";
import { openDocument } from "./workspace.js";
import { imagesPdfDialog } from "./images-pdf.js";
import { signatureFromImage, signatureFromText } from "./signature-source.js";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const pair = (name, ext) => name.replace(/\.[^.]+$/, "") + ext;
const tabs = () => app.tabs.map((tab) => ({
  id: tab.id, name: tab.name, read: () => tab.buildBytes(),
}));
const localFile = (file) => ({ name: file.name, read: async () => new Uint8Array(await file.arrayBuffer()) });

async function signatureDialog() {
  const tab = app.active;
  if (!tab) return;
  const body = html(`<div class="space-y-3">
    <p class="text-muted">Firma visual sin certificado digital.</p>
    <fieldset class="flex flex-wrap gap-x-4 gap-y-2">
      <legend class="sr-only">Origen de la firma</legend>
      <label class="inline-flex items-center gap-2"><input type="radio" name="signature-source" value="image" checked> Subir imagen</label>
      <label class="inline-flex items-center gap-2"><input type="radio" name="signature-source" value="text"> Escribir firma</label>
    </fieldset>
    <div data-image-source>
      <label class="block">Imagen PNG o JPG <input class="block w-full mt-1" type="file" accept=".png,.jpg,.jpeg,image/png,image/jpeg" aria-describedby="signature-bg-hint"></label>
      <p id="signature-bg-hint" class="text-xs2 text-muted mt-1">El fondo se elimina automáticamente. Para mejores resultados, usa un fondo uniforme.</p>
    </div>
    <div data-text-source hidden>
      <label class="block">Nombre o iniciales
        <input class="field block w-full mt-1" type="text" maxlength="64" autocomplete="off" placeholder="Escribe tu firma">
      </label>
    </div>
    <img class="signature-preview w-full rounded border border-line" alt="Vista previa de la firma" hidden>
    <p class="text-danger" role="status" hidden></p>
    <button class="btn-primary" disabled>Colocar en el PDF</button>
  </div>`);
  const result = await modal({ title: "Agregar firma", body, onOpen(_dialog, close) {
    const file = $('input[type="file"]', body), text = $('input[type="text"]', body);
    const preview = $("img", body), button = $(".btn-primary", body), status = $("[role=status]", body);
    let version = 0, prepared = null;
    const mode = () => $('input[name="signature-source"]:checked', body).value;
    const render = (signature) => {
      prepared = signature;
      button.disabled = !signature;
      preview.hidden = !signature;
      if (signature) preview.src = signature.image;
      else preview.removeAttribute("src");
    };
    const update = async () => {
      const current = ++version;
      const typing = mode() === "text";
      $("[data-image-source]", body).hidden = typing;
      $("[data-text-source]", body).hidden = !typing;
      status.hidden = true;
      status.textContent = "";
      render(null);
      try {
        const signature = typing ? signatureFromText(text.value) : file.files[0] && await signatureFromImage(file.files[0]);
        if (current === version) render(signature);
      } catch (error) {
        if (current !== version) return;
        status.textContent = error.message;
        status.hidden = false;
      }
    };
    $("fieldset", body).onchange = update;
    file.onchange = update;
    text.oninput = update;
    button.onclick = () => { if (prepared) close(prepared); };
  } });
  if (!result || app.active !== tab) return;
  tab.pendingSignature = result;
  actions.selectAnnot(null);
  actions.setTool("signature");
  toast("Haz clic o toca la página para colocar la firma. Pulsa Esc para cancelar.", { timeout: 5500 });
}

async function runExport(title, task) {
  const progress = progressDialog(title);
  try { await task(progress.update); }
  catch (error) { toast(error.message || String(error), { type: "error", timeout: 8500 }); }
  finally { progress.close(); }
}

async function convertDialog(toWord) {
  const openTabs = toWord ? tabs() : [];
  const active = app.active;
  const request = await modal({
    title: toWord ? "PDF a Word" : "Word a PDF",
    body: html(`<div class="space-y-3">
      <p class="text-muted">${toWord
        ? "Elige cómo quieres convertir el PDF."
        : "El PDF conserva texto seleccionable, imágenes compatibles y formato básico. Las fuentes, tablas complejas y la paginación pueden cambiar."}</p>
      ${toWord ? `<fieldset class="space-y-2">
        <legend class="sr-only">Formato del documento Word</legend>
        <label class="flex items-start gap-2">
          <input class="mt-1" type="radio" name="word-layout" value="flow" checked>
          <span><b class="block">Documento Word normal</b><span class="block text-muted">Párrafos corridos y tablas detectables. El texto se acomoda al editarlo. El diseño y la paginación pueden cambiar.</span></span>
        </label>
        <label class="flex items-start gap-2">
          <input class="mt-1" type="radio" name="word-layout" value="editable">
          <span><b class="block">Mantener distribución con texto editable</b><span class="block text-muted">Mantiene los gráficos y coloca el texto en marcos fijos, cerca de su posición original.</span></span>
        </label>
        <label class="flex items-start gap-2">
          <input class="mt-1" type="radio" name="word-layout" value="visual">
          <span><b class="block">Conservar diseño como imagen</b><span class="block text-muted">Una imagen por página. Mantiene el orden, tamaño y posiciones.</span></span>
        </label>
      </fieldset>
      <label class="flex items-start gap-2" data-word-ocr>
        <input class="mt-1" type="checkbox">
        <span><b class="block">Reconocer texto en imágenes y escaneos (OCR)</b><span class="block text-muted">Busca texto en español e inglés en tu equipo. Tarda más y puede requerir correcciones.</span></span>
      </label>` : ""}
      <label class="block">Archivo ${toWord ? "PDF" : "DOCX"}
        <input class="mt-1 block w-full" type="file" accept="${toWord ? ".pdf,application/pdf" : `.docx,${DOCX}`}">
      </label>
      <label class="block" ${openTabs.length ? "" : "hidden"}>O usa un PDF abierto
        <select class="field mt-1 w-full"><option value="">Selecciona un documento</option></select>
      </label>
      <button class="btn-primary" disabled>Descargar ${toWord ? "DOCX" : "PDF"}</button>
    </div>`),
    onOpen(dialog, close) {
      const input = $('input[type="file"]', dialog), select = $("select", dialog), button = $(".btn-primary", dialog);
      const ocrLabel = $("[data-word-ocr]", dialog);
      const ocrInput = ocrLabel?.querySelector("input");
      const format = () => $('input[name="word-layout"]:checked', dialog)?.value;
      for (const option of dialog.querySelectorAll('input[name="word-layout"]')) {
        option.onchange = () => { ocrLabel.hidden = ocrInput.disabled = format() === "visual"; };
      }
      for (const tab of openTabs) select.add(new Option(tab.name, tab.id));
      select.value = openTabs.some((tab) => tab.id === active?.id) ? active.id : "";
      const update = () => { button.disabled = !input.files[0] && !select.value; };
      input.onchange = () => { if (input.files[0]) select.value = ""; update(); };
      select.onchange = () => { if (select.value) input.value = ""; update(); };
      button.onclick = () => close({
        source: input.files[0] ? localFile(input.files[0]) : openTabs.find((tab) => tab.id === select.value),
        layout: format(),
        ocr: Boolean(ocrInput?.checked && !ocrInput.disabled),
      });
      update();
    },
  });
  if (!request?.source) return;
  const { source, layout, ocr } = request;
  await runExport(toWord ? "Convirtiendo PDF a Word…" : "Convirtiendo Word a PDF…", async (update) => {
    const convert = toWord ? (await import("../core/pdf-to-docx.js")).pdfToDocx : (await import("../core/docx-to-pdf.js")).docxToPdf;
    const { bytes, warning } = await convert(await source.read(), update, { layout, ocr });
    download(bytes, pair(source.name, toWord ? ".docx" : ".pdf"), toWord ? DOCX : "application/pdf");
    toast(warning || "Conversión terminada.", { type: warning ? "info" : "ok", timeout: warning ? 8500 : 3200 });
  });
}

async function mergeDialog() {
  const openTabs = tabs();
  const current = openTabs.find(({ id }) => id === app.active?.id);
  const request = await modal({
    title: "Unir PDF", width: 640,
    body: html(`<div class="space-y-3">
      <p class="text-muted">Las pestañas abiertas se añaden con sus cambios pendientes. Las páginas quedarán en el orden de la lista.</p>
      <label class="block">Agregar archivos PDF <input class="block w-full mt-1" type="file" accept=".pdf,application/pdf" multiple></label>
      <div class="flex flex-wrap gap-2" ${openTabs.length ? "" : "hidden"}>
        <select class="field flex-1 min-w-0" aria-label="Documentos abiertos"><option value="">Documentos abiertos</option></select>
        <button class="btn-secondary disabled:opacity-40" data-add-tab disabled>Agregar abierto</button>
      </div>
      <p class="text-muted" data-empty role="status"></p>
      <ol class="space-y-1" aria-label="Orden de los PDF"></ol>
      <div class="flex flex-wrap gap-2">
        <button class="btn-primary disabled:opacity-40" data-merge-open disabled>Unir y abrir en Folio</button>
        <button class="btn-secondary disabled:opacity-40" data-merge-download disabled>Unir y descargar PDF</button>
      </div>
    </div>`),
    onOpen(dialog, close) {
      const list = current ? [current] : [];
      const input = $("input", dialog), select = $("select", dialog), output = $("ol", dialog);
      const add = $("[data-add-tab]", dialog), open = $("[data-merge-open]", dialog);
      const save = $("[data-merge-download]", dialog), hint = $("[data-empty]", dialog);
      for (const tab of openTabs) select.add(new Option(tab.name, tab.id));
      function render() {
        output.replaceChildren();
        for (const [index, entry] of list.entries()) {
          const row = html(`<li class="flex flex-wrap items-center gap-1 border border-line rounded p-2">
            <span class="flex-1 min-w-[8rem] break-all" data-name></span>
            <button class="btn-quiet" data-move="-1" aria-label="Subir">↑</button>
            <button class="btn-quiet" data-move="1" aria-label="Bajar">↓</button>
            <button class="btn-quiet" data-remove>Quitar</button>
          </li>`);
          const activeLabel = entry === current ? " (PDF actual)" : "";
          $("[data-name]", row).textContent = `${index + 1}. ${entry.name}${activeLabel}`;
          for (const move of row.querySelectorAll("[data-move]")) {
            const next = index + Number(move.dataset.move);
            move.disabled = next < 0 || next >= list.length;
            move.onclick = () => {
              [list[index], list[next]] = [list[next], list[index]];
              render();
              (output.children[next].querySelector(`[data-move="${move.dataset.move}"]:enabled`) ||
                $("[data-remove]", output.children[next])).focus();
            };
          }
          $("[data-remove]", row).onclick = () => {
            list.splice(index, 1);
            render();
            $("[data-remove]", output.children[Math.min(index, list.length - 1)] || output)?.focus();
          };
          output.append(row);
        }
        for (const option of select.options) {
          if (option.value) option.disabled = list.some((entry) => entry.id === option.value);
        }
        if (select.selectedOptions[0]?.disabled) select.value = "";
        add.disabled = !select.value;
        hint.hidden = list.length >= 2;
        hint.textContent = list.length ? "Agrega otro PDF para unirlos." : "Agrega al menos dos PDF para unirlos.";
        open.disabled = save.disabled = list.length < 2;
      }
      input.onchange = () => { list.push(...[...input.files].map(localFile)); input.value = ""; render(); };
      select.onchange = () => { add.disabled = !select.value; };
      add.onclick = () => {
        const tab = openTabs.find(({ id }) => id === select.value);
        if (!tab || list.includes(tab)) return;
        list.push(tab);
        render();
      };
      open.onclick = () => close({ sources: list, openInFolio: true });
      save.onclick = () => close({ sources: list, openInFolio: false });
      render();
    },
  });
  if (!request) return;
  await runExport("Uniendo archivos…", async (update) => {
    const { mergePdfs } = await import("../core/merge.js");
    const bytes = await mergePdfs(request.sources, update);
    const name = "folios-unidos.pdf";
    if (request.openInFolio) {
      if (await openDocument({ name, bytes })) toast("PDF unido abierto en otra pestaña.", { type: "ok" });
    } else {
      download(bytes, name);
      toast("PDF unido descargado.", { type: "ok" });
    }
  });
}

export function initDocumentTools() {
  Object.assign(actions, {
    signature: signatureDialog, pdfWord: () => convertDialog(true),
    wordPdf: () => convertDialog(false), merge: mergeDialog, imagesPdf: imagesPdfDialog,
  });
  for (const [id, action] of Object.entries({
    btnSignature: "signature", homePdfWord: "pdfWord", homeWordPdf: "wordPdf", homeMerge: "merge", homeImagesPdf: "imagesPdf",
  })) $(`#${id}`).onclick = actions[action];
  app.bus.on("tool", (tool) => {
    if (tool !== "signature" && app.active) app.active.pendingSignature = null;
  });
  app.bus.on("active", () => {
    for (const open of app.tabs) open.pendingSignature = null;
    if (app.tool === "signature") actions.setTool("select");
  });
}
