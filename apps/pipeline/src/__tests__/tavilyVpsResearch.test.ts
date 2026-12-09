import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { LLMProvider } from '../ai/provider.js';
import { enrichCluster } from '../ingest/enricher.js';
import {
  discoverBreakingAndCompetitorNewsViaTavily,
  discoverCuencaNewsViaTavily,
  tavilySearchNews,
} from '../ingest/tavilyClient.js';
import { StateStore, hashUrl } from '../store/stateStore.js';

function tmpRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `cholofino-tavily-${prefix}-`));
}

const dummyLlm: LLMProvider = {
  name: 'test-dummy',
  async generateJson() {
    return '{}';
  },
};

describe('Tavily 24/7 VPS · Investigación de bloques YouTube, Descubrimiento Cuenca y Cuota', () => {
  it('enriquece un bloque de YouTube en enrichCluster agregando hasta 2 fuentes Tavily antes de redactar', async () => {
    const root = tmpRoot('yt-ok');
    const origFetch = globalThis.fetch;
    const prevKey = process.env.TAVILY_API_KEY;
    const prevBudget = process.env.TAVILY_DAILY_CREDIT_BUDGET;
    const prevDisabled = process.env.TAVILY_DISABLED;

    process.env.TAVILY_API_KEY = 'tvly-test-key-123456';
    process.env.TAVILY_DAILY_CREDIT_BUDGET = '20';
    delete process.env.TAVILY_DISABLED;

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === 'https://api.tavily.com/search') {
        return new Response(
          JSON.stringify({
            results: [
              {
                title: 'Alcaldía entrega ayuda y maquinaria en Molleturo tras lluvias',
                url: 'https://www.cuenca.gob.ec/noticias/ayuda-molleturo-lluvias',
                content: 'Equipos municipales acudieron al recinto Estero Piedras en Molleturo para atender la emergencia vial.',
                score: 0.91,
                published_date: '2026-12-08T14:00:00.000Z',
              },
              {
                title: 'Transmisión YouTube repetida',
                url: 'https://www.youtube.com/watch?v=othervideo1',
                content: 'Molleturo maquinaria emergencia Estero Piedras.',
                score: 0.95,
              },
              {
                title: 'Emergencia vial en Molleturo recibe contingente municipal en Cuenca',
                url: 'https://elmercurio.com.ec/cuenca/2026/12/08/emergencia-molleturo-maquinaria/',
                content: 'La Prefectura y la Alcaldía coordinan limpieza de cauces y paso en Molleturo.',
                score: 0.87,
                published_date: '2026-12-08T14:15:00.000Z',
              },
              {
                title: 'Tercera fuente extra de Cuenca sobre Molleturo',
                url: 'https://www.codigocuenca.com/2026/12/08/molleturo-reporte-extra/',
                content: 'Autoridades reportaron trabajos de maquinaria en Estero Piedras, Molleturo.',
                score: 0.7,
              },
              {
                title: 'Resultado deportivo en Madrid sin relación',
                url: 'https://eluniverso.com/deportes/partido-europa',
                content: 'Crónica deportiva internacional sin relación con Azuay.',
                score: 0.2,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('bing.com') || url.includes('news.google.com')) {
        return new Response('<rss><channel></channel></rss>', { status: 200 });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    try {
      const enriched = await enrichCluster(
        {
          primary: {
            sourceId: 'yt-watch-unsion-tv',
            sourceName: 'Unsión TV Cuenca (YouTube)',
            sourceType: 'verified-media',
            defaultCategory: 'actualidad',
            defaultZone: 'Cuenca',
            title: 'Maquinaria municipal atiende emergencia en Molleturo tras lluvias',
            link: 'https://www.youtube.com/watch?v=abc12345678&t=120s',
            publishedAt: '2026-12-08T13:30:00.000Z',
            rawSummary: 'Transcripción del noticiero sobre maquinaria y ayuda enviada a Molleturo en Cuenca.',
            publisherLabel: 'Unsión TV',
          },
          related: [],
          allSourceNames: ['Unsión TV'],
        },
        dummyLlm,
        { repoRoot: root }
      );

      assert.equal(enriched.additionalSources.length, 2);
      assert.ok(enriched.combinedSummary.includes('FUENTE COMPLEMENTARIA (Alcaldía de Cuenca)'));
      assert.ok(enriched.combinedSummary.includes('FUENTE COMPLEMENTARIA (Diario El Mercurio (Cuenca))'));
      assert.equal(enriched.combinedSummary.includes('ATRIBUCIÓN OBLIGATORIA SIN CONFIRMACIÓN EXTERNA'), false);
    } finally {
      globalThis.fetch = origFetch;
      if (prevKey === undefined) delete process.env.TAVILY_API_KEY;
      else process.env.TAVILY_API_KEY = prevKey;
      if (prevBudget === undefined) delete process.env.TAVILY_DAILY_CREDIT_BUDGET;
      else process.env.TAVILY_DAILY_CREDIT_BUDGET = prevBudget;
      if (prevDisabled === undefined) delete process.env.TAVILY_DISABLED;
      else process.env.TAVILY_DISABLED = prevDisabled;
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('exige atribución explícita "según Unsión TV" cuando Tavily ni radar abierto confirman el bloque', async () => {
    const root = tmpRoot('yt-unconfirmed');
    const origFetch = globalThis.fetch;
    const prevKey = process.env.TAVILY_API_KEY;
    process.env.TAVILY_API_KEY = 'tvly-test-key-123456';

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === 'https://api.tavily.com/search') {
        return new Response(JSON.stringify({ results: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('<rss><channel></channel></rss>', { status: 200 });
    }) as typeof fetch;

    try {
      const enriched = await enrichCluster(
        {
          primary: {
            sourceId: 'yt-watch-unsion-tv',
            sourceName: 'Unsión TV Cuenca (YouTube)',
            sourceType: 'verified-media',
            defaultCategory: 'actualidad',
            defaultZone: 'Cuenca',
            title: 'Vecinos de Ricaurte reclaman arreglo urgente de tubería matriz',
            link: 'https://www.youtube.com/watch?v=unconfirmed1&t=45s',
            publishedAt: '2026-12-08T13:30:00.000Z',
            rawSummary: 'Habitantes de Ricaurte expusieron su malestar en entrevista televisiva.',
            publisherLabel: 'Unsión TV',
          },
          related: [],
          allSourceNames: ['Unsión TV'],
        },
        dummyLlm,
        { repoRoot: root }
      );

      assert.equal(enriched.additionalSources.length, 0);
      assert.ok(enriched.combinedSummary.includes('ATRIBUCIÓN OBLIGATORIA SIN CONFIRMACIÓN EXTERNA'));
      assert.ok(enriched.combinedSummary.includes('según Unsión TV'));
    } finally {
      globalThis.fetch = origFetch;
      if (prevKey === undefined) delete process.env.TAVILY_API_KEY;
      else process.env.TAVILY_API_KEY = prevKey;
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('descubre noticias de Cuenca con caché de 3h y las somete a store.isDuplicate(..., rawSummary)', async () => {
    const root = tmpRoot('discover');
    const origFetch = globalThis.fetch;
    const prevKey = process.env.TAVILY_API_KEY;
    process.env.TAVILY_API_KEY = 'tvly-test-key-123456';

    let searchCalls = 0;
    globalThis.fetch = (async () => {
      searchCalls++;
      return new Response(
        JSON.stringify({
          results: [
            {
              title: 'Cuenca ilumina su Centro Histórico con 5.000 faroles | Teleamazonas',
              url: 'https://www.teleamazonas.com/actualidad/noticias/ecuador/cuenca-faroles-135256',
              content: 'Cientos de personas acudieron a la Basílica de Santo Domingo en Cuenca por el Festival de Luces.',
              score: 0.9,
              published_date: '2026-12-08T14:04:00.000Z',
            },
            {
              title: 'En vivo | Unsion TV',
              url: 'https://unsion.tv/envivo',
              content: 'Transmisión en vivo desde Cuenca.',
              score: 0.85,
            },
            {
              title: 'Congestión vehicular en norte de Quito | Ecuavisa',
              url: 'https://www.ecuavisa.com/noticias/seguridad/trafico-norte-quito',
              content: 'Agentes regulan el tránsito en la avenida Galo Plaza Lasso en Quito.',
              score: 0.8,
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const now = new Date('2026-12-08T15:00:00.000Z');
      const first = await discoverCuencaNewsViaTavily(root, { now });
      assert.equal(searchCalls, 1);
      assert.equal(first.length, 1);
      assert.equal(first[0].sourceId, 'tavily-cuenca-radar');
      assert.equal(first[0].sourceName, 'Teleamazonas');

      const second = await discoverCuencaNewsViaTavily(root, { now: new Date(now.getTime() + 60_000) });
      assert.equal(searchCalls, 1, 'La segunda consulta dentro de 3h debe usar caché');
      assert.equal(second.length, 1);

      const store = new StateStore(root);
      store.recordPublished({
        urlHash: hashUrl('https://elmercurio.com.ec/cuenca/festival-luces-santo-domingo'),
        sourceUrl: 'https://elmercurio.com.ec/cuenca/festival-luces-santo-domingo',
        slug: '2026-12-08-festival-luces-cuenca',
        normalizedTitle: 'Festival de Luces en Cuenca con faroles en Santo Domingo',
        summary: 'Basílica de Santo Domingo en Cuenca reunió a cientos de fieles con 5.000 faroles.',
        publishedAt: '2026-12-08T13:00:00.000Z',
        firstPublishedAt: '2026-12-08T13:15:00.000Z',
      });
      const dup = store.isDuplicate(
        first[0].link,
        first[0].title,
        now,
        first[0].publishedAt,
        first[0].rawSummary
      );
      assert.equal(dup.duplicate, true);
    } finally {
      globalThis.fetch = origFetch;
      if (prevKey === undefined) delete process.env.TAVILY_API_KEY;
      else process.env.TAVILY_API_KEY = prevKey;
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('respeta el tope diario de créditos y hace fail-open ante HTTP 429', async () => {
    const root = tmpRoot('budget');
    const origFetch = globalThis.fetch;
    const prevKey = process.env.TAVILY_API_KEY;
    const prevBudget = process.env.TAVILY_DAILY_CREDIT_BUDGET;
    process.env.TAVILY_API_KEY = 'tvly-test-key-123456';
    process.env.TAVILY_DAILY_CREDIT_BUDGET = '2';

    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      if (calls === 2) {
        return new Response('Rate limited', { status: 429 });
      }
      return new Response(
        JSON.stringify({
          results: [
            {
              title: 'Nota de prueba Cuenca',
              url: 'https://elmercurio.com.ec/cuenca/nota-prueba',
              content: 'Contenido de prueba de Cuenca para presupuesto Tavily.',
              score: 0.8,
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const r1 = await tavilySearchNews(root, { query: 'Cuenca movilidad prueba 1' });
      assert.equal(r1.length, 1);
      const r2 = await tavilySearchNews(root, { query: 'Cuenca movilidad prueba 2' });
      assert.equal(r2.length, 0);
      const r3 = await tavilySearchNews(root, { query: 'Cuenca movilidad prueba 3' });
      assert.equal(r3.length, 0);
      assert.equal(calls, 2, 'Tras HTTP 429 / cuota agotada no debe llamar más a Tavily hoy');
    } finally {
      globalThis.fetch = origFetch;
      if (prevKey === undefined) delete process.env.TAVILY_API_KEY;
      else process.env.TAVILY_API_KEY = prevKey;
      if (prevBudget === undefined) delete process.env.TAVILY_DAILY_CREDIT_BUDGET;
      else process.env.TAVILY_DAILY_CREDIT_BUDGET = prevBudget;
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rastrea sucesos de última hora y competidores (@cuenca360ec) con caché de 2h sin robar media externa', async () => {
    const root = tmpRoot('breaking-comp');
    const origFetch = globalThis.fetch;
    const prevKey = process.env.TAVILY_API_KEY;
    const prevBudget = process.env.TAVILY_DAILY_CREDIT_BUDGET;
    process.env.TAVILY_API_KEY = 'tvly-test-key-123456';
    process.env.TAVILY_DAILY_CREDIT_BUDGET = '20';

    let calls = 0;
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      calls++;
      const payload = JSON.parse(String(init?.body || '{}')) as { include_domains?: string[] };
      const isTikTokQuery = (payload.include_domains || []).includes('tiktok.com');
      if (isTikTokQuery) {
        return new Response(
          JSON.stringify({
            results: [
              {
                title: 'Cuenca 360 on TikTok',
                url: 'https://www.tiktok.com/@cuenca360ec/video/771234567890',
                content:
                  '# Cuenca 360 on TikTok\nEMOV EP retiene a conductor en presunto estado etílico en operativo en Cuenca tras alerta al ECU 911.',
                score: 0.88,
                published_date: '2026-12-09T14:00:00.000Z',
              },
              {
                title: 'Receta viral sin relación',
                url: 'https://www.tiktok.com/@otrouser/video/999',
                content: 'Cómo preparar pastel en 5 minutos en Madrid.',
                score: 0.9,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          results: [
            {
              title: 'Policía frustra robo a mano armada en sector Feria Libre de Cuenca | Extra',
              url: 'https://www.extra.ec/noticia/actualidad/policia-frustra-robo-cuenca-123.html',
              content: 'Dos sospechosos fueron aprehendidos tras operativo policial en Cuenca.',
              score: 0.92,
              published_date: '2026-12-09T15:00:00.000Z',
            },
            {
              title: 'Robo reportado en sector norte de Quito',
              url: 'https://www.eluniverso.com/noticias/quito-robo-norte',
              content: 'Hecho ocurrido en la avenida Amazonas en Quito.',
              score: 0.7,
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const now = new Date('2026-12-09T16:00:00.000Z');
      const items = await discoverBreakingAndCompetitorNewsViaTavily(root, { now });
      assert.equal(calls, 2);
      assert.equal(items.length, 2);
      const breaking = items.find((i) => i.sourceId === 'tavily-breaking-radar');
      const social = items.find((i) => i.sourceId === 'tavily-competitor-social');
      assert.ok(breaking && social);
      assert.equal(breaking.sourceName, 'Diario Extra Ecuador');
      assert.equal(social.sourceName, 'Cuenca 360 (Radar Social)');
      assert.ok(social.title.includes('EMOV EP'), 'Debe extraer titular útil del contenido TikTok');
      assert.equal(social.imageUrl, undefined);

      const cached = await discoverBreakingAndCompetitorNewsViaTavily(root, {
        now: new Date(now.getTime() + 10 * 60_000),
      });
      assert.equal(calls, 2, 'La segunda consulta dentro de 2h debe usar caché');
      assert.equal(cached.length, 2);
    } finally {
      globalThis.fetch = origFetch;
      if (prevKey === undefined) delete process.env.TAVILY_API_KEY;
      else process.env.TAVILY_API_KEY = prevKey;
      if (prevBudget === undefined) delete process.env.TAVILY_DAILY_CREDIT_BUDGET;
      else process.env.TAVILY_DAILY_CREDIT_BUDGET = prevBudget;
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('contrasta pistas sociales (@cuenca360ec) con Tavily y exige "según Cuenca 360" si no hay confirmación', async () => {
    const root = tmpRoot('social-enrich');
    const origFetch = globalThis.fetch;
    const prevKey = process.env.TAVILY_API_KEY;
    process.env.TAVILY_API_KEY = 'tvly-test-key-123456';

    let confirmWithMedia = true;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === 'https://api.tavily.com/search') {
        return new Response(
          JSON.stringify({
            results: confirmWithMedia
              ? [
                  {
                    title: 'Otra publicación de TikTok que debe ignorarse',
                    url: 'https://www.tiktok.com/@otra/video/111',
                    content: 'Operativo EMOV en Cuenca presunto conductor.',
                    score: 0.99,
                  },
                  {
                    title: 'EMOV EP detiene a conductor en presunto estado etílico en Cuenca',
                    url: 'https://elmercurio.com.ec/cuenca/emov-conductor-operativo',
                    content: 'Agentes de la EMOV EP actuaron tras alerta del ECU 911 en Cuenca.',
                    score: 0.91,
                  },
                ]
              : [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('<rss><channel></channel></rss>', { status: 200 });
    }) as typeof fetch;

    try {
      const cluster = {
        primary: {
          sourceId: 'tavily-competitor-social',
          sourceName: 'Cuenca 360 (Radar Social)',
          sourceType: 'verified-media' as const,
          defaultCategory: 'actualidad' as const,
          defaultZone: 'Cuenca' as const,
          title: 'EMOV EP intercepta a conductor en presunto estado etílico tras alerta al ECU 911 en Cuenca',
          link: 'https://www.tiktok.com/@cuenca360ec/video/771234567890',
          publishedAt: '2026-12-09T15:00:00.000Z',
          rawSummary: 'Operativo vial de la EMOV EP en Cuenca alertado por el ECU 911.',
          publisherLabel: 'Cuenca 360 (Radar Social)',
        },
        related: [],
        allSourceNames: ['Cuenca 360 (Radar Social)'],
      };

      const verified = await enrichCluster(cluster, dummyLlm, { repoRoot: root });
      assert.equal(verified.additionalSources.length, 1);
      assert.equal(verified.additionalSources[0].name, 'Diario El Mercurio (Cuenca)');

      confirmWithMedia = false;
      const unconfirmed = await enrichCluster(cluster, dummyLlm, { repoRoot: root });
      assert.equal(unconfirmed.additionalSources.length, 0);
      assert.ok(unconfirmed.combinedSummary.includes('según Cuenca 360'));
    } finally {
      globalThis.fetch = origFetch;
      if (prevKey === undefined) delete process.env.TAVILY_API_KEY;
      else process.env.TAVILY_API_KEY = prevKey;
      rmSync(root, { recursive: true, force: true });
    }
  });
});
