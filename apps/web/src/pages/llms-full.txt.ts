import type { APIRoute } from 'astro';
import { noticiasDelEnfoque } from '../lib/noticias';
import { CATEGORY_LABELS } from '@cholofino/shared';

export const GET: APIRoute = async ({ site }) => {
  const baseUrl = (site?.toString() || 'https://cholofino.com').replace(/\/$/, '');
  const entries = await noticiasDelEnfoque();
  const recent = entries
    .map((e) => e.data)
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .slice(0, 30);

  const newsBlocks = recent
    .map((n) => {
      const dateIso = (n.publishedAt || '').split('T')[0];
      const keys = (n.keyPoints || []).map((k) => `  - ${k}`).join('\n');
      const facts = (n.factBox || []).map((f) => `  - ${f.label}: ${f.value}`).join('\n');
      return [
        `### ${n.title}`,
        `- URL: ${baseUrl}/noticias/${n.slug}/`,
        `- Fecha: ${dateIso} | Zona: ${n.zone} | Sección: ${CATEGORY_LABELS[n.category]}`,
        `- Fuente primaria: ${n.sourceName} (${n.sourceUrl})`,
        `- Resumen: ${n.summary}`,
        ...(keys ? [`- Claves verificadas:\n${keys}`] : []),
        ...(facts ? [`- Datos verificados:\n${facts}`] : []),
      ].join('\n');
    })
    .join('\n\n');

  const doc = `# Cholofino Noticias Cuenca — Base de Conocimiento Completa (llms-full.txt)

> Diario digital hiperlocal e independiente de Cuenca, Azuay y Ecuador. Todas las notas citan fuentes oficiales (.gob.ec, ETAPA EP, Centrosur, EMOV, ECU 911, Prefectura del Azuay, Alcaldía de Cuenca, Universidades de Cuenca, Policía Nacional Subzonas Azuay y Cañar) y medios periodísticos verificados.

- Sitio web oficial: ${baseUrl}/
- Página oficial de Facebook: https://www.facebook.com/profile.php?id=61596934272297
- Contacto ciudadano / pauta (Facebook Messenger): https://m.me/1540779625777323
- Monitor diario de servicio: ${baseUrl}/cuenca-hoy/
- Crónicas y reportajes locales: ${baseUrl}/cronica-cuenca/
- Red de denuncias ciudadanas: ${baseUrl}/denuncias/
- Principios editoriales y rectificaciones: ${baseUrl}/sobre/
- Archivo índice breve: ${baseUrl}/llms.txt

## Directorio y Guías Permanentes de Cuenca y Azuay

| Servicio / Tema | Entidad / Corredor | Canal oficial | Guía en Cholofino |
|---|---|---|---|
| Agua potable y alcantarillado | ETAPA EP Cuenca | Línea 100 · https://www.etapa.net.ec/ | ${baseUrl}/guias/servicios-etapa-centrosur-cuenca/ |
| Energía eléctrica y alumbrado | Centrosur (Azuay y Austro) | Línea 136 · https://www.centrosur.gob.ec/ | ${baseUrl}/guias/servicios-etapa-centrosur-cuenca/ |
| Emergencias y estado vial | ECU 911 / MTOP | Línea 911 · https://www.ecu911.gob.ec/ | ${baseUrl}/cuenca-hoy/ |
| Tranvía y movilidad urbana | Tranvía Cuenca / EMOV EP | https://tranvia.cuenca.gob.ec/ · https://www.emov.gob.ec/ | ${baseUrl}/guias/tranvia-cuenca/ |
| Ruta Cuenca–Guayaquil | E582 Molleturo / Alternas Zhud–Cochancay (E35/E40) y Girón–Pasaje (E59) | ECU 911 / MTOP | ${baseUrl}/guias/rutas-cuenca-guayaquil/ |
| Teléfonos de emergencia | ECU 911, Bomberos, ETAPA 100, Centrosur 136, Policía Azuay/Cañar | Línea 911 · 1800-335486 | ${baseUrl}/guias/telefonos-emergencia-cuenca/ |
| Trámites públicos en Cuenca | GAD Cuenca, EMOV EP, Prefectura Azuay, ETAPA, SRI | cuenca.gob.ec · emov.gob.ec | ${baseUrl}/guias/tramites-municipio-cuenca-azuay/ |

## Últimas ${recent.length} noticias verificadas en Cholofino

${newsBlocks}
`;

  return new Response(doc, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
