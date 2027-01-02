# Arquitectura del Ecosistema Cholofino 2027

**Actualizado:** `2027-01-02` · **Presupuesto operativo:** `$0/mes`  
Documento técnico vivo conectado con [MASTER_PLAN_STATUS.md](./MASTER_PLAN_STATUS.md), [SECURITY_AUDIT_OWASP.md](./SECURITY_AUDIT_OWASP.md), [ESTRATEGIA_COMPETITIVA_CUENCA_2027.md](./ESTRATEGIA_COMPETITIVA_CUENCA_2027.md), [BENCHMARK_INTERNACIONAL.md](./BENCHMARK_INTERNACIONAL.md) e [INTELIGENCIA_DEMANDA_CUENCA.md](./INTELIGENCIA_DEMANDA_CUENCA.md).

## 1. Mapa de los tres pilares sobre núcleo compartido

```text
Observatorio Cuenca ─────┐
  sercop.ts / contratos  ├──▶ Supabase Free (005 + 006)
  cuencaGeo.ts / OSM     │         ▲            │
  promesas.json          │         │            ▼
                         │   dossier_links   api/control-center.ts ──▶ /estado/ (en vivo)
Cholofino Investigaciones┤         │            │
  officialDocHarvester   │         ▼            ▼
  lightweightPdf / OCRia │   intelligenceDb   /investigaciones/ + /detalle/ (NYT SVG)
  nivelCSupervisorAgent  │   (fail-open)
                         │
Cholofino Medio Digital ─┘
  run.ts / paraphraser   ──▶ externalEditorialJudge (cross-model + geo EC)
  editorialLiteRenderer  ──▶ ffmpeg (-threads 1, estándar + Vox --mode=investigacion)
  videoInsights (v24.0)  ──▶ reel_performance_history
```

## 2. Matriz de persistencia y límites gratuitos (`$0/mes`)

| Almacén | Contenido | Límite / Uso real |
|---|---|---|
| **Git (`apps/web/src/content/` + `data/`)** | `478` noticias `.md`, `contratos.json`, `promesas.json`, `editorial-quality-memory.json`, `cuenca-streets-osm.json` (`2.822` calles), `cuenca-open-photos-manifest.json`, `video-insights.json`. | SSG estático de `1174` páginas en Vercel; si Supabase cae, la web sigue viva. |
| **Cloudflare R2 (`r2Storage.ts`)** | MP4, MP3, WebP de noticias, fotos libres `CC BY-SA` de Cuenca (`apps/pipeline/out/cuenca-open-bank/` + R2). | Free tier `10 GB`; evita inflar Git o Supabase con binarios. |
| **Supabase Free (`001`–`004`)** | `citizen_profiles`, `citizen_reports`, `citizen_report_confirmations`, `citizen_report_pulses`. | `/denuncias/` + buzón editorial; monitoreado a diario por `api/health-monitor.ts`. |
| **Supabase Free (`005` + `006`)** | `civic_entities` (`48`), `public_contracts_history` (`40`), `documents_registry` (`0`), `investigation_dossiers` (`14`), `dossier_links`, `pipeline_telemetry`, `reel_performance_history` (`100`). | Ambas migraciones aplicadas en producción (`schema005Ready: true`; `006` con columnas `ai_supervisor_*` y `retracted_*`). |
| **Oracle Always Free VPS** | Worker `cholofino-video-worker` (`scripts/worker-loop.sh`), volumen persistente `cholofino-out:/app/apps/pipeline/out`. | `952 MiB` RAM; sin OCR ONNX ni Remotion en memoria; `ffmpeg -threads 1`. |
| **Vercel Hobby** | `9` funciones serverless en `api/*.ts` (tope `12`): `control-center`, `cron-news`, `denuncias`, `fb-comment`, `fb-messenger`, `fb-story`, `health-monitor`, `telegram-webhook`, `tts`. | No agregar archivos nuevos en `api/` sin evaluar consolidación. |

## 3. Gobernanza editorial y de seguridad

1. **Juez Editorial Cross-Model (PR #246 + PR #255):**
   - Nunca evalúa la misma familia IA que redactó (`generateJsonExcludingSlot()`).
   - Validador determinista Ecuador/Azuay/Cañar (`detectTerritorialGeographyErrors`, `isVerifiedEcuadorGeoFact`).
   - Separación dura `blockingIssues` vs `styleIssues`: con cualquier error factual, geográfico, ortográfico de entidad o legal, **nunca** aprueba aunque el puntaje sea `>= 95`.
   - Máximo `2` reescrituras dirigidas con corte temprano si el intento 1 no mejora.
2. **Compuerta Nivel C blindada (PR #250 + migración `006`):**
   - 4 candados deterministas previos al supervisor IA: fuente oficial primaria, hechos verificables, cero cédulas/RUC persona natural y cero acusaciones asertivas sin sentencia.
   - El supervisor IA **nunca** falsifica `human_approved = true`; escribe únicamente `ai_supervisor_approved = true`.
   - Retiro de emergencia en 1 toque vía Telegram (`retract_dossier:<id>` / `/retirar_expediente`).
3. **Destilación sin OOM en `952 MiB` RAM:**
   - Local determinista: `lightweightPdfExtractor.ts` (`node:zlib`), `safeHtmlParser.ts`, `dHash` 64-bit, `EXIF/C2PA`, redacción LOPDP, SERCOP.
   - Offload multimodal: `geminiVisionOcrOffload.ts` (`<= 4 MB`, `temperature: 0`).
   - Video mini-documental Vox (PR #252): `5` placas Satori+Resvg secuenciales (`< 15 MB` RAM) + `ffmpeg -threads 1`.

## 4. Evolución técnica PR #250 → #258

- **En `main`:** PR #250 (Supervisor IA + `006` + harvester PDF), #251 (informes NYT SVG), #252 (video Vox), #253 (OSM `2.822` calles + Wikimedia), #254 (categorías Wikimedia + Mapillary opt-in), #255 (desbloqueo editorial P0 + geografía EC + E2E hasta RSS).
- **En PR abiertos (sin merge aún):**
  - **PR #256:** elevación automática Meta Graph `< v24 → v24.0` en `metaGraph.ts`, `extraerDocumentosPdfSercop()` + campos `parroquia`/`fuenteOficialUrl`/`documentosOficiales`, `resolveSercopYearsForSync()` Q1 `[anio, anio-1]`, `data/sercop-document-candidates.json` conectado a `runAutonomousPulse.ts`, procedencia verificada en `officialDocumentHarvester.ts`, `sinAsumir`/`asumenDate` en `promisesTracker.ts` y refresco semanal en `worker-loop.sh`.
  - **PR #257:** `pipelineStatus.ts` enriquecido con `externalJudge`, `observatory` y `dataFreshness`; eliminación de cifra quemada `29.1%` en `/estado/`; sello de transparencia editorial y origen visual en `noticias/[slug].astro` + `#transparencia-ia` en `/sobre/`.
  - **PR #258:** consolidación de los 6 documentos vivos en `docs/`.

## 5. Dependencias externas y fallos conocidos

- **Meta Graph API (`v24.0`):** requiere `FB_PAGE_TOKEN` con `read_insights`; `data/video-insights.json` seguía marcando `v22.0` probablemente por variable en `.env` del VPS (PR #256 eleva `< v24` a `v24.0`).
- **SERCOP OCDS (`datosabiertos.compraspublicas.gob.ec`):** lento y aplica HTTP `429`; siempre peticiones secuenciales con pausa `2,5 s`.
- **Feeds PDF oficiales probados en vivo (`2027-01-02`):** `etapa.net.ec/feed` (`10` PDFs activos verificados), `azuay.gob.ec/feed/` (`0` PDFs), `cuenca.gob.ec/transparencia` (`0` PDFs directos).
- **Mapillary (`CC BY-SA 4.0`):** dormido (fail-open) hasta cargar `MAPILLARY_ACCESS_TOKEN`.
- **Google Maps / Street View:** excluido explícitamente por ToS (prohíbe almacenamiento masivo y entrenamiento IA).
