// Servidor estático + API mínima de almacenamiento de PDFs (sin dependencias externas).
// Los módulos ES y el worker de PDF.js necesitan servirse por http://, no file://.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createStorageHandler } from "./server-storage.js";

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
const blockedRootFiles = new Set(["server.js", "server-storage.js"]);

export function createFolioServer(options = {}) {
  const handleApi = createStorageHandler(options);
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://x");
      if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
        await handleApi(req, res, url);
        return;
      }
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { "Content-Type": "text/plain" });
        res.end("405");
        return;
      }
      let reqPath = decodeURIComponent(url.pathname);
      if (reqPath.endsWith("/")) reqPath += "index.html";
      const file = normalize(join(root, reqPath));
      if (!file.startsWith(root + sep)) throw new Error("forbidden");
      const relParts = file.slice(root.length + 1).split(sep);
      if (
        relParts.some((part) => part.startsWith(".") || part === "node_modules") ||
        (relParts.length === 1 && blockedRootFiles.has(relParts[0]))
      ) {
        throw new Error("forbidden");
      }
      const info = await stat(file);
      if (!info.isFile()) throw new Error("not file");
      res.writeHead(200, {
        "Content-Type": types[extname(file).toLowerCase()] || "application/octet-stream",
        "Cache-Control": "no-cache",
      });
      res.end(req.method === "HEAD" ? undefined : await readFile(file));
    } catch {
      if (!res.headersSent) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("404");
      }
    }
  });
  // Margen amplio para subidas de PDFs pesados por Tailscale sin cortar la conexión prematuramente.
  server.requestTimeout = 10 * 60 * 1000;
  return server;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const storageDir = resolve((process.env.STORAGE_DIR || "").trim() || "/app/storage");
  createFolioServer().listen(port, host, () => {
    console.log(`Folio PDF en http://${host === "0.0.0.0" ? "localhost" : host}:${port} (storage: ${storageDir})`);
  });
}

