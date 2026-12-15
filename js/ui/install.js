import { modal, toast } from "./dom.js";
let pending = null;
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); pending = e; });
addEventListener("appinstalled", () => { pending = null; update(); toast("BTECH PDF se ha instalado.", {type:"ok"}); });
function update(){const b=document.querySelector("#homeInstall");if(b)b.hidden=standalone();}
export function initInstall(){const b=document.querySelector("#homeInstall");if(b)b.onclick=installApp;update();}
export async function installApp(){
 if(standalone()){toast("Ya estás usando BTECH PDF como aplicación.");return;}
 if(pending){const prompt=pending;pending=null;try{await prompt.prompt();await prompt.userChoice;return;}catch(e){console.warn(e);}}
 await modal({title:"Instalar BTECH PDF",body:`<div class="space-y-3"><p>Instala BTECH PDF como aplicación web, con su propio icono y ventana independiente.</p><p><b>Chrome / Edge (Mac y Windows):</b> abre el menú del navegador y busca Instalar página como aplicación o Instalar BTECH PDF.</p><p><b>Safari en Mac:</b> Archivo → Añadir al Dock (si está disponible).</p><p><b>iPhone / iPad:</b> Compartir → Añadir a pantalla de inicio.</p><p class="text-muted">No requiere un instalador .exe o .dmg. Tus documentos se siguen procesando localmente.</p></div>`,buttons:[{label:"Entendido",value:true,cls:"btn-primary"}]});
}
