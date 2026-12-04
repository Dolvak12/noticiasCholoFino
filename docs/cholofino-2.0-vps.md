# Cholofino Noticias 2.0 — Videos 24/7 en la Nube y Token Permanente de Meta

## 1. Cómo resolver la automatización de vídeos 24/7 en la nube

Tienes **2 rutas listas** en este repositorio para no depender de que tu PC en Cuenca esté encendida:

### Opción A — GitHub Actions (ya actualizado en `.github/workflows/auto-publish.yml`)
1. Ingresa a `https://github.com/settings/billing` y resuelve el bloqueo pendiente de facturación/cuota de GitHub Actions.
2. En **GitHub → Settings → Secrets and variables → Actions**, agrega los secretos:
   - `GEMINI_API_KEY`
   - `ZAPIER_VIDEO_WEBHOOK_URL` (`https://hooks.zapier.com/hooks/catch/29686246/5QyQFDnTuVvIwKmD/`)
3. Con eso habilitado, GitHub Actions ejecuta **4 veces al día** FFmpeg + Piper TTS, sube el MP4 al Release `videos-latest`, dispara Zapier hacia Facebook Pages y actualiza la web en Vercel.

### Opción B — VPS Docker 24/7 (Oracle Cloud Free Tier ARM = USD 0/mes o Hetzner CX22)
Este proyecto incluye `Dockerfile.worker`, `docker-compose.worker.yml` y `scripts/worker-loop.sh`:

```bash
git clone https://github.com/Dolvak12/noticiasCholoFino.git
cd noticiasCholoFino
cp .env.example .env  # o copia tu .env con GEMINI_API_KEY, GITHUB_TOKEN y ZAPIER_VIDEO_WEBHOOK_URL
docker compose -f docker-compose.worker.yml up -d --build
```

El contenedor se encarga cada 4 horas de sincronizar `main`, generar notas con portada JPEG y video 9:16 con Piper TTS + karaoke, subir el MP4 a GitHub Releases + Zapier Webhook, y compilar `Cuenca en 60 segundos` a las 19:00 ECT.

---

## 2. Cómo obtener un `FB_PAGE_TOKEN` permanente para habilitar el Primer Comentario

Zapier (`FacebookV2CLIAPI`) no expone `/comments` y Meta bloquea `sdk.fetch` porque firma `appsecret_proof` para el token de usuario de Zapier. Para publicar el enlace en el **primer comentario** sin conflicto, el proyecto incluye:
- Local/Worker: `apps/pipeline/src/publish/fbPublisher.ts`
- Nube (Vercel): `POST /api/fb-comment/` (`api/fb-comment.ts`)

Pasos para obtener tu `FB_PAGE_TOKEN` que **no caduca**:
1. Entra a **Meta for Developers** (`https://developers.facebook.com/apps/`) y crea una App tipo **Business**.
2. Agrega el producto **Facebook Login for Business** (o usa **Graph API Explorer** en `https://developers.facebook.com/tools/explorer/`).
3. En **Graph API Explorer**:
   - Selecciona tu App y pide **User Access Token** con los permisos:
     - `pages_show_list`
     - `pages_read_engagement`
     - `pages_manage_posts`
     - `pages_manage_engagement`
4. Convierte ese token corto en un **User Token de larga duración (60 días)** haciendo clic en el icono `(i)` junto al token → **"Abrir en depurador de tokens de acceso"** → **"Ampliar token de acceso"**.
5. Vuelve a Graph API Explorer, pega ese token largo en *Access Token*, consulta `GET me/accounts?fields=id,name,access_token`, y copia el **`access_token` de la página `Cholofino Noticias` (`1540779625777323`)**.
   *(Un Page Token generado a partir de un User Token de larga duración **no expira** mientras no revoques permisos).*
6. Pega ese valor en:
   - **Vercel → Project Settings → Environment Variables**: `FB_PAGE_TOKEN` (Production)
   - Tu `.env` local / VPS: `FB_PAGE_TOKEN=...`
7. Cuando conectes un paso Webhook POST en Zapier hacia `https://cholofino-noticias.vercel.app/api/fb-comment/` con `Authorization: Bearer <tu CRON_SECRET>` y JSON `{ "postId": "<post_id>", "articleUrl": "<url>" }`, el comentario se publicará directo sin bloqueo de `appsecret_proof`.

---

## 3. Monitoreo y alertas por Telegram
- Salud en tiempo real: `GET https://cholofino-noticias.vercel.app/api/health-monitor/`
- Registro automático de fallos: `data/publish-failures.json` (actualizado por `/api/cron-news/` cuando falla algún paso).
- Si agregas `TELEGRAM_BOT_TOKEN` y `TELEGRAM_ADMIN_CHAT_ID` en **Vercel Environment Variables**, recibirás alertas automáticas en Telegram ante cualquier caída de RSS o del cron.
