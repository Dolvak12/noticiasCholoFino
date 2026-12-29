import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import {
  loadYoutubeInbox,
  writeYoutubeInboxItems,
  type YoutubeInboxItem,
} from '../ingest/youtubeInbox.js';
import { resolveEffectiveFacebookGapMinutes } from '../publish/outboxPolicy.js';
import {
  filterAndPrioritizeYoutubeStories,
  type YoutubeStoryMeta,
} from '../runYoutubeWatch.js';

const REPO_ROOT = resolve(process.cwd(), '../..');

function makeRawItem(overrides: Partial<RawNewsItem>): RawNewsItem {
  return {
    sourceId: 'unsion-tv-yt',
    sourceName: 'Unsión TV',
    sourceType: 'verified-media',
    defaultCategory: 'actualidad',
    defaultZone: 'Cuenca',
    title: 'Nota local de prueba en Cuenca',
    link: 'https://www.youtube.com/watch?v=abc123def45&t=10s',
    publishedAt: new Date().toISOString(),
    rawSummary: 'Resumen informativo en Cuenca, Azuay.',
    publisherLabel: 'Unsión TV',
    ...overrides,
  };
}

describe('PR #63 — Inmediatez de noticias calientes, filtro YouTube Cuenca/Azuay/Austro y GitLab L2', () => {
  it('resolveEffectiveFacebookGapMinutes da 5 min a delitos violentos/videoOnly, 30 min a alertas del Austro y 90 min a rutina', () => {
    assert.equal(
      resolveEffectiveFacebookGapMinutes({
        minFbGapMinutes: 90,
        breakingMinGapMinutes: 30,
        violenceMinGapMinutes: 5,
        videoOnly: true,
        strictViolenceCrime: true,
      }),
      5
    );
    assert.equal(
      resolveEffectiveFacebookGapMinutes({
        minFbGapMinutes: 90,
        breakingMinGapMinutes: 30,
        violenceMinGapMinutes: 5,
        strictViolenceCrime: true,
      }),
      5
    );
    assert.equal(
      resolveEffectiveFacebookGapMinutes({
        minFbGapMinutes: 90,
        breakingMinGapMinutes: 30,
        breakingOverflowEligible: true,
      }),
      30
    );
    assert.equal(
      resolveEffectiveFacebookGapMinutes({
        minFbGapMinutes: 90,
        breakingMinGapMinutes: 30,
      }),
      90
    );
  });

  it('una destacada que no es suceso ya no sale a los 30 minutos: 60 en video y el ritmo normal en foto', () => {
    const base = { minFbGapMinutes: 120, breakingMinGapMinutes: 30, isBreaking: true };
    assert.equal(resolveEffectiveFacebookGapMinutes({ ...base, mode: 'video' }), 60);
    assert.equal(resolveEffectiveFacebookGapMinutes({ ...base, mode: 'photo' }), 120);
    // Los delitos y las alertas graves conservan su paso rápido, por decisión del dueño (25 dic 2026).
    assert.equal(resolveEffectiveFacebookGapMinutes({ ...base, breakingOverflowEligible: true, mode: 'photo' }), 30);
    assert.equal(resolveEffectiveFacebookGapMinutes({ ...base, videoOnly: true, mode: 'video' }), 5);
  });

  it('filterAndPrioritizeYoutubeStories filtra por Cuenca/Azuay/Austro, descarta otras ciudades y promueve urgentes primero', () => {
    const nowIso = new Date().toISOString();
    const candidates: YoutubeInboxItem[] = [
      {
        videoId: 'vid00000001',
        segmentIndex: 0,
        createdAt: nowIso,
        item: makeRawItem({
          title: 'Inauguran feria gastronómica en parque de la Madre en Cuenca',
          rawSummary: 'Artesanos y emprendedores de Cuenca participan este domingo.',
        }),
      },
      {
        videoId: 'vid00000001',
        segmentIndex: 1,
        createdAt: nowIso,
        item: makeRawItem({
          title: 'Municipio anuncia obras de bacheo en Guayaquil',
          rawSummary: 'La alcaldía porteña intervendrá avenidas en el norte de Guayaquil.',
          defaultZone: 'Ecuador',
        }),
      },
      {
        videoId: 'vid00000001',
        segmentIndex: 2,
        createdAt: nowIso,
        item: makeRawItem({
          title: 'Asalto a mano armada y persecución policial en el sector El Vecino de Cuenca',
          rawSummary: 'La Policía desplegó un operativo tras el robo en local comercial del Azuay.',
          defaultZone: 'Cuenca',
        }),
      },
    ];

    const meta = new Map<number, YoutubeStoryMeta>([
      [0, { region: 'cuenca', urgency: 'baja', places: ['Cuenca'], keywords: ['feria', 'cuenca'] }],
      [1, { region: 'otra_ciudad', urgency: 'baja', places: ['Guayaquil'], keywords: ['bacheo'] }],
      [2, { region: 'cuenca', urgency: 'alta', places: ['Cuenca', 'El Vecino'], keywords: ['asalto', 'robo'] }],
    ]);

    const filtered = filterAndPrioritizeYoutubeStories(candidates, meta);
    assert.equal(filtered.length, 2);
    assert.equal(filtered[0]?.segmentIndex, 2);
    assert.equal(filtered[0]?.urgent, true);
    assert.deepEqual(filtered[0]?.keywords, ['asalto', 'robo']);
    assert.equal(filtered[1]?.segmentIndex, 0);
    assert.equal(filtered[1]?.urgent, false);
  });

  it('writeYoutubeInboxItems genera wake-urgent y loadYoutubeInbox prioriza urgentes expirando >14h', () => {
    const tmpRoot = join(tmpdir(), `cholofino-yt-inbox-pr63-${Date.now()}`);
    mkdirSync(tmpRoot, { recursive: true });
    try {
      const nowMs = Date.parse('2026-12-13T16:00:00.000Z');
      const freshIso = new Date(nowMs - 30 * 60_000).toISOString();
      const staleIso = new Date(nowMs - 16 * 3600_000).toISOString();

      const written = writeYoutubeInboxItems(tmpRoot, [
        {
          videoId: 'vidA',
          segmentIndex: 0,
          createdAt: staleIso,
          urgent: false,
          item: makeRawItem({ title: 'Nota caducada >14h', link: 'https://www.youtube.com/watch?v=vidA&t=1s' }),
        },
        {
          videoId: 'vidB',
          segmentIndex: 0,
          createdAt: freshIso,
          urgent: false,
          item: makeRawItem({ title: 'Nota regular Cuenca', link: 'https://www.youtube.com/watch?v=vidB&t=5s' }),
        },
        {
          videoId: 'vidC',
          segmentIndex: 1,
          createdAt: new Date(nowMs - 45 * 60_000).toISOString(),
          urgent: true,
          item: makeRawItem({ title: 'Robo urgente en Totoracocha', link: 'https://www.youtube.com/watch?v=vidC&t=12s' }),
        },
      ]);

      assert.equal(written, 3);
      assert.equal(existsSync(join(tmpRoot, 'apps/pipeline/out/wake')), true);
      assert.equal(existsSync(join(tmpRoot, 'apps/pipeline/out/wake-urgent')), true);

      const loaded = loadYoutubeInbox(tmpRoot, nowMs);
      assert.equal(loaded.length, 2);
      assert.equal(loaded[0]?.title, 'Robo urgente en Totoracocha');
      assert.equal(loaded[1]?.title, 'Nota regular Cuenca');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('worker-loop.sh, yt-watch-loop.sh y .gitlab-ci.yml aplican despertar urgente, revisión 15m y prevención de videos huérfanos', () => {
    const workerLoop = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    assert.ok(workerLoop.includes('wake-urgent'));
    assert.ok(workerLoop.includes('npm run pipeline:flush-outbox'));
    assert.ok(workerLoop.includes('MIN_WAKE_SECONDS:-900'));

    const ytLoop = readFileSync(resolve(REPO_ROOT, 'scripts/yt-watch-loop.sh'), 'utf-8');
    assert.ok(ytLoop.includes('YT_WATCH_INTERVAL_SECONDS:-180'));

    const gitlabCi = readFileSync(resolve(REPO_ROOT, '.gitlab-ci.yml'), 'utf-8');
    assert.ok(gitlabCi.includes('chore(worker-l1):'));
    assert.ok(gitlabCi.includes('SKIP:worker-l1-active-'));
    assert.ok(gitlabCi.includes('R2_ACCOUNT_ID'));
  });
});
