# Estado Consolidado del Plan Maestro — Cholofino.com (Bloque 12)

**Actualizado:** 2026-12-19  
**Rama principal:** `main` (PRs #131 → #137)

## 1. Resumen de ejecución por Fase y Bloque

| Fase | Bloques | PR | Estado | Evidencia principal |
|---|---|---|---|---|
| **Fase 0** | Contención y publicación real | **#131** (`3e48511e`) | ✅ Cerrada y verificada en vivo | Deadlock de `outbox.json` corregido (`dispatchedAt` + recuperación zombi). Reel P0 `1152646117660367` verificado en Facebook (`video_status: ready`). Worker Oracle activo y auto-sincronizando. |
| **Fase 1** | Bloques 1 y 5 (formato histórico + benchmark escrito) | **#132** (`5d3a1ccb`) | ✅ Fusionada en `main` | Identidad histórica `fb5df334` restaurada (`Playfair Display` + `Outfit`, `#f8f7f4` / `#0b1120`, masthead oscuro, hero overlay, H2 con borde izquierdo) conservando funciones nuevas. `qualityBenchmark.ts` (10 indicadores 0–100) y `paraphraser.ts` reforzado. Build web: 751 páginas. |
| **Fase 2** | Bloques 2.1, 2.2 y 3 (IA imágenes aislada, vídeo activo, B-roll) | **#133** (`b68f6101`) | ✅ Fusionada en `main` | `CUSTOM_LORA_API_URL` aislado tras `ENABLE_CUSTOM_LORA_PROD=true`; `data/image-ai-registry.json` + `imageAiGovernance.ts`; `data/video-brand-memory.json` + `videoLearningSummary.ts`; esquema B-roll ampliado + `disallowSyntheticForEvidence` + `docs/broll-gemini-playbook.md`. |
| **Fase 3** | Bloques 9, 10, 7 y 4.3 (`OCRia-nano`, Crónica, Denuncias, Reels) | **#134** (`3aeb65d7`) | ✅ Fusionada en `main` | Adaptador `ocrDocumentParser.ts` + `docs/ocria-nano-integration.md`; nueva sección `/cronica-cuenca/`; aviso honesto de límites reales de privacidad en `/denuncias/`; `isAutoReelEligibleByPriority()` en `outboxPolicy.ts`. |
| **Fase 4** | Bloque 6 (Visibilidad en motores de IA) | **#135** (`e5796c1f`) | ✅ Fusionada en `main` | `NewsMediaOrganization` ampliado (`ethicsPolicy`, `actionableFeedbackPolicy`), `llms.txt` / `llms-full.txt` actualizados y `docs/ai-visibility-benchmark.md`. |
| **Fase 5** | Bloque 8 (Cuenca Hoy móvil y mapa de calor) | **#136** (`851d0a31`) | ✅ Fusionada en `main` | Metodología transparente del semáforo en `CuencaHeatmapRadar.astro` y controles locales de autonomía (`localStorage`) en `/cuenca-hoy/`. |
| **Fase 6** | Bloques 11 y 12 (OWASP + tablero consolidado) | **#137** | ✅ En cierre | HSTS en `vercel.json`, `docs/SECURITY_AUDIT_OWASP.md` (con hallazgos reales de `npm audit` / Dependabot) y este tablero consolidado. |

## 2. Línea base real de métricas (KPIs verificados)
- **Vídeo Reels (`data/video-insights.json`, 31 Reels):** retención 3s `99.3%` · retención 10s `28.0%` (**caída de 71.3 pts entre 3s y 10s**) · duración media `32.38s` · lectura media `5.1s` · completación `13.9%`. Meta operativa en `data/video-brand-memory.json`: `15–22s` estándar, retención 10s `>=42%`.
- **Banco B-roll (`data/cuenca-broll-manifest.json`):** 23 clips totales · **9 aprobados / 14 rechazados** · **6 nocturnos / 3 diurnos** · 100% concentrado en Centro Histórico / Parque Calderón / El Barranco · 23/23 sin `sha256`.
- **IA propia de imágenes (`data/image-ai-registry.json`):** **desconectada de producción**. Mejor candidato experimental: `flux2-klein-4b-v2` (46.2 MB en R2; río 9/10, bus 7.5/10, pendiente de aprobación humana y fotos nítidas de perfil derecho/trasero para v3).
- **Sitio estático Astro:** **752 páginas** generadas sin errores.
- **Seguridad de dependencias:** `npm audit` local = 12 (`1` crítica, `2` altas, `8` moderadas, `1` baja); GitHub Dependabot = 32 (`2` críticas, `5` altas, `18` moderadas, `7` bajas).

## 3. Decisiones y acciones pendientes que requieren intervención humana
1. **Migración Astro 6→7 (seguridad):** aprobar una rama dedicada para evaluar el salto mayor que corrige las vulnerabilidades críticas/altas (`astro`, `zod`, `zod-to-ts`) sin afectar el sitio en producción.
2. **Fotos reales diurnas de Cuenca:** aportar 6–10 fotos `>=1024px` de buses SITP (perfil derecho y 3/4 trasero) y B-roll diurno fuera del Centro Histórico (Monay, Ricaurte, Baños, Sayausí, ríos).
3. **Corrida manual del benchmark IA:** ejecutar las 8 consultas de `docs/ai-visibility-benchmark.md` en ChatGPT, Gemini y DeepSeek en sesión limpia para registrar la línea base real.
4. **Acceso SSH a Oracle (`129.80.107.89:22`) y `liteparse`:** revisar si el puerto 22 está bloqueado por Security List de OCI o CGNAT del ISP antes de instalar `OCRia-nano` en el worker CPU.
5. **Facturación de GitHub Actions:** desbloquear en cuenta `Dolvak12` si se desea reactivar CI remoto (actualmente se valida todo en local antes de fusionar).
6. **Revisión de políticas RLS en Supabase y `CLAUDE.md`:** verificar RLS de `denuncias` desde el panel de Supabase y decidir qué hacer con `CLAUDE.md` / los 6 archivos locales sin seguimiento preexistentes.
