// Diálogo "Propiedades del documento".
import { app, actions } from "../core/state.js";
import { pdfjsLib } from "../core/pdfjs.js";
import { esc, formatBytes, formatDate, modal, html } from "./dom.js";

const parseDate = (s) => (s ? pdfjsLib.PDFDateString.toDateObject(s) : null);

function pageSizeLabel(w, h) {
  const mm = (pt) => Math.round((pt / 72) * 25.4);
  const inch = (pt) => (pt / 72).toFixed(2).replace(".", ",");
  const known = [["A4", 210, 297], ["A3", 297, 420], ["A5", 148, 210], ["Carta", 216, 279], ["Legal", 216, 356]];
  const [a, b] = [mm(Math.min(w, h)), mm(Math.max(w, h))];
  const k = known.find(([, x, y]) => Math.abs(x - a) <= 2 && Math.abs(y - b) <= 2);
  return `${inch(w)} × ${inch(h)} pulg (${mm(w)} × ${mm(h)} mm)${k ? ` · ${k[0]}` : ""}`;
}

export async function showProperties(tab = app.active) {
  if (!tab) return;
  const pdf = tab.pdf;
  const [{ info, metadata }, page, perms, mark] = await Promise.all([
    pdf.getMetadata().catch(() => ({ info: {} })),
    pdf.getPage(tab.page),
    pdf.getPermissions().catch(() => null),
    pdf.getMarkInfo?.().catch(() => null),
  ]);
  const vp = page.getViewport({ scale: 1 });
  const get = (k) => metadata?.get?.(k);
  const title = get("dc:title") || info.Title;
  const author = get("dc:creator")?.join?.(", ") || info.Author;
  const P = pdfjsLib.PermissionFlag;
  const allowed = (flag) => (perms === null ? "Permitido" : perms.includes(flag) ? "Permitido" : "No permitido");
  const row = (k, v) => `<div class="grid grid-cols-[150px_1fr] gap-3 py-1.5 border-b border-line last:border-0"><dt class="text-muted">${k}</dt><dd class="break-words">${esc(v ?? "—") || "—"}</dd></div>`;
  const section = (t, rows) => `<h3 class="mt-4 mb-1 text-xs2 font-semibold uppercase tracking-wide text-subtle">${t}</h3><dl>${rows}</dl>`;

  const body = html(`<div>
    <div class="flex gap-1 border-b border-line mb-1" role="tablist">
      <button class="gtab h-9 is-active" data-t="desc">Descripción</button>
      <button class="gtab h-9" data-t="sec">Seguridad</button>
    </div>
    <div data-p="desc">
      ${section("Descripción", [
        row("Archivo", tab.name), row("Ubicación", tab.serverFile ? `Servidor (${tab.serverFile})` : "Local"), row("Título", title), row("Autor", author), row("Asunto", info.Subject), row("Palabras clave", info.Keywords),
      ].join(""))}
      ${section("Fechas y aplicación", [
        row("Creado", formatDate(parseDate(info.CreationDate))), row("Modificado", formatDate(parseDate(info.ModDate))),
        row("Aplicación", info.Creator), row("Productor PDF", info.Producer),
      ].join(""))}
      ${section("Avanzado", [
        row("Versión de PDF", info.PDFFormatVersion), row("Tamaño de archivo", `${formatBytes(tab.fileSize)} (${tab.fileSize.toLocaleString("es")} bytes)`),
        row(`Tamaño de página (pág. ${tab.page})`, pageSizeLabel(vp.width, vp.height)), row("Número de páginas", String(tab.numPages)),
        row("PDF etiquetado", mark?.Marked ? "Sí" : "No"), row("Vista web rápida", info.IsLinearized ? "Sí" : "No"),
        row("Formulario", info.IsAcroFormPresent ? "Sí (AcroForm)" : info.IsXFAPresent ? "XFA" : "No"),
        row("Comentarios de Folio", String(tab.annots.length)),
      ].join(""))}
    </div>
    <div data-p="sec" hidden>
      ${section("Seguridad", [
        row("Cifrado", info.EncryptFilterName ? `Sí (${info.EncryptFilterName})` : "Sin seguridad"),
        row("Impresión", allowed(P.PRINT)), row("Copiar contenido", allowed(P.COPY)),
        row("Rellenar formularios", allowed(P.FILL_INTERACTIVE_FORMS)), row("Comentarios", allowed(P.MODIFY_ANNOTATIONS)),
        row("Modificar documento", allowed(P.MODIFY_CONTENTS)),
      ].join(""))}
      <p class="mt-3 text-2xs text-muted">Folio muestra estos permisos tal como los declara el archivo.</p>
    </div></div>`);
  body.addEventListener("click", (e) => {
    const b = e.target.closest("[data-t]");
    if (!b) return;
    body.querySelectorAll("[data-t]").forEach((x) => x.classList.toggle("is-active", x === b));
    body.querySelectorAll("[data-p]").forEach((p) => { p.hidden = p.dataset.p !== b.dataset.t; });
  });
  await modal({ title: "Propiedades del documento", body, width: 620, buttons: [{ label: "Aceptar", value: true, cls: "btn-primary" }] });
}

export function initProperties() { actions.properties = () => showProperties(); }
