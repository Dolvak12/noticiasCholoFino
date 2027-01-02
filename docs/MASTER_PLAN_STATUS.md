# Estado Consolidado del Plan Maestro — Cholofino 2027

**Actualizado:** `2027-01-02` (corte sobre `origin/main` `338f5f8d`, post-merge **PR #255**)  
**Rama principal:** `main` (PRs #131 → #258)  
**Presupuesto de infraestructura:** `$0/mes` (Oracle Always Free `952 MiB` RAM, Supabase Free `500 MB`, Vercel Hobby `9` funciones en `api/`, Cloudflare R2 Free `10 GB`).  
**Regla de honestidad:** este documento separa estrictamente lo **operativo en producción**, lo **implementado pero pendiente de merge/validación** y lo **propuesto**. No declara 100 % cumplido.

**Documentos vivos relacionados:**
- [ARQUITECTURA_ECOSISTEMA_2027.md](./ARQUITECTURA_ECOSISTEMA_2027.md)
- [ESTRATEGIA_COMPETITIVA_CUENCA_2027.md](./ESTRATEGIA_COMPETITIVA_CUENCA_2027.md)
- [SECURITY_AUDIT_OWASP.md](./SECURITY_AUDIT_OWASP.md)
- [BENCHMARK_INTERNACIONAL.md](./BENCHMARK_INTERNACIONAL.md)
- [INTELIGENCIA_DEMANDA_CUENCA.md](./INTELIGENCIA_DEMANDA_CUENCA.md)

## 1. Estado real por pilar (corte `2027-01-02`)

| Pilar | Estado real | Evidencia verificada en producción | Qué falta |
|---|---|---|---|
| **A. Observatorio Cuenca** | **Parcial-alto** | `/contratos/` con mapa Leaflet (`21` parroquias), `48` entidades y `40` contratos (`$22,36M`) en Supabase `005`; `2.822` calles OSM (`data/cuenca-streets-osm.json`, commit `f2a42e5d`); `22` promesas (`promesas.json`, posesión `2027-05-14`). | `contratos.json` congelado desde `2026-12-29` (PR #256 automatiza refresco semanal + Q1 dual-year + trazabilidad `parroquia`/`fuenteOficialUrl`); falta entidad `obra` con estados `ANUNCIADO → TERMINADO`. |
| **B. Cholofino Investigaciones** | **Parcial-medio** | Migración `006_ai_supervisor_governance.sql` aplicada en Supabase; `14` expedientes Nivel C sembrados; `/investigaciones/` y `/investigaciones/detalle/` (NYT + SVG `createElementNS`) en `HTTP 200`; OCR multimodal offload (`<= 4 MB`) y supervisor IA blindado implementados. | **`documentsRegistry: 0`** y **`publishedDossiers: 0`** en producción (PR #256 conecta `sercopRecords` y prueba descarga real de PDF de `etapa.net.ec/feed` en solo lectura). |
| **C. Medio Digital** | **En recuperación (P0 recién fusionado)** | Web SSG (`478` noticias, `1174` páginas), Oracle 24/7, `50` Reels medidos (`12.297` plays, `avgWatchSec: 3.43s`, `retention10s: 27.6%`, `completion: 18.3%`), `3` fotos `CC BY-SA` en R2 (`f2a42e5d`). PR #255 fusionado (`338f5f8d`) para corregir **92,9 % de cuarentena (`13/14`)**. | Confirmar en producción `publishedTodayEc > 0` tras próximo ciclo Oracle post-PR #255. Activar `MAPILLARY_ACCESS_TOKEN` opcional e IG/TikTok/YT cuando existan cuentas. |

## 2. Los 4 recorridos End-to-End obligatorios

| Recorrido | Estado actual | Evidencia | Punto exacto donde se rompe hoy |
|---|---|---|---|
| **1. Observatorio** (`Fuente → contrato → entidad → obra → modificación → mapa → alerta → web`) | **Parcial** | `sercop.ts`, `contratos.json`, `cuencaGeo.ts`, `/contratos/`, `syncIntelligenceSeed.ts`. | `contratos.json` sin refresco automático (corregido en PR #256 pendiente de merge), `0/40` contratos con `parroquia` persistida en origen y falta máquina de estados de `obra`. |
| **2. Investigación** (`Documento → OCR → extracción → evidencia → expediente → revisión → publicación`) | **En curso** | `officialDocumentHarvester.ts`, `nivelCSupervisorAgent.ts`, migración `006`, `/investigaciones/detalle/`. Prueba local en vivo de PDF `etapa.net.ec` (`239 KB`, `426` palabras, `10` fechas, `provenanceVerified: true`). | `documentsRegistry: 0` y `publishedDossiers: 0` en producción (pendiente ciclo post-merge PR #256 y aprobación del primer expediente real). |
| **3. Medio Digital** (`Hallazgo → fuentes → redacción → juez → corrección → web → Reel → distribución → medición`) | **P0 en validación** | PR #255 (`338f5f8d`) corrige bloqueo del Juez Externo (`gemini` vs `groq`) + suite E2E hasta RSS (`954` pass, `0` fail). | Verificar recuperación real de `publishedTodayEc > 0` en `https://cholofino.com/api/health-monitor/`; `data/video-insights.json` aún reportó `v22.0` (corregido en PR #256). |
| **4. Autoevolución** (`Problema → detección → evidencia → propuesta → experimento → medición → aprendizaje`) | **Solo hasta detección** | `editorial-quality-memory.json` (`14` evaluaciones reales detectaron `Azogues` erróneo y bloqueo `85/100`), `video-insights.json`. | Falta cierre de experimentos A/B documentados con criterio de éxito/abandono. |

## 3. Registro consolidado de PRs (`PRs #131 → #258`)

| PR | Estado | Commit / Rama | Capacidad real entregada |
|---|---|---|---|
| **#232** | Merged | `6ac91a4f` | Meta Graph `v24.0`, dedup `/video_reels`, bloqueo Zapier ambiguo, retiro Remotion (`14 → 7` CVEs). |
| **#225 / #227** | Merged | `376848c6` / `9c935392` | `/contratos/` (SERCOP) + soporte repositorio privado. |
| **#233** | Merged | `cab964ec` | Migración Supabase `005`, compuerta Nivel C, `api/control-center.ts`, `/estado/` en vivo. |
| **#234–#245** | Merged | `f9033f45` → `f83f63f0` | 21 parroquias, LOPDP, puenteo cívico, `broll_real_ratio`, Telegram Nivel C, `safeHtmlParser`, PDF ligero, OSINT `dHash`, IG/TikTok/YT opt-in, promesas vencidas, offload OCR `<= 4 MB`, `/investigaciones/`. |
| **#246–#249** | Merged | `a4871613` → `c4a4003d` | Juez Externo Cross-Model, recalibración `qualityBenchmark.ts`, expediente 10 secciones + LOTAIP, consolidación documental y `npm audit`. |
| **#250** | Merged | `be70361f` | Supervisor IA Nivel C blindado + migración `006` (aplicada en prod) + `officialDocumentHarvester.ts` + botón `Retirar ya` en Telegram. |
| **#251** | Merged | `a8ca116a` | Informes estilo NYT en `/investigaciones/` y `/investigaciones/detalle/` con gráficas SVG nativas (`createElementNS`, sin `innerHTML`). |
| **#252** | Merged | `91c2968a` | Modo video Especial Investigación mini-documental estilo Vox (`--mode=investigacion`, `5` placas Satori+Resvg `< 15 MB` RAM). |
| **#253** | Merged | `ac5cfcd4` | Callejero OpenStreetMap (`2.822` calles) + recolector Wikimedia `CC BY-SA` 24/7 en Oracle VPS (`f2a42e5d`). |
| **#254** | Merged | `cab2a0fa` | Categorías directas Wikimedia + recolector Mapillary `CC BY-SA 4.0` (fail-open sin token). |
| **#255** | Merged | `338f5f8d` | Desbloqueo P0 editorial: geografía oficial EC/Azuay/Cañar, separación `blockingIssues` vs `styleIssues`, breves sin `sections`, filtro anti-contaminación en `buscarAntecedentes`, tope 2 reescrituras + E2E hasta RSS. |
| **#256** | En revisión | `fix/p1-flujo-documental-y-observatorio-vivo` | Piso mínimo Meta Graph `v24.0`, `sercopRecords` + `data/sercop-document-candidates.json`, `parroquia`/`fuenteOficialUrl`/`documentosOficiales` en contratos, refresco semanal en `worker-loop.sh`, procedencia completa en harvester PDF y `sinAsumir`/`asumenDate` en `promisesTracker`. |
| **#257** | En revisión | `feat/p1-panel-estado-y-transparencia-editorial` | `/estado/` sin cifras hardcodeadas (`29.1%` eliminado), tabla de procedencia/frescura, sello de transparencia/origen visual en `noticias/[slug].astro` y ancla `#transparencia-ia` en `/sobre/`. |
| **#258** | En revisión | `docs/evolucion-viva-2027-seis-documentos` | Consolidación viva de los 6 documentos en `docs/` (incluye `BENCHMARK_INTERNACIONAL.md` e `INTELIGENCIA_DEMANDA_CUENCA.md`). |

## 4. Deuda técnica y bloqueos abiertos

1. **GitHub Actions CI bloqueado por facturación (`Dolvak12`)** — se valida con 4 checks locales (`typecheck`, `test` con Git Bash en Windows, `validate`, `build`) + Vercel Preview/Production.
2. **IA propia de imágenes (`data/image-ai-registry.json`)** — **desconectada de producción** (`ENABLE_CUSTOM_LORA_PROD`); candidato experimental `flux2-klein-4b-v2` (`46.2 MB` en R2) a la espera de más fotos libres/propias nítidas para `v3`.
3. **Banco de fotos abiertas (`3` fotos hoy)** — esperando primer ciclo con categorías Wikimedia de `#254` y token opcional `MAPILLARY_ACCESS_TOKEN`.
4. **Instagram, TikTok y YouTube Shorts** — implementados como opt-in y apagados a propósito hasta disponer de credenciales.
5. **Dependencias (`npm audit`):** `7` alertas (`0 critical, 4 high, 3 moderate`); Dependabot reportó `9` (`2 high, 7 moderate`). Ver [SECURITY_AUDIT_OWASP.md](./SECURITY_AUDIT_OWASP.md).
6. **SSH a Oracle (`IP_DEL_SERVIDOR:22`)** — bloqueado desde Wi-Fi local (accesible solo por datos móviles).
7. **Copia local `cholofino/`** — permanece en rama `fix/supabase-monitor` (trabajo aislado siempre en worktrees temporales).
