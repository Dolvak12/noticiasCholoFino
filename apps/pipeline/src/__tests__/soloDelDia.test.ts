import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { cuentaAlgoDeOtroDia, diaEnEcuador } from '../ingest/freshnessGuard.js';
import { isStaleFromPreviousEcuadorDay } from '../publish/outboxPolicy.js';

const RAIZ = resolve(import.meta.dirname, '../../../..');
const HOY = Date.parse('2026-12-16T17:00:00Z');

describe('Solo lo del día', () => {
  it('una nota de hoy que cuenta un hecho de hace días no pasa', () => {
    assert.equal(cuentaAlgoDeOtroDia({ title: 'Prefectura cierra año con concierto', summary: 'Se realizó el sábado 12 de diciembre.' }, HOY), true);
    assert.equal(cuentaAlgoDeOtroDia({ title: 'Judocas rinden examen', factBox: [{ label: 'Fecha del evento', value: '5 de diciembre de 2026' }] }, HOY), true);
  });

  it('un antecedente, una calle con fecha o algo que viene no la descartan', () => {
    for (const summary of [
      'El juez aisló al menor por el crimen ocurrido el 10 de diciembre.',
      'Los buses ignoran las paradas de la avenida 24 de Mayo.',
      'La feria será el 20 de diciembre; la anterior se realizó el 12 de diciembre.',
      'El trámite abre el 4 de enero.',
      'El concierto del 12 de diciembre dejó una deuda que se anunció hoy.',
      'No hay fechas en esta nota.',
    ])
      assert.equal(cuentaAlgoDeOtroDia({ title: 'Nota', summary }, HOY), false, summary);
  });

  it('el día es el de Ecuador: a las 21:00 en Cuenca todavía es hoy', () => {
    assert.equal(diaEnEcuador('2026-12-26T02:00:00Z'), '2026-12-25');
    for (const f of ['run.ts', 'runTopic.ts', 'runReelUrl.ts', 'runYoutube.ts'])
      assert.doesNotMatch(readFileSync(join(RAIZ, 'apps/pipeline/src', f), 'utf-8'), /publishedAt\.slice\(0, 10\)/, f);
  });

  it('lo de anoche sale a Facebook en el desayuno y a las nueve ya no', () => {
    const anoche = '2026-12-16T02:30:00Z';
    assert.equal(isStaleFromPreviousEcuadorDay(anoche, Date.parse('2026-12-16T12:00:00Z')), false);
    assert.equal(isStaleFromPreviousEcuadorDay(anoche, Date.parse('2026-12-16T14:30:00Z')), true);
  });

  it('la portada, las secciones y los canales solo listan lo de aquí; cada nota conserva su enlace', () => {
    const paginas = join(RAIZ, 'apps/web/src/pages');
    for (const f of ['index.astro', '[categoria]/[...page].astro', 'cuenca-hoy/index.astro', 'rss.xml.ts', 'news-sitemap.xml.ts'])
      assert.doesNotMatch(readFileSync(join(paginas, f), 'utf-8'), /getCollection\('news'\)/, f);
    assert.match(readFileSync(join(paginas, 'noticias/[slug].astro'), 'utf-8'), /getStaticPaths[\s\S]{0,80}getCollection\('news'\)/);
    assert.ok(readdirSync(paginas).some((x) => statSync(join(paginas, x)).isDirectory()));
  });
});
