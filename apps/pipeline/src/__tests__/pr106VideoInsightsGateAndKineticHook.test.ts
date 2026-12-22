import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { renderNewsReelEditorialLite } from '../media/editorialLiteRenderer.js';
import {
  buildKineticOpeningHook,
  buildNewsReelProps,
  type RemotionNewsReelProps,
} from '../media/remotionBridge.js';
import { loadFonts } from '../media/videoGenerator.js';
import { evaluateVideoRenderFeasibility } from '../publish/outboxPolicy.js';
import {
  fetchFacebookReelsInsights,
  parseMetaVideoInsightsPayload,
  sampleRetentionGraph,
  summarizeVideoInsights,
  type ReelInsightRecord,
} from '../publish/videoInsights.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');

describe('PR #106 · #1 Meta Reels Insights, #2 Pre-gate de render y #3 Hook cinético 0-1,5s', () => {
  it('#1 · sampleRetentionGraph y parseMetaVideoInsightsPayload normalizan curvas reales de Meta Graph v22.0', () => {
    const graph: Record<string, number> = {};
    for (let i = 0; i <= 32; i++) {
      graph[String(i)] = i <= 3 ? 1.0 : i <= 10 ? 0.55 : i <= 20 ? 0.25 : 0.08;
    }

    const sampled = sampleRetentionGraph(graph, 32);
    assert.equal(sampled.retentionAt3sPct, 100);
    assert.equal(sampled.retentionAt10sPct, 55);
    assert.equal(sampled.retentionAt50Pct, 25);
    assert.equal(sampled.retentionAt90Pct, 8);
    assert.equal(sampled.bucketCount, 33);

    const shortSample = sampleRetentionGraph({ '0': 1, '1': 0.8 }, 6);
    assert.equal(shortSample.retentionAt3sPct, 80);
    assert.equal(shortSample.retentionAt10sPct, null);

    const parsed = parseMetaVideoInsightsPayload(
      [
        { name: 'blue_reels_play_count', values: [{ value: 247 }] },
        { name: 'fb_reels_total_plays', values: [{ value: 268 }] },
        { name: 'fb_reels_replay_count', values: [{ value: 21 }] },
        { name: 'post_video_avg_time_watched', values: [{ value: 3763 }] },
        { name: 'post_video_view_time', values: [{ value: 929580 }] },
        { name: 'post_video_retention_graph', values: [{ value: graph }] },
        { name: 'post_video_social_actions', values: [{ value: { COMMENT: 2, SHARE: 4 } }] },
        { name: 'post_video_likes_by_reaction_type', values: [{ value: { LIKE: 12, LOVE: 3 } }] },
        { name: 'post_video_followers', values: [{ value: 2 }] },
      ],
      32
    );

    assert.equal(parsed.initialPlays, 247);
    assert.equal(parsed.totalPlays, 268);
    assert.equal(parsed.replays, 21);
    assert.equal(parsed.avgWatchSec, 3.76);
    assert.equal(parsed.totalViewSec, 929.6);
    assert.equal(parsed.completionRatePct, 11.8);
    assert.equal(parsed.replayRatePct, 8.5);
    assert.equal(parsed.comments, 2);
    assert.equal(parsed.shares, 4);
    assert.equal(parsed.reactionsTotal, 15);
    assert.equal(parsed.followersGained, 2);
  });

  it('#1 · fetchFacebookReelsInsights enriquece con outbox, persiste JSON y maneja falta de permisos sin caer', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'cholofino-pr106-insights-'));
    const prevPageId = process.env.FB_PAGE_ID;
    const prevToken = process.env.FB_PAGE_TOKEN;
    try {
      mkdirSync(resolve(tmp, 'data'), { recursive: true });
      writeFileSync(
        resolve(tmp, 'data/outbox.json'),
        JSON.stringify([
          {
            id: '2026-12-16-cuenca-caudal',
            slug: '2026-12-16-cuenca-caudal',
            articleUrl: 'https://cholofino.com/noticias/2026-12-16-cuenca-caudal/',
            mode: 'video',
            title: 'Tomebamba registra −46% de caudal en estación Sayausí',
            caption: 'Nota',
            tags: ['Cuenca'],
            categoryLabel: 'Actualidad',
            zone: 'Cuenca',
            fbCardPath: 'a.jpg',
            storyCardPath: 'b.jpg',
            storyImageUrl: 'https://cholofino.com/b.jpg',
            status: 'done',
            postId: '999001',
            videoUrl: 'https://www.facebook.com/reel/999001/',
            attempts: 1,
            createdAt: '2026-12-16T12:00:00Z',
            updatedAt: '2026-12-16T12:15:00Z',
          },
        ])
      );

      // Caso A: credenciales faltantes
      delete process.env.FB_PAGE_ID;
      delete process.env.FB_PAGE_TOKEN;
      const missingRes = await fetchFacebookReelsInsights({ repoRoot: tmp });
      assert.equal(missingRes.permissionStatus, 'missing_credentials');
      assert.equal(missingRes.reels.length, 0);

      // Caso B: flujo completo con Graph API mock
      process.env.FB_PAGE_ID = '1540779625777323';
      process.env.FB_PAGE_TOKEN = 'dummy-token';
      const okFetch = (async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('/video_reels?')) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: '999001',
                  created_time: '2026-12-16T12:15:00+0000',
                  length: 25,
                  views: 310,
                  permalink_url: '/reel/999001/',
                },
              ],
            }),
            { status: 200 }
          );
        }
        assert.equal(url.includes('metric='), false, 'No debe enviar ?metric= inválido a /video_insights');
        return new Response(
          JSON.stringify({
            data: [
              { name: 'blue_reels_play_count', values: [{ value: 290 }] },
              { name: 'fb_reels_total_plays', values: [{ value: 310 }] },
              { name: 'fb_reels_replay_count', values: [{ value: 20 }] },
              { name: 'post_video_avg_time_watched', values: [{ value: 9200 }] },
              { name: 'post_video_view_time', values: [{ value: 2850000 }] },
              {
                name: 'post_video_retention_graph',
                values: [{ value: { '0': 1, '3': 0.88, '10': 0.52, '24': 0.2 } }],
              },
            ],
          }),
          { status: 200 }
        );
      }) as typeof fetch;

      const report = await fetchFacebookReelsInsights({ repoRoot: tmp, fetchFn: okFetch });
      assert.equal(report.permissionStatus, 'ok');
      assert.equal(report.reels.length, 1);
      assert.equal(report.reels[0]?.slug, '2026-12-16-cuenca-caudal');
      assert.equal(report.reels[0]?.categoryLabel, 'Actualidad');
      assert.equal(report.summary.avgWatchSec, 9.2);
      assert.equal(report.summary.byCategory[0]?.category, 'Actualidad');

      // Caso C: HTTP 403 / read_insights ausente
      const deniedFetch = (async () =>
        new Response(
          JSON.stringify({ error: { code: 200, message: '(#200) Requires read_insights permission' } }),
          { status: 403 }
        )) as typeof fetch;
      const deniedReport = await fetchFacebookReelsInsights({ repoRoot: tmp, fetchFn: deniedFetch });
      assert.equal(deniedReport.permissionStatus, 'permission_denied');
      assert.ok(deniedReport.diagnostic?.includes('read_insights'));

      // Caso D: summarizeVideoInsights identifica mejor y peor
      const summary = summarizeVideoInsights([
        report.reels[0]!,
        {
          ...(report.reels[0] as ReelInsightRecord),
          reelId: '999002',
          title: 'Nota lenta',
          categoryLabel: 'Cultura',
          avgWatchSec: 2.1,
          completionRatePct: 8.4,
        },
      ]);
      assert.equal(summary.bestByAvgWatch?.reelId, '999001');
      assert.equal(summary.worstByAvgWatch?.reelId, '999002');
      assert.equal(summary.byCategory.length, 2);
    } finally {
      if (prevPageId === undefined) delete process.env.FB_PAGE_ID;
      else process.env.FB_PAGE_ID = prevPageId;
      if (prevToken === undefined) delete process.env.FB_PAGE_TOKEN;
      else process.env.FB_PAGE_TOKEN = prevToken;
      rmSync(tmp, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
    }
  });

  it('#2 · evaluateVideoRenderFeasibility bloquea renders que vencerán por tope diario o silencio nocturno', () => {
    // 14:00 ECT = 19:00 UTC; tope 5/5 lleno -> próximo cupo es mañana 06:00 ECT -> expira como prev-day
    const now14Ec = Date.parse('2026-12-16T19:00:00Z');
    const doneToday = Array.from({ length: 5 }, (_, i) => ({
      status: 'done',
      mode: 'photo',
      createdAt: `2026-12-16T1${2 + i}:00:00Z`,
      updatedAt: `2026-12-16T1${2 + i}:10:00Z`,
    }));

    const blockedByCap = evaluateVideoRenderFeasibility({
      title: 'Agenda cultural navideña en el Centro Histórico de Cuenca',
      items: doneToday,
      nowMs: now14Ec,
      fbMaxDaily: 5,
      fbBreakingOverflowMax: 4,
      minFbGapMinutes: 90,
      breakingMinGapMinutes: 30,
      violenceMinGapMinutes: 5,
      quietUntilHour: 6,
      isBreaking: false,
    });
    assert.equal(blockedByCap.feasible, false);
    assert.equal(blockedByCap.reason, 'daily-cap-exhausted-would-expire');

    // Alerta violenta con overflow disponible (1/4) SI es viable incluso con tope regular 5/5 lleno
    const allowedOverflow = evaluateVideoRenderFeasibility({
      title: 'Robo armado en la Remigio Crespo deja dos detenidos',
      items: doneToday,
      nowMs: now14Ec,
      fbMaxDaily: 5,
      fbBreakingOverflowMax: 4,
      minFbGapMinutes: 90,
      breakingMinGapMinutes: 30,
      violenceMinGapMinutes: 5,
      quietUntilHour: 6,
      isBreaking: true,
      breakingOverflowEligible: true,
      videoOnly: true,
      strictViolenceCrime: true,
    });
    assert.equal(allowedOverflow.feasible, true);

    // 23:40 ECT = 2026-12-17T04:40:00Z, cooldown activo hace 2 min -> salta a 06:00 ECT (+380m)
    // + 3 alertas pendientes adelante (3 * 30 = +90m -> 07:30 ECT, 470m total, margen 10m < 30m)
    const now2340Ec = Date.parse('2026-12-17T04:40:00Z');
    const lateQueue = [
      { status: 'done', mode: 'photo', createdAt: '2026-12-17T04:10:00Z', updatedAt: '2026-12-17T04:38:00Z' },
      { status: 'pending', mode: 'video', isBreaking: true, breakingOverflowEligible: true, createdAt: '2026-12-17T04:20:00Z', title: 'Cierre vial 1' },
      { status: 'pending', mode: 'video', isBreaking: true, breakingOverflowEligible: true, createdAt: '2026-12-17T04:25:00Z', title: 'Cierre vial 2' },
      { status: 'pending', mode: 'video', isBreaking: true, breakingOverflowEligible: true, createdAt: '2026-12-17T04:30:00Z', title: 'Cierre vial 3' },
    ];
    const blockedAlert = evaluateVideoRenderFeasibility({
      title: 'Cierre vial urgente en la vía Cuenca-Molleturo km 49',
      items: lateQueue,
      nowMs: now2340Ec,
      fbMaxDaily: 5,
      fbBreakingOverflowMax: 4,
      minFbGapMinutes: 90,
      breakingMinGapMinutes: 30,
      violenceMinGapMinutes: 5,
      quietUntilHour: 6,
      isBreaking: true,
      breakingOverflowEligible: true,
    });
    assert.equal(blockedAlert.feasible, false);

    // 10:00 ECT con cupo disponible (2/5), sin pendientes -> totalmente viable
    const now10Ec = Date.parse('2026-12-16T15:00:00Z');
    const okMorning = evaluateVideoRenderFeasibility({
      title: 'Tomebamba sube su caudal tras lluvias en el Cajas',
      items: [
        { status: 'done', mode: 'photo', createdAt: '2026-12-16T12:00:00Z', updatedAt: '2026-12-16T12:15:00Z' },
        { status: 'done', mode: 'video', createdAt: '2026-12-16T13:00:00Z', updatedAt: '2026-12-16T13:15:00Z' },
      ],
      nowMs: now10Ec,
      fbMaxDaily: 5,
      fbBreakingOverflowMax: 4,
      minFbGapMinutes: 90,
      breakingMinGapMinutes: 30,
      violenceMinGapMinutes: 5,
      quietUntilHour: 6,
    });
    assert.equal(okMorning.feasible, true);
    assert.equal(okMorning.reason, 'ok');

    // Cableado estático en run.ts y worker-loop.sh
    const runSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/run.ts'), 'utf-8');
    assert.ok(runSrc.includes('evaluateVideoRenderFeasibility('));
    assert.ok(runSrc.includes('[Video Pre-Gate]'));
    const loopSrc = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    assert.ok(loopSrc.includes('pipeline:video-insights'));
    assert.ok(loopSrc.includes('chore(worker-l1): actualizar metricas de retencion Reels [skip ci]'));
  });

  it('#3 · buildKineticOpeningHook extrae cifras de impacto en 0-1,5s y renderNewsReelEditorialLite genera placas cinéticas sin azul', async () => {
    const numHook = buildKineticOpeningHook({
      title: 'Tomebamba: −46% de caudal en estación Sayausí amenaza captación de ETAPA',
      hook: 'Cuatro ríos del cantón operan en nivel crítico por estiaje prolongado.',
      badge: 'Agua · Cuenca',
      zone: 'Cuenca',
      isUrgent: true,
    });
    assert.equal(numHook.hasNumericPunch, true);
    assert.ok(numHook.heroLine.includes('−46%'));
    assert.ok(numHook.heroLine.length <= 34);
    assert.ok(numHook.subLine && numHook.subLine.length <= 54);
    assert.ok(numHook.eyebrow.includes('URGENTE'));

    const verbalHook = buildKineticOpeningHook({
      title: 'En Cuenca: moradores retienen a sospechosos tras robo de ganado en Quingeo',
      hook: 'ECU 911 y Policía acudieron al sector rural tras la alerta vecinal.',
      badge: 'Sucesos',
      zone: 'Quingeo',
      isUrgent: true,
    });
    assert.equal(verbalHook.hasNumericPunch, false);
    assert.equal(verbalHook.heroLine.startsWith('EN CUENCA'), false);
    assert.ok(verbalHook.heroLine.length >= 10 && verbalHook.heroLine.length <= 34);
    assert.ok(verbalHook.subLine && verbalHook.subLine.length > 0);

    const props = buildNewsReelProps({
      title: 'EMOV reporta 778 siniestros de tránsito en Cuenca hasta noviembre',
      hook: 'El 13% de los accidentes estuvo ligado al consumo de alcohol.',
      sourceName: 'EMOV EP',
      badge: 'Seguridad Vial',
      zone: 'Cuenca',
      keyPoints: ['778 siniestros registrados entre enero y noviembre de 2026.'],
      photoPaths: ['/tmp/1.jpg', '/tmp/2.jpg', '/tmp/3.jpg'],
      totalDurationSec: 20,
      bodyNarration: 'EMOV reporta setecientos setenta y ocho siniestros viales.',
      outroNarration: 'Cholofino Noticias.',
      bodyDurationSec: 16,
      outroStartSec: 16.5,
      outroDurationSec: 3.0,
      mixedAudioPath: '/tmp/audio.mp3',
    });
    assert.ok(props.kineticHook?.hasNumericPunch);
    assert.ok(props.kineticHook?.heroLine.includes('778 SINIESTROS'));
    assert.ok(props.scenes[0]!.durationSec >= 2.0 && props.scenes[0]!.durationSec <= 2.8);

    // Render end-to-end Editorial-Lite con placas cinéticas ed_hook_hero.png + ed_hook_sub.png
    const work = mkdtempSync(join(tmpdir(), 'cholofino-pr106-kinetic-'));
    try {
      const p1 = resolve(work, 's1.jpg');
      const p2 = resolve(work, 's2.jpg');
      const p3 = resolve(work, 's3.jpg');
      const audioMp3 = resolve(work, 'voice.mp3');
      const renderDir = resolve(work, 'render-work');
      const outMp4 = resolve(work, 'kinetic.mp4');

      for (const p of [p1, p2, p3]) {
        await sharp({ create: { width: 1080, height: 1920, channels: 3, background: { r: 24, g: 20, b: 18 } } })
          .jpeg()
          .toFile(p);
      }
      execFileSync(
        'ffmpeg',
        ['-y', '-f', 'lavfi', '-i', 'sine=frequency=320:duration=8.0', '-b:a', '96k', audioMp3],
        { stdio: 'pipe' }
      );

      const renderProps: RemotionNewsReelProps = {
        ...props,
        scenes: [
          { imagePath: p1, durationSec: 2.2 },
          { imagePath: p2, durationSec: 2.9 },
          { imagePath: p3, durationSec: 2.9 },
        ],
        captions: [
          { word: '778', start: 0.1, end: 0.6 },
          { word: 'siniestros', start: 0.7, end: 1.4 },
          { word: 'en', start: 1.5, end: 1.8 },
          { word: 'Cuenca.', start: 1.9, end: 2.5 },
        ],
        outroStartSec: 5.2,
        audioPath: audioMp3,
      };

      const res = await renderNewsReelEditorialLite({
        props: renderProps,
        workDir: renderDir,
        outMp4Path: outMp4,
        fonts: loadFonts(),
        fps: 20,
      });

      assert.ok(existsSync(res.outputPath));
      assert.ok(existsSync(resolve(renderDir, 'ed_hook_hero.png')));
      assert.ok(existsSync(resolve(renderDir, 'ed_hook_sub.png')));
      const heroMeta = await sharp(readFileSync(resolve(renderDir, 'ed_hook_hero.png'))).metadata();
      const subMeta = await sharp(readFileSync(resolve(renderDir, 'ed_hook_sub.png'))).metadata();
      assert.equal(heroMeta.width, 890);
      assert.equal(heroMeta.height, 360);
      assert.equal(subMeta.width, 890);
      assert.equal(subMeta.height, 124);
    } finally {
      rmSync(work, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
    }
  });
});
