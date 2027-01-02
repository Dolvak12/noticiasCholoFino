# Inteligencia de Demanda Ciudadana — Cuenca y Azuay 2027

**Actualizado:** `2027-01-02`  
Documentos relacionados: [ESTRATEGIA_COMPETITIVA_CUENCA_2027.md](./ESTRATEGIA_COMPETITIVA_CUENCA_2027.md) · [BENCHMARK_INTERNACIONAL.md](./BENCHMARK_INTERNACIONAL.md) · [MASTER_PLAN_STATUS.md](./MASTER_PLAN_STATUS.md).

## 1. Base demográfica, presupuestaria y de audiencia verificada

- **INEC Censo 2022 (Cuenca / Azuay):** `596.101` hab. en Cuenca (`74,4 %` de Azuay, `801.609` hab.), `+17 %` vs 2010; `242.542` viviendas; `183.132` hogares (`3,2` hab/hogar, `16,4 %` unipersonales).
- **Cuenca rural pesa casi 40 %:** **`39,35 %`** vive en las `21` parroquias rurales (El Valle `34.785`, Ricaurte `26.919`, Sinincay `26.725`). Cobertura provincial de alcantarillado: `81,6 %` vs agua `97,1 %` y electricidad `99,2 %`.
- **Presupuestos públicos 2026 documentados:** Municipio de Cuenca **`$300.904.777`** (~`$98,6M` obra pública); ETAPA EP Plan Maestro III (BID) **`$93M`**; Hospitales Municipales (El Valle, Baños, Ricaurte) ~**`$24,3M`**.
- **Evidencia propia Cholofino (`data/video-insights.json`, `50` Reels, `12.297` plays):** un siniestro hiperlocal en parroquia rural (*Incendio en Sidcay*) retuvo **`15,28 s` / `86,8 %`** de finalización; una nota institucional corporativa (*robot Da Vinci*) cayó a **`0,58 s` / `3,4 %`**.

## 2. Matriz de 22 necesidades ciudadanas de Cuenca

| # | Necesidad / Oportunidad | Segmento principal | Tipo | Evidencia real vs supuesto | Experimento `$0` |
|---|---|---|---|---|---|
| 1 | Estado real de vías **Cuenca–Molleturo** y **Cuenca–Girón–Pasaje** | Transportistas, viajeros, familias | **OBSERVADA** | Cierres recurrentes por deslizamientos/socavones (2025–2026). | Tarjeta fijada 2x/día en `/guias/rutas-cuenca-guayaquil` + encuesta Telegram. |
| 2 | Cortes de agua, estiaje y caudales (**ETAPA EP**) | Hogares, comercios, restaurantes | **OBSERVADA** | Estiajes severos, BID `$93M`, `etapa.net.ec` emite PDFs/comunicados activos hoy. | Micro-boletín automático de cortes por sector en Telegram. |
| 3 | Seguimiento real de obras municipales (`$98,6M`) y hospitales parroquiales | El Valle, Baños, Ricaurte, Centro | **DECLARADA / POTENCIAL** | Presupuesto 2026 + `$24,3M` hospitales; *supuesto:* recurrencia semanal. | Ficha de las 15 mayores obras 2026–2027 con estado documental. |
| 4 | Siniestralidad vial y cierres (**EMOV** / bacheo) | Conductores, ciclistas, peatones | **OBSERVADA** | Alta recurrencia; sucesos viales lideran retención en Cholofino. | Mapa mensual de incidentes usando las `2.822` calles OSM. |
| 5 | Cobertura útil para **21 parroquias rurales** (`39,35 %`) | `234.500+` hab. rurales | **VALIDADA (parcial)** | Censo 2022 + mejor Reel (`86,8 %`) en Sidcay. | Filtro por parroquia real en `/mi-zona/`. |
| 6 | Aeropuerto Mariscal La Mar y debate de reubicación | Viajeros, empresarios, zona norte | **OBSERVADA** | Accidente FAE `30 dic 2026`, salida de pista oct 2026, muro perimetral. | Cronología documental verificada en `/investigaciones/`. |
| 7 | Conflicto hídrico-minero **Kimsakocha / Loma Larga** | Juntas de agua, ciudadanía | **OBSERVADA** | Marcha del Agua sep 2025 (`>100.000` personas) y litigios ambientales. | Expediente cronológico con posturas y sentencias primarias. |
| 8 | Seguridad barrial verificada sin rumores | Familias, comerciantes, estudiantes | **OBSERVADA** | Alta demanda social contaminada por cadenas falsas. | Resumen semanal verificado sin pánico ni datos personales. |
| 9 | Tranvía, buses, frecuencias y e-buses | Estudiantes, trabajadores, adultos mayores | **OBSERVADA** | Picos `>50.000` pasajeros en feriados. | Actualizar `/guias/tranvia-cuenca` y medir Search Console. |
| 10 | Vigilancia **SERCOP** Cuenca (quién gana y adendas) | Proveedores, veedurías, academia | **POTENCIAL / DECLARADA** | `40` contratos aún sesgados; *supuesto:* demanda B2B de alertas. | Ampliar a 12 entes clave y añadir alertas por entidad. |
| 11 | Fiscalización de promesas (Alcalde, Prefecto, cantones) | Votantes, organizaciones cívicas | **DECLARADA / POTENCIAL** | `22` promesas reales (`asumen: 2027-05-14`). | Actualización mensual con pruebas documentales. |
| 12 | Trámites Municipio, SRI, Registro Civil, EMOV | Pymes, trabajadores, adultos mayores | **OBSERVADA** | Alta utilidad de prórrogas/calendarios; base en `/guias/`. | Calendario descargable por dígito de placa/RUC. |
| 13 | Estiaje eléctrico y cortes **CENTROSUR** | Hogares, talleres, industrias | **OBSERVADA** | Riesgo energético 2027 (ej. plan `903 MW`). | Módulo ligero de avisos programados por sector. |
| 14 | Arriendos, vivienda y costo de vida | Jóvenes, universitarios, familias | **POTENCIAL** | Salto a departamentos (`24,9 %`) y hogares unipersonales (`16,4 %`). | Reportaje con muestra transparente de arriendos + encuesta breve. |
| 15 | Salud pública local y turnos (hospitales parroquiales / IESS / MSP) | Familias, adultos mayores | **POTENCIAL / DECLARADA** | Inversión municipal `$24,3M`; *supuesto:* demanda de horarios/dotación. | Ficha comparativa de apertura real y servicios. |
| 16 | Brechas rurales de alcantarillado y conectividad | Molleturo, Chaucha, Sinincay, Tarqui | **OBSERVADA (INEC)** | Alcantarillado `81,6 %` vs luz `99,2 %`. | Cruce Plan Maestro III y presupuesto por parroquia. |
| 17 | Verificación de cadenas falsas locales (WhatsApp/FB) | Adultos mayores, familias | **POTENCIAL** | Abundancia de bulos de cortes/estafas; *supuesto:* alto compartido. | 2 verificaciones cortas/semana (`¿Es real?`). |
| 18 | Agenda pública cultural/ferias (sin publinotas) | Jóvenes, turistas, comercios Centro | **OBSERVADA (estacional)** | Picos en feriados; regla anti-publinotas ya activa (PR #223). | Agenda semanal viernes `16:00` verificada. |
| 19 | Economía local y costos logísticos por cierres viales | Comerciantes, artesanos, emprendedores | **POTENCIAL** | Estructura terciaria/construcción vulnerable a vías cerradas. | Semáforo mensual logístico + convocatorias públicas. |
| 20 | Seguimiento del **Concejo Cantonal** y ordenanzas | Propietarios, transportistas, gremios | **POTENCIAL** | Decisiones de suelo/patentes/parqueo poco accesibles. | Resumen quincenal en 5 puntos con enlace al acta oficial. |
| 21 | Archivo histórico de hechos, obras y funcionarios | Periodistas, estudiantes, abogados | **POTENCIAL** | `478` notas + `48` entidades + `40` contratos sin índice cruzado. | Páginas `/entidad/[slug]` y `/parroquia/[slug]`. |
| 22 | Resúmenes cortos anti-fatiga informativa | Trabajadores y profesionales | **DECLARADA / VALIDADA (parcial)** | En Reels de `19 s` la audiencia cae a los `3,43 s`. | Resumen matutino *"Cuenca en 5 Datos"* (`60 s`). |

## 3. Laboratorio de productos (16 base + 4 adicionales evaluados)

| Prioridad | Producto | Puntuación / Estado | Decisión |
|---|---|---|---|
| **Alta** | Motor editorial estable + Sello transparencia (`A+P`) | **89 / 100** | Ejecutado en PR #255 (merged) + PR #257 (en revisión) |
| **Alta** | **Radar Cuenca** (vías, agua, alertas por parroquia `B+H`) | **87 / 100** | Prioridad #1 de Fase 2 |
| **Alta** | **¿Qué está construyendo Cuenca?** + banderas SERCOP (`A+M`) | **86 / 100** | Prioridad #2 de Fase 2 (fusiona *Cuenca del Futuro*) |
| **Alta** | Flujo documental real + **Cholofino Studio Vox** (`C+G`) | **80 / 100** | En PR #256 + validar primer episodio Vox |
| **Alta** | Archivo conectado + **Asistente con citas / MCP** (`D+K+J`) | **77 / 100** | Fase 3 |
| **Alta** | **Radar de Oportunidades Cuenca** (licitaciones pymes, becas, empleo público) | **74 / 100** | Candidato monetizable B2B/freemium (Fase 2–4) |
| **Exp.** | Cholofino Responde v2, Monitor Concejo, Verificador de rumores, Calendario trámites, Cuenca Antes/Después, Cuenca Explica, Newsletter semanal | `55–69` (experimentos) | Validar con encuestas/uso mínimo antes de backend complejo |
| **No priorizar** | **Cuenca Emprende** (`52/100`) y **Cuenca Descubre** (`46/100`) | `< 55` | Evitar riesgo de publinotas y saturación turística |
