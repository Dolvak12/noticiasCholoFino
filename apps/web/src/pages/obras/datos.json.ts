import type { APIRoute } from 'astro';
import { buildCivicProjectsCatalog, leerPromesas } from '@cholofino/shared';
import { CONTRATOS } from '../../lib/contratos';
import { noticiasDelEnfoque } from '../../lib/noticias';
import { HOY } from '../../lib/promesas';
import promesasRaw from '../../content/promesas.json';

// Endpoint estático público de «¿Qué está construyendo Cuenca?» (0 funciones serverless Vercel).
export const GET: APIRoute = async () => {
  const articles = (await noticiasDelEnfoque()).map((e) => e.data);
  const promesas = leerPromesas(promesasRaw).datos;
  const catalog = buildCivicProjectsCatalog({
    contratos: CONTRATOS,
    promesas,
    articles,
    todayEc: HOY,
  });

  return new Response(JSON.stringify(catalog), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
};
