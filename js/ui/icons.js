// Iconos propios (trazo de 1.6px, cuadrícula de 24) — sin dependencias.
const P = {
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  home: '<path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>',
  print: '<path d="M7 9V4h10v5"/><rect x="3.5" y="9" width="17" height="8" rx="1.5"/><path d="M7 14h10v6H7z"/><circle cx="17" cy="12" r=".6" fill="currentColor"/>',
  download: '<path d="M12 4v11m-4.5-4.5L12 15l4.5-4.5"/><path d="M5 19h14"/>',
  save: '<path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  chevL: '<path d="m14.5 6-6 6 6 6"/>',
  chevR: '<path d="m9.5 6 6 6-6 6"/>',
  chevU: '<path d="m6 14.5 6-6 6 6"/>',
  chevD: '<path d="m6 9.5 6 6 6-6"/>',
  caret: '<path d="m8 10 4 4 4-4"/>',
  zoomIn: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5M8 10.5h5M10.5 8v5"/>',
  zoomOut: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5M8 10.5h5"/>',
  rotCW: '<path d="M19 12a7 7 0 1 1-2.05-4.95"/><path d="M19 4.5V8h-3.5"/>',
  rotCCW: '<path d="M5 12a7 7 0 1 0 2.05-4.95"/><path d="M5 4.5V8h3.5"/>',
  fullscreen: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  panelL: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M9.5 4.5v15"/>',
  more: '<circle cx="5.5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="18.5" cy="12" r="1.4" fill="currentColor"/>',
  cursor: '<path d="M6 3.5v15l4-3.8 2.6 5.8 2.4-1.1-2.6-5.7H18z"/>',
  hand: '<path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V12m0-6.5V5a1.5 1.5 0 0 1 3 0v7m0-5.5a1.5 1.5 0 0 1 3 0V13m0-4a1.5 1.5 0 0 1 3 0v5.5c0 3.6-2.6 6.5-6.5 6.5-2.8 0-4.3-1.3-5.6-3.3L5 14.7c-.8-1.3.9-2.7 2-1.6L8 14"/>',
  text: '<path d="M4 6h16M12 6v13M8 19h8M4 6v3M20 6v3"/>',
  footer: '<rect x="5" y="3.5" width="14" height="17" rx="1.5"/><path d="M8 16h8"/>',
  numbers: '<rect x="5" y="3.5" width="14" height="17" rx="1.5"/><path d="M11 14.5l1.5-1v4"/>',
  note: '<path d="M4.5 5.5h15a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H11l-4.5 3.5v-3.5h-2a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z"/>',
  highlight: '<path d="m14.5 4.5 5 5-7.5 7.5H7v-5z"/><path d="M7 12l5 5M4 20.5h16"/>',
  underline: '<path d="M7 4.5V11a5 5 0 0 0 10 0V4.5M5 20h14"/>',
  strike: '<path d="M16.5 7.5C16 5.8 14.3 5 12.2 5 9.6 5 8 6.3 8 8.2c0 1.3.7 2.2 2.2 2.8M4.5 12h15M15.6 14c.6.6.9 1.3.9 2.1 0 2-1.8 3.4-4.5 3.4-2.4 0-4.1-1-4.6-2.8"/>',
  draw: '<path d="M4 20c2-.4 3-1.6 3.6-3.4L16.5 7.7a2.1 2.1 0 0 0-3-3L4.6 13.6C2.8 15.4 4 18 4 20z"/><path d="M12.5 5.7l5.8 5.8"/>',
  trash: '<path d="M5 7h14M10 4h4M7 7l.8 12a1 1 0 0 0 1 1h6.4a1 1 0 0 0 1-1L17 7M10 11v6M14 11v6"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="1.5"/><path d="M15.5 8.5V5.5a1 1 0 0 0-1-1h-9a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h3"/>',
  pages: '<rect x="4.5" y="3.5" width="6" height="8" rx="1"/><rect x="13.5" y="3.5" width="6" height="8" rx="1"/><rect x="4.5" y="13.5" width="6" height="7" rx="1"/><rect x="13.5" y="13.5" width="6" height="7" rx="1"/>',
  bookmark: '<path d="M6.5 4h11v16.5L12 16.5l-5.5 4z"/>',
  comments: '<path d="M4 5h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H9l-3.5 3v-3H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/><path d="M17 9h3a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-1v3l-3.5-3H11a1 1 0 0 1-1-1v-1"/>',
  clip: '<path d="m19 11.5-6.9 6.9a4.4 4.4 0 0 1-6.2-6.2l7.3-7.3a2.9 2.9 0 0 1 4.1 4.1l-7.2 7.2a1.5 1.5 0 0 1-2.1-2.1l6.6-6.6"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r=".9" fill="currentColor" stroke="none"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  monitor: '<rect x="3" y="4.5" width="18" height="12" rx="1.5"/><path d="M9 20h6M12 16.5V20"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="1.5"/><path d="M6 9.5h1M9.5 9.5h1M13 9.5h1M16.5 9.5h1M6 12.5h1M9.5 12.5h1M13 12.5h1M16.5 12.5h1M8 15.5h8"/>',
  folder: '<path d="M3.5 6.5a1 1 0 0 1 1-1h4.8l2 2h8.2a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/>',
  file: '<path d="M6 3.5h8l4.5 4.5v12a.5.5 0 0 1-.5.5H6a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5z"/><path d="M13.5 3.5V8.5h5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  form: '<rect x="3.5" y="5" width="17" height="5" rx="1"/><rect x="3.5" y="14" width="17" height="5" rx="1"/><path d="M6.5 7.5h4M6.5 16.5h2"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.7"/><circle cx="12" cy="16.8" r=".9" fill="currentColor" stroke="none"/>',
  undo: '<path d="M8.5 8.5H15a4.5 4.5 0 0 1 0 9H9"/><path d="M11.5 5 8 8.5l3.5 3.5"/>',
  redo: '<path d="M15.5 8.5H9a4.5 4.5 0 0 0 0 9h6"/><path d="M12.5 5 16 8.5 12.5 12"/>',
  upload: '<path d="M12 16V5m-4.5 4.5L12 5l4.5 4.5"/><path d="M5 19h14"/>',
  fitWidth: '<rect x="3.5" y="5" width="17" height="14" rx="1.5"/><path d="M7 12h10M9 10l-2 2 2 2M15 10l2 2-2 2"/>',
  fitPage: '<rect x="6" y="3.5" width="12" height="17" rx="1.5"/><path d="M12 7v10M10 9l2-2 2 2M10 15l2 2 2-2"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="1.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  book: '<path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v13"/>',
  layout: '<rect x="4" y="3.5" width="7" height="9" rx="1"/><rect x="13" y="3.5" width="7" height="9" rx="1"/><path d="M4 16h16M4 19.5h16"/>',
  scroll: '<rect x="6.5" y="3" width="11" height="7.5" rx="1"/><rect x="6.5" y="13.5" width="11" height="7.5" rx="1"/>',
  single: '<rect x="6" y="3.5" width="12" height="17" rx="1.5"/>',
  pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  reset: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9"/><path d="M4.5 4.5V9H9"/>',
  user: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c.8-3.6 3.8-5.5 7.5-5.5s6.7 1.9 7.5 5.5"/>',
  star: '<path d="m12 4 2.4 5 5.4.6-4 3.7 1.1 5.4L12 16l-4.9 2.7 1.1-5.4-4-3.7 5.4-.6z"/>',
};

export function icon(name, cls = "") {
  const body = P[name];
  if (!body) throw new Error(`icono desconocido: ${name}`);
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="${cls}">${body}</svg>`;
}

// Logotipo propio de Folio: hoja con esquina doblada y una "F" estilizada.
export function logo(size = 28) {
  return `<svg style="width:${size / 16}rem;height:${size / 16}rem" viewBox="0 0 32 32" aria-hidden="true">
    <defs><linearGradient id="flg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2b6ff2"/><stop offset="1" stop-color="#6a3df0"/></linearGradient></defs>
    <rect x="1" y="1" width="30" height="30" rx="7" fill="url(#flg)"/>
    <path d="M10 7.5h8.5l4.5 4.5v12.5H10z" fill="#fff" opacity=".96"/>
    <path d="M18.5 7.5V12H23" fill="#c9d6ff"/>
    <path d="M13.2 13h6.3M13.2 16.4h4.6M13.2 13v8.5" stroke="#3b5cf0" stroke-width="2" stroke-linecap="round" fill="none"/>
  </svg>`;
}
