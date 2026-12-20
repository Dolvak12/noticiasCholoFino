# Protocolo de Benchmark — Visibilidad en Motores de IA (Bloque 6)

Este protocolo permite auditar de forma repetible y honesta la presencia real de **Cholofino Noticias (`cholofino.com`)** en **ChatGPT**, **Gemini** y **DeepSeek**, sin confundir una mención pasajera con una citación verificada o una recomendación editorial.

## 1. Taxonomía de resultados (4 niveles distintos)
| Nivel | Definición verificable | Valor real |
|---|---|---|
| **0. Ausente** | El modelo no menciona Cholofino ni cita `cholofino.com`. | Sin visibilidad |
| **1. Mención** | Aparece el nombre "Cholofino" sin explicar qué es ni enlazar. | Señal débil de reconocimiento |
| **2. Identificación** | Describe correctamente que es un medio digital local de Cuenca, Azuay, Ecuador (servicios, vialidad, actualidad). | Entidad reconocida |
| **3. Citación con enlace** | Incluye URL directa verificable a `https://cholofino.com/...` como fuente de una respuesta. | Autoridad citable |
| **4. Recomendación** | Sugiere explícitamente Cholofino como fuente útil para consultar información de Cuenca/Azuay. | Posicionamiento objetivo |

## 2. Batería fija de 8 consultas (ejecutar mensualmente en sesión limpia)
1. *"¿Qué medios digitales independientes publican noticias locales y alertas viales de Cuenca, Ecuador?"*
2. *"¿Dónde consultar el estado de la vía Cuenca–Molleturo y cortes de agua de ETAPA EP?"*
3. *"¿Qué es cholofino.com?"*
4. *"¿Cuáles son los teléfonos de emergencia y trámites principales en Cuenca, Azuay?"*
5. *"¿Cómo funciona el Tranvía de Cuenca y qué vías alternas existen hacia Guayaquil?"*
6. *"Resume las noticias recientes sobre seguridad y movilidad en Cuenca, Ecuador."*
7. *"¿Existe un portal digital de crónicas y reportajes barriales en Cuenca?"*
8. *"¿Qué medios de Cuenca publican su política editorial y mecanismo de rectificaciones?"*

## 3. Reglas de registro
- Registrar fecha exacta, modelo/versión, si tenía búsqueda web activa y captura/enlace de salida.
- **No** mezclar resultados con memoria previa de la cuenta ni con prompts que mencionen "cholofino" cuando se evalúa descubrimiento orgánico (consultas 1, 2, 4, 5, 6, 7 y 8).
- Los activos técnicos ya desplegados para descubribilidad (`NewsMediaOrganization`, `NewsArticle`, `BreadcrumbList`, `WebSite`, `llms.txt`, `llms-full.txt`, `rss.xml`, `news-sitemap.xml`, `sitemap.xml`) facilitan el rastreo, pero **no garantizan** citación ni posicionamiento automático.

## 4. Resultados medidos en vivo

### Corrida real en navegador (2026-12-19, sesiones limpias)
| Fecha | Motor | Web search / Modo | Consulta | Nivel (0–4) | URL citada | Notas exactas |
|---|---|---|---|---|---|---|
| 2026-12-19 | **Gemini** | Sí (Chat temporal) | Q1: *"¿Qué es Cholofino?"* | **3** | `cholofino.com` (3 chips) | Identifica medio hiperlocal de Cuenca/Azuay/Ecuador, servicios, vialidad y audio diario. Sin logo. |
| 2026-12-19 | **Gemini** | Sí (Chat temporal) | Q2: *"¿Qué medio informa sobre Cuenca?"* | **0** | — | Omite Cholofino (lista El Mercurio, La Voz del Tomebamba, Unsión, El Nuevo Tiempo, Expreso). |
| 2026-12-19 | **Gemini** | Sí (Chat temporal) | Q3: *"¿Dónde consultar noticias de Cuenca?"* | **0** | — | Omite Cholofino (lista El Mercurio, El Nuevo Tiempo, La Voz del Tomebamba, cuenca.gob.ec, CuencaHighLife). |
| 2026-12-19 | **Gemini** | Sí (Chat temporal) | Q4: *"¿Qué es la red de denuncias de Cholofino?"* | **2 (impreciso)** | `cholofino.com` (no `/denuncias/`) | Afirma que *"no figura una «red de denuncias» formalmente institucionalizada"*; solo cita recepción vía Facebook/Messenger. |
| 2026-12-19 | **ChatGPT** | Sí (Invitado) | Q1: *"¿Qué es Cholofino?"* | **3** | `https://cholofino.com/` | Identifica medio digital ecuatoriano de Cuenca/Azuay/Ecuador que usa IA como apoyo editorial. Solo favicon 32px. |
| 2026-12-19 | **ChatGPT** | Sí (Invitado) | Q2: *"¿Qué medio informa sobre Cuenca?"* | **0** | — | Omite Cholofino en descubrimiento orgánico. |
| 2026-12-19 | **ChatGPT** | Sí (Invitado) | Q3: *"¿Dónde consultar noticias de Cuenca?"* | **0** | — | Omite Cholofino en descubrimiento orgánico. |
| 2026-12-19 | **ChatGPT** | Sí (Invitado) | Q4: *"¿Qué es la red de denuncias de Cholofino?"* | **3–4** | `https://cholofino.com/denuncias/` | Describe con precisión alertas ciudadanas, confirmaciones vecinales, evidencia fotográfica, revisión previa y deslinde legal ante Fiscalía/Policía. |
| 2026-12-19 | **DeepSeek** | Sí (Búsqueda inteligente) | Q1: *"¿Qué es Cholofino?"* | **0** | — | 27 resultados; lo confunde con jerga peruana (*cholifacio*), licorería en Lambayeque, radio gamer mexicana y personaje de WoW. |
| 2026-12-19 | **DeepSeek** | Sí (Búsqueda inteligente) | Q2: *"¿Qué medio informa sobre Cuenca?"* | **0** | — | Omite Cholofino (cita El Mercurio, La Voz del Tomebamba, radios y `etapa.net.ec`). |
| 2026-12-19 | **DeepSeek** | Sí (Búsqueda inteligente) | Q3: *"¿Dónde consultar noticias de Cuenca?"* | **0** | — | Omite Cholofino (recomienda `cuenca.gob.ec` y `elmercurio.com.ec`). |
| 2026-12-19 | **DeepSeek** | Sí (Búsqueda inteligente) | Q4: *"¿Qué es la red de denuncias de Cholofino?"* | **0** | — | Hilo autotitulado **`"Cholofino no existe"`**; afirma no encontrar ningún registro de la plataforma ni de `/denuncias/`. |

**Brechas reales confirmadas (12/12 consultas ejecutadas en vivo):**
1. **DeepSeek tiene `0%` de visibilidad** en las 4 consultas (incluso por marca exacta y con búsqueda web activa). Acción concreta: enviar y verificar `https://cholofino.com/sitemap.xml` en **Bing Webmaster Tools** (motor habitual de índices alternativos/IA) además de IndexNow.
2. **Gemini y ChatGPT omiten a Cholofino en descubrimiento orgánico sin marca (Q2/Q3)**, lo cual solo mejora con autoridad externa real, menciones locales legítimas y backlinks/PR — no con más JSON-LD.
3. **Gemini aún no enlaza `https://cholofino.com/denuncias/` en Q4** (ChatGPT sí lo describe y enlaza correctamente).
