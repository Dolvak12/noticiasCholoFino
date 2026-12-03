# Cholofino v6.0 — Diario Digital Hiperlocal y Pipeline Automático Open Source

Plataforma de noticias para **Cuenca, Azuay y Ecuador** con publicación automatizada en **Web (Astro 5 + Tailwind CSS v4)** y **Página de Facebook (Meta Graph API)**.

## Qué cambió frente al prototipo anterior (v5.2)

- **Adiós páginas HTML duplicadas y `?id=` sin SEO real:** ahora cada noticia genera su propia ruta estática (`/noticias/<slug>/`) con `og:title`, `og:description`, `og:image` (1200×675 WebP única por artículo) y datos estructurados `NewsArticle` JSON-LD reales.
- **Seguridad real en lugar de seguridad por oscuridad:** se eliminó `mahoraga.js` (y su clave expuesta `?ritual=adm`) y `admin.html` con copy-paste manual de JSON. Ahora hay validación estricta con **Zod**, sanitización de HTML/URLs, encabezados HTTP (`_headers` / `netlify.toml`) y secretos gestionados por entorno.
- **Imágenes editoriales automáticas:** en lugar de repetir el logo en todas las notas, **Satori + Resvg + Sharp** generan automáticamente portadas web (`1200×675`) y tarjetas para Facebook (`1080×1350`) sin necesidad de GPU ni Chrome.
- **Embeds oficiales de Facebook Videos:** componente `FacebookVideoEmbed` con validación de dominio Meta, carga diferida (`IntersectionObserver`) y soporte para formato 16:9 y Reels 9:16.

## Estructura del monorepo

```text
cholofino/
├── packages/shared/          # Esquemas Zod, sanitización URL/FB y fechas es-EC
├── apps/web/                 # Sitio estático Astro 5 + Tailwind CSS v4 + PWA
├── apps/pipeline/            # Ingesta ética RSS, deduplicación, LLM, Satori y FB Graph API
├── data/published-index.json # Índice persistente anti-duplicados (compatible con GitHub Actions)
└── .github/workflows/        # CI y publicación automática cada 2 horas
```

## Ejecución local

1. Instalar dependencias en la raíz:
   ```bash
   npm install
   ```
2. Copiar `.env.example` a `.env` y configurar tus variables (para pruebas locales con Ollama o modo `extractive`).
3. Generar tarjetas editoriales de portada:
   ```bash
   npm run pipeline:cards
   ```
4. Probar el pipeline en modo simulación (no modifica archivos ni publica en Facebook):
   ```bash
   npm run pipeline:run -- --dry-run --provider=extractive --limit=2
   ```
   Si tienes Ollama corriendo con `qwen2.5:7b`, omite `--provider=extractive`.
5. Validar y levantar el sitio en local:
   ```bash
   npm run validate
   npm run dev
   ```
   Abre `http://localhost:4321`.

## Automatización 24/7 en GitHub Actions

El workflow [`.github/workflows/auto-publish.yml`](.github/workflows/auto-publish.yml) se ejecuta cada 2 horas (y permite ejecución manual desde la pestaña **Actions**).

Configura estos **Repository Secrets** en GitHub (`Settings → Secrets and variables → Actions`):

- `LLM_PROVIDER`: `gemini` (recomendado en nube) u `openai-compatible` (Groq/OpenRouter).
- `GEMINI_API_KEY`: tu clave de Google AI Studio (si usas Gemini).
- `FB_PAGE_ID`: ID numérico de tu Página de Facebook.
- `FB_PAGE_TOKEN`: Page Access Token con permiso `pages_manage_posts`.

Y opcionalmente en **Variables**:
- `SITE_URL`: URL pública donde despliegas (Netlify / Cloudflare Pages), por ejemplo `https://cholofino.netlify.app`.
- `INDEXNOW_ENABLED`: `true` si quieres ping automático a Bing/Yandex.
