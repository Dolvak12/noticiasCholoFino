import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { isSuppressedByActiveOutbox, truncateCleanSentence } from '@cholofino/shared';
import * as healthMonitorMod from '../../../../api/health-monitor.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

type HandlerFn = (req: unknown, res: unknown) => Promise<unknown>;

function resolveHandler(mod: unknown): HandlerFn {
  const raw = mod as { default?: HandlerFn | { default?: HandlerFn } };
  if (typeof raw.default === 'function') return raw.default;
  return (raw.default as { default: HandlerFn }).default;
}

const healthHandler = resolveHandler(healthMonitorMod);

describe('PR #16 · Backup Sync Parity & Duplicate Suppression', () => {
  it('exposes numeric rss.hoursSinceLatestPubDate on unauthenticated health-monitor while keeping secrets redacted', async () => {
    const origFetch = globalThis.fetch;
    const prevSecret = process.env.CRON_SECRET;
    process.env.CRON_SECRET = 'super_secret_pr16_test';

    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toUTCString();
    const sampleRss = `<?xml version="1.0" encoding="UTF-8"?><rss><channel><item><title>Nota</title><pubDate>${twoHoursAgo}</pubDate></item></channel></rss>`;

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/rss.xml')) {
        return new Response(sampleRss, { status: 200 });
      }
      return new Response(JSON.stringify({ assets: [] }), { status: 200 });
    }) as typeof fetch;

    let status = 0;
    let body: Record<string, unknown> = {};
    const res = {
      status(code: number) {
        status = code;
        return this;
      },
      json(payload: unknown) {
        body = payload as Record<string, unknown>;
        return this;
      },
    };

    try {
      await healthHandler({ method: 'GET', headers: {} }, res);
      assert.equal(status, 200);
      const rss = body.rss as Record<string, unknown>;
      assert.equal(typeof rss.hoursSinceLatestPubDate, 'number');
      assert.ok((rss.hoursSinceLatestPubDate as number) >= 1.9 && (rss.hoursSinceLatestPubDate as number) <= 2.2);
      assert.equal(body.envReady, undefined);
      assert.equal(body.outbox, undefined);
      assert.equal(body.recentFailures, undefined);
      assert.equal(body.schedules, undefined);
      assert.equal(body.hierarchy, undefined);
      assert.equal(body.videos, undefined);
    } finally {
      globalThis.fetch = origFetch;
      if (prevSecret === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prevSecret;
    }
  });

  it('suppresses done, in-flight, active pending (3h post / 6h video), and manual duplicates while allowing stale pending', () => {
    const now = Date.parse('2026-12-06T20:00:00Z');
    const outbox = [
      { slug: 'done-slug', status: 'done', createdAt: '2026-12-06T19:00:00Z' },
      { slug: 'story-slug', status: 'posted_needs_story', createdAt: '2026-12-06T19:50:00Z' },
      { slug: 'comment-slug', status: 'posted_needs_comment', createdAt: '2026-12-06T19:55:00Z' },
      { slug: 'fresh-pending-slug', status: 'pending', mode: 'carousel', createdAt: '2026-12-06T18:00:00Z' },
      { slug: 'stale-pending-slug', status: 'pending', mode: 'carousel', createdAt: '2026-12-06T16:30:00Z' },
      { slug: 'active-video-pending-slug', status: 'pending', mode: 'video', createdAt: '2026-12-06T16:00:00Z' },
      { slug: 'stale-video-pending-slug', status: 'pending', mode: 'video', createdAt: '2026-12-06T13:00:00Z' },
      { slug: 'dup-failed-slug', status: 'failed', lastError: 'duplicate-manual', createdAt: '2026-12-06T19:50:00Z' },
      { slug: 'failed-slug', status: 'failed', lastError: 'post-not-published', createdAt: '2026-12-06T19:50:00Z' },
    ];

    assert.equal(isSuppressedByActiveOutbox('done-slug', outbox, now), true);
    assert.equal(isSuppressedByActiveOutbox('story-slug', outbox, now), true);
    assert.equal(isSuppressedByActiveOutbox('comment-slug', outbox, now), true);
    assert.equal(isSuppressedByActiveOutbox('fresh-pending-slug', outbox, now), true);
    assert.equal(isSuppressedByActiveOutbox('stale-pending-slug', outbox, now), false);
    assert.equal(isSuppressedByActiveOutbox('active-video-pending-slug', outbox, now), true);
    assert.equal(isSuppressedByActiveOutbox('stale-video-pending-slug', outbox, now), false);
    assert.equal(isSuppressedByActiveOutbox('dup-failed-slug', outbox, now), true);
    assert.equal(isSuppressedByActiveOutbox('failed-slug', outbox, now), false);
    assert.equal(isSuppressedByActiveOutbox('unknown-slug', outbox, now), false);
  });

  it('truncates RSS descriptions cleanly at sentence or word boundaries without mid-word cuts', () => {
    const sample =
      'Cierre total en el kilómetro 96 de la vía Cuenca-Molleturo-Naranjal. Tres corredores mantienen restricciones parciales por mantenimiento. Seis rutas del Austro siguen habilitadas para el tránsito vehicular interprovincial durante el feriado.';
    const sentenceTrimmed = truncateCleanSentence(sample, 145);
    assert.ok(sentenceTrimmed.length <= 145);
    assert.equal(
      sentenceTrimmed,
      'Cierre total en el kilómetro 96 de la vía Cuenca-Molleturo-Naranjal. Tres corredores mantienen restricciones parciales por mantenimiento.'
    );

    const cutBeforeWord = truncateCleanSentence(sample, 130);
    assert.ok(cutBeforeWord.length <= 130);
    assert.equal(
      cutBeforeWord,
      'Cierre total en el kilómetro 96 de la vía Cuenca-Molleturo-Naranjal. Tres corredores mantienen restricciones parciales por'
    );

    const longWordGap = 'Primera oración corta. ' + 'palabra '.repeat(30);
    const wordTrimmed = truncateCleanSentence(longWordGap, 80);
    assert.ok(wordTrimmed.length <= 80);
    assert.ok(!wordTrimmed.endsWith('palabr'));
  });

  it('keeps GitLab CI and Windows L4 backups synced with Oracle L1 parity and strict failover checks', () => {
    const gitlabCi = readFileSync(resolve(REPO_ROOT, '.gitlab-ci.yml'), 'utf-8');
    assert.ok(gitlabCi.includes('FETCH_HEAD'));
    assert.ok(gitlabCi.includes('DEFER_SOCIAL_PUBLISH=true'));
    assert.ok(gitlabCi.includes('pipeline:flush-outbox'));
    assert.ok(gitlabCi.includes('/rss.xml'));
    assert.equal(gitlabCi.includes('isDigestHour'), false);

    const winScript = readFileSync(resolve(REPO_ROOT, 'scripts/auto-newsroom.ps1'), 'utf-8');
    assert.ok(winScript.includes('$null -ne $hm.rss.hoursSinceLatestPubDate'));
    assert.ok(winScript.includes('$hrs -lt 6.0'));
    assert.ok(winScript.includes('/rss.xml'));
    assert.ok(winScript.includes('git add apps/web/src/content/news data/outbox.json'));

    const ghWorkflow = readFileSync(resolve(REPO_ROOT, '.github/workflows/auto-publish.yml'), 'utf-8');
    assert.ok(ghWorkflow.includes('hrs >= 5.0'));
    assert.ok(ghWorkflow.includes('/rss.xml'));
    assert.ok(ghWorkflow.includes('DEFER_SOCIAL_PUBLISH=true'));
    assert.ok(ghWorkflow.includes('pipeline:flush-outbox'));
    assert.ok(ghWorkflow.includes('data/outbox.json'));

    const cronNews = readFileSync(resolve(REPO_ROOT, 'api/cron-news.ts'), 'utf-8');
    assert.ok(cronNews.includes("MIN_PUBLISH_INTERVAL_MINUTES || '330'"));
    assert.ok(cronNews.includes('worker-l1|gitlab-ci-l2|github-actions-l2|cron|news'));
  });
});
