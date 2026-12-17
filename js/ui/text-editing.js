import { app, actions } from "../core/state.js";
import { ALIGNMENTS, normalizeText, supportsText, TEXT_LIMIT, textFontSpec, textFrame, textLayout } from "../core/text-annotations.js";
import { $, html, modal, toast, progressDialog } from "./dom.js";

let draft = null;

function validate(text) {
  if (!supportsText(text)) throw new Error("Usa caracteres compatibles con la fuente PDF, como letras del alfabeto latino, números y signos comunes.");
}

function alert(body, error) {
  const status = $("[role=status]", body);
  status.textContent = error.message;
  status.hidden = false;
}

async function editText(tab, { view, page, x, y, annot } = {}) {
  if (!tab || tab !== app.active) return;
  const body = html(`<div class="space-y-3">
    <label class="block">Texto
      <textarea class="field block w-full mt-1" rows="4" maxlength="${TEXT_LIMIT}" placeholder="Escribe el texto para el PDF"></textarea>
    </label>
    <label class="block">Tamaño
      <input class="field block mt-1 w-24" aria-label="Tamaño del texto" type="number" min="6" max="48" step="1" value="12">
    </label>
    <p class="text-danger" role="status" hidden></p>
    <button class="btn-primary">Aplicar texto</button>
  </div>`);
  const result = await modal({
    title: annot ? "Editar cuadro de texto" : "Añadir texto al PDF", body,
    onOpen(_, close) {
      const input = $("textarea", body), size = $("input", body), apply = $("button", body);
      const unit = view?.userUnit || 1;
      if (annot) { input.value = annot.contents; size.value = Math.round(annot.fontSize * unit); }
      apply.onclick = () => {
        try {
          const contents = normalizeText(input.value);
          if (!contents) throw new Error("Escribe el texto que quieres colocar.");
          validate(contents);
          const points = size.valueAsNumber;
          if (!Number.isInteger(points) || points < 6 || points > 48) throw new Error("Elige un tamaño entre 6 y 48.");
          const frame = annot ? { ...annot, fontSize: points / unit } : textFrame(view, x, y, 250, points, points * 1.2);
          const next = { ...frame, contents, align: "left" };
          if (textLayout(next).height > next.maxHeight) {
            throw new Error("El texto no cabe en esta posición. Reduce el texto o el tamaño.");
          }
          close(next);
        } catch (error) { alert(body, error); }
      };
    },
  });
  if (!result || tab !== app.active) return;
  if (annot) tab.updateAnnot(annot.id, result);
  else {
    const added = tab.addAnnot({ ...result, page, type: "freetext", color: "#182432", author: app.prefs.author });
    actions.selectAnnot(added.id);
  }
}

async function footerDialog() {
  const tab = app.active;
  if (!tab) return;
  const existing = tab.annots.filter(({ type }) => type === "footer").sort((a, b) => a.page - b.page);
  const first = existing[0];
  const body = html(`<div class="space-y-3">
    <label class="block">Texto del pie
      <input class="field block w-full mt-1" data-template type="text" maxlength="180" placeholder="Opcional: nombre del documento">
    </label>
    <label class="flex items-center gap-2">
      <input type="checkbox" data-numbered checked> Incluir numeración
    </label>
    <div class="grid grid-cols-2 gap-2">
      <label>Desde la página <input class="field block w-full mt-1" data-from type="number" min="1" max="${tab.numPages}" value="1"></label>
      <label>Hasta la página <input class="field block w-full mt-1" data-to type="number" min="1" max="${tab.numPages}" value="${tab.numPages}"></label>
    </div>
    <label class="block">Alineación
      <select class="field mt-1 block w-full">
        <option value="left">Izquierda</option><option value="center">Centro</option><option value="right">Derecha</option>
      </select>
    </label>
    <label class="block">Formato de numeración
      <select class="field block w-full mt-1" data-number-format><option value="folio7">7 dígitos (0000001, 0000002…)</option><option value="plain">Solo números (1, 2, 3…)</option><option value="page">Página 1</option><option value="pageOf">Página 1 de 10</option></select>
    </label>
    <fieldset class="space-y-2"><legend>Color del pie de página</legend>
      <div class="flex flex-wrap gap-2" data-ink-presets>
        ${[["#0000ff","Azul"],["#000000","Negro"],["#dc2626","Rojo"],["#15803d","Verde"]].map(([hex,label]) => `<button type="button" class="btn-secondary" data-ink="${hex}" aria-pressed="false"><span style="display:inline-block;width:14px;height:14px;border-radius:50%;background:${hex};margin-right:6px;border:1px solid #999"></span>${label}</button>`).join("")}
      </div>
      <label class="flex items-center gap-2">Personalizado <input type="color" data-footer-color value="#0000ff" style="width:52px;height:34px;padding:2px;cursor:pointer;border:1px solid #999;border-radius:5px"><span data-ink-code></span></label>
    </fieldset>
    <p class="text-muted" data-footer-preview aria-live="polite"></p>
    <p class="text-danger" role="status" hidden></p>
    <div class="flex flex-wrap gap-2">
      <button class="btn-primary">Aplicar pie de página</button>
      ${first ? '<button class="btn-secondary" data-remove-footer>Quitar pie de página</button>' : ""}
    </div>
  </div>`);
  const result = await modal({
    title: "Pie de página", body,
    onOpen(_, close) {
      const template = $("[data-template]", body), numbered = $("[data-numbered]", body);
      const from = $("[data-from]", body), to = $("[data-to]", body), align = $("select", body);
      template.value = first?.template || "";
      numbered.checked = first?.numbered ?? true;
      from.value = first?.page || 1;
      to.value = existing.at(-1)?.page || tab.numPages;
      align.value = first?.align || "center";
      const color = $("[data-footer-color]", body), format = $("[data-number-format]", body);
      color.value = /^#[0-9a-f]{6}$/i.test(first?.color || "") ? first.color : "#0000ff";
      format.value = first?.numbered ? (/Página \d+ de \d+/.test(first.contents) ? "pageOf" : /Página \d+/.test(first.contents) ? "page" : /\b\d{7}\b/.test(first.contents) ? "folio7" : "plain") : "folio7";
      const footerText = (text, page, withNumbers, mode) => {
        if (!withNumbers) return text;
        const suffix = mode === "folio7" ? String(page).padStart(7, "0") : mode === "plain" ? String(page) : mode === "page" ? `Página ${page}` : `Página ${page} de ${tab.numPages}`;
        return /^p[aá]gina$/i.test(text) || !text ? suffix : `${text} · ${suffix}`;
      };
      const refresh = () => {
        const example = footerText(normalizeText(template.value), from.valueAsNumber || 1, numbered.checked, format.value);
        format.disabled = !numbered.checked;
        const spec = textFontSpec(numbered.checked && format.value === "folio7" ? "folio" : "helvetica");
        const prev = $("[data-footer-preview]", body);
        prev.style.color = color.value;
        prev.style.fontFamily = spec.cssFamily;
        prev.style.fontStyle = spec.cssStyle;
        prev.textContent = `Vista previa: ${example || "Sin texto"}`;
      };
      const updateInk = () => {
        $("[data-ink-code]", body).textContent = color.value.toUpperCase();
        for (const button of body.querySelectorAll("[data-ink]")) {
          const selected = button.dataset.ink === color.value.toLowerCase();
          button.setAttribute("aria-pressed", String(selected));
          button.style.outline = selected ? "2px solid #2563eb" : "";
        }
      };
      for (const button of body.querySelectorAll("[data-ink]")) button.addEventListener("click", () => {
        color.value = button.dataset.ink;
        updateInk();
        refresh();
      });
      color.addEventListener("input", updateInk);
      color.addEventListener("change", updateInk);
      updateInk();
      body.addEventListener("input", refresh);
      body.addEventListener("change", refresh);
      refresh();
      $("[data-remove-footer]", body)?.addEventListener("click", () => close([]));
      const apply = $(".btn-primary", body);
      apply.onclick = async () => {
        const text = normalizeText(template.value), start = from.valueAsNumber, end = to.valueAsNumber;
        const withNumbers = numbered.checked, alignment = align.value, ink = color.value, mode = format.value;
        try {
          if (!text && !withNumbers) throw new Error("Escribe el pie de página o activa la numeración.");
          if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || start > end || end > tab.numPages) {
            throw new Error(`Elige un intervalo entre 1 y ${tab.numPages}.`);
          }
          validate(text);
          if (!ALIGNMENTS.includes(alignment)) return;
          apply.disabled = true;
          const footers = [];
          const font = withNumbers && mode === "folio7" ? "folio" : "helvetica";
          for (let page = start; page <= end; page++) {
            const view = (await tab.pdf.getPage(page)).getViewport({ scale: 1 });
            const contents = footerText(text, page, withNumbers, mode);
            const fontSize = Math.min(10, view.width / 20, view.height / 12);
            const margin = Math.min(24, view.width / 10, view.height / 10);
            const width = view.width - 2 * margin;
            const height = textLayout({ contents, width: width / view.userUnit, fontSize: fontSize / view.userUnit, font }).height * view.userUnit;
            if (height + margin * 2 > view.height) throw new Error(`El pie no cabe en la página ${page}. Acorta el texto.`);
            const frame = textFrame(view, margin, view.height - margin - height, width, fontSize, height);
            footers.push({ ...frame, page, contents, align: alignment, color: ink, font,
              template: text, numbered: withNumbers, author: app.prefs.author });
          }
          if (body.isConnected) close(footers);
        } catch (error) {
          alert(body, error);
        } finally { apply.disabled = false; }
      };
    },
  });
  if (!result || tab !== app.active) return;
  tab.setFooters(result);
}

async function replaceOriginalText(tab, target) {
  if (tab.changingContent) return;
  const body = html(`<div class="space-y-3">
    <label class="block">Texto de reemplazo
      <input type="text" class="field block w-full mt-1" maxlength="2000">
    </label>
    <p class="text-muted text-xs2">Puedes dejar el campo vacío para quitar la selección.</p>
  </div>`);
  const input = $("input", body);
  const original = normalizeText(target.text.replace(/\s+/g, " "));
  input.value = original;
  const replacement = await modal({
    title: "Editar texto original", body,
    onOpen() { queueMicrotask(() => input.select()); },
    buttons: [
      { label: "Cancelar" },
      { label: "Aplicar cambio", cls: "btn-primary", value: () => normalizeText(input.value) },
    ],
  });
  if (replacement == null || replacement === original) return;
  try { await applyOriginalText(tab, target, replacement); }
  catch (error) { toast(error.message, { type: "error", timeout: 6500 }); }
}

async function changePage(tab, label, edit) {
  if (tab !== app.active || tab.changingContent) return false;
  tab.changingContent = true;
  const progress = progressDialog(label);
  try {
    const before = await tab.editableBytes();
    const after = await edit(before);
    await tab.replaceContent(before, after);
    return true;
  } finally {
    progress.close();
    tab.changingContent = false;
  }
}

function applyOriginalText(tab, target, replacement) {
  return changePage(tab, "Editando texto del PDF…", async (before) => {
    const { replacePdfText } = await import("../core/replace-pdf-text.js");
    const page = await tab.pdf.getPage(target.pageNumber);
    return replacePdfText(before, page, target.view, target, replacement);
  });
}

function closeDraft() {
  draft?.form.remove();
  draft = null;
}

async function commitPageEdit(tab) {
  const current = draft;
  if (current?.tab !== tab) return true;
  const { input, form, target, original, pdf } = current;
  if (tab.pdf !== pdf || !form.isConnected) { closeDraft(); return true; }
  const replacement = normalizeText(input.value);
  if (replacement === original) { closeDraft(); return true; }
  try {
    validate(replacement);
    if (!await applyOriginalText(tab, target, replacement)) return false;
    closeDraft();
    return true;
  } catch (error) {
    toast(error.message, { type: "error", timeout: 6500 });
    input.focus({ preventScroll: true });
    return false;
  }
}

function canStartPageEdit() {
  if (!draft || !draft.form.isConnected || draft.input.value === draft.original) { closeDraft(); return true; }
  draft.input.focus({ preventScroll: true });
  toast("Aplica o cancela el texto que estás editando.", { timeout: 3200 });
  return false;
}

function editTextOnPage(tab, target, page, rect, span, offset) {
  const bounds = page.getBoundingClientRect();
  const left = Math.max(0, Math.min(rect.left - bounds.left, bounds.width - 180));
  const form = html(`<form class="page-text-editor" aria-label="Editar texto en la página">
    <input type="text" maxlength="2000" aria-label="Texto del PDF" spellcheck="true">
    <div class="page-text-actions">
      <button type="button" class="btn-quiet">Cancelar</button>
      <button type="submit" class="btn-primary">Aplicar</button>
    </div>
  </form>`);
  Object.assign(form.style, {
    left: `${left}px`, top: `${Math.max(0, rect.top - bounds.top - 2)}px`,
    width: `${Math.min(bounds.width - left, Math.max(180, rect.width + 18))}px`,
  });
  const input = $("input", form), style = getComputedStyle(span);
  input.style.fontFamily = style.fontFamily;
  input.style.fontSize = `${Math.max(16, rect.height * .82)}px`;
  input.value = normalizeText(target.text.replace(/\s+/g, " "));
  draft = { tab, target, form, input, original: input.value, pdf: tab.pdf };
  page.append(form);
  form.onsubmit = (event) => { event.preventDefault(); void commitPageEdit(tab); };
  $("button[type=button]", form).onclick = closeDraft;
  form.onkeydown = (event) => {
    if (event.key === "Escape") { event.preventDefault(); closeDraft(); }
  };
  input.focus({ preventScroll: true });
  input.setSelectionRange(offset, offset);
}

async function editImageOnPage(tab, pageNumber, point) {
  const pdf = tab.pdf;
  if (tab.inspectingImage) return;
  tab.inspectingImage = true;
  try {
    const { imageAt, applyImageEdit } = await import("../core/edit-pdf-image.js");
    if (app.active !== tab || tab.pdf !== pdf || app.tool !== "edit") return;
    const source = tab.baseBytes;
    const target = await imageAt(source, pageNumber, point);
    if (app.active !== tab || tab.pdf !== pdf || app.tool !== "edit") return;
    if (!target) {
      toast("Haz clic sobre texto seleccionable o una imagen incrustada.", { timeout: 3200 });
      return;
    }
    const body = html(`<div class="space-y-3">
      <label class="block">Imagen de reemplazo
        <input class="block mt-1 w-full" type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg">
      </label>
      <p class="text-muted">La imagen nueva se ajustará al espacio de la original manteniendo su proporción.</p>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn-quiet" data-remove-image>Quitar imagen</button>
        <button type="button" class="btn-primary" data-replace-image disabled>Reemplazar imagen</button>
      </div>
    </div>`);
    const result = await modal({
      title: "Editar imagen del PDF", body,
      onOpen(_, close) {
        const file = $("input", body), replace = $("[data-replace-image]", body);
        file.onchange = () => { replace.disabled = !file.files.length; };
        replace.onclick = () => close({ file: file.files[0] });
        $("[data-remove-image]", body).onclick = () => close({});
      },
    });
    if (!result || tab.pdf !== pdf) return;
    await changePage(tab, "Editando imagen del PDF…", async (before) => {
      const current = before === source ? target : await imageAt(before, pageNumber, point);
      if (!current) throw new Error("No se pudo localizar la imagen en el PDF.");
      return applyImageEdit(current, result.file);
    });
  } catch (error) {
    toast(error.message, { type: "error", timeout: 6500 });
  } finally { tab.inspectingImage = false; }
}

export function initTextEditing() {
  app.bus.on("active", closeDraft);
  app.bus.on("tool", (tool) => { if (tool !== "edit") closeDraft(); });
  Object.assign(actions, {
    editText, replaceOriginalText, editTextOnPage, editImageOnPage, canStartPageEdit, commitPageEdit,
    textSelectionHint: () => toast("Selecciona texto de una línea del PDF y pulsa «Editar selección».", { timeout: 5500 }),
    editPdf() {
      if (!app.active) return;
      if (app.tool === "edit" && !canStartPageEdit()) return;
      actions.setTool(app.tool === "edit" ? "select" : "edit");
    },
    footer: footerDialog,
    addText() {
      if (!app.active) return;
      actions.selectAnnot(null);
      actions.setTool("text");
      toast("Haz clic en la página para añadir texto. Selecciona un cuadro existente para editarlo.");
    },
  });
}
