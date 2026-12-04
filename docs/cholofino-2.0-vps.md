# Cholofino Noticias 2.0 — Alternativas Gratis & Open Source y Token Permanente Meta

## 1. Alternativas 100% gratis y open source (Comparativa honesta)

| Qué reemplaza | Herramienta gratis / open source | Costo y cuota | Ventaja principal | Trampa / limitación real | Archivo listo en repo |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Opción 1 (GitHub Actions)** | **GitLab CI Shared Runners** | **$0** (400 min/mes) | Cron nativo en la nube para FFmpeg + Piper TTS + Video 9:16 | Al agotarse 400 min/mes (~200–250 corridas/mes) pide otro runner o esperar al mes siguiente | [`.gitlab-ci.yml`](../.gitlab-ci.yml) |
| **Opción 1 (Serverless Python + FFmpeg)** | **Modal** (`modal.Cron`) | **$30/mes gratis** | Ejecución por segundo sin mantener servidor Linux | Requiere tarjeta de crédito para verificar cuenta y hay que envolver el pipeline en Python | — |
| **Opción 2 (VPS 24/7 Docker)** | **Oracle Cloud Always Free (ARM)** | **$0 de por vida** (hasta 2–4 vCPU, 12–24 GB RAM) | Servidor completo con Docker + FFmpeg + `n8n` sin tope de minutos | Pide tarjeta (sin cobro) y cuesta conseguir stock ARM en algunas regiones; reclama VM si pasa 7 días con CPU < 20% | [`docker-compose.worker.yml`](../docker-compose.worker.yml) / [`docker-compose.n8n.yml`](../docker-compose.n8n.yml) |
| **Opción 2 (Contenedor sin tarjeta)** | **Hugging Face Spaces (Docker)** | **$0** (2 vCPU, 16 GB RAM) | No exige tarjeta de crédito para levantar Docker con FFmpeg | Se duerme tras 48h sin peticiones HTTP; requiere trigger externo (`cron-job.org`) para despertarlo | [`Dockerfile.worker`](../Dockerfile.worker) |
| **Multiplicador Vercel (sin PC)** | **cron-job.org** | **$0** (ilimitado) | Dispara `GET https://cholofino-noticias.vercel.app/api/cron-news/` 5–6 veces al día sin PC | Solo dispara notas web/RSS/foto en Vercel (no renderiza MP4 porque Vercel no tiene FFmpeg) | [`api/cron-news.ts`](../api/cron-news.ts) |
| **Zapier (sin bloqueo en 1er comentario)** | **n8n (Self-Hosted) + Meta Graph API** | **$0** (100% open source) | Sin límite de tareas y **sí permite publicar el 1er comentario** porque llamas directo a Meta con tu `FB_PAGE_TOKEN` sin `appsecret_proof` de Zapier | Requiere mantenerlo corriendo en Oracle Free Tier o un VPS barato | [`docker-compose.n8n.yml`](../docker-compose.n8n.yml) |
| **Zapier (alternativa MIT)** | **Activepieces / Postiz** | **$0** (MIT / AGPLv3) | Postiz da calendario visual + bandeja de comentarios; Activepieces conecta RSS y Facebook Pages con flujos simples | Requieren contenedor Docker propio (`docker compose`) | — |

---

## 2. Cómo activar GitLab CI gratis en 3 pasos (para videos sin PC)
1. Crea un repositorio espejo en `gitlab.com` (puedes importar `Dolvak12/noticiasCholoFino`).
2. En **GitLab → Settings → CI/CD → Variables** carga:
   - `GEMINI_API_KEY`
   - `GITHUB_TOKEN` (PAT con permiso `repo` para subir notas y MP4 Releases hacia GitHub)
   - `ZAPIER_VIDEO_WEBHOOK_URL` (`https://hooks.zapier.com/hooks/catch/29686246/5QyQFDnTuVvIwKmD/`)
3. En **Build → Pipeline schedules**, agrega tus horarios cron en Ecuador (ej. `45 10 * * *`, `45 16 * * *`, `30 0 * * *`). Listo: renderizado FFmpeg + Piper TTS 100% en la nube gratis.

---

## 3. Cómo levantar `cholofino-worker` + `n8n` (open source) en VPS gratis
En Oracle Cloud Always Free (Ubuntu/Debian ARM o x86 con Docker):

```bash
git clone https://github.com/Dolvak12/noticiasCholoFino.git
cd noticiasCholoFino
# Copia tu .env con GEMINI_API_KEY, GITHUB_TOKEN, ZAPIER_VIDEO_WEBHOOK_URL y FB_PAGE_TOKEN
docker compose -f docker-compose.n8n.yml up -d --build
```

- El worker renderiza noticias + videos MP4 cada 4 horas (y `Cuenca en 60 segundos` a las 19:00 ECT).
- `n8n` queda en `http://<IP_VPS>:5678` listo para publicar fotos, videos y el **primer comentario automático** directo con tu `FB_PAGE_TOKEN` sin pagar Zapier.

---

## 4. Cómo obtener un `FB_PAGE_TOKEN` permanente para comentarios automáticos
Zapier (`FacebookV2CLIAPI`) no expone `/comments` y `sdk.fetch` falla por `appsecret_proof` de Zapier. Con un `FB_PAGE_TOKEN` propio funciona directo en [`api/fb-comment.ts`](../api/fb-comment.ts), [`fbPublisher.ts`](../apps/pipeline/src/publish/fbPublisher.ts) o `n8n`:

1. Entra a **Meta for Developers** (`https://developers.facebook.com/apps/`) y crea una App tipo **Negocios / Business**.
2. Ve a **Graph API Explorer** (`https://developers.facebook.com/tools/explorer/`):
   - Selecciona tu App y pide **User Access Token** con: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `pages_manage_engagement`.
3. Haz clic en **`(i)` → Abrir en Depurador de tokens de acceso → Ampliar token de acceso** (genera token largo de 60 días).
4. En Graph API Explorer pega ese token ampliado y ejecuta `GET me/accounts?fields=id,name,access_token`.
5. Copia el **`access_token` de Cholofino Noticias (`1540779625777323`)** (ese Page Token **no expira**).
6. Cárgalo en **Vercel → Environment Variables → `FB_PAGE_TOKEN`** y en tu `.env`.

---

### 5. Cómo multiplicar gratis Vercel Cron de 1 a 5–6 veces al día (sin PC)
Vercel Hobby permite solo 1 cron por día para noticias (`0 12 * * *` = `07:00 ECT`). Puedes disparar [`/api/cron-news/`](../api/cron-news.ts) gratis cada 3–4 horas con **cron-job.org**:
- URL: `https://cholofino-noticias.vercel.app/api/cron-news/`
- Header: `x-cholofino-secret: <tu CRON_SECRET>` (o `Authorization: Bearer <tu CRON_SECRET>`)
- Horarios sugeridos (hora Ecuador ECT): `06:00`, `09:30`, `13:00`, `16:30`, `20:00`.
