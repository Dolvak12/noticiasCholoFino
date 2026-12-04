#!/usr/bin/env bash
set -euo pipefail

cd /app

# Nivel 1 de jerarquía: cada 90 minutos (5400s) en horario activo de Ecuador (06:00-22:59 ECT)
INTERVAL="${PIPELINE_INTERVAL_SECONDS:-5400}"
LAST_DIGEST_DATE=""

if [ -n "${GITHUB_TOKEN:-}" ]; then
  git config user.name "cholofino-worker[bot]"
  git config user.email "tecnanosolution@gmail.com"
fi

while true; do
  HOUR=$((10#$(date +%H)))
  TODAY=$(date +%Y-%m-%d)

  if [ "$HOUR" -lt 6 ] || [ "$HOUR" -ge 23 ]; then
    echo "[$(date -Iseconds)] Madrugada ($HOUR:00 ECT): en espera para ahorrar cuota hasta 06:00 ECT."
    sleep "$INTERVAL"
    continue
  fi

  echo "[$(date -Iseconds)] === Nivel 1 (Docker Worker) ciclo activo ==="

  if [ -n "${GITHUB_TOKEN:-}" ]; then
    B64_AUTH=$(printf "x-access-token:%s" "$GITHUB_TOKEN" | base64 -w 0)
    git -c "http.extraheader=AUTHORIZATION: basic $B64_AUTH" pull --rebase origin main || echo "WARN: git pull fallo, continuando..."
  fi

  npm run pipeline:run -- --limit=2 --with-video || echo "WARN: pipeline:run devolvio error"
  npm run validate || echo "WARN: validate devolvio error"

  git add apps/web/src/content/news apps/web/public/images/news data/published-index.json data/used-images.json
  if ! git diff --staged --quiet; then
    git commit -m "chore(worker-l1): publicacion automatica Cholofino" || true
    if [ -n "${GITHUB_TOKEN:-}" ]; then
      B64_AUTH=$(printf "x-access-token:%s" "$GITHUB_TOKEN" | base64 -w 0)
      git -c "http.extraheader=AUTHORIZATION: basic $B64_AUTH" push origin main || echo "WARN: git push fallo"
    fi
  else
    echo "Sin notas nuevas para commit en este ciclo."
  fi

  if [ "$HOUR" -ge 19 ] && [ "$HOUR" -le 21 ] && [ "$LAST_DIGEST_DATE" != "$TODAY" ]; then
    echo "Generando y subiendo Cuenca en 60 segundos ($TODAY)..."
    npm run pipeline:digest-video && LAST_DIGEST_DATE="$TODAY" || echo "WARN: digest-video fallo"
  fi

  echo "Durmiendo ${INTERVAL}s hasta el proximo ciclo..."
  sleep "$INTERVAL"
done
