# Auditoría de Seguridad — OWASP Top 10 / ASVS (Bloque 11)

**Fecha base:** `2026-12-19` · **Última actualización:** `2027-01-02` (PRs #232–#256)  
**Alcance:** `apps/web/`, `apps/pipeline/`, `api/`, `vercel.json`, `supabase/migrations/001`–`006`, `npm audit --json` y alertas Dependabot en `main`.  
Documentos relacionados: [MASTER_PLAN_STATUS.md](./MASTER_PLAN_STATUS.md) · [ARQUITECTURA_ECOSISTEMA_2027.md](./ARQUITECTURA_ECOSISTEMA_2027.md).

> **Criterio de honestidad:** Esta revisión cubre análisis estático de código, cabeceras HTTP, dependencias locales (`npm audit --json`) e inspección directa de paneles Oracle Cloud y Supabase. No sustituye pruebas de penetración externas.

## 1. Hallazgos por categoría OWASP Top 10 (2021)

| Categoría | Estado | Evidencia verificada | Riesgo / Acción pendiente |
|---|---|---|---|
| **A01 Broken Access Control** | Controlado | Endpoints internos y `PUT /api/telegram-webhook/` exigen `CRON_SECRET` (`timingSafeEqual`, fail-closed `401`/`503`). Comandos admin en Telegram exigen `TELEGRAM_ADMIN_CHAT_ID`. RLS activo en Supabase (`001`–`006`); solo `service_role` escribe/lee tablas del núcleo. | Mantener acceso SSH (`IP_DEL_SERVIDOR:22`) restringido y actualizar kernel Ubuntu en ventana programada. |
| **A02 Cryptographic Failures** | Endurecido | `Strict-Transport-Security` (`max-age=63072000; includeSubDomains; preload`) en `vercel.json`. Sin secretos hardcodeados en `api/*.ts`. Token Mapillary enviado solo por header `Authorization: OAuth` (PR #254) y Meta Graph solo por header `Authorization: Bearer` (PR #232/#256). | Rotación periódica de `FB_PAGE_TOKEN`, `CRON_SECRET` y claves LLM. |
| **A03 Injection / XSS** | Controlado | Guard automatizado (`xssDefineVars.test.ts`): **0 usos de `define:vars`** y **0 `innerHTML`** en páginas Astro (incluyendo gráficas SVG `createElementNS` en `/investigaciones/` y `/estado/`). `safeJsonLd` escapa `<`. | Mantener `xssDefineVars.test.ts` en cada PR. |
| **A04 Insecure Design** | Mitigado | IA propia de imágenes desconectada de producción (`ENABLE_CUSTOM_LORA_PROD`). Supervisor IA Nivel C (PR #250) jamás falsifica `human_approved = true` y aplica 4 candados deterministas previos al LLM. Juez Editorial Externo (PR #255) bloquea errores geográficos y factuales aunque el puntaje sea alto. | Evaluar rate limiting distribuido en `api/tts.ts` si sube el tráfico público. |
| **A05 Security Misconfiguration** | Controlado | `vercel.json` aplica `CSP`, `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` y `HSTS`. | Evaluar migración gradual fuera de `'unsafe-inline'` en `script-src`. |
| **A06 Vulnerable Components** | **Críticas cerradas** | Migración histórica `astro@7.5.2` bajó GitHub Dependabot de **32 alertas** (`2 critical, 5 high, 18 moderate, 7 low`) a `4` moderadas; posterior retiro de Remotion (PR #232) dejó `npm audit` en **`7` alertas (`0 critical, 4 high, 3 moderate`)** y Dependabot reportó **`9` (`2 high, 7 moderate`)** al push de PR #255 (`2027-01-02`). | Monitorear parches no-breaking de `linkedom` y `astro`/`svgo`; prohibido `npm audit fix --force` (propone downgrades `astro@5.15.9` y `linkedom@0.0.2`). |
| **A07 Auth Failures** | Controlado | `timingSafeEqual` en webhooks y crons; verificación de sesión Supabase en `api/denuncias.ts`. | Revisar expiración de tokens en `api/tts.ts`. |
| **A08 Software & Data Integrity** | Controlado | SHA-256 anti-duplicados en `ocrDocumentParser.ts`, `cuenca-broll-manifest.json` y `officialDocumentHarvester.ts` (PR #256 añade `sourceHost`, `byteLength`, `httpContentType`, `fetchedAt`, `provenanceVerified`). | Validar descarga de PDFs reales en producción (`documents_registry`). |
| **A09 Logging & Monitoring** | Activo | Logs estructurados JSONL con redacción de secretos; `api/health-monitor.ts` vigila RSS y Supabase; `/estado/` (PR #257) añade procedencia y frescura por archivo. | Resolver bloqueo de facturación de GitHub Actions (`Dolvak12`). |
| **A10 SSRF** | Mitigado | `isAllowedOfficialPdfUrl()` (PR #250/#256) restringe el harvester PDF a **allowlist HTTPS oficial** de Cuenca/Azuay/SERCOP/Contraloría, bloqueando IPs privadas, localhost y credenciales embebidas. | Mantener allowlist en nuevos conectores oficiales. |

## 2. Desglose vigente de `npm audit --json` (`0 critical, 4 high, 3 moderate`)

| Paquete | Severidad | Fix automático sugerido | Exposición real y mitigación |
|---|---|---|---|
| `domutils` | `high` | `astro@5.15.9` (breaking) | Build estático Astro y `linkedom` (mitigado por `safeHtmlParser.ts`). |
| `htmlparser2` | `high` | `linkedom@0.0.2` (breaking) | Solo en pipeline vía `safeHtmlParser.ts` (topes `2 MB`/`512 KB`, prof. `96`, `12.000` tags). |
| `linkedom` | `high` | `linkedom@0.0.2` (breaking) | Aislado detrás de `safeHtmlParser.ts`; sin exposición HTTP directa. |
| `css-select` | `high` | `astro@5.15.9` (breaking) | Build-time SSG (`astro build`); no procesa entradas de usuario. |
| `css-what` | `moderate` | `astro@5.15.9` (breaking) | Build-time SSG vía `svgo`/`css-select`. |
| `svgo` | `moderate` | `astro@5.15.9` (breaking) | Optimización estática SVG en build-time. |
| `astro` | `moderate` | `astro@5.15.9` (breaking) | Salida 100 % estática (`output: "static"`). |

## 3. Controles recientes añadidos (PRs #232–#256)

- **PR #232 / #256:** Meta Graph `v24.0` mínimo obligatorio (`resolveFbGraphVersion` eleva `< v24` a `v24.0`) y `Authorization: Bearer`.
- **PR #238:** `safeHtmlParser.ts` + `lightweightPdfExtractor.ts` anti-zip-bomb (`2 MB`/stream, `12 MB` total, rechazo `/Encrypt`).
- **PR #245 / #250 / #256:** redacción LOPDP de cédulas/RUC persona natural antes de persistir en `documents_registry`; migración `006` aplicada en Supabase con retiro de emergencia en 1 toque.
- **PR #255:** blindaje territorial Azuay/Cañar y regla anti-bypass por puntaje en `externalEditorialJudge.ts`.
- **Sin datos privados:** validado por `apps/pipeline/src/__tests__/sinDatosPrivados.test.ts`.
