// Estado global de la aplicación y bus de eventos.
export class Emitter {
  #h = new Map();
  on(ev, fn) { (this.#h.get(ev) || this.#h.set(ev, new Set()).get(ev)).add(fn); return () => this.off(ev, fn); }
  off(ev, fn) { this.#h.get(ev)?.delete(fn); }
  emit(ev, data) { for (const fn of [...(this.#h.get(ev) || [])]) { try { fn(data); } catch (e) { console.error(e); } } }
}

const PREFS_KEY = "folio.prefs";
const defaults = {
  theme: "system",            // light | dark | system
  author: "Usuario",
  colors: { highlight: "#ffe14d", underline: "#1e8f4e", strikeout: "#e0242b", draw: "#e0242b", note: "#ffd43b" },
  drawWidth: 2,
  highlightFields: true,
  rightPanel: "thumbs",       // thumbs | bookmarks | comments | attachments | null
  toolsPanel: true,
};

function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    return { ...defaults, ...p, colors: { ...defaults.colors, ...(p.colors || {}) } };
  } catch { return structuredClone(defaults); }
}

export const app = {
  bus: new Emitter(),
  tabs: [],
  active: null,          // DocumentTab activo o null (pantalla de inicio)
  tool: "select",        // select | hand | highlight | underline | strikeout | draw | note | signature | text
  prefs: loadPrefs(),
  savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs)); } catch { /* almacenamiento no disponible */ }
  },
};

export const PALETTE = ["#ffe14d", "#7fdc6b", "#5ec8f2", "#ff8cc6", "#e0242b", "#1e8f4e", "#1473e6", "#000000"];
export const ZOOM_STEPS = [0.1, 0.25, 0.333, 0.5, 0.667, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8];

// Registro de acciones compartidas entre módulos (abrir, guardar, imprimir…).
// Cada módulo de interfaz registra aquí sus funciones en su init().
export const actions = {};
