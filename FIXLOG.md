# FIXLOG — Incidentes Reales del Pipeline Cholofino

Registro técnico de fallos reales diagnosticados y corregidos en producción (`cholofino.com`, Oracle VPS `cholofino-video-worker` y Meta Graph API).

---

## Issue #1 — App de Meta en Modo Desarrollo ocultaba Reels y tarjetas al público
- **Síntoma**: Las publicaciones vía Graph API (`Cholofino Bot`) aparecían para el administrador de la página pero devolvían error de visibilidad/búsqueda al abrirlas sin sesión o desde otro teléfono (0 alcance externo).
- **Causa raíz**: La app en Meta for Developers estaba en modo *Development*; Meta restringe todo contenido publicado por una app no pública exclusivamente a sus administradores/testers.
- **Punto de fallo**: Configuración de aplicación en Meta for Developers (`Cholofino Bot`).
- **Solución aplicada**: Activación de la app a modo *Live / Public* con Política de Privacidad validada en `cholofino.com`.
- **Prevención**: Confirmación visual con consultas sin sesión tras activar `Live Mode` y separación de métricas orgánicas en `checkHealth.ts`.
- **Testing**: Consulta anónima contra URLs de Facebook y Reels publicados en vivo tras el cambio.

## Issue #2 — Doble publicación en Facebook y pérdida del primer comentario en notas externas
- **Síntoma**: Una misma noticia sobre la Gobernación/Zamora salió publicada dos veces (`12:07` YouTube y `14:07` Unsión TV), y un Zap antiguo de Zapier publicó sin primer comentario ni plantilla actual.
- **Causa raíz**: Variación morfológica (`Gobernación` vs `Gobernador`) y ausencia de doble chequeo de duplicados tras redactar la nota final, sumado a un webhook residual en Zapier.
- **Punto de fallo**: `apps/pipeline/src/store/stateStore.ts`, `apps/pipeline/src/run.ts` (PR #43 / PR #44) y `postFacebookCommentWithRetry`.
- **Solución aplicada**: Deduplicación normalizada por tokens/raíces morfológicas pre y post-redacción (`isDuplicate` antes y después de `paraphraseArticle`), carrusel desactivado por defecto en favor de tarjeta única `1080×1350`, y eliminación del duplicado vía Graph API.
- **Prevención**: Tests en `dedupAndCaptionFix.test.ts` y `dedupAndOutbox.test.ts`.
- **Testing**: `npm test` (suites de dedup en verde).

## Issue #3 — Arrastre de noticias caducadas de días anteriores en cola de Oracle
- **Síntoma**: Notas de ayer se acumulaban en `data/outbox.json` y `data/editorial-queue.json` ocupando cupos regulares del día actual.
- **Causa raíz**: `flushOutbox.ts` solo caducaba ítems muy antiguos y priorizaba FIFO sin ponderar frescura del día.
- **Punto de fallo**: `apps/pipeline/src/publish/outboxPolicy.ts`, `apps/pipeline/src/flushOutbox.ts`, `apps/pipeline/src/store/editorialQueue.ts` (PR #47).
- **Solución aplicada**: Expiración automática de notas del día previo (`< 19:00 ECT`), techo de `8h` para alertas y `12h` para notas generales, cola editorial acotada a `14h` y ordenamiento ponderado por recencia (`computeEffectiveOutboxPriority`), reservando cupo extra (`5 + 4`) para violencia en el Austro.
- **Prevención**: `dailyFreshnessAndViolenceBypass.test.ts` y limpieza periódica con `checkHealth.ts`.
- **Testing**: `npm test` + verificación en vivo en Oracle VPS purgando notas atrasadas.

## Issue #4 — Mapas OSM pixelados en notas web y Reels verticales 9:16
- **Síntoma**: Los mapas generados para incidentes en Cuenca mostraban bloques borrosos y recortes excesivos en video vertical.
- **Causa raíz**: Grilla pequeña de tiles escalada hacia arriba y recorte vertical del 30% en `remotionBridge.ts`.
- **Punto de fallo**: `apps/pipeline/src/media/osmMapGenerator.ts` y `apps/pipeline/src/media/remotionBridge.ts` (PR #46).
- **Solución aplicada**: Mosaico nativo HD `5×9` (`1280×2304` a `zoom+1`), recorte 1:1 a `1200×675` y `1240×2200` con marcador vectorial SVG posterior al crop.
- **Prevención**: `hdMapsAndPublicPortraits.test.ts` y `videoV2Upgrades.test.ts`.
- **Testing**: Render visual verificado y suite de tests en verde.

## Issue #5 — Filtración de publirreportaje comercial como noticia de portada ("Sony ULT POWER SOUND")
- **Síntoma**: Una guía navideña promocional de altavoces Sony proveniente de un medio local (`elnuevotiempo.com`) se publicó como noticia editorial, Reel y tarjeta Facebook.
- **Causa raíz**: `run.ts` filtraba por zona geográfica y duplicados, pero no evaluaba si el contenido de una fuente confiable era un lanzamiento comercial o publirreportaje de producto.
- **Punto de fallo**: `apps/pipeline/src/run.ts` (antes de `store.isDuplicate`).
- **Solución aplicada**: Creación de `apps/pipeline/src/editorial/advertorialFilter.ts` (Capa 1 de marcadores/URLs patrocinadas + Capa 2 de marca de consumo + lanzamiento/specs técnicas/CTAs, con escudo `HARD_NEWS_OVERRIDE_RE` para jamás bloquear robos, multas o retiros sanitarios) y registro en `apps/pipeline/out/logs/filtered-advertorials.jsonl`.
- **Prevención**: Validación contra el corpus histórico en `advertorialAndResilience.test.ts` (0 falsos positivos en noticias reales).
- **Testing**: `npm test` (`advertorialAndResilience.test.ts`).

## Issue #6 — Llamadas a Meta Graph API sin backoff/circuit-breaker unificado ni telemetría JSON
- **Síntoma**: Errores transitorios `429`/`5xx` o timeouts en Meta Graph API quedaban como texto suelto en consola sin backoff exponencial ni trazabilidad correlacionada, dificultando detectar tokens vencidos o caídas parciales.
- **Causa raíz**: `fbPublisher.ts` llamaba `fetch(...)` directo en la mayoría de endpoints (`/photos`, `/feed`, `/video_reels`, `/videos`, `/photo_stories`).
- **Punto de fallo**: `apps/pipeline/src/publish/fbPublisher.ts`.
- **Solución aplicada**: Creación de `apps/pipeline/src/utils/structuredLogger.ts` (JSONL con `timestamp`, `event_type`, `service`, `status_code`, `duration_ms`, `error_code`, `trace_id` y redacción de secretos) + `apps/pipeline/src/utils/retryPolicy.ts` (`retryWithBackoff`, `fetchWithRetry`, `CircuitBreaker`), integrados en `fbPublisher.ts`, más `apps/pipeline/src/checkHealth.ts` (`npm run pipeline:healthcheck`).
- **Prevención**: Monitoreo periódico vía `checkHealth.ts --check-apis --alert` desde Oracle VPS con alertas en Telegram y registro en `apps/pipeline/out/logs/pipeline-events.jsonl`.
- **Testing**: `npm test` (`advertorialAndResilience.test.ts`) + `npm run pipeline:healthcheck`.
