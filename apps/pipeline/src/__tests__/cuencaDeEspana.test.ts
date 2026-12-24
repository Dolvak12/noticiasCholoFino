import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { ArticleFrontmatter } from '@cholofino/shared';
import { isForeignCuencaSpainStory, isForeignNonEcuadorStory } from '@cholofino/shared';
import { selectTopDigestArticles } from '../generateDigestVideo.js';

it('las noticias de Cuenca, España, no entran', () => {
  for (const [t, r, l] of [
    ['Un muerto y un herido en una colisión entre dos vehículos en la provincia de Cuenca', '', 'https://periodicoclm.publico.es/region/cuenca/x.html'],
    ['Un conductor muere en un accidente entre dos coches en la N-III a la altura de Minglanilla (Cuenca)', '', 'https://www.msn.com/es-es/noticias/x'],
    ['Un muerto y un herido en un accidente de tráfico en Minglanilla (Cuenca)', '', 'https://www.lanzadigital.com/x'],
    ['Accidente en la N-3 a la altura de Minglanilla deja un fallecido y un herido', 'Una colisión en la provincia de Cuenca.', ''],
    ['Incendio en una vivienda de Cuenca deja dos heridos', '', 'https://www.diario.es/x'],
  ]) {
    assert.ok(isForeignCuencaSpainStory(t!, r!, l!), t);
    assert.ok(isForeignNonEcuadorStory(t!, r!, l!), t);
  }
});

it('las noticias de nuestra Cuenca siguen entrando', () => {
  for (const [t, r, l] of [
    ['Dos policías detenidos por asalto en Cuenca', 'La Policía Nacional informó.', 'https://cronicacuenca.com/x'],
    ['Camión se vuelca en el sector de Tahual, en Paute', '', 'https://www.facebook.com/x/posts/1'],
    ['Cierre en la vía Cuenca-Molleturo por deslizamientos', '', 'https://elmercurio.com.ec/x'],
    ['Migrante de Cuenca, Ecuador, recibe un premio en Madrid', '', 'https://elpais.com/x'],
    ['Cuenca, Azuay, entre los destinos más buscados', '', 'https://www.hosteltur.es/x'],
  ]) assert.ok(!isForeignCuencaSpainStory(t!, r!, l!), t);
});

it('una nota de Cuenca, España, tampoco sale en el resumen del día', () => {
  const nota = (n: number, title: string, sourceUrl = 'https://elmercurio.com.ec/x') =>
    ({ slug: `2026-12-23-nota-${n}`, title, summary: '', sourceUrl, publishedAt: `2026-12-23T1${n}:00:00.000Z`, keyPoints: [], category: 'actualidad', zone: 'Cuenca' }) as unknown as ArticleFrontmatter;
  const elegidas = selectTopDigestArticles(
    [nota(1, 'Cuenca prohíbe la pirotecnia'), nota(2, 'España: un choque en la N-3, en Minglanilla, deja un fallecido', 'https://periodicoclm.publico.es/region/cuenca/x.html'), nota(3, 'Dos policías detenidos en Cuenca'), nota(4, 'Cierre vial en la calle Bolívar')],
    '2026-12-23'
  );
  assert.equal(elegidas.length, 3);
  assert.ok(elegidas.every((a) => !a.title.startsWith('España')));
});
