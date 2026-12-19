# Playbook — Banco de B-roll Ilustrativo con Cuentas Autorizadas (Gemini)

> **Regla editorial inviolable (Bloque 3):** El material sintético generado por IA **jamás** puede utilizarse ni presentarse como evidencia factual en noticias de seguridad, operativos policiales, accidentes, delitos o hechos con menores de edad. Todo clip generado debe marcarse explícitamente con `"syntheticIllustrative": true`.

## 1. Principios de autorización y cumplimiento
- Usar únicamente sesiones del navegador iniciadas por el titular autorizado de cada cuenta.
- **Prohibido** el uso compartido no autorizado de credenciales, extracción de cookies o evasión de límites/CAPTCHAs.
- Registrar trazabilidad completa de cada clip antes de subirlo a Cloudflare R2 y `data/cuenca-broll-manifest.json`.

## 2. Campos obligatorios por clip en `data/cuenca-broll-manifest.json`
| Campo | Descripción |
|---|---|
| `id` | Identificador único (`cuenca-synth-<tema>-<YYYYMMDD>-<nn>`) |
| `sector` / `parroquia` | Sector real de Cuenca representado (ej. `Monay`, `Ricaurte`, `El Barranco`, `Sayausí`) |
| `timeOfDay` | `"day"` o `"night"` |
| `orientation` | `"portrait"` (Reels 9:16) o `"landscape"` (web 16:9) |
| `resolution` | Ej. `"1080x1920"` |
| `tool` / `model` | Ej. `"gemini-veo"` / versión utilizada |
| `account` | Alias interno no sensible de la cuenta autorizada (nunca correo completo ni clave) |
| `sha256` | Hash SHA-256 para evitar duplicados |
| `syntheticIllustrative` | `true` para todo clip generado por IA; `false` (u omitido) para grabación real |
| `approvalStatus` | `"pending"` → `"approved"` solo tras revisión humana |
| `creditLabel` | `"Imagen ilustrativa generada con IA · Cholofino Cuenca"` |

## 3. Cobertura prioritaria para diversificar el banco real
La auditoría de Fase 0 detectó que los **9 clips aprobados** actuales están concentrados en Centro Histórico / Parque Calderón / El Barranco (**6 nocturnos / 3 diurnos**). Priorizar tomas reales diurnas (preferiblemente de teléfono) en:
1. Buses SITP Cuenca en movimiento (lateral derecho y 3/4 trasero, >=1080p).
2. Ríos Tomebamba, Yanuncay, Tarqui y Machángara (parques lineales reales).
3. Parroquias y avenidas fuera del centro: Ordóñez Lasso, Remigio Crespo, Huayna Cápac, Feria Libre, Monay, Ricaurte, Baños, Sayausí, Turi.
