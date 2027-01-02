import type { APIRoute } from 'astro';
import { noticiasDelEnfoque } from '../lib/noticias';
import { CATEGORY_LABELS, CategorySchema } from '@cholofino/shared';

export const GET: APIRoute = async ({ site }) => {
  const baseUrl = (site?.toString() || 'https://cholofino.com').replace(/\/$/, '');
  const entries = await noticiasDelEnfoque();
  const latest = entries
    .map((e) => e.data)
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .slice(0, 15);

  const sectionsList = CategorySchema.options
    .map((cat) => `- [${CATEGORY_LABELS[cat]}](${baseUrl}/${cat}/)`)
    .join('\n');

  const recentArticles = latest
    .map((n) => {
      const dateIso = (n.publishedAt || '').split('T')[0];
      return `- [${n.title}](${baseUrl}/noticias/${n.slug}/) (${dateIso} · ${n.zone} · Fuente: ${n.sourceName}): ${n.summary}`;
    })
    .join('\n');

  const body = `# Cholofino Noticias

> Diario digital hiperlocal de Cuenca, Azuay y Ecuador. Cobertura verificada de servicios públicos (agua potable, energía, tránsito, movilidad), economía local, seguridad, política, deportes y cultura con atribución explícita a comunicados institucionales y medios periodísticos.

- Sitio oficial: ${baseUrl}/
- Idioma: Español (Ecuador, es-EC)
- Sede editorial: Cuenca, Azuay, Ecuador
- Página oficial de Facebook: https://www.facebook.com/profile.php?id=61596934272297
- Contacto editorial y reportes ciudadanos: Facebook Messenger (https://m.me/1540779625777323) y ${baseUrl}/contacto/

## Guías ciudadanas, territorio y transparencia editorial

- [Cuenca Hoy: vías, agua ETAPA, energía y movilidad](${baseUrl}/cuenca-hoy/)
- [Crónica Cuenca: contexto, barrios, memoria y reportajes locales](${baseUrl}/cronica-cuenca/)
- [Red de Denuncias Ciudadanas en Cuenca (con moderación y límites de privacidad)](${baseUrl}/denuncias/)
- [Sobre Cholofino: redacción, principios editoriales y rectificaciones](${baseUrl}/sobre/)
- [¿Cumplieron? Promesas de alcaldes y prefectos de Azuay y Cañar, con fuente](${baseUrl}/promesas/)
- [¿En qué se gasta? Contratos públicos del cantón Cuenca con datos del SERCOP](${baseUrl}/contratos/)
- [¿Qué está construyendo Cuenca? Mapa y seguimiento de obras por etapa](${baseUrl}/obras/)
- [Datos JSON de obras de Cuenca por etapa](${baseUrl}/obras/datos.json)
- [Guías prácticas de Cuenca](${baseUrl}/guias/)
- [Horario del tranvía de Cuenca: primera y última salida, tarifa y paradas](${baseUrl}/guias/tranvia-cuenca/)
- [Planillas de ETAPA EP y Centrosur, y líneas 188 / 136](${baseUrl}/guias/servicios-etapa-centrosur-cuenca/)
- [Cortes de agua en Cuenca: avisos y a quién llamar](${baseUrl}/guias/cortes-de-agua-cuenca/)
- [Rutas alternas Cuenca–Guayaquil y vías del Azuay](${baseUrl}/guias/rutas-cuenca-guayaquil/)
- [Teléfonos de emergencia en Cuenca y Azuay (911, UPC de la Policía, ETAPA 188, Centrosur 136)](${baseUrl}/guias/telefonos-emergencia-cuenca/)
- [Trámites en Municipio de Cuenca, EMOV, Prefectura del Azuay y SRI](${baseUrl}/guias/tramites-municipio-cuenca-azuay/)

## Red de Denuncias Ciudadanas y Cobertura Hiperlocal

La [Red de Denuncias Ciudadanas de Cholofino](${baseUrl}/denuncias/) es la plataforma comunitaria verificable de Cholofino Noticias para reportar alertas e incidencias por sector en Cuenca, Azuay (robos, asaltos, cierres viales, cortes de agua o energía y problemas barriales). Los reportes incluyen geolocalización referencial en Cuenca, evidencia fotográfica cuando aplica, confirmación vecinal de la comunidad y moderación editorial previa. Los reportes publicados son informativos y no sustituyen denuncias formales ante Fiscalía, Policía Nacional o ECU 911.

## Secciones principales

${sectionsList}
- [El Austro en 2 minutos (Resumen diario)](${baseUrl}/resumen-diario/)
- [Señal digital y minuto a minuto](${baseUrl}/envivo/)
- [Videos informativos](${baseUrl}/videos/)

## Feeds, índice completo IA y mapas del sitio

- [Índice completo para LLMs (llms-full.txt)](${baseUrl}/llms-full.txt)
- [RSS 2.0 (WebSub habilitado)](${baseUrl}/rss.xml)
- [Google News Sitemap (48h)](${baseUrl}/news-sitemap.xml)
- [Sitemap general](${baseUrl}/sitemap.xml)

## Cobertura más reciente

${recentArticles}
`;

  return new Response(body, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
