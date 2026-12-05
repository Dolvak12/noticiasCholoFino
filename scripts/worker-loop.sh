#!/usr/bin/env bash
set -euo pipefail

cd /app

# Nivel 1 de jerarquía: ritmo natural anti-spam (~3h + jitter humano de 5 a 20 min) en 06:00-21:59 ECT
INTERVAL="${PIPELINE_INTERVAL_SECONDS:-10800}"
LAST_DIGEST_DATE=""
CYCLE_COUNT=0

git config core.fileMode false || true

if [ -n "${GITHUB_TOKEN:-}" ]; then
  git config user.name "cholofino-worker[bot]"
  git config user.email "tecnanosolution@gmail.com"
fi

while true; do
  HOUR=$((10#$(date +%H)))
  TODAY=$(date +%Y-%m-%d)

  if [ "$HOUR" -lt 6 ] || [ "$HOUR" -ge 22 ]; then
    echo "[$(date -Iseconds)] Descanso nocturno ($HOUR:00 ECT): pausa natural anti-spam hasta 06:00 ECT."
    sleep "$INTERVAL"
    continue
  fi

  CYCLE_COUNT=$((CYCLE_COUNT + 1))
  echo "[$(date -Iseconds)] === Nivel 1 (Docker Worker) ciclo #$CYCLE_COUNT ==="

  if [ -n "${GITHUB_TOKEN:-}" ]; then
    OLD_LOOP_HASH=$(sha256sum /app/scripts/worker-loop.sh 2>/dev/null | awk '{print $1}' || true)
    B64_AUTH=$(printf "x-access-token:%s" "$GITHUB_TOKEN" | base64 -w 0)
    git -c "http.extraheader=AUTHORIZATION: basic $B64_AUTH" pull --rebase origin main || echo "WARN: git pull fallo, continuando..."
    NEW_LOOP_HASH=$(sha256sum /app/scripts/worker-loop.sh 2>/dev/null | awk '{print $1}' || true)
    if [ -n "$OLD_LOOP_HASH" ] && [ -n "$NEW_LOOP_HASH" ] && [ "$OLD_LOOP_HASH" != "$NEW_LOOP_HASH" ] && [ "${WORKER_SELF_RELOADED:-0}" != "1" ]; then
      echo "[$(date -Iseconds)] worker-loop.sh actualizado desde GitHub: recargando proceso..."
      export WORKER_SELF_RELOADED=1
      exec bash /app/scripts/worker-loop.sh
    fi
    export WORKER_SELF_RELOADED=0
  fi

  # Alternar formato para evitar ráfagas repetitivas: impar = Video Broadcast Pro, par = Tarjeta web/RSS
  VIDEO_PUBLISHED_THIS_CYCLE=0
  if [ $((CYCLE_COUNT % 2)) -eq 1 ]; then
    DEFER_SEO_PING=true npm run pipeline:run -- --limit=1 --with-video && VIDEO_PUBLISHED_THIS_CYCLE=1 || echo "WARN: pipeline:run --with-video devolvio error"
  else
    DEFER_SEO_PING=true npm run pipeline:run -- --limit=1 || echo "WARN: pipeline:run devolvio error"
  fi
  npm run validate || echo "WARN: validate devolvio error"

  git add apps/web/src/content/news apps/web/public/images/news data/published-index.json data/used-images.json
  if ! git diff --staged --quiet; then
    git commit -m "chore(worker-l1): publicacion automatica Cholofino" || true
    if [ -n "${GITHUB_TOKEN:-}" ]; then
      B64_AUTH=$(printf "x-access-token:%s" "$GITHUB_TOKEN" | base64 -w 0)
      git -c "http.extraheader=AUTHORIZATION: basic $B64_AUTH" push origin main && npm run pipeline:ping-seo || echo "WARN: git push o ping-seo fallo"
    fi
  else
    echo "Sin notas nuevas para commit en este ciclo."
  fi

  if [ "$HOUR" -ge 19 ] && [ "$HOUR" -le 21 ] && [ "$LAST_DIGEST_DATE" != "$TODAY" ]; then
    if [ "$VIDEO_PUBLISHED_THIS_CYCLE" -eq 1 ]; then
      echo "Pausa natural de 8 min antes de Cuenca en 60 segundos para no pegar dos videos..."
      sleep 480
    fi
    echo "Generando y subiendo Cuenca en 60 segundos ($TODAY)..."
    npm run pipeline:digest-video && LAST_DIGEST_DATE="$TODAY" || echo "WARN: digest-video fallo"
  fi

  JITTER=$((300 + RANDOM % 900))
  TOTAL_SLEEP=$((INTERVAL + JITTER))
  echo "Durmiendo ${TOTAL_SLEEP}s (base=${INTERVAL}s + jitter=${JITTER}s) hasta el proximo ciclo..."
  sleep "$TOTAL_SLEEP"
done
