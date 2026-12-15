// Las firmas de imagen y de texto comparten un PNG transparente para el visor y el sello PDF.
const LIMIT = 1400;
const TEXT_FONT = 'italic 100px "Snell Roundhand", "Apple Chancery", "Segoe Script", cursive';
const distance = (data, i, r, g, b) => Math.max(Math.abs(data[i] - r), Math.abs(data[i + 1] - g), Math.abs(data[i + 2] - b));

function createCanvas(width, height) {
  return Object.assign(document.createElement("canvas"), { width, height });
}

function asSignature(canvas) {
  return { image: canvas.toDataURL("image/png"), ratio: canvas.width / canvas.height };
}

function backgroundColor({ data, width, height }) {
  const edge = [];
  const step = Math.max(1, Math.floor(Math.max(width, height) / 120));
  const pixel = (x, y) => (y * width + x) * 4;
  for (let x = 0; x < width; x += step) edge.push(pixel(x, 0), pixel(x, height - 1));
  for (let y = step; y < height - 1; y += step) edge.push(pixel(0, y), pixel(width - 1, y));

  const opaque = edge.filter((i) => data[i + 3] >= 240);
  if (opaque.length < edge.length / 2) return null;

  // Busca el color repetido en el borde y descarta los píxeles de tinta que lo tocan.
  let best = [];
  for (const i of opaque) {
    const matches = opaque.filter((j) => distance(data, j, data[i], data[i + 1], data[i + 2]) <= 25);
    if (matches.length > best.length) best = matches;
    if (best.length === opaque.length) break;
  }
  if (best.length < opaque.length * 0.58) {
    throw new Error("No se pudo distinguir el fondo. Usa una imagen con fondo uniforme o escribe la firma.");
  }
  return [0, 1, 2].map((channel) => best.reduce((sum, i) => sum + data[i + channel], 0) / best.length);
}

function removeBackground(ctx, width, height) {
  const pixels = ctx.getImageData(0, 0, width, height);
  const { data } = pixels;
  const color = backgroundColor(pixels);
  const [r, g, b] = color || [];
  let hasInk = false;
  for (let i = 0; i < data.length; i += 4) {
    if (color && data[i + 3] >= 240) {
      const delta = distance(data, i, r, g, b);
      const alpha = Math.max(0, Math.min(1, (delta - 14) / 56));
      if (alpha > 0 && alpha < 1) {
        // Quita el color del papel de los bordes suavizados antes de aplicar la transparencia.
        for (let channel = 0; channel < 3; channel++) {
          data[i + channel] = color[channel] + (data[i + channel] - color[channel]) / alpha;
        }
      }
      data[i + 3] *= alpha;
    }
    if (data[i + 3] >= 24) hasInk = true;
  }
  if (!hasInk) throw new Error("No quedó un trazo visible. Usa una imagen con más contraste o escribe la firma.");
  if (color) ctx.putImageData(pixels, 0, 0);
}

export async function signatureFromImage(file) {
  if (file.size > 20 * 1024 * 1024) throw new Error("Elige una imagen de hasta 20 MB.");
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte);
  const jpg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (!png && !jpg) throw new Error("Elige un archivo PNG o JPG válido.");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, LIMIT / Math.max(bitmap.width, bitmap.height));
    const canvas = createCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    removeBackground(ctx, canvas.width, canvas.height);
    return asSignature(canvas);
  } finally { bitmap.close(); }
}

export function signatureFromText(value) {
  const name = value.trim().replace(/\s+/g, " ");
  if (!name) return null;
  const canvas = createCanvas(1, 1);
  const ctx = canvas.getContext("2d");
  ctx.font = TEXT_FONT;
  const { width, actualBoundingBoxLeft, actualBoundingBoxRight, actualBoundingBoxAscent, actualBoundingBoxDescent } = ctx.measureText(name);
  const left = Math.max(0, actualBoundingBoxLeft);
  const padding = 10;
  const naturalWidth = Math.ceil(left + Math.max(width, actualBoundingBoxRight) + padding * 2);
  const scale = Math.min(1, LIMIT / naturalWidth);
  canvas.width = Math.ceil(naturalWidth * scale);
  canvas.height = Math.max(1, Math.ceil((actualBoundingBoxAscent + actualBoundingBoxDescent + padding * 2) * scale));
  ctx.scale(scale, scale);
  ctx.font = TEXT_FONT;
  ctx.fillStyle = "#183453";
  ctx.fillText(name, left + padding, actualBoundingBoxAscent + padding);
  return asSignature(canvas);
}
