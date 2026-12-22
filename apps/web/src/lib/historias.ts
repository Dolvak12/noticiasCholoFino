import { armarHistorias, type ArticleFrontmatter, type HistoriaArmada } from '@cholofino/shared';
import config from '../content/historias.json';

export type Historia = HistoriaArmada<ArticleFrontmatter>;

/** Para revisar en local cómo quedarían las propuestas: MOSTRAR_PROPUESTAS=1 npm run dev */
const incluirPropuestas = import.meta.env.DEV && process.env.MOSTRAR_PROPUESTAS === '1';

export function historiasPublicadas(articulos: ArticleFrontmatter[]): Historia[] {
  return armarHistorias(config, articulos, { incluirPropuestas });
}

const DIA = 86_400_000;

/** Sin novedades en una semana, deja de anunciarse como noticia en desarrollo. */
export function enDesarrollo(h: Historia, ahora = Date.now()): boolean {
  return ahora - new Date(h.ultima.publishedAt).getTime() < 7 * DIA;
}

export const TIPO_FUENTE: Record<ArticleFrontmatter['sourceType'], string> = {
  official: 'Fuente oficial',
  bulletin: 'Boletín institucional',
  'verified-media': 'Medio',
  original: 'Reporte propio',
};
