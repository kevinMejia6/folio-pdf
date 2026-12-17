// Almacenamiento de PDFs en servidor (sin dependencias externas).
// Soporta listado, lectura en streaming y guardado atómico con validación Linux + Windows/Samba.
import { createReadStream, createWriteStream, constants as FS_CONSTANTS } from "node:fs";
import { access, lstat, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const PDF_MAGIC = Buffer.from("%PDF-");
const DEFAULT_MAX_PDF_MB = 250;
const MAX_FILENAME_BYTES = 200;
const DRAIN_LIMIT_BYTES = 16 * 1024 * 1024;
const WINDOWS_FORBIDDEN_RE = /[<>:"/\\|?*\x00-\x1f\x7f]/;
const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;
const WINDOWS_RESERVED_RE = /^(CON|PRN|AUX|NUL|COM[1-9\u00B2\u00B3\u00B9]|LPT[1-9\u00B2\u00B3\u00B9])$/i;
const RAW_FORBIDDEN_ENC_RE = /%2f|%5c|%00/i;

class ApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function resolveMaxPdfBytes(raw = process.env.MAX_PDF_MB) {
  const mb = Number(raw);
  const effectiveMb = Number.isFinite(mb) && mb > 0 ? mb : DEFAULT_MAX_PDF_MB;
  return Math.floor(effectiveMb * 1024 * 1024);
}

/**
 * Valida un nombre para lectura (GET): bloquea path traversal, symlinks, ocultos y no-PDF.
 */
export function validateReadFilename(raw) {
  if (typeof raw !== "string" || !raw) {
    throw new ApiError(400, "INVALID_FILENAME", "Nombre de archivo vacío.");
  }
  const name = raw.normalize("NFC");
  if (
    basename(name) !== name ||
    name.includes("/") ||
    name.includes("\\") ||
    CONTROL_CHARS_RE.test(name) ||
    name.startsWith(".") ||
    name === "." ||
    name === ".."
  ) {
    throw new ApiError(400, "INVALID_FILENAME", "Nombre de archivo no permitido.");
  }
  if (!/\.pdf$/i.test(name)) {
    throw new ApiError(400, "INVALID_EXTENSION", "Solo se permiten archivos con extensión .pdf.");
  }
  return name;
}

/**
 * Valida un nombre para escritura (PUT): reglas de Linux + Windows/Samba.
 */
export function validateWriteFilename(raw) {
  const name = validateReadFilename(raw);
  if (WINDOWS_FORBIDDEN_RE.test(name)) {
    throw new ApiError(
      400,
      "INVALID_FILENAME",
      'El nombre contiene caracteres no válidos para Windows/Samba (< > : " / \\ | ? *).'
    );
  }
  if (/[ .]$/.test(name)) {
    throw new ApiError(400, "INVALID_FILENAME", "El nombre no puede terminar en espacio ni en punto.");
  }
  const stem = name.slice(0, -4);
  if (!stem || !stem.trim()) {
    throw new ApiError(400, "INVALID_FILENAME", "El nombre del archivo no puede estar vacío.");
  }
  if (stem !== stem.trim()) {
    throw new ApiError(400, "INVALID_FILENAME", "El nombre no puede empezar ni terminar con espacios.");
  }
  if (stem.endsWith(".")) {
    throw new ApiError(400, "INVALID_FILENAME", "El nombre base no puede terminar en punto.");
  }
  const firstPart = stem.split(".")[0].trim();
  if (WINDOWS_RESERVED_RE.test(firstPart)) {
    throw new ApiError(
      400,
      "RESERVED_FILENAME",
      `«${firstPart}» es un nombre reservado en Windows/Samba. Usa otro nombre.`
    );
  }
  if (Buffer.byteLength(name, "utf8") > MAX_FILENAME_BYTES) {
    throw new ApiError(
      400,
      "FILENAME_TOO_LONG",
      `El nombre es demasiado largo (máximo ${MAX_FILENAME_BYTES} bytes).`
    );
  }
  return name;
}

function resolveInside(storageDir, name) {
  const fullPath = resolve(storageDir, name);
  if (dirname(fullPath) !== storageDir || !fullPath.startsWith(storageDir + sep)) {
    throw new ApiError(400, "INVALID_FILENAME", "Ruta de archivo fuera del directorio permitido.");
  }
  return fullPath;
}

function truncateUtf8(str, maxBytes) {
  if (Buffer.byteLength(str, "utf8") <= maxBytes) return str;
  let out = "";
  let used = 0;
  for (const ch of str) {
    const b = Buffer.byteLength(ch, "utf8");
    if (used + b > maxBytes) break;
    out += ch;
    used += b;
  }
  return out.replace(/[ .]+$/g, "");
}

function suggestFilename(name, existingLowerMap) {
  const ext = name.slice(-4);
  const rawStem = name.slice(0, -4);
  const baseStem = rawStem.replace(/\s+\(\d+\)$/, "").replace(/[ .]+$/g, "") || "documento";
  for (let n = 2; n < 10_000; n++) {
    const suffix = ` (${n})${ext}`;
    const maxStemBytes = MAX_FILENAME_BYTES - Buffer.byteLength(suffix, "utf8");
    const candidateStem = truncateUtf8(baseStem, maxStemBytes) || "documento";
    const candidate = `${candidateStem}${suffix}`;
    if (!existingLowerMap.has(candidate.toLowerCase())) return candidate;
  }
  return `${truncateUtf8(baseStem, 140)}-${randomUUID().slice(0, 8)}${ext}`;
}

function contentDisposition(disposition, name) {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.writableEnded) return;
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(body.length),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  res.end(body);
}

function drainSmallRequest(req) {
  return new Promise((resolveDrain) => {
    if (req.complete || req.readableEnded) return resolveDrain(true);
    const contentLength = Number(req.headers["content-length"]);
    if (Number.isFinite(contentLength) && contentLength > DRAIN_LIMIT_BYTES) {
      return resolveDrain(false);
    }
    let seen = 0;
    const done = (ok) => {
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onErr);
      req.off("aborted", onErr);
      resolveDrain(ok);
    };
    const onData = (chunk) => {
      seen += chunk.length;
      if (seen > DRAIN_LIMIT_BYTES) {
        req.pause();
        done(false);
      }
    };
    const onEnd = () => done(true);
    const onErr = () => done(false);
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onErr);
    req.on("aborted", onErr);
    req.resume();
  });
}

function createPdfValidator(maxPdfBytes) {
  let totalBytes = 0;
  let headerChunks = [];
  let headerBytes = 0;
  let headerChecked = false;
  const stream = new Transform({
    transform(chunk, _enc, cb) {
      totalBytes += chunk.length;
      if (totalBytes > maxPdfBytes) {
        return cb(
          new ApiError(
            413,
            "FILE_TOO_LARGE",
            `El archivo supera el límite máximo permitido (${Math.round(maxPdfBytes / (1024 * 1024))} MB).`
          )
        );
      }
      if (!headerChecked) {
        headerChunks.push(chunk);
        headerBytes += chunk.length;
        if (headerBytes >= PDF_MAGIC.length) {
          const head = Buffer.concat(headerChunks, headerBytes).subarray(0, PDF_MAGIC.length);
          headerChunks = [];
          if (!head.equals(PDF_MAGIC)) {
            return cb(new ApiError(400, "INVALID_PDF", "El archivo no es un PDF válido (cabecera %PDF- ausente)."));
          }
          headerChecked = true;
        }
      }
      cb(null, chunk);
    },
    flush(cb) {
      if (totalBytes === 0) {
        return cb(new ApiError(400, "EMPTY_FILE", "El archivo PDF está vacío."));
      }
      if (!headerChecked) {
        return cb(new ApiError(400, "INVALID_PDF", "El archivo es demasiado pequeño para ser un PDF válido."));
      }
      cb();
    },
  });
  return { stream, getTotalBytes: () => totalBytes };
}

export function createStorageHandler(options = {}) {
  const envDir = (process.env.STORAGE_DIR || "").trim();
  const explicitDir = Boolean(options.storageDir || envDir);
  const storageDir = resolve(options.storageDir || envDir || "/app/storage");
  const maxPdfBytes = options.maxPdfBytes ?? resolveMaxPdfBytes();
  const inFlight = new Set();

  async function inspectStorage({ createIfExplicit = false } = {}) {
    try {
      let info;
      try {
        info = await stat(storageDir);
      } catch (err) {
        if (err?.code === "ENOENT" && createIfExplicit && explicitDir) {
          await mkdir(storageDir, { recursive: true });
          info = await stat(storageDir);
        } else {
          throw err;
        }
      }
      if (!info.isDirectory()) {
        return { available: false, writable: false, reason: "La ruta de almacenamiento no es un directorio." };
      }
      await access(storageDir, FS_CONSTANTS.R_OK);
      let writable = true;
      try {
        await access(storageDir, FS_CONSTANTS.W_OK);
      } catch {
        writable = false;
      }
      return { available: true, writable, reason: writable ? null : "El directorio de almacenamiento es de solo lectura." };
    } catch (err) {
      if (err?.code === "ENOENT") {
        return { available: false, writable: false, reason: "El directorio de almacenamiento no está montado o no existe." };
      }
      if (err?.code === "EACCES" || err?.code === "EPERM") {
        return { available: false, writable: false, reason: "Sin permisos de acceso al directorio de almacenamiento." };
      }
      return { available: false, writable: false, reason: err?.message || "Almacenamiento no disponible." };
    }
  }

  async function scanPdfMap() {
    const entries = await readdir(storageDir, { withFileTypes: true });
    const byLower = new Map();
    const files = [];
    for (const entry of entries) {
      if (entry.name.startsWith(".") || !/\.pdf$/i.test(entry.name)) continue;
      if (entry.isSymbolicLink() || entry.isDirectory()) continue;
      const fullPath = join(storageDir, entry.name);
      let info;
      try {
        info = await lstat(fullPath);
      } catch {
        continue;
      }
      if (!info.isFile() || info.isSymbolicLink()) continue;
      const item = {
        name: entry.name,
        size: info.size,
        modifiedAt: info.mtime.toISOString(),
        mtimeMs: Math.round(info.mtimeMs),
      };
      files.push(item);
      byLower.set(entry.name.toLowerCase(), item);
    }
    files.sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name, "es"));
    return { files, byLower };
  }

  function decodeNameSegment(rawSegment) {
    if (!rawSegment || rawSegment.includes("/") || RAW_FORBIDDEN_ENC_RE.test(rawSegment)) {
      throw new ApiError(400, "INVALID_FILENAME", "Nombre de archivo no permitido.");
    }
    try {
      return decodeURIComponent(rawSegment);
    } catch {
      throw new ApiError(400, "INVALID_FILENAME", "Codificación de nombre de archivo inválida.");
    }
  }

  async function handleList(req, res, url) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      return sendJson(res, 405, { error: "Método no permitido.", code: "METHOD_NOT_ALLOWED" }, { Allow: "GET, HEAD" });
    }
    const status = await inspectStorage({ createIfExplicit: true });
    if (!status.available) {
      const payload = { available: false, writable: false, maxSizeBytes: maxPdfBytes, files: [], reason: status.reason };
      if (req.method === "HEAD") {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        return res.end();
      }
      return sendJson(res, 200, payload);
    }
    const { files, byLower } = await scanPdfMap();
    const checkRaw = url.searchParams.get("check");
    if (checkRaw !== null) {
      const validName = validateWriteFilename(checkRaw);
      const existing = byLower.get(validName.toLowerCase()) || null;
      return sendJson(res, 200, {
        available: true,
        writable: status.writable,
        maxSizeBytes: maxPdfBytes,
        name: validName,
        exists: Boolean(existing),
        existingName: existing?.name || null,
        mtimeMs: existing?.mtimeMs || null,
        size: existing?.size || null,
        suggestedName: existing ? suggestFilename(validName, byLower) : validName,
      });
    }
    if (req.method === "HEAD") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      return res.end();
    }
    return sendJson(res, 200, {
      available: true,
      writable: status.writable,
      maxSizeBytes: maxPdfBytes,
      files,
    });
  }

  async function handleRead(req, res, url, rawSegment) {
    const status = await inspectStorage({ createIfExplicit: false });
    if (!status.available) {
      throw new ApiError(503, "STORAGE_UNAVAILABLE", status.reason || "El almacenamiento no está disponible.");
    }
    const name = validateReadFilename(decodeNameSegment(rawSegment));
    const fullPath = resolveInside(storageDir, name);
    let info;
    try {
      info = await lstat(fullPath);
    } catch (err) {
      if (err?.code === "ENOENT") {
        throw new ApiError(404, "NOT_FOUND", `No se encontró «${name}» en el servidor.`);
      }
      throw err;
    }
    if (!info.isFile() || info.isSymbolicLink()) {
      throw new ApiError(404, "NOT_FOUND", `No se encontró «${name}» en el servidor.`);
    }
    const mtimeMs = Math.round(info.mtimeMs);
    const download = url.searchParams.get("download") === "1";
    const headers = {
      "Content-Type": "application/pdf",
      "Content-Length": String(info.size),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-File-Name": encodeURIComponent(name),
      "X-File-Mtime": String(mtimeMs),
      ETag: `W/"${info.size}-${mtimeMs}"`,
      "Content-Disposition": contentDisposition(download ? "attachment" : "inline", name),
    };
    if (req.method === "HEAD") {
      res.writeHead(200, headers);
      return res.end();
    }
    const stream = createReadStream(fullPath);
    stream.on("error", (err) => {
      if (!res.headersSent) {
        sendJson(res, 500, { error: `Error al leer el archivo: ${err.message}`, code: "READ_ERROR" });
      } else {
        res.destroy(err);
      }
    });
    res.on("close", () => {
      if (!res.writableEnded) stream.destroy();
    });
    res.writeHead(200, headers);
    stream.pipe(res);
  }

  async function handleWrite(req, res, url, rawSegment) {
    const rejectEarly = async (err) => {
      const drained = await drainSmallRequest(req);
      const extraHeaders = drained ? {} : { Connection: "close" };
      sendJson(res, err.status, { error: err.message, code: err.code, ...err.extra }, extraHeaders);
    };

    const status = await inspectStorage({ createIfExplicit: true });
    if (!status.available || !status.writable) {
      return rejectEarly(
        new ApiError(
          503,
          "STORAGE_UNAVAILABLE",
          status.reason || "El almacenamiento del servidor no tiene permisos de escritura."
        )
      );
    }

    let requestedName;
    try {
      requestedName = validateWriteFilename(decodeNameSegment(rawSegment));
    } catch (err) {
      return rejectEarly(err);
    }

    const declaredLength = Number(req.headers["content-length"]);
    if (Number.isFinite(declaredLength) && declaredLength > maxPdfBytes) {
      return sendJson(
        res,
        413,
        {
          error: `El archivo supera el límite máximo permitido (${Math.round(maxPdfBytes / (1024 * 1024))} MB).`,
          code: "FILE_TOO_LARGE",
          maxSizeBytes: maxPdfBytes,
        },
        { Connection: "close" }
      );
    }

    const overwrite = url.searchParams.get("overwrite") === "1" || req.headers["x-overwrite"] === "true";
    const force = url.searchParams.get("force") === "1";
    const expectedMtimeHeader = req.headers["x-expected-mtime"];
    const expectedMtime = expectedMtimeHeader != null && expectedMtimeHeader !== "" ? Number(expectedMtimeHeader) : null;

    const { byLower } = await scanPdfMap();
    const lowerKey = requestedName.toLowerCase();
    const existing = byLower.get(lowerKey) || null;

    if (existing && !overwrite) {
      return rejectEarly(
        new ApiError(409, "FILE_EXISTS", `Ya existe «${existing.name}» en el servidor.`, {
          existingName: existing.name,
          suggestedName: suggestFilename(requestedName, byLower),
          mtimeMs: existing.mtimeMs,
          size: existing.size,
        })
      );
    }

    if (existing && overwrite && !force && Number.isFinite(expectedMtime)) {
      if (Math.abs(existing.mtimeMs - expectedMtime) > 2) {
        return rejectEarly(
          new ApiError(
            409,
            "MODIFIED_ON_SERVER",
            `«${existing.name}» fue modificado en el servidor después de abrirlo.`,
            {
              existingName: existing.name,
              currentMtimeMs: existing.mtimeMs,
              currentSize: existing.size,
            }
          )
        );
      }
    }

    if (inFlight.has(lowerKey)) {
      return rejectEarly(
        new ApiError(409, "WRITE_IN_PROGRESS", "Ya hay un guardado en curso para este archivo. Intenta de nuevo en un momento.")
      );
    }

    // Conserva la capitalización existente al sobrescribir para evitar duplicados de mayúsculas/minúsculas en Samba.
    const targetName = existing ? existing.name : requestedName;
    const finalPath = resolveInside(storageDir, targetName);
    const tmpPath = join(storageDir, `.tmp-${randomUUID()}.pdf`);
    inFlight.add(lowerKey);

    let moved = false;
    try {
      const validator = createPdfValidator(maxPdfBytes);
      const writer = createWriteStream(tmpPath, { flags: "wx", mode: 0o664 });
      await pipeline(req, validator.stream, writer);

      // Doble comprobación justo antes de renombrar si no se autorizó sobrescritura.
      if (!overwrite) {
        const latest = await scanPdfMap();
        const raceExisting = latest.byLower.get(lowerKey);
        if (raceExisting) {
          throw new ApiError(409, "FILE_EXISTS", `Ya existe «${raceExisting.name}» en el servidor.`, {
            existingName: raceExisting.name,
            suggestedName: suggestFilename(requestedName, latest.byLower),
            mtimeMs: raceExisting.mtimeMs,
            size: raceExisting.size,
          });
        }
      }

      await rename(tmpPath, finalPath);
      moved = true;

      const savedStat = await lstat(finalPath);
      return sendJson(res, existing ? 200 : 201, {
        name: targetName,
        size: savedStat.size,
        modifiedAt: savedStat.mtime.toISOString(),
        mtimeMs: Math.round(savedStat.mtimeMs),
        overwritten: Boolean(existing),
      });
    } catch (err) {
      if (err instanceof ApiError) {
        const extraHeaders = err.status === 413 ? { Connection: "close" } : {};
        return sendJson(res, err.status, { error: err.message, code: err.code, ...err.extra }, extraHeaders);
      }
      if (err?.code === "ENOSPC") {
        return sendJson(res, 507, { error: "No hay espacio suficiente en el disco del servidor.", code: "NO_SPACE" });
      }
      if (err?.code === "EACCES" || err?.code === "EPERM" || err?.code === "EROFS") {
        return sendJson(res, 503, { error: "Sin permisos de escritura en el almacenamiento del servidor.", code: "STORAGE_UNAVAILABLE" });
      }
      if (req.aborted || err?.code === "ERR_STREAM_PREMATURE_CLOSE") {
        return;
      }
      return sendJson(res, 500, { error: `No se pudo guardar el archivo: ${err?.message || "error interno"}`, code: "WRITE_ERROR" });
    } finally {
      inFlight.delete(lowerKey);
      if (!moved) {
        await rm(tmpPath, { force: true }).catch(() => {});
      }
    }
  }

  return async function handleApiRequest(req, res, url) {
    const pathname = url.pathname;
    if (pathname === "/api/pdfs" || pathname === "/api/pdfs/") {
      try {
        await handleList(req, res, url);
      } catch (err) {
        if (err instanceof ApiError) {
          sendJson(res, err.status, { error: err.message, code: err.code, ...err.extra });
        } else {
          sendJson(res, 500, { error: err?.message || "Error interno al listar archivos.", code: "LIST_ERROR" });
        }
      }
      return true;
    }

    if (pathname.startsWith("/api/pdfs/")) {
      const rawSegment = pathname.slice("/api/pdfs/".length);
      try {
        if (req.method === "GET" || req.method === "HEAD") {
          await handleRead(req, res, url, rawSegment);
        } else if (req.method === "PUT") {
          await handleWrite(req, res, url, rawSegment);
        } else {
          sendJson(
            res,
            405,
            { error: "Operación no permitida. Solo se admite lectura y guardado de PDFs.", code: "METHOD_NOT_ALLOWED" },
            { Allow: "GET, HEAD, PUT" }
          );
        }
      } catch (err) {
        if (err instanceof ApiError) {
          sendJson(res, err.status, { error: err.message, code: err.code, ...err.extra });
        } else {
          sendJson(res, 500, { error: err?.message || "Error interno del servidor.", code: "INTERNAL_ERROR" });
        }
      }
      return true;
    }

    if (pathname === "/api" || pathname.startsWith("/api/")) {
      sendJson(res, 404, { error: "Ruta de API no encontrada.", code: "NOT_FOUND" });
      return true;
    }

    return false;
  };
}
