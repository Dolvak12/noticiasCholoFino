import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { analyzeOutboxHealth } from '../checkHealth.js';
import { evaluateAdvertorialFilter } from '../editorial/advertorialFilter.js';
import type { OutboxReceipt } from '../publish/outbox.js';
import {
  CircuitBreaker,
  fetchWithRetry,
  retryWithBackoff,
} from '../utils/retryPolicy.js';
import { logPipelineEvent, redactSecrets } from '../utils/structuredLogger.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');

describe('Bloque 4 + Bloque 1 · Filtro anti-publirreportajes, retry/circuit-breaker, logs JSON y healthcheck', () => {
  it('rechaza publirreportajes comerciales como Sony ULT POWER SOUND aunque provengan de un medio confiable', () => {
    const sonyRes = evaluateAdvertorialFilter({
      title: 'Sony lanza en Ecuador su línea de altavoces ULT POWER SOUND para fiestas',
      summary:
        'La nueva familia de dispositivos de audio busca potenciar las reuniones de fin de año con 2150 W, Bluetooth, USB-C, puertos XLR, RCA y autonomía de 30 horas.',
      url: 'https://elnuevotiempo.com/sony-presenta-la-guia-definitiva-de-regalos-para-esta-navidad-tecnologia-para-crear-escuchar-y-celebrar/',
      sourceName: 'Diario El Nuevo Tiempo (Cuenca)',
    });
    assert.equal(sonyRes.rejected, true);
    assert.ok(sonyRes.score >= 0.7);
    assert.equal(sonyRes.hardNewsOverride, false);

    const promoUrlRes = evaluateAdvertorialFilter({
      title: 'Conoce la nueva colección urbana de invierno',
      summary: 'Modelos disponibles con 30% OFF y envío gratis. Comprar ahora.',
      url: 'https://ejemplo.ec/publirreportaje/coleccion-2026',
    });
    assert.equal(promoUrlRes.rejected, true);
  });

  it('protege noticias reales de Cuenca y notas duras que mencionan marcas comerciales (0 falsos positivos)', () => {
    const allowedCases = [
      {
        title: 'Robo en local de celulares Samsung en la avenida Remigio Crespo de Cuenca',
        summary: 'Policía investiga asalto armado registrado la madrugada de este viernes.',
      },
      {
        title: 'ARCSA retira lote de producto de marca reconocida en mercados de Azuay',
        summary: 'Alerta sanitaria prohíbe comercialización tras análisis de laboratorio.',
      },
      {
        title: 'SRI multa a concesionaria Chevrolet en Quito por inconsistencias tributarias',
        summary: 'Sanción administrativa supera los USD 40 mil según resolución oficial.',
      },
      {
        title: 'ETAPA inicia mantenimiento preventivo en la planta de Sústag en Cuenca',
        summary: 'Trabajos técnicos no suspenderán el servicio de agua potable.',
      },
      {
        title: 'Feria de emprendedores del Azuay abre inscripciones para diciembre en Cuenca',
        summary: 'Artesanos locales expondrán textiles y cerámica en el Centro Histórico.',
      },
    ];

    for (const c of allowedCases) {
      const res = evaluateAdvertorialFilter(c);
      assert.equal(res.rejected, false, `Falso positivo en: ${c.title} (${res.reasons.join(', ')})`);
    }
  });

  it('mantiene 0 falsos positivos sobre el corpus real publicado en content/news (excluyendo el caso Sony)', () => {
    const newsDir = resolve(REPO_ROOT, 'apps/web/src/content/news');
    const files = readdirSync(newsDir).filter(
      (f) =>
        f.endsWith('.md') &&
        !f.includes('sony-lanza-en-ecuador-su-linea-de-altavoces-ult-power-sound') &&
        !f.includes('2026-12-15-receta-de-brownie-navideno-ingredientes-y-preparacion-para-las-festividades') &&
        // Revisadas a mano el 29 dic 2026: son promoción de una empresa, no falsos positivos.
        !['ecuaceramica-alcanza-la-huella', 'grupo-consenso-premia-a-400', 'arca-continental-ecuador-recibe', 'plaza-santa-cecilia-abre'].some((s) => f.includes(s))
    );

    const falsePositives: string[] = [];
    for (const file of files) {
      const raw = readFileSync(resolve(newsDir, file), 'utf-8');
      const title = raw.match(/^title:\s*(.+)$/m)?.[1]?.replace(/^["']|["']$/g, '') || '';
      const summary = raw.match(/^summary:\s*(.+)$/m)?.[1]?.replace(/^["']|["']$/g, '') || '';
      const sourceUrl = raw.match(/^sourceUrl:\s*(.+)$/m)?.[1]?.trim() || '';
      const res = evaluateAdvertorialFilter({ title, summary, url: sourceUrl });
      if (res.rejected) {
        falsePositives.push(`${file} (score=${res.score}, reasons=${res.reasons.join(',')})`);
      }
    }

    assert.deepEqual(
      falsePositives,
      [],
      `Falsos positivos detectados en corpus real: ${falsePositives.join(' | ')}`
    );
  });

  it('reintenta fallos transitorios con backoff exponencial pero no reintenta errores HTTP 4xx', async () => {
    let attempts = 0;
    const sleeps: number[] = [];
    const result = await retryWithBackoff(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          throw new Error('ECONNRESET transient socket failure');
        }
        return 'ok-attempt-3';
      },
      {
        maxAttempts: 4,
        baseDelayMs: 50,
        maxDelayMs: 200,
        jitter: false,
        sleepFn: async (ms) => {
          sleeps.push(ms);
        },
      }
    );
    assert.equal(result, 'ok-attempt-3');
    assert.equal(attempts, 3);
    assert.deepEqual(sleeps, [50, 100]);

    const origFetch = globalThis.fetch;
    let httpCalls = 0;
    try {
      globalThis.fetch = (async () => {
        httpCalls += 1;
        return new Response(JSON.stringify({ error: { message: 'Bad request' } }), { status: 400 });
      }) as typeof fetch;

      const tmpLog = join(tmpdir(), `cholofino-log-400-${Date.now()}.jsonl`);
      const res = await fetchWithRetry(
        'https://graph.facebook.com/v22.0/123/photos?access_token=SECRET_XYZ',
        { method: 'POST' },
        { operation: 'test_400', maxAttempts: 4, logFilePath: tmpLog }
      );
      assert.equal(res.status, 400);
      assert.equal(httpCalls, 1);
      if (existsSync(tmpLog)) rmSync(tmpLog, { force: true });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('abre el CircuitBreaker tras 5 fallos consecutivos y bloquea el siguiente intento hasta reset/cooldown', async () => {
    const tmpDir = join(tmpdir(), `cholofino-cb-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });
    const logPath = resolve(tmpDir, 'cb.jsonl');
    const breaker = new CircuitBreaker({
      failureThreshold: 5,
      cooldownMs: 60_000,
      service: 'facebook',
      logFilePath: logPath,
    });

    try {
      for (let i = 0; i < 5; i += 1) {
        await assert.rejects(() =>
          retryWithBackoff(
            async () => {
              throw new Error('503 Service Unavailable');
            },
            { maxAttempts: 1, circuitBreaker: breaker }
          )
        );
      }

      assert.equal(breaker.getState(), 'OPEN');
      await assert.rejects(
        () =>
          retryWithBackoff(async () => 'never-runs', {
            maxAttempts: 2,
            circuitBreaker: breaker,
          }),
        (err: Error & { code?: string }) => err.code === 'CIRCUIT_OPEN'
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('escribe logs JSONL estructurados con campos obligatorios y redacción de secretos', () => {
    const tmpDir = join(tmpdir(), `cholofino-jlog-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });
    const logPath = resolve(tmpDir, 'events.jsonl');

    try {
      assert.equal(
        redactSecrets('https://graph.facebook.com/v22.0/me?access_token=EAAB12345&foo=1'),
        'https://graph.facebook.com/v22.0/me?access_token=***REDACTED***&foo=1'
      );

      const rec = logPipelineEvent(
        {
          event_type: 'publish',
          service: 'facebook',
          status_code: 200,
          duration_ms: 412,
          error_code: null,
          trace_id: 'fb-test-01',
          message: 'Bearer secretToken999 failed?access_token=EAAB999',
          details: { access_token: 'EAAB999', endpoint: '/photos?access_token=ABC' },
        },
        { logFilePath: logPath }
      );

      const line = readFileSync(logPath, 'utf-8').trim();
      const parsed = JSON.parse(line) as typeof rec;
      assert.ok(!line.includes('EAAB999'));
      assert.ok(!line.includes('secretToken999'));
      assert.ok(!line.includes('ABC'));
      assert.equal(parsed.event_type, 'publish');
      assert.equal(parsed.service, 'facebook');
      assert.equal(parsed.status_code, 200);
      assert.equal(parsed.duration_ms, 412);
      assert.equal(parsed.trace_id, 'fb-test-01');
      assert.ok(Date.parse(parsed.timestamp) > 0);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('detecta ítems atascados (>6h pendientes) y reporta estado sano o crítico en analyzeOutboxHealth', () => {
    const now = Date.parse('2026-12-12T22:00:00.000Z');
    const makeItem = (
      slug: string,
      status: OutboxReceipt['status'],
      hoursAgo: number
    ): OutboxReceipt => ({
      id: slug,
      slug,
      title: slug,
      articleUrl: `https://cholofino.com/noticias/${slug}/`,
      caption: slug,
      tags: [],
      categoryLabel: 'Actualidad',
      zone: 'Cuenca',
      fbCardPath: `/tmp/${slug}-fb.jpg`,
      storyCardPath: `/tmp/${slug}-story.jpg`,
      storyImageUrl: `https://cholofino.com/images/news/${slug}-story.jpg`,
      mode: 'photo',
      status,
      attempts: 1,
      createdAt: new Date(now - hoursAgo * 3600_000).toISOString(),
      updatedAt: new Date(now - hoursAgo * 3600_000).toISOString(),
    });

    const healthy = analyzeOutboxHealth(
      [makeItem('nota-1', 'done', 2), makeItem('nota-2', 'pending', 1.5)],
      now
    );
    assert.equal(healthy.status, 'ok');
    assert.equal(healthy.doneLast24h, 1);
    assert.equal(healthy.pendingCount, 1);
    assert.equal(healthy.stuckItems.length, 0);

    const critical = analyzeOutboxHealth(
      [
        makeItem('stuck-1', 'pending', 7),
        makeItem('stuck-2', 'posted_needs_comment', 9),
        makeItem('stuck-3', 'pending', 19),
      ],
      now
    );
    assert.equal(critical.status, 'critical');
    assert.equal(critical.stuckItems.length, 3);
    assert.equal(critical.oldestPendingHours, 19);
  });
});
