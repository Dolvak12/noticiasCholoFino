# Guía de Página de Facebook y Sistema Automático Híbrido — Cholofino v6.4

## 1. Cómo funciona nuestro sistema automático híbrido

El pipeline (`@cholofino/pipeline`) opera en 6 fases automáticas desde GitHub Actions en los **4 horarios pico de Ecuador (`ECT = UTC-5`)**: **05:45**, **11:45**, **16:45** y **19:30** (`auto-publish.yml`):

1. **Ingesta ética de 15 fuentes verificadas (`apps/pipeline/src/config/sources.ts`)**:
   - **Cuenca y Azuay**: Alcaldía de Cuenca, EMOV EP, ETAPA EP, Centrosur, Prefectura del Azuay, Diario El Mercurio y Unsión TV.
   - **Ecuador Nacional**: Presidencia, SECOM, Gestión de Riesgos, ECU 911, Ministerio de Salud, Banco Central del Ecuador, Diario El Comercio y StudioFútbol.
   - Verifica `robots.txt` antes de leer cada feed RSS/Atom y respeta `allowedHosts`.
2. **Deduplicación (`data/published-index.json`)**:
   - Evita republicar enlaces o titulares repetidos mediante hash de URL + similitud de títulos.
3. **Redacción periodística con 3 claves (`apps/pipeline/src/ai/paraphraser.ts`)**:
   - Genera titular directo, bajada, **3 claves de lectura rápida**, cuerpo de 2–6 párrafos con fuente citada, etiquetas y texto optimizado para Facebook (con Gemini Flash 2.5 en la nube u Ollama local en pruebas).
4. **Compuerta de seguridad y cuarentena (`apps/pipeline/src/ai/guard.ts`)**:
   - **Modo automático**: notas provenientes de boletines oficiales o medios verificados que pasan los filtros anti-clickbait y anti-slop se publican directamente.
   - **Modo híbrido (cuarentena)**: si detecta temas legalmente sensibles, acusaciones no oficiales o contenido incompleto, detiene la publicación automática y guarda el borrador en `data/quarantine/` para revisión humana antes de salir al aire.
5. **Generación gráfica open source (`Satori + Resvg + Sharp`)**:
   - Crea portada web `1200×675` WebP, miniatura móvil `600×338` WebP (`-cover-sm.webp`) para redes 3G/4G y tarjeta Facebook `1080×1350` PNG con fotografía + logo oficial **Sombrero Andino Minimal**.
6. **Publicación sincronizada Web + Facebook + WhatsApp**:
   - Escribe el Markdown en `apps/web/src/content/news/`, actualiza `data/published-index.json`, envía ping a `IndexNow` (si está activo), compila Astro y sube commit al repo (Netlify reconstruye en ~1 minuto).
   - Sube la tarjeta `1080×1350` a la Página de Facebook (`/{FB_PAGE_ID}/photos`) y coloca el enlace de la web en el **primer comentario** (`/{postId}/comments`) para evitar que el algoritmo de Meta recorte el alcance.
   - En `/resumen-diario/` genera automáticamente el boletín **"El Austro en 2 minutos"** con un botón **"Copiar boletín para WhatsApp"** listo para pegar al Canal de WhatsApp.

---

## 2. Crear la Página de Facebook de Cholofino con el Kit de Marca

Por seguridad de Meta, la página debe crearse desde tu sesión personal de Facebook:

1. Abre `http://localhost:4321/marca/` (o `https://tu-sitio.netlify.app/marca/` cuando esté desplegado).
2. Descarga las 3 piezas gráficas ya medidas:
   - **Foto de perfil (`1080×1080`)**: `cholofino-fb-perfil-1080.png`
   - **Banner de portada (`1640×624`)**: `cholofino-fb-portada-1640x624.png`
   - **Icono Canal de WhatsApp (`1080×1080`)**: `cholofino-whatsapp-canal-1080.png`
3. Entra a [facebook.com/pages/create](https://www.facebook.com/pages/create) y pega los textos listos de `/marca/`:
   - **Nombre**: `Cholofino Noticias`
   - **Categoría**: `Sitio web de noticias y medios de comunicación`
   - **Biografía corta**: `Noticias verificadas de Cuenca, Azuay y Ecuador. Servicio ciudadano, movilidad y economía real.`
   - **Sitio web**: tu URL pública de Netlify (o dominio propio cuando lo tengas).

---

## 3. Obtener `FB_PAGE_ID` y `FB_PAGE_TOKEN` permanente

Para que GitHub Actions publique sin que el token expire cada 2 horas:

1. Vincula la Página de Facebook a tu **Meta Business Suite** (`business.facebook.com`).
2. En **Configuración del negocio → Cuentas → Páginas**, copia el **ID de la página** (`FB_PAGE_ID`).
3. Crea una app básica en [developers.facebook.com](https://developers.facebook.com/) (tipo *Negocios*) con el producto **Facebook Login for Business** / Graph API.
4. En **Meta Business Suite → Usuarios → Usuarios del sistema**, crea un usuario de sistema (Admin), asígnale la Página **Cholofino Noticias** y la App, y genera un token permanente con permisos:
   - `pages_manage_posts`
   - `pages_read_engagement`
   - `pages_show_list`
5. Copia ese token en `FB_PAGE_TOKEN`.

---

## 4. Activar despliegue y automatización 24/7

### En Netlify
1. Conecta el repositorio `Dolvak12/noticiasCholoFino` rama `main`.
2. Netlify leerá `netlify.toml` (`npm run build` y directorio `apps/web/dist`).
3. (Opcional) En **Site configuration → Environment variables**, agrega:
   - `PUBLIC_CF_BEACON_TOKEN`: token gratuito de Cloudflare Web Analytics.
   - `PUBLIC_WHATSAPP_CHANNEL_URL`: enlace de invitación de tu Canal oficial de WhatsApp.

### En GitHub (`Settings → Secrets and variables → Actions`)
- **Secrets**:
  - `LLM_PROVIDER`: `gemini` (recomendado por capa gratuita) o `openai-compatible`
  - `GEMINI_API_KEY`: clave de Google AI Studio (si usas `gemini`)
  - `FB_PAGE_ID`: ID numérico de la Página de Facebook
  - `FB_PAGE_TOKEN`: token permanente del Usuario del Sistema
- **Variables**:
  - `SITE_URL`: URL pública exacta de Netlify (ej. `https://cholofino.netlify.app`)
  - `GEMINI_MODEL`: `gemini-2.5-flash`
  - `FB_GRAPH_VERSION`: `v22.0`
  - `INDEXNOW_ENABLED`: `true`

### Primera prueba manual
En GitHub → **Actions → Auto Publish News (Web + Facebook) → Run workflow**:
1. Corre primero con `dry_run = true` y revisa el log (titulares, 3 claves y payload de Facebook).
2. Luego corre con `dry_run = false` y `max_articles = 2` para verificar tu primera publicación real en la Web y en Facebook.
