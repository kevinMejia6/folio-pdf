import { PDFDocument } from "../../vendor/pdf-lib.esm.min.js";
import { app, actions } from "../core/state.js";
import { $, html, modal, progressDialog, toast } from "./dom.js";
import { icon } from "./icons.js";
import { renderThumbDataURL } from "./workspace.js";

function pagesOf(source, count) {
  return Array.from({ length: count }, (_, index) => ({ source, index, rotation: 0 }));
}

function pageGroups(order) {
  const groups = [];
  for (const { source, index, rotation } of order) {
    const last = groups.at(-1);
    if (last?.read === source.read) last.pages.push({ index, rotation });
    else groups.push({ name: source.name, read: source.read, pages: [{ index, rotation }] });
  }
  return groups;
}

async function organizePages() {
  const tab = app.active;
  if (!tab || tab.changingContent) return;
  let originalBytes;
  const current = { name: tab.name, read: () => originalBytes };
  const otherTabs = app.tabs.filter((open) => open !== tab);
  const order = pagesOf(current, tab.numPages);
  const thumbnails = new Map();
  let observer;
  const body = html(`<div class="space-y-3">
    <div class="flex flex-wrap gap-3 items-end">
      <label class="block flex-1 min-w-36">Insertar PDF
        <input type="file" class="block w-full mt-1" multiple accept=".pdf,application/pdf">
      </label>
      <div class="flex flex-wrap items-end gap-2" ${otherTabs.length ? "" : "hidden"}>
        <label class="block">Otro PDF abierto
          <select class="field block mt-1 max-w-48"><option value="">Elige una pestaña</option></select>
        </label>
        <button class="btn-secondary disabled:opacity-40" data-insert disabled>Insertar</button>
      </div>
    </div>
    <p class="text-muted">Selecciona una o varias páginas con las casillas. Usa Mayús para seleccionar un intervalo. Los archivos se insertan después de la última página seleccionada.</p>
    <div class="flex flex-wrap gap-1 items-center p-2 bg-app rounded-lg" aria-label="Acciones de página">
      <button class="btn-quiet" data-action="all">Seleccionar todo</button>
      <button class="btn-quiet" data-action="none">Limpiar selección</button>
      <button class="btn-quiet disabled:opacity-40" data-action="up">↑ Subir</button>
      <button class="btn-quiet disabled:opacity-40" data-action="down">↓ Bajar</button>
      <button class="btn-quiet disabled:opacity-40" data-action="rotate">Girar 90°</button>
      <button class="btn-quiet disabled:opacity-40" data-action="blank">Página en blanco</button>
      <button class="btn-quiet disabled:opacity-40" data-action="remove">Quitar</button>
      <label class="flex items-center gap-1">Mover al puesto <input data-destination type="number" min="1" class="field" style="width:5rem" value="1"></label><button class="btn-secondary" data-action="move">Mover</button>
      <span class="text-muted ml-auto" data-count role="status"></span>
    </div>
    <ol class="divide-y divide-line border border-line rounded-lg max-h-[45vh] overflow-auto focus:outline-none" aria-label="Páginas del PDF"></ol>
    <p class="text-danger" data-error role="alert" hidden></p>
    <p class="text-muted text-xs2">Los cambios se aplican al PDF abierto y quedan pendientes de guardar.</p>
    <p class="text-muted text-xs2" data-forms hidden></p>
    <button class="btn-primary disabled:opacity-40" data-apply disabled>Aplicar al PDF actual</button>
  </div>`);

  const orderResult = await modal({
    title: "Organizar páginas", body, width: 760,
    onOpen(_, close) {
      const list = $("ol", body), input = $('input[type="file"]', body), apply = $("[data-apply]", body);
      const select = $("select", body), insert = $("[data-insert]", body), error = $("[data-error]", body);
      const buttons = Object.fromEntries([...body.querySelectorAll("[data-action]")].map((b) => [b.dataset.action, b]));
      let selected = Math.max(0, Math.min(tab.page - 1, order.length - 1)), busy = false;
      let chosen = new Set([order[selected]]), anchor = order[selected];
      const positions = () => order.map((p,i) => chosen.has(p) ? i : -1).filter(i => i >= 0);
      const selectOnly = i => { selected = i; chosen = new Set(order[i] ? [order[i]] : []); anchor = order[i]; };
      const destination = $("[data-destination]", body);
      for (const [index, open] of otherTabs.entries()) select.add(new Option(open.name, String(index)));
      observer = new IntersectionObserver((entries) => {
        for (const { target, isIntersecting } of entries) {
          if (!isIntersecting) continue;
          observer.unobserve(target);
          const { page } = target.dataset;
          if (!thumbnails.has(page)) thumbnails.set(page, renderThumbDataURL(tab.pdf, 38, Number(page)).catch(() => null));
          void thumbnails.get(page).then((src) => { if (src && target.isConnected) target.src = src; });
        }
      }, { root: list });
      function updateControls() {
        const picked = positions();
        buttons.up.disabled = busy || !picked.some(i => i > 0 && !chosen.has(order[i-1]));
        buttons.down.disabled = busy || !picked.some(i => i < order.length-1 && !chosen.has(order[i+1]));
        buttons.rotate.disabled = buttons.blank.disabled = busy || !picked.length;
        buttons.remove.disabled = busy || !picked.length || picked.length === order.length;
        buttons.all.disabled = busy || picked.length === order.length;
        buttons.none.disabled = busy || !picked.length;
        buttons.move.disabled = destination.disabled = busy || !picked.length || picked.length === order.length;
        destination.max = Math.max(1,order.length-picked.length+1);
        if (+destination.value > +destination.max) destination.value = destination.max;
        apply.disabled = busy || (order.length === tab.numPages && order.every((page, index) =>
          page.source === current && page.index === index && !page.rotation));
        const notice = $("[data-forms]", body);
        const removing = order.filter(({ source }) => source === current).length < tab.numPages;
        notice.hidden = !removing && order.every(({ source }) => source === current || source.blank);
        notice.textContent = removing
          ? "Al quitar páginas originales, los campos rellenados se conservan como contenido fijo."
          : "Los campos rellenados del PDF insertado se incorporan como contenido fijo.";
        input.disabled = select.disabled = busy;
        insert.disabled = busy || !select.value;
        $("[data-count]", body).textContent = busy ? "Leyendo archivos…" : `${picked.length} seleccionadas · ${order.length} pág.`;
      }

      function render(scroll = false, focus = false) {
        observer.disconnect();
        const rows = order.map((entry, position) => {
          const { source, index, rotation } = entry;
          const row = html(`<li class="flex items-center gap-1" style="background:${chosen.has(entry) ? "var(--c-sel)" : "transparent"}"><input type="checkbox" aria-label="Seleccionar página ${position+1}" style="margin-left:12px;width:18px;height:18px;accent-color:var(--c-accent);flex:none" ${chosen.has(entry) ? "checked" : ""} ${busy ? "disabled" : ""}><button class="flex items-center gap-3 text-left w-full p-2 hover:bg-hover aria-pressed:bg-sel" aria-pressed="${chosen.has(entry)}">
            <span class="w-8 shrink-0 text-center text-muted tabular-nums" data-position></span>
            <span class="w-10 h-12 shrink-0 border border-line bg-app grid place-items-center rounded overflow-hidden" data-preview></span>
            <span class="flex-1 min-w-0 break-words" data-name></span>
          </button></li>`);
          $("[data-position]", row).textContent = position + 1;
          const label = source.blank ? source.name : `${source.name} · página ${index + 1}`;
          $("[data-name]", row).textContent = `${label}${rotation ? ` · +${rotation}°` : ""}`;
          if (source === current) {
            const image = html('<img alt="" class="w-full h-full object-contain">');
            image.dataset.page = index + 1;
            image.style.transform = `rotate(${rotation}deg)`;
            $("[data-preview]", row).append(image);
            observer.observe(image);
          } else $("[data-preview]", row).innerHTML = icon("file", "w-4 h-4 text-muted");
          const choose = (event, toggle) => {
            if (busy) return;
            if (event.shiftKey && order.includes(anchor)) {
              const a = order.indexOf(anchor);
              if (!toggle && !event.metaKey && !event.ctrlKey) chosen.clear();
              for (let i=Math.min(a,position);i<=Math.max(a,position);i++) chosen.add(order[i]);
            } else if (toggle || event.metaKey || event.ctrlKey) {
              if (chosen.has(entry)) chosen.delete(entry); else chosen.add(entry);
              anchor = entry;
            } else { chosen = new Set([entry]); anchor = entry; }
            selected = chosen.size ? Math.max(...positions()) : position;
            render(false,false);
            const nextRow = list.children[position];
            $(toggle ? "input" : "button", nextRow)?.focus({preventScroll:true});
          };
          $("button", row).onclick = e => choose(e,false);
          $("input", row).onclick = e => choose(e,true);
          return row;
        });
        list.replaceChildren(...rows);
        if (scroll) rows[selected]?.scrollIntoView({ block: "nearest" });
        if (focus) $("button", rows[selected])?.focus({ preventScroll: true });
        updateControls();
      }

      for (const [action, button] of Object.entries(buttons)) {
        button.onclick = () => {
          if (busy) return;
          if (action === "all") { chosen = new Set(order); selected = order.length-1; }
          else if (action === "none") { chosen.clear(); }
          else if (action === "move") {
            const target = destination.valueAsNumber;
            if (!Number.isInteger(target) || target < 1 || target > order.length-chosen.size+1) { destination.reportValidity(); return; }
            const block = order.filter(p => chosen.has(p)), rest = order.filter(p => !chosen.has(p));
            rest.splice(target-1,0,...block); order.splice(0,order.length,...rest);
            selected = target+block.length-2;
          } else if (action === "blank") {
            const reference = order[selected];
            const pageNumber = reference.source === current ? reference.index + 1 : tab.page;
            const rotation = reference.source === current ? reference.rotation : 0;
            const blank = {
              name: "Página en blanco", blank: true,
              read: async () => {
                const page = await tab.pdf.getPage(pageNumber);
                const { width, height } = page.getViewport({ scale: 1, rotation: page.rotate + rotation });
                const pdf = await PDFDocument.create();
                pdf.addPage([width, height]);
                return pdf.save();
              },
            };
            order.splice(++selected, 0, { source: blank, index: 0, rotation: 0 });
            selectOnly(selected);
          } else if (action === "remove") {
            const first = positions()[0];
            for (let i=order.length-1;i>=0;i--) if(chosen.has(order[i])) order.splice(i,1);
            selectOnly(Math.min(first,order.length-1));
          } else if (action === "rotate") { for(const p of chosen) p.rotation = (p.rotation+90)%360; }
          else {
            if(action === "up") { for(let i=1;i<order.length;i++) if(chosen.has(order[i])&&!chosen.has(order[i-1])) [order[i-1],order[i]]=[order[i],order[i-1]]; }
            else { for(let i=order.length-2;i>=0;i--) if(chosen.has(order[i])&&!chosen.has(order[i+1])) [order[i+1],order[i]]=[order[i],order[i+1]]; }
            selected = Math.max(...positions());
          }
          render(true);
        };
      }
      input.onchange = async () => {
        const files = Array.from(input.files);
        if (!files.length) return;
        input.value = "";
        busy = true;
        error.hidden = true;
        updateControls();
        const failures = [];
        try {
          for (const file of files) {
            try {
              const bytes = new Uint8Array(await file.arrayBuffer());
              const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
              const pages = pagesOf({ name: file.name, read: async () => bytes }, pdf.getPageCount());
              order.splice(selected + 1, 0, ...pages);
              selected += pages.length;
              selectOnly(selected);
            } catch {
              failures.push(file.name);
            }
          }
        } finally {
          busy = false;
          error.hidden = failures.length === 0;
          error.textContent = failures.length ? `No se pudo abrir como PDF: ${failures.join(", ")}` : "";
          if (body.isConnected) render(true);
        }
      };
      select.onchange = updateControls;
      insert.onclick = () => {
        const sourceTab = otherTabs[Number(select.value)];
        const pages = pagesOf({ name: sourceTab.name, read: () => sourceTab.buildBytes() }, sourceTab.numPages);
        order.splice(selected + 1, 0, ...pages);
        selected += pages.length;
              selectOnly(selected);
        select.value = "";
        render(true);
      };
      apply.onclick = () => close({ order, page: selected + 1 });
      render(true);
    },
  });
  observer?.disconnect();
  if (!orderResult || app.active !== tab || tab.changingContent) return;
  tab.changingContent = true;
  const progress = progressDialog("Organizando páginas…");
  try {
    const { organizePdfPages } = await import("../core/merge.js");
    const before = await tab.editableBytes();
    originalBytes = await tab.buildBytes(before);
    const result = await organizePdfPages(pageGroups(orderResult.order), current, tab.numPages, progress.update);
    await tab.replacePages(before, result.bytes, { page: orderResult.page, keepFormIds: result.keepFormIds });
    toast("Cambios aplicados al PDF actual.", { type: "ok" });
  } catch (error) {
    toast(error.message, { type: "error", timeout: 6500 });
  } finally {
    tab.changingContent = false;
    progress.close();
  }
}

export function initPageOrganizer() {
  actions.organizePages = organizePages;
}
