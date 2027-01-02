# Arquitectura del Ecosistema Cholofino 2027

Documento técnico vivo. No duplica `CLAUDE.md` ni la auditoría externa: describe cómo se conectan los tres pilares sobre la infraestructura actual (**$0/mes**).

## 1. Tres pilares sobre un núcleo compartido

```text
Observatorio Cuenca ─────┐
  sercop.ts / contratos  ├──▶ Supabase Free (005_cholofino_intelligence_core.sql)
  promesas.json / mapas  │         ▲            │
                         │         │            ▼
Cholofino Investigaciones┤   dossier_links   api/control-center.ts ──▶ /estado/ (en vivo)
  ocrDocumentParser.ts   │         │
  expedientes Nivel A/B/C│         ▼
                         │   intelligenceDb.ts (fail-open)
Cholofino Medio Digital ─┘         │
  run.ts / buscarAntecedentes      ▼
  editorialLiteRenderer.ts   reel_performance_history ──▶ videoLearningSummary.ts
  cuencaBrollBank.ts
```

## 2. Matriz de persistencia (sin duplicaciones, $0/mes)

| Almacén | Qué vive ahí | Por qué |
|---|---|---|
| **Git (`apps/web/src/content/`)** | Noticias `.md`, `promesas.json`, `historias.json`, `sponsors.json`, snapshot `contratos.json` | Astro SSG compila rápido y mantiene la web viva aunque Supabase falle. |
| **Cloudflare R2 (`r2Storage.ts`)** | MP4, MP3, WebP y futuros PDFs originales de SERCOP/OCRia | Free tier 10 GB; evita inflar Git o Supabase con binarios. |
| **Supabase Free (`001`–`004` ya activas)** | `citizen_profiles`, `citizen_reports`, `citizen_report_confirmations`, `citizen_report_pulses` | Ya en producción para `/denuncias/` y buzón editorial (`editorialTipInbox.ts`). |
| **Supabase Free (`005_cholofino_intelligence_core.sql`)** | `civic_entities`, `public_contracts_history`, `documents_registry`, `investigation_dossiers`, `dossier_links`, `pipeline_telemetry`, `reel_performance_history` | Estado relacional mutable, histórico de cambios, vínculos cruzados y telemetría en vivo (`< 25 MB` estimados sobre `500 MB`). |

## 3. Gobernanza editorial (compuerta dura en código)

- **Nivel A:** hechos verificados de bajo riesgo con fuente primaria (`canPublishDossierAutonomously` → `allowed: true`).
- **Nivel B:** investigación con hipótesis abiertas (`hypotheses.length > 0`) exige revisión humana (`humanApproved: true`).
- **Nivel C:** denuncias sensibles, contratos con señalamientos, posibles delitos o personas identificables. Bloqueado en **dos capas**: `canPublishDossierAutonomously()` en TypeScript y el constraint SQL `dossier_nivel_c_requires_human` en PostgreSQL.
- **Privacidad:** `civic_entities(entity_type='supplier_org')` y `public_contracts_history.proveedor` excluyen personas naturales (regla del 3.er dígito del RUC en `sercop.ts`). `documents_registry` almacena metadatos y `sha256`, nunca texto crudo confidencial.

## 4. Cómo aplicar la migración `005` en Supabase

1. Abrir el **SQL Editor** del proyecto `cholofino-cuenca` (`ikibqrqelfivpdsgtoum`).
2. Pegar y ejecutar [005_cholofino_intelligence_core.sql](../supabase/migrations/005_cholofino_intelligence_core.sql).
   Es idempotente (`CREATE TABLE IF NOT EXISTS`) y no modifica tablas de `001`–`004`.
3. Verificar `GET /api/control-center/`: `supabaseStatus` debe pasar de `migration_005_pending` a `ok` y `schema005Ready: true`.
4. Todas las tablas nacen con `RLS` habilitado y acceso revocado a `anon`/`authenticated`; solo `service_role` escribe/lee desde el servidor.

## 5. Registro vivo de PRs y siguientes pasos

| Estado | PR / Rama | Capacidad entregada |
|---|---|---|
| Merged (`6ac91a4f`) | **PR #232** `fix/p0-estabilidad-rendimiento-2027` | Meta Graph `v24.0` + Bearer, anti-duplicados FB (`/video_reels` + bloqueo Zapier en `reel_finish` ambiguo), Messenger transparente, retiro de `apps/video-remotion/` (`14 → 7` CVEs), persistencia `video-brand-memory.json`, `outbox.ts` atómico, caché `buscarAntecedentes()` y `-threads 1` FFmpeg. |
| Merged (`9c935392`) | **PR #227** `chore/listo-para-privado` | Firma de commits de la cuenta dueña, `/videos/` sin GitHub Releases y fallback R2. |
| Merged (`376848c6`) | **PR #225** `feat/dinero-publico` | Primer módulo de Observatorio Cuenca (`/contratos/`, `sercop.ts`, `dineroPublico.ts`, guardrail anti-acusación en `guard.ts`). |
| **Vivo en prod (`cab964ec`)** | **PR #233** `feat/nucleo-inteligencia-supabase-y-control-center` | Migración `005` aplicada en Supabase (`schema005Ready: true`), tipos compartidos + compuerta Nivel C, `intelligenceDb.ts` fail-open conectado a los 3 pilares, `api/control-center.ts` (`HTTP 200`) y pulso en vivo en `/estado/`. |
| **Vivo en prod (`f9033f45`)** | **PR #234** `feat/observatorio-cuenca-v2-mapa-y-seguimiento` | **Observatorio Cuenca v2:** catálogo territorial de las 21 parroquias rurales (`cuencaGeo.ts`), detección de adendas/variaciones SERCOP con borradores Nivel C, CLI `pipeline:sync-intelligence`, mapa `leaflet` y filtros en `/contratos/`. |
| **Vivo en prod (`41a115a3`)** | **PR #235** `feat/investigaciones-ocria-y-expedientes` | **Cholofino Investigaciones:** extracción estructurada determinista (`documentIntelligence.ts` con redacción LOPDP y defensa anti-prompt-injection), comparador de versiones/reformas documentales, detector de patrones territoriales recurrentes (`patternDetector.ts`), CLI `pipeline:investigar`, enlace UUID → `dossier_links` (`upsertInvestigationDossierWithLinks`) y conexión en `parseOfficialDocument.ts`. |
| **Vivo en prod (`834dd526`)** | **PR #236** `feat/puenteos-autonomos-y-8-pruebas-e2e` | **Puenteos autónomos + 8 pruebas E2E:** cruce automático de Observatorio Cuenca (`contratos.json` + `promesas.json`) dentro del redactor (`civicContextBridge.ts` en `run.ts`, `runTopic.ts`, `runReelUrl.ts`, `runYoutube.ts`), propagación real de `broll_real_ratio` (`videoGenerator.ts` → `outbox.ts` → `videoInsights.ts` → `reel_performance_history`), orquestador diario `runAutonomousPulse.ts` en `scripts/worker-loop.sh` (con alerta idempotente Nivel C por Telegram) y suite `cholofinoE2EScenarios2027.test.ts`. |
| **Vivo en prod (`4b46f3e0`)** | **PR #237** `feat/telegram-aprobacion-nivel-c-y-puente-redaccion` | **Aprobación 1-toque Nivel C + puenteo hacia redacción:** botones inline `approve_dossier:` / `archive_dossier:` en `runAutonomousPulse.ts` y `api/telegram-webhook.ts`, comandos `/expedientes`, `/aprobar_expediente`, `/archivar_expediente` solo para admin, e ingesta fail-open con doble compuerta en `approvedDossierInbox.ts` → `run.ts` → `published`. |
| **Vivo en prod (`99ab7124`)** | **PR #238** `fix/seguridad-linkedom-y-pdf-ligero` | **Mitigación `linkedom` + PDF digital ligero:** wrapper `safeHtmlParser.ts` (límites de tamaño, strip de bloques ruidosos y profundidad máx. `96` antes de `parseHTML()`) aplicado en `enricher.ts` y `peopleBank.ts`; extractor PDF digital sin ONNX (`lightweightPdfExtractor.ts`, solo `node:zlib` con límite anti-zip-bomb) integrado como fallback en `parseOfficialDocument.ts`. |
| **Vivo en prod (`1dfda575`)** | **PR #239** `feat/osint-verificador-y-distribucion-multicanal-ig-tiktok` | **OSINT forense + Distribución multicanal IG/TikTok + Tablero 7 Agentes:** `osintMediaVerifier.ts` (magic bytes, EXIF GPS Cuenca, fecha, software, IA y C2PA), CLI `pipeline:osint-verify`, adaptador `multichannelDistributor.ts`, publicadores opt-in `igPublisher.ts` (`v24.0` Bearer + TikTok `PULL_FROM_URL`) conectados en `flushOutbox.ts`, y auditor `editorialAgentBoard.ts` (`pipeline:board-audit`). |
| **Vivo en prod (`0db225aa`)** | **PR #240** `feat/youtube-shorts-y-fix-tests-100pct` | **YouTube Shorts opt-in + 0 fallos en `npm test`:** `youtubeShortsPublisher.ts` (OAuth2 + resumable upload en `flushOutbox.ts`), fix real en `osmMapGenerator.ts` para corredores con guiones (`Vía Cuenca - Molleturo`), y compatibilidad Windows en `armadoPorPartes.test.ts` y `choqueEntreServidores.test.ts` (**`896/898 pass, 0 fail`**). |
| **Vivo en prod (`937cb2b8`)** | **PR #241** `feat/seguimiento-promesas-y-sostenibilidad` | **Seguimiento de promesas/plazos + Sostenibilidad comercial:** `promisesTracker.ts` (cruza `promesas.json` × `contratos.json` y genera borradores Nivel C al vencer un plazo, conectado a `runAutonomousPulse.ts`) y `monetizationAudit.ts` (`pipeline:monetization-audit`, inventario real sin inventar `webPageviews`). |
| **Vivo en prod (`907062dd`)** | **PR #242** `feat/telegram-autoregister-y-pulse-bootstrap` | `PUT /api/telegram-webhook/` protegido con `CRON_SECRET` para autoregistro seguro del webhook (`@Cholofinomolb_bot`) con `/` final y bootstrap en `worker-loop.sh`. |
| **Vivo en prod (`a3fe93dd`)** | **PR #243** `fix/worker-self-reload-y-bootstrap-inmediato` | Auto-recarga real mediante `STARTED_LOOP_HASH` antes de `while true` + ejecución inmediata del bootstrap (`1e4eab8d` sembró Supabase `005`: `48` entidades, `40` contratos, `14` expedientes, `50` Reels). |
| **Vivo en prod (`07c5274d`)** | **PR #244** `feat/subagente-investigador-telegram-y-hub-investigaciones` | Comandos admin en `@Cholofinomolb_bot` (`/investigar`, `/contratos`, `/estado`, `/comandos`), `?view=public-dossiers` en `api/control-center.ts` y hub público `/investigaciones/` (DOM seguro `textContent`). |
| **Vivo en prod (`f83f63f0`)** | **PR #245** `feat/destilacion-ocr-multimodal-y-osint-perceptual` | **Destilación + offload multimodal (`< 25 MiB` RAM local):** `geminiVisionOcrOffload.ts` (`<= 4 MB`, `temperature: 0`), `dHash` 64-bit con `sharp` en `osintMediaVerifier.ts` (`--deep --with-vision`) y comandos admin `/ocr` y `/osint` en Telegram (LOPDP + `documents_registry`). |
| **Vivo en prod (`a4871613`)** | **PR #246** `feat/juez-editorial-externo-y-memoria-calidad` | **Juez Editorial Externo Cross-Model (Opción A fail-strict):** `generateJsonExcludingSlot()` en `provider.ts`, detectores deterministas (repetición, recaps viejos en presente, ortografía de autoridades/lugares de Cuenca), 1 reescritura dirigida + cuarentena, y memoria persistente `data/editorial-quality-memory.json`. |
| **En revisión** | **PR #247 / #248 / #249** | Recalibración real `qualityBenchmark.ts` + panel Juez Externo en `/estado/`; expediente de 10 secciones + `/investigaciones/detalle/`; consolidación documental viva + estrategia Cuenca 2027 + auditoría `npm audit`. |

## 6. Arquitectura de control editorial y destilación (`$0/mes`)

- **Motor principal 24/7 (`Oracle`):** `worker-loop.sh` → `run.ts` → redacción → `qualityBenchmark.ts` → `asegurarCoherencia()` → **`externalEditorialJudge.ts` (familia IA distinta al redactor, Opción A)** → `editorial-quality-memory.json` → publicación web/FB + `runAutonomousPulse.ts`.
- **Consola del dueño (`@Cholofinomolb_bot`):** no sustituye al pipeline autónomo; ejecuta compuerta Nivel C (`/expedientes`, `/aprobar_expediente`, `/archivar_expediente`), consultas (`/estado`, `/contratos`) y herramientas bajo demanda (`/investigar`, `/ocr`, `/osint`, `/alerta`).
- **Destilación sin OOM en `952 MiB` RAM:** ningún modelo neuronal pesado ni OCR ONNX corre en paralelo a `ffmpeg`. El cómputo determinista (`zlib`, `EXIF/C2PA`, `dHash` 72 bytes, `LOPDP`, `SERCOP`) corre local y el OCR de escaneados / heurística visual sale vía Gemini Flash (`<= 4 MB`).
