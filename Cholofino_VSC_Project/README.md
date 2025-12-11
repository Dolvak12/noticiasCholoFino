# Cholofino Noticias 📰

Proyecto de sitio web de noticias locales para **Cuenca – Ecuador**, pensado como portal ligero, rápido y fácil de navegar.

## Objetivo

- Mostrar noticias de Cuenca, Ecuador y secciones como:
  - Actualidad
  - Política
  - Negocios
  - Deportes
  - Cultura
- Tener un sistema sencillo de administración de noticias usando un archivo JSON (`data/news.json`).
- Soportar noticias con:
  - Imagen destacada
  - Video (YouTube, TikTok o MP4)
  - Contenido patrocinado
  - Página de detalle (`noticia.html`)
  - Modal rápido en portada para leer sin salir de la página

## Tecnologías

- **HTML5 + CSS3** (layout responsive)
- **JavaScript vanilla** (sin frameworks)
- Arquitectura modular:
  - `/css` → estilos base, layout, componentes, páginas
  - `/js` → lógica de la app (tema oscuro/claro, hero, modal, ticker, filtros, paginación)
  - `/data/news.json` → fuente de datos de las noticias

## Estructura de carpetas

```text
Cholofino_VSC_Project/
├─ assets/
│  └─ img/
├─ css/
│  ├─ base.css
│  ├─ layout.css
│  ├─ components.css
│  └─ pages/
│     ├─ home.css
│     └─ section.css
├─ data/
│  └─ news.json
├─ js/
│  ├─ app.js
│  ├─ noticia.js
│  ├─ core/
│  │  ├─ date.js
│  │  ├─ dom.js
│  │  └─ storage.js
│  └─ features/
│     ├─ filters.js
│     ├─ hero.js
│     ├─ modal.js
│     ├─ pager.js
│     ├─ render.js
│     ├─ scrollTop.js
│     ├─ theme.js
│     └─ ticker.js
├─ index.html
├─ noticia.html
├─ actualidad.html
├─ politica.html
├─ negocios.html
├─ deportes.html
├─ cultura.html
└─ contacto.html
