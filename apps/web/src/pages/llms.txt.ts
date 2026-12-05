import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { CATEGORY_LABELS, CategorySchema } from '@cholofino/shared';

export const GET: APIRoute = async ({ site }) => {
  const baseUrl = (site?.toString() || 'https://cholofino-noticias.vercel.app').replace(/\/$/, '');
  const entries = await getCollection('news');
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
- Contacto editorial: Telegram @CholofinoSoporteBot (https://t.me/CholofinoSoporteBot) y Facebook Messenger (https://m.me/1540779625777323)

## Secciones principales

${sectionsList}
- [Cuenca Hoy: vías, agua ETAPA y energía](${baseUrl}/cuenca-hoy/)
- [Guías útiles de Cuenca](${baseUrl}/guias/)
- [El Austro en 2 minutos (Resumen diario)](${baseUrl}/resumen-diario/)
- [Señal digital y minuto a minuto](${baseUrl}/envivo/)
- [Videos informativos](${baseUrl}/videos/)

## Transparencia editorial e información legal

- [Sobre Cholofino, principios editoriales y redacción](${baseUrl}/sobre/)
- [Contacto y reportes ciudadanos](${baseUrl}/contacto/)
- [Términos de uso y derecho de rectificación (LOC)](${baseUrl}/terminos/)
- [Política de privacidad (LOPDP)](${baseUrl}/privacidad/)

## Feeds y mapas del sitio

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
