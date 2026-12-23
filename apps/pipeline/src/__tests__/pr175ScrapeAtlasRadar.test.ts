import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import {
  discoverScrapeAtlasNews,
  extractScrapeAtlasEntries,
  resolveFetchTimeoutMs,
  SCRAPEATLAS_CUENCA_SOURCES,
  selectScrapeAtlasSweepSources,
  type ScrapeAtlasSource,
  type ScrapeAtlasStateFile,
} from '../ingest/scrapeAtlasRadar.js';
import { distillBreakingSignal } from '../ingest/signalDistiller.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const RUN_TS = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/run.ts'), 'utf8');

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('PR #175: sin SCRAPEATLAS_API_KEY devuelve [] con 0 llamadas fetch', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'cholofino-sa-'));
  const prevKey = process.env.SCRAPEATLAS_API_KEY;
  delete process.env.SCRAPEATLAS_API_KEY;
  let calls = 0;

  try {
    const items = await discoverScrapeAtlasNews(tempRoot, {
      fetchFn: async () => {
        calls += 1;
        return jsonResponse({});
      },
    });
    assert.deepEqual(items, []);
    assert.equal(calls, 0);
  } finally {
    if (prevKey !== undefined) process.env.SCRAPEATLAS_API_KEY = prevKey;
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('PR #175: extrae FB/TikTok, filtra ruido/España/antiguas y fuerza imageUrl undefined', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'cholofino-sa-'));
  // 2026-12-22 15:00 UTC = 10:00 America/Guayaquil (ventana diurna)
  const nowMs = Date.parse('2026-12-22T15:00:00.000Z');
  const freshIso = '2026-12-22T14:00:00.000Z';
  const freshUnixSec = Math.floor(Date.parse('2026-12-22T13:30:00.000Z') / 1000);
  const oldIso = '2026-12-19T10:00:00.000Z';

  try {
    // Validación directa del parser
    const fbEntries = extractScrapeAtlasEntries(
      {
        data: {
          posts: [
            {
              text: 'Accidente de tránsito en la av. Ordóñez Lasso en Cuenca deja dos heridos esta mañana.',
              permalink: 'https://www.facebook.com/cronicacuenca/posts/1001',
              createdAt: freshIso,
            },
          ],
        },
      },
      SCRAPEATLAS_CUENCA_SOURCES[0]
    );
    assert.equal(fbEntries.length, 1);
    assert.equal(fbEntries[0].link, 'https://www.facebook.com/cronicacuenca/posts/1001');

    const tiktokTestSource: ScrapeAtlasSource = {
      id: 'test-tt-cronicacuenca',
      platform: 'tiktok',
      sourceName: '@cronica_cuenca_ (Test)',
      handle: 'cronica_cuenca_',
    };
    const ttEntries = extractScrapeAtlasEntries(
      {
        data: {
          videos: [
            {
              id: '7451234567890',
              caption: 'Operativo policial y aprehendido por robo en el sector Feria Libre de Cuenca.',
              createTime: freshUnixSec,
            },
          ],
        },
      },
      tiktokTestSource
    );
    assert.equal(ttEntries.length, 1);
    assert.equal(ttEntries[0].link, 'https://www.tiktok.com/@cronica_cuenca_/video/7451234567890');
    assert.equal(ttEntries[0].publishedAt, new Date(freshUnixSec * 1000).toISOString());

    const callsSeen: Array<{ url: string; apiKey: string | null }> = [];
    const items = await discoverScrapeAtlasNews(tempRoot, {
      apiKey: 'sa_test_key',
      nowMs,
      sources: SCRAPEATLAS_CUENCA_SOURCES.filter((s) => !s.cadaDos),
      fetchFn: async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        callsSeen.push({ url, apiKey: headers.get('x-api-key') });

        if (url.includes('cronicacuenca')) {
          return jsonResponse({
            data: {
              posts: [
                {
                  message:
                    'Choque múltiple en la Av. Ordóñez Lasso, sector Sayausí en Cuenca: dos heridos y vía cerrada.',
                  postUrl: 'https://www.facebook.com/cronicacuenca/posts/2001',
                  image: 'https://scontent.fbcdn.net/fake-photo.jpg',
                  publishedAt: freshIso,
                },
                {
                  message:
                    'Incendio forestal en la provincia de Cuenca, España moviliza a bomberos de Castilla-La Mancha.',
                  postUrl: 'https://www.facebook.com/cronicacuenca/posts/2002',
                  publishedAt: freshIso,
                },
                {
                  message:
                    'Accidente de tránsito en Cuenca ocurrido hace varios días sin novedades recientes.',
                  postUrl: 'https://www.facebook.com/cronicacuenca/posts/2003',
                  publishedAt: oldIso,
                },
              ],
            },
          });
        }

        if (url.includes('troncallive')) {
          return jsonResponse({
            data: {
              posts: [
                {
                  message:
                    'Crónica roja en La Troncal, Cañar: con 5 impactos de bala acabaron con la vida de un ciudadano.',
                  url: 'https://www.facebook.com/troncallive/posts/99887766',
                  createdAt: freshUnixSec,
                  imageUrl: 'https://scontent.fbcdn.net/fake-crime-photo.jpg',
                },
                {
                  message: 'Feliz martes a todos, buenos días con café y buena música.',
                  url: 'https://www.facebook.com/troncallive/posts/11223344',
                  createdAt: freshUnixSec,
                },
              ],
            },
          });
        }

        return jsonResponse({ data: { posts: [] } });
      },
    });

    assert.equal(callsSeen.length, 3);
    assert.ok(callsSeen.every((c) => c.apiKey === 'sa_test_key'));
    assert.equal(items.length, 2);
    assert.ok(items.every((it) => it.imageUrl === undefined), 'No debe arrastrar imágenes de redes');
    assert.ok(items.some((it) => it.link.includes('cronicacuenca/posts/2001')));
    assert.ok(items.some((it) => it.link.includes('troncallive/posts/99887766')));
    assert.equal(
      items.find((it) => it.link.includes('troncallive/posts/99887766'))?.defaultZone,
      'Azuay'
    );
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('PR #175: respeta caché 45m, ventana diurna EC y tope diario SCRAPEATLAS_DAILY_MAX_CALLS', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'cholofino-sa-'));
  const dayNowMs = Date.parse('2026-12-22T15:00:00.000Z'); // 10:00 EC
  const nightNowMs = Date.parse('2026-12-22T06:00:00.000Z'); // 01:00 EC
  let fetchCalls = 0;

  try {
    // 1) Ventana nocturna -> 0 llamadas
    const nightItems = await discoverScrapeAtlasNews(tempRoot, {
      apiKey: 'sa_test_key',
      nowMs: nightNowMs,
      fetchFn: async () => {
        fetchCalls += 1;
        return jsonResponse({ posts: [] });
      },
    });
    assert.deepEqual(nightItems, []);
    assert.equal(fetchCalls, 0);

    // 2) Tope diario = 2 -> solo 2 de 3 fuentes se consultan
    const first = await discoverScrapeAtlasNews(tempRoot, {
      apiKey: 'sa_test_key',
      nowMs: dayNowMs,
      dailyMaxCalls: 2,
      fetchFn: async () => {
        fetchCalls += 1;
        return jsonResponse({
          posts: [
            {
              text: 'Deslizamiento en la vía Molleturo Cuenca cierra el tránsito vehicular hoy.',
              url: `https://www.facebook.com/cronicacuenca/posts/cap-${fetchCalls}`,
              createdAt: '2026-12-22T14:30:00.000Z',
            },
          ],
        });
      },
    });
    assert.equal(fetchCalls, 2);
    assert.equal(first.length, 2);

    // 3) Dentro de 45 min -> sirve caché con 0 llamadas extra
    const cached = await discoverScrapeAtlasNews(tempRoot, {
      apiKey: 'sa_test_key',
      nowMs: dayNowMs + 20 * 60 * 1000,
      dailyMaxCalls: 2,
      fetchFn: async () => {
        fetchCalls += 1;
        return jsonResponse({ posts: [] });
      },
    });
    assert.equal(fetchCalls, 2);
    assert.equal(cached.length, 2);

    // 4) Pasados 45 min con tope ya agotado -> 0 llamadas extra y fail-open []
    const afterTtl = await discoverScrapeAtlasNews(tempRoot, {
      apiKey: 'sa_test_key',
      nowMs: dayNowMs + 50 * 60 * 1000,
      dailyMaxCalls: 2,
      fetchFn: async () => {
        fetchCalls += 1;
        return jsonResponse({ posts: [] });
      },
    });
    assert.equal(fetchCalls, 2);
    assert.deepEqual(afterTtl, []);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('PR #175: HTTP 402 y 429 activan cooldown 60 min y fallan en abierto', async () => {
  for (const status of [402, 429]) {
    const tempRoot = mkdtempSync(join(tmpdir(), 'cholofino-sa-cd-'));
    const nowMs = Date.parse('2026-12-22T15:00:00.000Z');
    let calls = 0;

    try {
      const first = await discoverScrapeAtlasNews(tempRoot, {
        apiKey: 'sa_test_key',
        nowMs,
        fetchFn: async () => {
          calls += 1;
          return jsonResponse({ error: 'quota_or_rate' }, status);
        },
      });
      assert.deepEqual(first, []);
      assert.equal(calls, 1, `Debe cortar el lote tras HTTP ${status}`);

      const statePath = join(tempRoot, 'apps/pipeline/out/cache/scrapeatlas-state.json');
      assert.ok(existsSync(statePath));
      const state = JSON.parse(readFileSync(statePath, 'utf-8')) as ScrapeAtlasStateFile;
      assert.equal(state.cooldownUntilMs, nowMs + 60 * 60 * 1000);
      assert.equal(state.lastStatus, status);

      // 30 min después sigue en cooldown -> 0 llamadas
      const second = await discoverScrapeAtlasNews(tempRoot, {
        apiKey: 'sa_test_key',
        nowMs: nowMs + 30 * 60 * 1000,
        fetchFn: async () => {
          calls += 1;
          return jsonResponse({ posts: [] });
        },
      });
      assert.deepEqual(second, []);
      assert.equal(calls, 1);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }
});

test('PR #175: run.ts importa y llama discoverScrapeAtlasNews', () => {
  assert.match(RUN_TS, /import\s+\{\s*discoverScrapeAtlasNews\s*\}\s+from\s+'\.\/ingest\/scrapeAtlasRadar\.js';/);
  assert.match(RUN_TS, /discoverScrapeAtlasNews\(REPO_ROOT\)/);
  assert.match(RUN_TS, /\[Ingesta\] scrapeatlas:/);
});

test('PR #176: resolveFetchTimeoutMs usa 28000 ms por defecto y aplica clamp [5000, 60000]', () => {
  const prev = process.env.SCRAPEATLAS_FETCH_TIMEOUT_MS;
  delete process.env.SCRAPEATLAS_FETCH_TIMEOUT_MS;
  try {
    assert.equal(resolveFetchTimeoutMs(), 28000);
    assert.equal(resolveFetchTimeoutMs(1000), 5000);
    assert.equal(resolveFetchTimeoutMs(90000), 60000);
    process.env.SCRAPEATLAS_FETCH_TIMEOUT_MS = '32000';
    assert.equal(resolveFetchTimeoutMs(), 32000);
  } finally {
    if (prev !== undefined) process.env.SCRAPEATLAS_FETCH_TIMEOUT_MS = prev;
    else delete process.env.SCRAPEATLAS_FETCH_TIMEOUT_MS;
  }
});

test('PR #176: HTTP 503 reintenta 1 vez sin doble cobro de crédito', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'cholofino-sa-503-'));
  const nowMs = Date.parse('2026-12-22T15:00:00.000Z');
  let attempts = 0;

  try {
    const items = await discoverScrapeAtlasNews(tempRoot, {
      apiKey: 'sa_test_key',
      nowMs,
      retryDelayMs: 0,
      sources: [SCRAPEATLAS_CUENCA_SOURCES[0]],
      fetchFn: async () => {
        attempts += 1;
        if (attempts === 1) return jsonResponse({ error: 'upstream_busy' }, 503);
        return jsonResponse({
          data: {
            posts: [
              {
                text: 'Operativo policial y cierre vial en Av. Ordóñez Lasso en Cuenca tras choque.',
                url: 'https://www.facebook.com/cronicacuenca/posts/retry-ok',
                createdAt: '2026-12-22T14:20:00.000Z',
              },
            ],
          },
        });
      },
    });

    assert.equal(attempts, 2);
    assert.equal(items.length, 1);
    const statePath = join(tempRoot, 'apps/pipeline/out/cache/scrapeatlas-state.json');
    const state = JSON.parse(readFileSync(statePath, 'utf-8')) as ScrapeAtlasStateFile;
    assert.equal(state.callsToday, 1, 'HTTP 503 es gratis: solo debe contarse 1 crédito cobrado');
    assert.equal(state.timeoutsToday, 0);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('PR #176: timeout del cliente NO reintenta (evita doble cobro) e incrementa timeoutsToday', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'cholofino-sa-to-'));
  const nowMs = Date.parse('2026-12-22T15:00:00.000Z');
  let attempts = 0;

  try {
    const items = await discoverScrapeAtlasNews(tempRoot, {
      apiKey: 'sa_test_key',
      nowMs,
      retryDelayMs: 0,
      sources: [SCRAPEATLAS_CUENCA_SOURCES[0]],
      fetchFn: async () => {
        attempts += 1;
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      },
    });

    assert.equal(attempts, 1, 'Nunca debe reintentar tras timeout/aborto del cliente');
    assert.deepEqual(items, []);
    const statePath = join(tempRoot, 'apps/pipeline/out/cache/scrapeatlas-state.json');
    const state = JSON.parse(readFileSync(statePath, 'utf-8')) as ScrapeAtlasStateFile;
    assert.equal(state.timeoutsToday, 1);
    assert.equal(state.callsToday, 1, 'Conteo conservador ante resultado incierto');
    assert.ok(nowMs - state.lastFetchedAtMs > 0, 'Debe aplicar backoff corto de 15 min');
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('PR #176: canary-first ejecuta fuente 1 primero y paraleliza las restantes solo si responde ok', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'cholofino-sa-par-'));
  const nowMs = Date.parse('2026-12-22T15:00:00.000Z');
  let inFlight = 0;
  let maxInFlight = 0;
  const order: string[] = [];

  try {
    const items = await discoverScrapeAtlasNews(tempRoot, {
      apiKey: 'sa_test_key',
      nowMs,
      fetchFn: async (input) => {
        const url = String(input);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        const tag = url.includes('cronicacuenca')
          ? 'canary'
          : url.includes('Azuay24')
            ? 'azuay24'
            : 'rotating';
        order.push(`start:${tag}`);
        await new Promise((r) => setTimeout(r, tag === 'canary' ? 5 : 25));
        inFlight -= 1;
        return jsonResponse({ data: { posts: [] } });
      },
    });

    assert.deepEqual(items, []);
    assert.equal(order[0], 'start:canary');
    assert.equal(maxInFlight, 2, 'Las 2 fuentes restantes deben ejecutarse en paralelo tras el canary');
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('PR #177: Opción A rota 1 crédito entre 4 páginas de Azuay/Cañar sin pasar de 3 llamadas/barrido ni 12/día', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'cholofino-sa-rot-'));
  const startMs = Date.parse('2026-12-22T15:00:00.000Z'); // 10:00 EC
  const seenPerSweep: string[][] = [];
  let currentSweep: string[] = [];
  const sources = SCRAPEATLAS_CUENCA_SOURCES.filter((s) => !s.cadaDos);

  try {
    for (let i = 0; i < 4; i += 1) {
      currentSweep = [];
      await discoverScrapeAtlasNews(tempRoot, {
        apiKey: 'sa_test_key',
        sources,
        nowMs: startMs + i * 50 * 60 * 1000,
        dailyMaxCalls: 12,
        fetchFn: async (input) => {
          currentSweep.push(decodeURIComponent(String(input)));
          return jsonResponse({ data: { posts: [] } });
        },
      });
      seenPerSweep.push(currentSweep);
    }

    assert.equal(seenPerSweep.length, 4);
    assert.ok(seenPerSweep.every((sweep) => sweep.length === 3), 'Cada barrido debe usar exactamente 3 créditos');
    assert.ok(seenPerSweep[0].some((u) => u.includes('troncallive')));
    assert.ok(seenPerSweep[1].some((u) => u.includes('LavozdelAustro')));
    assert.ok(seenPerSweep[2].some((u) => u.includes('RedInformativaCuenca')));
    assert.ok(seenPerSweep[3].some((u) => u.includes('azoguesunido')));

    const statePath = join(tempRoot, 'apps/pipeline/out/cache/scrapeatlas-state.json');
    const state = JSON.parse(readFileSync(statePath, 'utf-8')) as ScrapeAtlasStateFile;
    assert.equal(state.callsToday, 12);
    assert.equal(state.rotationCursor, 0);

    const preview = selectScrapeAtlasSweepSources(sources, 2);
    assert.equal(preview.selected.length, 3);
    assert.equal(preview.selected[2].id, 'scrapeatlas-fb-redinformativacuenca');
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('PR #177: Cañar P0 de violencia pasa distillBreakingSignal y crimeFocusOnly bloquea ruido/servicios no violentos', async () => {
  const nowMs = Date.parse('2026-12-22T15:00:00.000Z');
  const freshIso = '2026-12-22T14:30:00.000Z';

  const canarViolence = distillBreakingSignal({
    title: 'Crónica roja en La Troncal, Cañar: hombre recibe 5 impactos de bala frente a farmacia',
    summary: 'La Policía Nacional acordonó el sitio tras una muerte violenta registrada este mediodía en La Troncal.',
    link: 'https://www.facebook.com/troncallive/posts/5001',
    publishedAt: freshIso,
    origin: 'rsshub-social',
    nowMs,
  });
  assert.equal(canarViolence.accepted, true);
  assert.equal(canarViolence.tier, 'P0_CRIME_EMERGENCY');

  const canarNonCrime = distillBreakingSignal({
    title: 'Corte de agua programado en Azogues y Biblián este viernes por mantenimiento',
    summary: 'EMAPAL informó sobre la suspensión del servicio en varios sectores del cantón Azogues.',
    link: 'https://www.facebook.com/azoguesunido/posts/5002',
    publishedAt: freshIso,
    origin: 'rsshub-social',
    nowMs,
  });
  assert.equal(canarNonCrime.accepted, false, 'Fuera de Azuay solo deben entrar emergencias/violencia P0 de Cañar');

  const tempRoot = mkdtempSync(join(tmpdir(), 'cholofino-sa-crime-'));
  try {
    const items = await discoverScrapeAtlasNews(tempRoot, {
      apiKey: 'sa_test_key',
      nowMs,
      sources: [SCRAPEATLAS_CUENCA_SOURCES[0]],
      fetchFn: async () =>
        jsonResponse({
          data: {
            posts: [
              {
                text: 'Corte de luz programado por Centrosur en sectores del centro de Cuenca hoy.',
                url: 'https://www.facebook.com/cronicacuenca/posts/noncrime',
                createdAt: freshIso,
              },
              {
                text: 'Ataque armado en el sector Monay en Cuenca deja un cuerpo sin vida; Dinased investiga.',
                url: 'https://www.facebook.com/cronicacuenca/posts/crime-p0',
                createdAt: freshIso,
              },
            ],
          },
        }),
    });
    assert.equal(items.length, 1);
    assert.equal(items[0].link, 'https://www.facebook.com/cronicacuenca/posts/crime-p0');
    assert.equal(items[0].imageUrl, undefined);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Especialistas EC se consulta un barrido sí y uno no, con los mismos 3 créditos por barrido', () => {
  const vistos: string[] = [];
  let cursor = 0;
  for (let i = 0; i < 8; i += 1) {
    const { selected, nextCursor } = selectScrapeAtlasSweepSources(SCRAPEATLAS_CUENCA_SOURCES, cursor);
    assert.equal(selected.length, 3);
    vistos.push(selected[2].id);
    cursor = nextCursor;
  }
  assert.equal(cursor, 0);
  assert.ok(vistos.every((id, i) => (id === 'scrapeatlas-fb-especialistasec') === (i % 2 === 0)));
  assert.equal(new Set(vistos).size, 5);
});
