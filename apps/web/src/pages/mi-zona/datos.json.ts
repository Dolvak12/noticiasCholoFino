import type { APIRoute } from 'astro';
import { noticiasDelEnfoque } from '../../lib/noticias';
import { buildMiZonaPayload } from '../../lib/miZona';

// Datos livianos para «Mi zona» y el globito de la barra inferior: noticias de 7 días ya ubicadas por sector.
export const GET: APIRoute = async () => {
  const articles = (await noticiasDelEnfoque()).map((e) => e.data);
  const payload = buildMiZonaPayload(articles);
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
};
