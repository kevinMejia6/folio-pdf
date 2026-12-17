// Pruebas de API, seguridad (Linux + Windows/Samba) y flujo E2E del almacenamiento en servidor.
import { chromium } from "playwright-core";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFolioServer } from "../server.js";

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? "✔" : "✘"} ${msg}`);
  if (!cond) failures++;
};

async function startServer(options) {
  const server = createFolioServer(options);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}` };
}

async function stopServer(server) {
  await new Promise((resolve) => server.close(resolve));
}

const samplePdf = await readFile(new URL("./fixtures/informe.pdf", import.meta.url));
const storageDir = await mkdtemp(join(tmpdir(), "folio-storage-test-"));
const { server, base } = await startServer({ storageDir });

try {
  console.log("\n— API de almacenamiento y seguridad (Linux + Windows/Samba)");

  // 1. Listado inicial vacío + cabeceras anti-caché
  {
    const res = await fetch(`${base}/api/pdfs`);
    const data = await res.json();
    ok(res.status === 200 && data.available === true && data.writable === true && data.files.length === 0,
      "GET /api/pdfs devuelve estado disponible y lista vacía inicial");
    ok(res.headers.get("cache-control") === "no-store", "GET /api/pdfs responde con Cache-Control: no-store");
  }

  // 2. Bloqueo de archivos internos del servidor por HTTP estático
  {
    const r1 = await fetch(`${base}/server.js`);
    const r2 = await fetch(`${base}/server-storage.js`);
    ok(r1.status === 404 && r2.status === 404, "server.js y server-storage.js no se exponen como archivos estáticos");
  }

  // 3. Guardar PDF válido y leerlo en streaming
  let initialMtime = 0;
  {
    const res = await fetch(`${base}/api/pdfs/informe.pdf`, {
      method: "PUT",
      headers: { "Content-Type": "application/pdf" },
      body: samplePdf,
    });
    const data = await res.json();
    initialMtime = data.mtimeMs;
    ok(res.status === 201 && data.name === "informe.pdf" && data.size === samplePdf.length && data.overwritten === false,
      "PUT /api/pdfs/informe.pdf guarda el PDF y devuelve 201");

    const getRes = await fetch(`${base}/api/pdfs/informe.pdf`);
    const gotBytes = Buffer.from(await getRes.arrayBuffer());
    ok(getRes.status === 200 && gotBytes.equals(samplePdf), "GET /api/pdfs/informe.pdf devuelve exactamente los bytes guardados");
    ok(
      getRes.headers.get("content-type") === "application/pdf" &&
      getRes.headers.get("cache-control") === "no-store" &&
      getRes.headers.get("x-content-type-options") === "nosniff",
      "GET /api/pdfs/:name incluye cabeceras Content-Type, no-store y nosniff"
    );

    const dlRes = await fetch(`${base}/api/pdfs/informe.pdf?download=1`);
    ok((dlRes.headers.get("content-disposition") || "").startsWith("attachment;"),
      "GET /api/pdfs/:name?download=1 usa Content-Disposition attachment");
  }

  // 4. Nombre Unicode con acentos y espacios
  {
    const unicodeName = "Informe Técnico (Año 2026).pdf";
    const putRes = await fetch(`${base}/api/pdfs/${encodeURIComponent(unicodeName)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/pdf" },
      body: samplePdf,
    });
    const putData = await putRes.json();
    const getRes = await fetch(`${base}/api/pdfs/${encodeURIComponent(unicodeName)}`);
    ok(putRes.status === 201 && putData.name === unicodeName && getRes.status === 200,
      "admite nombres Unicode con tildes, ñ y espacios");
  }

  // 5. Ignora archivos ocultos y no-PDF en el listado
  await writeFile(join(storageDir, ".tmp-huerfano.pdf"), samplePdf);
  await writeFile(join(storageDir, "notas.txt"), "ignorar");
  {
    const data = await (await fetch(`${base}/api/pdfs`)).json();
    const names = data.files.map((f) => f.name);
    ok(names.includes("informe.pdf") && !names.includes(".tmp-huerfano.pdf") && !names.includes("notas.txt"),
      "GET /api/pdfs ignora archivos ocultos (.tmp-*) y archivos que no son .pdf");
  }
  await rm(join(storageDir, ".tmp-huerfano.pdf"), { force: true });
  await rm(join(storageDir, "notas.txt"), { force: true });

  // 6. Colisiones exactas e insensibles a mayúsculas/minúsculas + X-Expected-Mtime
  {
    const dup1 = await fetch(`${base}/api/pdfs/informe.pdf`, { method: "PUT", body: samplePdf });
    const d1 = await dup1.json();
    ok(dup1.status === 409 && d1.code === "FILE_EXISTS" && d1.suggestedName === "informe (2).pdf",
      "PUT sin overwrite devuelve 409 FILE_EXISTS con sugerencia «informe (2).pdf»");

    const dupCase = await fetch(`${base}/api/pdfs/INFORME.pdf`, { method: "PUT", body: samplePdf });
    const dCase = await dupCase.json();
    ok(dupCase.status === 409 && dCase.code === "FILE_EXISTS" && dCase.existingName === "informe.pdf",
      "detecta colisión case-insensitive para compatibilidad con Windows/Samba");

    const stale = await fetch(`${base}/api/pdfs/informe.pdf?overwrite=1`, {
      method: "PUT",
      headers: { "X-Expected-Mtime": String(initialMtime - 60_000) },
      body: samplePdf,
    });
    const dStale = await stale.json();
    ok(stale.status === 409 && dStale.code === "MODIFIED_ON_SERVER",
      "X-Expected-Mtime desactualizado devuelve 409 MODIFIED_ON_SERVER");

    const overwriteCase = await fetch(`${base}/api/pdfs/INFORME.pdf?overwrite=1&force=1`, {
      method: "PUT",
      headers: { "X-Expected-Mtime": String(initialMtime - 60_000) },
      body: samplePdf,
    });
    const dOver = await overwriteCase.json();
    ok(overwriteCase.status === 200 && dOver.name === "informe.pdf" && dOver.overwritten === true,
      "overwrite=1 conserva el nombre canónico en disco sin duplicar mayúsculas/minúsculas");
  }

  // 7. Sin endpoint DELETE (405 Method Not Allowed)
  {
    const del1 = await fetch(`${base}/api/pdfs/informe.pdf`, { method: "DELETE" });
    const del2 = await fetch(`${base}/api/pdfs`, { method: "DELETE" });
    const stillThere = await fetch(`${base}/api/pdfs/informe.pdf`);
    ok(del1.status === 405 && del2.status === 405 && stillThere.status === 200,
      "DELETE está deshabilitado (405) y conserva el archivo intacto");
  }

  // 8. Validaciones de seguridad: path traversal, extensión, magic bytes, Windows/Samba
  {
    const invalidNames = [
      ["..%2Fescape.pdf", "path traversal codificado (%2F)"],
      ["sub%5Carchivo.pdf", "barra invertida codificada (%5C)"],
      [".oculto.pdf", "archivo oculto con punto inicial"],
      ["documento.txt", "extensión distinta de .pdf"],
      [encodeURIComponent("mal<nombre>.pdf"), "caracteres < > inválidos en Windows/Samba"],
      [encodeURIComponent("factura:2026?.pdf"), "caracteres : ? inválidos en Windows/Samba"],
      [encodeURIComponent('doc"pipe|star*.pdf'), 'caracteres " | * inválidos en Windows/Samba'],
      [encodeURIComponent("espacio .pdf"), "espacio al final del nombre base"],
      [encodeURIComponent("punto..pdf"), "punto al final del nombre base"],
      [encodeURIComponent("CON.pdf"), "nombre reservado Windows CON"],
      [encodeURIComponent("nul.pdf"), "nombre reservado Windows NUL"],
      [encodeURIComponent("aux.respaldo.pdf"), "nombre reservado Windows AUX con punto"],
      [encodeURIComponent("LPT1.pdf"), "nombre reservado Windows LPT1"],
      [encodeURIComponent("com9.pdf"), "nombre reservado Windows COM9"],
      [encodeURIComponent(`${"a".repeat(205)}.pdf`), "nombre mayor a 200 bytes UTF-8"],
    ];
    let allRejected = true;
    for (const [seg, label] of invalidNames) {
      const r = await fetch(`${base}/api/pdfs/${seg}`, { method: "PUT", body: samplePdf });
      if (r.status !== 400) {
        ok(false, `debió rechazar (${label}) con 400 y devolvió ${r.status}`);
        allRejected = false;
      }
    }
    ok(allRejected, `rechaza todas las variantes inválidas de seguridad y Windows/Samba (${invalidNames.length} casos)`);

    const fakePdf = await fetch(`${base}/api/pdfs/falso.pdf`, { method: "PUT", body: "esto no es un pdf" });
    const fakeData = await fakePdf.json();
    ok(fakePdf.status === 400 && fakeData.code === "INVALID_PDF", "rechaza archivos sin firma binaria %PDF-");

    const emptyPdf = await fetch(`${base}/api/pdfs/vacio.pdf`, { method: "PUT", body: "" });
    const emptyData = await emptyPdf.json();
    ok(emptyPdf.status === 400 && emptyData.code === "EMPTY_FILE", "rechaza archivos vacíos");
  }

  // 9. Límite de tamaño MAX_PDF_MB (413) y limpieza de temporales
  {
    const limitServer = await startServer({ storageDir, maxPdfBytes: 8 * 1024 });
    try {
      const oversized = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(16 * 1024, 0x41)]);
      const res = await fetch(`${limitServer.base}/api/pdfs/grande.pdf`, { method: "PUT", body: oversized });
      const data = await res.json();
      ok(res.status === 413 && data.code === "FILE_TOO_LARGE", "rechaza PDFs que superan el límite configurado con 413");
    } finally {
      await stopServer(limitServer.server);
    }
    const diskFiles = await readdir(storageDir);
    ok(!diskFiles.some((f) => f.startsWith(".tmp-")), "no deja archivos temporales .tmp-* tras errores");
  }

  // 9b. Almacenamiento no montado / inexistente (simula desarrollo local sin STORAGE_DIR)
  {
    const prevStorageEnv = process.env.STORAGE_DIR;
    delete process.env.STORAGE_DIR;
    const unmountedPath = join(tmpdir(), `folio-missing-${Date.now()}`);
    // Sin pasar explicitDir vía env ni crear el directorio: probamos con ruta no existente de solo lectura / ausente
    const missingServer = await startServer({ storageDir: join(unmountedPath, "sub"), maxPdfBytes: 1024 * 1024 });
    try {
      // Con storageDir explícito sí se auto-crea; verificamos también el caso donde apunta a un archivo (no directorio).
      const notADir = join(storageDir, "not-a-dir.txt");
      await writeFile(notADir, "x");
      const badDirServer = await startServer({ storageDir: notADir });
      try {
        const listRes = await fetch(`${badDirServer.base}/api/pdfs`);
        const listData = await listRes.json();
        ok(listRes.status === 200 && listData.available === false && Array.isArray(listData.files) && listData.files.length === 0,
          "GET /api/pdfs devuelve 200 { available: false } sin romper cuando el almacenamiento no está disponible");
        const putRes = await fetch(`${badDirServer.base}/api/pdfs/test.pdf`, { method: "PUT", body: samplePdf });
        const putData = await putRes.json();
        ok(putRes.status === 503 && putData.code === "STORAGE_UNAVAILABLE",
          "PUT /api/pdfs/:name devuelve 503 STORAGE_UNAVAILABLE cuando el almacenamiento no está disponible");
      } finally {
        await stopServer(badDirServer.server);
        await rm(notADir, { force: true });
      }
    } finally {
      await stopServer(missingServer.server);
      await rm(unmountedPath, { recursive: true, force: true });
      if (prevStorageEnv !== undefined) process.env.STORAGE_DIR = prevStorageEnv;
    }
  }

  // 10. Flujo E2E en navegador real (Inicio, guardar, colisión, reabrir con anotaciones y Ctrl+S)
  console.log("\n— Flujo E2E en navegador (almacenamiento en servidor + Mod+S)");
  const browser = await chromium.launch({ channel: process.env.CHANNEL || "chrome", headless: !process.env.HEADED });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on("pageerror", (e) => consoleErrors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });

  try {
    // a) Inicio lista los PDFs del servidor y no ofrece opción de borrar
    await page.goto(base);
    await page.waitForSelector('#serverList [data-server-file="informe.pdf"]');
    const listedCount = await page.locator("#serverList [data-server-file]").count();
    ok(listedCount === 2, `Inicio muestra los 2 PDFs del servidor (${listedCount})`);

    await page.locator('#serverList [data-server-file="informe.pdf"] [data-more]').click();
    const menuItems = await page.locator(".menu .menu-item").allTextContents();
    ok(
      menuItems.some((t) => t.includes("Abrir")) &&
      menuItems.some((t) => t.includes("Descargar")) &&
      !menuItems.some((t) => /eliminar|borrar/i.test(t)),
      "el menú del archivo en servidor solo ofrece Abrir y Descargar (sin eliminar)"
    );
    await page.keyboard.press("Escape");

    // b) Abrir un PDF local, anotarlo y guardarlo en el servidor desde #btnSaveServer
    await page.goto(`${base}/?file=${encodeURIComponent("tests/fixtures/informe.pdf")}`);
    await page.waitForFunction(() => folio.app.active?.viewer?.pagesCount > 0);
    await page.evaluate(() => {
      folio.app.active.addAnnot({ type: "note", page: 1, point: [120, 700], color: "#ffd43b", contents: "Nota en servidor 1", author: "QA" });
    });
    await page.click("#btnSaveServer");
    await page.waitForSelector('[role="dialog"] [data-name]');
    // Probar colisión con informe.pdf existente
    await page.fill('[role="dialog"] [data-name]', "informe.pdf");
    await page.click('[role="dialog"] [data-submit]');
    await page.waitForSelector('[role="dialog"] [data-collision]:not([hidden])');
    const sugLabel = await page.textContent('[role="dialog"] [data-use-suggested]');
    ok(sugLabel.includes("informe (2).pdf"), `el modal detecta colisión y sugiere «informe (2).pdf»`);
    await page.click('[role="dialog"] [data-use-suggested]');
    await page.waitForFunction(() => folio.app.active?.serverFile === "informe (2).pdf" && !folio.app.active?.dirty);
    ok(true, "guarda en servidor con el nombre sugerido y vincula la pestaña al servidor");

    // c) Volver a Inicio, cerrar sesión limpia, abrir «informe (2).pdf» desde el servidor y verificar anotación editable
    await page.evaluate(() => sessionStorage.clear());
    await page.goto(base);
    await page.waitForSelector('#serverList [data-server-file="informe (2).pdf"]');
    await page.click('#serverList [data-server-file="informe (2).pdf"]');
    await page.waitForFunction(() => folio.app.active?.viewer?.pagesCount > 0 && folio.app.active?.serverFile === "informe (2).pdf");
    const reopenedNotes = await page.evaluate(() => folio.app.active.annots.map((a) => a.contents));
    ok(reopenedNotes.includes("Nota en servidor 1"), "al reabrir desde el servidor se conservan las anotaciones editables");

    // d) Recarga de página conserva el vínculo serverFile en sesión y Mod+S guarda directo en servidor (sin descarga local)
    await page.reload();
    await page.waitForFunction(() => folio.app.active?.viewer?.pagesCount > 0 && folio.app.active?.serverFile === "informe (2).pdf");
    ok(true, "la recuperación de sesión conserva el vínculo con el archivo del servidor tras recargar");

    let downloadFired = false;
    const onDownload = () => { downloadFired = true; };
    page.on("download", onDownload);
    await page.evaluate(() => {
      folio.app.active.addAnnot({ type: "note", page: 1, point: [200, 640], color: "#5ec8f2", contents: "Nota por Ctrl+S", author: "QA" });
    });
    await page.keyboard.press("Control+s");
    await page.waitForFunction(() => !folio.app.active?.dirty);
    await page.waitForTimeout(300);
    page.off("download", onDownload);
    ok(!downloadFired, "Ctrl+S en un PDF del servidor guarda directamente en el servidor sin disparar descarga local");

    // d2) Numerar páginas con formato por defecto de 7 dígitos (0000001, 0000002...) y persistir en servidor
    await page.evaluate(() => { void folio.actions.pageNumbers(); });
    await page.waitForSelector('[role="dialog"] [data-format]');
    const defaultFormat = await page.inputValue('[role="dialog"] [data-format]');
    const previewText = await page.textContent('[role="dialog"] [data-preview]');
    ok(defaultFormat === "folio7" && previewText.includes("0000001"),
      `Numerar páginas usa formato de 7 dígitos por defecto (${previewText})`);
    await page.click('[role="dialog"] .btn-primary');
    await page.waitForFunction(() => folio.app.active.annots.filter((a) => a.type === "pagenumber").length === 12);
    const firstThreeFolios = await page.evaluate(() =>
      folio.app.active.annots
        .filter((a) => a.type === "pagenumber")
        .sort((a, b) => a.page - b.page)
        .slice(0, 3)
        .map((a) => a.contents)
        .join(",")
    );
    ok(firstThreeFolios === "0000001,0000002,0000003", `numera consecutivamente con 7 dígitos (${firstThreeFolios})`);
    const svgFont = await page.evaluate(() => {
      const el = document.querySelector('[data-text-type="pagenumber"] text');
      return el && { family: el.getAttribute("font-family"), style: el.getAttribute("font-style") };
    });
    ok(svgFont && /Courier/i.test(svgFont.family) && svgFont.style === "italic",
      `el visor dibuja el folio en fuente Courier cursiva (${svgFont?.family} / ${svgFont?.style})`);
    await page.keyboard.press("Control+s");
    await page.waitForFunction(() => !folio.app.active?.dirty);

    const savedFolioBytes = await readFile(join(storageDir, "informe (2).pdf"));
    ok(savedFolioBytes.includes(Buffer.from("/Courier-Oblique")),
      "el PDF guardado incrusta la fuente estándar /Courier-Oblique para los folios");

    // Reabrir de nuevo para confirmar persistencia en disco
    await page.evaluate(() => sessionStorage.clear());
    await page.goto(base);
    await page.waitForSelector('#serverList [data-server-file="informe (2).pdf"]');
    await page.click('#serverList [data-server-file="informe (2).pdf"]');
    await page.waitForFunction(() => folio.app.active?.viewer?.pagesCount > 0);
    const reopenedState = await page.evaluate(() => ({
      contents: folio.app.active.annots.map((a) => a.contents),
      folioFont: folio.app.active.annots.find((a) => a.type === "pagenumber")?.font,
    }));
    ok(
      reopenedState.contents.includes("Nota en servidor 1") &&
      reopenedState.contents.includes("Nota por Ctrl+S") &&
      reopenedState.contents.includes("0000001") &&
      reopenedState.contents.includes("0000002") &&
      reopenedState.folioFont === "folio",
      "el PDF sobrescrito con Ctrl+S conserva todas las anotaciones, la numeración de 7 dígitos y la fuente folio al reabrirlo"
    );

    // e) Mod+S en un PDF local mantiene descarga local
    await page.goto(`${base}/?file=${encodeURIComponent("tests/fixtures/informe.pdf")}`);
    await page.waitForFunction(() => folio.app.active?.viewer?.pagesCount > 0 && !folio.app.active?.serverFile);
    const [localDl] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Control+s")]);
    ok(localDl.suggestedFilename() === "informe.pdf", "Ctrl+S en un PDF local mantiene la descarga local");

    // f) Vista móvil 390px sin desbordamiento horizontal en Inicio y visor
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const overflowDoc = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    await page.click("#tabHome");
    await page.waitForTimeout(250);
    const overflowHome = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    ok(!overflowDoc && !overflowHome, "sin desbordamiento horizontal en móvil (390px) en visor e Inicio");

    ok(consoleErrors.length === 0, `sin errores de consola${consoleErrors.length ? ": " + consoleErrors.join(" | ") : ""}`);
  } finally {
    await browser.close();
  }
} finally {
  await stopServer(server);
  await rm(storageDir, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} comprobaciones fallaron` : "\nTodas las comprobaciones de server-storage pasaron");
process.exit(failures ? 1 : 0);
