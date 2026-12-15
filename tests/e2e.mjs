// Prueba de extremo a extremo con Chrome real (playwright-core + Chrome instalado).
// Uso: npm start (en otra terminal) y después: npm test
// Verifica navegación, zoom, búsqueda, anotaciones, formularios, guardado, reapertura,
// arrastrar y soltar, marcadores, impresión y propiedades.
import { chromium } from "playwright-core";
import { readFile, mkdir, copyFile, rm } from "node:fs/promises";
import { PDFDocument, PDFName, PDFDict } from "pdf-lib";
import { fileURLToPath } from "node:url";

const BASE = process.env.BASE || "http://localhost:5178/";
const OUT = new URL("./output/", import.meta.url);
await mkdir(OUT, { recursive: true });
const shots = process.env.SHOTS;

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? "✔" : "✘"} ${msg}`); if (!cond) failures++; };

const browser = await chromium.launch({ channel: process.env.CHANNEL || "chrome", headless: !process.env.HEADED });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

const T = (fn, arg) => page.evaluate(fn, arg);
const activeTab = () => T(() => { const t = folio.app.active; return t && { page: t.page, n: t.numPages, scale: t.scale, annots: t.annots.map((a) => ({ type: a.type, page: a.page, contents: a.contents })), dirty: t.dirty }; });
const snap = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

async function openViaUrl(rel) {
  await page.goto(`${BASE}?file=${encodeURIComponent(rel)}`);
  await page.waitForFunction(() => folio.app.active?.viewer?.pagesCount > 0 && document.querySelector(".page .textLayer, .page canvas"));
  await page.waitForTimeout(600);
}

async function dragOverSpan(pageNo, spanIndex) {
  const span = page.locator(`.page[data-page-number="${pageNo}"] .textLayer > span:not(.markedContent)`).nth(spanIndex);
  const box = await span.boundingBox();
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2, { steps: 5 });
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(150);
}

async function saveDownload(name) {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Control+s")]);
  const path = new URL(name, OUT);
  await dl.saveAs(fileURLToPath(path));
  return path;
}

async function annotSubtypes(path) {
  const doc = await PDFDocument.load(await readFile(path));
  const out = [];
  doc.getPages().forEach((p, i) => {
    const arr = p.node.Annots();
    if (!arr) return;
    for (let k = 0; k < arr.size(); k++) {
      const d = doc.context.lookup(arr.get(k));
      if (d instanceof PDFDict && d.get(PDFName.of("FolioData"))) out.push(`${i + 1}:${d.get(PDFName.of("Subtype")).decodeText?.() ?? d.get(PDFName.of("Subtype")).toString()}`);
    }
  });
  return out;
}

/* ============ 1. Documento de varias páginas ============ */
console.log("\n— Documento de 12 páginas (informe.pdf)");
await openViaUrl("tests/fixtures/informe.pdf");
let s = await activeTab();
ok(s.n === 12 && s.page === 1, `abre con 12 páginas y en la página 1 (${s.n}, ${s.page})`);
await snap("01-open");

await page.click("#btnNext");
await page.waitForTimeout(300);
ok((await activeTab()).page === 2, "botón Siguiente lleva a la página 2");
await page.fill("#pageInput", "7");
await page.press("#pageInput", "Enter");
await page.waitForTimeout(400);
ok((await activeTab()).page === 7, "escribir 7 en el cuadro de página navega a la 7");
ok(await page.inputValue("#pageInput") === "7", "el cuadro de página muestra 7");
await page.keyboard.press("End");
await page.waitForTimeout(300);
ok((await activeTab()).page === 12, "tecla Fin va a la última página");
await page.keyboard.press("Home");
await page.waitForTimeout(300);
ok((await activeTab()).page === 1, "tecla Inicio vuelve a la primera");

const z0 = (await activeTab()).scale;
await page.click("#btnZoomIn");
await page.waitForTimeout(200);
const z1 = (await activeTab()).scale;
ok(z1 > z0, `Ampliar aumenta el zoom (${z0.toFixed(2)} → ${z1.toFixed(2)})`);
ok((await page.textContent("#zoomLabel")).includes(String(Math.round(z1 * 100))), "la etiqueta de zoom se actualiza");
await page.keyboard.press("Control+0");
await page.waitForTimeout(200);
ok(await T(() => folio.app.active.viewer.currentScaleValue) === "page-fit", "Ctrl+0 ajusta la página completa");
await page.keyboard.press("Control+2");
await page.waitForTimeout(300);
ok(await T(() => folio.app.active.viewer.currentScaleValue) === "page-width", "Ctrl+2 ajusta al ancho");
await page.keyboard.press("Control+Shift+Equal");
await page.waitForTimeout(300);
ok(await T(() => folio.app.active.rotation) === 90, "Ctrl+Mayús+= gira la vista 90°");
await page.keyboard.press("Control+Shift+Minus");
await page.waitForTimeout(300);
ok(await T(() => folio.app.active.rotation) === 0, "Ctrl+Mayús+- la devuelve a 0°");

// Búsqueda
await page.keyboard.press("Control+f");
await page.fill("#findInput", "ornitorrinco");
await page.waitForFunction(() => /de 12/.test(document.querySelector("#findCount").textContent), null, { timeout: 8000 });
ok(true, `búsqueda: ${await page.textContent("#findCount")}`);
await page.waitForSelector(".textLayer .highlight.selected");
ok(await page.locator(".textLayer .highlight").count() > 0, "las coincidencias se resaltan en la página");
await page.press("#findInput", "Enter");
await page.waitForTimeout(500);
ok((await page.textContent("#findCount")).startsWith("2 de"), "Intro salta al siguiente resultado (2 de 12)");
ok((await activeTab()).page === 2, "el visor navega a la página del resultado");
await snap("02-search");
await page.press("#findInput", "Escape");
await page.fill("#pageInput", "1"); await page.press("#pageInput", "Enter");
await page.waitForTimeout(500);

// Copiar texto seleccionado
await dragOverSpan(1, 2);
const selected = await T(() => getSelection().toString());
ok(selected.length > 5, `se puede seleccionar texto («${selected.slice(0, 30)}…»)`);
ok(await page.locator('[aria-label="Acciones de texto"]').isVisible(), "aparece el menú contextual de selección");
// Subrayar desde el menú de selección
await page.click('[aria-label="Acciones de texto"] [data-t="underline"]');
await page.waitForTimeout(200);

// Resaltar con la herramienta
await page.keyboard.press("u");
await dragOverSpan(1, 4);
// Tachar
await T(() => folio.actions.setTool("strikeout"));
await dragOverSpan(1, 6);
// Nota
await T(() => folio.actions.setTool("note"));
const p1 = await page.locator('.page[data-page-number="1"]').boundingBox();
await page.mouse.click(p1.x + p1.width - 80, p1.y + 60);
await page.waitForSelector("#rightBody textarea");
await page.keyboard.type("Revisar este capítulo con el equipo");
await page.keyboard.press("Tab");
// Dibujo
await T(() => folio.actions.setTool("draw"));
const dy = Math.max(p1.y, 0) + 420;
await page.mouse.move(p1.x + 100, dy);
await page.mouse.down();
for (let i = 0; i <= 20; i++) await page.mouse.move(p1.x + 100 + i * 12, dy + Math.sin(i / 3) * 30);
await page.mouse.up();
await T(() => folio.actions.setTool("select"));
await page.waitForTimeout(300);
s = await activeTab();
const types = s.annots.map((a) => a.type).sort().join(",");
ok(types === "highlight,ink,note,strikeout,underline", `se crearon las 5 anotaciones (${types})`);
ok(s.annots.find((a) => a.type === "note")?.contents === "Revisar este capítulo con el equipo", "la nota guarda su texto");
ok(await page.locator('.page[data-page-number="1"] .folio-layer path').count() >= 4, "las anotaciones se dibujan en la página");
ok(s.dirty, "el documento queda marcado con cambios sin guardar");
await snap("03-annotations");

// Deshacer / rehacer
await page.keyboard.press("Control+z");
ok((await activeTab()).annots.length === 4, "Ctrl+Z deshace el último dibujo");
await page.keyboard.press("Control+Shift+z");
ok((await activeTab()).annots.length === 5, "Ctrl+Mayús+Z lo rehace");

// Selección y borrado
await page.locator('.page[data-page-number="1"] .folio-layer g path.shape').first().click({ force: true });
ok(await page.locator('[aria-label="Anotación seleccionada"]').isVisible(), "al hacer clic en una anotación aparece su barra (color / eliminar)");
await page.keyboard.press("Escape");

// Marcadores
await T(() => folio.actions.showPanel("bookmarks"));
await page.waitForSelector("#rightBody .bm-row");
ok(await page.locator("#rightBody .bm-row").count() === 12, "el panel de marcadores lista 12 capítulos");
await page.locator("#rightBody .bm-row").nth(4).click();
await page.waitForTimeout(500);
ok((await activeTab()).page === 5, "clic en «Capítulo 5» navega a la página 5");
await T(() => folio.actions.showPanel("thumbs"));
await page.waitForSelector("#rightBody .thumb canvas");
await page.locator('#rightBody .thumb[data-page="3"]').click();
await page.waitForTimeout(400);
ok((await activeTab()).page === 3, "clic en la miniatura 3 navega a la página 3");

// Guardar y verificar el PDF descargado
const saved1 = await saveDownload("informe-anotado.pdf");
const subtypes = await annotSubtypes(saved1);
ok(subtypes.length === 5 && ["Highlight", "Underline", "StrikeOut", "Ink", "Text"].every((t) => subtypes.some((x) => x.endsWith(t))),
  `el PDF descargado contiene anotaciones estándar (${subtypes.join(", ")})`);
ok(!(await activeTab()).dirty, "tras guardar ya no hay cambios pendientes");

// Impresión (se intercepta window.print)
await T(() => { window.__printed = 0; window.print = () => { window.__printed = document.querySelectorAll("#printRoot img").length; }; });
await page.keyboard.press("Control+p");
await page.waitForFunction(() => window.__printed > 0, null, { timeout: 30000 });
ok(await T(() => window.__printed) === 12, "imprimir genera las 12 páginas para el diálogo del sistema");

// Propiedades
await page.keyboard.press("Control+d");
await page.waitForSelector('[role="dialog"]');
const propsText = await page.textContent('[role="dialog"]');
ok(propsText.includes("Informe de prueba de Folio") && propsText.includes("Equipo Folio"), "Propiedades muestra título y autor");
await snap("04-properties");
await page.keyboard.press("Escape");

/* ============ 2. Reabrir el PDF guardado (arrastrar y soltar) ============ */
console.log("\n— Reabrir el PDF guardado mediante arrastrar y soltar");
await copyFile(saved1, new URL("../fixtures/_tmp-reopen.pdf", OUT));
await page.goto(BASE);
await page.waitForTimeout(400);
const bytes = [...(await readFile(saved1))];
await T(async (arr) => {
  const dt = new DataTransfer();
  dt.items.add(new File([new Uint8Array(arr)], "informe-anotado.pdf", { type: "application/pdf" }));
  for (const type of ["dragenter", "dragover", "drop"]) window.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
}, bytes);
await page.waitForFunction(() => folio.app.active?.viewer?.pagesCount > 0);
await page.waitForTimeout(800);
s = await activeTab();
ok(s.annots.length === 5, `al reabrir, las 5 anotaciones siguen ahí y son editables (${s.annots.map((a) => a.type).join(", ")})`);
ok(s.annots.find((a) => a.type === "note")?.contents === "Revisar este capítulo con el equipo", "el texto de la nota se conserva");
ok(await page.locator('.page[data-page-number="1"] .folio-layer path').count() >= 4, "las anotaciones reabiertas se dibujan");
await T(() => folio.actions.showPanel("comments"));
ok(await page.locator("#rightBody [data-id]").count() === 5, "el panel Comentarios lista las 5 anotaciones");
await snap("05-reopened");
// Borrar una y guardar de nuevo: no debe duplicar
await T(() => { const t = folio.app.active; t.removeAnnot(t.annots.find((a) => a.type === "strikeout").id); });
const saved2 = await saveDownload("informe-reguardado.pdf");
const sub2 = await annotSubtypes(saved2);
ok(sub2.length === 4 && !sub2.some((x) => x.endsWith("StrikeOut")), `re-guardar no duplica y aplica el borrado (${sub2.join(", ")})`);

/* ============ 3. Formulario propio ============ */
console.log("\n— Formulario AcroForm (formulario.pdf)");
await openViaUrl("tests/fixtures/formulario.pdf");
await page.waitForSelector(".annotationLayer input");
await page.fill('.annotationLayer input[name="nombre"]', "María José Pérez");
await page.fill('.annotationLayer input[name="correo"]', "maria@example.com");
await page.selectOption('.annotationLayer select[name="pais"]', "México");
await page.check('.annotationLayer input[type="checkbox"][name="acepto"]');
await page.locator('.annotationLayer input[type="radio"][name="plan"]').nth(1).check();
await page.fill('.annotationLayer textarea[name="comentarios"]', "Línea uno\nLínea dos");
await page.locator("#viewerHost").click({ position: { x: 5, y: 5 } });
await page.waitForTimeout(200);
ok((await activeTab()).dirty, "rellenar campos marca el documento como modificado");
await snap("06-form");
const savedForm = await saveDownload("formulario-relleno.pdf");
{
  const doc = await PDFDocument.load(await readFile(savedForm));
  const f = doc.getForm();
  ok(f.getTextField("nombre").getText() === "María José Pérez", "PDF guardado: nombre correcto");
  ok(f.getTextField("correo").getText() === "maria@example.com", "PDF guardado: correo correcto");
  ok(f.getDropdown("pais").getSelected()[0] === "México", "PDF guardado: país = México");
  ok(f.getCheckBox("acepto").isChecked(), "PDF guardado: casilla marcada");
  ok(f.getRadioGroup("plan").getSelected() === "pro", "PDF guardado: plan = pro");
  ok(f.getTextField("comentarios").getText() === "Línea uno\nLínea dos", "PDF guardado: texto multilínea");
}
await copyFile(savedForm, new URL("../fixtures/_tmp-form.pdf", OUT));
await openViaUrl("tests/fixtures/_tmp-form.pdf");
await page.waitForSelector('.annotationLayer input[name="nombre"]');
ok(await page.inputValue('.annotationLayer input[name="nombre"]') === "María José Pérez", "al reabrir, el campo nombre conserva el valor");
ok(await page.isChecked('.annotationLayer input[type="checkbox"][name="acepto"]'), "al reabrir, la casilla sigue marcada");

/* ============ 4. Documentos reales ============ */
console.log("\n— Formulario real del IRS (W-9)");
await openViaUrl("tests/fixtures/real/w9.pdf");
await page.waitForSelector(".annotationLayer input[type=text]");
const firstText = page.locator(".annotationLayer input[type=text]").first();
const fieldName = await firstText.getAttribute("name");
await firstText.fill("ACME Ejemplo S.A.");
await page.keyboard.press("Tab");
await T(() => folio.actions.openFillPanel());
await page.waitForSelector("#toolsDetail [data-id]");
ok(await page.locator("#toolsDetail [data-id]").count() > 10, `el panel Rellenar formulario lista los campos (${await page.locator("#toolsDetail [data-id]").count()})`);
const savedW9 = await saveDownload("w9-relleno.pdf");
{
  const doc = await PDFDocument.load(await readFile(savedW9), { ignoreEncryption: true });
  const val = doc.getForm().getFields().find((f) => f.getName().endsWith(fieldName) || f.getName().split(".").pop() === fieldName.split(".").pop())?.getText?.();
  ok(val === "ACME Ejemplo S.A.", `W-9 guardado conserva el valor del campo (${fieldName} = ${val})`);
}
await snap("07-w9");

console.log("\n— Artículo científico real (arXiv, 15 páginas)");
await openViaUrl("tests/fixtures/real/paper.pdf");
s = await activeTab();
ok(s.n === 15, `abre el artículo (${s.n} páginas)`);
await page.keyboard.press("Control+f");
await page.fill("#findInput", "attention");
await page.waitForFunction(() => /\d+ de \d+/.test(document.querySelector("#findCount").textContent), null, { timeout: 15000 });
await page.waitForTimeout(1500);
ok(true, `búsqueda «attention»: ${await page.textContent("#findCount")}`);
await T(() => folio.actions.showPanel("bookmarks"));
await page.waitForSelector("#rightBody .bm-row, #rightBody .text-center");
ok(true, `marcadores del artículo: ${await page.locator("#rightBody .bm-row").count()}`);
await snap("08-paper");

/* ============ 5. Pestañas, tema y móvil ============ */
console.log("\n— Pestañas, tema y diseño adaptable");
await page.goto(BASE);
await page.waitForTimeout(500);
ok(await page.locator("#recentList [data-id]").count() >= 3, `la pantalla de inicio muestra recientes (${await page.locator("#recentList [data-id]").count()})`);
await page.locator("#recentList [data-id]").first().click();
await page.waitForFunction(() => folio.app.active?.viewer?.pagesCount > 0);
await page.click("#tabHome");
await page.locator("#recentList [data-id]").nth(1).click();
await page.waitForFunction(() => folio.app.tabs.length === 2 && folio.app.active?.viewer?.pagesCount > 0);
ok(await page.locator("#docTabs .doctab[data-id]").count() === 2, "dos documentos abiertos en pestañas");
await page.locator("#docTabs .doctab[data-id]").first().click();
ok(await T(() => folio.app.active === folio.app.tabs[0]), "cambiar de pestaña activa el documento correcto");
await page.click("#btnTheme");
ok(await T(() => document.documentElement.classList.contains("dark")), "el botón de tema activa el modo oscuro");
await page.waitForTimeout(300);
await snap("09-dark");
await page.click("#btnTheme");
await page.keyboard.press("Alt+KeyW");
await page.waitForTimeout(200);
ok(await T(() => folio.app.tabs.length) === 1, "Alt+W cierra la pestaña activa");
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(500);
await snap("10-mobile");
ok(await page.locator("#quickTools").isVisible() && await page.locator("#pageNav").isVisible(), "en móvil siguen visibles las herramientas y la navegación");
const overflow = await T(() => document.documentElement.scrollWidth > innerWidth + 1);
ok(!overflow, "sin desplazamiento horizontal de la página en móvil");

ok(errors.length === 0, `sin errores en la consola${errors.length ? ": " + errors.join(" | ") : ""}`);
await browser.close();
for (const f of ["_tmp-reopen.pdf", "_tmp-form.pdf"]) await rm(new URL(`./fixtures/${f}`, import.meta.url), { force: true });
console.log(failures ? `\n${failures} comprobaciones fallaron` : "\nTodas las comprobaciones pasaron");
process.exit(failures ? 1 : 0);
