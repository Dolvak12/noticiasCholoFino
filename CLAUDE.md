# `CLAUDE.md` — Manual Maestro de Ingeniería, Operación y Contexto de Cholofino Noticias

> **Nota sobre el nombre del archivo:** El estándar oficial que leen automáticamente agentes de código (Claude Code, Antigravity, etc.) y desarrolladores al abrir el repositorio es `CLAUDE.md` en la raíz (sin punto inicial).

Este documento explica **todo lo que es Cholofino Noticias hoy**, de dónde viene, cómo está construido por dentro, cómo funciona su motor editorial y visual, qué herramientas externas (MCPs, plugins y skills) se usaron para operarlo, qué reglas son intocables y cuál es su estado real al **6 de diciembre de 2026**.

---

## 1. Qué es Cholofino Noticias y su evolución real (Oct 2024 → Dic 2026)

Cholofino Noticias (`https://cholofino-noticias.vercel.app`) es un **diario digital hiperlocal para Cuenca, Azuay y el Ecuador**, diseñado para operar de forma continua (24/7), resiliente y con bajo costo de infraestructura.

| Etapa | Qué era en ese momento | Capacidad real |
| :--- | :--- | :--- |
| **Primer Cholofino (2024)** | Sitio estático artesanal (13 archivos HTML/CSS) | Maquetación manual sin pipeline, sin automatización ni distribución |
| **Versión intermedia (Cholofino 2.0)** | Migración inicial a Astro + VPS + n8n + pruebas en Netlify/GitLab | Primeras automatizaciones, pero con imágenes repetidas, claves opcionales y `cholofino-n8n` consumiendo RAM en el VPS |
| **Cholofino actual (Dic 2026, base `01fa29c`)** | **Monorepo TypeScript (`Astro 5 + Tailwind CSS v4 + Pipeline Node + 7 Serverless APIs Vercel + Worker Docker 24/7 en Oracle VPS + GitHub Actions failover`)** | Ingesta ética multi-fuente, prioridad `.gob.ec`, motor visual anti-repetición (`dHash` 1000 + Wikimedia + Pixabay + Esri + Cloudflare Workers AI + Satori), Radio Cholofino MP3 (Piper TTS), Reels 9:16 (FFmpeg), publicación a Web/Facebook, analítica sin cookies y endurecimiento fail-closed |

---

## 2. Arquitectura del monorepo y mapa de archivos clave

```text
cholofino/
├── packages/shared/          # Contratos Zod, filtro geográfico, sanitización, fechas es-EC y política editorial
├── apps/web/                 # Sitio estático Astro 5 + Tailwind CSS v4 (desplegado en Vercel)
├── apps/pipeline/            # Pipeline editorial, IA con guardrails, motor visual, TTS, Reels y tests
├── api/                      # 7 funciones serverless en Vercel (webhooks, cron, TTS, stories, monitor)
├── data/                     # Estado persistente ligero (índice, outbox, hashes visuales, estado de pulso)
├── docs/                     # Documentación de VPS y Facebook (cholofino-2.0-vps.md, FACEBOOK_SETUP_Y_AUTOMATIZACION.md)
├── scripts/                  # Scripts de worker VPS, bootstrap Oracle, Brave CDP, Windows scheduler y Telegram
├── .github/workflows/        # ci.yml, auto-publish.yml, reel-ingest.yml
├── docker-compose.n8n.yml    # Definición de contenedores (solo levantar cholofino-worker; NO n8n)
├── Dockerfile.worker         # Imagen Docker ARM/AMD64 con Node, FFmpeg y Piper TTS
├── vercel.json               # Configuración de build estático, rutas serverless y crons
└── CLAUDE.md                 # Este manual
```

### Desglose por módulo

- **`packages/shared/src/`**
  - `schemas/`: `article.ts`, `source.ts`, `sponsor.ts` (validación estricta con Zod).
  - `editorial/policy.ts`: utilidades de política editorial compartida.
  - `security/sanitize.ts`: limpieza HTML/texto y prevención de inyecciones.
  - `utils/date.ts`: formateo de fechas en zona `America/Guayaquil`.
- **`apps/web/src/pages/`**
  - Portada y taxonomía: `index.astro`, `[categoria]/index.astro`, `noticias/[slug].astro`, `cuenca-hoy/index.astro`, `resumen-diario/index.astro`, `tema/[tag].astro`, `buscar/index.astro`.
  - Multimedia y guías evergreen: `videos/index.astro`, `envivo/index.astro`, `guias/` (`tranvia-cuenca.astro`, `servicios-etapa-centrosur-cuenca.astro`, `rutas-cuenca-guayaquil.astro`, `telefonos-emergencia-cuenca.astro`, `tramites-municipio-cuenca-azuay.astro`).
  - Transparencia, marca e institucional: `sobre.astro` (incluye sección `#ia`), `contacto.astro`, `privacidad.astro`, `terminos.astro`, `marca/index.astro`, `404.astro`.
  - Feeds e índices máquina: `rss.xml.ts`, `rss-fallback.xml.ts`, `sitemap.xml.ts`, `news-sitemap.xml.ts`, `robots.txt.ts`, `search-index.json.ts`, `llms.txt.ts`, `llms-full.txt.ts`.
- **`apps/pipeline/src/`**
  - `ingest/`: `sources.ts`, `fetcher.ts`, `rssIngestor.ts`, `googleNewsRadar.ts`, `youtubeRadar.ts`, `enricher.ts`, `robots.ts`.
  - `ai/`: `provider.ts` (multi-LLM), `paraphraser.ts`, `guard.ts`.
  - `media/`: motor visual, tarjetas sociales, audio y video (detallado en la sección 3).
  - `publish/`: `webPublisher.ts`, `fbPublisher.ts`, `telegramPublisher.ts`, `outbox.ts`, `videoCloudUpload.ts`.
  - `store/stateStore.ts`: lectura/escritura del estado en `data/`.
  - `__tests__/core.test.ts`: suite base de pruebas unitarias.
  - **6 caminos que pueden publicar noticias en el sistema:**
    1. `apps/pipeline/src/run.ts` (corrida estándar del worker cada `10800` s = 3 h, o bajo demanda).
    2. `apps/pipeline/src/runYoutube.ts` (radar de videos/boletines en YouTube).
    3. `apps/pipeline/src/runTopic.ts` (coberturas por tema específico).
    4. `apps/pipeline/src/runReelUrl.ts` (ingesta a partir de URL/Reel).
    5. `apps/pipeline/src/publishCommunityPulse.ts` (pulso comunitario).
    6. `api/cron-news.ts` (endpoint serverless de respaldo en Vercel).
- **`api/` (7 funciones serverless en Vercel)**
  - `cron-news.ts`: respaldo editorial serverless protegido con `CRON_SECRET`.
  - `fb-comment.ts`: primer comentario en publicaciones de Facebook protegido con secreto.
  - `fb-story.ts`: publicación de Stories en Facebook protegida con secreto.
  - `fb-messenger.ts`: webhook de Messenger con validación HMAC-SHA256 sobre bytes crudos.
  - `telegram-webhook.ts`: bot editorial para aprobar/descartar notas en cuarentena.
  - `tts.ts`: síntesis de voz con validación estricta de origen (`Origin`/`Referer`).
  - `health-monitor.ts`: monitoreo de salud y variables cargadas en el entorno.
- **`data/`**
  - `published-index.json`: índice histórico de noticias publicadas (anti-duplicación y conteo diario).
  - `used-images.json`: historial de hasta **1000** hashes `dHash` y URLs ya utilizadas.
  - `outbox.json`: cola de salida hacia redes sociales / reintentos de primer comentario o video.
  - `pulse-state.json` y `video-brand-memory.json`: estado operativo de pulso y memoria visual de video.

---

## 3. Ingeniería del pipeline editorial y motor multimedia

### 3.1 Reglas editoriales e ingesta
1. **Prioridad de fuentes (`ingest/enricher.ts`):** las fuentes oficiales ecuatorianas (`.gob.ec`, `.net.ec`, `.edu.ec`) reciben ventaja temporal (`36 h`) sobre medios comerciales.
2. **Limpieza de atribuciones (`ingest/googleNewsRadar.ts`):** función `cleanSourceAttribution` elimina sufijos basura como `" on MSN"`.
3. **Filtro geográfico y anti-duplicados (`packages/shared` + `data/published-index.json`):** descarta noticias ajenas a Cuenca/Azuay/interés nacional pertinente y evita repetir URLs o títulos ya publicados.
4. **Tope diario y formato social:** `MAX_DAILY_ARTICLES` (valor base `6`) y límite de `fbCaption <= 420` caracteres (`ai/paraphraser.ts`).
5. **Compuerta de crimen y sucesos policiales:**
   - **En `main` (`01fa29c`):** implementada en `apps/pipeline/src/run.ts` (desactiva retratos automáticos y retiene notas sensibles para revisión en Telegram).
   - **Ampliación en PR `#1` (`feat/t1-editorial-policy`, listo para merge):** unifica la compuerta de crimen y el tope diario compartido (`data/published-index.json`) para los **6 caminos de publicación** y amplía las raíces ecuatorianas de detección (`aprehendid`, `prision preventiva`, `sentenci`, `robo`, `asalt`, `femicid`, `violac`, `arma`, `atropell`) evaluando título + resumen.

### 3.2 Motor visual anti-repetición (`apps/pipeline/src/media/`)
Para impedir que dos noticias salgan con la misma foto de portada:

1. **Deduplicación perceptual (`imageDedup.ts`):**
   - Calcula **dHash de 64 bits** de la imagen descargada/generada.
   - Compara con distancia de Hamming (`<= 8` se considera duplicado/reencuadre) contra todas las portadas existentes y el historial de **1000** registros en `data/used-images.json`.
2. **Cascada visual ordenada (`visualResolver.ts`):**
   1. Foto oficial verificada del dominio `.gob.ec` fuente (cuando aporta imagen útil).
   2. Retrato de figura/entidad (`entityPortraitResolver.ts`) — **desactivado automáticamente** en notas de crimen, policía o sucesos.
   3. Búsqueda de stock y archivo georreferenciado:
      - **Wikimedia Commons `geosearch` (`provider.ts`)** usando geocodificación cacheada de barrios/lugares de Cuenca (`geocodeCuencaLocation`).
      - **Pixabay API (`pixabayClient.ts`)** con caché obligatoria de 24 h en `apps/pipeline/out/cache/pixabay-cache.json`.
      - **Pexels** y **Openverse** como respaldo de stock.
   4. **Mapas satelitales reales (`osmMapGenerator.ts`):** teselas **Esri World Imagery** con zoom inteligente (`13`, `14` o `15` según escala del lugar/vía en Cuenca) y atribución `© Esri · World Imagery`, más respaldo OpenStreetMap.
   5. **Ilustración editorial IA (`aiEditorialImageGenerator.ts`):**
      - Proveedor principal: **Cloudflare Workers AI** modelo `@cf/black-forest-labs/flux-1-schnell` enviando payload `{ prompt }` (sin `num_steps`, que produce HTTP 400 error `5006` en ese modelo).
      - Incluye guardrails éticos estrictos (prohibición de rostros reales, violencia explícita o placas identificables), verificación de calidad visual mediante **Gemini Vision QA** y verificación `dHash`.
      - Gemini Image queda opt-in detrás de `ENABLE_GEMINI_IMAGE=true` (para evitar errores `429` de cuota gratuita).
      - Pollinations sin autenticar fue **eliminado** del flujo estándar por errores `402` y marcas de agua rechazadas por Gemini Vision QA.
   6. **Placa editorial Satori única (`editorialFallbackCover.ts`):** último recurso garantizado con tipografía y composición única (nunca deja una nota sin portada ni reutiliza un placeholder genérico).

### 3.3 Audio, video y tarjetas sociales
- **Radio Cholofino MP3 (`generateArticleAudios.ts`):** generación de audio locutado en español con **Piper TTS**.
- **Reels 9:16 (`generateVideo.ts`, `videoDirector.ts`, `generateDigestVideo.ts`):** ensamblaje de video vertical con **FFmpeg** para noticias individuales y resumen diario.
- **Tarjetas sociales (`cardGenerator.ts`, `generateCards.ts`, `generateSponsorAds.ts`):** renderizado vectorial con **Satori + Resvg + Sharp**.

---

## 4. Seguridad, privacidad y transparencia

- **Endpoints Fail-Closed + comparación en tiempo constante (`timingSafeEqual`):**
  - `api/cron-news.ts`, `api/fb-comment.ts` y `api/fb-story.ts` rechazan con `401` si falta el secreto o no coincide.
  - `api/fb-messenger.ts` responde `503` si no está configurado `FB_APP_SECRET`, desactiva `bodyParser` (`export const config = { api: { bodyParser: false } }`) y calcula `HMAC-SHA256` sobre el **`Buffer` crudo** del request antes de parsear JSON.
- **Protección de `/api/tts` (`api/tts.ts`):**
  - Función `isAllowedTtsOrigin` valida coincidencia **exacta de hostname** (no `includes()`), y rechaza con `403` peticiones sin `Origin`/`Referer` o con dominios parecidos.
- **Anti-XSS:**
  - En `apps/web/src/layouts/BaseLayout.astro`: los 5 bloques `<script type="application/ld+json">` escapan `<` como `\u003c`.
  - En PR `#3` (`fix/t4-remove-define-vars-xss`, pendiente de merge): se elimina todo uso de `define:vars` de Astro en `apps/web/src/pages/noticias/[slug].astro` y `resumen-diario/index.astro`, pasando los datos por atributos `data-*` y leyéndolos con `dataset` en el cliente.
- **Privacidad de reportes ciudadanos:**
  - En PR `#2` (`fix/t3-no-public-citizen-tips`, pendiente de merge): `api/fb-messenger.ts` deja de intentar escribir mensajes en `data/citizen-tips.json` vía API de GitHub y reenvía reportes exclusivamente al chat privado de Telegram del administrador.
- **Transparencia editorial y analítica:**
  - Cada artículo (`noticias/[slug].astro`) y la página `/sobre/#ia` informan explícitamente cuando el contenido fue redactado con asistencia de IA a partir de fuentes verificadas.
  - Analítica activa en Vercel mediante **Cloudflare Web Analytics** (`PUBLIC_CF_BEACON_TOKEN`), sin cookies de seguimiento invasivas.

---

## 5. Ecosistema de agentes IA, MCPs, plugins y skills usados en este proyecto

> **Importante:** Las herramientas listadas abajo forman parte del **entorno local del operador** (Antigravity / IDE / estación Windows), **no** corren dentro del servidor web de Vercel ni en el contenedor del VPS.

### 5.1 Servidores MCP del entorno local
- **`playwright-brave` + `scripts/abrir-brave-cholofino.ps1`:** conecta automatización Playwright al navegador **Brave real** por CDP (`puerto 9222`) con perfil persistente autenticado. Se usó para configurar y auditar dashboards sin bloqueos de sesión (Vercel, Cloudflare Workers AI, GitHub Secrets, GitHub Pull Requests, Facebook, Bing Webmaster, GitLab, Oracle Cloud).
- **`blender`:** servidor MCP disponible en el entorno local para generación o inspección de escenas/activos 3D si se producen piezas visuales o intros especiales.
- **Plugins / MCPs de crecimiento disponibles en Antigravity:**
  - `semrush_mcp`: auditoría técnica SEO, investigación de palabras clave y brechas de competidores.
  - `adspirer-analytics`: reportes de lectura sobre analítica web/publicitaria.
  - `zapier_zapier`: integración con webhooks externos (`ZAPIER_STORY_WEBHOOK_URL`, `ZAPIER_VIDEO_WEBHOOK_URL`) — siempre confirmando acciones de escritura con el dueño antes de ejecutar.

### 5.2 Skills y protocolo de trabajo aplicados
- **Protocolo Global de Pensamiento Crítico y Calidad de Producto (regla permanente):** cero complacencia (*anti-sycophancy*), auto-vulneración antes de recomendar cambios, auditoría basada en evidencia real y prohibición de reportar como resuelto lo que sigue en PR sin merge o bloqueado externamente.
- **Auditoría crítica y producto:** `abogado-del-diablo`, `critica-de-producto`, `investigar-y-preguntar`.
- **SEO, GEO/AEO, conversión y copy en español:** `seo-audit`, `ai-seo`, `ai-local-search`, `local-seo-audit`, `schema`, `local-schema`, `cro`, `marketing-copy`, `copy-editing`, `social`, `short-form-video`.
- **Despliegue y arquitectura web:** `vercel-cli-with-tokens`, `deploy-to-vercel`, `vercel-react-best-practices`, `web-design-guidelines`, además de skills de referencia `n8n-*` y `make-*`.

---

## 6. Variables de entorno (SOLO NOMBRES — nunca escribir valores reales)

Esta tabla enumera los nombres exactos de variables usadas en el código y dónde corresponde configurarlas:

| Grupo | Variable | Uso principal | Dónde va |
| :--- | :--- | :--- | :--- |
| **Sitio y Analítica** | `SITE_URL` | URL canónica del diario (`https://cholofino-noticias.vercel.app`) | `.env`, VPS, Vercel |
| | `PUBLIC_CF_BEACON_TOKEN` | Token de Cloudflare Web Analytics (sin cookies) | Vercel Production, `.env` |
| | `PUBLIC_GOOGLE_SITE_VERIFICATION` | Meta tag de verificación en Google Search Console | Vercel Production |
| | `PUBLIC_WHATSAPP_CHANNEL_URL` | Enlace público al canal de WhatsApp | Vercel Production, `.env` |
| **IA Texto (LLM)** | `LLM_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL` | Proveedor principal de redacción asistida y Vision QA | `.env`, VPS, GitHub Secrets, Vercel |
| | `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | LLM local alternativo | `.env` (opcional) |
| | `GROQ_API_KEY`, `GROQ_MODEL`, `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | Proveedores LLM secundarios compatibles | `.env` / VPS (opcional) |
| | `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Endpoint genérico OpenAI-compatible | `.env` (opcional) |
| **Motor Visual y Audio** | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | Workers AI (`flux-1-schnell`) con permiso `Workers AI: Read/Edit` | `.env`, VPS, GitHub Secrets |
| | `PIXABAY_API_KEY`, `PEXELS_API_KEY` | Stock fotográfico con caché local 24 h | `.env`, VPS, GitHub Secrets |
| | `ENABLE_GEMINI_IMAGE`, `GEMINI_IMAGE_MODEL` | Activa/nombra generación de imagen en Gemini (apagada por defecto por cuotas) | `.env` (opcional) |
| | `POLLINATIONS_API_KEY`, `HF_TOKEN` | Respaldos opcionales autenticados (no usar Pollinations anónimo) | `.env` (opcional) |
| | `TTS_VOICE` | Voz de Piper TTS para audio/Radio Cholofino | `.env`, VPS |
| **Facebook / Meta** | `FB_PAGE_ID`, `FB_PAGE_TOKEN`, `FB_GRAPH_VERSION` | Publicación en Página de Facebook (`v22.0`) | `.env`, VPS, GitHub Secrets, Vercel |
| | `FB_APP_SECRET` | **Crítica:** firma HMAC en `api/fb-messenger.ts` | Vercel Production, `.env` |
| | `FB_MESSENGER_VERIFY_TOKEN`, `FB_ADMIN_PSID`, `FB_REEL_ADMIN_PIN` | Verificación webhook Messenger y comandos admin | Vercel Production |
| | `FB_COMMENT_ONLY_LINK` | Formato del primer comentario en FB | `.env`, VPS, Vercel |
| **Seguridad, Cron y Telegram** | `CRON_SECRET` | **Crítica:** autorización fail-closed de `/api/cron-news`, `/api/fb-comment`, `/api/fb-story` | Vercel Production, `.env`, VPS |
| | `GITHUB_TOKEN`, `GITHUB_REPO` | Commits automáticos desde worker/cron al repo | VPS, Vercel, `.env` |
| | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET` | Cuarentena editorial y envío privado de tips | Vercel Production, VPS, `.env` |
| **Control de Pipeline y SEO** | `MAX_ARTICLES_PER_RUN`, `MAX_DAILY_ARTICLES`, `MIN_PUBLISH_INTERVAL_MINUTES` | Límites de publicación por corrida y por día (`6`) | `.env`, VPS |
| | `ALLOW_AUTO_CRIME_PUBLISH`, `FORCE_DAILY_LIMIT` | Overrides controlados (no debilitar por defecto) | Solo manual |
| | `DEFER_SEO_PING`, `DEFER_SOCIAL_PUBLISH`, `STORY_DELAY_SECONDS` | Diferido y ritmo de publicación social | `.env`, VPS |
| | `INDEXNOW_ENABLED`, `INDEXNOW_KEY`, `WEBSUB_ENABLED` | Notificación rápida a buscadores | `.env`, VPS |
| | `ZAPIER_STORY_WEBHOOK_URL`, `ZAPIER_VIDEO_WEBHOOK_URL` | Webhooks opcionales de automatización | `.env`, VPS |
| **Pendientes Plan 70→80** | *(Upstash Redis / Vercel KV)* y *(Cloudflare R2)* | Cuarentena persistente (T2) y almacenamiento de imágenes fuera de Git (T7) | Por crear e inyectar |

---

## 7. Comandos diarios y reglas obligatorias de trabajo

### 7.1 Comandos principales (desde la raíz `cholofino/`)

```powershell
# Verificación obligatoria ANTES de todo push (en PowerShell 5.1 usar ';', no '&&')
npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm test;          if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run validate;  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run build;     if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# Desarrollo local de la web (http://localhost:4321)
npm run dev

# Simulacro seguro del pipeline (sin escribir archivos ni publicar en Facebook)
npm run pipeline:run -- --dry-run --provider=extractive --limit=2
```

Otros scripts disponibles en `package.json`: `pipeline:cards`, `pipeline:sponsors`, `pipeline:brand-kit`, `pipeline:video`, `pipeline:audio`, `pipeline:digest-video`, `pipeline:topic`, `pipeline:youtube`, `pipeline:ping-seo`, `pipeline:dedup-covers`, `pipeline:community-pulse`, `pipeline:flush-outbox`, `pipeline:reel`.

### 7.2 Operación del Oracle Cloud VPS (`/opt/cholofino`)
- Para reconstruir y reiniciar el worker 24/7 en el VPS, ejecutar **únicamente** el servicio worker:
  ```bash
  cd /opt/cholofino
  git pull --ff-only
  docker compose -f docker-compose.n8n.yml up -d --build cholofino-worker
  ```
- **Prohibido levantar `cholofino-n8n`:** saturaba la memoria RAM de la instancia ARM gratuita; hoy solo debe correr `cholofino-video-worker`.
- **Nota técnica de Windows:** si se escriben scripts locales con `sharp` que luego borran o sobrescriben archivos de prueba, leer el archivo vía `readFileSync(path)` y llamar `sharp.cache(false)` para evitar bloqueos `EBUSY` de Windows sobre el descriptor de archivo.

### 7.3 Las 8 reglas obligatorias del Plan de Mejoras (70 → 80)
1. **1 tarea = 1 rama = 1 PR.** Prohibido hacer commit o push directo sobre `main`.
2. **4 checks en verde antes de cada push:** `npm run typecheck`, `npm test`, `npm run validate`, `npm run build` con salida `0`.
3. **Prohibido debilitar controles:** no apagar filtros, validaciones ni tests para hacer pasar una rama.
4. **Cero secretos en Git:** nunca guardar API keys, tokens, PINs ni reportes privados de usuarios en código, markdown, `data/` o mensajes de commit.
5. **Integridad histórica:** no editar noticias ya publicadas, salvo corrección factual documentada con nota al pie.
6. **Versionado congelado hasta T12:** no inventar etiquetas nuevas (`v9`, `3.0`, etc.) fuera de T12.
7. **Entrega con evidencia:** toda rama/PR debe cerrar reportando archivos tocados, comandos ejecutados, salida real y criterio de aceptación cumplido.
8. **Regla de bloqueo:** si una tarea depende de credenciales o acciones externas del dueño (Diego), pausar esa tarea, pedir exactamente lo que falta y continuar solo con tareas desbloqueadas.

---

## 8. Estado real del proyecto

### 8.0 Actualización: 22 de diciembre de 2026 (manda sobre lo que sigue)
- **Dominio:** la web vive en `https://cholofino.com`.
- **En `main`:** solicitudes 166 y 167. Reels de 18 a 22 s con video real al abrir, revisión automática de sucesos, secciones de 24 notas por página, buscador que baja el archivo solo al buscar, créditos de ilustración legibles y noticias vivas (`/seguimiento/`).
- **Sucesos:** `editorial/revisionAutomatica.ts` decide sin aprobación humana, por decisión del dueño. Exige autoridad citada, fuente oficial o dos fuentes, calidad de 70 o más y no nombrar a un particular. Lo demás queda en `apps/pipeline/out/revision` y se reintenta. `ALLOW_AUTO_CRIME_PUBLISH=false` retiene todo.
- **Dibujo en tinta sobre papel crema:** todo el estilo vive en `media/estiloTinta.ts`; no mezclarlo con el ADN de foto callejera. Si la foto del banco es del tema o del lugar de la nota, se redibuja en tinta. `proporcionPapelCrema` descarta lo que salga como foto. Aplica a portadas y a escenas verticales de reels.
- **Reels de sucesos (dibujos):** `media/escenaTinta.ts` dibuja por código, en tinta sobre papel y con movimiento, lo que dicen los puntos clave de la nota (tipo de choque, qué se quemó, color del vehículo). Los fondos oscuros con luces, radares o cuadrículas y las tarjetas de muñequitos están prohibidos por el dueño.
- **Revisión automática del reel:** `media/revisionReel.ts` mira el video terminado; si encuentra pantalla vacía o congelada lo rearma solo, y si no queda bien no se publica el video (la nota sí).
- **Todo video de noticia va dibujado en tinta (decisión del dueño, 22 dic):** `media/reelDibujado.ts` cambia el dibujo con cada frase del locutor, revisa el video y lo rehace solo si falla. Sin clips. `VIDEO_MEZCLAR_TOMAS=true` recupera la mezcla con tomas. Escenas nuevas: `media/escenaTinta.ts` (`ESCENA_DE_TEMA`).
- **Papel arrugado (23 dic):** `media/fotoDelLugar.ts` elige sola una foto real del lugar nombrado (banco revisado a ojo o Wikimedia con licencia) o el mapa. En sucesos solo mapa; nunca imágenes de IA. Ante la duda no pone nada. Los temas del `manifest.json` del banco no son fiables para saber qué lugar muestra una foto.
- **Denuncias va aparte:** `cholofino.com/denuncias` tiene su propia pantalla y voz; el cierre de marca es siempre `cholofino.com`. No fusionarlos.
- **Sonido:** `media/sonido.ts` pone el ruido de cada dibujo, compone la música y mezcla en WAV a 48 kHz estéreo y -14 LUFS; se comprime una sola vez, en el MP4. No volver a pasar por MP3 en medio. En notas dolorosas no hay efectos. Música, por decisión del dueño: ninguna en sucesos y muertes; solo cortina al abrir y al cerrar en noticias serias y resumen; de fondo solo en cultura y deportes. Voz de Google: `gemini-3.8-flash-tts`, con el modelo anterior, Edge y Piper de respaldo. En Piper habla la voz de mujer de `tts_piper.py`; la anterior (`ald`) queda solo por si esa no carga, por decisión del dueño (24 dic).
- **Memoria del video (24 dic):** Oracle tiene 952 MB y no cambia. `media/armadoPorPartes.ts` arma el video por tramos de dos planos y los une sin recomprimir; salen los mismos cuadros que de una vez (hay prueba). No volver a abrir todos los planos juntos ni usar `-loop 1` en imágenes fijas. Resvg va con `loadSystemFonts: false` en los dibujos. Las tareas del worker pasan por `scripts/tarea.sh`, que evita dejar npm en memoria. Pico medido en local: de 1.112 a 670 MB.
- **Retención (24 dic):** el guion abre con la pregunta de quien mira y la contesta enseguida (nunca con muertes, violencia sexual o menores), una sola idea, y cierra con una pregunta de sí o no. Ningún dibujo dura más de 6 s y a la mitad la cámara se acerca. `invitacionDenuncias` hace que Denuncias salga en todos los videos, por decisión del dueño; en notas dolorosas va sin pregunta. El papel arrugado no se quita: si la nota es de Cuenca y no nombra un lugar, sale una vista de la ciudad rotulada como foto de archivo.
- **Muñequitos que actúan (25 dic, pedido del dueño):** `media/muneco.ts` es un esqueleto de ángulos con poses; `media/actos.ts` dibuja lo que hizo alguien (ebrio con botella, alcotest, asalto, detención, rescate, protesta…) y `editorial/quienActua.ts` decide cuál, solo si la frase lo afirma: ni lo que se previene, ni lo que se niega, ni cifras generales. Un intento no termina en robo; sin armas, heridos ni botín. Con muertes, menores o violencia sexual no se recrea nada. Toda frase sin escena propia la arma `media/gente.ts` (quién + qué hace + dónde), así que es automático en cualquier nota. Van sin ojos ni boca, por decisión del dueño: el ánimo se lee en marcas de historieta (`VIDEO_CARAS=ojos` recupera la cara).
- **Lugar exacto en el papel (25 dic, pedido del dueño):** `media/lugarDelHecho.ts` lee la esquina o el tramo que dice la nota (primero `factBox`) y lo ubica cruzando calles reales de OpenStreetMap (Overpass, con caché en `out/cache/calles`); si no cruzan, no hay punto. `media/mapaDeTinta.ts` lo dibuja y se acerca dentro del papel. El mismo punto va al mapa de la nota web. Una noticia de otro país ya no recibe mapa de Cuenca (`hablaDeOtroPais`). Orden del papel: foto oficial del hecho, esquina, foto del lugar, sitio, mapa anterior, vista general de Cuenca sin punto. En casos reservados no hay punto ni foto.
- **Mapa propio (25 dic):** `assets/mapa/azuay-canar.mapa` (3 MB) lleva todas las calles, ríos, casas, parques y sitios públicos de Azuay y Cañar; `media/mapaPropio.ts` abre solo la celda que hace falta. La esquina sale sin internet; afuera se pregunta únicamente si no está. Se renueva a mano con `scripts/preparar-mapa.mjs`. Datos de OpenStreetMap (ODbL): el crédito del pie no se quita. Las calles se comparan como suenan ("Yanahurco" = "Yana Urco"). Si dos sitios se llaman igual y están lejos, no se elige ninguno: un punto falso es peor que no tener punto. Nunca se rotulan negocios.
- **Avenida entera y otras provincias:** si la nota solo dice "avenida Solano", el papel muestra la avenida completa, sin punto. Las noticias de otras provincias llevan el Ecuador dibujado con el punto (`media/mapaDelPais.ts`, `assets/mapa/ecuador.json`); solo si el titular nombra el lugar.
- **Coordenadas conocidas (`ECUADOR_KNOWN_COORDS`):** revisadas contra el mapa; varias estaban a uno o más kilómetros. Hay prueba de que cada avenida cae sobre su avenida. No agregar ninguna de memoria.
- **El papel se abre cuando la voz dice el lugar** (`abrirAlNombrar`), aunque sea en la frase del titular.
- **Fechas:** `quitarDiaEquivocado` quita el día de la semana cuando no corresponde a la fecha.
- **"Qué significa para ti" (29 dic):** `editorial/consejo.ts` quita de `citizenImpact` lo que la nota no respalda (vías alternas, trámites, cifras) y el relleno ("mantenerse informado"). Sin consejo concreto no hay recuadro. No volver a pedirlo como obligatorio.
- **Solo Cuenca y el Austro (25 dic, decisión del dueño):** `packages/shared/src/editorial/alcance.ts` decide qué se publica. Entra lo de Azuay y Cañar; lo demás, solo si le cambia algo a todo el país (impuestos, sueldos, luz, leyes, emergencia nacional, elecciones, clases). "Cinco provincias" vale si una es la nuestra. Deporte de otros clubes, empresas, actos institucionales y otros países quedan fuera. Se revisa al leer la fuente, con la nota ya escrita (`ai/guard.ts`, los cuatro caminos), en la cola de Facebook, en el resumen diario y, en versión corta, en `api/cron-news.ts`. Las ya publicadas no se tocan. La prueba `soloAustro.test.ts` usa titulares reales.
- **La noticia prueba que es del Ecuador (26 dic):** salió una de Oaxaca, México, porque el filtro descartaba países y ciudades de una lista. Ahora es al revés (`SENAS_DEL_ECUADOR` en `alcance.ts`): un medio que no es de aquí tiene que nombrar al Ecuador o un lugar que solo exista aquí; "Cuenca", "la Costa", "Fiscalía" o "elecciones" no prueban nada. Una nota nacional ya escrita también debe nombrarlo. Pasar siempre `enlace` a `alcanceDe`. Si un medio ecuatoriano sin dominio .ec queda fuera, se suma a `MEDIOS_DE_AQUI`; no volver a parchar con listas de lugares extranjeros.
- **Respaldo de Vercel (29 dic):** `api/cron-news.ts` ya no da por cuencana una noticia solo porque la publica un medio de Cuenca: tiene que nombrar al Ecuador, y las secciones "mundo" no entran (salió un bombardeo en La Habana).
- **Solo lo del día (25 dic, decisión del dueño):** la fuente tiene que ser de hoy en Ecuador; lo de anoche (desde las 19:00) vale solo hasta las 6:00, y en la cola de Facebook hasta las 9:00. `cuentaAlgoDeOtroDia` descarta la nota de hoy que cuenta un hecho de hace tres días o más. El nombre del archivo lleva el día de Ecuador (`diaEnEcuador`), no el universal.
- **Pase total a la violencia (25 dic, decisión del dueño):** delitos, muertes, choques e incendios del Austro (`tienePase` en `editorial/hechosDuros.ts`) salen siempre: sin tope diario, sin ritmo por hora ni de madrugada, sin límite por vuelta, sin tope de Facebook y hasta 20 horas después, aunque cambie el día. No gastan el cupo de las demás notas. Van de tres en tres por vuelta (memoria de Oracle); si quedan más, el motor se despierta enseguida. No aplica a vías cerradas ni deslizamientos, que siguen con cupos reservados. **El pase no quita la revisión:** nunca sale el nombre de víctimas, detenidos o sospechosos, ni datos de menores, y hace falta una autoridad o una segunda fuente. Si la revisión la frena, la nota se rehace sola y tiene tres oportunidades. En Facebook, delitos y violencia siguen saliendo solo con video, y de 0:00 a 6:00 Facebook está en pausa.
- **Que no se pierdan por la redacción:** `paraphraseArticle` pide la nota hasta tres veces si el JSON llega roto o incompleto. Un suceso con pase puede ser corto (70 palabras). El registro `hechosDuros` de `data/editorial-queue.json` dice por qué cada uno no salió.
- **Lo repetido se mira antes de descartarlo (29 dic):** `editorial/repetidas.ts` decide si un despacho parecido a una nota es el mismo hecho (se anexa lo nuevo, aunque no traiga cifras) u otro (sale como nota propia). Antes, 210 de 291 despachos quedaron anotados como atendidos sin rastro en la nota; así faltó decir que la crecida del Tomebamba dejó sectores sin agua. Si la IA falla, el enlace no se anota y se vuelve a mirar. Una actualización tampoco nombra a particulares.
- **Más fuentes de Azuay y Cañar (25 dic):** Policía Nacional (noticias.policia.gob.ec), Noticias del Cañar, Extra (Azogues y Cañar), Troncal Stereo y radares de Azogues, La Troncal y cantones del Azuay. Las de listado sin fecha solo publican si la página de la nota la dice; lo viejo se recuerda para no abrirlo otra vez.
- **Notas de otras provincias ya publicadas:** no se borran, pero no salen en portada, secciones, RSS ni Google Noticias. Las páginas que listan usan `noticiasDelEnfoque()` (`apps/web/src/lib/noticias.ts`), no `getCollection('news')`.
- **Fotos según lo que se dice (25 dic, pedido del dueño):** `media/fotosDeContexto.ts` da a cada frase su foto en el papel arrugado, hasta dos por video: banco propio (mirado foto por foto; usar `BANCO_PROPIO`, no los temas de `manifest.json`), Wikimedia si nombra un lugar, y Pexels o Pixabay si nombra una cosa. Las de archivo general exigen un "SI" del revisor de imagen y van como "IMAGEN REFERENCIAL"; sin revisor no salen. En sucesos no se usa: solo foto oficial y mapa. El rótulo dice siempre lo que muestra la foto.
- **Nadie tiene cara:** tampoco el monigote ni quien atiende en ventanilla.
- **Dibujos de aquí:** el tranvía tiene su escena (no es un bus), también el puente caído (solo si ya cayó) y los años viejos. La edad de una persona no va en un cartel, y en notas de muertes no hay cartel de cifra. La foto del banco lleva el nombre de lo que muestra.
- **Cosas dibujadas (`media/cosas.ts`):** el muñequito enseña lo que la frase nombra (medicina, balón, vaca, contrato…). Si la frase no nombra nada, el asunto del titular, una vez por video. El mapa ya no se usa de relleno. Un camión se dibuja como camión y a un animal no se lo rescata como a una persona.
- **Pregunta final:** si se contesta con sí o no, salen los carteles SÍ y NO; entra medio segundo antes que la voz y le sigue un respiro de 0,7 s.
- **Foto del suceso (`media/fotoDelHecho.ts`):** solo de instituciones públicas de la lista, con crédito, y si la revisión de imagen responde SI (sin caras, heridos, detenidos, menores ni placas). Sin revisor no hay foto. No se copian fotos de otros medios.
- **Memoria del armado (25 dic):** cada tramo abre solo las imágenes que se ven (`seVe`) y x264 va sin adelanto de cuadros (`-rc-lookahead 0`, crf 28: misma calidad medida). Pico local de 685 a 530 MB con el mismo video.
- **Resumen diario ("Cuenca en 60 segundos"):** abre con la noticia más fuerte de Cuenca, solo esa lleva dato útil, y el nombre del programa va en el rótulo (`media/resumenDiario.ts`).
- **Videos seguidos (30 dic):** con tres videos en seis horas, uno que no es suceso ni alerta espera tres horas desde el último (`minutosDeEsperaPorVideos`). Los sucesos siguen sin espera. El resumen abre con la noticia más fuerte que aún no salió en video (`abrirConLoNuevo`). En las listas de delitos, "robo" va con límite a los dos lados: "robot" y "aprobar" no son robos.
- **Cronologías:** se publican solo las marcadas a mano en `historias.json`; `npm run historias` propone candidatas.
- **¿Cumplieron? (29 dic):** `cholofino.com/promesas` sigue lo que ofrecieron las autoridades de Azuay y Cañar. Se llena a mano en `apps/web/src/content/promesas.json`; `npm run validate` rechaza «en-marcha», «cumplida» o «incumplida» sin una prueba con fecha y enlace. El plazo vencido se marca solo. Si la autoridad no dio plazo, no se inventa uno.
- **Dinero público (29 dic):** `editorial/dineroPublico.ts` da a la IA las reglas para contratos, obras y Contraloría: primero la cifra, qué se compró y quién lo pidió; el dato separado de la pregunta; toda acusación lleva el nombre de quien la hace, y la versión de la entidad. `ai/guard.ts` rechaza la acusación sin fuente. No suavizar los datos ni agregar sospechas. El respaldo `api/cron-news.ts` todavía no tiene este control.
- **¿En qué se gasta? (29 dic):** `cholofino.com/contratos` muestra los contratos más grandes del cantón Cuenca, y solo de Cuenca por decisión del dueño (29 dic): ni Cañar ni otros cantones (`esDelCantonCuenca`). Se renueva a mano con `npm run pipeline:contratos`, desde una computadora en Ecuador (no probado desde Oracle). La fuente es el SERCOP, de un pedido a la vez porque corta con 429. No copiar de Licita.ec: sus términos lo prohíben. No se nombra a personas naturales. El campo de estado del contrato no es fiable y no se usa.
- **Worker de Oracle:** activo; toma `main` en cada vuelta, no hay que entrar para actualizar el motor.
- **Dos servidores a la vez:** si Oracle y GitLab guardan la misma noticia, git la une con `scripts/fusionar-estado.mjs` (reglas en `.gitattributes`): vale lo ya publicado y nada vuelve a la cola de Facebook. GitLab no trabaja si Oracle dio señales hace menos de 3,5 h (`utils/turnoDelRespaldo.ts`). Si Oracle no puede subir, avisa por Telegram. No recrear su contenedor con commits sin subir: `/app` no es un volumen.
- **Despliegues "CANCELED" en Vercel** de commits que solo tocan `data/`: son normales (`ignoreCommand`).
- **Pendiente externo:** GitHub Actions sigue detenido por facturación. Los cuatro checks se corren en local antes de cada push.

### 8.1 Corte anterior: 6 de diciembre de 2026 (histórico)

### A. Ya desplegado y vivo en `main` (`01fa29c`, live en Vercel)
- Endpoints serverless endurecidos (`CRON_SECRET`, `timingSafeEqual`, firma HMAC cruda en `api/fb-messenger.ts`, validación estricta de origen en `/api/tts`).
- Transparencia de IA en notas (`[slug].astro`) y `/sobre/#ia`, escape `\u003c` en JSON-LD (`BaseLayout.astro`).
- Limpieza visual de portada: `Cuenca · Azuay` (en lugar de `--°C`), eliminación de duplicado en *Más leídas*, bloque TecÑaño único en sidebar y reemplazo de `"En programación"`.
- Motor visual anti-repetición activo: `dHash` 64-bit (umbral `8`, historial `1000`), Wikimedia `geosearch`, Pixabay con caché `24 h`, mapas satelitales Esri, Cloudflare Workers AI (`flux-1-schnell`) y placas Satori únicas; retratos desactivados en notas de crimen.
- Analítica web **Cloudflare Web Analytics** (`PUBLIC_CF_BEACON_TOKEN`) ya activa sin cookies en producción.

### B. Arreglado y probado en código, pero **esperando Merge en GitHub** (PRs abiertos de Fase 1)
- **PR `#1` (`feat/t1-editorial-policy`, `8eee920`):** T1 — compuerta de crimen ampliada (raíces H7, título + resumen) y tope diario compartido (`data/published-index.json`) en los **6 caminos de publicación**.
- **PR `#2` (`fix/t3-no-public-citizen-tips`, `006ad4c`):** T3 — eliminación total de escritura de mensajes de Messenger en `data/citizen-tips.json` del repo.
- **PR `#3` (`fix/t4-remove-define-vars-xss`, `5e13a68`):** T4 — eliminación de todo `define:vars` XSS hacia `data-*` + `dataset` (verificado con HTML malicioso `</script><script>alert(1)</script>` vía `linkedom`).
- **PR `#4` (`chore/t5-upgrade-media-deps`, `4a09f55`):** T5 — actualización en `apps/pipeline` a `sharp 0.35.6`, `fast-xml-parser 5.12.1` y `satori 0.64.3` + regeneración verificada de portadas.
- **PR `#5` (`docs/claude-handbook`):** este archivo `CLAUDE.md`.

### C. Bloqueos activos y pendientes reales
- **Bloqueo externo 1 — GitHub Actions Billing Lock:** GitHub muestra `"The job was not started because your account is locked due to a billing issue."` Mientras siga bloqueado, `ci.yml` falla en los PRs (Vercel Preview sí pasa en verde) y el respaldo Nivel 2 (`auto-publish.yml`, `reel-ingest.yml`) no se ejecuta.
- **Bloqueo externo 2 — Oracle Cloud VPS (`IP_DEL_SERVIDOR:22`):** SSH dio *timeout* en dos intentos seguidos tras la última publicación del worker (`3e299c4`, 21:21 ECT). Falta revisar el estado de la VM y reglas de red/puerto 22 en Oracle Cloud Console y ejecutar `git pull && docker compose -f docker-compose.n8n.yml up -d --build cholofino-worker`.
- **Pendientes Fase 1:** completar **T2** (cuarentena persistente en Upstash Redis / Vercel KV + workflow `publish-approved.yml` conectado al botón *Aprobar* de Telegram) y cargar `FB_APP_SECRET` en Vercel Production.
- **Pendiente de Meta:** permiso `pages_manage_engagement` para que el primer comentario de Facebook no devuelva error `403`.
- **Pendientes Fase 2 y Fase 3 (Plan 70 → 80):**
  - **T6:** ampliar suite a `20+` tests y escaneo automático de secretos (`gitleaks`) en CI.
  - **T7:** mover almacenamiento de imágenes fuera de Git (Cloudflare R2) para frenar el crecimiento del repositorio (`.git` = 86 MB en pocos días).
  - **T8:** ocultar detalle `envReady` sin auth en `api/health-monitor.ts` y volver obligatorio `TELEGRAM_WEBHOOK_SECRET` en `api/telegram-webhook.ts`.
  - **T9:** optimización de peso para conexiones 3G (portada e imágenes).
  - **T10:** consolidar/reducir motores y flujos redundantes.
  - **T11:** migración mayor **Astro 7 + Zod 4** (cierra también los avisos pendientes en `astro` y su `sharp` anidado).
  - **T12:** unificación oficial de versión y `CHANGELOG`.
- **Pendientes editoriales, de negocio y legales:** dominio propio definitivo, 1 nota propia original por semana con fotografía propia, separación clara de marca Cholofino vs. TecÑaño, tarifario de pauta en `/contacto` y verificación legal (LOPDP / registro en Ley de Comunicación).
