# Estrategia de Contenidos y SEO Avanzado (2025)

Para dominar las búsquedas en Cuenca y Ecuador, dejaremos de pensar en "noticias sueltas" y empezaremos a construir **Racimos de Autoridad (Topic Clusters)**.

## 1. La Estrategia del Racimo (Topic Clusters)
Google ya no posiciona palabras clave, posiciona **autoridad temática**.

### ¿Cómo funciona?
En lugar de escribir 10 noticias dispersas sobre "turismo", creas una **Página Pilar** y la rodeas de noticias satélite.

#### Estructura Ejemplo: "Turismo en Cuenca"
*   **Página Pilar (La Madre):** Un artículo largo y completo titulado *"Guía Definitiva de Turismo en Cuenca (2025)"*.
    *   *Enlaza a:* Todas las noticias satélite.
*   **Noticias Satélite (Los Hijos):**
    *   "Los 5 mejores hornados del mercado"
    *   "Nueva ruta del tranvía para turistas"
    *   "Agenda de fiestas de Noviembre"
    *   *Todos enlazan a:* La Página Pilar.

### ¿Por qué funciona?
Google ve que tienes una estructura interconectada y robusta. Cuando alguien busque "Qué hacer en Cuenca", tu Pilar tiene la fuerza de todas las noticias satélite empujándolo hacia arriba.

## 2. Google Discover (El Feed de Android)
Aparecer aquí no depende de búsquedas, sino de intereses. Es tráfico masivo y rápido.

### Reglas de Oro para Discover:
1.  **Imágenes de Alta Resolución:**
    *   Mínimo **1200px de ancho**.
    *   Formato 16:9 o 4:3.
    *   **NUNCA** uses logos o texto sobre la imagen. Foto limpia y emocional.
2.  **Títulos Click-Worthy (pero no Clickbait sucio):**
    *   *Mal:* "Mira lo que pasó".
    *   *Bien:* "El Tranvía rompe récord: 5.000 usuarios en un fin de semana".
3.  **Autoridad:**
    *   El autor debe ser claro (Por Juan Pérez).
    *   La fecha debe ser visible.

## 3. Frescura de Contenido (Content Freshness)
Para noticias, "lo nuevo" mata a "lo bueno".

*   **Regla QDF (Query Deserves Freshness):** Si hay un temblor, Google quiere noticias de hace 10 minutos, no el reportaje geológico del año pasado.
*   **Actualiza, no repitas:** Si la noticia cambia (sube el número de víctimas), **ACTUALIZA** la misma noticia y cambia la fecha de `actualizadoISO`. No crees una URL nueva a menos que el ángulo sea totalmente distinto.

## 4. Automatización (Ya implementada)
Hemos configurado tu sitio para que cada vez que subas código a Netlify, se ejecute un "robot" (`_build_feed.py`) que:
1.  Construye tu **Sitemap** general.
2.  Construye tu **Sitemap de Noticias** (especial para Google News).
3.  Construye tu **RSS Feed**.

¡Tú solo preocúpate por escribir!
