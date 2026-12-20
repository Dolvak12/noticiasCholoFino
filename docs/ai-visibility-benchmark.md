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

### Corrida inicial (2026-12-19, búsqueda web sobre `"Cholofino" Cuenca noticias denuncias`)
| Fecha | Motor | Web search | Consulta | Nivel (0–4) | URL citada | Notas |
|---|---|---|---|---|---|---|
| 2026-12-19 | Google / AI Search (grounding) | Sí | `"Cholofino" Cuenca noticias denuncias` | **3 (Citación con enlace)** | `https://cholofino.com/` | Identifica correctamente a Cholofino Noticias como medio digital hiperlocal de Cuenca, Azuay y Ecuador (actualidad, ETAPA, vialidad Molleturo, deportes y reportes ciudadanos). |
| 2026-12-19 | Google / AI Search (grounding) | Sí | Subconsulta de denuncias | **2 (Identificación parcial)** | `*.vercel.app` (alias antiguo) | Describe denuncias por Facebook Messenger y `@CholofinoSoporteBot`, pero **no cita aún** `https://cholofino.com/denuncias/` ni consolida 100% en el dominio canónico. |
| Pendiente | ChatGPT | Sí/No | 1..8 | — | — | Pendiente de corrida manual en sesión limpia |
| Pendiente | Gemini | Sí/No | 1..8 | — | — | Pendiente de corrida manual en sesión limpia |
| Pendiente | DeepSeek | Sí/No | 1..8 | — | — | Pendiente de corrida manual en sesión limpia |

**Acción concreta derivada:** verificar que todas las URLs antiguas `vercel.app` sigan redirigiendo `301` al dominio canónico `https://cholofino.com/` y reforzar menciones directas hacia `https://cholofino.com/denuncias/` en páginas institucionales y `llms.txt`.
