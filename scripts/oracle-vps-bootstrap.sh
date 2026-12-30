#!/usr/bin/env bash
set -euo pipefail

# Instalador idempotente para VPS Ubuntu 22.04/24.04 (ARM64 Always Free de Oracle Cloud o x86_64)
# Uso en el servidor (como usuario con sudo):
#   GITHUB_TOKEN=... bash oracle-vps-bootstrap.sh
# Con el repositorio privado hace falta la clave, y este archivo se copia a mano al servidor.

REPO_URL="https://github.com/Dolvak12/noticiasCholoFino.git"
APP_DIR="/opt/cholofino"

# La clave va solo en esta orden: no queda guardada en .git/config.
con_clave() {
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    git -c "http.extraheader=AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GITHUB_TOKEN" | base64 -w 0)" "$@"
  else
    git "$@"
  fi
}

echo "=== 1/5 Instalando Docker Engine, Compose y Git ==="
if ! command -v docker >/dev/null 2>&1; then
  sudo apt-get update -qq
  sudo apt-get install -y -qq ca-certificates curl git ufw
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true
fi

if ! docker compose version >/dev/null 2>&1; then
  sudo apt-get update -qq
  sudo apt-get install -y -qq docker-compose-plugin
fi

echo "=== 2/5 Configurando firewall (SSH + n8n opcional) ==="
if command -v ufw >/dev/null 2>&1; then
  sudo ufw allow OpenSSH || true
  sudo ufw allow 5678/tcp || true
fi

echo "=== 3/5 Clonando / actualizando Cholofino en $APP_DIR ==="
if [ ! -d "$APP_DIR/.git" ]; then
  sudo mkdir -p "$APP_DIR"
  sudo chown -R "$USER":"$USER" "$APP_DIR"
  con_clave clone "$REPO_URL" "$APP_DIR"
else
  cd "$APP_DIR"
  con_clave pull --rebase origin main || true
fi

cd "$APP_DIR"

echo "=== 4/5 Verificando archivo .env ==="
if [ ! -f "$APP_DIR/.env" ]; then
  cat <<'EOF'
⚠️ Falta /opt/cholofino/.env
Crea /opt/cholofino/.env con:
  GEMINI_API_KEY=...
  GROQ_API_KEY=...
  HF_TOKEN=...
  CLOUDFLARE_ACCOUNT_ID=...
  CLOUDFLARE_API_TOKEN=...
  PIXABAY_API_KEY=...
  PEXELS_API_KEY=...
  GITHUB_TOKEN=...
  ZAPIER_VIDEO_WEBHOOK_URL=https://hooks.zapier.com/hooks/catch/29686246/5QyQFDnTuVvIwKmD/
  FB_PAGE_ID=1540779625777323
  FB_PAGE_TOKEN=...

Luego ejecuta:
  cd /opt/cholofino && sudo docker compose -f docker-compose.n8n.yml up -d --build
EOF
  exit 0
fi

echo "=== 5/5 Levantando stack 24/7 (cholofino-worker + n8n) ==="
sudo docker compose -f docker-compose.n8n.yml up -d --build

echo "✅ Listo: Worker FFmpeg+Piper+Videos 24/7 activo y n8n disponible en http://$(curl -s ifconfig.me || echo TU_IP):5678"
