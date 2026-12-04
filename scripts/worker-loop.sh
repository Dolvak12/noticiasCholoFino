#!/usr/bin/env bash
set -euo pipefail

cd /app

INTERVAL="${PIPELINE_INTERVAL_SECONDS:-14400}"
LAST_DIGEST_DATE=""

if [ -n "${GITHUB_TOKEN:-}" ]; then
  git config user.name "cholofino-worker[bot]"
  git config user.email "tecnanosolution@gmail.com"
fi

while true; do
  echo "[$(date -Iseconds)] === Iniciando ciclo Cholofino Worker 2.0 ==="

  if [ -n "${GITHUB_TOKEN:-}" ]; then
    B64_AUTH=$(printf "x-access-token:%s" "$GITHUB_TOKEN" | base64 -w 0)
    git -c "http.extraheader=AUTHORIZATION: basic $B64_AUTH" pull --rebase origin main || echo "WARN: git pull fallo, continuando..."
  fi

  npm run pipeline:run -- --limit=2 --with-video || echo "WARN: pipeline:run devolvio error"
  npm run validate || echo "WARN: validate devolvio error"

  git add apps/web/src/content/news apps/web/public/images/news data/published-index.json
  if ! git diff --staged --quiet; then
    git commit -m "chore(worker): publicacion automatica Cholofino" || true
    if [ -n "${GITHUB_TOKEN:-}" ]; then
      B64_AUTH=$(printf "x-access-token:%s" "$GITHUB_TOKEN" | base64 -w 0)
      git -c "http.extraheader=AUTHORIZATION: basic $B64_AUTH" push origin main || echo "WARN: git push fallo"
    fi
  else
    echo "Sin notas nuevas para commit en este ciclo."
  fi

  HOUR=$(date +%H)
  TODAY=$(date +%Y-%m-%d)
  if [ "$HOUR" -ge 19 ] && [ "$LAST_DIGEST_DATE" != "$TODAY" ]; then
    echo "Generando y subiendo Cuenca en 60 segundos ($TODAY)..."
    npm run pipeline:digest-video && LAST_DIGEST_DATE="$TODAY" || echo "WARN: digest-video fallo"
  fi

  echo "Durmiendo ${INTERVAL}s hasta el proximo ciclo..."
  sleep "$INTERVAL"
done
