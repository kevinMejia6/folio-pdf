// Utilidades de interfaz: selección de nodos, menús, diálogos, avisos y tooltips.
import { icon } from "./icons.js";

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function html(str) {
  const t = document.createElement("template");
  t.innerHTML = str.trim();
  return t.content.firstElementChild;
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const modKey = isMac ? "⌘" : "Ctrl+";
export const kbd = (s) => s.replace(/Mod\+/g, modKey).replace(/Shift\+/g, isMac ? "⇧" : "Mayús+");

export function formatBytes(n) {
  if (!Number.isFinite(n)) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1).replace(".", ",")} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1).replace(".", ",")} MB`;
  return `${(n / 1024 ** 3).toFixed(2).replace(".", ",")} GB`;
}

const rtf = new Intl.RelativeTimeFormat("es", { numeric: "auto" });
export function formatWhen(ts) {
  const d = new Date(ts), now = Date.now(), diff = (ts - now) / 1000;
  if (Math.abs(diff) < 60) return "Justo ahora";
  if (Math.abs(diff) < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (Math.abs(diff) < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (Math.abs(diff) < 86400 * 7) return rtf.format(Math.round(diff / 86400), "day");
  return d.toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric" });
}
export const formatDate = (d) =>
  d ? d.toLocaleString("es", { dateStyle: "medium", timeStyle: "short" }) : "—";

/* ---------------- Tooltips ---------------- */
let tipEl, tipTimer;
export function initTooltips() {
  tipEl = html('<div id="tooltip" role="tooltip"></div>');
  document.body.append(tipEl);
  document.addEventListener("pointerover", (e) => {
    const t = e.target.closest?.("[data-tip]");
    clearTimeout(tipTimer);
    if (!t || e.pointerType === "touch") return hideTip();
    tipTimer = setTimeout(() => showTip(t), 450);
  });
  document.addEventListener("pointerdown", hideTip, true);
  document.addEventListener("scroll", hideTip, true);
}
function showTip(t) {
  if (!t.isConnected) return;
  tipEl.textContent = t.dataset.tip;
  const r = t.getBoundingClientRect();
  tipEl.classList.add("show");
  const tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
  const place = t.dataset.tipPos || "bottom";
  let x = r.left + r.width / 2 - tw / 2, y = r.bottom + 6;
  if (place === "left") { x = r.left - tw - 8; y = r.top + r.height / 2 - th / 2; }
  if (place === "right") { x = r.right + 8; y = r.top + r.height / 2 - th / 2; }
  if (place === "top" || y + th > innerHeight - 4) y = r.top - th - 6;
  tipEl.style.left = `${Math.max(4, Math.min(x, innerWidth - tw - 4))}px`;
  tipEl.style.top = `${y}px`;
}
function hideTip() { clearTimeout(tipTimer); tipEl?.classList.remove("show"); }

/* ---------------- Menús emergentes ---------------- */
let openMenuEl = null, openMenuCleanup = null;
/**
 * items: [{label, icon, kbd, checked, disabled, action, sep, header}]
 */
export function openMenu(anchor, items, { align = "left", minWidth } = {}) {
  closeMenu();
  const m = html('<div class="menu" role="menu"></div>');
  if (minWidth) m.style.minWidth = `min(${minWidth / 16}rem, calc(100vw - 16px))`;
  m.style.maxWidth = "calc(100vw - 16px)";
  m.style.maxHeight = "calc(100dvh - 16px)";
  m.style.overflowY = "auto";
  for (const it of items) {
    if (it.sep) { m.append(html('<div class="menu-sep"></div>')); continue; }
    if (it.header) { m.append(html(`<div class="menu-label">${esc(it.header)}</div>`)); continue; }
    const b = html(`<button class="menu-item" role="menuitem" ${it.disabled ? "disabled" : ""}>
      ${it.checked !== undefined ? `<span class="check">${it.checked ? icon("check") : ""}</span>` : it.icon ? icon(it.icon) : ""}
      <span class="truncate">${esc(it.label)}</span>${it.kbd ? `<span class="kbd">${esc(kbd(it.kbd))}</span>` : ""}</button>`);
    b.addEventListener("click", () => { closeMenu(); it.action?.(); });
    m.append(b);
  }
  document.body.append(m);
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth, mh = m.offsetHeight;
  let x = align === "right" ? r.right - mw : r.left;
  let y = r.bottom + 4;
  if (y + mh > innerHeight - 8) y = Math.max(8, r.top - mh - 4);
  m.style.left = `${Math.max(8, Math.min(x, innerWidth - mw - 8))}px`;
  m.style.top = `${y}px`;
  anchor.setAttribute("aria-expanded", "true");
  const items$ = $$(".menu-item:not(:disabled)", m);
  let fi = -1;
  const onKey = (e) => {
    if (e.key === "Escape") { e.preventDefault(); closeMenu(); anchor.focus(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      fi = (fi + (e.key === "ArrowDown" ? 1 : -1) + items$.length) % items$.length;
      items$[fi]?.focus();
    }
  };
  const onDown = (e) => { if (!m.contains(e.target) && !anchor.contains(e.target)) closeMenu(); };
  setTimeout(() => document.addEventListener("pointerdown", onDown, true));
  document.addEventListener("keydown", onKey, true);
  openMenuEl = m;
  openMenuCleanup = () => {
    document.removeEventListener("pointerdown", onDown, true);
    document.removeEventListener("keydown", onKey, true);
    anchor.setAttribute("aria-expanded", "false");
  };
  return m;
}
export function closeMenu() {
  if (!openMenuEl) return;
  openMenuCleanup?.();
  openMenuEl.remove();
  openMenuEl = openMenuCleanup = null;
}
export const menuIsOpen = () => !!openMenuEl;

/* ---------------- Diálogos modales ---------------- */
export function modal({ title, body, buttons = [], width = 440, onOpen, dismissable = true }) {
  return new Promise((resolve) => {
    const back = html(`<div class="fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4">
      <div class="w-full rounded-xl bg-panel border border-line shadow-pop flex flex-col max-h-[90vh]" role="dialog" aria-modal="true" aria-label="${esc(title)}" style="max-width:${width / 16}rem">
        <div class="flex items-center justify-between px-6 pt-5 pb-3">
          <h2 class="text-[1.125rem] font-bold">${esc(title)}</h2>
          ${dismissable ? `<button class="ibtn -mr-2" data-close aria-label="Cerrar">${icon("x")}</button>` : ""}
        </div>
        <div class="px-6 pb-2 overflow-auto scroll-thin text-sm2" data-body></div>
        <div class="flex flex-wrap justify-end gap-2 px-6 pt-4 pb-5" data-btns></div>
      </div></div>`);
    const dlg = back.firstElementChild;
    const bodyEl = $("[data-body]", back);
    if (typeof body === "string") bodyEl.innerHTML = body; else if (body) bodyEl.append(body);
    const done = (v) => {
      document.removeEventListener("keydown", onKey, true);
      back.remove();
      prevFocus?.focus?.();
      resolve(v);
    };
    for (const b of buttons) {
      const el = html(`<button class="${b.cls || "btn-secondary"}">${esc(b.label)}</button>`);
      el.addEventListener("click", () => done(typeof b.value === "function" ? b.value(dlg) : b.value));
      $("[data-btns]", back).append(el);
    }
    if (!buttons.length) $("[data-btns]", back).remove();
    $("[data-close]", back)?.addEventListener("click", () => done(undefined));
    const onKey = (e) => {
      if (e.key === "Escape" && dismissable) { e.preventDefault(); e.stopPropagation(); done(undefined); }
      if (e.key === "Enter" && e.target.tagName === "INPUT") {
        const primary = $$("[data-btns] button", back).pop();
        if (primary) { e.preventDefault(); primary.click(); }
      }
    };
    document.addEventListener("keydown", onKey, true);
    if (dismissable) back.addEventListener("pointerdown", (e) => { if (e.target === back) done(undefined); });
    const prevFocus = document.activeElement;
    document.body.append(back);
    onOpen?.(dlg, done);
    ($("input,textarea,select", bodyEl) || $$("[data-btns] button", back).pop())?.focus();
  });
}

export function confirmDialog(title, message, { ok = "Aceptar", cancel = "Cancelar", danger = false } = {}) {
  return modal({
    title, body: `<p class="text-muted leading-relaxed">${esc(message)}</p>`,
    buttons: [{ label: cancel, value: false }, { label: ok, value: true, cls: danger ? "btn-danger" : "btn-primary" }],
  }).then((v) => !!v);
}

export function promptDialog(title, { label = "", value = "", type = "text", ok = "Aceptar", hint = "" } = {}) {
  return modal({
    title,
    body: `<label class="block text-muted mb-1.5">${esc(label)}</label>
      <input class="field w-full" type="${type}" value="${esc(value)}" autocomplete="off">
      ${hint ? `<p class="mt-2 text-xs2 text-danger">${esc(hint)}</p>` : ""}`,
    buttons: [{ label: "Cancelar", value: null }, { label: ok, cls: "btn-primary", value: (d) => $("input", d).value }],
  }).then((v) => (v === undefined ? null : v));
}

/* ---------------- Avisos (toasts) ---------------- */
export function toast(message, { type = "info", timeout = 3200 } = {}) {
  let host = $("#toasts");
  if (!host) {
    host = html('<div id="toasts" class="fixed z-[95] bottom-6 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 pointer-events-none"></div>');
    document.body.append(host);
  }
  const color = { info: "#3a3a3a", ok: "#268e6c", error: "#c9252d" }[type] || "#3a3a3a";
  const t = html(`<div class="pointer-events-auto flex items-center gap-3 min-h-[2.5rem] px-4 py-2 rounded-lg text-white text-sm2 shadow-pop max-w-[90vw]" style="background:${color}" role="status">${esc(message)}</div>`);
  host.append(t);
  setTimeout(() => { t.style.transition = "opacity .2s"; t.style.opacity = "0"; setTimeout(() => t.remove(), 220); }, timeout);
}

/* Diálogo de progreso que se puede actualizar */
export function progressDialog(title) {
  const back = html(`<div class="fixed inset-0 z-[90] flex items-center justify-center bg-black/30">
    <div class="w-[21.25rem] rounded-xl bg-panel border border-line shadow-pop p-6">
      <div class="font-semibold mb-3">${esc(title)}</div>
      <div class="progress indeterminate"><i style="width:0"></i></div>
      <div class="mt-2 text-xs2 text-muted" data-msg>&nbsp;</div></div></div>`);
  document.body.append(back);
  return {
    update(frac, msg) {
      const p = $(".progress", back);
      if (frac != null) { p.classList.remove("indeterminate"); $("i", p).style.width = `${Math.round(frac * 100)}%`; }
      if (msg) $("[data-msg]", back).textContent = msg;
    },
    close() { back.remove(); },
  };
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export const isTyping = (el = document.activeElement) =>
  !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
