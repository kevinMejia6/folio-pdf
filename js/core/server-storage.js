// Cliente HTTP para el almacenamiento de PDFs en el servidor (/api/pdfs).
const MAX_FILENAME_BYTES = 200;
const WINDOWS_FORBIDDEN_RE = /[<>:"/\\|?*\x00-\x1f\x7f]/;
const WINDOWS_RESERVED_RE = /^(CON|PRN|AUX|NUL|COM[1-9\u00B2\u00B3\u00B9]|LPT[1-9\u00B2\u00B3\u00B9])$/i;
const encoder = new TextEncoder();

export class ServerStorageError extends Error {
  constructor(message, { status = 0, code = "NETWORK_ERROR", data = {} } = {}) {
    super(message);
    this.name = "ServerStorageError";
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

function utf8Length(str) {
  return encoder.encode(str).length;
}

function truncateUtf8(str, maxBytes) {
  if (utf8Length(str) <= maxBytes) return str;
  let out = "";
  let used = 0;
  for (const ch of str) {
    const size = utf8Length(ch);
    if (used + size > maxBytes) break;
    out += ch;
    used += size;
  }
  return out.replace(/[ .]+$/g, "");
}

/**
 * Normaliza y limpia un nombre sugerido para que sea seguro en Linux y Windows/Samba.
 */
export function sanitizeServerFilename(raw) {
  const leaf = String(raw ?? "").normalize("NFC").split(/[\\/]/).pop() || "";
  const cleaned = leaf
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]+/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  let stem = cleaned.replace(/\.pdf$/i, "");
  stem = stem.replace(/^[ .]+|[ .]+$/g, "");
  if (!stem) stem = "documento";
  const firstPart = stem.split(".")[0].trim();
  if (WINDOWS_RESERVED_RE.test(firstPart)) stem = `_${stem}`;
  stem = truncateUtf8(stem, MAX_FILENAME_BYTES - 4) || "documento";
  return `${stem}.pdf`;
}

/**
 * Valida un nombre introducido por el usuario (añade .pdf si falta).
 * Devuelve { ok: true, name } o { ok: false, error }.
 */
export function validateServerFilename(raw) {
  const trimmed = String(raw ?? "").normalize("NFC").trim();
  if (!trimmed) return { ok: false, error: "Escribe un nombre de archivo." };
  const name = /\.pdf$/i.test(trimmed) ? trimmed : `${trimmed}.pdf`;
  if (name.startsWith(".")) {
    return { ok: false, error: "El nombre no puede empezar por un punto." };
  }
  if (WINDOWS_FORBIDDEN_RE.test(name)) {
    return { ok: false, error: 'No uses caracteres inválidos para Windows/Samba: < > : " / \\ | ? *' };
  }
  const stem = name.slice(0, -4);
  if (!stem || !stem.trim()) {
    return { ok: false, error: "Escribe un nombre de archivo válido." };
  }
  if (stem !== stem.trim() || stem.endsWith(".")) {
    return { ok: false, error: "El nombre no puede terminar en espacios ni puntos antes de .pdf." };
  }
  const firstPart = stem.split(".")[0].trim();
  if (WINDOWS_RESERVED_RE.test(firstPart)) {
    return { ok: false, error: `«${firstPart}» es un nombre reservado en Windows/Samba. Elige otro.` };
  }
  if (utf8Length(name) > MAX_FILENAME_BYTES) {
    return { ok: false, error: `El nombre es demasiado largo (máximo ${MAX_FILENAME_BYTES} bytes).` };
  }
  return { ok: true, name };
}

async function parseJsonSafe(res) {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

export async function listServerPdfs() {
  try {
    const res = await fetch("/api/pdfs", { cache: "no-store" });
    const data = await parseJsonSafe(res);
    if (!res.ok) {
      return {
        available: false,
        writable: false,
        maxSizeBytes: 250 * 1024 * 1024,
        files: [],
        reason: data.error || `Error ${res.status} al consultar el servidor.`,
      };
    }
    return {
      available: Boolean(data.available),
      writable: Boolean(data.writable),
      maxSizeBytes: Number(data.maxSizeBytes) || 250 * 1024 * 1024,
      files: Array.isArray(data.files) ? data.files : [],
      reason: data.reason || null,
    };
  } catch {
    return {
      available: false,
      writable: false,
      maxSizeBytes: 250 * 1024 * 1024,
      files: [],
      reason: "No se pudo conectar con el servidor.",
    };
  }
}

export async function checkServerPdf(name) {
  const res = await fetch(`/api/pdfs?check=${encodeURIComponent(name)}`, { cache: "no-store" });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new ServerStorageError(data.error || `Error ${res.status}`, {
      status: res.status,
      code: data.code || "CHECK_ERROR",
      data,
    });
  }
  return data;
}

export async function fetchServerPdf(name) {
  const res = await fetch(`/api/pdfs/${encodeURIComponent(name)}`, { cache: "no-store" });
  if (!res.ok) {
    const data = await parseJsonSafe(res);
    throw new ServerStorageError(data.error || `No se pudo abrir «${name}» (${res.status}).`, {
      status: res.status,
      code: data.code || "READ_ERROR",
      data,
    });
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const mtimeRaw = res.headers.get("X-File-Mtime");
  const headerName = res.headers.get("X-File-Name");
  let resolvedName = name;
  if (headerName) {
    try { resolvedName = decodeURIComponent(headerName); } catch { /* mantener name */ }
  }
  return {
    name: resolvedName,
    bytes,
    mtimeMs: mtimeRaw ? Number(mtimeRaw) : null,
  };
}

export function serverPdfDownloadUrl(name) {
  return `/api/pdfs/${encodeURIComponent(name)}?download=1`;
}

export function uploadServerPdf(name, bytes, { overwrite = false, force = false, expectedMtime = null, onProgress = null } = {}) {
  const params = new URLSearchParams();
  if (overwrite) params.set("overwrite", "1");
  if (force) params.set("force", "1");
  const qs = params.toString();
  const url = `/api/pdfs/${encodeURIComponent(name)}${qs ? `?${qs}` : ""}`;

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    xhr.responseType = "text";
    xhr.setRequestHeader("Content-Type", "application/pdf");
    xhr.setRequestHeader("Cache-Control", "no-store");
    if (expectedMtime != null && Number.isFinite(expectedMtime)) {
      xhr.setRequestHeader("X-Expected-Mtime", String(Math.round(expectedMtime)));
    }
    if (onProgress && xhr.upload) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total, e.loaded, e.total);
      };
    }
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText || "{}"); } catch { /* vacío */ }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data);
      } else {
        reject(new ServerStorageError(data.error || `Error ${xhr.status} al guardar en el servidor.`, {
          status: xhr.status,
          code: data.code || "SAVE_ERROR",
          data,
        }));
      }
    };
    xhr.onerror = () => reject(new ServerStorageError("Error de red al subir el PDF al servidor.", { code: "NETWORK_ERROR" }));
    xhr.onabort = () => reject(new ServerStorageError("La subida fue cancelada.", { code: "ABORTED" }));
    xhr.send(new Blob([bytes], { type: "application/pdf" }));
  });
}
