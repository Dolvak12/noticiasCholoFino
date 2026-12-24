#!/usr/bin/env bash
# Vigía rápido de YouTube (Cholofino v7): cada ~3 min detecta videos nuevos, transcribe y deja noticias filtradas en el buzón.
# No publica ni hace commits: el worker principal (worker-loop.sh) se despierta con out/wake o out/wake-urgent y publica.
set -uo pipefail
export TZ="${TZ:-America/Guayaquil}"
cd /app

INTERVAL="${YT_WATCH_INTERVAL_SECONDS:-180}"
LOCK="/app/apps/pipeline/out/yt-watch.lock"
mkdir -p /app/apps/pipeline/out

while true; do
  # flock evita dos vigías en paralelo si worker-loop.sh se recarga con exec.
  flock -n "$LOCK" bash /app/scripts/tarea.sh npm run --silent pipeline:yt-watch || echo "[$(date -Iseconds)] WARN: yt-watch devolvio error"
  sleep $((INTERVAL + RANDOM % 25))
done
