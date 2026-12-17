#!/usr/bin/env bash
# Revisa la rama PRODUCCION en GitHub y, si hay commits nuevos, actualiza el visor y lo reinicia.
# Lo corre el temporizador folio-pdf-actualizar.timer cada 2 minutos (ver deploy/instalar-servidor.sh).
# Si el visor no responde después de actualizar, regresa a la versión anterior.
set -euo pipefail

DIR="${FOLIO_DIR:-/opt/folio-pdf}"
RAMA="${FOLIO_RAMA:-PRODUCCION}"
SERVICIO="${FOLIO_SERVICIO:-folio-pdf}"
USUARIO="${FOLIO_USUARIO:-folio}"
PUERTO="${PORT:-5178}"
CANDADO="${FOLIO_CANDADO:-/run/folio-pdf-actualizar.lock}"
# Guarda el commit que falló para no reintentarlo cada 2 minutos.
FALLIDO="${FOLIO_FALLIDO:-/var/lib/folio-pdf/commit-fallido}"

log() { echo "[folio-pdf] $*"; }

# Una sola actualización a la vez.
exec 9>"$CANDADO"
if command -v flock >/dev/null 2>&1 && ! flock -n 9; then
  log "Ya hay una actualización en curso."
  exit 0
fi

# Git corre como el usuario del servicio, dueño de la carpeta.
git_folio() {
  if [ "$(id -u)" -eq 0 ] && id "$USUARIO" >/dev/null 2>&1; then
    runuser -u "$USUARIO" -- git -C "$DIR" "$@"
  else
    git -C "$DIR" "$@"
  fi
}

responde() {
  local i
  for i in $(seq 1 15); do
    if node -e "fetch('http://127.0.0.1:${PUERTO}/').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" 2>/dev/null; then
      return 0
    fi
    sleep 1
  done
  return 1
}

git_folio fetch --quiet origin "$RAMA"
actual="$(git_folio rev-parse HEAD)"
nuevo="$(git_folio rev-parse "origin/$RAMA")"

if [ "$actual" = "$nuevo" ]; then
  exit 0
fi
if [ -f "$FALLIDO" ] && [ "$(cat "$FALLIDO")" = "$nuevo" ]; then
  exit 0
fi

log "Actualizando ${actual:0:7} -> ${nuevo:0:7}"
git_folio reset --hard --quiet "$nuevo"
systemctl restart "$SERVICIO"

if responde; then
  rm -f "$FALLIDO"
  log "Listo: $(git_folio log -1 --format='%h %s')"
  exit 0
fi

log "El visor no respondió con ${nuevo:0:7}; se regresa a ${actual:0:7}."
mkdir -p "$(dirname "$FALLIDO")"
echo "$nuevo" > "$FALLIDO"
git_folio reset --hard --quiet "$actual"
systemctl restart "$SERVICIO"
if responde; then
  log "Se restauró la versión anterior. No se reintentará ${nuevo:0:7}; sube un commit nuevo a $RAMA con la corrección."
else
  log "Tampoco responde la versión anterior. Revisa: journalctl -u $SERVICIO"
fi
exit 1
