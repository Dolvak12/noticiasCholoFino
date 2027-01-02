#!/usr/bin/env bash
set -euo pipefail
export TZ="${TZ:-America/Guayaquil}"

cd /app

# Nivel 1 de jerarquía: programación por horarios pico Cuenca/Ecuador (06:00-00:00 ECT) y silencio nocturno (00:00-06:00 ECT)
INTERVAL="${PIPELINE_INTERVAL_SECONDS:-7200}"
QUIET_UNTIL="${QUIET_UNTIL_HOUR:-6}"
OUTBOX_MID_INTERVAL_SECONDS="${OUTBOX_MID_INTERVAL_SECONDS:-1800}"

# Techo de heap V8 para VM de 952 MiB en Oracle: fuerza GC a tiempo y evita OOM-kill / swap thrashing
NODE_HEAP_MB="${NODE_MAX_OLD_SPACE_MB:-448}"
case "${NODE_OPTIONS:-}" in
  *--max-old-space-size*) ;;
  *) export NODE_OPTIONS="${NODE_OPTIONS:+${NODE_OPTIONS} }--max-old-space-size=${NODE_HEAP_MB}" ;;
esac

# El video usa memoria de librerías en C y Rust, que por defecto se queda reservada después de usarla. Con esto vuelve
# al sistema en cuanto se libera, y queda disponible para ffmpeg.
export MALLOC_ARENA_MAX="${MALLOC_ARENA_MAX:-2}"
export MALLOC_TRIM_THRESHOLD_="${MALLOC_TRIM_THRESHOLD_:-131072}"
export MALLOC_MMAP_THRESHOLD_="${MALLOC_MMAP_THRESHOLD_:-131072}"

# Bloquear formato de video legado ('legacy') y Remotion retirado: forzar 'editorial'
if [ "${VIDEO_ENGINE:-}" = "legacy" ] || [ "${VIDEO_ENGINE:-}" = "remotion" ] || [ -z "${VIDEO_ENGINE:-}" ]; then
  export VIDEO_ENGINE="editorial"
fi

# Cooldowns por defecto (120m regular / 30m breaking / 5m violencia) y tope diario FB=8;
# respeta overrides explícitos distintos.
if [ -z "${FB_MAX_DAILY_POSTS:-}" ]; then
  export FB_MAX_DAILY_POSTS="8"
fi
if [ -z "${FB_MIN_POST_GAP_MINUTES:-}" ]; then
  export FB_MIN_POST_GAP_MINUTES="120"
fi
if [ "${FB_BREAKING_MIN_GAP_MINUTES:-}" = "45" ] || [ -z "${FB_BREAKING_MIN_GAP_MINUTES:-}" ]; then
  export FB_BREAKING_MIN_GAP_MINUTES="30"
fi
if [ -z "${FB_VIOLENCE_MIN_GAP_MINUTES:-}" ]; then
  export FB_VIOLENCE_MIN_GAP_MINUTES="5"
fi

# Migrar en caliente tope diario ilimitado previo (0 -> 14 notas curadas/día con escalonamiento horario)
# sin recrear el contenedor en Oracle; respeta overrides explícitos distintos o ALLOW_UNLIMITED_DAILY_ARTICLES=true.
if [ "${ALLOW_UNLIMITED_DAILY_ARTICLES:-false}" != "true" ] && { [ "${MAX_DAILY_ARTICLES:-}" = "0" ] || [ -z "${MAX_DAILY_ARTICLES:-}" ]; }; then
  export MAX_DAILY_ARTICLES="14"
fi
export ENABLE_HOURLY_PACING="${ENABLE_HOURLY_PACING:-true}"

# Autocorrección de edge-tts (>=7.4.2) si el contenedor aún corre sobre una imagen previa
if command -v python3 >/dev/null 2>&1; then
  if ! python3 -c "import sys; from importlib.metadata import version; v = tuple(int(x) for x in version('edge-tts').split('.')[:3]); sys.exit(0 if v >= (7, 4, 2) else 1)" 2>/dev/null; then
    echo "[$(date -Iseconds)] Actualizando edge-tts>=7.4.2 y yt-dlp en caliente..."
    python3 -m pip install --break-system-packages -q -U "edge-tts>=7.4.2" yt-dlp || true
  fi
fi
LAST_DIGEST_DATE=""
LAST_INSIGHTS_DATE=""
LAST_AUTONOMOUS_PULSE_DATE=""
LAST_CUENCA_GEO_DATE=""
LAST_PULSE_DATE=""
LAST_YT_SLOT=""
CYCLE_COUNT=0
LAST_WAS_VIDEO=0

git config core.fileMode false || true
# Si GitLab publicó a la vez, git une los dos trabajos con este programa en lugar de detenerse (ver .gitattributes).
git config merge.cholofino.name "Unir noticias y estado de dos servidores" || true
git config merge.cholofino.driver "node /app/scripts/fusionar-estado.mjs %O %A %B %P" || true

# Ninguna tarea puede detener al worker: pasado su límite se corta y el ciclo sigue.
con_limite() { timeout -k 60 "$1" bash /app/scripts/tarea.sh "${@:2}"; }

if [ -n "${GITHUB_TOKEN:-}" ]; then
  # Con el repositorio privado, Vercel gratis solo publica lo que firma la cuenta dueña (correo privado de GitHub).
  git config user.name "cholofino-worker[bot]"
  git config user.email "135841023+Dolvak12@users.noreply.github.com"
fi

alert() {
  echo "[$(date -Iseconds)] ALERTA: $1"
  if [ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${TELEGRAM_ADMIN_CHAT_ID:-}" ]; then
    ALERT_TEXT="[Cholofino worker] $1" node -e "
      fetch('https://api.telegram.org/bot'+process.env.TELEGRAM_BOT_TOKEN+'/sendMessage',{method:'POST',
        headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(6000),
        body:JSON.stringify({chat_id:process.env.TELEGRAM_ADMIN_CHAT_ID,text:process.env.ALERT_TEXT})}).catch(()=>{})
    " 2>/dev/null || true
  fi
}

# El mismo aviso como mucho una vez cada 2 horas.
alert_espaciada() {
  local marca="/app/apps/pipeline/out/aviso-$1"
  if [ -f "$marca" ] && [ $(($(date +%s) - $(cat "$marca" 2>/dev/null || echo 0))) -lt 7200 ]; then
    echo "[$(date -Iseconds)] ALERTA (ya avisada): $2"
    return 0
  fi
  mkdir -p /app/apps/pipeline/out && date +%s > "$marca" || true
  alert "$2"
}

# Devuelve 0 solo si data/outbox.json cambió en campos de publicación reales (no solo updatedAt/lastError/attempts).
outbox_has_meaningful_change() {
  if [ ! -f data/outbox.json ]; then
    return 1
  fi
  node -e "
    const { execFileSync } = require('node:child_process');
    const fs = require('node:fs');
    const keyFields = (x) => [
      x?.id || x?.slug || '',
      x?.status || '',
      x?.postId || '',
      x?.videoUrl || '',
      x?.commentId || '',
      x?.storyId || '',
      x?.dispatchedAt || ''
    ].join('|');
    const cur = JSON.parse(fs.readFileSync('data/outbox.json', 'utf8'));
    if (!Array.isArray(cur)) process.exit(0);
    let prev;
    try {
      const raw = execFileSync('git', ['show', 'HEAD:data/outbox.json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      prev = JSON.parse(raw);
    } catch {
      process.exit(0);
    }
    if (!Array.isArray(prev) || prev.length !== cur.length) process.exit(0);
    const prevSet = new Set(prev.map(keyFields));
    const changed = cur.some((x) => !prevSet.has(keyFields(x)));
    process.exit(changed ? 0 : 1);
  " 2>/dev/null
}

# Devuelve 0 si main trae cambios del motor que este worker aún no tiene. Las publicaciones propias
# (apps/web, data) no cuentan. Se consulta cada 5 min: una mejora entra sola, sin esperar el ciclo de 2 horas.
motor_actualizado() {
  [ -n "${GITHUB_TOKEN:-}" ] || return 1
  local b64_auth
  b64_auth=$(printf "x-access-token:%s" "$GITHUB_TOKEN" | base64 -w 0)
  timeout 60 git -c "http.extraheader=AUTHORIZATION: basic $b64_auth" fetch -q origin main 2>/dev/null || return 1
  [ -n "$(git diff --name-only HEAD...origin/main -- apps/pipeline/src packages/shared/src scripts/worker-loop.sh 2>/dev/null)" ] || return 1
  # Una versión despierta al worker una sola vez. Si no pudo tomarla, no repite el ciclo cada 5 minutos.
  local version
  version=$(git rev-parse origin/main 2>/dev/null || true)
  [ "$version" != "${VERSION_INTENTADA:-}" ] || return 1
  VERSION_INTENTADA="$version"
}

# Duerme hasta N segundos, pero despierta antes si el vigía de YouTube dejó noticias nuevas (out/wake),
# despierta de inmediato ante noticias urgentes/violentas (out/wake-urgent), y cada 30 min vacía pendientes del outbox.
sleep_or_wake() {
  local remaining="$1"
  local min_wake="${2:-0}"
  local elapsed=0
  local wake="/app/apps/pipeline/out/wake"
  local wake_urgent="/app/apps/pipeline/out/wake-urgent"
  while [ "$remaining" -gt 0 ]; do
    if [ -f "$wake_urgent" ] && [ "$elapsed" -ge 60 ]; then
      rm -f "$wake_urgent" "$wake"
      echo "[$(date -Iseconds)] Despertado INMEDIATO por noticia urgente/violenta de YouTube (tras ${elapsed}s)."
      return 0
    fi
    if [ "$elapsed" -gt 0 ] && [ $((elapsed % 300)) -eq 0 ] && [ $((10#$(date +%H))) -ge "$QUIET_UNTIL" ] && motor_actualizado; then
      echo "[$(date -Iseconds)] Despertado por una versión nueva del motor en GitHub (tras ${elapsed}s)."
      return 0
    fi
    if [ -f "$wake" ] && [ "$elapsed" -ge "$min_wake" ]; then
      rm -f "$wake"
      echo "[$(date -Iseconds)] Despertado por el vigía de YouTube: hay noticias nuevas en el buzón (tras ${elapsed}s)."
      return 0
    fi
    if [ "$elapsed" -gt 0 ] && [ $((elapsed % OUTBOX_MID_INTERVAL_SECONDS)) -eq 0 ]; then
      local cur_hour=$((10#$(date +%H)))
      if [ "$cur_hour" -ge "$QUIET_UNTIL" ] && node -e "try{const fs=require('fs');const d=JSON.parse(fs.readFileSync('data/outbox.json','utf8'));process.exit(Array.isArray(d)&&d.some(x=>x&&(x.status==='pending'||x.status==='posted_needs_comment'||x.status==='posted_needs_story'))?0:1)}catch{process.exit(1)}" 2>/dev/null; then
        if [ -n "${GITHUB_TOKEN:-}" ]; then
          local b64_auth ahead
          b64_auth=$(printf "x-access-token:%s" "$GITHUB_TOKEN" | base64 -w 0)
          timeout 300 git -c "http.extraheader=AUTHORIZATION: basic $b64_auth" fetch origin main 2>/dev/null || true
          ahead=$(git rev-list --count origin/main..HEAD 2>/dev/null || echo 0)
          if [ "${ahead:-0}" -eq 0 ]; then
            git merge --ff-only origin/main >/dev/null 2>&1 || true
          fi
        fi
        echo "[$(date -Iseconds)] Revisión intermedia de Outbox ($((OUTBOX_MID_INTERVAL_SECONDS / 60)) min): despachando pendientes/urgentes..."
        con_limite 25m npm run pipeline:flush-outbox || echo "WARN: flush-outbox intermedio devolvio error"
        if outbox_has_meaningful_change || ! git diff --quiet -- apps/web/src/content/news data/published-index.json 2>/dev/null || [ -n "$(git ls-files --others --exclude-standard -- apps/web/src/content/news 2>/dev/null)" ]; then
          for p in apps/web/src/content/news data/outbox.json data/published-index.json; do
            [ -e "$p" ] && git add -- "$p" || true
          done
          if ! git diff --staged --quiet; then
            git commit -m "chore(worker-l1): actualizar outbox y estado FB [skip ci]" || true
            push_main_safe "outbox-mid" || true
          fi
        else
          echo "[$(date -Iseconds)] Outbox intermedio sin cambios de publicación reales (solo reintento/updatedAt); omitiendo commit/push."
        fi
      fi
    fi
    sleep 20
    remaining=$((remaining - 20))
    elapsed=$((elapsed + 20))
  done
}

# Vigía rápido de YouTube en paralelo (una sola instancia, sobrevive al exec de recarga).
start_yt_watch() {
  [ "${YT_WATCH_ENABLED:-true}" = "false" ] && return 0
  local pidfile="/app/apps/pipeline/out/yt-watch-loop.pid"
  mkdir -p /app/apps/pipeline/out
  if [ -f "$pidfile" ] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
    return 0
  fi
  bash /app/scripts/yt-watch-loop.sh >> /app/apps/pipeline/out/yt-watch.log 2>&1 &
  echo $! > "$pidfile"
  echo "[$(date -Iseconds)] Vigía YouTube iniciado (pid $!)."
}

push_main_safe() {
  local label="$1"
  if [ -z "${GITHUB_TOKEN:-}" ]; then
    return 0
  fi
  local b64_auth choque=""
  b64_auth=$(printf "x-access-token:%s" "$GITHUB_TOKEN" | base64 -w 0)
  local attempt=1
  while [ "$attempt" -le 3 ]; do
    if ! timeout 300 git -c "http.extraheader=AUTHORIZATION: basic $b64_auth" pull --rebase --autostash origin main; then
      choque=$(git diff --name-only --diff-filter=U 2>/dev/null | head -5 | tr '\n' ' ')
      git rebase --abort 2>/dev/null || true
      echo "WARN: git pull --rebase fallo ($label, intento $attempt): ${choque:-sin conexion}"
    fi
    if timeout 300 git -c "http.extraheader=AUTHORIZATION: basic $b64_auth" push origin main; then
      rm -f /app/apps/pipeline/out/aviso-subida
      return 0
    fi
    echo "WARN: git push fallo ($label, intento $attempt); reintentando..."
    sleep 3
    attempt=$((attempt + 1))
  done
  echo "WARN: git push $label fallo tras 3 intentos"
  alert_espaciada subida "No puedo subir a GitHub: $(git rev-list --count origin/main..HEAD 2>/dev/null || echo '?') cambios guardados solo en el servidor. ${choque:+Chocan: $choque}No recrees el contenedor: se perderian."
  return 1
}

count_published_today_ec() {
  node -e "try{const fs=require('fs');const d=JSON.parse(fs.readFileSync('data/published-index.json','utf8'));const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Guayaquil'});const today=fmt.format(new Date());let n=0;for(const x of d){if(!x||x.isUpdate)continue;const raw=typeof x.firstPublishedAt==='string'?x.firstPublishedAt.trim():(typeof x.publishedAt==='string'?x.publishedAt.trim():'');if(raw){const dt=new Date(raw);if(!Number.isNaN(dt.getTime())){if(fmt.format(dt)===today)n++;continue}}if(typeof x.slug==='string'&&x.slug.startsWith(today+'-'))n++}console.log(n)}catch{console.log(0)}" 2>/dev/null || echo 0
}

should_run_video_cycle() {
  node -e "try{const fs=require('fs');const d=JSON.parse(fs.readFileSync('data/outbox.json','utf8'));const arr=(Array.isArray(d)?d:[]).filter(x=>x&&x.status!=='failed');const now=Date.now();const hasPlayableVideo=(x)=>{if(typeof x.nativeVideoUrl==='string'&&x.nativeVideoUrl.trim().toLowerCase().startsWith('https://'))return true;const p=typeof x.videoPath==='string'?x.videoPath.trim():'';if(!p)return false;if(fs.existsSync(p))return true;const norm=p.split(String.fromCharCode(92)).join('/');const idx=norm.indexOf('apps/');return idx>=0&&fs.existsSync(norm.slice(idx));};const pendingVids=arr.filter(x=>x.status==='pending'&&x.mode==='video'&&Number.isFinite(Date.parse(x.createdAt||''))&&(now-Date.parse(x.createdAt))<6*3600000&&hasPlayableVideo(x));const disp=arr.filter(x=>['done','posted_needs_comment','posted_needs_story'].includes(x.status)).sort((a,b)=>(Date.parse(b.updatedAt||b.createdAt||'')||0)-(Date.parse(a.updatedAt||a.createdAt||'')||0));const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Guayaquil'});const todayEc=fmt.format(new Date(now));const hourEc=Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/Guayaquil',hour:'2-digit',hour12:false}).format(new Date(now)))%24;const fbMax=process.env.FB_MAX_DAILY_POSTS==='0'?0:Math.max(1,Number.parseInt(process.env.FB_MAX_DAILY_POSTS||'8',10)||8);const regToday=disp.filter(x=>!x.breakingOverflowEligible&&!x.videoOnly&&(()=>{const ms=Date.parse(x.updatedAt||x.createdAt||'');return Number.isFinite(ms)&&fmt.format(new Date(ms))===todayEc})()).length;if(fbMax>0&&regToday>=fbMax&&hourEc<19){console.log(0);process.exit(0)}if(fbMax>=3&&regToday>=fbMax-1&&hourEc<18&&pendingVids.length>=1){console.log(0);process.exit(0)}const lastWasVid=disp[0]?.mode==='video';if(pendingVids.length>=2||(pendingVids.length===1&&lastWasVid)){console.log(0);process.exit(0)}console.log(!lastWasVid?1:0)}catch{console.log(process.argv[1]==='0'?1:0)}" "${LAST_WAS_VIDEO:-0}" 2>/dev/null || { [ "${LAST_WAS_VIDEO:-0}" -eq 0 ] && echo 1 || echo 0; }
}

start_yt_watch

# Siembra idempotente de los 7 portales sin RSS en changedetection.io (best-effort, no bloquea el arranque)
if [ -n "${CHANGEDETECTION_BASE_URL:-}" ]; then
  (sleep 10 && npm run seed:changedetection --workspace=@cholofino/pipeline || true) >> /app/apps/pipeline/out/changedetection-seed.log 2>&1 &
fi

STARTED_LOOP_HASH=$(sha256sum /app/scripts/worker-loop.sh 2>/dev/null | awk '{print $1}' || true)

while true; do
  start_yt_watch
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    OLD_LOOP_HASH=$(sha256sum /app/scripts/worker-loop.sh 2>/dev/null | awk '{print $1}' || true)
    B64_AUTH=$(printf "x-access-token:%s" "$GITHUB_TOKEN" | base64 -w 0)
    git rebase --abort 2>/dev/null || true
    timeout 300 git -c "http.extraheader=AUTHORIZATION: basic $B64_AUTH" fetch origin main || echo "WARN: git fetch fallo, continuando..."
    AHEAD_COUNT=$(git rev-list --count origin/main..HEAD 2>/dev/null || echo 0)
    if [ "${AHEAD_COUNT:-0}" -gt 0 ]; then
      echo "[$(date -Iseconds)] Detectados ${AHEAD_COUNT} commits locales sin subir; intentando rebase y push antes de sincronizar..."
      push_main_safe "recuperacion" || true
      AHEAD_COUNT=$(git rev-list --count origin/main..HEAD 2>/dev/null || echo 0)
    fi
    if [ "${AHEAD_COUNT:-0}" -gt 0 ]; then
      # Nunca reset --hard con trabajo sin subir: borraría notas, índice y outbox y provocaría republicaciones.
      echo "WARN: ${AHEAD_COUNT} commits sin subir; se omite el reset para no perder el índice."
    else
      timeout 300 git -c "http.extraheader=AUTHORIZATION: basic $B64_AUTH" fetch origin main && \
        git reset --hard origin/main || echo "WARN: git sync fallo, continuando..."
    fi
    NEW_LOOP_HASH=$(sha256sum /app/scripts/worker-loop.sh 2>/dev/null | awk '{print $1}' || true)
    REF_LOOP_HASH="${STARTED_LOOP_HASH:-$OLD_LOOP_HASH}"
    if [ -n "$REF_LOOP_HASH" ] && [ -n "$NEW_LOOP_HASH" ] && [ "$REF_LOOP_HASH" != "$NEW_LOOP_HASH" ] && [ "${WORKER_SELF_RELOADED:-0}" != "1" ]; then
      echo "[$(date -Iseconds)] worker-loop.sh actualizado desde GitHub: recargando proceso..."
      export WORKER_SELF_RELOADED=1
      exec bash /app/scripts/worker-loop.sh
    fi
    export WORKER_SELF_RELOADED=0
  fi

  HOUR=$((10#$(date +%H)))
  TODAY=$(date +%Y-%m-%d)

  if [ ! -f data/autonomous-pulse-state.json ] && [ "$LAST_AUTONOMOUS_PULSE_DATE" != "$TODAY" ]; then
    echo "[$(date -Iseconds)] Bootstrap inicial de pulso autónomo 2027 (sembrando Supabase 005 y digest Nivel C)..."
    if con_limite 10m npm run pipeline:autonomous-pulse; then
      LAST_AUTONOMOUS_PULSE_DATE="$TODAY"
    else
      echo "WARN: bootstrap autonomous-pulse fallo"
      LAST_AUTONOMOUS_PULSE_DATE="$TODAY"
    fi
    if [ -e data/autonomous-pulse-state.json ]; then
      git add data/autonomous-pulse-state.json || true
      if ! git diff --staged --quiet; then
        git commit -m "chore(worker-l1): bootstrap pulso autonomo 2027 [skip ci]" || true
        push_main_safe "bootstrap-pulso" || true
      fi
    fi
  fi

  if [ ! -f data/cuenca-streets-osm.json ] && [ "${LAST_CUENCA_GEO_DATE:-}" != "$TODAY" ]; then
    echo "[$(date -Iseconds)] Bootstrap inicial de callejero OSM de Cuenca y fotos abiertas CC BY-SA en VPS..."
    if con_limite 10m npm run pipeline:sync-cuenca-geo; then
      LAST_CUENCA_GEO_DATE="$TODAY"
    else
      echo "WARN: bootstrap sync-cuenca-geo fallo"
      LAST_CUENCA_GEO_DATE="$TODAY"
    fi
    for p in data/cuenca-streets-osm.json data/cuenca-open-photos-manifest.json data/radar-cuenca-snapshot.json; do
      [ -e "$p" ] && git add -- "$p" || true
    done
    if ! git diff --staged --quiet; then
      git commit -m "chore(worker-l1): callejero OSM Cuenca y manifiesto abierto [skip ci]" || true
      push_main_safe "bootstrap-cuenca-geo" || true
    fi
  fi

  if [ "$HOUR" -lt "$QUIET_UNTIL" ]; then
    CYCLE_COUNT=$((CYCLE_COUNT + 1))
    echo "[$(date -Iseconds)] === Nivel 1 (Modo Nocturno · Solo Urgencias) ciclo #$CYCLE_COUNT (${HOUR}:00 ECT) ==="
    MAX_DAILY_ARTICLES="${MAX_DAILY_ARTICLES:-14}" ENABLE_HOURLY_PACING="true" DEFER_SEO_PING=true DEFER_SOCIAL_PUBLISH=true con_limite 60m npm run pipeline:run -- --limit="${WEB_NIGHT_LIMIT:-1}" || echo "WARN: pipeline:run nocturno devolvio error"
    con_limite 5m npm run validate || echo "WARN: validate nocturno devolvio error"
    mkdir -p apps/web/public/audio/news
    for p in apps/web/src/content/news apps/web/public/images/news apps/web/public/audio data/published-index.json data/used-images.json data/outbox.json data/video-brand-memory.json data/editorial-quality-memory.json data/editorial-queue.json data/people-bank.json; do
      [ -e "$p" ] && git add -- "$p" || true
    done
    if ! git diff --staged --quiet; then
      if git diff --staged --name-only | grep -q '^apps/web/'; then
        git commit -m "chore(worker-l1): publicacion nocturna web 24/7" || true
      else
        git commit -m "chore(worker-l1): actualizar indices nocturnos [skip ci]" || true
      fi
      push_main_safe "nocturno" || true
    else
      echo "Sin notas nuevas en ciclo nocturno 24/7 ($HOUR:00 ECT)."
    fi
    SLEEP_NIGHT=3600
    JITTER_NIGHT=$((120 + RANDOM % 180))
    TOTAL_NIGHT=$((SLEEP_NIGHT + JITTER_NIGHT))
    echo "[$(date -Iseconds)] Web 24/7 nocturno ($HOUR:00 ECT · FB en pausa hasta ${QUIET_UNTIL}:00 ECT): proximo chequeo en ${TOTAL_NIGHT}s."
    sleep_or_wake "$TOTAL_NIGHT" 600
    continue
  fi

  CYCLE_COUNT=$((CYCLE_COUNT + 1))
  echo "[$(date -Iseconds)] === Nivel 1 (Docker Worker) ciclo #$CYCLE_COUNT (${HOUR}:00 ECT) ==="

  MAX_DAILY="${MAX_DAILY_ARTICLES:-14}"
  export MAX_DAILY_ARTICLES="$MAX_DAILY"
  export ENABLE_HOURLY_PACING="${ENABLE_HOURLY_PACING:-true}"
  PRE_PUBLISHED_TODAY=$(count_published_today_ec)
  PRE_TARGET_BY_HOUR=$(node -e "const h=$HOUR,m=Number('${MAX_DAILY}');console.log(m>0?Math.min(m,Math.max(2,Math.ceil((Math.max(0,Math.min(17,h-5))/17)*m))):0)" 2>/dev/null || echo 0)
  RUN_LIMIT="${WEB_MAX_ARTICLES_PER_CYCLE:-2}"
  VIDEO_RUN_LIMIT="${WEB_VIDEO_MAX_ARTICLES_PER_CYCLE:-1}"

  # Alternancia persistente 1:1 Video/Post basada en outbox.json (inmune a reinicios)
  VIDEO_PUBLISHED_THIS_CYCLE=0
  WANT_VIDEO=$(should_run_video_cycle)
  if [ "$WANT_VIDEO" -eq 1 ]; then
    DEFER_SEO_PING=true DEFER_SOCIAL_PUBLISH=true con_limite 60m npm run pipeline:run -- --limit="$VIDEO_RUN_LIMIT" --with-video && VIDEO_PUBLISHED_THIS_CYCLE=1 || echo "WARN: pipeline:run --with-video devolvio error"
    if [ "$VIDEO_PUBLISHED_THIS_CYCLE" -eq 1 ]; then
      LAST_WAS_VIDEO=1
    fi
  else
    DEFER_SEO_PING=true DEFER_SOCIAL_PUBLISH=true con_limite 60m npm run pipeline:run -- --limit="$RUN_LIMIT" || { echo "WARN: pipeline:run devolvio error"; alert "pipeline:run fallo en ciclo #$CYCLE_COUNT"; }
    LAST_WAS_VIDEO=0
  fi

  YT_SLOT=""
  if [ "$HOUR" -ge 7 ] && [ "$HOUR" -le 8 ]; then
    YT_SLOT="morning"
  elif [ "$HOUR" -ge 12 ] && [ "$HOUR" -le 13 ]; then
    YT_SLOT="noon"
  elif [ "$HOUR" -ge 19 ] && [ "$HOUR" -le 20 ]; then
    YT_SLOT="evening"
  fi
  # El radar viejo (3 franjas/día, 1 video = 1 nota) solo corre si el vigía v7 está apagado.
  if [ "${YT_WATCH_ENABLED:-true}" = "false" ] && [ -n "$YT_SLOT" ] && [ "$LAST_YT_SLOT" != "${TODAY}-${YT_SLOT}" ]; then
    echo "Ejecutando Radar YouTube/Shorts Cuenca/Ecuador ($TODAY · $YT_SLOT)..."
    DEFER_SOCIAL_PUBLISH=true con_limite 60m npm run pipeline:youtube -- --with-video && LAST_YT_SLOT="${TODAY}-${YT_SLOT}" || echo "WARN: youtube radar fallo"
  fi
  con_limite 5m npm run validate || echo "WARN: validate devolvio error"
  find /app/apps/pipeline/out/videos -type f -name '*.mp4' -mtime +7 -delete 2>/dev/null || true

  CYCLE_PUBLISHED=0
  mkdir -p apps/web/public/audio/news
  for p in apps/web/src/content/news apps/web/public/images/news apps/web/public/audio data/published-index.json data/used-images.json data/pulse-state.json data/digest-state.json data/outbox.json data/video-brand-memory.json data/editorial-quality-memory.json data/editorial-queue.json data/people-bank.json; do
    [ -e "$p" ] && git add -- "$p" || true
  done
  if ! git diff --staged --quiet; then
    CYCLE_PUBLISHED=1
    if git diff --staged --name-only | grep -q '^apps/web/'; then
      git commit -m "chore(worker-l1): publicacion automatica Cholofino" || true
    else
      git commit -m "chore(worker-l1): actualizar indices [skip ci]" || true
    fi
    push_main_safe "inicial" || true
  else
    echo "Sin notas nuevas para commit en este ciclo."
  fi

  # Despachar Outbox después de subir a GitHub: espera HTTP 200 real en Vercel antes de publicar en FB + 1er comentario garantizado
  con_limite 25m npm run pipeline:flush-outbox || echo "WARN: flush-outbox devolvio error"
  # published-index va también aquí: las actualizaciones anexadas registran su URL en el índice.
  # Siempre [skip ci] para evitar doble despliegue en Vercel tras el commit inicial de la misma nota.
  if outbox_has_meaningful_change || ! git diff --quiet -- apps/web/src/content/news data/published-index.json 2>/dev/null || [ -n "$(git ls-files --others --exclude-standard -- apps/web/src/content/news 2>/dev/null)" ]; then
    for p in apps/web/src/content/news data/outbox.json data/published-index.json; do
      [ -e "$p" ] && git add -- "$p" || true
    done
    if ! git diff --staged --quiet; then
      git commit -m "chore(worker-l1): actualizar outbox y estado FB [skip ci]" || true
      push_main_safe "outbox" || true
    fi
  else
    echo "[$(date -Iseconds)] Outbox post-ciclo sin cambios de publicación reales; omitiendo commit/push."
  fi

  con_limite 5m npm run pipeline:healthcheck || echo "WARN: healthcheck fallo"

  # Agrupar estado diario (pulso, digest e insights) en un único commit+push con [skip ci].
  DAILY_STATE_CHANGED=0
  if [ "$HOUR" -ge 16 ] && [ "$HOUR" -le 17 ] && [ "$LAST_PULSE_DATE" != "$TODAY" ]; then
    if [ "$VIDEO_PUBLISHED_THIS_CYCLE" -eq 1 ]; then
      echo "Pausa natural de 5 min antes de Pulso Ciudadano para no juntar dos publicaciones..."
      sleep 300
    fi
    echo "Publicando Pulso Ciudadano de Cuenca ($TODAY)..."
    con_limite 15m npm run pipeline:community-pulse && LAST_PULSE_DATE="$TODAY" || echo "WARN: community-pulse fallo"
    [ -e data/pulse-state.json ] && git add data/pulse-state.json && DAILY_STATE_CHANGED=1 || true
  fi

  if [ "$HOUR" -ge 19 ] && [ "$HOUR" -le 21 ] && [ "$LAST_DIGEST_DATE" != "$TODAY" ]; then
    if [ "$VIDEO_PUBLISHED_THIS_CYCLE" -eq 1 ]; then
      echo "Pausa natural de 8 min antes de Cuenca en 60 segundos para no pegar dos videos..."
      sleep 480
    fi
    echo "Generando y subiendo Cuenca en 60 segundos ($TODAY)..."
    con_limite 60m npm run pipeline:digest-video && LAST_DIGEST_DATE="$TODAY" || echo "WARN: digest-video fallo"
    [ -e data/digest-state.json ] && git add data/digest-state.json && DAILY_STATE_CHANGED=1 || true
  fi

  if [ "$HOUR" -ge 20 ] && [ "$HOUR" -le 22 ] && [ "$LAST_INSIGHTS_DATE" != "$TODAY" ]; then
    echo "Recolectando métricas de retención Reels en Meta ($TODAY)..."
    con_limite 10m npm run pipeline:video-insights && LAST_INSIGHTS_DATE="$TODAY" || echo "WARN: video-insights fallo"
    [ -e data/video-insights.json ] && git add data/video-insights.json && DAILY_STATE_CHANGED=1 || true
    [ -e data/video-brand-memory.json ] && git add data/video-brand-memory.json && DAILY_STATE_CHANGED=1 || true
  fi

  if { [ ! -f data/autonomous-pulse-state.json ] || { [ "$HOUR" -ge 20 ] && [ "$HOUR" -le 22 ]; }; } && [ "$LAST_AUTONOMOUS_PULSE_DATE" != "$TODAY" ]; then
    echo "Ejecutando pulso autónomo diario de inteligencia (Observatorio + Investigaciones, $TODAY)..."
    if con_limite 10m npm run pipeline:autonomous-pulse; then
      LAST_AUTONOMOUS_PULSE_DATE="$TODAY"
    else
      echo "WARN: autonomous-pulse fallo"
      LAST_AUTONOMOUS_PULSE_DATE="$TODAY"
    fi
    [ -e data/autonomous-pulse-state.json ] && git add data/autonomous-pulse-state.json && DAILY_STATE_CHANGED=1 || true
    for p in data/cuenca-streets-osm.json data/cuenca-open-photos-manifest.json data/radar-cuenca-snapshot.json; do
      [ -e "$p" ] && git add -- "$p" && DAILY_STATE_CHANGED=1 || true
    done
  fi

  # Refresco semanal fail-open de contratos SERCOP Cuenca (domingo 06:00-08:59 ECT o archivo > 7 días)
  CONTRATOS_FILE="apps/web/src/content/contratos.json"
  CONTRATOS_STALE=0
  if [ -f "$CONTRATOS_FILE" ]; then
    CONTRATOS_AGE_S=$(( $(date +%s) - $(stat -c %Y "$CONTRATOS_FILE" 2>/dev/null || echo 0) ))
    if [ "$CONTRATOS_AGE_S" -ge 604800 ]; then
      CONTRATOS_STALE=1
    fi
  fi
  DOW=$(date +%u)
  if { [ "$CONTRATOS_STALE" -eq 1 ] || { [ "$DOW" -eq 7 ] && [ "$HOUR" -ge 6 ] && [ "$HOUR" -le 8 ]; }; } && [ "${LAST_CONTRATOS_DATE:-}" != "$TODAY" ]; then
    echo "Refrescando contratos SERCOP de Cuenca ($TODAY)..."
    if con_limite 25m npm run pipeline:contratos; then
      LAST_CONTRATOS_DATE="$TODAY"
    else
      echo "WARN: pipeline:contratos fallo; se conserva la version anterior"
      LAST_CONTRATOS_DATE="$TODAY"
    fi
    for p in apps/web/src/content/contratos.json data/sercop-document-candidates.json; do
      [ -e "$p" ] && git add -- "$p" && DAILY_STATE_CHANGED=1 || true
    done
  fi

  if [ "$DAILY_STATE_CHANGED" -eq 1 ] && ! git diff --staged --quiet; then
    if git diff --staged --name-only | grep -q '^data/pulse-state\.json$' && ! git diff --staged --name-only | grep -qE '^data/(digest-state|video-insights|video-brand-memory)\.json$'; then
      DAILY_COMMIT_MSG="chore(worker-l1): registrar pulso ciudadano [skip ci]"
    elif git diff --staged --name-only | grep -q '^data/digest-state\.json$' && ! git diff --staged --name-only | grep -qE '^data/(pulse-state|video-insights|video-brand-memory)\.json$'; then
      DAILY_COMMIT_MSG="chore(worker-l1): registrar resumen diario [skip ci]"
    elif git diff --staged --name-only | grep -qE '^data/(video-insights|video-brand-memory)\.json$' && ! git diff --staged --name-only | grep -qE '^data/(pulse-state|digest-state)\.json$'; then
      DAILY_COMMIT_MSG="chore(worker-l1): actualizar metricas de retencion Reels [skip ci]"
    else
      DAILY_COMMIT_MSG="chore(worker-l1): registrar estado diario (pulso/digest/insights) [skip ci]"
    fi
    git commit -m "$DAILY_COMMIT_MSG" || true
    push_main_safe "estado-diario" || true
  fi

  PUBLISHED_TODAY=$(count_published_today_ec)
  MIN_WAKE=0

  if [ "$CYCLE_PUBLISHED" -eq 0 ] && { [ "$MAX_DAILY" -eq 0 ] || [ "$PUBLISHED_TODAY" -lt "$MAX_DAILY" ]; }; then
    STEP_BASE=1800
    JITTER=$((RANDOM % 180))
    TOTAL_SLEEP=$((STEP_BASE + JITTER))
    echo "Ciclo sin nota nueva ($PUBLISHED_TODAY/$MAX_DAILY hoy): reintentando en ${TOTAL_SLEEP}s (~30 min)..."
  elif [ "$MAX_DAILY" -gt 0 ] && [ "$PUBLISHED_TODAY" -ge "$MAX_DAILY" ]; then
    if [ "$HOUR" -lt 21 ]; then
      STEP_BASE=3600
    else
      STEP_BASE=5400
    fi
    JITTER=$((180 + RANDOM % 180))
    MIN_WAKE=900
    TOTAL_SLEEP=$((STEP_BASE + JITTER))
    echo "Tope diario alcanzado (${PUBLISHED_TODAY}/${MAX_DAILY}): manteniendo outbox y especiales cada ~1h (${TOTAL_SLEEP}s)."
  else
    if [ "$HOUR" -ge 6 ] && [ "$HOUR" -le 14 ]; then
      STEP_BASE=6600
    elif [ "$HOUR" -ge 15 ] && [ "$HOUR" -le 23 ]; then
      STEP_BASE=7200
    else
      STEP_BASE="$INTERVAL"
    fi
    if [ "$MAX_DAILY" -eq 0 ]; then
      STEP_BASE="${WEB_DAY_INTERVAL_SECONDS:-2400}"
    fi
    TARGET_BY_HOUR=$(node -e "const h=$HOUR,m=Number('${MAX_DAILY}');console.log(m>0?Math.min(m,Math.max(0,Math.floor((Math.max(0,Math.min(16,h-6))/16)*m))):0)" 2>/dev/null || echo 0)
    if [ "$MAX_DAILY" -gt 0 ] && [ "$HOUR" -ge 9 ] && [ "$HOUR" -le 22 ] && [ "$((TARGET_BY_HOUR - PUBLISHED_TODAY))" -ge 2 ]; then
      STEP_BASE=4800
      echo "Recuperacion de constancia activada (${PUBLISHED_TODAY}/${MAX_DAILY} vs meta=${TARGET_BY_HOUR}): intervalo ajustado a ~1h 20m."
    fi
    JITTER=$((300 + RANDOM % 300))
    MIN_WAKE="${MIN_WAKE_SECONDS:-900}"
    TOTAL_SLEEP=$((STEP_BASE + JITTER))
    echo "Durmiendo ${TOTAL_SLEEP}s (franja=${STEP_BASE}s + jitter=${JITTER}s, min_wake=${MIN_WAKE}s, hoy=${PUBLISHED_TODAY}/${MAX_DAILY}) hasta el proximo ciclo..."
  fi
  sleep_or_wake "$TOTAL_SLEEP" "$MIN_WAKE"
done
