import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { parse as parseYaml } from 'yaml';
import { isForeignCuencaSpainStory } from '@cholofino/shared';
import {
  distillBreakingSignal,
  extractNewLinesFromHtmlDiff,
} from '../ingest/signalDistiller.js';
import {
  discoverDistilledSidecarNews,
  DISTILLED_RSSHUB_ROUTES,
} from '../ingest/sidecarFeedRadar.js';
import {
  CUENCA_CHANGEDETECTION_WATCHES,
  seedChangedetectionWatches,
} from '../seedChangedetection.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #155 — Sidecars destilados (RSSHub + changedetection.io), señal CPU y filtro anti-España', () => {
  it('bloquea Cuenca (España) por texto y dominio sin bloquear Avenida España en Cuenca, Ecuador', () => {
    assert.equal(
      isForeignCuencaSpainStory(
        'Fallece a los 69 años Pilar Moya Paños, exconcejala del PP en El Provencio (Cuenca)',
        'El municipio lamenta la pérdida.',
        'https://www.abc.es/espana/castilla-la-mancha/cuenca/ejemplo-20261220.html'
      ),
      true
    );
    assert.equal(
      isForeignCuencaSpainStory(
        'Incendio forestal en la comarca de Cuenca',
        'Intervienen bomberos locales.',
        'https://www.vocesdecuenca.com/ejemplo'
      ),
      true
    );
    // Avenida España en Cuenca, Ecuador NO debe bloquearse nunca
    assert.equal(
      isForeignCuencaSpainStory(
        'Operativo de control vial en la Avenida España junto a la Terminal Terrestre de Cuenca',
        'Agentes de la EMOV EP mantienen desvío parcial en Cuenca, Ecuador.',
        'https://elmercurio.com.ec/cuenca/2026/12/20/avenida-espana/'
      ),
      false
    );
  });

  it('distillBreakingSignal destila crónica roja (incl. leetspeak) y descarta ruido, viejos y España', () => {
    const nowMs = Date.parse('2026-12-20T15:00:00.000Z');

    const p0 = distillBreakingSignal({
      title: 'Vehículo rob4do por sujetos 4rmados en la Feria Libre de Cuenca',
      summary: 'Policía ejecutó operativo y aprehendió a un sospechoso cerca del Arenal.',
      link: 'https://www.facebook.com/cronicacuenca/posts/999',
      publishedAt: '2026-12-20T14:00:00.000Z',
      origin: 'rsshub-social',
      nowMs,
    });
    assert.equal(p0.accepted, true);
    assert.equal(p0.tier, 'P0_CRIME_EMERGENCY');
    assert.ok(p0.score >= 85);

    const cookieNoise = distillBreakingSignal({
      title: 'Aceptar todas las cookies',
      summary: 'Política de privacidad',
      link: 'https://www.bomberos.gob.ec/',
      publishedAt: '2026-12-20T14:00:00.000Z',
      origin: 'changedetection',
      nowMs,
    });
    assert.equal(cookieNoise.accepted, false);
    assert.equal(cookieNoise.tier, 'DROP_NOISE');

    const spainNoise = distillBreakingSignal({
      title: 'Fallece a los 69 años exconcejala del PP en El Provencio (Cuenca)',
      summary: 'Notas de política municipal.',
      link: 'https://www.abc.es/espana/cuenca/nota.html',
      publishedAt: '2026-12-20T14:00:00.000Z',
      origin: 'rsshub-telegram',
      nowMs,
    });
    assert.equal(spainNoise.accepted, false);

    const stale = distillBreakingSignal({
      title: 'Operativo policial en Cuenca deja tres detenidos',
      summary: 'Diligencia en Monay.',
      link: 'https://www.facebook.com/cronicacuenca/posts/111',
      publishedAt: '2026-12-18T10:00:00.000Z',
      origin: 'rsshub-social',
      nowMs,
    });
    assert.equal(stale.accepted, false);
  });

  it('extractNewLinesFromHtmlDiff extrae únicamente líneas nuevas sin basura de menús ni contadores', () => {
    const prev = [
      'Inicio',
      'Política de privacidad',
      'Comunicado anterior sobre jornada de prevención en Cuenca',
      '12:30',
    ].join('\n');
    const latest = [
      'Inicio',
      'Política de privacidad',
      'Aceptar todas las cookies',
      'Bomberos Cuenca atiende incendio estructural en el sector de Totoracocha',
      'Equipos de rescate controlaron la emergencia sin heridos reportados',
      'Comunicado anterior sobre jornada de prevención en Cuenca',
      '14:05',
    ].join('\n');
    const added = extractNewLinesFromHtmlDiff(latest, prev);
    assert.deepEqual(added, [
      'Bomberos Cuenca atiende incendio estructural en el sector de Totoracocha',
      'Equipos de rescate controlaron la emergencia sin heridos reportados',
    ]);
  });

  it('discoverDistilledSidecarNews consume RSSHub y changedetection con caché y fail-open', async () => {
    const root = resolve(tmpdir(), `cholofino-pr155-${Date.now()}`);
    mkdirSync(root, { recursive: true });
    const origFetch = globalThis.fetch;
    const prevRs = process.env.RSSHUB_BASE_URL;
    const prevCd = process.env.CHANGEDETECTION_BASE_URL;
    const prevKey = process.env.CHANGEDETECTION_API_KEY;

    process.env.RSSHUB_BASE_URL = 'http://rsshub.local:1200';
    process.env.CHANGEDETECTION_BASE_URL = 'http://cd.local:5000';
    process.env.CHANGEDETECTION_API_KEY = 'secret-test-key';

    const nowMs = Date.parse('2026-12-20T15:00:00.000Z');
    const nowSec = Math.floor(nowMs / 1000);
    let fetchCalls = 0;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      fetchCalls++;
      const url = String(input);
      if (url.includes('/facebook/page/cronicacuenca')) {
        return new Response(
          `<?xml version="1.0"?><rss version="2.0"><channel><item><title>Operativo en el sector de la Feria Libre de Cuenca deja dos aprehendidos</title><link>https://www.facebook.com/cronicacuenca/posts/555</link><description>Policía reportó el procedimiento en Azuay.</description><pubDate>Sun, 20 Dec 2026 14:15:00 GMT</pubDate></item><item><title>Meme del domingo en Cuenca</title><link>https://www.facebook.com/cronicacuenca/posts/556</link><description>Saludos a todos.</description><pubDate>Sun, 20 Dec 2026 14:20:00 GMT</pubDate></item></channel></rss>`,
          { status: 200, headers: { 'content-type': 'application/xml' } }
        );
      }
      if (url.includes('rsshub.local:1200')) {
        // Simula rate limit 429 en el resto de rutas (fail-open)
        return new Response('rate limited', { status: 429 });
      }
      if (url === 'http://cd.local:5000/api/v1/watch') {
        assert.equal((init?.headers as Record<string, string>)?.['x-api-key'], 'secret-test-key');
        return new Response(
          JSON.stringify({
            'w-1': {
              url: 'https://www.bomberos.gob.ec/',
              title: 'Bomberos Voluntarios de Cuenca',
              last_changed: nowSec - 1800,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url === 'http://cd.local:5000/api/v1/watch/w-1/history') {
        return new Response(
          JSON.stringify({
            [String(nowSec - 7200)]: 'prev.txt',
            [String(nowSec - 1800)]: 'latest.txt',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.endsWith(`/history/${nowSec - 7200}`)) {
        return new Response('Menu principal del portal institucional\nInicio de noticias', { status: 200 });
      }
      if (url.endsWith(`/history/${nowSec - 1800}`)) {
        return new Response(
          'Menu principal del portal institucional\nBomberos controla incendio en bodega del Parque Industrial en Cuenca\nDos unidades acudieron al lugar sin heridos',
          { status: 200 }
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    try {
      const items = await discoverDistilledSidecarNews(root, { nowMs, ttlMs: 900_000 });
      assert.equal(items.length, 2, `Se esperaban 2 ítems destilados, llegaron ${items.length}`);
      const fbItem = items.find((i) => i.sourceId === 'rsshub-fb-cronicacuenca');
      const cdItem = items.find((i) => i.sourceId === 'changedetection-cuenca');
      assert.ok(fbItem && fbItem.imageUrl === undefined);
      assert.ok(cdItem && cdItem.title.includes('incendio'));

      // Segunda llamada debe responder desde caché sin hacer fetch
      const callsBefore = fetchCalls;
      const cached = await discoverDistilledSidecarNews(root, { nowMs: nowMs + 60_000, ttlMs: 900_000 });
      assert.equal(cached.length, 2);
      assert.equal(fetchCalls, callsBefore);
    } finally {
      globalThis.fetch = origFetch;
      if (prevRs === undefined) delete process.env.RSSHUB_BASE_URL;
      else process.env.RSSHUB_BASE_URL = prevRs;
      if (prevCd === undefined) delete process.env.CHANGEDETECTION_BASE_URL;
      else process.env.CHANGEDETECTION_BASE_URL = prevCd;
      if (prevKey === undefined) delete process.env.CHANGEDETECTION_API_KEY;
      else process.env.CHANGEDETECTION_API_KEY = prevKey;
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('seedChangedetectionWatches es idempotente y docker-compose.worker.yml permanece ligero sin puertos públicos', async () => {
    const origFetch = globalThis.fetch;
    const posted: string[] = [];
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      if ((init?.method || 'GET') === 'GET') {
        return new Response(
          JSON.stringify({
            existing: { url: 'https://www.bomberos.gob.ec' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      const body = JSON.parse(String(init?.body || '{}')) as { url: string };
      posted.push(body.url);
      return new Response(JSON.stringify({ uuid: 'new' }), { status: 201 });
    }) as typeof fetch;

    try {
      const res = await seedChangedetectionWatches('http://cd.local:5000', 'tok');
      assert.equal(res.skipped, 1);
      assert.equal(res.created, CUENCA_CHANGEDETECTION_WATCHES.length - 1);
      assert.equal(posted.includes('https://www.bomberos.gob.ec/'), false);
    } finally {
      globalThis.fetch = origFetch;
    }

    const compose = parseYaml(
      readFileSync(resolve(REPO_ROOT, 'docker-compose.worker.yml'), 'utf-8')
    ) as {
      services: Record<string, { mem_limit?: string; ports?: unknown; environment?: Record<string, string> }>;
    };
    assert.equal(compose.services.rsshub?.mem_limit, '384m');
    assert.equal(compose.services.rsshub?.ports, undefined);
    assert.equal(compose.services.rsshub?.environment?.CACHE_TYPE, 'memory');
    assert.equal(compose.services.changedetection?.mem_limit, '256m');
    assert.equal(compose.services.changedetection?.ports, undefined);
    assert.equal(compose.services.changedetection?.environment?.FETCH_BACKEND, 'html_requests');
    assert.ok(DISTILLED_RSSHUB_ROUTES.length >= 6);
  });
});
