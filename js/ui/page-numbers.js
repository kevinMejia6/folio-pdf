// Diálogo «Numerar páginas»: formato, posición, intervalo, primer número y tamaño.
import { app, actions } from "../core/state.js";
import { NUMBER_FORMATS, pageNumberFrames, pageNumberText, selectedNumberPages, SIZE_RANGE } from "../core/page-numbers.js";
import { TEXT_FONTS, textFontSpec } from "../core/text-annotations.js";
import { $, html, modal } from "./dom.js";

const PLACES = [
  ["bottom-center", "Abajo, centro"], ["bottom-right", "Abajo, derecha"], ["bottom-left", "Abajo, izquierda"],
  ["top-center", "Arriba, centro"], ["top-right", "Arriba, derecha"], ["top-left", "Arriba, izquierda"],
];

async function pageNumbersDialog() {
  const tab = app.active;
  if (!tab) return;
  const existing = tab.annots.filter(({ type }) => type === "pagenumber").sort((a, b) => a.page - b.page);
  const saved = existing[0]?.numbering;
  const n = tab.numPages;
  const body = html(`<div class="space-y-3">
    <label class="block">Formato
      <select class="field mt-1 block w-full" data-format>
        ${Object.entries(NUMBER_FORMATS).map(([value, { label }]) => `<option value="${value}">${label}</option>`).join("")}
      </select>
    </label>
    <label class="block">Fuente
      <select class="field mt-1 block w-full" data-font>
        ${Object.entries(TEXT_FONTS).map(([value, { label }]) => `<option value="${value}">${label}</option>`).join("")}
      </select>
    </label>
    <label class="block">Posición
      <select class="field mt-1 block w-full" data-place>
        ${PLACES.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
      </select>
    </label>
    <div class="grid grid-cols-2 gap-2">
      <label>Desde la página <input class="field block w-full mt-1" data-from type="number" min="1" max="${n}"></label>
      <label>Hasta la página <input class="field block w-full mt-1" data-to type="number" min="1" max="${n}"></label>
    </div>
    <div class="grid grid-cols-2 gap-2">
      <label>Empezar en el número <input class="field block w-full mt-1" data-start type="number" min="0" max="9999999"></label>
      <label>Tamaño <input class="field block w-full mt-1" data-size type="number" min="${SIZE_RANGE[0]}" max="${SIZE_RANGE[1]}"></label>
    </div>
    <label class="block">Páginas a numerar
      <select class="field block w-full mt-1" data-parity><option value="all">Todas las páginas</option><option value="odd">Solo impares (frentes)</option><option value="even">Solo pares (reversos)</option></select>
    </label>
    <fieldset class="space-y-2"><legend>Color de numeración</legend>
      <div class="flex flex-wrap gap-2" data-ink-presets>
        ${[["#0000ff","Azul"],["#000000","Negro"],["#dc2626","Rojo"],["#15803d","Verde"]].map(([hex,label]) => `<button type="button" class="btn-secondary" data-ink="${hex}" aria-pressed="false"><span style="display:inline-block;width:14px;height:14px;border-radius:50%;background:${hex};margin-right:6px;border:1px solid #999"></span>${label}</button>`).join("")}
      </div>
      <label class="flex items-center gap-2">Personalizado <input type="color" data-color value="#0000ff" style="width:52px;height:34px;padding:2px;cursor:pointer;border:1px solid #999;border-radius:5px"><span data-ink-code></span></label>
    </fieldset>
    <p class="text-muted" data-preview></p>
    <p class="text-muted" data-overlap hidden>Ya hay un pie de página abajo. Para que no se encimen, coloca los números arriba o quita el pie.</p>
    <p class="text-danger" role="status" hidden></p>
    <div class="flex flex-wrap gap-2">
      <button class="btn-primary">Numerar páginas</button>
      ${existing.length ? '<button class="btn-secondary" data-remove-numbers>Quitar numeración</button>' : ""}
    </div>
  </div>`);
  const result = await modal({
    title: "Numerar páginas", body,
    onOpen(_, close) {
      const field = (name) => $(`[data-${name}]`, body);
      const [format, font, place, from, to, start, size] = ["format", "font", "place", "from", "to", "start", "size"].map(field);
      const status = $("[role=status]", body), apply = $(".btn-primary", body);
      format.value = saved?.format || "folio7";
      font.value = saved?.font || existing[0]?.font || "folio";
      place.value = saved ? `${saved.position}-${saved.align}` : "bottom-center";
      from.value = saved?.from ?? 1;
      to.value = Math.min(saved?.to ?? n, n);
      start.value = saved?.start ?? 1;
      size.value = saved?.size ?? 12;
      const parity = field("parity");
      parity.value = saved?.parity || "all";
      const color = field("color");
      color.value = /^#[0-9a-f]{6}$/i.test(existing[0]?.color || "") ? existing[0].color : "#0000ff";
      const options = () => {
        const [position, align] = place.value.split("-");
        return { format: format.value, font: font.value, position, align, from: from.valueAsNumber, to: to.valueAsNumber,
          start: start.valueAsNumber, size: size.valueAsNumber, parity: parity.value };
      };
      const hasFooter = tab.annots.some(({ type }) => type === "footer");
      const refresh = () => {
        const o = options();
        const first = Number.isInteger(o.start) ? o.start : 1;
        const pages = selectedNumberPages(o.from, o.to, o.parity);
        const total = first + Math.max(0, pages.length - 1);
        const spec = textFontSpec(o.font);
        const preview = field("preview");
        preview.style.color = color.value;
        preview.innerHTML = pages.length
          ? `Página PDF ${pages[0]}: «<span style="font-family:${spec.cssFamily.replace(/"/g, "'")};font-style:${spec.cssStyle};font-size:1.05em">${pageNumberText(o.format, first, total)}</span>» · ${pages.length} páginas seleccionadas`
          : "No hay páginas seleccionadas.";
        field("overlap").hidden = !(hasFooter && o.position === "bottom");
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
      field("remove-numbers")?.addEventListener("click", () => close([]));
      apply.onclick = async () => {
        status.hidden = true;
        apply.disabled = true;
        try {
          const ink = color.value;
          const frames = await pageNumberFrames(options(), n,
            async (page) => (await tab.pdf.getPage(page)).getViewport({ scale: 1 }));
          if (body.isConnected) close(frames.map((frame) => ({ ...frame, color: ink, author: app.prefs.author })));
        } catch (error) {
          status.textContent = error.message;
          status.hidden = false;
        } finally { apply.disabled = false; }
      };
    },
  });
  if (!result || tab !== app.active) return;
  tab.setPageSet("pagenumber", result);
}

export function initPageNumbers() {
  actions.pageNumbers = pageNumbersDialog;
}
