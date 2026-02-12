# Seguridad de Cholofino (SECURITY.md)

## Arquitectura de Seguridad
Este sitio web opera bajo una arquitectura **Jamstack (Static Site)**. Esto proporciona un nivel de seguridad extremadamente alto por diseño.

### ¿Por qué es seguro?
1.  **Sin Base de Datos**: No hay SQL que inyectar (SQL Injection imposible).
2.  **Sin Servidor Backend**: No hay servidor Node.js/PHP que hackear o infectar con webshells.
3.  **Contenido Estático**: Los archivos `.html` y `.js` son servidos directamente por Netlify (CDN).

## Vectores de Ataque y Mitigaciones

| Ataque Potencial | Estado | ¿Por qué no funciona aquí? |
| :--- | :--- | :--- |
| **XSS (Cross Site Scripting)** | 🛡️ Protegido | El código usa `textContent` y `safeUrl` (en `dom.js`) que bloquea `javascript:` y `data:`. No se usa `innerHTML` inseguro con datos de usuario. |
| **Subida de Archivos Maliciosos** | 🛡️ Protegido | El panel de admin es "offline". Genera archivos en TU computadora, no en el servidor. Un atacante no puede subir nada a la web sin tu contraseña de GitHub. |
| **Robo de Base de Datos** | 🛡️ Protegido | No existe base de datos. Toda la información está en `news.json` que es público. No hay datos de usuarios que robar. |
| **Ataque DDoS / Tráfico** | 🛡️ Protegido | Netlify maneja el tráfico globalmente. |
| **Costos de API (Google Maps/Cloud)** | 🛡️ Protegido | El sistema de Clima cachea la ubicación por 30 minutos para no abusar de las APIs gratuitas. |

## Panel de Administración
El archivo `admin.html` y la carpeta `js/admin/` contienen herramientas para generar noticias.

- **Protección de Acceso**: Protegido por `gatekeeper.js` (Hash SHA-256).
- **Protección de Indexación**:
    - `robots.txt`: Disallow `/js/admin/`
    - `netlify.toml`: Header `X-Robots-Tag: noindex` (Google ignora estos archivos incluso si tiene el link).

## Cómo reportar vulnerabilidades
Si encuentras un problema, contacta al desarrollador principal.

---
*Última auditoría: 2026-01-30 - Revisión Profunda de Código (Code Audit)*

## Protección de Identidad (DNS & Phishing)
Para evitar que hackers envíen correos falsos fingiendo ser `cholofino.netlify.app` (o tu dominio personalizado), debes configurar estos registros en tu proveedor de dominio (Godaddy, Namecheap, etc):

### 1. SPF (Sender Policy Framework)
Define quién puede enviar correos. Si usas Gmail/Workspace:
`TYPE: TXT` | `HOST: @` | `VALUE: v=spf1 include:_spf.google.com ~all`

### 2. DMARC (Domain-based Message Authentication)
Le dice al mundo qué hacer con los correos falsos (Rechazarlos).
`TYPE: TXT` | `HOST: _dmarc` | `VALUE: v=DMARC1; p=reject; rua=mailto:admin@cholofino.netlify.app`

> **Nota:** Esto se configura en el panel de tu dominio, no en el código fuente.
