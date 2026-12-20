# FASE 7 — Auditoría Operativa y Aceptación del Plan Maestro (`cholofino.com`)

**Actualizado:** 2026-12-19 (post PR `#141` `9cb1d8b6`, PR `#142` `9e987a70`, PR `#143` y prueba aislada `chore/upgrade-astro-7` `6509c928`)  
**Commits clave en `main`:** `3e48511e` (`#131`) → `5d3a1ccb` (`#132`) → `b68f6101` (`#133`) → `3aeb65d7` (`#134`) → `e5796c1f` (`#135`) → `851d0a31` (`#136`) → `40738bcc` (`#137`) → `74124ac8` (`#138`) → `7782f18d` (publicación en vivo Oracle) → `c31eaab2` (`#139`) → `5f78116d` (`#140`) → `9cb1d8b6` (`#141`) → `9e987a70` (`#142`) → **`#143`**.

---

## 1. Verificación real de las publicaciones y los 6 pendientes

- **Causa raíz del atasco original (`#131`):** `2026-12-19-oficios-tradicionales-e-indumentaria-navidena-dinamizan-el-centro-historico-de` quedó en `posted_needs_comment` sin `postId` mientras `flushOutbox.ts` reescribía `updatedAt` en cada ciclo, manteniendo el cooldown en `0.7m` durante ~11.5h y haciendo expirar 3 alertas previas (`molleturo`, `incendio-arbol`, `bono-57000`).
- **38 `failed` históricos en `data/outbox.json`:** `expired-stale-prev-day` (18), `expired-stale-alert-8h` (9), `expired-over-12h` (7), `editorial-fluff-filtered` (4) — todos por frescura o filtro editorial, no por fallo de transporte.
- **Verificación en vivo de los 6 registros pendientes (`HEAD` web + worker Oracle):**
  - **6/6** devolvieron **`HTTP 200`** en `https://cholofino.com/noticias/<slug>/`.
  - **1/6 se publicó en vivo durante esta sesión (`7782f18d`, 18:40 ECT):** `2026-12-19-emov-suspende-servicio-de-bicicleta-publica-en-cuenca-por-ataque-informatico` → `status: "done"`, `attempts: 2`, `dispatchedAt: "2026-12-19T23:37:25.526Z"`, `postId: "1540779625777323_122114642295564475"`, `commentId: "122114642295564475_4805426359685572"`, `storyId: "1787727982287375"`, `fbPublished: true`.
  - **5/6 siguen en cola normal** (`lastError: "cooldown-local-0.7m/0.8m"`): `guardia-ciudadana-desplegara-276-agentes` (`breaking`), `decimo-tercer-sueldo-de-jubilados-del-iess` (`breaking`), `jorge-sampaoli`, `tradiciones-del-ecuador` y `53-centros-de-acopio` (`breaking`, `mode: video`).

---

## 2. Matriz de requisitos (5 estados obligatorios)

| Componente / Requisito | Estado | Evidencia verificada |
|---|---|---|
| **B1 · Formato editorial histórico (`fb5df334`)** | `IMPLEMENTADO Y VERIFICADO EN PRODUCCIÓN` | `200 https://cholofino.com/` (`#0b1120` en HTML; `Playfair Display`, `Outfit`, `#f8f7f4`, `border-left:4px solid` confirmados en `/_astro/index.Lre1dRBR.css`); 752 págs. |
| **B2.1 · Desconexión de IA propia de imágenes** | `IMPLEMENTADO Y VERIFICADO EN PRODUCCIÓN` | `aiEditorialImageGenerator.ts` exige `ENABLE_CUSTOM_LORA_PROD === 'true'`; `CUSTOM_LORA_API_URL` no está activa en prod. |
| **B2.1 · Reaprendizaje / entrenamiento v3 IA imágenes** | `IMPLEMENTADO PARCIALMENTE` | `data/image-ai-registry.json` e `imageAiGovernance.ts` activos; falta lote de 6–10 fotos diurnas `>=1024px` de buses SITP para entrenar `v3`. |
| **B2.2 · IA de edición de vídeo activa** | `IMPLEMENTADO Y VERIFICADO EN PRODUCCIÓN` | `data/video-brand-memory.json` (restaurado, `viralVideoDirector.test.ts` pass) + `data/video-insights.json` (31 Reels) + Reel P0 `1152646117660367` `ready`. |
| **B2.2 · Ciclo automático con técnicas avanzadas (J/L-cuts, match cuts)** | `IMPLEMENTADO PARCIALMENTE` | `analyzeVideoInsightsFile()` diagnostica la caída `3s→10s` (`99.3% → 28.0%`), pero aún no modifica dinámicamente el montaje ni automatiza J/L-cuts. |
| **B3 · Catálogo B-roll con SHA-256, 8 clips diurnos R2 y guard anti-sintético** | `IMPLEMENTADO Y VERIFICADO EN ENTORNO DE PRUEBAS` | **31 clips** en `data/cuenca-broll-manifest.json` (**17 aprobados** / 14 rechazados, **11 diurnos / 6 nocturnos**, **31/31 `sha256` reales**, 8 ilustrativos `1080×1920 30fps 6.5s` en R2: Tomebamba, Av. Solano + bus SITP, Mirador de Turi, Monay, Tranvía, Mercado/Feria Libre, Catedral Nueva/Parque Calderón y Lluvia en Av. Ordóñez Lasso). Guard `disallowSyntheticForEvidence` bloquea los 8 en incidentes (`pr139`, `pr143` pass). *(Nota: los 8 sintéticos son placa fija animada con `ffmpeg zoompan`, no captura en vivo tipo Veo.)* |
| **B3 · Generación de B-roll vía navegador interno + Gemini** | `BLOQUEADO POR DEPENDENCIA EXTERNA` | El navegador interno abrió `https://gemini.google.com/` y fue redirigido a `https://accounts.google.com` (sesión de Google no iniciada; bloqueada para acciones automatizadas). En espera de inicio de sesión manual del titular. |
| **B4.1 · Cierre del deadlock de publicación (`outbox.json`)** | `IMPLEMENTADO Y VERIFICADO EN PRODUCCIÓN` | Reel P0 `1152646117660367` (`ready`) y nota P0/breaking `emov-suspende-servicio-de-bicicleta-publica` (`postId 1540779625777323_122114642295564475`, comentario y story creados en `7782f18d`). |
| **B4.2 / B4.3 · Priorización P0–P3 y Reels automáticos** | `IMPLEMENTADO Y VERIFICADO EN ENTORNO DE PRUEBAS` | PR `#139` cableó `classifyEditorialPriorityTier()` + `isAutoReelEligibleByPriority()` en `apps/pipeline/src/run.ts` (`[PriorityTier]` + `videoCandidateRequested`), validado por prueba E2E P0/P1 en `pr139ProductionWiringAndE2E.test.ts`. |
| **B5 · Redacción profesional + `evaluateEditorialQuality()` + línea base real** | `IMPLEMENTADO Y VERIFICADO EN ENTORNO DE PRUEBAS` | `paraphraser.ts` activo; PR `#139` cableó `evaluateEditorialQuality()` en `run.ts`; PR `#143` generó la línea base real `data/editorial-quality-baseline.json` (`40` artículos: **promedio `86.8/100`**, mediana `87`, `30 A / 10 B / 0 C / 0 D`, menor indicador: `structureAndScannability` **`6.4/10`**). |
| **B6.1–6.3 · Schema.org, `llms.txt`, `llms-full.txt`, RSS, Sitemaps** | `IMPLEMENTADO Y VERIFICADO EN PRODUCCIÓN` | Live `200 OK` en las 10/10 rutas clave con `ethicsPolicy`, `actionableFeedbackPolicy`, `/cronica-cuenca/`, `/denuncias/`, `/cuenca-hoy/` y `/sobre/`. |
| **B6.4–6.5 · Benchmark en vivo ChatGPT, Gemini, DeepSeek** | `PENDIENTE` | Solo existe la plantilla `docs/ai-visibility-benchmark.md`. Pendiente de corrida manual en sesión limpia. |
| **B7 · Denuncias: privacidad honesta, PII y migraciones RLS en repo** | `IMPLEMENTADO Y VERIFICADO EN PRODUCCIÓN` | Live `200 /denuncias/` muestra `Límites reales de privacidad` y `no prometemos anonimato absoluto`. `api/denuncias.ts` valida auth/PII/cuenca-bounds. Migración `002_denuncias_security_hardening.sql` bloquea escritura directa en `citizen_profiles`, `citizen_reports`, `citizen_report_confirmations` y limita Storage (`<6/24h`). |
| **B7 · Verificación RLS aplicada en dashboard Supabase** | `BLOQUEADO POR DEPENDENCIA EXTERNA` | Confirmar en el panel externo de Supabase que las migraciones `001–004` estén ejecutadas en producción. |
| **B8 · Cuenca Hoy móvil: metodología y autonomía** | `IMPLEMENTADO Y VERIFICADO EN PRODUCCIÓN` | Live `200 /cuenca-hoy/` (`199,368 B`) incluye `cuencaHoyPrefsBar`, `Metodología del semáforo` y `cholofino_cuenca_hoy_muted_boards_v1`. |
| **B9 · `OCRia-nano-1.5` / `liteparse`** | `IMPLEMENTADO PARCIALMENTE` | Adaptador `ocrDocumentParser.ts` + `ARG INSTALL_LITEPARSE=false` en `Dockerfile.worker` (permite instalar sin SSH al reconstruir imagen). Sin llamador en ingesta activa y sin binario instalado aún. |
| **B10 · Sección Crónica Cuenca** | `IMPLEMENTADO Y VERIFICADO EN PRODUCCIÓN` | Live `200 https://cholofino.com/cronica-cuenca/` y enlace en `Footer.astro` sin alterar `MobileBottomNav`. |
| **B11 · Cabeceras HTTP (`HSTS`, `CSP`, `XFO`), auth `api/` y XSS** | `IMPLEMENTADO Y VERIFICADO EN PRODUCCIÓN` | Live `HSTS`, `CSP`, `X-Frame-Options: SAMEORIGIN` en 10/10 rutas; `timingSafeEqual` en `api/*.ts`; `0` usos de `define:vars`. |
| **B11 · Remediación de CVEs (`astro` / `zod`)** | `IMPLEMENTADO Y VERIFICADO EN ENTORNO DE PRUEBAS` | Rama aislada **`chore/upgrade-astro-7` (`6509c928`)** probada: **`npm audit` baja de `12` (`1 critical, 2 high, 8 moderate, 1 low`) a `9` (`0 critical, 0 high, 9 moderate, 0 low`)** y `pipeline typecheck` pasa (`0`). **No fusionada** porque `Astro 7.5.2` exige **`Node.js >= 22.23.4`** (esta máquina local usa `v22.11.0`). |
| **B12 · Panel de indicadores `/estado/`** | `IMPLEMENTADO Y VERIFICADO EN ENTORNO DE PRUEBAS` | `pipelineStatus.ts` y `/estado/index.astro` exponen y renderizan 4 tarjetas KPI sanitizadas sin `define:vars`: **`Banco B-roll Cuenca`**, **`Aprendizaje Vídeo (Reels)`**, **`IA Propia de Imágenes`** y **`Calidad Editorial (Corpus)`** (`pr141`, `pr143` pass + `astro build` 752 págs). |
| **Infra · SSH Oracle (`129.80.107.89:22`) y CI GitHub Actions** | `BLOQUEADO POR DEPENDENCIA EXTERNA` | Timeout TCP 22 (OCI Security List / CGNAT) y bloqueo de facturación en `Dolvak12`. |

---

## 3. Resultados exactos de pruebas y compilación
- **`main` (`40738bcc` — `task-23224`):** `typecheck` OK · **`456/456` pass** (`97` suites, `0` fail, `0` skipped, `91.59s`) · `astro build` **752 páginas en 17.16s**.
- **PR `#139` (`c31eaab2` — `task-23295`):** `typecheck` OK · `pr133` + `pr139` **8/8 pass** (y `pr131`/`pr132`/`pr134`/`viralVideoDirector` pass en `task-23290`) · `astro build` **752 páginas en 16.98s**.
- **Rama aislada `chore/upgrade-astro-7` (`6509c928` — `task-23306`/`23310`):** `npm audit` **`critical: 0, high: 0, low: 0, moderate: 9`** · `pipeline typecheck` exit `0` · `astro build` exit `1` exclusivamente por `Node.js v22.11.0 < >=22.23.4`.

---

## 4. Próximas acciones concretas (orden de impacto)
1. **Iniciar sesión en Google / Gemini** dentro del panel del navegador integrado para que el subagente `Gemini Cuenca B-Roll Producer` genere, descargue y catalogue los 3 clips diurnos de Cuenca (Río Tomebamba, Av. Solano + bus SITP, Mirador de Turi).
2. **Actualizar Node.js a `>=22.23.4`** en local, Vercel Project Settings y `Dockerfile.worker` para poder compilar y fusionar **`chore/upgrade-astro-7`**, cerrando el 100% de las vulnerabilidades críticas y altas.
3. **Reconstruir la imagen Docker de Oracle** con `--build-arg INSTALL_LITEPARSE=true` (evita SSH manual) cuando se recupere acceso al panel OCI, y confirmar en el dashboard de Supabase que las migraciones `001–004` están aplicadas.
4. **Aportar 6–10 fotos diurnas `>=1024px` de buses SITP** (lateral derecho y 3/4 trasero) para `v3` del LoRA y ejecutar la primera corrida manual de `docs/ai-visibility-benchmark.md`.
