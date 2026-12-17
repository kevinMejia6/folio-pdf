// Un documento abierto = una pestaña. Encapsula PDF.js (visor, enlaces, búsqueda,
// formularios) y el modelo de anotaciones propio con deshacer/rehacer.
import { pdfjsLib, viewerLib, DOC_OPTIONS } from "./pdfjs.js";
import { extractFolioAnnots, writeAnnots } from "./annotations-io.js";
import { Emitter, ZOOM_STEPS } from "./state.js";

const { EventBus, PDFLinkService, PDFFindController, PDFViewer, LinkTarget, ScrollMode, SpreadMode } = viewerLib;
const { AnnotationMode, AnnotationEditorType, PasswordResponses } = pdfjsLib;

export class PasswordCancelled extends Error {}

export class DocumentTab {
  constructor({ name, bytes, handle = null, recentId = null, serverFile = null, serverMtime = null }) {
    this.id = crypto.randomUUID();
    this.name = name;
    this.origBytes = bytes;
    this.fileSize = bytes.byteLength;
    this.handle = handle;          // FileSystemFileHandle (si el navegador lo permite)
    this.recentId = recentId;
    this.serverFile = serverFile;  // Nombre del PDF en /app/storage cuando viene o se guardó en servidor
    this.serverMtime = serverMtime;
    this.annots = [];
    this.undoStack = [];
    this.redoStack = [];
    this.annotsDirty = false;
    this.formsDirty = false;
    this.events = new Emitter();
    this.selectedAnnot = null;
  }

  get dirty() { return this.annotsDirty || this.formsDirty; }
  get numPages() { return this.pdf?.numPages || 0; }
  get page() { return this.viewer?.currentPageNumber || 1; }
  get scale() { return this.viewer?.currentScale || 1; }
  get rotation() { return this.viewer?.pagesRotation || 0; }

  /** askPassword(retry:boolean) => Promise<string|null> */
  async load(askPassword) {
    const { bytes: base, annots } = await extractFolioAnnots(this.origBytes);
    this.baseBytes = base;
    this.annots = annots;
    const task = pdfjsLib.getDocument({ ...DOC_OPTIONS, data: base.slice() });
    let cancelled = false;
    task.onPassword = async (update, reason) => {
      const pw = await askPassword(reason === PasswordResponses.INCORRECT_PASSWORD);
      if (pw == null) { cancelled = true; task.destroy(); } else update(pw);
    };
    try {
      this.pdf = await task.promise;
    } catch (e) {
      if (cancelled) throw new PasswordCancelled();
      throw e;
    }
    this.#watchForms();
    return this;
  }

  #watchForms() {
    this.pdf.annotationStorage.onSetModified = () => { this.formsDirty = true; this.events.emit("dirty"); };
    // PDF.js limpia su indicador al serializar, también en exportaciones que no guardan la pestaña.
  }

  /** Crea el visor dentro de `host`. */
  mount(host) {
    const container = document.createElement("div");
    container.className = "viewer-container";
    container.tabIndex = 0;
    container.innerHTML = '<div class="pdfViewer"></div>';
    host.append(container);
    this.container = container;

    const eventBus = new EventBus();
    const linkService = new PDFLinkService({
      eventBus, externalLinkTarget: LinkTarget.BLANK, externalLinkRel: "noopener noreferrer nofollow",
    });
    const findController = new PDFFindController({ eventBus, linkService, updateMatchesCountOnProgress: true });
    const viewer = new PDFViewer({
      container, viewer: container.firstElementChild, eventBus, linkService, findController,
      textLayerMode: 1,
      annotationMode: AnnotationMode.ENABLE_FORMS,
      annotationEditorMode: AnnotationEditorType.DISABLE,
      imageResourcesPath: new URL("../../vendor/pdfjs/images/", import.meta.url).href,
      removePageBorders: false,
      maxCanvasPixels: 2 ** 25,
    });
    linkService.setViewer(viewer);
    Object.assign(this, { eventBus, linkService, findController, viewer });

    eventBus.on("pagesinit", () => {
      const view = this.pendingView;
      this.pendingView = null;
      if (view) {
        viewer.pagesRotation = view.rotation;
        viewer.currentScaleValue = view.scale;
        viewer.currentPageNumber = view.page;
      } else viewer.currentScaleValue = "auto";
      this.events.emit("ready");
    });
    eventBus.on("pagechanging", (e) => this.events.emit("page", e.pageNumber));
    eventBus.on("scalechanging", (e) => this.events.emit("scale", e));
    eventBus.on("rotationchanging", () => this.events.emit("rotation"));
    viewer.setDocument(this.pdf);
    linkService.setDocument(this.pdf, null);
  }

  show() { this.container.hidden = false; }
  hide() { this.container.hidden = true; }

  /* ---------- navegación ---------- */
  goToPage(n) {
    n = Math.max(1, Math.min(this.numPages, Math.round(n)));
    if (n) this.viewer.currentPageNumber = n;
  }
  nextPage() { this.viewer.nextPage(); }
  prevPage() { this.viewer.previousPage(); }
  setScale(v) { this.viewer.currentScaleValue = String(v); }
  zoomBy(dir) {
    const cur = this.scale;
    const next = dir > 0 ? ZOOM_STEPS.find((s) => s > cur + 0.001) : [...ZOOM_STEPS].reverse().find((s) => s < cur - 0.001);
    if (next) this.viewer.currentScale = next;
  }
  rotate(delta) { this.viewer.pagesRotation = (this.rotation + delta + 360) % 360; }
  setSpread(mode) { this.viewer.spreadMode = mode; }
  setScroll(mode) { this.viewer.scrollMode = mode; }
  get layout() {
    const v = this.viewer;
    if (v.scrollMode === ScrollMode.PAGE) return "single";
    return v.spreadMode === SpreadMode.ODD ? "two" : "continuous";
  }
  setLayout(kind) {
    const v = this.viewer;
    if (kind === "single") { v.spreadMode = SpreadMode.NONE; v.scrollMode = ScrollMode.PAGE; }
    else if (kind === "two") { v.scrollMode = ScrollMode.VERTICAL; v.spreadMode = SpreadMode.ODD; }
    else { v.scrollMode = ScrollMode.VERTICAL; v.spreadMode = SpreadMode.NONE; }
    this.events.emit("layout");
  }

  async enterFullscreen() {
    const v = this.viewer;
    this._prevView = { scale: v.currentScaleValue, scroll: v.scrollMode, spread: v.spreadMode, page: this.page };
    await this.container.requestFullscreen?.() ?? this.container.webkitRequestFullscreen?.();
    const onChange = () => {
      const isFs = (document.fullscreenElement || document.webkitFullscreenElement) === this.container;
      if (isFs) {
        v.scrollMode = ScrollMode.PAGE; v.spreadMode = SpreadMode.NONE;
        requestAnimationFrame(() => { v.currentScaleValue = "page-fit"; this.goToPage(this._prevView.page); });
      } else {
        document.removeEventListener("fullscreenchange", onChange);
        document.removeEventListener("webkitfullscreenchange", onChange);
        const p = this.page;
        v.scrollMode = this._prevView.scroll; v.spreadMode = this._prevView.spread;
        v.currentScaleValue = this._prevView.scale;
        this.goToPage(p);
      }
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    onChange();
  }

  /* ---------- anotaciones (modelo + deshacer) ---------- */
  #commit(op) {
    this.undoStack.push(op);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack.length = 0;
    this.annotsDirty = true;
    this.events.emit("annots", op);
    this.events.emit("dirty");
  }
  getAnnot(id) { return this.annots.find((a) => a.id === id); }
  addAnnot(a) {
    const now = new Date().toISOString();
    a = { id: crypto.randomUUID(), contents: "", opacity: 1, created: now, modified: now, ...a };
    this.annots.push(a);
    this.#commit({ kind: "add", annot: structuredClone(a) });
    return a;
  }
  removeAnnot(id) {
    const i = this.annots.findIndex((a) => a.id === id);
    if (i < 0) return;
    const [a] = this.annots.splice(i, 1);
    if (this.selectedAnnot === id) this.selectedAnnot = null;
    this.#commit({ kind: "remove", annot: structuredClone(a), index: i });
  }
  updateAnnot(id, patch) {
    const a = this.getAnnot(id);
    if (!a) return;
    const before = structuredClone(a);
    Object.assign(a, patch, { modified: new Date().toISOString() });
    this.#commit({ kind: "update", before, after: structuredClone(a) });
  }
  setFooters(footers) { this.setPageSet("footer", footers); }
  /** Sustituye de una vez todas las anotaciones de un tipo que abarca varias páginas (pie, numeración). */
  setPageSet(type, items) {
    const before = this.annots.filter((a) => a.type === type);
    const now = new Date().toISOString();
    const after = items.map((item) => ({
      ...item, type, id: crypto.randomUUID(), opacity: 1, created: now, modified: now,
    }));
    if (!before.length && !after.length) return;
    this.#usePageSet(type, after);
    this.#commit({ kind: "pageset", type, before: structuredClone(before), after: structuredClone(after) });
  }
  #usePageSet(type, items) {
    if (this.getAnnot(this.selectedAnnot)?.type === type) this.selectedAnnot = null;
    this.annots = [...this.annots.filter((a) => a.type !== type), ...items];
  }
  #apply(op, reverse) {
    const { kind } = op;
    if (kind === "pageset") this.#usePageSet(op.type, structuredClone(reverse ? op.before : op.after));
    else if ((kind === "add" && reverse) || (kind === "remove" && !reverse)) {
      const i = this.annots.findIndex((a) => a.id === op.annot.id);
      if (i >= 0) this.annots.splice(i, 1);
      if (this.selectedAnnot === op.annot.id) this.selectedAnnot = null;
    } else if (kind === "add" || kind === "remove") {
      this.annots.splice(op.index ?? this.annots.length, 0, structuredClone(op.annot));
    } else {
      const a = this.getAnnot(op.before.id);
      if (a) Object.assign(a, structuredClone(reverse ? op.before : op.after));
    }
    this.annotsDirty = true;
    this.events.emit("annots", op);
    this.events.emit("dirty");
  }
  async editableBytes() {
    return this.formsDirty || this.pdf.annotationStorage.size > 0 ? this.pdf.saveDocument() : this.baseBytes;
  }

  async replaceContent(before, after) {
    await this.#useContent(after);
    this.#commit({ kind: "content", beforeBytes: before, afterBytes: after });
  }

  async replacePages(before, after, { page, keepFormIds }) {
    const { bytes, annots } = await extractFolioAnnots(after);
    const beforeAnnots = structuredClone(this.annots);
    const afterAnnots = structuredClone(annots);
    await this.#useContent(bytes, { page, annots, keepFormIds });
    this.#commit({ kind: "content", beforeBytes: before, afterBytes: bytes, beforeAnnots, afterAnnots, keepFormIds });
  }

  async #useContent(bytes, { page = this.page, annots, keepFormIds = true } = {}) {
    const task = pdfjsLib.getDocument({ ...DOC_OPTIONS, data: bytes.slice() });
    let pdf;
    try { pdf = await task.promise; }
    catch (error) { await task.destroy(); throw error; }
    if (!this.container?.isConnected) { await pdf.destroy(); throw new Error("La pestaña se cerró."); }
    const old = this.pdf;
    this.pendingView = { page: Math.min(page, pdf.numPages), scale: this.viewer.currentScaleValue || "auto", rotation: this.rotation };
    this.pdf = pdf;
    this.baseBytes = bytes;
    this.#watchForms();
    // Los identificadores de campos se mantienen al reescribir contenido de página.
    if (keepFormIds) {
      for (const [key, value] of Object.entries(old.annotationStorage.getAll() || {})) {
        pdf.annotationStorage.setValue(key, value);
      }
    }
    if (annots) this.annots = annots;
    this.selectedAnnot = null;
    this.viewer.setDocument(pdf);
    this.linkService.setDocument(pdf, null);
    this.events.emit("content");
    void old.destroy().catch(console.warn);
  }

  #travel(reverse) {
    if (this.changingContent) return false;
    const source = reverse ? this.undoStack : this.redoStack;
    const target = reverse ? this.redoStack : this.undoStack;
    const op = source.at(-1);
    if (!op) return false;
    if (op.kind !== "content") {
      source.pop();
      this.#apply(op, reverse);
      target.push(op);
      return true;
    }
    this.changingContent = true;
    return this.#useContent(reverse ? op.beforeBytes : op.afterBytes, {
      annots: structuredClone(reverse ? op.beforeAnnots : op.afterAnnots),
      keepFormIds: op.keepFormIds,
    }).then(() => {
      source.pop();
      target.push(op);
      this.annotsDirty = true;
      this.events.emit("annots", op);
      this.events.emit("dirty");
      return true;
    }).catch((error) => {
      this.events.emit("content-error", error);
      return false;
    }).finally(() => { this.changingContent = false; });
  }

  undo() { return this.#travel(true); }
  redo() { return this.#travel(false); }

  /* ---------- guardado ---------- */
  /** Devuelve los bytes del PDF con formularios y anotaciones incorporados. */
  async buildBytes(base) {
    let bytes = base ?? await this.editableBytes();
    if (this.annots.length) {
      try { bytes = await writeAnnots(bytes, this.annots); }
      catch (e) {
        const err = new Error("No se pudieron escribir las anotaciones en este PDF (posiblemente está cifrado).");
        err.cause = e; throw err;
      }
    }
    return bytes;
  }
  markSaved(bytes) {
    this.annotsDirty = false;
    this.formsDirty = false;
    this.pdf.annotationStorage.resetModified();
    this.fileSize = bytes.byteLength;
    this.events.emit("dirty");
  }

  destroy() {
    try { this.viewer?.setDocument(null); this.linkService?.setDocument(null); } catch { /* ignore */ }
    this.pdf?.destroy();
    this.container?.remove();
  }
}
