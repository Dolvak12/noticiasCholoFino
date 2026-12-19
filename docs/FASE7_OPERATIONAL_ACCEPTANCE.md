# FASE 7 — Auditoría Operativa y Aceptación del Plan Maestro (`cholofino.com`)

**Fecha de auditoría:** 2026-12-19  
**Commit auditado en `main`:** `40738bcc` (PRs `#131` → `#137`)  
**Alcance:** verificación en vivo (HTTP de solo lectura, cabeceras, CSS compilado), auditoría de cableado real en `apps/pipeline/src/`, ejecución completa de `typecheck` + `test` + `build`, análisis de `data/outbox.json`, `npm audit --json` y alertas abiertas de GitHub Dependabot.  
**Restricción respetada:** no se ejecutaron publicaciones de prueba en Facebook ni en el sitio en producción, ni actualizaciones destructivas de dependencias.

---

## 1. Estado real de las seis fases (PR #131 → #137)

| Fase | PR / Commit | Qué está realmente en vivo hoy | Qué NO está cableado o sigue pendiente |
|---|---|---|---|
| **Fase 0** | `#131` (`3e48511e`) | Deadlock de `outbox.json` corregido (`dispatchedAt` + recuperación zombi). Reel P0 `1152646117660367` verificado en vivo en Facebook (`ready`). Worker Oracle activo y auto-sincronizando (`ed35f058`, `d3ad17c6`). Cola actual: `60` registros (`16 done`, `6 pending`, `38 failed` por expiración/filtro). | Sin acceso SSH directo a Oracle (`129.80.107.89:22` timeout) para leer logs internos del contenedor. |
| **Fase 1** | `#132` (`5d3a1ccb`) | Identidad histórica `fb5df334` en vivo en `https://cholofino.com/` (`#0b1120`, `#f8f7f4`, `Playfair Display`, `Outfit`, `border-left:4px solid` confirmados en `/_astro/index.Lre1dRBR.css`). Reglas editoriales reforzadas activas en `paraphraser.ts`. | `evaluateEditorialQuality()` en `qualityBenchmark.ts` tiene **0 llamadores** fuera de tests. |
| **Fase 2** | `#133` (`b68f6101`) | IA propia de imágenes aislada de producción (`ENABLE_CUSTOM_LORA_PROD === 'true'` en `aiEditorialImageGenerator.ts`). `data/image-ai-registry.json` y `data/video-brand-memory.json` (con claves `captions.wordsPerChunk` restauradas en `#137`) presentes. | `analyzeVideoInsightsFile()` tiene **0 llamadores** en producción. `disallowSyntheticForEvidence` tiene **0 llamadores** desde renderizadores. `cuenca-broll-manifest.json` sigue con 23 clips (**9 aprobados**: 6 noche / 3 día en el centro, 0 `sha256`). Cero clips nuevos generados vía Gemini en navegador interno. |
| **Fase 3** | `#134` (`3aeb65d7`) | `/cronica-cuenca/` en vivo (`200 OK`). Aviso honesto de límites reales de privacidad en vivo en `/denuncias/` (`200 OK`). | `parseDocumentWithOcriaNano()` tiene **0 llamadores** en ingesta y `liteparse` no está instalado. `isAutoReelEligibleByPriority()` tiene **0 llamadores** en `run.ts`/`flushOutbox.ts`. |
| **Fase 4** | `#135` (`e5796c1f`) | `NewsMediaOrganization` con `ethicsPolicy` y `actionableFeedbackPolicy` en vivo en `https://cholofino.com/`. `llms.txt` (`200 OK`) y `llms-full.txt` (`200 OK`, `35,284 B`) exponen `/cronica-cuenca/`, `/denuncias/`, `/sobre/` y `/cuenca-hoy/`. | Sin corrida real ejecutada aún en ChatGPT, Gemini ni DeepSeek (`docs/ai-visibility-benchmark.md` es solo plantilla). |
| **Fase 5** | `#136` (`851d0a31`) | `/cuenca-hoy/` en vivo (`200 OK`, `199,368 B`) con `cuencaHoyPrefsBar`, `Metodología del semáforo`, `localStorage` `cholofino_cuenca_hoy_muted_boards_v1` y enlace a `/cronica-cuenca/`. | No hay telemetría/pruebas con usuarios reales que midan retención saludable ni fatiga tras el cambio. |
| **Fase 6** | `#137` (`40738bcc`) | `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`, `CSP`, `X-Frame-Options: SAMEORIGIN` confirmados en vivo en las 10 URLs probadas. `api/*.ts` usa `timingSafeEqual` y fail-closed `503`. | Siguen abiertas **12 vulnerabilidades `npm audit`** / **32 alertas Dependabot** (2 críticas `astro`, 5 altas `astro`/`zod`). |

---

## 2. Matriz de requisitos y evidencias (clasificación obligatoria)

| Bloque / Requisito | Clasificación | Evidencia reproducible |
|---|---|---|
| **B1 · Recuperar formato editorial histórico (`fb5df334`)** | `IMPLEMENTADO Y VERIFICADO` | `200 https://cholofino.com/` (`151,851 B`); `/_astro/index.Lre1dRBR.css` contiene `Playfair Display`, `Outfit`, `#f8f7f4`, `border-left:4px solid`; `#0b1120` en HTML; `webEditorialRedesign.test.ts` pass; build 752 págs. |
| **B2.1 · Desconectar IA propia de imágenes de producción** | `IMPLEMENTADO Y VERIFICADO` | `aiEditorialImageGenerator.ts` exige `ENABLE_CUSTOM_LORA_PROD === 'true'` para `hasCustomLoraApi` y `canUseCustomLora`; `CUSTOM_LORA_API_URL` no está en producción; `pr133` pass. |
| **B2.1 · Reaprendizaje continuo y evaluación automática IA imágenes** | `IMPLEMENTACIÓN PARCIAL` | Existen `data/image-ai-registry.json` (`flux2-klein-4b-v2`, río `9/10`, bus `7.5/10`) y `imageAiGovernance.ts`, pero `isCustomLoraEnabledInProduction()` tiene **0 llamadores** en el flujo principal y falta un ciclo automático de evaluación + fotos nítidas `>=1024px` de buses para `v3`. |
| **B2.2 · IA de edición de vídeo activa y ciclo de aprendizaje** | `IMPLEMENTACIÓN PARCIAL` | `data/video-brand-memory.json` (restaurado y validado por `viralVideoDirector.test.ts`) y `data/video-insights.json` (31 Reels) están activos; pero `analyzeVideoInsightsFile()` tiene **0 llamadores** en producción y técnicas avanzadas (J-cuts/L-cuts/match cuts) no están automatizadas. |
| **B3 · Catálogo B-roll ampliado y bloqueo sintético en sucesos** | `IMPLEMENTACIÓN PARCIAL` | `cuencaBrollBank.ts` implementa el esquema ampliado, `searchCuencaBrollCatalog()`, `summarizeCuencaBrollCoverage()` y `disallowSyntheticForEvidence`; pero **0 llamadores** pasan `disallowSyntheticForEvidence: true` desde `remotionBridge.ts`/`editorialLiteRenderer.ts`, y los 23 clips actuales carecen de `sha256` (9 aprobados: 6 noche / 3 día, 100% centro). |
| **B3 · Producción autónoma B-roll vía navegador interno + Gemini** | `NO IMPLEMENTADO` | Solo existe documentación (`docs/broll-gemini-playbook.md`). Cero clips generados, descargados ni catalogados mediante sesiones Gemini autorizadas en navegador interno. |
| **B4.1 · Corrección de causa raíz del deadlock de publicación** | `IMPLEMENTADO Y VERIFICADO` | PR `#131` (`dispatchedAt` + recuperación zombi). Reel P0 `1152646117660367` verificado `ready` en Facebook. Worker Oracle sincroniza automáticamente (`ed35f058`, `d3ad17c6`). `outbox.json`: `16 done`, `6 pending`, `38 failed` por expiración/filtro (0 fallos de deadlock). |
| **B4.2 / B4.3 · Priorización P0–P3 y Reels automáticos en el worker** | `IMPLEMENTACIÓN PARCIAL` | `classifyEditorialPriorityTier()` y `isAutoReelEligibleByPriority()` están probados (`pr131`, `pr134`), pero `isAutoReelEligibleByPriority()` tiene **0 llamadores** en `run.ts`/`flushOutbox.ts`. |
| **B5 · Redacción profesional (prompts y estándares)** | `IMPLEMENTADO Y VERIFICADO` | `paraphraser.ts` `SYSTEM_PROMPT` reforzado (separación fáctica, discrepancias entre fuentes, protección de menores/víctimas) activo en el pipeline; validado por `pr132`. |
| **B5 · Benchmark automático de calidad integrado al flujo** | `IMPLEMENTACIÓN PARCIAL` | `evaluateEditorialQuality()` funciona y pasa tests (`pr132`), pero tiene **0 llamadores** en el pipeline real de redacción/publicación. |
| **B6.1–6.3 · Identidad técnica, Schema.org, `llms.txt`, feeds** | `IMPLEMENTADO Y VERIFICADO` | Live `200 OK`: `/`, `/sobre/`, `/llms.txt`, `/llms-full.txt`, `/robots.txt`, `/rss.xml`, `/sitemap.xml`. HTML de portada incluye `ethicsPolicy` y `actionableFeedbackPolicy`. `llms.txt` y `llms-full.txt` incluyen `/cronica-cuenca/`, `/denuncias/`, `/cuenca-hoy/` y `/sobre/`. |
| **B6.4–6.5 · Corrida real de visibilidad en ChatGPT, Gemini, DeepSeek** | `NO IMPLEMENTADO` | Solo existe el protocolo/plantilla `docs/ai-visibility-benchmark.md`. Pendiente de ejecución manual en sesión limpia. |
| **B7 · Red de Denuncias: transparencia, PII y validaciones** | `IMPLEMENTADO Y VERIFICADO` | Live `200 https://cholofino.com/denuncias/` (`163,538 B`) muestra `Límites reales de privacidad` y `no prometemos anonimato absoluto`. `api/denuncias.ts` aplica auth Supabase, filtro PII (teléfono, cédula/RUC, email), límites de Cuenca y regex estricta de `photo_path`. |
| **B7 · Auditoría RLS en panel Supabase** | `BLOQUEADO POR DEPENDENCIA EXTERNA` | Las políticas RLS de PostgreSQL residen en el dashboard de Supabase y no son auditables solo desde el repositorio. |
| **B8 · Cuenca Hoy móvil: metodología del semáforo y autonomía** | `IMPLEMENTADO Y VERIFICADO` | Live `200 https://cholofino.com/cuenca-hoy/` (`199,368 B`) incluye `Metodología del semáforo`, `cuencaHoyPrefsBar`, `cholofino_cuenca_hoy_muted_boards_v1` y enlace a `/cronica-cuenca/`. Sin `define:vars`. |
| **B9 · Integración `OCRia-nano-1.5` / `liteparse`** | `IMPLEMENTACIÓN PARCIAL` / `BLOQUEADO POR DEPENDENCIA EXTERNA` | Adaptador `ocrDocumentParser.ts` implementado con SHA-256, confianza y fallback seguro (`pr134`), pero tiene **0 llamadores** en ingesta y `liteparse` no está instalado localmente (`NOT_INSTALLED_LOCALLY`) ni verificado en Oracle (SSH bloqueado). |
| **B10 · Sección editorial Crónica Cuenca** | `IMPLEMENTADO Y VERIFICADO` | Live `200 https://cholofino.com/cronica-cuenca/` con `Crónica Cuenca` renderizado y enlace en `Footer.astro`; `MobileBottomNav` conserva 5 íconos (`pr88`). |
| **B11 · Cabeceras HTTP, XSS, auth en `api/`** | `IMPLEMENTADO Y VERIFICADO` | Live `HSTS=max-age=63072000; includeSubDomains; preload`, `CSP`, `X-Frame-Options: SAMEORIGIN` en las 10 rutas. `xssDefineVars.test.ts`: 0 `define:vars`. `api/*.ts` usa `timingSafeEqual` y fail-closed `503`. |
| **B11 · Remediación vulnerabilidades críticas/altas de dependencias** | `BLOQUEADO POR DEPENDENCIA EXTERNA` | 32 alertas Dependabot (2 críticas `astro`, 5 altas `astro`/`zod`) y 12 vulnerabilidades `npm audit`. Requieren salto mayor `astro@5.18.2 → 7.x` (aprobación + rama dedicada). |
| **B12 · Panel operativo en vivo de los 11 indicadores** | `NO IMPLEMENTADO` | Solo existe el documento estático `docs/MASTER_PLAN_STATUS.md`. No hay dashboard automatizado en vivo consolidando OCR, B-roll, IA Search, seguridad y publicación. |
| **Infra · Acceso SSH directo a Oracle (`129.80.107.89:22`)** | `BLOQUEADO POR DEPENDENCIA EXTERNA` | `Connection timed out` desde IP local (Security List de OCI o CGNAT del ISP). |
| **Infra · CI remoto en GitHub Actions (`Dolvak12`)** | `BLOQUEADO POR DEPENDENCIA EXTERNA` | Bloqueado por facturación de GitHub Actions; toda validación se ejecuta localmente. |

---

## 3. Resultados completos de pruebas (ejecutados sobre `main` `40738bcc`)

- **`npm --workspace @cholofino/pipeline run typecheck`:** `0` errores (`tsc --noEmit`).
- **`npm --workspace @cholofino/pipeline test` (`task-23224`):**
  - `# tests 456`
  - `# suites 97`
  - `# pass 456`
  - `# fail 0`
  - `# cancelled 0`
  - `# skipped 0`
  - `# todo 0`
  - `# duration_ms 91587.977`
- **`npm --workspace @cholofino/web run build` (`task-23224`):** **752 páginas generadas sin errores en 17.16s**.
- **Verificación HTTP en vivo (`200 OK` en 10/10 URLs):** `/`, `/cronica-cuenca/`, `/cuenca-hoy/`, `/denuncias/`, `/sobre/`, `/llms.txt`, `/llms-full.txt`, `/robots.txt`, `/rss.xml`, `/sitemap.xml` — todas con `HSTS`, `CSP` y `X-Frame-Options: SAMEORIGIN`.

---

## 4. Problemas de producción y brechas encontradas

1. **Módulos nuevos creados pero aún sin cablear al pipeline real (deuda de integración):** `evaluateEditorialQuality()`, `analyzeVideoInsightsFile()`, `parseDocumentWithOcriaNano()`, `isAutoReelEligibleByPriority()` y `disallowSyntheticForEvidence` solo tienen referencias en sus propios archivos y en pruebas unitarias. No están ejecutándose todavía durante la ingesta/redacción/renderizado automático.
2. **Histórico `failed` en `data/outbox.json` (38 de 60):** se desglosa en `expired-stale-prev-day` (18), `expired-stale-alert-8h` (9), `expired-over-12h` (7) y `editorial-fluff-filtered` (4). No son fallos de red/deadlock actuales sino noticias expiradas o descartadas editorialmente, pero conviene archivar/limpiar entradas viejas para facilitar observabilidad.
3. **Poca diversidad en el banco B-roll:** 9 clips aprobados (6 noche / 3 día), concentrados en Centro Histórico / Parque Calderón / El Barranco y sin `sha256` (23/23).
4. **Dependencias transitivas vulnerables:** aunque las dependencias directas declaran `zod: "^4.6.7"`, `astro: "~5.18.2"` arrastra dependencias transitivas vulnerables (`zod <4.6.6`, `css-what`, `css-select`, `svgo`).
5. **Sin SSH directo a Oracle ni CI remoto en GitHub Actions.**

---

## 5. Vulnerabilidades y plan de remediación (evidencia exacta)

### Alertas abiertas de GitHub Dependabot (`32` en total — duplicadas entre manifiestos)
- **CRITICAL (`2`):** `astro` `GHSA-26w7-cxv4-gfx2` (`< 7.2.8 => 7.2.8`) — *Remote code execution through AVIF image optimization*. (Mitigación actual: salida estática y pipeline en WebP/JPEG, sin optimizar AVIF no confiable en runtime; sigue siendo **P0** actualizar.)
- **HIGH (`2`):** `astro` `GHSA-2pvr-wf23-7pc7` (`< 6.4.6 => 6.4.6`) — *Host header SSRF in prerendered error page fetch*.
- **HIGH (`2`):** `astro` `GHSA-8hv8-536x-4wqp` (`< 6.3.3 => 6.3.3`) — *Reflected XSS via unescaped slot name*.
- **HIGH (`1`):** `zod` `GHSA-mrhx-c7xc-m3w5` (`< 4.6.6 => 4.6.6`) — *Memory exhaustion validating oversized constrained collections* (transitiva desde `astro@5.18.2`; la directa en `apps/web`, `apps/pipeline` y `packages/shared` ya es `^4.6.7`).
- **MEDIUM (`18`):** `astro`, `css-what`, `semver`.
- **LOW (`7`):** `astro`, `esbuild`.

### `npm audit --json` local (`12` en total)
- `1 critical` (`astro`), `2 high` (`zod`, `zod-to-ts`), `8 moderate` (`@remotion/*`, `css-select`, `css-what`, `semver`, `svgo`), `1 low`.

### Plan de remediación seguro (sin `npm audit fix --force`)
1. **Rama dedicada `chore/upgrade-astro-7` (requiere aprobación):** actualizar `apps/web/package.json` de `astro ~5.18.2` a `astro ^7.2.8` (resuelve las 2 críticas y 5 altas de `astro`/`zod`/`zod-to-ts` + `css-select`/`css-what`/`svgo`), ajustar cambios de API de Astro 6/7, ejecutar `typecheck` + `456+` tests + `astro build` de 752 págs y validar preview en Vercel antes de fusionar.
2. **NO ejecutar** el *downgrade* que sugiere npm para `@remotion/cli@2.6.8` (rompería Remotion 4); vigilar actualización menor de `@remotion/*` en la misma rama 4.x.

---

## 6. Integraciones externas: funcionando vs pendientes

| Integración | Estado real |
|---|---|
| **Vercel (`cholofino.com`)** | ✅ Operativa (`200 OK`, auto-deploy desde `main`, HSTS/CSP activos) |
| **Facebook Graph API v22.0** | ✅ Operativa (Reel P0 `1152646117660367` verificado `ready`) |
| **Oracle Docker worker (auto-sync Git)** | ✅ Operativa (publica y empuja `outbox.json`: `ed35f058`, `d3ad17c6`) |
| **Cloudflare R2 CDN** | ✅ Operativa (pesos LoRA v1/v2, clips B-roll) |
| **Oracle SSH (`129.80.107.89:22`)** | ⚠️ Bloqueada (timeout TCP 22) |
| **GitHub Actions CI (`Dolvak12`)** | ⚠️ Bloqueada (facturación) |
| **Supabase RLS (`denuncias`)** | ⏳ Pendiente de auditoría en dashboard externo |
| **Gemini navegador interno (B-roll)** | ⏳ Pendiente de ejecución con cuentas autorizadas |
| **LlamaIndex `liteparse` / `OCRia-nano`** | ⏳ No instalado local ni en Oracle |
| **ChatGPT / Gemini / DeepSeek (benchmark)** | ⏳ Pendiente de corrida manual en sesión limpia |

---

## 7. Riesgos para la operación editorial
1. **Riesgo de seguridad alto (`astro@5.18.2`):** vulnerabilidades críticas/altas abiertas en el lockfile (mitigadas parcialmente por arquitectura estática, no cerradas).
2. **Riesgo de gobernanza aparente:** contar con `qualityBenchmark.ts`, `disallowSyntheticForEvidence` e `isAutoReelEligibleByPriority()` sin llamarlos desde el pipeline real crea una falsa sensación de protección automática.
3. **Riesgo de fatiga visual en Reels:** repetir los mismos 9 clips B-roll (en su mayoría nocturnos del centro) limita retención (`3s: 99.3% → 10s: 28.0%`).

---

## 8. Lista priorizada de tareas pendientes
- **P0 (siguiente PR inmediato):**
  1. Cablear en producción dentro de `apps/pipeline/src/`: `evaluateEditorialQuality()` (registrar puntaje y banderas en logs/metadata), `disallowSyntheticForEvidence: true` para incidentes/seguridad en `remotionBridge.ts`/`editorialLiteRenderer.ts`, e `isAutoReelEligibleByPriority()` en el flujo de Reels.
  2. Abrir rama aislada `chore/upgrade-astro-7` y probar la migración `astro 5.18.2 → 7.2.8+` para cerrar las alertas críticas y altas sin romper Vercel.
- **P1:**
  3. Calcular y persistir `sha256` para los 23 clips existentes de `data/cuenca-broll-manifest.json` y ampliar el banco con B-roll diurno fuera del centro (real o ilustrativo etiquetado vía sesiones Gemini autorizadas).
  4. Recuperar acceso SSH a Oracle (revisar Security List OCI TCP 22), instalar `liteparse` + `ocria-nano` y cablear `ocrDocumentParser.ts` en un comando de ingesta de boletines PDF.
  5. Aportar 6–10 fotos diurnas `>=1024px` de buses SITP (lateral derecho y 3/4 trasero) antes de entrenar LoRA `v3`.
- **P2:**
  6. Ejecutar la corrida manual de las 8 consultas de `docs/ai-visibility-benchmark.md` en ChatGPT, Gemini y DeepSeek.
  7. Auditar políticas RLS en Supabase, reactivar facturación de GitHub Actions si se desea CI remoto y construir un panel ligero (o reporte automatizado) para los 11 ejes del Bloque 12.

---

## 9. Recomendación final de aceptación
- **Portal editorial, `Cuenca Hoy`, `Crónica Cuenca`, `Denuncias` y publicación diaria (Web + Oracle + FB):** **OPERATIVO** (`456/456` tests pass, `752` páginas compiladas y `10/10` rutas clave en `200 OK` con HSTS/CSP).
- **Plan Maestro completo (Bloques 1–12):** **NO CERRADO TODAVÍA.** No debe declararse terminado al 100% hasta (a) cablear en producción `qualityBenchmark`, `disallowSyntheticForEvidence` y `isAutoReelEligibleByPriority`, (b) cerrar las vulnerabilidades críticas/altas de `astro`/`zod` en rama dedicada, (c) completar la producción/catalogación real de B-roll con `sha256`, y (d) ejecutar las integraciones/auditorías externas pendientes (Oracle SSH + `OCRia-nano`, RLS Supabase y benchmark manual en ChatGPT/Gemini/DeepSeek).
