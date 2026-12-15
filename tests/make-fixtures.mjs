// Genera PDFs de prueba: un documento de varias páginas con marcadores y un formulario AcroForm.
import { PDFDocument, StandardFonts, rgb, PDFName, PDFString, PDFNumber } from "pdf-lib";
import { writeFile } from "node:fs/promises";

const out = new URL("./fixtures/", import.meta.url);

async function multipage() {
  const doc = await PDFDocument.create();
  doc.setTitle("Informe de prueba de Folio");
  doc.setAuthor("Equipo Folio");
  doc.setSubject("Documento de pruebas");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const words = "El veloz murciélago hindú comía feliz cardillo y kiwi mientras la cigüeña tocaba el saxofón detrás del palenque de paja".split(" ");
  const pages = [];
  for (let i = 1; i <= 12; i++) {
    const page = doc.addPage(i === 7 ? [842, 595] : [595, 842]);
    const { width, height } = page.getSize();
    page.drawText(`Capítulo ${i}`, { x: 60, y: height - 80, size: 26, font: bold, color: rgb(0.1, 0.2, 0.5) });
    let y = height - 130;
    for (let l = 0; l < 26 && y > 70; l++) {
      const line = Array.from({ length: 11 }, (_, k) => words[(i * 7 + l * 3 + k) % words.length]).join(" ");
      page.drawText((l === 3 ? "Palabra clave ornitorrinco. " : "") + line, { x: 60, y, size: 11.5, font });
      y -= 22;
    }
    page.drawText(`Página ${i} de 12`, { x: width / 2 - 30, y: 30, size: 9, font, color: rgb(0.4, 0.4, 0.4) });
    pages.push(page);
  }
  // Marcadores (outline) creados a mano
  const ctx = doc.context;
  const outlineRef = ctx.nextRef();
  const refs = pages.map(() => ctx.nextRef());
  pages.forEach((p, i) => {
    ctx.assign(refs[i], ctx.obj({
      Title: PDFString.of(`Capítulo ${i + 1}`), Parent: outlineRef,
      ...(i > 0 ? { Prev: refs[i - 1] } : {}), ...(i < pages.length - 1 ? { Next: refs[i + 1] } : {}),
      Dest: [p.ref, "XYZ", null, p.getHeight(), null],
    }));
  });
  ctx.assign(outlineRef, ctx.obj({ Type: "Outlines", First: refs[0], Last: refs[refs.length - 1], Count: PDFNumber.of(pages.length) }));
  doc.catalog.set(PDFName.of("Outlines"), outlineRef);
  await writeFile(new URL("informe.pdf", out), await doc.save());
}

async function form() {
  const doc = await PDFDocument.create();
  doc.setTitle("Solicitud de prueba");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  const f = doc.getForm();
  page.drawText("Solicitud de alta", { x: 60, y: 770, size: 22, font });
  const label = (t, y) => page.drawText(t, { x: 60, y, size: 12, font });
  label("Nombre completo:", 712);
  const name = f.createTextField("nombre"); name.addToPage(page, { x: 200, y: 704, width: 300, height: 22 }); name.setFontSize(12);
  label("Correo electrónico:", 672);
  const mail = f.createTextField("correo"); mail.addToPage(page, { x: 200, y: 664, width: 300, height: 22 }); mail.setFontSize(12);
  label("País:", 632);
  const pais = f.createDropdown("pais"); pais.addOptions(["España", "México", "Argentina", "Colombia", "Chile"]); pais.addToPage(page, { x: 200, y: 624, width: 180, height: 22 }); pais.setFontSize(12);
  label("Acepto las condiciones", 592);
  const acc = f.createCheckBox("acepto"); acc.addToPage(page, { x: 200, y: 588, width: 16, height: 16 });
  label("Plan:", 552);
  const plan = f.createRadioGroup("plan");
  plan.addOptionToPage("basico", page, { x: 200, y: 548, width: 16, height: 16 });
  page.drawText("Básico", { x: 222, y: 552, size: 11, font });
  plan.addOptionToPage("pro", page, { x: 290, y: 548, width: 16, height: 16 });
  page.drawText("Pro", { x: 312, y: 552, size: 11, font });
  label("Comentarios:", 512);
  const com = f.createTextField("comentarios"); com.enableMultiline(); com.addToPage(page, { x: 200, y: 420, width: 300, height: 100 }); com.setFontSize(12);
  await writeFile(new URL("formulario.pdf", out), await doc.save());
}

await multipage();
await form();
console.log("fixtures listos");
