# 📰 NoticiasCholofino - Professional News PWA
> **v5.0 Golden SEO Edition** | A high-performance, SEO-first news platform designed for Cuenca and Ecuador.

NoticiasCholofino is a modern Progressive Web App (PWA) built with a focus on extreme performance, editorial rigor, and high-end security. It combines a static front-end architecture with dynamic internal systems to provide a "native app" experience on any device.

---

## 🛠 Tech Stack & Core Philosophy
This project avoids heavy frameworks to achieve near-instant load times (Lighthouse >90).
- **Frontend:** Vanilla HTML5, CSS3 (Glassmorphism), JavaScript (ES6+).
- **Core Engine:** Custom "Mahoraga" immunity system for state management and security.
- **Data Layer:** JSON-based state management with Python/MJS automation for feed generation.
- **Performance:** Service Workers (Offline-first), Lazy Loading, Font Preloading.

---

## 🚀 Key Features

### 1. Advanced SEO & Growth Engine
- **Dynamic Sitemaps:** Automatic generation of general and News-specific sitemaps.
- **IndexNow Integration:** Instant indexing for search engines (Bing, Yandex).
- **Google Discover Ready:** Optimized for high-resolution previews and rich snippets.
- **Topic Clusters:** Architecture designed to build thematic authority.

### 2. PWA & Mobile Excellence
- **Installable:** Native look and feel on Android and iOS.
- **Offline Mode:** Full site functionality without internet access via `sw.js`.
- **Editorial UI:** Clean reading mode, smart typography (Outfit/Playfair), and dark mode.

### 3. "Gatekeeper" Security
- **Encrypted Admin:** AES-256-GCM encryption with PBKDF2 key derivation.
- **Stealth Access:** Protected panel accessible only via specific client-side triggers (God Mode).
- **XSS Protection:** Built-in sanitization and security audit systems.

---

## 📂 Project Structure
```text
CHOLOFINO/
├─ Cholofino_VSC_Project/
│  ├─ assets/         # Optimized media (Icons, Logos)
│  ├─ css/            # Modular styles (base, components, layout)
│  ├─ data/           # JSON Databases (news.json, archive/)
│  ├─ js/
│  │  ├─ admin/       # Encryption & Admin logic (gatekeeper.js)
│  │  ├─ core/        # Main engine (mahoraga.js, media.js)
│  │  └─ features/    # UI improvements (PWA, Notifications)
│  ├─ index.html      # Main Entry Point
│  ├─ sw.js           # Service Worker (Cache management)
│  └─ manifest.json   # Web App Manifest
└─ README.md          # Project Documentation
```

---

## 🛠 Installation & Setup

### Prerequisites
- Any simple web server (e.g., **Live Server** for VS Code, Python `http.server`, or Nginx).
- **HTTPS** is required for PWA features (Service Workers) in production environments.

### Local Development
1. Clone the repository.
2. Open the `Cholofino_VSC_Project` folder in your IDE.
3. Start your local server at the project root.
4. Access via `localhost`.

---

## 🤖 Developer Guide (God Mode)
The project includes a specialized administration layer called **God Mode**.
- Administration is handled directly through `admin.html` (Protected).
- Most publishing tasks are automated via the `_build_feed.py` and `validate-data.mjs` scripts.
- To understand the internal "Ritual" access, consult the encrypted gatekeeper logic.

---

*Developed for Cholofino Noticias - Cuenca, Ecuador.*
