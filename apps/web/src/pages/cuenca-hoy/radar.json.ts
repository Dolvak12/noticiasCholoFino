import type { APIRoute } from 'astro';
import { buildRadarCuencaSnapshot } from '@cholofino/shared';
import { noticiasDelEnfoque } from '../../lib/noticias';

// Snapshot estático público de Radar Cuenca (0 funciones serverless Vercel).
export const GET: APIRoute = async () => {
  const articles = (await noticiasDelEnfoque()).map((e) => e.data);
  const snapshot = buildRadarCuencaSnapshot(articles);
  return new Response(JSON.stringify(snapshot), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
};
