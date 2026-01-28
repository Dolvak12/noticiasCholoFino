# NoticiasCholofino (Cholofino_VSC_Project)

Sitio web estático (HTML/CSS/JS) para un portal de noticias. Renderiza portada y secciones desde un feed JSON, permite ver el detalle de una noticia en **modal (popup)** o en la página `noticia.html`, integra **videos TikTok** (embed), previews inline (lazy), **ticker**, **tema dark/light**, **modo lectura**, y un sistema completo de **patrocinadores** (banners, slots y popups automáticos).

---

## 1) Requisitos y cómo ejecutar

### Opción recomendada: Live Server (VS Code)
1. Abre la carpeta `Cholofino_VSC_Project/` en VS Code.
2. Instala la extensión **Live Server**.
3. Click derecho sobre `index.html` → **Open with Live Server**.

> Importante: no abras el proyecto como `file://...` porque `fetch()` bloqueará la lectura de `data/news.json`.

---

## 2) Estructura del proyecto (actualizada)

NOTICIASCHOLOFINO/
└─ Cholofino_VSC_Project/
├─ assets/
│ └─ img/
│ ├─ sponsors/ (artes de patrocinadores)
│ │ ├─ choloFino-icon.png
│ │ ├─ cholofino-popup.png
│ │ ├─ InformacionTecnano.png
│ │ ├─ tecnano-banner.png
│ │ ├─ tecnano-icon-modal.png
│ │ └─ tecnano-icon.png
│ └─ choloFinoLogo.png (logo + fallback global)
│
├─ css/
│ ├─ pages/
│ │ ├─ home.css (solo portada)
│ │ └─ section.css (secciones + noticia.html)
│ │
│ ├─ base.css (tokens + tipografía + tema)
│ ├─ components.css (UI + modal + embeds + ads)
│ ├─ layout.css (layout global + responsive)
│ └─ overrides-ui.css (overrides/fixes rápidos sin tocar base)
│
├─ data/
│ ├─ archive/ (archivo histórico por mes)
│ │ ├─ 2025-12.json
│ │ ├─ index.json (índice de meses disponibles)
│ │ └─ YYYY-MM.json (plantilla de mes)
│ │
│ ├─ news.json (feed principal - reciente)
│ └─ sponsor.json (config patrocinadores/slots/popup)
│
├─ image/ (reserva / utilitario)
│
├─ js/
│ ├─ core/ (helpers base)
│ │ ├─ date.js
│ │ ├─ dom.js
│ │ ├─ embedGate.js
│ │ ├─ media.js
│ │ ├─ storage.js
│ │ └─ trust.js
│ │
│ ├─ data/ (servicios de datos)
│ │ ├─ newsService.js (feed + archive + loadById)
│ │ ├─ oembedService.js
│ │ └─ sponsorService.js (loadSponsor + slots + config)
│ │
│ ├─ features/ (features aisladas)
│ │ ├─ filters.js
│ │ ├─ hero.js
│ │ ├─ mobileCtas.js
│ │ ├─ pager.js
│ │ ├─ readMode.js
│ │ ├─ scrollTop.js
│ │ ├─ sponsorLogosHook.js
│ │ ├─ sponsorPopup.js
│ │ ├─ sponsorSlotsInit.js
│ │ ├─ theme.js
│ │ ├─ ticker.js
│ │ └─ topSponsorBanner.js
│ │
│ ├─ lib/ (librerías UI internas)
│ │ ├─ modal.js (open/openById + sponsor/ad popup)
│ │ ├─ newsStore.js
│ │ ├─ render.js
│ │ ├─ toast.js
│ │ └─ utils.js
│ │
│ ├─ app.js (orquestador principal)
│ ├─ articlePage.js (helpers página artículo)
│ ├─ main.js (bootstrap global por página)
│ ├─ noticia.js (lógica noticia.html)
│ └─ verify.js (validaciones / checks)
│
├─ 404.html
├─ actualidad.html
├─ contacto.html
├─ cultura.html
├─ deportes.html
├─ favicon.ico
├─ index.html
├─ negocios.html
├─ noticia.html
├─ politica.html
├─ README.md
├─ robots.txt
├─ sitemap.xml
└─ validate-data.mjs (validador Node para JSON)

markdown
Copy code

---

## 3) Qué hace el proyecto (visión general)

### Páginas
- `index.html`: portada con HERO + grid de noticias + sidebar (incluye sponsors).
- `actualidad.html`, `politica.html`, `negocios.html`, `deportes.html`, `cultura.html`: secciones por categoría.
- `noticia.html`: página de artículo completo, abre por query `?n=ID` (o `?id=ID`).
- `contacto.html`: contacto / cotización / sponsors.
- `404.html`: fallback.

### Datos
- `data/news.json`: fuente principal del listado y el hero (reciente).
- `data/archive/*`: archivo histórico por meses (fallback cuando ya no está en el feed).
- `data/sponsor.json`: controla slots de patrocinio (tiles, banner top, popup, cooldown, etc.).

### UX / Features principales
- **Modal (popup)** para detalle de noticia (media izquierda + texto derecha).
- **Previews inline** (TikTok) en HERO y Cards:
  - Fallback visual siempre (logo) mientras carga el iframe.
  - Lazy load con `IntersectionObserver`.
- **Ticker**: “Última Hora” con apertura de noticia por ID.
- **Tema** (dark/light) persistente y **modo lectura**.
- **Scroll to top**.
- **Sistema de patrocinadores**:
  - Slots en sidebar/top
  - Popup automático (home)
  - Secuencia de 2 popups (Cholofino → TecÑaño) con cooldown

---

## 4) Flujo de ejecución (app.js)

### Boot (inicio)
`js/app.js`:
1. Evita doble arranque con `window.__CHOLO_APP_BOOTED`.
2. Inicializa:
   - `initToastGlobal()`
   - `initTheme()`
   - `readMode` (dinámico)
3. Carga noticias con `fetch("data/news.json")` y ordena por fecha.
4. Decide:
   - Si es página artículo (`noticia.html` / `.page-article`): `initArticlePage(sorted)`
   - Caso contrario (listado/portada/sección): `initListPage(sorted)`

### Listado (portada y secciones)
`initListPage(allItems)`:
- Asegura modal (si la página no lo trae, lo inyecta con `ensureModalMarkup()`).
- `applySponsorSlots()` para ubicar anuncios en sus posiciones.
- Inicializa ticker (`initTicker`) con callback de abrir por ID.
- Prepara filtros (q, zona, sort), paginación y botón reset.
- Render:
  - `renderHero(filtered)`
  - `renderPage(filtered)` (cards)
  - `initInlinePreviews(allItems, grid)` para previews TikTok en cards
- Sponsors:
  - `fillSponsorLogos()` llena `.sponsor-logos`
  - `initSponsorAutoPopup()` dispara la secuencia automática en home (si aplica)

### Página artículo (noticia.html)
`initArticlePage(items)`:
- Lee `?n=ID` (o `?id=ID`).
- Busca la noticia en el feed principal.
- Si no existe:
  - fallback a archivo mensual con `newsService.loadById(id)`.
- Renderiza:
  - Título, meta, contenido
  - Media: TikTok embed si hay video, o imagen si no.
- Activa `scrollTop`.

---

## 5) Modal (popup) — comportamiento clave

### 5.1 Inyección de markup (si no existe en HTML)
`ensureModalMarkup()` crea `#modalOverlay` con:
- `#newsModal`
- header (título + cerrar)
- body con:
  - `.modal-media` (img/video/embed container)
  - `.modal-info` (texto + meta + CTAs)

Luego `ensureModalReady()` llama `initModal()` (de `js/lib/modal.js`).

### 5.2 Regla de scroll (anti-bugs)
- Base: **1 solo scroll real** en `.modal-body`.
- Desktop (≥ 961px): el scroll se mueve al panel derecho:
  - `.modal-body` queda `overflow:hidden`
  - `.modal-info` se vuelve scrollable
  - `.modal-media` se mantiene sticky (embed “fijo”)
- Móvil: se mantiene scroll en `.modal-body`.

### 5.3 Modales especiales
- `.modal-overlay.is-sponsor`: popup automático del sponsor.
- `.modal-overlay.is-ad`: modal para contenido marcado como patrocinado/anuncio.

En ambos:
- imagen `object-fit: contain` (no recorta posters verticales)
- en móvil se da más altura a patrocinados

---

## 6) Previews inline de video (HERO + Cards)

Objetivo:
- Mostrar preview TikTok, pero **siempre** con fallback visible (logo) hasta que cargue el iframe.

Implementación:
- Cada card usa `.media-preview` con:
  - `img.media-fallback` (logo)
  - `div.media-embed[data-role="preview"]`
- Lazy load:
  - `IntersectionObserver` carga el iframe cuando entra al viewport.
- Al cargar iframe:
  - se activa `.has-preview` y se oculta fallback.

---

## 7) Patrocinadores (sponsor.json)

### 7.1 Sidebar tiles (logos)
`fillSponsorLogos()`:
- Carga sponsors desde `sponsorService.js`
- Crea tiles priorizando:
  - `logo` → `thumbnail` → `image` → fallback
- Al click:
  - si hay modal, puede abrir popup en vez de navegar.

### 7.2 Popup automático (secuencia 2 pasos)
`initSponsorAutoPopup()`:
- Solo home (index) y no article page.
- Respeta `delayMs` y `cooldownMs` por configuración.
- Secuencia:
  1) Popup de Cholofino/“Última Hora”
  2) Popup TecÑaño
- Usa helpers para encadenar apertura/cierre sin romper el UX.

---

## 8) SEO y despliegue (estático)
Se puede publicar tal cual en:
- GitHub Pages
- Netlify
- Vercel (static)
- Cualquier hosting estático

Asegurar:
- Servir sobre HTTP(S) (no `file://`)
- rutas correctas de `data/*` y `assets/*`
- `sitemap.xml` y `robots.txt` ajustados al dominio final

---


### Estructura de archivos (Actualizada v2)
- `css/base.css`: Variables globales, tipografía (Outfit) y tema.
- `css/components.css`: Estilos de componentes (Cards, Botones, Modal).
- `css/layout.css`: Estructura base, Header (Glass) y media queries.
- `css/overrides-fixes.css`: **Deprecado** (Vaciado, limpiar referencia en HTML).
- `js/core/media.js`: Detección centralizada de video (TikTok/YouTube).
- `js/app.js`: Lógica principal (ahora importa `detectMedia` de `media.js`).

_(Nota: Se eliminó `js/verify.js` por desuso)_

---

## 9) Convención rápida de datos (news.json)
Campos típicos usados por la app:
- `id` (string) — obligatorio para modal y `?n=ID`
- `titulo`
- `resumen` / `descripcion`
- `contenido`
- `zona` (Cuenca/Quito/Guayaquil/Ecuador)
- `categoria` (Actualidad/Política/Negocios/Deportes/Cultura/Portada)
- `fechaISO` o `actualizadoISO`
- `video` (url TikTok/YouTube/mp4) o `sponsor.video`
- flags (si aplica):
  - `esPatrocinado`
  - `esUltimaHora`
  - `esDestacado`
- media opcional:
  - `thumbnail` / `poster` / `imagen`
- sponsor opcional:
  - `sponsor.image` / `sponsor.logo` / `sponsor.video`

---

## 10) Notas de mantenimiento
- Si “rompe TikTok en cards”, revisar que estilos TikTok estén scopeados a `.page-article` (en `section.css`) y que no haya reglas globales afectando iframes.
- Si el modal no aparece en una página:
  - `ensureModalMarkup()` lo inyecta, pero la página debe cargar `js/app.js`.
- Si falla `fetch(data/news.json)`:
  - confirmar que se ejecuta en servidor (Live Server) y que la ruta existe.
- Para validar JSON antes de subir cambios:
  - ejecutar el script `validate-data.mjs` (Node).

---

## 11) Mejoras Recientes (V2 - Premium Update)

Se realizó una refactorización mayor enfocada en estética "Premium" y limpieza de código:

### Visual
- **Fuente "Outfit"**: Integrada desde Google Fonts como tipografía principal.
- **Glassmorphism**: Efecto de desenfoque (`backdrop-filter`) en Header y Modales.
- **Shadows & Depth**: Variables de sombra mejoradas (`--shadow-lift`, `--shadow-pop`) para mayor profundidad.
- **Botones "Ultra CTA"**: Degradados y estados hover pulidos para llamadas a la acción.

### Código
- **CSS Unificado**: Se eliminó la dependencia del archivo masivo `overrides-fixes.css`, migrando sus reglas útiles a `base.css` y `components.css`.
- **JS Modular**: Centralización de lógica de detección de medios en `js/core/media.js`.
