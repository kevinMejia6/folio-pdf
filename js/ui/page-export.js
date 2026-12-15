import { app, actions } from "../core/state.js";
import { $, html, modal, progressDialog, toast } from "./dom.js";
import { download } from "./files.js";

function selectedPages(value, total) {
  const selected = new Set();
  for (const range of value.split(",")) {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(range.trim());
    const first = Number(match?.[1]), last = Number(match?.[2] ?? match?.[1]);
    if (!match || first < 1 || last > total || first > last) {
      throw new Error(`Indica páginas del 1 al ${total}.`);
    }
    for (let page = first; page <= last; page++) selected.add(page - 1);
  }
  return [...selected];
}

function pageChunks(length, total) {
  if (!Number.isSafeInteger(length) || length < 1 || length >= total) {
    throw new Error(`Cada parte debe tener entre 1 y ${total - 1} páginas.`);
  }
  return Array.from({ length: Math.ceil(total / length) }, (_, index) =>
    Array.from({ length: Math.min(length, total - index * length) }, (_, offset) => index * length + offset));
}

async function exportPages() {
  const tab = app.active;
  if (!tab || tab.changingContent) return;
  const total = tab.numPages;
  const body = html(`<div class="space-y-3">
    <label class="block">Operación
      <select class="field block w-full mt-1">
        <option value="extract">Extraer la selección a un PDF</option>
        ${total > 1 ? '<option value="split">Dividir por número de páginas</option>' : ""}
      </select>
    </label>
    <label class="block" data-range>Páginas a extraer
      <input class="field block w-full mt-1" type="text" aria-describedby="page-range-hint" inputmode="text">
      <span id="page-range-hint" class="text-muted text-xs2">${total > 1 ? `Usa comas y rangos, por ejemplo ${total > 4 ? "1, 3-5" : "1-2"}. Se respeta el orden que escribas.` : "Este documento tiene una página."}</span>
    </label>
    <label class="block" data-chunk hidden>Páginas por archivo
      <input class="field block w-full mt-1" type="number" min="1" max="${total - 1}" value="1">
    </label>
    <p class="text-muted text-xs2">Se incluyen los cambios pendientes. Los formularios aparecen con sus valores actuales como contenido fijo.</p>
    <p class="text-danger" role="alert" hidden></p>
    <button class="btn-primary" data-export>Descargar PDF</button>
  </div>`);
  $("input", body).value = String(tab.page);
  const sets = await modal({
    title: "Extraer o dividir PDF", body,
    onOpen(_, close) {
      const mode = $("select", body), range = $("[data-range]", body), chunk = $("[data-chunk]", body);
      const button = $("[data-export]", body), message = $("[role=alert]", body);
      mode.onchange = () => {
        const split = mode.value === "split";
        range.hidden = split;
        chunk.hidden = !split;
        button.textContent = split ? "Descargar partes en ZIP" : "Descargar PDF";
        message.hidden = true;
      };
      button.onclick = () => {
        try {
          const pages = mode.value === "split"
            ? pageChunks($("input", chunk).valueAsNumber, total)
            : [selectedPages($("input", range).value, total)];
          close(pages);
        } catch (error) {
          message.textContent = error.message;
          message.hidden = false;
        }
      };
    },
  });
  if (!sets) return;
  const progress = progressDialog("Preparando páginas…");
  try {
    const { copyPageSets } = await import("../core/merge.js");
    const parts = await copyPageSets(await tab.buildBytes(), sets, progress.update);
    const base = tab.name.replace(/\.pdf$/i, "");
    if (parts.length === 1) download(parts[0], `${base}-extraido.pdf`);
    else {
      const { zipSync } = await import("../../vendor/fflate/browser.js");
      const digits = String(parts.length).length;
      const files = Object.fromEntries(parts.map((bytes, index) =>
        [`parte-${String(index + 1).padStart(digits, "0")}.pdf`, bytes]));
      download(zipSync(files, { level: 0 }), `${base}-partes.zip`, "application/zip");
    }
    toast("Descarga preparada.", { type: "ok" });
  } catch (error) {
    toast(error.message, { type: "error", timeout: 6500 });
  } finally { progress.close(); }
}

export function initPageExport() {
  actions.exportPages = exportPages;
}
