# Auditoría de Seguridad — OWASP Top 10 / ASVS (Bloque 11)

**Fecha de auditoría:** 2026-12-19  
**Alcance:** `apps/web/`, `apps/pipeline/`, `api/`, `vercel.json`, `npm audit --json` y alertas reportadas por GitHub Dependabot en `main`.

> **Criterio de honestidad:** Esta revisión cubre análisis estático de código, cabeceras HTTP, dependencias locales (`npm audit --json`) e inspección visual directa de los paneles de Oracle Cloud y Supabase. No sustituye pruebas de penetración externas.

## 1. Hallazgos por categoría OWASP Top 10 (2021)

| Categoría | Estado | Evidencia verificada | Riesgo / Acción pendiente |
|---|---|---|---|
| **A01 Broken Access Control** | Controlado y verificado | `api/cron-news.ts`, `fb-comment.ts`, `fb-story.ts`, `health-monitor.ts`, `telegram-webhook.ts` exigen Bearer/secreto con `timingSafeEqual` y fallan cerrado (`503`) si `CRON_SECRET` falta. `api/denuncias.ts` verifica usuario Supabase y `is_banned`. En Supabase (`cholofino-cuenca`), **RLS está activo** con badge `API Disabled` en `citizen_profiles`, `citizen_reports`, `citizen_report_confirmations` (solo política `*_select_own` para `authenticated`) y `citizen_report_pulses` (sin políticas). En Oracle Cloud (`cholofino-worker-247`), la regla Ingress TCP 22 (`0.0.0.0/0`) ya está abierta y se verificó SSH real vía datos móviles desplegando `OCRia-nano@1.5.2` + `lit 2.26.0` dentro de `cholofino-video-worker`. | El Wi-Fi local sigue bloqueando TCP 22 saliente hacia `IP_DEL_SERVIDOR` (funciona por datos móviles); mantener monitoreo de actualizaciones del kernel Ubuntu (`reboot required` pendiente en mantenimiento programado). |
| **A02 Cryptographic Failures** | Endurecido | Se añadió `Strict-Transport-Security` (`max-age=63072000; includeSubDomains; preload`) en `vercel.json`. Sin secretos hardcodeados en `api/*.ts`. | Verificar rotación periódica de `FB_PAGE_TOKEN`, `CRON_SECRET` y `GROQ_API_KEY`. |
| **A03 Injection / XSS** | Controlado | Guard automatizado (`xssDefineVars.test.ts`): **0 usos de `define:vars`** en archivos `.astro`. `safeJsonLd` escapa `<` como `\\u003c`. `api/denuncias.ts` valida regex estricta en `photo_path`, `sector`, `UUID` y límites geográficos de Cuenca. | Mantener el test `xssDefineVars.test.ts` en cada PR. |
| **A04 Insecure Design** | Mitigado | La IA propia de imágenes está aislada tras `ENABLE_CUSTOM_LORA_PROD=true`; B-roll sintético puede bloquearse como evidencia (`disallowSyntheticForEvidence`); `/denuncias/` declara límites reales de privacidad (no promete anonimato absoluto). | Evaluar *rate limiting* distribuido en `api/tts.ts` si se incrementa el tráfico público. |
| **A05 Security Misconfiguration** | Controlado | `vercel.json` aplica `CSP`, `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` y `HSTS`. En PR `#150` se ajustó `form-action 'self' https://www.facebook.com;` para permitir legítimamente el beacon `POST /tr/` del píxel oficial de Facebook cargado en `BaseLayout.astro` (elimina error de consola CSP). | Considerar endurecer `script-src` para reducir `'unsafe-inline'` mediante nonces/hashes en una iteración futura. |
| **A06 Vulnerable Components** | **Críticas y altas cerradas** | Tras actualizar `astro` a `^7.5.2` (y quitar BOM UTF-8 en `apps/web/package.json`) bajo Node `v22.24.0`, `npm audit --json` bajó de **12** (`1 critical, 2 high, 8 moderate, 1 low`) a **9** (**`0 critical, 0 high, 0 low, 9 moderate`**), y GitHub Dependabot bajó de **32 alertas** (`2 critical, 5 high, 18 moderate, 7 low`) a **4 moderadas** (`0 critical, 0 high, 0 low`). | Las moderadas remanentes corresponden a la cadena de `@remotion/*`/`semver` (npm propone *downgrade* inválido a `@remotion/cli@2.6.8`; no aplicado para no romper Remotion 4). |
| **A07 Auth Failures** | Controlado | Comparación en tiempo constante (`timingSafeEqual`) en endpoints protegidos. | Revisar expiración y alcance de tokens en `api/tts.ts` y webhooks. |
| **A08 Software & Data Integrity** | Controlado | Adaptador `ocrDocumentParser.ts` usa SHA-256 anti-duplicados; los **53 clips** de `data/cuenca-broll-manifest.json` (`38` aprobados) tienen `sha256` real (`0` faltantes). | Mantener verificación SHA-256 al sumar nuevos clips B-roll o documentos OCR. |
| **A09 Logging & Monitoring** | Activo | Logs estructurados JSONL con redacción de secretos y healthcheck en pipeline. | Mantener alertas Telegram ante errores silenciosos de `outbox.json` (caso zombi corregido en PR #131). |
| **A10 SSRF** | Mitigado | URLs de fuentes validadas y timeouts explícitos (`AbortSignal.timeout`) en llamadas `fetch`. | Verificar restricciones de host/red en nuevos adaptadores de ingesta. |

## 2. Detalle de `npm audit --json` y Dependabot (post-migración Astro 7.5.2, Node v22.24.0)
- **Local `npm audit`:** `9` vulnerabilidades (**`0 critical`, `0 high`, `0 low`, `9 moderate`**)
- **GitHub Dependabot (`main`):** **`4` alertas abiertas (todas `medium`)**, trazadas con `npm ls semver css-what`:
  - **`#48` (`semver@7.5.3`, `GHSA-rfgr-cjwv-66j6`, ReDoS en parseo de rangos):** heredada únicamente por `@remotion/cli@4.0.549` / `@remotion/studio@4.0.549` / `@remotion/studio-server@4.0.549` (CLI de renderizado, **no** se ejecuta en endpoints HTTP públicos). Solución sin romper Remotion 4: esperar bump de `@remotion/*` o aplicar override controlado cuando se valide.
  - **`#44`, `#45`, `#46` (`css-what@7.0.0`, `GHSA-9j36-46c5-8qff` / `GHSA-2xp8-p559-r942` / `GHSA-4x64-245j-54h4`):** heredadas únicamente por `astro@7.5.2 -> svgo@4.1.0` (optimización estática SVG en **build-time**, **no** expuesta a entradas de usuarios en runtime). `linkedom` en pipeline ya usa `css-what@8.1.0`.
- **[RESOLVED]** `astro` (`CRITICAL` RCE AVIF + `HIGH` advisories), `zod` (`<4.6.6`), `zod-to-ts`, `css-select` — resueltos en PR `#144` (`astro@7.5.2`, `engines.node >=22.23.4`).

## 3. Verificación directa en Supabase (`cholofino-cuenca` / `ikibqrqelfivpdsgtoum`)
- **RLS activo** y badge `API Disabled` en `citizen_profiles`, `citizen_reports`, `citizen_report_confirmations` (únicamente política `*_select_own` para `authenticated`) y `citizen_report_pulses` (RLS activo, 0 políticas).
- **Historial de migraciones:** `/database/migrations` muestra `"No migrations"` porque `001`–`004` se aplicaron manualmente fuera del tracking de Supabase CLI; las tablas y políticas ya existen y protegen escritura vía `service_role`.

## 4. Actualización 2027-01-01 (PR #232, PR #238, PR #245 y PR #246)
- **Retiro de Remotion abandonado (PR #232):** `npm audit` bajó de **14 → 7** vulnerabilidades (`0 critical`, `4 high`, `3 moderate`), eliminando la cadena `@remotion/*` y reduciendo el árbol de `640 → 429` paquetes.
- **Mitigación runtime para `linkedom`/`domutils <= 4.0.2` (PR #238):** se creó `apps/pipeline/src/security/safeHtmlParser.ts` como único punto autorizado a `parseHTML()`, imponiendo techo de `2 MB` crudo / `512 KB` limpio, eliminación previa de `<script>`/`<style>`/`<svg>`/`<iframe>`/`<template>`/comentarios, profundidad máxima de `96` niveles y tope de `12,000` etiquetas abiertas.
- **Extractor PDF digital ligero anti-zip-bomb (PR #238):** `lightweightPdfExtractor.ts` procesa PDFs digitales con `node:zlib` (`maxOutputLength: 2 MB` por stream, `12 MB` acumulados, rechazo de `/Encrypt` y archivos `> 8 MB`) sin cargar ONNX en Oracle (`952 MiB` RAM).
- **Seguridad en `@Cholofinomolb_bot` (PR #242, #244, #245):** `PUT /api/telegram-webhook/` exige `CRON_SECRET` (`timingSafeEqual`, fail-closed `401`/`503`); `/investigar`, `/contratos`, `/ocr` y `/osint` exigen `TELEGRAM_ADMIN_CHAT_ID` (`0` llamadas a Supabase/`getFile`/Gemini para terceros), sanean metacaracteres PostgREST, aplican tope de `4 MB` en archivos y redactan cédulas personales (LOPDP) antes de escribir en `documents_registry`.
- **Anti-alucinación y control cruzado (PR #246):** `FallbackLLMProvider.generateJsonExcludingSlot()` garantiza que la IA juez no pertenezca a la familia redactora y falla cerrado en Nivel C cuando no existe proveedor ajeno disponible.

### Desglose exacto de `npm audit --json` (`2027-01-01`, `0 critical, 4 high, 3 moderate`)
No se ejecutó `npm audit fix --force` porque todas las rutas automáticas proponen *downgrades* semver-major incompatibles (`astro@5.15.9` o `linkedom@0.0.2`):

| Paquete | Severidad | Fix automático sugerido | Exposición real y mitigación |
|---|---|---|---|
| `domutils` | `high` | `astro@5.15.9` (breaking) | Usado por `css-select` (build estático Astro) y `htmlparser2`/`linkedom` (mitigado por `safeHtmlParser.ts`). |
| `htmlparser2` | `high` | `linkedom@0.0.2` (breaking) | Solo en pipeline vía `safeHtmlParser.ts` (topes de tamaño, profundidad y etiquetas). |
| `linkedom` | `high` | `linkedom@0.0.2` (breaking) | Aislado detrás de `safeHtmlParser.ts`; sin exposición HTTP directa. |
| `css-select` | `high` | `astro@5.15.9` (breaking) | Build-time SSG (`astro build`); no procesa entradas de usuarios en runtime. |
| `css-what` | `moderate` | `astro@5.15.9` (breaking) | Build-time SSG vía `svgo`/`css-select`. |
| `svgo` | `moderate` | `astro@5.15.9` (breaking) | Optimización estática de SVGs en build-time. |
| `astro` | `moderate` | `astro@5.15.9` (breaking) | Solo salida estática (`output: "static"`). |

**Acción pendiente:** monitorear releases menores/parches de `linkedom` y `astro`/`svgo` que resuelvan `domutils`/`css-what` sin *downgrade*. Nota: GitHub Dependabot en `main` puede reportar conteo distinto (`9`: `2 high, 7 moderate`) según la fecha de sincronización de su grafo de alertas.
