# 📰 NoticiasCholofino - PWA de Noticias Profesional
> **v5.0 Golden SEO Edition** | Una plataforma de noticias de alto rendimiento, orientada a SEO, diseñada para Cuenca y Ecuador.

NoticiasCholofino es una Progressive Web App (PWA) moderna construida con un enfoque en rendimiento extremo, rigor editorial y seguridad de alto nivel. Combina una arquitectura front-end estática con sistemas internos dinámicos para ofrecer una experiencia de "app nativa" en cualquier dispositivo.

---

## 🛠 Stack Tecnológico y Filosofía Core
Este proyecto evita frameworks pesados para lograr tiempos de carga casi instantáneos (Lighthouse >90).
- **Frontend:** HTML5 básico, CSS3 (Glassmorphism), JavaScript (ES6+).
- **Motor Core:** Sistema de inmunidad personalizado "Mahoraga" para gestión de estado y seguridad.
- **Capa de Datos:** Gestión de estado basada en JSON con automatización en Python/MJS para la generación de feeds.
- **Rendimiento:** Service Workers (Offline-first), Lazy Loading, Precarga de fuentes.

---

## 🚀 Características Clave

### 1. Motor de Crecimiento y SEO Avanzado
- **Sitemaps Dinámicos:** Generación automática de sitemaps generales y específicos para noticias.
- **Integración IndexNow:** Indexación instantánea para motores de búsqueda (Bing, Yandex).
- **Listo para Google Discover:** Optimizado para vistas previas de alta resolución y fragmentos enriquecidos.
- **Racimos Temáticos (Topic Clusters):** Arquitectura diseñada para construir autoridad temática.

### 2. PWA y Excelencia Móvil
- **Instalable:** Apariencia y funcionamiento de app nativa en Android e iOS.
- **Modo Offline:** Funcionalidad completa del sitio sin conexión a internet mediante `sw.js`.
- **UI Editorial:** Modo de lectura limpio, tipografía inteligente (Outfit/Playfair) y modo oscuro.

### 3. Seguridad "Gatekeeper"
- **Admin Cifrado:** Cifrado AES-256-GCM con derivación de claves PBKDF2.
- **Acceso Sigiloso:** Panel protegido accesible solo mediante disparadores específicos del lado del cliente (God Mode).
- **Protección XSS:** Sistemas integrados de sanitización y auditoría de seguridad.

### 4. Mejoras Visuales v5.1 (User Delight)
- **Navegación Inferior Móvil:** Barra de acceso rápido con animaciones de pulso y feedback táctil.
- **Lógica Inteligente de Secciones:** El botón de secciones ahora detecta la página actual, realiza un scroll suave al inicio e ilumina la categoría activa.
- **Estabilidad Reforzada:** Optimización de conflictos entre animaciones CSS y observadores de seguridad (Mahoraga).

---

## 📂 Estructura del Proyecto
```text
CHOLOFINO/
├─ Cholofino_VSC_Project/
│  ├─ assets/         # Multimedia optimizada (Iconos, Logos)
│  ├─ css/            # Estilos modulares (base, componentes, diseño)
│  ├─ data/           # Bases de datos JSON (news.json, archive/)
│  ├─ js/
│  │  ├─ admin/       # Lógica de cifrado y administración (gatekeeper.js)
│  │  ├─ core/        # Motor principal (mahoraga.js, media.js)
│  │  └─ features/    # Mejoras de UI (PWA, Notificaciones)
│  ├─ index.html      # Punto de entrada principal
│  ├─ sw.js           # Service Worker (Gestión de caché)
│  └─ manifest.json   # Manifiesto de Web App
└─ README.md          # Documentación del Proyecto
```

---

## 🛠 Instalación y Configuración

### Requisitos Previos
- Cualquier servidor web sencillo (ej. **Live Server** para VS Code, `http.server` de Python, o Nginx).
- Se requiere **HTTPS** para las funciones de PWA (Service Workers) en entornos de producción.

### Desarrollo Local
1. Clona el repositorio.
2. Abre la carpeta `Cholofino_VSC_Project` en tu IDE.
3. Inicia tu servidor local en la raíz del proyecto.
4. Accede a través de `localhost`.

---

## 🤖 Guía del Desarrollador (God Mode)
El proyecto incluye una capa de administración especializada llamada **God Mode**.
- La administración se gestiona directamente a través de `admin.html` (Protegido).
- La mayoría de las tareas de publicación están automatizadas mediante los scripts `_build_feed.py` y `validate-data.mjs`.
- Para entender el acceso interno por "Ritual", consulta la lógica cifrada del gatekeeper.

---

## 🏆 Evolución y Estado Actual (2026)
Este proyecto ha evolucionado desde una web estática básica (2024) hasta convertirse en una **PWA de Alto Rendimiento**.

| NoticiasCholofino (v5.2) | Medios Tradicionales |
| :--- | :--- |
| 🚀 **< 1s** Carga | 🐢 **4-8s** Carga |
| 📱 **App Nativa** (PWA) | 🌐 Web Pesada |
| 🛡️ **Blindado** (Estático) | 🔓 Vulnerable (CMS) |
| 💰 **Costo $0** | 💸 Costo Alto |

> *"No es solo una web de noticias, es una lección de ingeniería de software."*

---

*Desarrollado para Cholofino Noticias - Cuenca, Ecuador.*
