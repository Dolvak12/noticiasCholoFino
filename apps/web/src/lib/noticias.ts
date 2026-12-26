import { getCollection, type CollectionEntry } from 'astro:content';
import { esDelEnfoque } from '@cholofino/shared';

/**
 * Las notas que se muestran en portada, secciones y canales: Cuenca, el Austro y lo que afecta a todo el país (decisión del
 * dueño, 25 dic 2026). Las demás no se borran: su enlace, el buscador y el mapa del sitio siguen funcionando.
 */
export async function noticiasDelEnfoque(): Promise<CollectionEntry<'news'>[]> {
  return getCollection('news', ({ data, body }) => esDelEnfoque({ title: data.title, summary: data.summary, zone: data.zone, texto: body ?? '', enlace: data.sourceUrl }));
}
