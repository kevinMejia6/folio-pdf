import { degrees, PDFDocument, PDFName } from "../../vendor/pdf-lib.esm.min.js";

async function loadCopySource(source) {
  const input = await PDFDocument.load(await source.read(), { updateMetadata: false });
  // copyPages no copia el árbol AcroForm. Fijamos la apariencia antes de copiar.
  if (input.catalog.has(PDFName.of("AcroForm"))) input.getForm().flatten({ updateFieldAppearances: false });
  return input;
}

function rotatePage(page, rotation) {
  if (rotation) page.setRotation(degrees((page.getRotation().angle + rotation + 360) % 360));
}

export async function mergePdfs(sources, progress) {
  const result = await PDFDocument.create();
  const cache = new Map(), uses = new Map();
  for (const { read } of sources) uses.set(read, (uses.get(read) ?? 0) + 1);
  for (const [index, source] of sources.entries()) {
    progress?.(index / sources.length, source.name);
    try {
      let input = cache.get(source.read);
      const remaining = uses.get(source.read) - 1;
      uses.set(source.read, remaining);
      if (!input) {
        input = await loadCopySource(source);
        if (remaining) cache.set(source.read, input);
      }
      if (!remaining) cache.delete(source.read);
      const selection = source.pages ?? input.getPageIndices().map((page) => ({ index: page, rotation: 0 }));
      const pages = await result.copyPages(input, selection.map((page) => page.index));
      for (const [i, page] of pages.entries()) {
        rotatePage(page, selection[i].rotation);
        result.addPage(page);
      }
    } catch (error) {
      throw new Error(`${source.name}: ${error.message}`, { cause: error });
    }
  }
  if (!result.getPageCount()) throw new Error("Los archivos no contienen páginas.");
  return result.save({ useObjectStreams: false });
}


// Conserva el catálogo y las referencias de las páginas cuando todas las originales siguen en el plan.
export async function organizePdfPages(sources, original, originalCount, progress) {
  const kept = sources.filter(({ read }) => read === original.read).flatMap(({ pages }) => pages);
  if (new Set(kept.map(({ index }) => index)).size !== originalCount) {
    return { bytes: await mergePdfs(sources, progress), keepFormIds: false };
  }

  const result = await PDFDocument.load(await original.read(), { updateMetadata: false });
  const originals = result.getPages().slice();
  const imports = new Map();
  let position = 0;
  for (const [index, source] of sources.entries()) {
    progress?.(index / sources.length, source.name);
    try {
      if (source.read === original.read) {
        for (const { index, rotation } of source.pages) {
          const page = originals[index];
          const location = result.getPages().indexOf(page);
          if (location !== position) {
            result.removePage(location);
            result.insertPage(position, page);
          }
          rotatePage(page, rotation);
          position++;
        }
      } else {
        if (!imports.has(source.read)) imports.set(source.read, await loadCopySource(source));
        const pages = await result.copyPages(imports.get(source.read), source.pages.map(({ index }) => index));
        for (const [i, page] of pages.entries()) {
          rotatePage(page, source.pages[i].rotation);
          result.insertPage(position++, page);
        }
      }
    } catch (error) {
      throw new Error(`${source.name}: ${error.message}`, { cause: error });
    }
  }
  return { bytes: await result.save({ useObjectStreams: false, updateFieldAppearances: false }), keepFormIds: true };
}

export async function copyPageSets(bytes, sets, progress) {
  const source = await loadCopySource({ read: () => bytes });
  const outputs = [];
  for (const [index, pages] of sets.entries()) {
    progress?.(index / sets.length, `Archivo ${index + 1} de ${sets.length}`);
    const result = await PDFDocument.create();
    for (const page of await result.copyPages(source, pages)) result.addPage(page);
    outputs.push(await result.save({ useObjectStreams: false }));
  }
  return outputs;
}
