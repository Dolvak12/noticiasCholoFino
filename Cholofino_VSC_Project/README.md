```md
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

```

NOTICIASCHOLOFINO/
└─ Cholofino_VSC_Project/
├─ assets/
│  └─ img/
│     ├─ sponsors/                          (artes de patrocinadores)
│     │  ├─ choloFino-icon.png
│     │  ├─ cholofino-popup.png
│     │  ├─ InformacionTecnano.png
│     │  ├─ tecnano-banner.png
│     │  └─ tecnano-icon.png
│     └─ choloFinoLogo.png                  (logo + fallback global)
│
├─ css/
│  ├─ pages/
│  │  ├─ home.css                           (solo portada)
│  │  └─ section.css                        (solo secciones / noticia.html)
│  │
│  ├─ base.css                              (tokens + tema)
│  ├─ components.css                        (componentes UI + modal + ads + embeds)
│  └─ layout.css                            (layout global + responsive)
│
├─ data/
│  ├─ archive/                              (archivo histórico por mes)
│  │  ├─ 2025-12.json
│  │  ├─ index.json                         (índice para mapear id → YYYY-MM.json)
│  │  └─ YYYY-MM.json
│  │
│  ├─ news.json                             (feed principal)
│  └─ sponsor.json                          (config patrocinadores/slots/popup)
│
├─ image/                                   (reserva / utilitario)
│
├─ js/
│  ├─ core/                                 (helpers base)
│  │  ├─ date.js
│  │  ├─ dom.js
│  │  ├─ embedGate.js
│  │  ├─ media.js
│  │  ├─ storage.js
│  │  └─ trust.js
│  │
│  ├─ data/                                 (servicios de data)
│  │  ├─ newsService.js                     (archivo mensual + loadById)
│  │  ├─ oembedService.js
│  │  └─ sponsorService.js                  (loadSponsor + applySponsorSlots + getSlotConfig)
│  │
│  ├─ features/                             (features aisladas)
│  │  ├─ filters.js
│  │  ├─ hero.js
│  │  ├─ mobileCtas.js
│  │  ├─ pager.js
│  │  ├─ readMode.js
│  │  ├─ scrollTop.js
│  │  ├─ sponsorLogosHook.js
│  │  ├─ sponsorPopup.js
│  │  ├─ sponsorSlotsInit.js
│  │  ├─ theme.js
│  │  ├─ ticker.js
│  │  └─ topSponsorBanner.js
│  │
│  ├─ lib/                                  (librerías UI internas)
│  │  ├─ modal.js                           (open / openById / openSponsorPopup / openAdPopup)
│  │  ├─ newsStore.js
│  │  ├─ render.js
│  │  ├─ toast.js
│  │  └─ utils.js
│  │
│  ├─ app.js                                (orquestador principal)
│  ├─ articlePage.js
│  ├─ main.js
│  ├─ noticia.js
│  └─ verify.js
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
├─ robots.txt
└─ sitemap.xml

```

---

## 3) Qué hace el proyecto (visión general)

### Páginas
- `index.html`: portada con HERO + grid de noticias + sidebar (incluye sponsors).
- `actualidad.html`, `politica.html`, `negocios.html`, `deportes.html`, `cultura.html`: secciones por categoría.
- `noticia.html`: página de artículo completo, abre por `?n=ID`.
- `contacto.html`: página de contacto.
- `404.html`: fallback.

### Datos
- `data/news.json`: fuente principal del listado y el hero.
- `data/archive/*`: archivo histórico por meses. Se usa como fallback cuando una noticia ya no está en el feed.
- `data/sponsor.json`: controla slots de patrocinio (tiles, banners, popup automático, cooldown, etc.).

### UX / Features principales
- **Modal** para detalle de noticia (con media izquierda + texto derecha).
- **Previews inline** (TikTok) en HERO y Cards:
  - Fallback visual siempre: logo.
  - Lazy load con `IntersectionObserver` para ahorrar recursos.
- **Ticker**: abre noticias desde un carrusel de “última hora” o lista.
- **Tema** (dark/light) y **modo lectura**.
- **Scroll to top**.
- **Sistema de patrocinadores**:
  - Slots en sidebar/top
  - Popup automático (home)
  - Secuencia de 2 popups (Cholofino → TecÑaño) con cooldown.

---

## 4) Flujo de ejecución (app.js)

### Boot (inicio)
`js/app.js`:
1. Evita doble arranque con `window.__CHOLO_APP_BOOTED`.
2. Inicializa:
   - `initToastGlobal()`
   - `initTheme()`
   - `readMode.js` (dinámico)
3. Carga noticias con `fetch("data/news.json")` y ordena por fecha.
4. Decide:
   - si es página artículo (`noticia.html` / `.page-article`): `initArticlePage(sorted)`
   - caso contrario (listado/portada/sección): `initListPage(sorted)`

### Listado (portada y secciones)
`initListPage(allItems)`:
- Asegura modal (si la página no lo trae en HTML, lo inyecta con `ensureModalMarkup()`).
- `applySponsorSlots()` para ubicar anuncios en sus posiciones.
- Inicializa ticker (`initTicker`) con callback de abrir por ID.
- Prepara filtros (q, zona, sort), paginación (PER_PAGE=9) y botón reset.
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
  - hace fallback al archivo mensual usando `newsService.loadById(id)`.
- Renderiza:
  - Título, meta, contenido, kicker
  - Media: TikTok embed si hay video, o imagen si no.
- Activa `scrollTop`.

---

## 5) Modal (popup) — comportamiento clave

### 5.1 Inyección de markup (si no existe en HTML)
`ensureModalMarkup()` crea `#modalOverlay` con:
- `#newsModal`
- `.modal-header` (title + close)
- `.modal-body` con:
  - `.modal-media` (img/video/embed container)
  - `.modal-info` (texto + meta + CTA)

Luego `ensureModalReady()` llama `initModal()` (de `js/lib/modal.js`).

### 5.2 Reglas de CSS para evitar bugs de scroll
`css/components.css` define:
- Overlay fijo con blur.
- Modal con `display:flex` (no se cambia en móvil).
- **Regla de oro**:
  - Base: **1 solo scroll real** en `.modal-body`.
- Ajuste especial Desktop:
  - En desktop (min-width: 961px), el scroll se mueve al panel derecho:
    - `.modal-body` queda `overflow:hidden`
    - `.modal-info` se vuelve scrollable
    - `.modal-media` se mantiene sticky (TikTok “fijo”)
  - En móvil se mantiene el comportamiento actual (scroll en `.modal-body`).

### 5.3 Modales especiales
Se usan clases en overlay para variantes:
- `.modal-overlay.is-sponsor`: popup automático del sponsor.
- `.modal-overlay.is-ad`: modal cuando la noticia es “Patrocinado” (anuncio).

En ambos casos se fuerza:
- imagen `object-fit: contain` (no recorta posters verticales)
- en móvil se da más altura a patrocinados

---

## 6) Previews inline de video (HERO + Cards)

Objetivo:
- Mostrar preview de TikTok en cards/HERO, pero **siempre** con fallback visible (logo) hasta que cargue el iframe.

Implementación en `app.js`:
- Cada card tiene `.news-media.media-preview` con:
  - `img.media-fallback` (logo)
  - `div.media-embed[data-role="preview"]`
- `loadInlinePreviewFor(host, news)`:
  1) Detecta TikTok ID (soporta varias URLs).
  2) Crea iframe `https://www.tiktok.com/embed/v2/{id}`
  3) `mountIframePreview()`:
     - deja fallback visible
     - cuando el iframe carga, agrega `.has-preview` y oculta fallback

Lazy load:
- `initInlinePreviews(items, gridEl)` monta `IntersectionObserver` para cargar previews solo cuando entran al viewport.

---

## 7) Patrocinadores (sponsor.json)

### 7.1 Sidebar tiles (logos)
`fillSponsorLogos()`:
- Carga `loadSponsor()` (desde `sponsorService.js`) y obtiene slots.
- Importante: NO filtra por `hidden` dentro de `app.js` porque `loadSponsor()` ya decide qué mostrar.
- Crea tiles con imagen priorizando:
  - `logo` → `thumbnail` → `image` → fallback
- Al click:
  - si existe modal y `openSponsorPopup`, abre el popup en vez de navegar.

### 7.2 Popup automático en Home (secuencia 2 pasos)
`initSponsorAutoPopup()`:
- Solo home (index) y no en article page.
- Lee `delayMs` y `cooldownMs` desde `getSlotConfig("popup")`.
- Usa un cooldown extra local: `cholofino.popupSequence.lastShownAt`.
- Carga slots y elige:
  - Primer popup: Cholofino/“Última Hora” usando heurística (`isCholofinoPriorityPopup`)
  - Segundo popup: TecÑaño usando heurística (`isTecnanoPopup`)
- Abre primer popup → espera cierre → abre segundo popup.

Helpers:
- `waitOverlayClosed()` y `waitOverlayOpenedThenClosed()` para encadenar sin romper el UX.

---

## 8) Estilos clave (resumen)

### `css/components.css`
- Cards (news-card), badges, botones, social links.
- Modal completo (overlay, body, media, info, actions sticky).
- Ajuste Desktop: scroll solo en texto y media sticky.
- Ads (`.ad`, `.ad__box`, variantes top/sidebar).
- Fix patrocinados: imagen completa sin recorte para `.is-sponsor` y `.is-ad`.

### `css/pages/section.css`
- Scopeado a `.page-article` para no romper TikTok en cards.
- Define el layout 2 columnas del artículo y la altura “vertical” del embed.

---

## 9) Cómo publicar / deploy (estático)
Se puede subir tal cual a:
- GitHub Pages
- Netlify
- Vercel (static)
- Cualquier hosting que sirva archivos estáticos

Asegurar:
- Rutas correctas de `data/*` y `assets/*`.
- `sitemap.xml` y `robots.txt` configurados al dominio final.

---

## 10) Convención de datos (news.json) — guía rápida

Cada noticia suele incluir (según lo usado en `app.js`):
- `id` (string) — obligatorio para modal y `?n=ID`
- `titulo`
- `resumen` / `descripcion`
- `contenido`
- `zona` (Cuenca/Quito/Guayaquil/Ecuador)
- `categoria` (Actualidad/Política/Negocios/Deportes/Cultura/Portada)
- `fechaISO` o `actualizadoISO`
- `video` (url TikTok / YouTube / mp4) o `sponsor.video`
- flags:
  - `esPatrocinado`
  - `esUltimaHora`
  - `esDestacado`
- media opcional:
  - `thumbnail` / `poster` / `imagen`
- sponsor opcional:
  - `sponsor.image` / `sponsor.logo` / `sponsor.video`

---

## 11) Notas de mantenimiento

- Si algo “rompe TikTok en cards”, revisar que estilos de TikTok estén **scopeados** a `.page-article` (en `section.css`), y que no haya reglas globales que afecten iframes.
- Si el modal no aparece en una página:
  - `ensureModalMarkup()` lo inyecta, pero la página debe cargar `js/app.js`.
- Si `fetch(data/news.json)` falla:
  - confirmar que se está usando un servidor (Live Server) y que la ruta existe.

---

## 12) Licencia / créditos
Proyecto interno. Ajustar esta sección según el uso final (marca, contenidos, imágenes, etc.).
```
