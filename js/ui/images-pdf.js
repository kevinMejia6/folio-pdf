import { $, html, modal, progressDialog, toast } from "./dom.js";
import { openDocument } from "./workspace.js";
import { download } from "./files.js";
const accepted = /\.(jpe?g|png|webp|bmp|gif)$/i;
export async function imagesPdfDialog() {
  const files = [];
  const result = await modal({title:"Imágenes a PDF",width:640,body:html(`<div class="space-y-3">
    <p class="text-muted">Selecciona varias imágenes. Cada imagen será una página. Todo se procesa en tu navegador.</p>
    <label class="block">Agregar imágenes (JPG, PNG, WEBP, BMP, GIF estático)<input type="file" multiple accept=".jpg,.jpeg,.png,.webp,.bmp,.gif" class="block w-full mt-1"></label>
    <div data-drop style="border:2px dashed var(--c-line);border-radius:10px;padding:16px;text-align:center">También puedes arrastrar imágenes aquí</div>
    <p data-status role="status" class="text-muted"></p><ol style="max-height:260px;overflow:auto" aria-label="Orden de imágenes"></ol>
    <label class="block">Tamaño de página <select data-size class="field block w-full"><option value="a4">A4</option><option value="letter">Carta</option><option value="image">Proporción original</option></select></label>
    <label class="block">Orientación <select data-orientation class="field block w-full"><option value="auto">Automática</option><option value="portrait">Vertical</option><option value="landscape">Horizontal</option></select></label>
    <label class="block">Margen <select data-margin class="field block w-full"><option value="0">Sin margen</option><option value="18">6 mm</option><option value="36">13 mm</option></select></label>
    <div class="flex flex-wrap gap-2"><button type="button" class="btn-secondary" data-sort>Ordenar por nombre</button><button type="button" class="btn-secondary" data-clear>Quitar todas</button></div>
    <div class="flex flex-wrap gap-2"><button class="btn-primary" data-open>Crear y abrir PDF</button><button class="btn-secondary" data-download>Crear y descargar</button></div>
  </div>`),onOpen(dialog,close){
    const input=$("input",dialog),list=$("ol",dialog),status=$("[data-status]",dialog),open=$("[data-open]",dialog),save=$("[data-download]",dialog);
    function render(message=""){
      list.replaceChildren();
      files.forEach((file,i)=>{
        const row=html('<li class="flex items-center gap-2 border-b border-line py-2"><span class="flex-1 min-w-0 break-all" data-name></span><button type="button" class="btn-quiet" data-up aria-label="Subir">↑</button><button type="button" class="btn-quiet" data-down aria-label="Bajar">↓</button><button type="button" class="btn-quiet" data-remove>Quitar</button></li>');
        $("[data-name]",row).textContent=(i+1)+". "+file.name;
        const up=$("[data-up]",row),down=$("[data-down]",row);
        up.disabled=i===0;down.disabled=i===files.length-1;
        up.onclick=()=>{[files[i-1],files[i]]=[files[i],files[i-1]];render();};
        down.onclick=()=>{[files[i+1],files[i]]=[files[i],files[i+1]];render();};
        $("[data-remove]",row).onclick=()=>{files.splice(i,1);render();};
        list.append(row);
      });
      status.textContent=files.length+" imágenes · "+(files.reduce((a,f)=>a+f.size,0)/1048576).toFixed(1)+" MB"+(message?" · "+message:"");
      open.disabled=save.disabled=!files.length;
    }
    function add(items){let rejected=0;for(const f of items){if(accepted.test(f.name))files.push(f);else rejected++;}render(rejected?rejected+" archivos no compatibles":"");}
    input.onchange=()=>{add(input.files);input.value="";};
    const drop=$("[data-drop]",dialog);
    for(const event of ["dragenter","dragover","dragleave","drop"])drop.addEventListener(event,e=>{e.preventDefault();e.stopPropagation();if(event==="drop")add(e.dataTransfer.files);});
    $("[data-sort]",dialog).onclick=()=>{files.sort((a,b)=>a.name.localeCompare(b.name,"es",{numeric:true}));render();};
    $("[data-clear]",dialog).onclick=()=>{files.length=0;render();};
    const finish=openInFolio=>{if(files.length)close({files:[...files],size:$("[data-size]",dialog).value,orientation:$("[data-orientation]",dialog).value,margin:Number($("[data-margin]",dialog).value),openInFolio});};
    open.onclick=()=>finish(true);save.onclick=()=>finish(false);render();
  }});
  if(!result)return;
  const progress=progressDialog("Creando PDF…");
  try{
    const { imagesToPdf }=await import("../core/images-pdf.js");
    const bytes=await imagesToPdf(result,progress.update);
    if(result.openInFolio){await openDocument({name:"imagenes-unidas.pdf",bytes});}
    else{download(bytes,"imagenes-unidas.pdf");toast("PDF creado",{type:"ok"});}
  }catch(e){toast(e.message||String(e),{type:"error",timeout:7000});}finally{progress.close();}
}
