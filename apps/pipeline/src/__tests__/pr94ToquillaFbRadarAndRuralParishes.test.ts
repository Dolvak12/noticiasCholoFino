import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, it } from 'node:test';
import {
  AZUAY_CANAR_STRICT_REGEX,
  CUENCA_STRONG_TERMS,
  NewsSourceSchema,
} from '@cholofino/shared';
import { OFFICIAL_SOURCES } from '../config/sources.js';
import {
  deobfuscateSocialCrimeText,
  isAustroViolenceBreakingStory,
  isStrictVideoOnlyCrimeStory,
} from '../ingest/enricher.js';
import {
  cleanSocialPostSummary,
  discoverBreakingAndCompetitorNewsViaTavily,
  inferSourceNameFromUrl,
  resolveFreshTavilyPublishedAt,
} from '../ingest/tavilyClient.js';
import { lookupOfflineEcuadorCoord } from '../media/osmMapGenerator.js';

describe('PR #94 · Toquilla Digital (FB), parroquias rurales (Quingeo) y censura en redes', () => {
  it('reconoce Quingeo y todas las parroquias rurales de Cuenca en política editorial y geocoder', () => {
    for (const parish of ['Quingeo', 'Santa Ana', 'Checa', 'Chiquintad', 'Octavio Cordero', 'Chaucha']) {
      assert.equal(AZUAY_CANAR_STRICT_REGEX.test(parish.toLowerCase()), true, `Falta ${parish} en AZUAY_CANAR_STRICT_REGEX`);
      CUENCA_STRONG_TERMS.lastIndex = 0;
      assert.equal(CUENCA_STRONG_TERMS.test(parish.toLowerCase()), true, `Falta ${parish} en CUENCA_STRONG_TERMS`);
    }

    const quingeo = lookupOfflineEcuadorCoord('Quingeo: moradores retienen a sospechoso en la parroquia rural de Quingeo');
    assert.ok(quingeo && Math.abs(quingeo.lat - -3.031) < 0.01);
    assert.ok(quingeo && quingeo.shortLabel.includes('Quingeo'));
  });

  it('decodifica censura leetspeak (rob4do/del!ncuentes) y clasifica linchamientos como crimen violento solo video', () => {
    const clean = deobfuscateSocialCrimeText('Vehículo rob4do por del!ncuentes 4rmados y apreh£ndido tras l!nchamiento');
    assert.ok(clean.includes('robado'));
    assert.ok(clean.includes('delincuentes'));
    assert.ok(clean.includes('armados'));
    assert.ok(clean.includes('aprehendido'));
    assert.ok(clean.includes('linchamiento'));

    assert.equal(
      isStrictVideoOnlyCrimeStory('Conato de linchamiento en la parroquia Quingeo tras presunto robo de vehículo'),
      true
    );
    assert.equal(
      isAustroViolenceBreakingStory(
        'Conato de linchamiento en la parroquia Quingeo tras presunto robo de vehículo',
        'Habitantes retuvieron a dos sospechosos en la zona rural de Cuenca.',
        'Cuenca'
      ),
      true
    );
    assert.equal(
      isStrictVideoOnlyCrimeStory('Moradores toman justicia por mano propia en Baños e incendian camión'),
      true
    );
    assert.equal(
      isStrictVideoOnlyCrimeStory('¡Máxima difusión! Vehículo KIA fue rob4do en Barrial Blanco, del!ncuentes 4rmados'),
      true
    );
  });

  it('inferSourceNameFromUrl y resolveFreshTavilyPublishedAt soportan posts de Toquilla Digital en Facebook', () => {
    assert.equal(
      inferSourceNameFromUrl('https://www.facebook.com/toquillaradio/posts/ejemplo/123'),
      'Toquilla Digital (Radar Social)'
    );

    const nowMs = Date.parse('2026-12-15T04:00:00Z');
    const freshFbContent = [
      '# Toquilla Digital on Facebook: "Operativo en Cuenca"',
      'Operativo policial y Guardia Ciudadana en Quingeo.',
      '- Author: Toquilla Digital',
      '- Posted: 2026-12-15T02:10:00+00:00',
      '# Comments',
      '- Usuario X: comentario cualquiera',
    ].join('\n');

    const freshIso = resolveFreshTavilyPublishedAt(
      'https://www.facebook.com/toquillaradio/posts/operativo/999',
      undefined,
      nowMs,
      freshFbContent
    );
    assert.equal(freshIso, '2026-12-15T02:10:00.000Z');

    const oldIso = resolveFreshTavilyPublishedAt(
      'https://www.facebook.com/toquillaradio/posts/viejo/111',
      undefined,
      nowMs,
      '- Posted: 2026-12-06T19:01:01+00:00'
    );
    assert.equal(oldIso, undefined);

    const summary = cleanSocialPostSummary(freshFbContent);
    assert.ok(summary.includes('Guardia Ciudadana en Quingeo'));
    assert.equal(summary.includes('comentario cualquiera'), false);
  });

  it('discoverBreakingAndCompetitorNewsViaTavily captura post fresco de Toquilla Digital en Facebook manteniendo 2 llamadas', async () => {
    const root = resolve(tmpdir(), `cholofino-pr94-${Date.now()}`);
    mkdirSync(root, { recursive: true });
    const origFetch = globalThis.fetch;
    const prevKey = process.env.TAVILY_API_KEY;
    const prevBudget = process.env.TAVILY_DAILY_CREDIT_BUDGET;
    process.env.TAVILY_API_KEY = 'tvly-test-key-123456';
    process.env.TAVILY_DAILY_CREDIT_BUDGET = '20';

    let calls = 0;
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      calls++;
      const payload = JSON.parse(String(init?.body || '{}')) as { include_domains?: string[] };
      const isSocial = (payload.include_domains || []).includes('facebook.com');
      if (isSocial) {
        return new Response(
          JSON.stringify({
            results: [
              {
                title: 'Toquilla Digital on Facebook: "🚨#CUENCA || Conato de linchamiento en Quingeo tras intento de robo"',
                url: 'https://www.facebook.com/toquillaradio/posts/conato-quingeo/1779999999',
                content:
                  '# Toquilla Digital on Facebook\nMoradores de la parroquia Quingeo en Cuenca retuvieron a un sospechoso tras presunto robo.\n- Author: Toquilla Digital\n- Posted: 2026-12-15T02:30:00+00:00\n# Comments\n- Pepe: comentario ajeno',
                score: 0.9,
              },
              {
                title: 'Grupo privado irrelevante',
                url: 'https://www.facebook.com/groups/vecinos/posts/123',
                content: 'En Cuenca - Posted: 2026-12-15T02:00:00+00:00',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const items = await discoverBreakingAndCompetitorNewsViaTavily(root, {
        now: new Date('2026-12-15T04:00:00.000Z'),
      });
      assert.equal(calls, 2);
      assert.equal(items.length, 1);
      assert.equal(items[0]?.sourceName, 'Toquilla Digital (Radar Social)');
      assert.equal(items[0]?.publisherLabel, 'Toquilla Digital (Radar Social)');
      assert.equal(items[0]?.imageUrl, undefined);
      assert.equal(items[0]?.rawSummary.includes('comentario ajeno'), false);
      assert.ok(items[0]?.title.includes('Quingeo'));
    } finally {
      globalThis.fetch = origFetch;
      if (prevKey === undefined) delete process.env.TAVILY_API_KEY;
      else process.env.TAVILY_API_KEY = prevKey;
      if (prevBudget === undefined) delete process.env.TAVILY_DAILY_CREDIT_BUDGET;
      else process.env.TAVILY_DAILY_CREDIT_BUDGET = prevBudget;
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('agrega bing-news-cuenca-parroquias-sucesos activo y válido en OFFICIAL_SOURCES', () => {
    const src = OFFICIAL_SOURCES.find((s) => s.id === 'bing-news-cuenca-parroquias-sucesos');
    assert.ok(src);
    assert.equal(src.active, true);
    assert.equal(NewsSourceSchema.safeParse(src).success, true);
    assert.ok(src.requiredRegex && src.requiredRegex.includes('quingeo'));
  });
});
