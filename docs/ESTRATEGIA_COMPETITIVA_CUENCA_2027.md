# Estrategia Competitiva, Roadmap y Sostenibilidad — Cholofino 2027

**Actualizado:** `2027-01-02` · **Presupuesto adicional:** `$0/mes`  
Documentos complementarios: [MASTER_PLAN_STATUS.md](./MASTER_PLAN_STATUS.md), [ARQUITECTURA_ECOSISTEMA_2027.md](./ARQUITECTURA_ECOSISTEMA_2027.md), [BENCHMARK_INTERNACIONAL.md](./BENCHMARK_INTERNACIONAL.md), [INTELIGENCIA_DEMANDA_CUENCA.md](./INTELIGENCIA_DEMANDA_CUENCA.md) y [SECURITY_AUDIT_OWASP.md](./SECURITY_AUDIT_OWASP.md).

## 1. Posicionamiento real en Cuenca

| Dimensión | El Mercurio | La Voz del Tomebamba | Telerama / Unsión | Primicias / El Universo | Cholofino hoy | Ventaja defendible 2027 |
|---|---|---|---|---|---|---|
| **Velocidad** | Alta | Muy alta (radio/live) | Media-alta | Alta nacional | Media-alta (24/7) | Alertas hiperlocales por parroquia, vía y servicio (`ETAPA`, `EMOV`, `CENTROSUR`). |
| **Credibilidad** | Muy alta | Muy alta | Alta | Muy alta | En construcción | Trazabilidad documental pública, juez cross-model y política de rectificaciones. |
| **Investigación parroquial** | Media | Media | Baja-media | Baja en parroquias de Cuenca | Inicial (`14` borradores, `0` publicados aún) | Fiscalización continua SERCOP + obras + promesas en `21` parroquias rurales. |
| **Audiovisual** | Creciente | Lives largos | TV tradicional | Infografías | Reels (`27.6%` ret. 10s, `3.43s` media) | Dos formatos claros: alerta hiperlocal (`<18s`) y mini-doc Vox (`--mode=investigacion`). |
| **SEO / GEO / IA** | Baja | Baja | Baja | Alta nacional | Alta en base (`llms.txt`, SVG, JSON-LD) | Archivo citable vía buscadores y endpoint público MCP/JSON. |

## 2. Top 5 Apuestas Estratégicas (matriz 100 puntos)

| Rank | Apuesta | Dem (20) | Util (15) | Dif (15) | Imp (15) | Viab (10) | Sost (10) | Frec (10) | Riesgo (5) | **Total** | Estado |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **1** | Estabilización editorial + Sello de transparencia + *Smart Brevity* | 18 | 13 | 11 | 15 | 10 | 8 | 10 | 4 | **89** | PR #255 (merged) + PR #257 (en revisión) |
| **2** | **Radar Cuenca** (vías Molleturo/Girón-Pasaje, agua ETAPA, alertas por parroquia) | 18 | 15 | 12 | 12 | 9 | 7 | 10 | 4 | **87** | Fase 2 |
| **3** | **¿Qué está construyendo Cuenca?** + banderas SERCOP estilo *Funes* | 15 | 14 | 15 | 15 | 8 | 8 | 7 | 4 | **86** | Base en PR #256; tabla `obras` Fase 2 |
| **4** | Flujo investigativo real de punta a punta + video Vox documental | 14 | 13 | 15 | 14 | 8 | 7 | 6 | 3 | **80** | PR #256 (en revisión) |
| **5** | Archivo conectado por entidad/parroquia + Asistente con citas / MCP público | 12 | 12 | 14 | 13 | 7 | 8 | 7 | 4 | **77** | Fase 3 |

## 3. Roadmap 2027 en 4 fases (puertas de salida verificables)

1. **Fase 1 — Estabilización (en curso, PRs #255–#258):**
   - Criterio de salida: `publishedTodayEc >= 4` sostenido 7 días con cuarentena `15–30 %` y `0` errores geográficos; `documentsRegistry >= 5`; `publishedDossiers >= 1` expediente real aprobado; `contratos.json` refrescándose semanalmente.
2. **Fase 2 — Productos Ciudadanos:**
   - **Radar Cuenca** (`/cuenca-hoy/` con caducidad de estado tras 6 h + alertas Telegram por parroquia/vía).
   - **¿Qué está construyendo Cuenca?** (tabla Supabase `007_civic_projects.sql`, estados `ANUNCIADO ≠ APROBADO ≠ CONTRATADO ≠ INICIADO ≠ TERMINADO`, 15 obras reales documentadas + 4 banderas estadísticas SERCOP).
   - **Cholofino Responde v2** (cerrar los primeros 5 reportes ciudadanos verificados con respuesta o constancia de silencio institucional).
3. **Fase 3 — Cholofino Intelligence:**
   - Páginas `/entidad/[slug]` y `/parroquia/[slug]` conectando noticias, contratos, documentos y cronologías.
   - **Asistente Cholofino** estrictamente anclado al archivo propio con citas obligatorias (modelo *Ask The Post* / *SillaIA*) + endpoint público **MCP / JSON** solo-lectura.
4. **Fase 4 — Crecimiento y Sostenibilidad:**
   - Benchmark real de 5 episodios mini-doc **Vox** vs Reels estándar (meta retención 10s `>= 40 %`).
   - Newsletter semanal *"Cuenca en 5 Datos"* + canal directo Telegram/WhatsApp (evitando dependencia de algoritmos sociales, lección *Rest of World*).

## 4. Escalera de sostenibilidad económica (`$0` inicial, sin paywall prematuro)

1. **Corto plazo:** patrocinios claramente etiquetados (*"Presentado por..."*) en la newsletter semanal y en guías cívicas recurrentes (rutas, trámites, calendario).
2. **Mediano plazo (B2B de datos públicos):** modelo freemium estilo *Desgrabador* de Chequeado — consulta pública gratuita de `/contratos/` y `/obras/`; alertas tempranas configurables por RUC/entidad/CPC y exportes históricos de SERCOP Azuay para proveedores, constructoras y consultores (*Radar de Oportunidades Cuenca*, 74/100).
3. **Largo plazo:** informes trimestrales sectoriales (infraestructura, contratación, vivienda) y foros ciudadanos patrocinados con separación estricta entre publicidad y redacción. **Prohibido:** vender datos personales o aplicar paywall duro antes de tener marca y tráfico directo consolidado.

## 5. Cadencia del Evolution Engine

- **Semanal (lunes):** tasa de cuarentena del Juez Externo, retención 10s Reels, `outbox.json`, salud Supabase/Oracle.
- **Mensual (día 1):** auditar 1 innovación internacional, 1 señal real de demanda (Search Console / Telegram) y evaluar **1 sola oportunidad nueva** (con derecho a descartarla sin programar).
- **Trimestral:** revisar los 4 recorridos E2E, podar funciones con `< 5 %` de uso y confirmar costo `$0/mes`.
- **Anual:** evaluar autoridad, recurrencia ciudadana y viabilidad económica.
