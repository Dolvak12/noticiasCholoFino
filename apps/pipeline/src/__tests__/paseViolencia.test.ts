import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { evaluateEditorialGuard } from '../ai/guard.js';
import { leerJson, paraphraseArticle, RewrittenArticleSchema, type RewrittenArticle } from '../ai/paraphraser.js';
import type { LLMProvider } from '../ai/provider.js';
import { OFFICIAL_SOURCES } from '../config/sources.js';
import { cupoDelDia, nombraOtroLugarDelAustro, tienePase } from '../editorial/hechosDuros.js';
import { anotarRetenida, comoCorregir, revisarSuceso, sigueRetenida } from '../editorial/revisionAutomatica.js';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import { evaluateFacebookDailyCap, evaluateOutboxStaleness } from '../publish/outboxPolicy.js';
import { loadEditorialQueue, saveEditorialQueue } from '../store/editorialQueue.js';

const H = 3600_000;

describe('Pase total a los hechos violentos del Austro (decisión del dueño, 25 dic 2026)', () => {
  it('lo tienen los delitos, muertes, choques e incendios de aquí', () => {
    for (const title of [
      'Identifican a víctima de sicariato en Azogues',
      'Joven de 18 años fue asesinado a tiros dentro de un local en Azogues',
      'Cinco presuntos extorsionadores están detenidos en La Troncal',
      'Incendio causa daños materiales en un inmueble, en Cuenca',
      'Una persona falleció tras choque entre dos vehículos en la avenida Los Andes, en Cuenca',
      '2 policías en servicio activo roban una casa en Cuenca',
      'El Cuerpo de Bomberos de Girón informa que atendió un siniestro de tránsito',
    ]) assert.ok(tienePase({ title }), title);
    assert.ok(tienePase({ title: 'ATENCIÓN', summary: 'Dos personas resultaron heridas tras un siniestro de tránsito en la vía Cuenca-Girón.' }));
    assert.ok(tienePase({ title: 'Asalto a mano armada en un local del centro', zone: 'Cañar' }));
  });

  it('no lo tienen otras provincias, otros países, la Cuenca de España, las cuentas del año ni las vías cerradas', () => {
    for (const title of [
      'Balacera en Guayaquil deja dos muertos',
      'Ataque armado en Temazcal deja dos jóvenes muertos',
      'Un muerto y un herido en una colisión entre dos vehículos en la provincia de Cuenca',
      'Un muerto y un herido en un accidente de tráfico en Minglanilla (Cuenca)',
      'EMOV registra 1.752 aprehendidos por conducir en estado de embriaguez en Cuenca',
      'Cuenca prohíbe la pirotecnia en el Centro Histórico tras incendio en San Francisco',
      'Deslizamientos provocan cierre de la vía Cuenca – Molleturo – El Empalme',
      'Simulacro de incendio en el mercado 10 de Agosto de Cuenca',
      'Feria navideña en Cuenca',
    ]) assert.ok(!tienePase({ title }), title);
    assert.ok(nombraOtroLugarDelAustro('Identifican a víctima de sicariato en Azogues'));
    assert.ok(!nombraOtroLugarDelAustro('Accidente de tráfico en Minglanilla (Cuenca)'));
  });

  it('sale con el tope lleno y de madrugada, y no le quita el lugar a las demás notas', () => {
    const ahora = new Date('2026-12-21T08:00:00Z'); // 3:00 en Ecuador
    const n = (t: string, k: number) => ({ firstPublishedAt: '2026-12-21T07:00:00Z', normalizedTitle: `${t} ${k}` });
    const llenas = Array.from({ length: 17 }, (_, i) => n('Concejo de Cuenca sesiona', i));
    const base = { topeBase: 14, conRitmo: true, ahora, duro: true, urgente: true };
    assert.equal(cupoDelDia({ ...base, entradas: llenas }).permitido, false);
    assert.equal(cupoDelDia({ ...base, entradas: llenas, pase: true }).permitido, true);

    const tarde = new Date('2026-12-21T22:00:00Z');
    const sucesos = Array.from({ length: 20 }, (_, i) => n('Accidente en Cuenca deja un herido', i));
    const rutina = cupoDelDia({ ...base, ahora: tarde, duro: false, urgente: false, entradas: sucesos });
    assert.deepEqual([rutina.permitido, rutina.publicadas], [true, 0]);
  });

  it('Facebook no lo frena por tope ni por la medianoche, hasta 20 horas después', () => {
    assert.equal(
      evaluateFacebookDailyCap({ dispatchedToday: 8, fbMaxDaily: 8, breakingOverflowMax: 4, breakingOverflowEligible: true, overflowDispatchedToday: 9, pase: true }).allowed,
      true
    );
    // El incendio de Mollobamba: publicado a las 17:33, caducó a la medianoche sin llegar a Facebook.
    const createdAt = '2026-12-22T22:33:00.000Z';
    const incendio = { title: 'Incendio destruyó tres talleres y una vivienda en el sector Mollobamba de Cuenca', zone: 'Cuenca', createdAt };
    assert.equal(evaluateOutboxStaleness(incendio, Date.parse(createdAt) + 13 * H).stale, false);
    assert.equal(evaluateOutboxStaleness(incendio, Date.parse(createdAt) + 21 * H).stale, true);
    const rutina = { title: 'Obras preliminares para el intercambiador de Gapal', zone: 'Cuenca', createdAt };
    assert.equal(evaluateOutboxStaleness(rutina, Date.parse(createdAt) + 13 * H).stale, true);
  });

  it('en la cola de redacción va primero y no se borra al cambiar el día', () => {
    const raiz = mkdtempSync(resolve(tmpdir(), 'chf-pase-'));
    const ahora = Date.parse('2026-12-23T13:00:00Z');
    const item = (title: string, link: string): RawNewsItem =>
      ({ sourceId: 'x', sourceName: 'X', sourceType: 'verified-media', defaultCategory: 'actualidad', defaultZone: 'Cuenca', title, link, publishedAt: '2026-12-22T22:00:00Z', rawSummary: title, publisherLabel: 'X' }) as RawNewsItem;
    saveEditorialQueue(
      raiz,
      [
        { item: item('Feria navideña en Cuenca', 'https://x.ec/feria'), queuedAt: '2026-12-22T22:10:00Z', localScore: 9 },
        { item: item('Asalto armado deja un herido en Azogues', 'https://x.ec/asalto'), queuedAt: '2026-12-22T22:10:00Z', localScore: 2 },
      ],
      12,
      ahora
    );
    assert.deepEqual(loadEditorialQueue(raiz, 14, ahora).map((i) => i.link), ['https://x.ec/asalto']);
  });

  it('una nota retenida con pase tiene tres oportunidades; las demás esperan otra fuente', () => {
    const raiz = mkdtempSync(resolve(tmpdir(), 'chf-ret-'));
    const link = 'https://x.ec/crimen';
    anotarRetenida(raiz, link, 1, ['x']);
    assert.equal(sigueRetenida(raiz, link, 1), true);
    assert.equal(sigueRetenida(raiz, link, 1, true), false);
    anotarRetenida(raiz, link, 1, ['x']);
    anotarRetenida(raiz, link, 1, ['x']);
    assert.equal(sigueRetenida(raiz, link, 1, true), true);
    assert.equal(sigueRetenida(raiz, link, 2, true), false);
  });
});

describe('Un suceso no se pierde por la redacción', () => {
  const nota = (extra: Partial<RewrittenArticle> = {}): RewrittenArticle => ({
    title: 'Incendio en un inmueble de Cuenca deja daños materiales',
    summary: 'El Cuerpo de Bomberos atendió la emergencia la tarde del viernes en un inmueble de Cuenca.',
    keyPoints: ['El fuego afectó a un inmueble de Cuenca.', 'No se reportan personas heridas, según Bomberos.'],
    bodyParagraphs: [
      'El Cuerpo de Bomberos de Cuenca informó que atendió un incendio en un inmueble la tarde de este viernes. El fuego dejó daños materiales en la cubierta y en dos habitaciones del segundo piso.',
      'Según el reporte preliminar de los bomberos, no hay personas heridas. La causa del fuego sigue en investigación y las unidades terminaron el enfriamiento pasadas las cinco de la tarde en el sector.',
      'La Guardia Ciudadana indicó que el paso de vehículos quedó habilitado al terminar el trabajo.',
    ],
    category: 'actualidad',
    zone: 'Cuenca',
    badge: 'Cuenca',
    tags: ['Cuenca', 'Incendio'],
    fbCaption: 'Bomberos atendió un incendio en un inmueble de Cuenca. No hay personas heridas, según el reporte preliminar.',
    ...extra,
  });
  const raw = {
    sourceId: 'el-universo', sourceName: 'Diario El Universo', sourceType: 'verified-media', defaultCategory: 'actualidad', defaultZone: 'Ecuador',
    title: 'Incendio causa daños materiales en un inmueble, en Cuenca', link: 'https://www.eluniverso.com/noticias/incendio/', publishedAt: '2026-12-25T21:30:00Z',
    rawSummary: 'Bomberos de Cuenca atendió un incendio.', publisherLabel: 'El Universo',
  } as RawNewsItem;

  it('lee un JSON con texto alrededor, saltos sin escapar y comas de más', () => {
    assert.deepEqual(leerJson('Aquí va:\n```json\n{"a":"uno\ndos",}\n```'), { a: 'uno\ndos' });
    assert.deepEqual(leerJson('{"a":"x,}"}'), { a: 'x,}' });
    assert.throws(() => leerJson('{"a":"cortado'));
  });

  it('si la respuesta llega cortada o le falta el cuerpo, la pide otra vez y dice qué faltó', async () => {
    const respuestas = ['{"title":"Incendio en', JSON.stringify({ ...nota(), bodyParagraphs: [] }), JSON.stringify(nota())];
    const pedidos: string[] = [];
    const llm = { name: 'simulado', generateJson: async (m: Array<{ content: string }>) => (pedidos.push(m[1]!.content), respuestas.shift()!) } as unknown as LLMProvider;
    const r = await paraphraseArticle(raw, llm);
    assert.match(r.title, /Incendio en un inmueble/);
    assert.equal(pedidos.length, 3);
    assert.match(pedidos[1]!, /JSON llegó roto/);
    assert.match(pedidos[2]!, /bodyParagraphs/);
    const siempreMal = { name: 'simulado', generateJson: async () => 'nada' } as unknown as LLMProvider;
    await assert.rejects(paraphraseArticle(raw, siempreMal), SyntaxError);
  });

  it('una nota violenta corta pasa la compuerta; una de rutina igual de corta, no', () => {
    const corta = RewrittenArticleSchema.parse(nota());
    assert.equal(evaluateEditorialGuard(raw, corta).approved, true, evaluateEditorialGuard(raw, corta).reason);
    const rutina = nota({ title: 'Municipio de Cuenca presenta su agenda cultural de enero' });
    assert.match(evaluateEditorialGuard({ ...raw, title: rutina.title }, rutina).reason ?? '', /demasiado corto/);
  });

  it('el pase no quita la protección: con el nombre de un particular no sale y se pide rehacerla sin él', () => {
    const conNombre = nota({ title: 'Detienen a sospechoso de asalto en Cuenca', summary: 'La Policía detuvo a Juan Pérez, de 34 años, en el centro de Cuenca por un presunto asalto.' });
    const r = revisarSuceso(conNombre, raw, ['X']);
    assert.equal(r.aprobada, false);
    assert.match(comoCorregir(r.motivos).join(' '), /Quita de toda la nota/);
  });
});

describe('Más fuentes de Azuay y Cañar', () => {
  it('están activas y el vigía mira las que traen hora', () => {
    const vigia = readFileSync(new URL('../ingest/vigiaSucesos.ts', import.meta.url), 'utf8');
    for (const id of ['policia-noticias', 'noticias-del-canar', 'extra-azogues', 'extra-canar', 'troncal-stereo', 'radar-sucesos-azogues', 'radar-sucesos-troncal', 'radar-azogues', 'radar-cantones-azuay']) {
      const f = OFFICIAL_SOURCES.find((s) => s.id === id);
      assert.ok(f?.active, id);
      assert.ok(f.allowedHosts.includes(new URL(f.url).hostname), id);
    }
    for (const id of ['policia-noticias', 'noticias-del-canar', 'radar-sucesos-azogues', 'radar-sucesos-troncal']) assert.ok(vigia.includes(`'${id}'`), id);
    assert.equal(new Set(OFFICIAL_SOURCES.map((s) => s.id)).size, OFFICIAL_SOURCES.length);
  });
});
