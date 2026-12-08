#!/usr/bin/env bash
set -euo pipefail
export TZ="${TZ:-America/Guayaquil}"

cd /app

# Nivel 1 de jerarquía: programación por horarios pico Cuenca/Ecuador (05:00-22:00 ECT) y silencio nocturno anti-spam
INTERVAL="${PIPELINE_INTERVAL_SECONDS:-5100}"
LAST_DIGEST_DATE=""
LAST_PULSE_DATE=""
LAST_YT_DATE=""
CYCLE_COUNT=0
LAST_WAS_VIDEO=0

git config core.fileMode false || true

if [ -n "${GITHUB_TOKEN:-}" ]; then
  git config user.name "cholofino-worker[bot]"
  git config user.email "tecnanosolution@gmail.com"
fi

while true; do
  HOUR=$((10#$(date +%H)))
  TODAY=$(date +%Y-%m-%d)

  if [ "$HOUR" -lt 5 ] || [ "$HOUR" -ge 22 ]; then
    NOW_EPOCH=$(date +%s)
    if [ "$HOUR" -ge 22 ]; then
      TARGET_EPOCH=$(date -d "tomorrow 05:00" +%s 2>/dev/null || echo $((NOW_EPOCH + 25200)))
    else
      TARGET_EPOCH=$(date -d "05:00" +%s 2>/dev/null || echo $((NOW_EPOCH + 3600)))
    fi
    SLEEP_NIGHT=$((TARGET_EPOCH - NOW_EPOCH))
    if [ "$SLEEP_NIGHT" -lt 300 ]; then
      SLEEP_NIGHT=300
    fi
    JITTER_NIGHT=$((RANDOM % 300))
    TOTAL_NIGHT=$((SLEEP_NIGHT + JITTER_NIGHT))
    echo "[$(date -Iseconds)] Descanso nocturno ($HOUR:00 ECT): pausa exacta hasta ~05:00 ECT (${TOTAL_NIGHT}s)."
    sleep "$TOTAL_NIGHT"
    continue
  fi

  CYCLE_COUNT=$((CYCLE_COUNT + 1))
  echo "[$(date -Iseconds)] === Nivel 1 (Docker Worker) ciclo #$CYCLE_COUNT (${HOUR}:00 ECT) ==="

  if [ -n "${GITHUB_TOKEN:-}" ]; then
    OLD_LOOP_HASH=$(sha256sum /app/scripts/worker-loop.sh 2>/dev/null | awk '{print $1}' || true)
    B64_AUTH=$(printf "x-access-token:%s" "$GITHUB_TOKEN" | base64 -w 0)
    git rebase --abort 2>/dev/null || true
    git -c "http.extraheader=AUTHORIZATION: basic $B64_AUTH" fetch origin main && \
      git reset --hard origin/main || echo "WARN: git sync fallo, continuando..."
    NEW_LOOP_HASH=$(sha256sum /app/scripts/worker-loop.sh 2>/dev/null | awk '{print $1}' || true)
    if [ -n "$OLD_LOOP_HASH" ] && [ -n "$NEW_LOOP_HASH" ] && [ "$OLD_LOOP_HASH" != "$NEW_LOOP_HASH" ] && [ "${WORKER_SELF_RELOADED:-0}" != "1" ]; then
      echo "[$(date -Iseconds)] worker-loop.sh actualizado desde GitHub: recargando proceso..."
      export WORKER_SELF_RELOADED=1
      exec bash /app/scripts/worker-loop.sh
    fi
    export WORKER_SELF_RELOADED=0
  fi

  # Horarios pico audiovisuales en Ecuador: 07-08h, 12-13h y 18-21h (nunca dos videos seguidos)
  IS_PEAK_VIDEO=0
  if [ "$HOUR" -eq 7 ] || [ "$HOUR" -eq 8 ] || [ "$HOUR" -eq 12 ] || [ "$HOUR" -eq 13 ] || [ "$HOUR" -ge 18 ]; then
    IS_PEAK_VIDEO=1
  fi

  VIDEO_PUBLISHED_THIS_CYCLE=0
  if [ "$LAST_WAS_VIDEO" -eq 0 ] && { [ "$IS_PEAK_VIDEO" -eq 1 ] || [ $((CYCLE_COUNT % 2)) -eq 1 ]; }; then
    DEFER_SEO_PING=true DEFER_SOCIAL_PUBLISH=true npm run pipeline:run -- --limit=1 --with-video && VIDEO_PUBLISHED_THIS_CYCLE=1 || echo "WARN: pipeline:run --with-video devolvio error"
    LAST_WAS_VIDEO=1
  else
    DEFER_SEO_PING=true DEFER_SOCIAL_PUBLISH=true npm run pipeline:run -- --limit=1 || echo "WARN: pipeline:run devolvio error"
    LAST_WAS_VIDEO=0
  fi
  if [ "$HOUR" -ge 11 ] && [ "$HOUR" -le 12 ] && [ "$LAST_YT_DATE" != "$TODAY" ]; then
    echo "Ejecutando Radar YouTube/Shorts Cuenca/Ecuador ($TODAY)..."
    DEFER_SOCIAL_PUBLISH=true npm run pipeline:youtube -- --with-video && LAST_YT_DATE="$TODAY" || echo "WARN: youtube radar fallo"
  fi
  npm run validate || echo "WARN: validate devolvio error"
  find /app/apps/pipeline/out/videos -type f -name '*.mp4' -mtime +7 -delete 2>/dev/null || true

  CYCLE_PUBLISHED=0
  mkdir -p apps/web/public/audio/news
  git add apps/web/src/content/news apps/web/public/images/news apps/web/public/audio data/published-index.json data/used-images.json data/pulse-state.json data/outbox.json data/editorial-queue.json 2>/dev/null || true
  if ! git diff --staged --quiet; then
    CYCLE_PUBLISHED=1
    git commit -m "chore(worker-l1): publicacion automatica Cholofino" || true
    if [ -n "${GITHUB_TOKEN:-}" ]; then
      B64_AUTH=$(printf "x-access-token:%s" "$GITHUB_TOKEN" | base64 -w 0)
      git -c "http.extraheader=AUTHORIZATION: basic $B64_AUTH" push origin main || echo "WARN: git push inicial fallo"
    fi
  else
    echo "Sin notas nuevas para commit en este ciclo."
  fi

  # Despachar Outbox después de subir a GitHub: espera HTTP 200 real en Vercel antes de publicar en FB + 1er comentario garantizado
  npm run pipeline:flush-outbox || echo "WARN: flush-outbox devolvio error"
  git add apps/web/src/content/news data/outbox.json 2>/dev/null || true
  if ! git diff --staged --quiet; then
    git commit -m "chore(worker-l1): actualizar outbox y estado FB" || true
    if [ -n "${GITHUB_TOKEN:-}" ]; then
      B64_AUTH=$(printf "x-access-token:%s" "$GITHUB_TOKEN" | base64 -w 0)
      git -c "http.extraheader=AUTHORIZATION: basic $B64_AUTH" push origin main || echo "WARN: git push outbox fallo"
    fi
  fi

  if [ "$HOUR" -ge 16 ] && [ "$HOUR" -le 17 ] && [ "$LAST_PULSE_DATE" != "$TODAY" ]; then
    if [ "$VIDEO_PUBLISHED_THIS_CYCLE" -eq 1 ]; then
      echo "Pausa natural de 5 min antes de Pulso Ciudadano para no juntar dos publicaciones..."
      sleep 300
    fi
    echo "Publicando Pulso Ciudadano de Cuenca ($TODAY)..."
    npm run pipeline:community-pulse && LAST_PULSE_DATE="$TODAY" || echo "WARN: community-pulse fallo"
    git add data/pulse-state.json 2>/dev/null || true
    if ! git diff --staged --quiet; then
      git commit -m "chore(worker-l1): registrar pulso ciudadano" || true
      if [ -n "${GITHUB_TOKEN:-}" ]; then
        B64_AUTH=$(printf "x-access-token:%s" "$GITHUB_TOKEN" | base64 -w 0)
        git -c "http.extraheader=AUTHORIZATION: basic $B64_AUTH" push origin main || echo "WARN: git push pulso fallo"
      fi
    fi
  fi

  if [ "$HOUR" -ge 19 ] && [ "$HOUR" -le 21 ] && [ "$LAST_DIGEST_DATE" != "$TODAY" ]; then
    if [ "$VIDEO_PUBLISHED_THIS_CYCLE" -eq 1 ]; then
      echo "Pausa natural de 8 min antes de Cuenca en 60 segundos para no pegar dos videos..."
      sleep 480
    fi
    echo "Generando y subiendo Cuenca en 60 segundos ($TODAY)..."
    npm run pipeline:digest-video && LAST_DIGEST_DATE="$TODAY" || echo "WARN: digest-video fallo"
  fi

  MAX_DAILY="${MAX_DAILY_ARTICLES:-11}"
  PUBLISHED_TODAY=$(node -e "try{const fs=require('fs');const d=JSON.parse(fs.readFileSync('data/published-index.json','utf8'));const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Guayaquil'});const today=fmt.format(new Date());let n=0;for(const x of d){if(!x)continue;const raw=typeof x.publishedAt==='string'?x.publishedAt.trim():'';if(raw){const dt=new Date(raw);if(!Number.isNaN(dt.getTime())){if(fmt.format(dt)===today)n++;continue}}if(typeof x.slug==='string'&&x.slug.startsWith(today+'-'))n++}console.log(n)}catch{console.log(0)}" 2>/dev/null || echo 0)

  if [ "$CYCLE_PUBLISHED" -eq 0 ] && [ "$PUBLISHED_TODAY" -lt "$MAX_DAILY" ]; then
    STEP_BASE=1800
    JITTER=$((RANDOM % 180))
    TOTAL_SLEEP=$((STEP_BASE + JITTER))
    echo "Ciclo sin nota nueva ($PUBLISHED_TODAY/$MAX_DAILY hoy): reintentando en ${TOTAL_SLEEP}s (~30 min)..."
  else
    if [ "$HOUR" -ge 5 ] && [ "$HOUR" -le 9 ]; then
      STEP_BASE=4500
    elif [ "$HOUR" -ge 10 ] && [ "$HOUR" -le 14 ]; then
      STEP_BASE=4500
    elif [ "$HOUR" -ge 15 ] && [ "$HOUR" -le 21 ]; then
      STEP_BASE=5100
    else
      STEP_BASE="$INTERVAL"
    fi
    TARGET_BY_HOUR=$(node -e "const h=$HOUR,m=Number('${MAX_DAILY}');console.log(Math.min(m,Math.max(0,Math.floor(((h-5)/16)*m))))" 2>/dev/null || echo 0)
    if [ "$HOUR" -ge 8 ] && [ "$HOUR" -le 21 ] && [ "$((TARGET_BY_HOUR - PUBLISHED_TODAY))" -ge 2 ]; then
      STEP_BASE=2700
      echo "Recuperacion de constancia activada (${PUBLISHED_TODAY}/${MAX_DAILY} vs meta=${TARGET_BY_HOUR}): intervalo ajustado a ~45 min."
    fi
    JITTER=$((300 + RANDOM % 300))
    TOTAL_SLEEP=$((STEP_BASE + JITTER))
    echo "Durmiendo ${TOTAL_SLEEP}s (franja=${STEP_BASE}s + jitter=${JITTER}s, hoy=${PUBLISHED_TODAY}/${MAX_DAILY}) hasta el proximo ciclo..."
  fi
  sleep "$TOTAL_SLEEP"
done
