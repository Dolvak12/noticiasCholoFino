# Estado Consolidado del Plan Maestro — Cholofino 2027

**Actualizado:** `2027-01-01` (corte sobre `origin/main` `a4871613`, post-merge **PR #246**)  
**Rama principal:** `main` (PRs #131 → #249)  
**Presupuesto de infraestructura:** `$0/mes` (Oracle Always Free `952 MiB` RAM, Supabase Free `500 MB`, Vercel Hobby `9` funciones en `api/`, Cloudflare R2 Free `10 GB`).  
**Regla de honestidad:** este documento reemplaza la instantánea desactualizada del `2026-12-20`. **No declara 100% del prompt maestro cumplido.**

## 1. Estado real por pilar

| Pilar | Estado real | Evidencia en producción | Qué falta |
|---|---|---|---|
| **A. Observatorio Cuenca** | **Parcial-alto** | `/contratos/` con mapa Leaflet (21 parroquias), `48` entidades y `40` contratos en Supabase `005`, detector de adendas SERCOP y seguimiento de promesas vencidas. | Contratos históricos multi-año, avance físico/liquidación y alertas por proveedor recurrente. |
| **B. Cholofino Investigaciones** | **Parcial-medio** | `14` expedientes Nivel C sembrados, OCR digital + offload multimodal `<= 4 MB`, LOPDP, `/investigar` y `/ocr` en `@Cholofinomolb_bot`, hub `/investigaciones/` (y plantilla 10 secciones + `/investigaciones/detalle/` en PR #248). | `documentsRegistry: 0` y `publishedDossiers: 0` (pendientes de uso y aprobación humana Nivel C real); seguimiento de solicitudes LOTAIP respondidas. |
| **C. Medio Digital** | **Operativo con deuda de calidad** | Oracle publica 24/7 (`477+` notas, `1173` páginas), 7 roles en `editorialAgentBoard.ts` (`6 operativo, 1 parcial`), Juez Externo Cross-Model (PR #246 fusionado). | Reducir dependencia de reescritura de terceros/TV; activar Instagram/TikTok/YT cuando existan cuentas; subir retención Reels a 10s (`29.1%`). |

## 2. Los 8 recorridos de aceptación (Sección 13)

| Recorrido | Estado | Evidencia / Prueba | Hueco exacto |
|---|---|---|---|
| **A. Observatorio** | **Parcial-alto** | `cuencaGeo.ts`, `sercop.ts`, `/contratos/`, `syncIntelligenceSeed.ts`, E2E 3 en `cholofinoE2EScenarios2027.test.ts`. | Avance físico y liquidaciones de obra. |
| **B. Investigación** | **En curso** | `geminiVisionOcrOffload.ts`, `documentIntelligence.ts`, `telegram-webhook.ts`, `/investigaciones/`, PR #248 (10 secciones). | `0` PDFs reales ingeridos en `documents_registry` y `0` aprobados en `published`. |
| **C. Medio Digital** | **Operativo** | `worker-loop.sh` + `run.ts` publicando hoy (`040bc4a0`, `4d64d9db`). | Reportería propia de calle / entrevistas. |
| **D. Autoevolución editorial** | **Activa (PR #246)** | `externalEditorialJudge.ts` (cross-model Opción A), `editorialQualityMemory.ts`, probado sobre notas reales Lloret y Zamora (`2027-01-01`). | Acumular historial real en `data/editorial-quality-memory.json` y calibrar reescrituras. |
| **E. Inteligencia compartida** | **Parcial-alto** | Migración `005` (`schema005Ready: true`), `dossier_links`, `civicContextBridge.ts`. | Grafo visual navegable en web por obra/proveedor/entidad. |
| **F. Audiovisual** | **Operativo** | `50` Reels medidos (`avgWatchSec: 3.65s`, `retention10s: 29.1%`, `completion: 19.6%`), `broll_real_ratio`, QA visual Gemini. | Validar mejora real post-ajuste `<5s` segundo dato duro; etiquetado visual explícito. |
| **G. Comunidad** | **Parcial** | `/denuncias/` con Supabase, moderación `/aprobar`/`/rechazar` en Telegram. | `approvedCitizenReports: 0`; falta caso real cerrado de punta a punta. |
| **H. Operación real (`/estado/`)** | **En vivo** | `/api/control-center/`, `/api/health-monitor/` (`supabase: ok`), `@Cholofinomolb_bot` webhook fail-closed (`401`). | Integrar métricas del Juez Externo (PR #247) y cuotas/costos reales. |

## 3. Registro consolidado de cambios (`2027-01-01`, PRs #225–#249)

| PR | Estado | Commit / Rama | Resumen |
|---|---|---|---|
| **#232** | Merged | `6ac91a4f` | Meta Graph `v24.0`, dedup `/video_reels`, bloqueo Zapier en `reel_finish` ambiguo, retiro Remotion (`14 → 7` CVEs). |
| **#227 / #225** | Merged | `9c935392` / `376848c6` | Repo privado + base de dinero público (`/contratos/`). |
| **#233** | Merged | `cab964ec` | Migración Supabase `005`, compuerta Nivel C, `api/control-center.ts`, `/estado/` en vivo. |
| **#234** | Merged | `f9033f45` | Observatorio Cuenca v2 (21 parroquias, adendas SERCOP, mapa Leaflet). |
| **#235** | Merged | `41a115a3` | Extracción documental LOPDP, comparador de versiones y patrones 90 días. |
| **#236** | Merged | `834dd526` | Puenteo cívico en redactor, `broll_real_ratio`, `runAutonomousPulse.ts` y 8 E2E. |
| **#237** | Merged | `4b46f3e0` | Aprobación 1-toque Nivel C en Telegram y doble compuerta hacia redacción. |
| **#238** | Merged | `99ab7124` | `safeHtmlParser.ts` (mitigación `linkedom`) y extractor PDF digital ligero (`node:zlib`). |
| **#239** | Merged | `1dfda575` | Verificador OSINT local, publicadores IG/TikTok opt-in y tablero 7 roles. |
| **#240** | Merged | `0db225aa` | YouTube Shorts opt-in y suite en `0` fallos. |
| **#241** | Merged | `937cb2b8` | Seguimiento de promesas vencidas y auditoría comercial sin cifras inventadas. |
| **#242** | Merged | `907062dd` | `PUT /api/telegram-webhook/` seguro + bootstrap de pulso autónomo. |
| **#243** | Merged | `a3fe93dd` | Auto-recarga por `STARTED_LOOP_HASH` + bootstrap inmediato (`1e4eab8d` sembró `005`). |
| **#244** | Merged | `07c5274d` | `/investigar`, `/contratos`, `/estado`, `/comandos` en Telegram + `/investigaciones/`. |
| **#245** | Merged | `f83f63f0` | Destilación/offload OCR multimodal (`<= 4 MB`), `dHash` 64-bit OSINT, `/ocr` y `/osint`. |
| **#246** | Merged | `a4871613` | Juez Editorial Externo Cross-Model (Opción A fail-strict) + `editorial-quality-memory.json`. |
| **#247** | En revisión | `feat/recalibracion-calidad-y-estado-editorial` | Recalibración real de `qualityBenchmark.ts` (sin inflación Grado A) + panel Juez Externo y 8 recorridos A–H en `/estado/`. |
| **#248** | En revisión | `feat/expediente-10-secciones-y-detalle-investigaciones` | Expediente investigativo de 10 secciones, borrador LOTAIP/réplica y `/investigaciones/detalle/`. |
| **#249** | En revisión | `docs/consolidacion-viva-estrategia-cuenca-y-audit` | Consolidación documental viva (sin duplicados), matriz Cuenca 2027 y desglose exacto `npm audit`. |

## 4. Deuda técnica y bloqueos abiertos

1. **GitHub Actions CI bloqueado por facturación (`Dolvak12`)** — la validación depende de corridas locales + Vercel Preview/Production.
2. **Instagram, TikTok y YouTube Shorts inactivos** — FB Page `Cholofino Noticias` verificada con `hasIgBusinessAccount: false`; TikTok y YouTube sin credenciales (pausados por decisión del dueño).
3. **Dependencias (`npm audit`):** `7` vulnerabilidades (`0 critical, 4 high, 3 moderate`); requieren downgrades semver-major inválidos (`astro@5.15.9`, `linkedom@0.0.2`). Ver [SECURITY_AUDIT_OWASP.md](./SECURITY_AUDIT_OWASP.md).
4. **SSH a Oracle (`IP_DEL_SERVIDOR:22`)** — bloqueado desde Wi-Fi local (solo accesible vía datos móviles).
5. **Presentador virtual con *lip-sync*** — fuera de alcance en CPU `952 MiB` / `$0/mes` sin degradar calidad.
6. **Copia local `cholofino/`** — permanece sucia en `fix/supabase-monitor` (no modificar; usar worktrees temporales).
7. **IA propia de imágenes (`data/image-ai-registry.json`)** — **desconectada de producción** (`ENABLE_CUSTOM_LORA_PROD`); candidato experimental `flux2-klein-4b-v2` (`46.2 MB` en R2; río `9/10`, bus `7.5/10`, pendiente de aprobación humana y fotos nítidas de perfil derecho/trasero para v3).

## 5. Próximos pasos priorizados (post-merge #247–#249)

1. **P0 (humano, 5 min):** enviar 1 PDF oficial con `/ocr` y aprobar/archivar 1 expediente con `/expedientes` en `@Cholofinomolb_bot` para validar el recorrido B completo en vivo.
2. **P0 (7 días):** revisar `data/editorial-quality-memory.json` y `/estado/` tras ~30 notas evaluadas por el Juez Externo; ajustar prompts solo sobre patrones con `>= 3` ocurrencias.
3. **P1 (30 días):** medir retención a 10s en Reels nuevos (meta `>= 42%` vs línea base `29.1%`) y registrar 1 denuncia real verificada de punta a punta en `/denuncias/`.
4. **P1 (mensual):** ejecutar evaluación competitiva según [ESTRATEGIA_COMPETITIVA_CUENCA_2027.md](./ESTRATEGIA_COMPETITIVA_CUENCA_2027.md).
