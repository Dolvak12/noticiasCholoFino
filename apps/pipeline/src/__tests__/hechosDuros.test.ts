import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import type { NewsSource } from '@cholofino/shared';
import type { RewrittenArticle } from '../ai/paraphraser.js';
import type { LLMProvider } from '../ai/provider.js';
import { asegurarCoherencia } from '../editorial/coherencia.js';
import { cupoDelDia, esHechoDuro, nombreVisibleFuente } from '../editorial/hechosDuros.js';
import { isBreakingHighImpactCluster } from '../ingest/enricher.js';
import { parseHtmlArticleListing, tieneFechaDudosa, type RawNewsItem } from '../ingest/rssIngestor.js';
import { vigilarSucesos } from '../ingest/vigiaSucesos.js';

describe('hechos duros', () => {
  it('reconoce los sucesos del 21 y 22 de diciembre que no salieron', () => {
    for (const [t, r] of [
      ['Accidente de tránsito en la autopista Cuenca-Azogues deja dos heridos', ''],
      ['Camioneta choca con dos vehículos en la avenida 10 de Agosto', 'Ocurrió en Cuenca la tarde del 21 de diciembre.'],
      ['Confirman nueva muerte violenta dentro de la cárcel del Turi en Cuenca', ''],
      ['Un automóvil y un bus de transporte público chocaron en el centro de Cuenca', ''],
      ['Incendio consumió tres talleres y un local de lubricantes en Cuenca', ''],
      ['Volcamiento de un camión en Azogues deja un herido', ''],
    ]) assert.ok(esHechoDuro(t, r), t);
  });

  it('no confunde rutina, estadísticas, deporte ni otras provincias', () => {
    for (const t of [
      'Cuenca y Ecuador: resumen de la jornada informativa según reporte de Telerama',
      'Bomberos de Cuenca no enviará personal al litoral; prioriza Ponce Enríquez',
      'Cuenca: 48 muertes por accidentes de tránsito en lo que va de 2026',
      '¡Choque de campeones! Deportivo Cuenca recibe a Independiente',
      'Simulacro de incendio en el mercado 10 de Agosto de Cuenca',
      'Vía Ambato-Baños parcialmente habilitada por deslizamiento de tierra',
    ]) assert.ok(!esHechoDuro(t), t);
  });

  it('un accidente o un incendio reciente cuenta como urgente', () => {
    for (const title of ['Accidente de tránsito en Cuenca deja dos heridos', 'Incendio consumió tres talleres en Cuenca']) {
      const primary = { sourceId: 'x', sourceName: 'M', sourceType: 'verified-media', defaultCategory: 'actualidad', defaultZone: 'Cuenca', title, link: 'https://x.ec/a', publishedAt: new Date().toISOString(), rawSummary: title, publisherLabel: 'M' } as RawNewsItem;
      assert.ok(isBreakingHighImpactCluster({ primary, related: [], allSourceNames: ['M'] }), title);
    }
  });

  const ahora = new Date('2026-12-21T19:00:00Z'); // 14:00 en Ecuador
  const nota = (normalizedTitle: string) => ({ firstPublishedAt: '2026-12-21T12:00:00Z', normalizedTitle });
  const base = { topeBase: 14, conRitmo: true, ahora };

  it('la rutina marcada como urgente no gasta en la mañana los cupos de la tarde', () => {
    const blandas = Array.from({ length: 12 }, (_, i) => nota(`Concejo de Cuenca sesión ${i}`));
    assert.equal(cupoDelDia({ ...base, entradas: blandas, duro: false, urgente: true }).permitido, false);
    assert.equal(cupoDelDia({ ...base, entradas: blandas, duro: true, urgente: true }).permitido, true);
    const noche = new Date('2026-12-22T03:30:00Z');
    assert.equal(cupoDelDia({ ...base, ahora: noche, entradas: blandas, duro: false, urgente: true }).permitido, false);
    assert.equal(cupoDelDia({ ...base, ahora: noche, entradas: blandas.slice(1), duro: false, urgente: true }).permitido, true);
  });

  // Los hechos violentos ya no cuentan en el tope (decisión del dueño, 25 dic 2026): ver paseViolencia.test.ts.
  it('para los demás hechos duros, el tope del día sigue en 17 y de madrugada en 3', () => {
    const lleno = Array.from({ length: 17 }, (_, i) => nota(`Deslizamiento en la vía Cuenca-Molleturo ${i}`));
    assert.equal(cupoDelDia({ ...base, entradas: lleno, duro: true, urgente: true }).permitido, false);
    assert.equal(cupoDelDia({ ...base, entradas: lleno.slice(1), duro: true, urgente: true }).permitido, true);
    const madrugada = new Date('2026-12-21T08:00:00Z');
    const tres = lleno.slice(0, 3).map((n) => ({ ...n, firstPublishedAt: '2026-12-21T07:00:00Z' }));
    assert.equal(cupoDelDia({ ...base, ahora: madrugada, entradas: tres, duro: true, urgente: true }).permitido, false);
  });

  it('el vigía despierta al motor una sola vez por suceso nuevo', async () => {
    const raiz = mkdtempSync(resolve(tmpdir(), 'chf-'));
    const t = Date.parse('2026-12-21T20:00:00Z');
    const item = (title: string, link: string, publishedAt: string) => ({ title, link, publishedAt, rawSummary: 'En Cuenca.' }) as RawNewsItem;
    const leer = async (f: NewsSource) =>
      f.id === 'el-mercurio-cuenca'
        ? [
            item('Choque en la autopista Cuenca-Azogues deja heridos', 'https://m.ec/1', '2026-12-21T19:30:00Z'),
            item('Choque antiguo en Cuenca', 'https://m.ec/2', '2026-12-20T19:30:00Z'),
            item('Feria navideña en Cuenca', 'https://m.ec/3', '2026-12-21T19:30:00Z'),
          ]
        : [];
    const store = { isDuplicate: () => ({ duplicate: false }) } as unknown as Parameters<typeof vigilarSucesos>[1];
    const uno = await vigilarSucesos(raiz, store, { ahora: t, leer });
    assert.deepEqual(uno.map((n) => n.link), ['https://m.ec/1']);
    assert.ok(existsSync(resolve(raiz, 'apps/pipeline/out/wake-urgent')));
    assert.equal((await vigilarSucesos(raiz, store, { ahora: t + 60_000, leer })).length, 0);
    assert.equal((await vigilarSucesos(raiz, store, { ahora: t + 11 * 60_000, leer })).length, 0);
  });

  it('un listado sin fecha queda marcado para no pasar una noticia vieja por nueva', () => {
    const fuente = { id: 'p', name: 'P', url: 'https://p.ec/', sourceType: 'verified-media', defaultCategory: 'actualidad', defaultZone: 'Azuay', allowedHosts: ['p.ec'], maxItemsPerFetch: 5 } as unknown as NewsSource;
    const html = `<article><h2><a href="https://p.ec/sucesos/bus-azogues/">Dos muertos deja accidente de bus en Azogues</a></h2></article>
      <article><time datetime="2026-12-21T10:00:00Z"></time><h2><a href="https://p.ec/sucesos/choque-azogues/">Choque en Azogues deja tres personas heridas</a></h2></article>`;
    assert.deepEqual(parseHtmlArticleListing(html, 'https://p.ec/', fuente).map((n) => n.fechaSupuesta), [true, false]);
    const enCola = (extra: Partial<RawNewsItem>) => ({ sourceId: 'teleamazonas-carcel-turi', link: 'https://t.ec/presos-turi-1/', ...extra }) as RawNewsItem;
    const listados = new Set(['teleamazonas-carcel-turi']);
    assert.equal(tieneFechaDudosa(enCola({}), listados), true);
    assert.equal(tieneFechaDudosa(enCola({ fechaSupuesta: false }), listados), false);
    assert.equal(tieneFechaDudosa(enCola({ sourceId: 'wradio-cuenca' }), listados), false);
  });
});

describe('coherencia con lo publicado', () => {
  const borrador = {
    title: 'Operativos de control a dos ocupantes en moto arrancan en Cuenca',
    summary: 'La EMOV inició controles a motocicletas con dos personas.',
    keyPoints: ['Los controles empezaron el lunes.'],
    bodyParagraphs: ['La EMOV inició los operativos en Cuenca.', 'El acompañante debe usar casco homologado durante el viaje.'],
    fbCaption: 'Controles a motos.',
  } as unknown as RewrittenArticle;
  const previa = {
    slug: 'prohibicion-dos-ocupantes',
    fecha: '2026-12-20',
    title: 'Cuenca: rige la prohibición de dos ocupantes en motocicleta',
    summary: 'La norma limita el uso de motocicletas a una sola persona, con excepciones.',
    keyPoints: [],
  };
  const llm = (respuestas: unknown[]) => {
    let i = 0;
    return { name: 'simulado', generateJson: async () => JSON.stringify(respuestas[Math.min(i++, respuestas.length - 1)]) } as unknown as LLMProvider;
  };
  const choque = {
    borrador: 'El acompañante debe usar casco homologado durante el viaje.',
    publicado: 'La norma limita el uso de motocicletas a una sola persona',
    porque: 'Da por normal llevar acompañante.',
  };

  it('el caso de las motos: corrige el consejo y agrega la prohibición con enlace', async () => {
    const pedidos: string[] = [];
    const r = await asegurarCoherencia(borrador, [previa], llm([{ choques: [choque] }, { choques: [] }]), async (a, p) => {
      pedidos.push(...p);
      return { ...a, bodyParagraphs: [a.bodyParagraphs[0]!, 'Los agentes piden licencia y matrícula.'] };
    });
    assert.equal(r.publicable, true);
    assert.match(pedidos.join('\n'), /casco homologado[\s\S]*Falta decir la norma vigente/);
    assert.match(r.article.bodyParagraphs[1]!, /una sola persona.*\/noticias\/prohibicion-dos-ocupantes\//);
  });

  it('si la contradicción sigue, la nota no sale', async () => {
    const r = await asegurarCoherencia(borrador, [previa], llm([{ choques: [choque] }]), async (a) => a);
    assert.equal(r.publicable, false);
  });

  it('no retiene por un choque que el modelo inventó', async () => {
    const falso = { ...choque, publicado: 'Una frase que nunca publicamos en el diario' };
    const r = await asegurarCoherencia(borrador, [previa], llm([{ choques: [falso] }]), async () => null);
    assert.equal(r.publicable, true);
  });
});

describe('Señales de redes', () => {
  it('un "URGENTE" vacío cuenta como hecho duro por lo que dice el texto', () => {
    assert.equal(esHechoDuro('URGENTE | Cuenca', 'Accidente de tránsito en la autopista Cuenca-Azogues deja heridos.'), true);
    assert.equal(esHechoDuro('URGENTE | Cuenca', 'Mañana es el desfile del Pase del Niño.'), false);
    assert.equal(esHechoDuro('Concejo sesiona en Cuenca', 'Un accidente retrasó la sesión.'), false);
  });
  it('el lector ve el nombre de la página, no el de la herramienta', () => {
    assert.equal(nombreVisibleFuente('CrónicaCuenca (ScrapeAtlas) [P0_CRIME_EMERGENCY]'), 'CrónicaCuenca');
    assert.equal(nombreVisibleFuente('Azuay 24/7 (ScrapeAtlas)'), 'Azuay 24/7');
    assert.equal(nombreVisibleFuente('Unsión TV Cuenca'), 'Unsión TV Cuenca');
  });
  it('una fuente sin fecha comprobada no actualiza notas publicadas', () => {
    const src = readFileSync(new URL('../run.ts', import.meta.url), 'utf8');
    for (const llamada of ['atenderRepetida(raw.title', 'repetidaAlFinal = await atenderRepetida(']) {
      const i = src.indexOf(llamada);
      assert.ok(i > 0 && src.slice(i, i + 260).includes('tieneFechaDudosa(raw'), llamada);
    }
    // Sin fecha se sale antes de llegar a resolverRepetida, que es quien anexa.
    const guarda = src.indexOf('if (args.dryRun || sinFecha ||');
    assert.ok(guarda > 0 && guarda < src.indexOf('await resolverRepetida('));
  });
});
