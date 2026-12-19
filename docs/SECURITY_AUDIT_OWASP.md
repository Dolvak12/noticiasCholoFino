# Auditoría de Seguridad — OWASP Top 10 / ASVS (Bloque 11)

**Fecha de auditoría:** 2026-12-19  
**Alcance:** `apps/web/`, `apps/pipeline/`, `api/`, `vercel.json`, `npm audit --json` y alertas reportadas por GitHub Dependabot en `main`.

> **Criterio de honestidad:** Esta revisión cubre análisis estático de código, cabeceras HTTP y dependencias locales. No sustituye pruebas de penetración externas ni auditoría de reglas RLS dentro del panel de Supabase.

## 1. Hallazgos por categoría OWASP Top 10 (2021)

| Categoría | Estado | Evidencia verificada | Riesgo / Acción pendiente |
|---|---|---|---|
| **A01 Broken Access Control** | Controlado en código | `api/cron-news.ts`, `fb-comment.ts`, `fb-story.ts`, `health-monitor.ts`, `telegram-webhook.ts` exigen Bearer/secreto con `timingSafeEqual` y fallan cerrado (`503`) si `CRON_SECRET` falta. `api/denuncias.ts` verifica usuario Supabase y `is_banned`. | Auditar políticas RLS directamente en el dashboard de Supabase y la lista de seguridad TCP 22 de Oracle Cloud (`129.80.107.89`). |
| **A02 Cryptographic Failures** | Endurecido | Se añadió `Strict-Transport-Security` (`max-age=63072000; includeSubDomains; preload`) en `vercel.json`. Sin secretos hardcodeados en `api/*.ts`. | Verificar rotación periódica de `FB_PAGE_TOKEN`, `CRON_SECRET` y `GROQ_API_KEY`. |
| **A03 Injection / XSS** | Controlado | Guard automatizado (`xssDefineVars.test.ts`): **0 usos de `define:vars`** en archivos `.astro`. `safeJsonLd` escapa `<` como `\\u003c`. `api/denuncias.ts` valida regex estricta en `photo_path`, `sector`, `UUID` y límites geográficos de Cuenca. | Mantener el test `xssDefineVars.test.ts` en cada PR. |
| **A04 Insecure Design** | Mitigado | La IA propia de imágenes está aislada tras `ENABLE_CUSTOM_LORA_PROD=true`; B-roll sintético puede bloquearse como evidencia (`disallowSyntheticForEvidence`); `/denuncias/` declara límites reales de privacidad (no promete anonimato absoluto). | Evaluar *rate limiting* distribuido en `api/tts.ts` si se incrementa el tráfico público. |
| **A05 Security Misconfiguration** | Controlado | `vercel.json` aplica `CSP`, `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` y `HSTS`. | Considerar endurecer `script-src` para reducir `'unsafe-inline'` mediante nonces/hashes en una iteración futura. |
| **A06 Vulnerable Components** | **Atención requerida (abierto)** | `npm audit --json` detectó **12 vulnerabilidades** locales (**1 crítica**, **2 altas**, **8 moderadas**, **1 baja**); GitHub Dependabot reporta **32 alertas** en la rama principal (**2 críticas**, **5 altas**, **18 moderadas**, **7 bajas**). | Todas las correcciones críticas/altas de `npm audit` exigen saltos **mayores rompientes** (`astro@7.5.2`, que actualiza `zod`/`svgo`/`css-select`, o *downgrade* inválido de `@remotion/cli@2.6.8`). **No** se ejecutó `npm audit fix --force` para evitar romper producción. Planificar ventana de migración controlada Astro 6→7 con pruebas completas. |
| **A07 Auth Failures** | Controlado | Comparación en tiempo constante (`timingSafeEqual`) en endpoints protegidos. | Revisar expiración y alcance de tokens en `api/tts.ts` y webhooks. |
| **A08 Software & Data Integrity** | Parcial | Adaptador `ocrDocumentParser.ts` usa SHA-256 anti-duplicados; `cuencaBrollBank.ts` incorpora campo `sha256`. | Completar cálculo de `sha256` para los 23 clips existentes del manifiesto B-roll (hoy 23/23 carecen del hash). |
| **A09 Logging & Monitoring** | Activo | Logs estructurados JSONL con redacción de secretos y healthcheck en pipeline. | Mantener alertas Telegram ante errores silenciosos de `outbox.json` (caso zombi corregido en PR #131). |
| **A10 SSRF** | Mitigado | URLs de fuentes validadas y timeouts explícitos (`AbortSignal.timeout`) en llamadas `fetch`. | Verificar restricciones de host/red en nuevos adaptadores de ingesta. |

## 2. Detalle de `npm audit --json` (local, 2026-12-19)
- **[CRITICAL]** `astro` (`*`) → `fixAvailable: astro@7.5.2` (`isSemVerMajor: true`)
- **[HIGH]** `zod` (`<4.6.6`) → `fixAvailable: astro@7.5.2` (`isSemVerMajor: true`)
- **[HIGH]** `zod-to-ts` (`<=1.2.0`) → `fixAvailable: astro@7.5.2` (`isSemVerMajor: true`)
- **[MODERATE]** `@remotion/bundler`, `@remotion/cli`, `@remotion/studio`, `@remotion/studio-server`, `semver` → sugerencia de npm propone *downgrade* a `@remotion/cli@2.6.8` (no recomendado; rompe Remotion 4)
- **[MODERATE]** `css-select`, `css-what`, `svgo` → `fixAvailable: astro@7.5.2` (`isSemVerMajor: true`)
