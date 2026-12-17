// Servidor estático mínimo (sin dependencias) para ejecutar Folio PDF en local.
// Los módulos ES y el worker de PDF.js necesitan servirse por http://, no file://.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 5178;
// Por defecto solo escucha en este equipo. En el servidor se usa HOST=0.0.0.0 para atender la red.
const host = process.env.HOST || "127.0.0.1";
const types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".gif": "image/gif", ".woff2": "font/woff2", ".pdf": "application/pdf",
  ".bcmap": "application/octet-stream", ".pfb": "application/octet-stream",
  ".ttf": "font/ttf", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json",
};

createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (path.endsWith("/")) path += "index.html";
    const file = normalize(join(root, path));
    if (!file.startsWith(root + sep) || file.slice(root.length + 1).split(sep).some((part) => part.startsWith(".") || part === "node_modules")) throw new Error("forbidden");
    const info = await stat(file);
    if (!info.isFile()) throw new Error("not file");
    res.writeHead(200, {
      "Content-Type": types[extname(file).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("404");
  }
}).listen(port, host, () => console.log(`Folio PDF en http://${host === "0.0.0.0" ? "localhost" : host}:${port}`));
