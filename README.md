# Cholofino Noticias — Diario Digital Hiperlocal de Cuenca y Ecuador

Plataforma editorial automatizada para **Cuenca, Azuay y Ecuador**, desplegada en **Vercel** con **Astro 5 + Tailwind CSS v4**, pipeline TypeScript en **Oracle Cloud VPS** (worker 24/7) y respaldo automático en **GitHub Actions**.

## Arquitectura actual

- **Web pública (`apps/web`):** Sitio estático Astro 5, Tailwind CSS v4, feeds (`rss.xml`, `sitemap.xml`, `news-sitemap.xml`), índices IA (`llms.txt`, `llms-full.txt`), analítica sin cookies (Cloudflare Web Analytics) y páginas de transparencia (`/sobre/#ia`, `/privacidad/`, `/terminos/`, `/contacto/`).
- **Pipeline editorial (`apps/pipeline`):** Ingesta ética desde fuentes oficiales (`.gob.ec` / `.net.ec` / `.edu.ec`) y medios verificados, deduplicación por URL/título, filtro geográfico Cuenca/Azuay, redacción asistida por IA con guardrails, audio MP3 (Piper TTS) y video vertical 9:16 (FFmpeg).
- **Motor visual anti-repetición:**
  - Deduplicación perceptual `dHash` de 64 bits sobre todas las portadas existentes e historial de 1000 imágenes (`data/used-images.json`).
  - Fotos oficiales, retratos (desactivados en crimen/sucesos), Wikimedia Commons georreferenciado (`geosearch`), Pixabay API (caché de 24 h), mapas satelitales Esri World Imagery / OpenStreetMap, Cloudflare Workers AI (`flux-1-schnell`) validado por Gemini Vision QA y placas Satori únicas.
- **API Serverless (`api/`):** Endpoints protegidos (`cron-news`, `fb-comment`, `fb-story`, `fb-messenger` con verificación HMAC sobre bytes crudos, `tts` con validación exacta de origen, `telegram-webhook` y `health-monitor`).

## Estructura del monorepo

```text
cholofino/
├── packages/shared/          # Esquemas Zod, filtro geográfico, sanitización y fechas es-EC
├── apps/web/                 # Sitio estático Astro 5 + Tailwind CSS v4 + PWA
├── apps/pipeline/            # Ingesta, guardrails, motor visual, audio/video y tests
├── api/                      # Funciones serverless en Vercel
├── data/                     # Índice anti-duplicados, used-images y outbox
└── .github/workflows/        # CI (typecheck, test, validate, build) y failover
```

## Ejecución y verificación local

```bash
npm install
npm run typecheck
npm test
npm run validate
npm run build
```

Para levantar el servidor de desarrollo local (`http://localhost:4321`):

```bash
npm run dev
```

Para simular el pipeline editorial sin escribir archivos ni publicar en Facebook:

```bash
npm run pipeline:run -- --dry-run --provider=extractive --limit=2
```

## Variables principales (Vercel, `.env` local, VPS y GitHub Secrets)

- **Publicación y monitoreo:** `SITE_URL`, `CRON_SECRET`, `GITHUB_TOKEN`, `GITHUB_REPO`, `PUBLIC_CF_BEACON_TOKEN`.
- **IA y multimedia:** `GEMINI_API_KEY`, `GEMINI_MODEL`, `PIXABAY_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`.
- **Redes y moderación humana:** `FB_PAGE_ID`, `FB_PAGE_TOKEN`, `FB_APP_SECRET`, `FB_MESSENGER_VERIFY_TOKEN`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_CHAT_ID`.
