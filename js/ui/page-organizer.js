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
  const sourcePreviews = new Map();
  const sourceReaders = new Map();
  const getPreview = async (source,index) => {
    if(source.blank)return null;
    if(source===current)return renderThumbDataURL(tab.pdf,150,index+1);
    if(!sourceReaders.has(source))sourceReaders.set(source,import("../core/pdfjs.js").then(async ({pdfjsLib,DOC_OPTIONS})=>pdfjsLib.getDocument({...DOC_OPTIONS,data:(await source.read()).slice()}).promise));
    return renderThumbDataURL(await sourceReaders.get(source),150,index+1);
  };
  let observer;
  const body = html(`<div class="space-y-3" style="height:100%;min-height:0;display:flex;flex-direction:column;gap:10px">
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
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap"><strong data-doc-name></strong><span class="text-muted text-xs2">Selecciona con casillas, Cmd/Ctrl o Mayús y arrastra el bloque a su destino.</span></div>
    <div class="flex flex-wrap gap-1 items-center p-2 bg-app rounded-lg" aria-label="Acciones de página">
      <button class="btn-quiet" data-action="all">Seleccionar todo</button>
      <button class="btn-quiet" data-action="none">Limpiar selección</button>
      <button class="btn-quiet disabled:opacity-40" data-action="up">↑ Subir</button>
      <button class="btn-quiet disabled:opacity-40" data-action="down">↓ Bajar</button>
      <button class="btn-quiet disabled:opacity-40" data-action="rotate">Girar 90°</button>
      <button class="btn-quiet disabled:opacity-40" data-action="blank">Página en blanco</button>
      <button class="btn-quiet disabled:opacity-40" data-action="remove">Quitar</button>
      <label class="flex items-center gap-1">Mover al puesto <input data-destination type="number" min="1" class="field" style="width:5rem" value="1"></label><button class="btn-secondary" data-action="move">Mover</button>
      <div class="flex items-center gap-1" aria-label="Zoom de miniaturas"><button type="button" class="ibtn" data-zoom-out aria-label="Reducir miniaturas">${icon("zoomOut")}</button><span data-zoom-label class="text-xs2">100%</span><button type="button" class="ibtn" data-zoom-in aria-label="Ampliar miniaturas">${icon("zoomIn")}</button><button type="button" class="ibtn" data-view aria-label="Cambiar vista">${icon("layout")}</button></div><span class="text-muted ml-auto" data-count role="status"></span>
    </div>
    <ol class="border border-line rounded-lg overflow-auto focus:outline-none" style="flex:1;min-height:180px;display:grid;grid-template-columns:repeat(auto-fill,minmax(var(--organizer-width,145px),1fr));gap:14px;padding:14px;align-content:start;background:var(--c-app)" aria-label="Páginas del PDF"></ol>
    <p class="text-danger" data-error role="alert" hidden></p>
    <p class="text-muted text-xs2">Los cambios se aplican al PDF abierto y quedan pendientes de guardar.</p>
    <p class="text-muted text-xs2" data-forms hidden></p>
    <button class="btn-primary disabled:opacity-40" data-apply disabled>Aplicar al PDF actual</button>
  </div>`);

  const orderResult = await modal({
    title: "Organizar páginas", body, width: 2000,
    onOpen(dialog, close) {
      dialog.style.maxWidth="none";dialog.style.width="100%";dialog.style.height="calc(100dvh - 24px)";dialog.style.maxHeight="none";
      dialog.parentElement.style.padding="12px";
      const bodyHost=body.parentElement;bodyHost.style.flex="1";bodyHost.style.minHeight="0";bodyHost.style.display="flex";bodyHost.style.flexDirection="column";body.style.flex="1";
      $("[data-doc-name]",body).textContent=tab.name;
      const list = $("ol", body), input = $('input[type="file"]', body), apply = $("[data-apply]", body);
      const select = $("select", body), insert = $("[data-insert]", body), error = $("[data-error]", body);
      const buttons = Object.fromEntries([...body.querySelectorAll("[data-action]")].map((b) => [b.dataset.action, b]));
      let selected = Math.max(0, Math.min(tab.page - 1, order.length - 1)), busy = false;
      let chosen = new Set([order[selected]]), anchor = order[selected];
      const positions = () => order.map((p,i) => chosen.has(p) ? i : -1).filter(i => i >= 0);
      const selectOnly = i => { selected = i; chosen = new Set(order[i] ? [order[i]] : []); anchor = order[i]; };
      const destination = $("[data-destination]", body);
      let zoom=100, gridMode=true;
      const setView=()=>{list.style.gridTemplateColumns=gridMode?"repeat(auto-fill,minmax(var(--organizer-width,145px),1fr))":"1fr";list.style.setProperty("--organizer-width",Math.round(145*zoom/100)+"px");$("[data-zoom-label]",body).textContent=zoom+"%";render();};
      $("[data-zoom-in]",body).onclick=()=>{zoom=Math.min(180,zoom+20);setView();};
      $("[data-zoom-out]",body).onclick=()=>{zoom=Math.max(60,zoom-20);setView();};
      $("[data-view]",body).onclick=()=>{gridMode=!gridMode;setView();};
      for (const [index, open] of otherTabs.entries()) select.add(new Option(open.name, String(index)));
      observer = new IntersectionObserver((entries) => {
        for (const { target, isIntersecting } of entries) {
          if (!isIntersecting) continue;
          observer.unobserve(target);
          const entry=target._entry;
          if(!entry)continue;
          if(!sourcePreviews.has(entry.source))sourcePreviews.set(entry.source,new Map());
          const cache=sourcePreviews.get(entry.source);
          if(!cache.has(entry.index))cache.set(entry.index,getPreview(entry.source,entry.index).catch(()=>null));
          void cache.get(entry.index).then(src=>{if(src&&target.isConnected)target.src=src;});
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

      let dragging=false;
      const clearDrag=()=>{for(const row of list.children){row.style.boxShadow="";delete row.dataset.edge;}};
      function render(scroll = false, focus = false) {
        observer.disconnect();
        const rows = order.map((entry, position) => {
          const { source, index, rotation } = entry;
          const row=html(`<li data-pos="${position}" style="position:relative;min-width:0;border:2px solid ${chosen.has(entry)?"var(--c-accent)":"transparent"};border-radius:8px;background:${chosen.has(entry)?"var(--c-sel)":"transparent"};padding:6px;display:flex;align-items:center;gap:8px;flex-direction:${gridMode?"column":"row"}"><input type="checkbox" aria-label="Seleccionar página ${position+1}" style="position:${gridMode?"absolute":"static"};top:10px;left:10px;width:18px;height:18px;accent-color:var(--c-accent);z-index:2" ${chosen.has(entry)?"checked":""} ${busy?"disabled":""}><button type="button" draggable="true" aria-pressed="${chosen.has(entry)}" style="display:flex;flex-direction:${gridMode?"column":"row"};align-items:center;gap:8px;width:100%;min-width:0;cursor:grab;user-select:none">
            <span data-preview style="display:grid;place-items:center;background:white;box-shadow:0 1px 5px #0003;width:${gridMode?"100%":"70px"};aspect-ratio:.707;overflow:hidden;border-radius:2px"></span>
            <span data-position style="font-weight:600;font-size:.85rem"></span><span data-name class="text-muted text-2xs" style="max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span></button></li>`);
          $("[data-position]",row).textContent=position+1;
          const label=source.blank?source.name:source.name+" · página "+(index+1);
          $("[data-name]",row).textContent=label+(rotation?" · +"+rotation+"°":"");
          row.title=label;
          if(!source.blank){
            const image=html('<img alt="" draggable="false" style="width:100%;height:100%;object-fit:contain">');
            image._entry=entry;image.style.transform="rotate("+rotation+"deg)";
            $("[data-preview]",row).append(image);observer.observe(image);
          }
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
          const card=$("button",row);
          card.addEventListener("dragstart",e=>{
            if(busy){e.preventDefault();return;}
            if(!chosen.has(entry)){chosen=new Set([entry]);anchor=entry;selected=position;}
            dragging=true; e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain","btech-organizer");
            for(const el of list.children){const on=chosen.has(order[+el.dataset.pos]);el.style.opacity=on?".55":"1";el.querySelector("input").checked=on;}
            const ghost=document.createElement("div");ghost.textContent=chosen.size+" páginas";ghost.style.cssText="position:fixed;top:0;left:0;background:#1746a2;color:white;padding:12px;border-radius:8px;z-index:9999";document.body.append(ghost);e.dataTransfer.setDragImage(ghost,15,15);setTimeout(()=>ghost.remove(),0);updateControls();
          });
          card.addEventListener("dragend",()=>{dragging=false;clearDrag();render();});
          row.addEventListener("dragover",e=>{if(!dragging||busy||chosen.has(entry))return;e.preventDefault();e.dataTransfer.dropEffect="move";clearDrag();const r=row.getBoundingClientRect();row.dataset.edge=(gridMode?e.clientX<r.left+r.width/2:e.clientY<r.top+r.height/2)?"before":"after";row.style.boxShadow=gridMode?(row.dataset.edge==="before"?"inset 4px 0 var(--c-accent)":"inset -4px 0 var(--c-accent)"):(row.dataset.edge==="before"?"inset 0 4px var(--c-accent)":"inset 0 -4px var(--c-accent)");});
          row.addEventListener("drop",e=>{if(!dragging||busy||chosen.has(entry))return;e.preventDefault();e.stopPropagation();const edge=row.dataset.edge;if(!edge)return;const block=order.filter(p=>chosen.has(p)),rest=order.filter(p=>!chosen.has(p));const at=rest.indexOf(entry)+(edge==="after"?1:0);rest.splice(at,0,...block);order.splice(0,order.length,...rest);selected=at+block.length-1;dragging=false;clearDrag();render(true);});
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
  for(const reader of sourceReaders.values())void reader.then(pdf=>pdf.destroy()).catch(()=>{});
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
