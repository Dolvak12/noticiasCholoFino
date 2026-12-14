import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  resolveAvailableCuencaBrollSlice,
  selectCuencaLocalBrollClips,
} from '../media/cuencaBrollBank.js';
import {
  renderNewsReelEditorialLite,
  selectEditorialSceneTransition,
} from '../media/editorialLiteRenderer.js';
import type { RemotionNewsReelProps } from '../media/remotionBridge.js';
import { buildEditorialSoundDesignSfxArgs } from '../media/videoDirector.js';
import { loadFonts } from '../media/videoGenerator.js';

describe('PR #69 · Motion graphics en CPU, SFX de transición y rotación por tramos de B-roll Cuenca', () => {
  it('selectEditorialSceneTransition escoge transiciones acordes a mapa, placa gráfica, B-roll y cierre', () => {
    assert.equal(
      selectEditorialSceneTransition({
        index: 0,
        nextImagePath: '/tmp/cuenca_map.jpg',
        isLastCut: false,
      }),
      'wipeleft'
    );
    assert.equal(
      selectEditorialSceneTransition({
        index: 1,
        nextImagePath: '/tmp/editorial_facts_card.jpg',
        isLastCut: false,
      }),
      'slideleft'
    );
    assert.equal(
      selectEditorialSceneTransition({
        index: 1,
        nextImagePath: '/tmp/photo.jpg',
        nextHasVideo: true,
        isLastCut: false,
      }),
      'smoothright'
    );
    assert.equal(
      selectEditorialSceneTransition({
        index: 2,
        nextImagePath: '/tmp/photo.jpg',
        isLastCut: true,
      }),
      'smoothleft'
    );
  });

  it('buildEditorialSoundDesignSfxArgs genera lavfi aevalsrc con gancho inicial, cortes y acentos acotados', () => {
    const args = buildEditorialSoundDesignSfxArgs({
      totalSecStr: '12.500',
      transitionTimesSec: [3.2, 6.8, 9.5],
      accentTimesSec: [3.3, 6.9],
      isUrgent: true,
      sfxVolume: 0.9, // debe acotarse <= 0.14
    });
    assert.equal(args[0], '-f');
    assert.equal(args[1], 'lavfi');
    assert.equal(args[3], '12.500');
    const expr = args[5] || '';
    assert.ok(expr.startsWith("aevalsrc='between(t,0.08,0.20)"), `Expresión inesperada: ${expr}`);
    assert.ok(expr.includes('0.140*sin('), 'El volumen excesivo debe acotarse a 0.140');
    assert.ok(expr.includes('between(t,3.20,3.36)'), 'Debe incluir whoosh del primer corte');
    assert.ok(expr.includes('between(t,3.30,3.41)'), 'Debe incluir acento gráfico');
  });

  it('resolveAvailableCuencaBrollSlice y selectCuencaLocalBrollClips rotan tramos de videos largos y respetan clips cortos', async () => {
    const shortClip = {
      id: 'vid-corto',
      durationSec: 6,
      r2Url: 'https://cdn.example/corto.mp4',
    };
    const s0Short = resolveAvailableCuencaBrollSlice(shortClip, new Set());
    assert.deepEqual(s0Short, { dedupKey: 'cuenca-broll:vid-corto', startSec: 0, sliceIndex: 0, totalSlices: 1 });
    assert.equal(
      resolveAvailableCuencaBrollSlice(shortClip, new Set(['cuenca-broll:vid-corto'])),
      null
    );

    const longClip = {
      id: 'vid-largo',
      durationSec: 16,
      r2Url: 'https://cdn.example/largo.mp4',
    };
    const sl0 = resolveAvailableCuencaBrollSlice(longClip, new Set());
    assert.equal(sl0?.dedupKey, 'cuenca-broll:vid-largo#s0');
    assert.equal(sl0?.startSec, 0.4);
    assert.equal(sl0?.totalSlices, 3);

    const sl1 = resolveAvailableCuencaBrollSlice(longClip, new Set(['cuenca-broll:vid-largo#s0']));
    assert.equal(sl1?.dedupKey, 'cuenca-broll:vid-largo#s1');
    assert.equal(sl1?.startSec, 4.4);

    const sl2 = resolveAvailableCuencaBrollSlice(
      longClip,
      new Set(['cuenca-broll:vid-largo#s0', 'cuenca-broll:vid-largo#s1'])
    );
    assert.equal(sl2?.dedupKey, 'cuenca-broll:vid-largo#s2');
    assert.equal(sl2?.startSec, 8.4);

    assert.equal(
      resolveAvailableCuencaBrollSlice(
        longClip,
        new Set(['cuenca-broll:vid-largo#s0', 'cuenca-broll:vid-largo#s1', 'cuenca-broll:vid-largo#s2'])
      ),
      null
    );

    const tmpRepo = mkdtempSync(join(tmpdir(), 'cholofino-pr69-broll-'));
    try {
      mkdirSync(resolve(tmpRepo, 'data'), { recursive: true });
      mkdirSync(resolve(tmpRepo, 'apps/pipeline/out/cache/cuenca-broll'), { recursive: true });
      writeFileSync(
        resolve(tmpRepo, 'data/cuenca-broll-manifest.json'),
        JSON.stringify([
          {
            id: 'tranvia-16s',
            file: 'tranvia-16s.mp4',
            r2Url: 'https://cdn.example/tranvia-16s.mp4',
            durationSec: 16,
            neighborhood: 'El Arenal',
            topics: ['tranvia', 'cuenca', 'movilidad'],
            creditLabel: 'Cholofino Cuenca',
          },
        ])
      );
      writeFileSync(
        resolve(tmpRepo, 'apps/pipeline/out/cache/cuenca-broll/tranvia-16s.mp4'),
        Buffer.alloc(16_000, 1)
      );

      const picked = await selectCuencaLocalBrollClips({
        title: 'Tranvía de Cuenca opera con normalidad',
        zone: 'Cuenca',
        slug: 'pr69-tranvia-test',
        repoRoot: tmpRepo,
        excludeKeys: new Set(['cuenca-broll:tranvia-16s#s0']),
        maxClips: 1,
      });
      assert.equal(picked.length, 1);
      assert.equal(picked[0]?.dedupKey, 'cuenca-broll:tranvia-16s#s1');
      assert.equal(picked[0]?.startSec, 4.4);
    } finally {
      rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('renderNewsReelEditorialLite genera contador animado, pulso en mapa y MP4 válido con mezcla SFX en FFmpeg', async () => {
    const work = mkdtempSync(join(tmpdir(), 'cholofino-pr69-render-'));
    try {
      const p1 = resolve(work, 'hero.jpg');
      const pMap = resolve(work, 'cuenca_map.jpg');
      const p3 = resolve(work, 'outro.jpg');
      const audioMp3 = resolve(work, 'voice.mp3');
      const renderDir = resolve(work, 'render-work');
      const outMp4 = resolve(work, 'final.mp4');

      await sharp({ create: { width: 1080, height: 1920, channels: 3, background: { r: 30, g: 45, b: 70 } } })
        .jpeg()
        .toFile(p1);
      await sharp({ create: { width: 1080, height: 1920, channels: 3, background: { r: 22, g: 58, b: 48 } } })
        .jpeg()
        .toFile(pMap);
      await sharp({ create: { width: 1080, height: 1920, channels: 3, background: { r: 18, g: 24, b: 38 } } })
        .jpeg()
        .toFile(p3);

      execFileSync(
        'ffmpeg',
        ['-y', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=8.5', '-b:a', '96k', audioMp3],
        { stdio: 'pipe' }
      );

      const props: RemotionNewsReelProps = {
        hook: 'Cuenca suma 48 intervenciones viales esta semana.',
        sourceLabel: 'CHOLOFINO NOTICIAS',
        badgeLabel: 'Movilidad',
        isUrgent: true,
        scenes: [
          {
            imagePath: p1,
            durationSec: 2.6,
            bigNumber: '48',
            bigNumberLabel: 'intervenciones en vías de Cuenca',
          },
          {
            imagePath: pMap,
            durationSec: 3.1,
          },
          {
            imagePath: p3,
            durationSec: 2.8,
          },
        ],
        captions: [
          { word: 'Cuenca', start: 0.2, end: 0.7 },
          { word: 'suma', start: 0.8, end: 1.2 },
          { word: 'obras', start: 1.3, end: 1.9 },
          { word: 'viales', start: 2.0, end: 2.6 },
        ],
        outroStartSec: 5.7,
        audioPath: audioMp3,
      };

      const res = await renderNewsReelEditorialLite({
        props,
        workDir: renderDir,
        outMp4Path: outMp4,
        fonts: loadFonts(),
        fps: 20,
      });

      assert.ok(existsSync(res.outputPath), 'Debe generar el MP4 final');
      assert.ok(existsSync(resolve(renderDir, 'ed_bignum.png')));
      assert.ok(existsSync(resolve(renderDir, 'ed_bignum_s1.png')));
      assert.ok(existsSync(resolve(renderDir, 'ed_bignum_s2.png')));
      assert.ok(existsSync(resolve(renderDir, 'ed_map_pulse.png')));

      const probeRaw = execFileSync(
        'ffprobe',
        ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', outMp4],
        { encoding: 'utf-8' }
      );
      const probed = JSON.parse(probeRaw) as {
        streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number; channels?: number; sample_rate?: string }>;
      };
      const vStream = probed.streams?.find((s) => s.codec_type === 'video');
      const aStream = probed.streams?.find((s) => s.codec_type === 'audio');
      assert.equal(vStream?.width, 1080);
      assert.equal(vStream?.height, 1920);
      assert.equal(aStream?.codec_name, 'aac');
      assert.equal(aStream?.channels, 2);
      assert.equal(aStream?.sample_rate, '44100');
    } finally {
      rmSync(work, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
    }
  });
});
