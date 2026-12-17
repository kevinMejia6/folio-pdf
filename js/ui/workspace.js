// Pestañas de documentos: abrir, activar, cerrar y barra de pestañas.
import { app, actions } from "../core/state.js";
import { DocumentTab, PasswordCancelled } from "../core/document.js";
import { putRecent, findRecentByName } from "../core/storage.js";
import { $, html, esc, modal, promptDialog, toast } from "./dom.js";
import { icon } from "./icons.js";

const tabsEl = () => $("#docTabs");

async function askPassword(retry) {
  return promptDialog(retry ? "Contraseña incorrecta" : "Documento protegido", {
    label: "Este documento está protegido. Introduce la contraseña para abrirlo:",
    type: "password", ok: "Abrir", hint: retry ? "La contraseña no es correcta. Inténtalo de nuevo." : "",
  });
}

/**
 * Abre un PDF (bytes) en una pestaña nueva.
 * opts: { name, bytes:Uint8Array, handle?, recentId?, serverFile?, serverMtime?, startTool? }
 */
export async function openDocument({ name, bytes, handle = null, recentId = null, serverFile = null, serverMtime = null, startTool = null, recovery = null }) {
  const busy = html(`<div class="doctab is-active opacity-70"><span class="truncate">${esc(name)}</span><span class="text-2xs text-muted">Abriendo…</span></div>`);
  tabsEl().append(busy);
  const tab = new DocumentTab({ name, bytes, handle, recentId, serverFile, serverMtime });
  try {
    await tab.load(askPassword);
  } catch (e) {
    busy.remove();
    if (e instanceof PasswordCancelled) return null;
    console.error(e);
    const msg = e?.name === "InvalidPDFException" ? `"${name}" no es un PDF válido o está dañado.` : `No se pudo abrir "${name}": ${e.message || e}`;
    toast(msg, { type: "error", timeout: 5000 });
    return null;
  }
  busy.remove();
  if (recovery) {
    tab.id = recovery.id;
    tab.annots = recovery.annots || [];
    tab.pendingView = recovery.view;
    tab.serverFile = recovery.serverFile ?? tab.serverFile;
    tab.serverMtime = recovery.serverMtime ?? tab.serverMtime;
    for (const [key, value] of Object.entries(recovery.forms || {})) tab.pdf.annotationStorage.setValue(key, value);
    tab.annotsDirty = !!recovery.annotsDirty;
    tab.formsDirty = !!recovery.formsDirty;
  }
  app.tabs.push(tab);
  tab.mount($("#viewerHost"));
  app.bus.emit("tab-created", tab);
  tab.events.on("dirty", () => { renderTabs(); app.bus.emit("dirty", tab); });
  tab.events.on("ready", () => { if (startTool) actions.startTool?.(startTool); });
  activate(tab);
  if (!recovery && !tab.serverFile) rememberRecent(tab, !recentId);
  return tab;
}

async function rememberRecent(tab, storeBytes) {
  try {
    if (!tab.recentId) tab.recentId = await findRecentByName(tab.name, tab.fileSize);
    const thumb = await renderThumbDataURL(tab.pdf);
    tab.recentId = await putRecent({
      id: tab.recentId, name: tab.name, size: tab.fileSize, pages: tab.numPages, thumb,
      bytes: storeBytes ? tab.origBytes : null, handle: tab.handle || undefined,
    });
    app.bus.emit("recents-changed");
  } catch (e) { console.warn(e); }
}

export async function renderThumbDataURL(pdf, width = 96, pageNumber = 1) {
  const page = await pdf.getPage(pageNumber);
  const vp0 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: (width * 2) / vp0.width });
  const c = document.createElement("canvas");
  c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return c.toDataURL("image/jpeg", 0.72);
}

/** Activa una pestaña (o la pantalla de inicio si tab es null). */
export function activate(tab) {
  const prev = app.active;
  if (prev && prev !== tab) app.bus.emit("deactivate", prev);
  app.active = tab;
  for (const t of app.tabs) t === tab ? t.show() : t.hide();
  $("#homeView").hidden = !!tab;
  $("#docView").hidden = !tab;
  $("#tabHome").classList.toggle("is-active", !tab);
  document.title = tab ? `${tab.name} — BTECH PDF` : "BTECH PDF";
  renderTabs();
  app.bus.emit("active", tab);
  if (tab) requestAnimationFrame(() => tab.container.focus({ preventScroll: true }));
}

export function renderTabs() {
  const host = tabsEl();
  host.querySelectorAll(".doctab[data-id]").forEach((n) => n.remove());
  for (const t of app.tabs) {
    const tabTitle = t.serverFile ? `${t.name} (Servidor)` : t.name;
    const el = html(`<div class="doctab ${t === app.active ? "is-active" : ""}" role="tab" data-id="${t.id}" aria-selected="${t === app.active}" tabindex="0" title="${esc(tabTitle)}">
      <span class="w-4 h-4 shrink-0 ${t.serverFile ? "text-accent" : "text-danger"}">${icon(t.serverFile ? "server" : "file")}</span>
      <span class="truncate flex-1">${esc(t.name)}</span>
      ${t.dirty ? '<span class="w-2 h-2 rounded-full bg-accent shrink-0" title="Cambios sin guardar"></span>' : ""}
      <button class="x" aria-label="Cerrar ${esc(t.name)}">${icon("x")}</button></div>`);
    el.addEventListener("click", (e) => {
      if (e.target.closest(".x")) closeTab(t); else activate(t);
    });
    el.addEventListener("auxclick", (e) => { if (e.button === 1) closeTab(t); });
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(t); } });
    host.append(el);
  }
  host.querySelector(".doctab.is-active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export async function closeTab(tab = app.active) {
  if (!tab) return;
  if (tab.dirty) {
    activate(tab);
    const r = await modal({
      title: "¿Guardar los cambios?",
      body: `<p class="text-muted leading-relaxed">¿Quieres guardar los cambios de «${esc(tab.name)}» antes de cerrarlo?</p>`,
      buttons: [
        { label: "Cancelar", value: "cancel" },
        { label: "No guardar", value: "discard" },
        { label: "Guardar", value: "save", cls: "btn-primary" },
      ],
    });
    if (!r || r === "cancel") return;
    if (r === "save" && !(await actions.save(tab))) return;
  }
  const i = app.tabs.indexOf(tab);
  app.tabs.splice(i, 1);
  app.bus.emit("tab-closed", tab);
  tab.destroy();
  if (app.active === tab) activate(app.tabs[i] || app.tabs[i - 1] || null);
  else renderTabs();
}

export function cycleTab(dir) {
  const list = [null, ...app.tabs];
  const i = list.indexOf(app.active);
  activate(list[(i + dir + list.length) % list.length]);
}
