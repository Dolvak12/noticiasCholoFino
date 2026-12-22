import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  computeBrollStartOffset,
  getBrollLedgerPath,
  loadUsedBrollKeys,
  pickBrollPage,
  recordUsedBrollClips,
} from '../media/brollLedger.js';
import { renderNewsReelEditorialLite } from '../media/editorialLiteRenderer.js';
import { buildNewsReelProps } from '../media/remotionBridge.js';
import {
  buildSafeContextualBrollQueries,
  loadFonts,
  splitBodyAndOutro,
} from '../media/videoGenerator.js';
import { isUnsafeFaceOrGraphicStockCandidate } from '../media/pixabayClient.js';
import { CRITICAL_SAFETY_BREAKING_RE } from '../ingest/enricher.js';
import {
  countOverflowDispatchedFacebookTodayEc,
  countRegularDispatchedFacebookTodayEc,
  evaluateFacebookDailyCap,
} from '../publish/outboxPolicy.js';
import { clampVisualQuery } from '../ai/paraphraser.js';

describe('B-roll ledger, asignación de escenas y render editorial-lite con MP4', () => {
  it('gestiona dedup con cooldown de 45 días, tope de entradas, página y offset determinísticos', () => {
    const tmpRoot = join(tmpdir(), `cholofino-broll-ledger-${Date.now()}`);
    mkdirSync(tmpRoot, { recursive: true });
    try {
      const ledgerPath = getBrollLedgerPath(tmpRoot);
      assert.ok(ledgerPath.endsWith(join('apps', 'pipeline', 'out', 'cache', 'used-broll.json')));

      const nowMs = Date.parse('2026-12-10T12:00:00.000Z');
      const oldMs = nowMs - 60 * 24 * 60 * 60 * 1000;
      recordUsedBrollClips(
        tmpRoot,
        [{ keys: ['pexels-vid:old-1', 'https://cdn.example/old.mp4'], slug: 'nota-vieja' }],
        { cooldownDays: 45, nowMs: oldMs }
      );
      recordUsedBrollClips(
        tmpRoot,
        [{ keys: ['pexels-vid:fresh-2', 'https://cdn.example/fresh.mp4'], slug: 'nota-nueva' }],
        { cooldownDays: 45, nowMs }
      );

      const active = loadUsedBrollKeys(tmpRoot, 45, nowMs);
      assert.equal(active.has('pexels-vid:old-1'), false);
      assert.equal(active.has('pexels-vid:fresh-2'), true);

      // Tope de 10 entradas en prueba unitaria
      const bulk = Array.from({ length: 18 }, (_, i) => ({
        keys: [`pixabay-vid:${i + 1}`],
        slug: `slug-${i}`,
      }));
      recordUsedBrollClips(tmpRoot, bulk, { cooldownDays: 45, maxEntries: 10, nowMs: nowMs + 1000 });
      const raw = JSON.parse(readFileSync(ledgerPath, 'utf-8')) as unknown[];
      assert.equal(raw.length, 10);

      const page = pickBrollPage('cuenca-obras-tranvia', 1, 3);
      assert.ok(page >= 1 && page <= 3);
      assert.equal(page, pickBrollPage('cuenca-obras-tranvia', 1, 3));

      const offsetValid = computeBrollStartOffset(14, 5, 'cuenca-obras-tranvia', 0);
      assert.ok(offsetValid >= 0 && offsetValid <= 9);
      assert.equal(computeBrollStartOffset(5.2, 4.5, 'cuenca-corta', 0), 0);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
    }
  });

  it('abre con clip en movimiento, respeta foto real en outro y no pisa el lowerThird de persona', () => {
    const propsPlain = buildNewsReelProps({
      title: 'Cuenca: 400 mil viajes mensuales en transporte urbano',
      hook: 'Renovación de rutas.',
      sourceName: 'Cholofino',
      badge: 'Movilidad',
      zone: 'Cuenca',
      keyPoints: ['Cobertura en zonas urbanas.', 'Integración de corredores.'],
      photoPaths: ['/tmp/1.jpg', '/tmp/2.jpg', '/tmp/3.jpg', '/tmp/4.jpg', '/tmp/5.jpg'],
      brollClips: [
        { path: '/tmp/broll-a.mp4', startSec: 1.2 },
        { path: '/tmp/broll-b.mp4', startSec: 2.4 },
        { path: '/tmp/broll-c.mp4', startSec: 0.5 },
      ],
      totalDurationSec: 34,
      bodyNarration: 'Texto base de movilidad.',
      outroNarration: 'Sigue leyendo en cholofino.com.',
      bodyDurationSec: 30,
      outroStartSec: 30.2,
      outroDurationSec: 3.2,
      mixedAudioPath: '/tmp/audio.mp3',
    });

    assert.ok(propsPlain.scenes.length >= 4);
    // Con foto fija al abrir se perdía el 71 % de la audiencia entre 3 y 10 s (data/video-insights.json).
    assert.equal(propsPlain.scenes[0]?.videoPath, '/tmp/broll-a.mp4', 'El gancho abre en movimiento');
    assert.equal(
      propsPlain.scenes[propsPlain.scenes.length - 1]?.videoPath,
      undefined,
      'Escena outro siempre foto real'
    );
    const assignedCount = propsPlain.scenes.filter((s) => Boolean(s.videoPath)).length;
    assert.equal(assignedCount, 3);
    assert.equal(propsPlain.badgeLabel, 'Movilidad');
    assert.equal(propsPlain.outroStartSec, 30.2);

    const propsPerson = buildNewsReelProps({
      title: 'Alcalde anuncia ampliación de estaciones',
      hook: 'Declaración oficial.',
      sourceName: 'Cholofino',
      badge: 'Ciudad',
      zone: 'Cuenca',
      featuredPerson: 'Juan Pérez',
      locationLabel: 'Centro Histórico',
      keyPoints: ['Primera fase este mes.', 'Segunda fase en el sur.'],
      photoPaths: ['/tmp/1.jpg', '/tmp/2.jpg', '/tmp/3.jpg', '/tmp/4.jpg'],
      brollClips: [
        { path: '/tmp/broll-a.mp4', startSec: 1.0 },
        { path: '/tmp/broll-b.mp4', startSec: 1.0 },
      ],
      totalDurationSec: 26,
      bodyNarration: 'Texto base.',
      outroNarration: 'Más en cholofino.com.',
      bodyDurationSec: 22.5,
      outroStartSec: 22.7,
      outroDurationSec: 3.0,
      mixedAudioPath: '/tmp/audio.mp3',
    });

    assert.equal(propsPerson.scenes[0]?.videoPath, undefined, 'Una nota sobre una persona abre con su foto');
    for (const scene of propsPerson.scenes) {
      if (scene.lowerThird) {
        assert.equal(scene.videoPath, undefined, 'No mezclar B-roll sobre lowerThird de persona');
      }
    }
  });

  it('renderiza MP4 1080x1920 real en editorial-lite mezclando foto + clip MP4 B-roll + audio AAC', async () => {
    const work = join(tmpdir(), `cholofino-e2e-broll-${Date.now()}`);
    mkdirSync(work, { recursive: true });
    try {
      const photo1 = resolve(work, 'photo1.png');
      const photo2 = resolve(work, 'photo2.png');
      await sharp({
        create: { width: 1080, height: 1920, channels: 3, background: { r: 18, g: 38, b: 64 } },
      })
        .png()
        .toFile(photo1);
      await sharp({
        create: { width: 1080, height: 1920, channels: 3, background: { r: 64, g: 24, b: 28 } },
      })
        .png()
        .toFile(photo2);

      const brollMp4 = resolve(work, 'broll.mp4');
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-f',
          'lavfi',
          '-i',
          'testsrc=duration=6:size=720x1280:rate=25',
          '-pix_fmt',
          'yuv420p',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          brollMp4,
        ],
        { stdio: 'pipe' }
      );

      const audioMp3 = resolve(work, 'audio.mp3');
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-f',
          'lavfi',
          '-i',
          'anullsrc=r=44100:cl=stereo',
          '-t',
          '12.5',
          '-c:a',
          'libmp3lame',
          '-b:a',
          '96k',
          audioMp3,
        ],
        { stdio: 'pipe' }
      );

      const outMp4 = resolve(work, 'reel-out.mp4');
      const props = buildNewsReelProps({
        title: 'Cuenca prueba integración de clips en vivo',
        hook: 'Flujo editorial con video real.',
        sourceName: 'Cholofino',
        badge: 'Cuenca',
        zone: 'Cuenca',
        keyPoints: ['Escena intermedia con clip en movimiento.'],
        photoPaths: [photo1, photo2],
        brollClips: [{ path: brollMp4, startSec: 1.5 }],
        totalDurationSec: 12.5,
        bodyNarration: 'Prueba real de video.',
        outroNarration: 'Más en cholofino.com.',
        bodyDurationSec: 9.2,
        outroStartSec: 9.4,
        outroDurationSec: 2.8,
        bodyWordTimings: [
          { word: 'Prueba', start: 0.2, end: 0.8 },
          { word: 'real', start: 0.9, end: 1.4 },
          { word: 'de', start: 1.5, end: 1.9 },
          { word: 'video.', start: 2.0, end: 2.6 },
        ],
        mixedAudioPath: audioMp3,
      });

      assert.ok(props.scenes.length >= 3);
      assert.equal(props.scenes[0]?.videoPath, brollMp4);

      await renderNewsReelEditorialLite({
        props,
        workDir: resolve(work, 'render-work'),
        outMp4Path: outMp4,
        fonts: loadFonts(),
        fps: 20,
      });

      assert.ok(existsSync(outMp4), 'Debe existir el MP4 final renderizado');
      const probeJson = execFileSync(
        'ffprobe',
        ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', outMp4],
        { encoding: 'utf-8' }
      );
      const probed = JSON.parse(probeJson) as {
        streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number }>;
        format?: { duration?: string };
      };
      const videoStream = probed.streams?.find((s) => s.codec_type === 'video');
      const audioStream = probed.streams?.find((s) => s.codec_type === 'audio');
      assert.equal(videoStream?.codec_name, 'h264');
      assert.equal(videoStream?.width, 1080);
      assert.equal(videoStream?.height, 1920);
      assert.equal(audioStream?.codec_name, 'aac');
      const durSec = Number.parseFloat(probed.format?.duration || '0');
      assert.ok(durSec >= 11.0 && durSec <= 14.5, `Duración inesperada: ${durSec}`);
    } finally {
      rmSync(work, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
    }
  });

  it('evita cierre hablado duplicado, desbloquea B-roll sin rostros y separa cupo de emergencia del diario', () => {
    const split1 = splitBodyAndOutro(
      'Atención en Cuenca. Autoridades mantienen monitoreo vial. Si quieres ver más detalles de esta y otras noticias, visita cholofino punto com.',
      'Esto fue Cholofino Noticias. Visita nuestra web.'
    );
    assert.equal(split1.bodyNarration, 'Atención en Cuenca. Autoridades mantienen monitoreo vial.');

    const split2 = splitBodyAndOutro(
      'Tribunal dictó sentencia en Azuay. Esto fue Cholofino Noticias. Para ver más detalles entra a nuestra página web.',
      'Sigue informado en cholofino.com.'
    );
    assert.equal(split2.bodyNarration, 'Tribunal dictó sentencia en Azuay.');

    const safeQueries = buildSafeContextualBrollQueries({
      title: 'Cuenca: Sentencian a 13 años de prisión a adulto mayor por abuso sexual',
      categoryLabel: 'Actualidad',
      zone: 'Cuenca',
      safeIncidentMode: true,
    });
    assert.ok(safeQueries.includes('courthouse gavel justice'));
    assert.equal(isUnsafeFaceOrGraphicStockCandidate('child, happy, girl, smile'), true);
    assert.equal(isUnsafeFaceOrGraphicStockCandidate('courthouse, architecture, night, city'), false);

    assert.equal(
      CRITICAL_SAFETY_BREAKING_RE.test(
        'cuenca sentencian a 13 anos de prision a adulto mayor por abuso sexual'
      ),
      true
    );

    const refNow = Date.parse('2026-12-10T20:00:00.000Z');
    const items = [
      { status: 'done', updatedAt: '2026-12-10T15:00:00.000Z', breakingOverflowEligible: false },
      { status: 'done', updatedAt: '2026-12-10T16:00:00.000Z', breakingOverflowEligible: true },
      { status: 'done', updatedAt: '2026-12-10T17:00:00.000Z', breakingOverflowEligible: false },
    ];
    const reg = countRegularDispatchedFacebookTodayEc(items, refNow);
    const ovf = countOverflowDispatchedFacebookTodayEc(items, refNow);
    assert.equal(reg, 2);
    assert.equal(ovf, 1);

    assert.deepEqual(
      evaluateFacebookDailyCap({
        dispatchedToday: 5,
        fbMaxDaily: 5,
        breakingOverflowMax: 2,
        breakingOverflowEligible: true,
        overflowDispatchedToday: 1,
      }),
      { allowed: true, isOverflow: true, effectiveMax: 7 }
    );
    assert.deepEqual(
      evaluateFacebookDailyCap({
        dispatchedToday: 4,
        fbMaxDaily: 5,
        breakingOverflowMax: 2,
        breakingOverflowEligible: false,
        overflowDispatchedToday: 2,
      }),
      { allowed: true, isOverflow: false, effectiveMax: 5 }
    );

    const clamped = clampVisualQuery('Buscan a sujetos que roban en moto en diferentes zonas de Cuenca', 50);
    assert.ok(clamped.length <= 50 && clamped.length >= 10);
  });
});
