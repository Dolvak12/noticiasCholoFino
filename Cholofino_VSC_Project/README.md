# NoticiasCholofino (Versión "New York Times de Ecuador") - v5.0 Golden SEO

Sitio web de noticias de alto rendimiento (PWA), diseñado para **Cuenca y Ecuador**.
Combina estática ultra-rapida (HTML/JS) con funcionalidades de "App Nativa" y un sistema de administración seguro.

---

## 🚀 Características Clave (v5.0 - Golden SEO)

### 1. Experiencia de Usuario (UX) Premium
- **Diseño Glassmorphism**: Estética moderna con desenfoques y sombras suaves.
- **Tipografía Editorial**: Uso de fuentes 'Outfit' y 'Playfair Display' optimizadas.
- **Carga Instantánea**: Puntuación Lighthouse >90 en PC y Móvil.
  - Fuentes precargadas.
  - Scripts diferidos (`defer`).
  - Imágenes optimizadas (LCP/CLS fixes).

### 2. PWA (Progressive Web App)
- **Instalable**: Funciona como una App nativa en Android y iOS.
- **Offline First**: Gracias al Service Worker (`sw.js`), el sitio carga sin internet si ya fuiste visitado.
- **Notificaciones Inteligentes**: Sistema respetuoso que entiende el "Ahora no" (Cooldown de 24h).
- **Soporte iOS**: Instrucciones personalizadas para iPhone/iPad.

### 3. Seguridad Militar (Gatekeeper)
- **Panel Admin Oculto**: Accesible solo mediante ritual (URL secreta o comando).
- **Cifrado AES-256-GCM**: El sistema de login deriva llaves con PBKDF2 (100k iteraciones).
- **Anti-Brute Force**: Retardo artificial y bloqueo automático por inactividad.
- **Cumplimiento Legal**: `privacy.html` adaptado a la LOPDP de Ecuador.

### 4. Funcionalidades de Noticias
- **Modales Rápidos**: Lectura de noticias sin recargar la página.
- **Embeds Inteligentes**: TikTok y YouTube con "Lazy Loading" (no ralentizan la web).
- **Ticker de Última Hora**: Barra de noticias urgentes en tiempo real.
- **Modo Lectura**: Botón para limpiar la interfaz y enfocar el texto.

### 5. Motor de Crecimiento & SEO (v5.0 - Golden SEO)
- **Sitemap News Dinámico**: Generación instantánea de `sitemap.xml` y `news-sitemap.xml`.
- **Protocolo IndexNow**: Notificación inmediata a Bing y Yandex para indexación en segundos.
- **Google Discover Optimization**: Imágenes de alta resolución (1200px) y etiquetas `max-image-preview:large`.
- **Estrategia de Racimos (Clusters)**: Estructura de contenido vinculada para maximizar autoridad temática.
- **Analytics & Conversion**: Rastreo avanzado con GA4 para botones de acción (WhatsApp, Mapas).

---

## 🛠️ Instalación y Desarrollo

### Requisitos
- **Servidor Web**: Necesario para evitar CORS (Live Server en VS Code es ideal).
- **HTTPS**: Obligatorio para PWA y Service Workers en producción.

### Ejecución Local
1. Abrir carpeta en VS Code.
2. Click derecho en `index.html` -> "Open with Live Server".
3. ¡Listo!

---

## 📂 Estructura del Proyecto

```text
CHOLOFINO/
├─ assets/              # Imágenes, iconos y logos optimizados
├─ css/                 # Estilos modulares (base, components, layout)
├─ data/                # Base de datos JSON (news.json, archive)
├─ js/
│ ├─ admin/             # Lógica del panel secreto (gatekeeper.js)
│ ├─ core/              # Motor del sitio (mahoraga.js, media.js)
│ ├─ features/          # PWA, Notificaciones, UI Improvements
│ └─ app.js             # Orquestador principal
├─ index.html           # Portada
├─ admin.html           # Panel de Control (Protegido)
├─ privacy.html         # Política de Privacidad (Legal Complet)
├─ sw.js                # Service Worker (Caché Offline)
└─ manifest.json        # Configuración de App Instalable
```

## 🤖 Mahoraga (El Núcleo)
El archivo `js/core/mahoraga.js` actúa como el sistema inmunológico y gestor del sitio:
- Gestiona preferencias de usuario.
- Controla el Service Worker.
- Protege contra XSS y ataques básicos.

---

## 💡 Estado del Proyecto: 🏁 FINALIZADO (Golden)

Este proyecto ha alcanzado su versión "Gold". Es estable, seguro y rápido.

### ¿Cómo Administrar?
Para subir noticias, usa el **Panel de Control (God Mode)**.
- Lee el manual secreto: `HOW_TO_USE_GOD_MODE.md` (Solo para el dueño).
- El panel está protegido contra Google y curiosos.

---

## 📝 Notas de Versión
- **v5.0 (Golden SEO)**: Integración de IndexNow, Sitemaps de noticias, optimización para Google Discover y estrategia de Topics Clusters.
- **v4.1 (Mobile Polish)**: Corrección crítica de layout en embed gate móvil (TikTok), branding Andes Network Media.
- **v4.0 (Golden Release)**: Restauración de seguridad, Inyector JSON manual, PWA finalizada.
- **v3.5 (Growth Engine)**: SEO avanzado, Analytics, soporte YouTube Shorts, Sitemap automático.
- **v3.0**: Auditoría completa, fixes de rendimiento, PWA nativa.

---

*Desarrollado para Cholofino Noticias - Cuenca, Ecuador.*
