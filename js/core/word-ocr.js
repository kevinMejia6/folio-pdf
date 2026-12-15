const assets = new URL("../../vendor/ocr/", import.meta.url);

export async function createWordOcr() {
  await import("../../vendor/ocr/tesseract.min.js");
  return globalThis.Tesseract.createWorker("spa+eng", 1, {
    workerPath: new URL("worker.min.js", assets).href,
    corePath: assets.href,
    langPath: assets.href.replace(/\/$/, ""),
    workerBlobURL: false,
  });
}

function plainBackground(ctx, { x0, y0, x1, y1 }) {
  const { width, height } = ctx.canvas;
  const left = Math.max(0, x0 - 2), top = Math.max(0, y0 - 2);
  const right = Math.min(width, x1 + 2), bottom = Math.min(height, y1 + 2);
  if (left === x0 || top === y0 || right === x1 || bottom === y1) return null;
  const w = right - left, h = bottom - top;
  const { data } = ctx.getImageData(left, top, w, h);
  const color = data.subarray(0, 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x > 0 && x < w - 1 && y > 0 && y < h - 1) continue;
      const offset = (y * w + x) * 4;
      if (color.some((channel, i) => Math.abs(channel - data[offset + i]) > 42)) return null;
    }
  }
  return { left, top, right, bottom, fill: `rgb(${color.join(",")})` };
}

export async function recognizeGraphics(worker, canvas, viewport, native) {
  const { data } = await worker.recognize(canvas, { tessedit_pageseg_mode: "11" }, { text: false, blocks: true });
  const scaleX = canvas.width / viewport.width, scaleY = canvas.height / viewport.height;
  const ctx = canvas.getContext("2d");
  const items = [], regions = [];
  let retained = false;
  for (const block of data.blocks || []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        const y = line.bbox.y1 / scaleY;
        const size = Math.max(5, (line.bbox.y1 - line.bbox.y0) / scaleY * 1.24);
        for (const { bbox, confidence, text } of line.words) {
          if (confidence < 70 || !/[\p{L}\p{N}]/u.test(text)) continue;
          const x = bbox.x0 / scaleX, right = bbox.x1 / scaleX;
          const top = bbox.y0 / scaleY, bottom = bbox.y1 / scaleY;
          const duplicates = native.some((item) =>
            Math.min(right, item.x + item.width) - Math.max(x, item.x) > (right - x) * .5 &&
            Math.min(bottom, item.y + item.size * .25) - Math.max(top, item.y - item.size) > (bottom - top) * .5);
          if (duplicates) continue;
          const background = plainBackground(ctx, bbox);
          if (!background) { retained = true; continue; }
          regions.push({ centerY: (top + bottom) / 2, ...background, word: { x, y, size, width: right - x, text } });
        }
      }
    }
  }
  for (const region of regions) {
    const { left, top, right, bottom, fill, word } = region;
    ctx.fillStyle = fill;
    ctx.fillRect(left, top, right - left, bottom - top);
    items.push(word);
  }
  return { items, regions, retained };
}

export function cleanedGraphic(canvas, viewport, image, regions) {
  const touched = regions.some(({ word, centerY }) =>
    word.x + word.width / 2 >= image.x && word.x + word.width / 2 <= image.x + image.width &&
    centerY >= image.y && centerY <= image.y + image.height);
  if (!touched) return undefined;
  const scaleX = canvas.width / viewport.width, scaleY = canvas.height / viewport.height;
  const x = Math.max(0, Math.round(image.x * scaleX)), y = Math.max(0, Math.round(image.y * scaleY));
  const width = Math.min(canvas.width - x, Math.round(image.width * scaleX));
  const height = Math.min(canvas.height - y, Math.round(image.height * scaleY));
  if (width < 1 || height < 1) return null;
  const crop = document.createElement("canvas");
  crop.width = width;
  crop.height = height;
  const ctx = crop.getContext("2d");
  ctx.drawImage(canvas, x, y, width, height, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  let left = width, top = height, right = -1, bottom = -1;
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const i = (row * width + column) * 4;
      if (Math.abs(data[i] - data[0]) <= 16 && Math.abs(data[i + 1] - data[1]) <= 16 &&
        Math.abs(data[i + 2] - data[2]) <= 16) continue;
      left = Math.min(left, column);
      top = Math.min(top, row);
      right = Math.max(right, column);
      bottom = Math.max(bottom, row);
    }
  }
  if (right < left) return null;
  const clipped = document.createElement("canvas");
  clipped.width = right - left + 1;
  clipped.height = bottom - top + 1;
  clipped.getContext("2d").drawImage(crop, left, top, clipped.width, clipped.height, 0, 0, clipped.width, clipped.height);
  return {
    canvas: clipped, x: (x + left) / scaleX, y: (y + top) / scaleY,
    width: clipped.width / scaleX, height: clipped.height / scaleY,
  };
}
