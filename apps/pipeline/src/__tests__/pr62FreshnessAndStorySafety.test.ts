import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  detectStaleEventDateInArticle,
  evaluateFreshnessIso,
  extractDateFromUrl,
  extractPublishedDateFromHtml,
  isArchiveOrPaginationUrl,
} from '../ingest/freshnessGuard.js';
import {
  discoverCuencaNewsViaTavily,
  resolveFreshTavilyPublishedAt,
  tavilySearchNews,
} from '../ingest/tavilyClient.js';
import { detectFeaturedPeople } from '../media/entityPortraitResolver.js';
import {
  countDispatchedFacebookTodayEc,
  countRegularDispatchedFacebookTodayEc,
  countStoriesPublishedTodayEc,
} from '../publish/outboxPolicy.js';

describe('PR #62 — Blindaje de vigencia diaria, retratos y zona segura de Stories', () => {
  it('bloquea URLs de paginación y archivo (/page/593, /pagina/12, ?paged=4, /archivo/) pero permite artículos normales', () => {
    assert.equal(isArchiveOrPaginationUrl('https://elmercurio.com.ec/cuenca/page/593'), true);
    assert.equal(isArchiveOrPaginationUrl('https://elmercurio.com.ec/cuenca/page/593/'), true);
    assert.equal(isArchiveOrPaginationUrl('https://ejemplo.ec/noticias/pagina/12'), true);
    assert.equal(isArchiveOrPaginationUrl('https://ejemplo.ec/noticias/?paged=4'), true);
    assert.equal(isArchiveOrPaginationUrl('https://ejemplo.ec/archivo/2025/'), true);
    assert.equal(
      isArchiveOrPaginationUrl(
        'https://elmercurio.com.ec/cuenca/2026/12/13/stiven-mendez-se-lleva-el-oro-en-sudamericano-de-atletismo/'
      ),
      false
    );
  });

  it('extrae fechas de URL y de metadatos HTML (article:published_time, JSON-LD datePublished y <time datetime>)', () => {
    assert.equal(
      extractDateFromUrl('https://elmercurio.com.ec/cuenca/2025/05/14/marisol-penaloza-reelecta/'),
      '2025-05-14T12:00:00.000Z'
    );
    assert.equal(
      extractDateFromUrl('https://ejemplo.ec/notas/2026-12-13-cierre-vial-cuenca'),
      '2026-12-13T12:00:00.000Z'
    );

    const htmlMeta =
      '<html><head><meta property="article:published_time" content="2025-05-14T21:10:00-05:00"></head></html>';
    assert.equal(extractPublishedDateFromHtml(htmlMeta), '2025-05-15T02:10:00.000Z');

    const htmlJsonLd =
      '<html><head><script type="application/ld+json">{"@type":"NewsArticle","dateModified":"2026-12-13T10:00:00Z","datePublished":"2025-05-14T18:00:00Z"}</script></head></html>';
    assert.equal(extractPublishedDateFromHtml(htmlJsonLd), '2025-05-14T18:00:00.000Z');

    const htmlTime =
      '<html><body><time class="entry-date" datetime="2026-12-13T09:15:00-05:00">13 dic 2026</time></body></html>';
    assert.equal(extractPublishedDateFromHtml(htmlTime), '2026-12-13T14:15:00.000Z');
  });

  it('evaluateFreshnessIso acepta noticias del mismo día o noche previa >=19:00 ECT (<=20h) y rechaza notas anteriores o >20h', () => {
    const nowMorningEc = Date.parse('2026-12-13T12:30:00.000Z'); // 07:30 ECT Dec 13

    // Hoy 06:00 ECT (11:00Z)
    assert.equal(evaluateFreshnessIso('2026-12-13T11:00:00.000Z', { nowMs: nowMorningEc }).fresh, true);

    // Anoche 20:30: vale en la madrugada; al amanecer ya es de ayer (decisión del dueño, 25 dic 2026).
    assert.equal(evaluateFreshnessIso('2026-12-13T01:30:00.000Z', { nowMs: Date.parse('2026-12-13T09:00:00.000Z') }).fresh, true);
    assert.equal(evaluateFreshnessIso('2026-12-13T01:30:00.000Z', { nowMs: nowMorningEc }).fresh, false);

    // Ayer 15:00 ECT (Dec 12 20:00Z -> <19:00 ECT día previo, aunque tenga 16.5h)
    const prevDayAfternoon = evaluateFreshnessIso('2026-12-12T20:00:00.000Z', { nowMs: nowMorningEc });
    assert.equal(prevDayAfternoon.fresh, false);
    assert.equal(prevDayAfternoon.reason, 'stale-previous-ecuador-day');

    // Hoy noche vs >20h atrás
    const nowLateEc = Date.parse('2026-12-14T03:00:00.000Z'); // 22:00 ECT Dec 13
    const over20h = evaluateFreshnessIso('2026-12-13T05:30:00.000Z', { nowMs: nowLateEc }); // 00:30 ECT Dec 13 (21.5h)
    assert.equal(over20h.fresh, false);
    assert.equal(over20h.reason, 'stale-age-hours');

    // Fecha ausente o inválida
    assert.equal(evaluateFreshnessIso(undefined, { nowMs: nowMorningEc }).fresh, false);
  });

  it('detectStaleEventDateInArticle rechaza la nota histórica de Marisol Peñaloza (14 de mayo de 2025) sin bloquear precedentes históricos legítimos', () => {
    const nowMs = Date.parse('2026-12-13T15:00:00.000Z'); // 10:00 ECT Dec 13

    const marisolFactBox = detectStaleEventDateInArticle(
      {
        title: 'Marisol Peñaloza es reelecta como vicealcaldesa de Cuenca en sesión del Concejo Cantonal',
        summary: 'El Concejo Cantonal de Cuenca reeligió a Marisol Peñaloza...',
        factBox: [
          { label: 'Entidad', value: 'Concejo Cantonal de Cuenca' },
          { label: 'Fecha de elección', value: '14 de mayo de 2025' },
        ],
        body: 'El Concejo Cantonal tomó la decisión este día.',
      },
      nowMs
    );
    assert.equal(marisolFactBox.stale, true);
    assert.equal(marisolFactBox.detectedDate, '2025-05-14');
    assert.equal(marisolFactBox.reason, 'stale-factbox-date');

    const marisolLeadCopy = detectStaleEventDateInArticle(
      {
        title: 'Marisol Peñaloza es reelecta como vicealcaldesa de Cuenca en sesión del Concejo Cantonal',
        summary: 'El Concejo Cantonal de Cuenca reeligió a Marisol Peñaloza.',
        factBox: [{ label: 'Entidad', value: 'Concejo Cantonal de Cuenca' }],
        body:
          'El Concejo Cantonal de Cuenca designó a Marisol Peñaloza nuevamente como vicealcaldesa. La decisión se oficializó durante una sesión extraordinaria desarrollada la tarde del 14 de mayo de 2025 en las instalaciones municipales.',
      },
      nowMs
    );
    assert.equal(marisolLeadCopy.stale, true);
    assert.equal(marisolLeadCopy.detectedDate, '2025-05-14');
    assert.equal(marisolLeadCopy.reason, 'stale-event-date-in-copy');

    const currentNewsWithPrecedent = detectStaleEventDateInArticle(
      {
        title: 'Debate constitucional y laboral por propuesta de aportes al IESS sobre los décimos',
        summary: 'Analistas cuestionan la propuesta presentada hoy ante la Asamblea Nacional.',
        factBox: [
          { label: 'Precedente legal', value: 'Sentencia 23-18-IN/19 del 18 de julio de 2019' },
        ],
        body:
          'Expertos laborales analizaron este domingo la propuesta tomando en cuenta la Sentencia 23-18-IN/19 de 2019 y la normativa vigente desde el 14 de mayo de 2025 sobre fondos previsionales.',
      },
      nowMs
    );
    assert.equal(currentNewsWithPrecedent.stale, false);
  });

  it('tavilyClient rechaza /cuenca/page/593 y resultados sin fecha publicada en lugar de inventar now.toISOString()', async () => {
    const now = new Date('2026-12-13T14:30:00.000Z');
    assert.equal(
      resolveFreshTavilyPublishedAt('https://elmercurio.com.ec/cuenca/page/593', '2026-12-13T14:00:00.000Z', now.getTime()),
      undefined
    );
    assert.equal(
      resolveFreshTavilyPublishedAt('https://elmercurio.com.ec/cuenca/nota-sin-fecha/', undefined, now.getTime()),
      undefined
    );

    const tmpRoot = join(tmpdir(), `cholofino-tavily-pr62-${Date.now()}`);
    mkdirSync(tmpRoot, { recursive: true });
    const origFetch = globalThis.fetch;
    const prevKey = process.env.TAVILY_API_KEY;
    const prevDisabled = process.env.TAVILY_DISABLED;
    process.env.TAVILY_API_KEY = 'tvly-test-key';
    delete process.env.TAVILY_DISABLED;

    try {
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            results: [
              {
                title: 'Archivo paginado Cuenca',
                url: 'https://elmercurio.com.ec/cuenca/page/593',
                content: 'Marisol Peñaloza vicealcaldesa de Cuenca en sesión del Concejo Cantonal.',
                score: 0.99,
              },
              {
                title: 'Concejo Cantonal de Cuenca sin fecha',
                url: 'https://elmercurio.com.ec/cuenca/sesion-concejo-sin-fecha/',
                content: 'Sesión del Concejo Cantonal de Cuenca sobre ordenanza.',
                score: 0.92,
              },
              {
                title: 'EMOV realiza operativo vial hoy en Cuenca',
                url: 'https://elmercurio.com.ec/cuenca/2026/12/13/emov-operativo-vial-hoy/',
                content: 'Agentes civiles ejecutaron controles en la avenida Ordóñez Lasso en Cuenca.',
                published_date: '2026-12-13T13:15:00.000Z',
                score: 0.95,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch;

      const searchHits = await tavilySearchNews(tmpRoot, { query: 'Cuenca noticias' });
      assert.equal(searchHits.some((h) => h.url.includes('/page/593')), false);

      const discovered = await discoverCuencaNewsViaTavily(tmpRoot, { ttlMs: 0, now });
      assert.equal(discovered.length, 1);
      assert.equal(discovered[0]?.link, 'https://elmercurio.com.ec/cuenca/2026/12/13/emov-operativo-vial-hoy/');
    } finally {
      globalThis.fetch = origFetch;
      if (prevKey === undefined) delete process.env.TAVILY_API_KEY;
      else process.env.TAVILY_API_KEY = prevKey;
      if (prevDisabled === undefined) delete process.env.TAVILY_DISABLED;
      else process.env.TAVILY_DISABLED = prevDisabled;
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('detectFeaturedPeople prioriza exclusivamente a la persona del titular y no cae en secundarios del resumen/etiquetas', () => {
    const people = detectFeaturedPeople(
      'Marisol Peñaloza es reelecta como vicealcaldesa de Cuenca en sesión del Concejo Cantonal',
      ['cristian zamora', 'concejo cantonal'],
      'El Concejo Cantonal de Cuenca reeligió a Marisol Peñaloza. El alcalde Cristian Zamora cumplió dos años al frente del cabildo.'
    );
    assert.deepEqual(people, ['Marisol Peñaloza']);
  });

  it('la plantilla Story mantiene padding superior >=240px y el ítem retractado no consume cuota de FB ni Stories', () => {
    const cardGenSrc = readFileSync(
      resolve(process.cwd(), 'src/media/cardGenerator.ts'),
      'utf-8'
    );
    const storyPadMatch = cardGenSrc.match(/padding:\s*'(\d+)px\s+58px\s+0'/);
    assert.ok(storyPadMatch, 'Debe existir padding superior en la cabecera de Story');
    assert.ok(
      Number.parseInt(storyPadMatch[1], 10) >= 240,
      `Padding superior Story demasiado pequeño: ${storyPadMatch[1]}px`
    );

    const nowMs = Date.parse('2026-12-13T16:00:00.000Z'); // 11:00 ECT Dec 13
    const outboxSample = [
      {
        slug: '2026-12-13-robo-barrial-blanco',
        status: 'done',
        mode: 'video',
        breakingOverflowEligible: true,
        videoOnly: true,
        createdAt: '2026-12-13T11:27:51.921Z',
        updatedAt: '2026-12-13T12:27:16.820Z',
        postId: '1540779625777323_1',
        storyId: '4201094973524861',
      },
      {
        slug: '2026-12-13-vias-azuay',
        status: 'done',
        mode: 'video',
        breakingOverflowEligible: false,
        createdAt: '2026-12-13T11:14:17.146Z',
        updatedAt: '2026-12-13T11:18:35.953Z',
        postId: '2145248826355570',
        storyId: '1183543597974803',
      },
      {
        slug: '2026-12-13-marisol-penaloza-es-reelecta-como-vicealcaldesa-de-cuenca-en-sesion-del-concej',
        status: 'failed',
        lastError: 'retracted-stale-2025-story',
        mode: 'photo',
        createdAt: '2026-12-13T14:30:28.977Z',
        updatedAt: '2026-12-13T14:34:36.831Z',
      },
    ];

    assert.equal(countRegularDispatchedFacebookTodayEc(outboxSample, nowMs), 1);
    assert.equal(countDispatchedFacebookTodayEc(outboxSample, nowMs), 2);
    assert.equal(countStoriesPublishedTodayEc(outboxSample, nowMs), 2);
  });
});
