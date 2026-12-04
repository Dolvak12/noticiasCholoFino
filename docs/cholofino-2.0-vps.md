# Cholofino Noticias 2.0 — Jerarquía de Respaldo (Failover), Historias 9:16 y Crons cada 2 horas

## 1. Arquitectura de 4 Niveles (Respaldo automático si un nivel falla)

No se reemplaza ningún motor: todos conviven en **jerarquía de failover** usando `/api/health-monitor/` y control anti-duplicados:

| Nivel | Motor | Frecuencia | Qué publica | Cuándo entra |
| :--- | :--- | :--- | :--- | :--- |
| **Nivel 1 (Primario Cloud)** | **VPS Docker** (`docker-compose.n8n.yml`: `cholofino-worker` + `n8n`) | Cada **90 min** (`06:00–22:59 ECT`) | Web, tarjetas `-fb.jpg` e Historias `-story.jpg`, videos 9:16 MP4, `Cuenca en 60s`, **foto + video + 1er comentario + Historias** vía `n8n` o Zapier | Siempre activo 24/7 si levantas Docker en VPS gratuito (Oracle Cloud Always Free) |
| **Nivel 2 (Respaldo CI Cloud)** | **GitLab CI (`.gitlab-ci.yml`) / GitHub Actions** | Cada **2 horas** | Mismo pipeline completo (FFmpeg + Piper TTS + Video MP4 + Push) | Consulta `/api/health-monitor/`; si `hoursSinceLatestPubDate >= 1.5h`, toma el relevo |
| **Nivel 3 (Respaldo Serverless)** | **Vercel Cron (`/api/cron-news/`) + `cron-job.org` + Zapier** | `07:00 ECT` nativo + disparo gratis cada **90 min** | Reportajes web (6 fuentes verificadas) + fallback JPEG → Zapier foto + enlace + hashtags dinámicos | Publica si pasaron `>= 50 min` desde la última nota (evita chocar con N1/N2/N4) |
| **Nivel 4 (PC Local Cuenca)** | **Windows Task Scheduler** (`install-scheduler.ps1`) | **9 veces al día cada 2h** (`06:00` a `22:00 ECT`) | Web + `-fb.jpg` + `-story.jpg` + video 9:16 + `Cuenca en 60s` (`19:00–21:59`) | Corre sincronizando `git pull --rebase` primero cuando tu PC está encendida |

---

## 2. Qué se automatiza hoy en Facebook (`Posts`, `Videos`, `Historias`, `Hashtags`, `Comentarios`)

| Formato Facebook | Con Zapier actual (activo hoy) | Con `FB_PAGE_TOKEN` propio (en `Vercel` / `n8n` / `.env`) |
| :--- | :--- | :--- |
| **Post con tarjeta JPEG `<280 KB`** | ✅ Automático (`page_photo`) | ✅ Automático |
| **Video 9:16 + `Cuenca en 60s`** | ✅ Automático (`hook_v2` → `page_video` vía GitHub Releases) | ✅ Automático |
| **Hashtags dinámicos contextuales** | ✅ **5–6 hashtags reales** por nota desde RSS (`<category>`, `<cholofino:hashtags>` y entidades locales) | ✅ Igual |
| **Historias verticales 9:16 (`1080×1920 -story.jpg`)** | ❌ Zapier `FacebookV2CLIAPI` no tiene endpoint de Stories | ✅ Automático vía [`fbPublisher.ts`](../apps/pipeline/src/publish/fbPublisher.ts) y [`/api/fb-story/`](../api/fb-story.ts) (`/photos` + `/photo_stories`) |
| **Primer comentario con enlace** | ⚠️ Bloqueado por `appsecret_proof` de Zapier (enlace va limpio en el caption) | ✅ Automático vía [`fbPublisher.ts`](../apps/pipeline/src/publish/fbPublisher.ts), [`/api/fb-comment/`](../api/fb-comment.ts) o `n8n` |

---

## 3. Cómo activar cada nivel gratis (PC sin Docker)

> **Nota local**: este Windows actualmente no tiene instalado `docker`. Cuando quieras levantar Nivel 1 en un VPS gratis o instalar Docker Desktop en PC:
> `docker compose -f docker-compose.n8n.yml up -d --build`

### Nivel 2 gratis sin PC → GitLab CI (400 min/mes)
1. Importa `Dolvak12/noticiasCholoFino` en `gitlab.com`.
2. En **GitLab → Settings → CI/CD → Variables** agrega `GEMINI_API_KEY`, `GITHUB_TOKEN` y `ZAPIER_VIDEO_WEBHOOK_URL`.
3. En **Build → Pipeline schedules**, crea cron cada 2h (`15 11,13,15,17,19,21,23,1,3 * * *` en UTC = `06:15–22:15 ECT`). El `.gitlab-ci.yml` incluye el chequeo de failover para no gastar minutos cuando Nivel 1 ya publicó.

### Nivel 3 gratis sin PC → `cron-job.org` sobre Vercel (6 fuentes)
1. En `cron-job.org` crea un cron gratuito cada 90–120 minutos hacia:
   `https://cholofino-noticias.vercel.app/api/cron-news/`
2. Cabecera HTTP: `x-cholofino-secret: <tu CRON_SECRET>`

### Activar `FB_PAGE_TOKEN` permanente (Historias + Primer Comentario)
1. Entra a **Meta for Developers** (`https://developers.facebook.com/apps/`) y crea una App tipo **Business**.
2. En **Graph API Explorer** (`https://developers.facebook.com/tools/explorer/`), pide un User Token con:
   `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `pages_manage_engagement`.
3. Haz clic en **`(i)` → Abrir en Depurador de tokens de acceso → Ampliar token de acceso** (60 días).
4. En Explorer, con ese token ampliado ejecuta `GET me/accounts?fields=id,name,access_token`.
5. Copia el **`access_token` de `Cholofino Noticias` (`1540779625777323`)** (permanente).
6. Pega `FB_PAGE_TOKEN` en **Vercel → Environment Variables** y en tu `.env`. Con eso se habilitan automáticamente **`/api/fb-story/`**, **`/api/fb-comment/`** y la publicación directa desde el pipeline local o `n8n`.
