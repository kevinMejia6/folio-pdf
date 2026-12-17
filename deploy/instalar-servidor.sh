#!/usr/bin/env bash
# Instala Folio PDF en un servidor Ubuntu/Debian y lo deja actualizándose solo desde la rama PRODUCCION.
#
#   curl -fsSL https://raw.githubusercontent.com/kevinMejia6/folio-pdf/PRODUCCION/deploy/instalar-servidor.sh | sudo bash
#
# Opciones (variables de entorno, antes de "bash"):  PUERTO=5178  HOST=0.0.0.0  DIR=/opt/folio-pdf
# Se puede volver a correr: conserva la carpeta y solo actualiza la configuración y los servicios.
set -euo pipefail

REPO="${REPO:-https://github.com/kevinMejia6/folio-pdf.git}"
RAMA="${RAMA:-PRODUCCION}"
DIR="${DIR:-/opt/folio-pdf}"
PUERTO="${PUERTO:-5178}"
HOST="${HOST:-0.0.0.0}"
USUARIO="folio"
SERVICIO="folio-pdf"

paso() { echo; echo "==> $*"; }
falla() { echo "ERROR: $*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || falla "Corre este script con sudo."
command -v systemctl >/dev/null || falla "Este servidor no usa systemd."
command -v apt-get >/dev/null || falla "Este instalador es para Ubuntu o Debian (apt)."

version_node() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }

paso "Revisando git y Node.js"
if ! command -v git >/dev/null; then
  apt-get update -qq && apt-get install -y -qq git
fi
if [ "$(version_node)" -lt 18 ]; then
  apt-get update -qq && apt-get install -y -qq nodejs || true
fi
if [ "$(version_node)" -lt 18 ]; then
  falla "Se necesita Node.js 18 o superior y este sistema tiene $(node -v 2>/dev/null || echo 'ninguno').
Instálalo con NodeSource y vuelve a correr este script:
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash - && sudo apt-get install -y nodejs"
fi
NODE="$(command -v node)"
echo "git $(git --version | awk '{print $3}'), Node $("$NODE" -v)"

paso "Usuario del servicio: $USUARIO"
if ! id "$USUARIO" >/dev/null 2>&1; then
  useradd --system --home-dir "$DIR" --no-create-home --shell /usr/sbin/nologin "$USUARIO"
fi

paso "Código en $DIR (rama $RAMA)"
if [ -d "$DIR/.git" ]; then
  echo "Ya existe; el temporizador lo mantiene al día."
else
  [ -e "$DIR" ] && falla "$DIR ya existe y no es una copia de git. Muévela o usa DIR=/otra/carpeta."
  git clone --quiet --branch "$RAMA" --single-branch "$REPO" "$DIR"
fi
chown -R "$USUARIO:$USUARIO" "$DIR"
install -d -o "$USUARIO" -g "$USUARIO" /var/lib/folio-pdf

paso "Configuración en /etc/default/$SERVICIO"
cat > "/etc/default/$SERVICIO" <<EOF
# Cambia estos valores y reinicia con: sudo systemctl restart $SERVICIO
HOST=$HOST
PORT=$PUERTO
FOLIO_DIR=$DIR
FOLIO_RAMA=$RAMA
EOF

paso "Script de actualización en /usr/local/lib/$SERVICIO/actualizar.sh"
install -D -m 0755 "$DIR/deploy/actualizar.sh" "/usr/local/lib/$SERVICIO/actualizar.sh"

paso "Servicios de systemd"
cat > "/etc/systemd/system/$SERVICIO.service" <<EOF
[Unit]
Description=Folio PDF (visor y editor PDF)
After=network-online.target
Wants=network-online.target

[Service]
User=$USUARIO
Group=$USUARIO
EnvironmentFile=/etc/default/$SERVICIO
WorkingDirectory=$DIR
ExecStart=$NODE $DIR/server.js
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true

[Install]
WantedBy=multi-user.target
EOF

cat > "/etc/systemd/system/$SERVICIO-actualizar.service" <<EOF
[Unit]
Description=Folio PDF: jalar cambios de la rama $RAMA
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
EnvironmentFile=/etc/default/$SERVICIO
ExecStart=/usr/local/lib/$SERVICIO/actualizar.sh
EOF

cat > "/etc/systemd/system/$SERVICIO-actualizar.timer" <<EOF
[Unit]
Description=Folio PDF: revisar la rama $RAMA cada 2 minutos

[Timer]
OnBootSec=1min
OnUnitActiveSec=2min
Persistent=true

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable --now "$SERVICIO.service" >/dev/null
systemctl restart "$SERVICIO.service"
systemctl enable --now "$SERVICIO-actualizar.timer" >/dev/null

paso "Comprobando"
listo=0
for _ in $(seq 1 15); do
  if "$NODE" -e "fetch('http://127.0.0.1:$PUERTO/').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" 2>/dev/null; then
    listo=1; break
  fi
  sleep 1
done
[ "$listo" -eq 1 ] || falla "El visor no responde en el puerto $PUERTO. Revisa: journalctl -u $SERVICIO -n 50"

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo
echo "Folio PDF está corriendo: http://${IP:-IP-DEL-SERVIDOR}:$PUERTO"
echo "Versión: $(runuser -u "$USUARIO" -- git -C "$DIR" log -1 --format='%h %s')"
echo
echo "Cada 2 minutos revisa la rama $RAMA y se actualiza solo."
echo "  Ver actualizaciones:  journalctl -u $SERVICIO-actualizar -n 20"
echo "  Ver el visor:         journalctl -u $SERVICIO -n 50"
echo "  Actualizar ya:        sudo systemctl start $SERVICIO-actualizar"
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then
  echo
  echo "El firewall (ufw) está activo. Para abrir el puerto en la red: sudo ufw allow $PUERTO/tcp"
fi
