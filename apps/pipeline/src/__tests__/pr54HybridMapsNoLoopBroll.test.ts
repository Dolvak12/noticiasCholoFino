import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { renderEditorialFactsInfogramScene } from '../media/aiEditorialImageGenerator.js';
import { selectCuencaLocalBrollClips } from '../media/cuencaBrollBank.js';
import { buildSharpPinSvg } from '../media/osmMapGenerator.js';
import { buildNewsReelProps } from '../media/remotionBridge.js';
import {
  CHOLOFINO_OUTRO_TEXT,
  CHOLOFINO_OUTRO_VARIANTS,
  loadFonts,
  toTtsSpokenText,
} from '../media/videoGenerator.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');

describe('PR #54 · Mapas híbridos con calles, anti-bucle B-roll, infogramas y cierre horizontal cholofino.com', () => {
  it('cuencaBrollBank rechaza clips marcados quality=reject, respeta preferDaytime, minDurationSec y strictRelevance', async () => {
    const tmpRepo = join(tmpdir(), `cholofino-pr54-broll-${Date.now()}`);
    const dataDir = resolve(tmpRepo, 'data');
    const cacheDir = resolve(tmpRepo, 'apps/pipeline/out/cache/cuenca-broll');
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(cacheDir, { recursive: true });

    try {
      writeFileSync(
        resolve(dataDir, 'cuenca-broll-manifest.json'),
        JSON.stringify([
          {
            id: 'clip-trash-reject',
            file: 'clip-trash-reject.mp4',
            r2Url: 'https://cdn.example.com/broll/clip-trash-reject.mp4',
            durationSec: 6.5,
            lat: -2.8974,
            lon: -79.0045,
            neighborhood: 'Centro Histórico',
            topics: ['centro historico', 'movilidad', 'emov'],
            creditLabel: 'Video propio',
            timeOfDay: 'night',
            quality: 'reject',
          },
          {
            id: 'clip-night-good',
            file: 'clip-night-good.mp4',
            r2Url: 'https://cdn.example.com/broll/clip-night-good.mp4',
            durationSec: 6.0,
            lat: -2.8974,
            lon: -79.0045,
            neighborhood: 'Centro Histórico',
            topics: ['centro historico', 'peatones', 'alumbrado'],
            creditLabel: 'Video propio',
            timeOfDay: 'night',
            quality: 'good',
            hasCloseFaces: false,
          },
          {
            id: 'clip-night-faces',
            file: 'clip-night-faces.mp4',
            r2Url: 'https://cdn.example.com/broll/clip-night-faces.mp4',
            durationSec: 6.5,
            lat: -2.8974,
            lon: -79.0045,
            neighborhood: 'Centro Histórico',
            topics: ['centro historico', 'peatones', 'alumbrado'],
            creditLabel: 'Video propio',
            timeOfDay: 'night',
            quality: 'good',
            hasCloseFaces: true,
          },
          {
            id: 'clip-short-day',
            file: 'clip-short-day.mp4',
            r2Url: 'https://cdn.example.com/broll/clip-short-day.mp4',
            durationSec: 3.1,
            neighborhood: 'Río Tomebamba',
            topics: ['rio tomebamba', 'caudal'],
            creditLabel: 'Video propio',
            timeOfDay: 'day',
            quality: 'good',
          },
          {
            id: 'clip-river-day-good',
            file: 'clip-river-day-good.mp4',
            r2Url: 'https://cdn.example.com/broll/clip-river-day-good.mp4',
            durationSec: 6.8,
            neighborhood: 'Río Tomebamba',
            topics: ['rio tomebamba', 'caudal', 'agua'],
            creditLabel: 'Video propio',
            timeOfDay: 'day',
            quality: 'good',
          },
        ])
      );
      for (const id of [
        'clip-trash-reject',
        'clip-night-good',
        'clip-night-faces',
        'clip-short-day',
        'clip-river-day-good',
      ]) {
        writeFileSync(resolve(cacheDir, `${id}.mp4`), Buffer.alloc(14_000, 1));
      }

      // 1. En nota diurna de electricidad sin coincidencia del río, no debe aceptar clip-night-good ni clip-trash-reject
      const dayUnrelated = await selectCuencaLocalBrollClips({
        title: 'Centrosur realiza mantenimiento eléctrico matutino en Av. Ordóñez Lasso',
        zone: 'Cuenca',
        slug: 'centrosur-day-test',
        repoRoot: tmpRepo,
        strictRelevance: true,
        minDurationSec: 4.2,
        preferDaytime: true,
        maxClips: 1,
      });
      assert.equal(dayUnrelated.length, 0);

      // 2. En nota diurna del río Tomebamba, elige solo el clip diurno largo (>4.2s)
      const riverDay = await selectCuencaLocalBrollClips({
        title: 'ETAPA monitorea caudal del río Tomebamba durante jornada matutina',
        zone: 'Cuenca',
        slug: 'rio-day-test',
        repoRoot: tmpRepo,
        strictRelevance: true,
        minDurationSec: 4.2,
        preferDaytime: true,
        maxClips: 1,
      });
      assert.equal(riverDay.length, 1);
      assert.equal(riverDay[0]?.id, 'clip-river-day-good');

      // 3. En alerta nocturna del Centro Histórico con excludeCloseFaces=true, jamás elige clip-trash-reject ni clip-night-faces
      const nightCenter = await selectCuencaLocalBrollClips({
        title: 'Operativo policial en el Centro Histórico de Cuenca',
        zone: 'Cuenca',
        slug: 'centro-night-test',
        repoRoot: tmpRepo,
        strictRelevance: true,
        minDurationSec: 4.2,
        preferDaytime: false,
        excludeCloseFaces: true,
        maxClips: 2,
      });
      assert.equal(nightCenter.length, 1);
      assert.equal(nightCenter[0]?.id, 'clip-night-good');

      // 4. Con allowNightFallback=true y excludeCloseFaces=true, permite 1 toma nocturna limpia y jamás elige reject o caras cercanas
      const fallbackNight = await selectCuencaLocalBrollClips({
        title: 'Centrosur realiza mantenimiento eléctrico matutino en Av. Ordóñez Lasso',
        zone: 'Cuenca',
        slug: 'centrosur-fallback-test',
        repoRoot: tmpRepo,
        strictRelevance: false,
        minDurationSec: 4.2,
        preferDaytime: true,
        excludeCloseFaces: true,
        allowNightFallback: true,
        maxClips: 1,
      });
      assert.equal(fallbackNight.length, 1);
      assert.equal(fallbackNight[0]?.id, 'clip-night-good');
    } finally {
      rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('buildNewsReelProps evita bucles recortando escenas B-roll a su duración real y protege mapa/infograma/diagrama', () => {
    const props = buildNewsReelProps({
      title: 'Cuenca ejecuta 48 intervenciones viales en sectores urbanos',
      hook: 'Plan de mantenimiento.',
      sourceName: 'Cholofino',
      badge: 'Vialidad',
      zone: 'Cuenca',
      keyPoints: ['Trabajos desde las 08:00.', 'Desvíos habilitados en dos vías.'],
      photoPaths: [
        '/tmp/remotion_scene_0.jpg',
        '/tmp/incident_diagram_scene.jpg',
        '/tmp/remotion_scene_map.jpg',
        '/tmp/editorial_facts_card.jpg',
        '/tmp/remotion_scene_4.jpg',
        '/tmp/remotion_scene_5.jpg',
      ],
      brollClips: [{ path: '/tmp/short_broll.mp4', startSec: 0.5, durationSec: 4.0 }],
      totalDurationSec: 32,
      bodyNarration: 'Cuerpo informativo.',
      outroNarration: CHOLOFINO_OUTRO_TEXT,
      bodyDurationSec: 27,
      outroStartSec: 27.2,
      outroDurationSec: 4.5,
      mixedAudioPath: '/tmp/audio.mp3',
    });

    const totalOutDur = props.scenes.reduce((acc, s) => acc + s.durationSec, 0);
    assert.ok(Math.abs(totalOutDur - 32) < 0.15, `Duración total alterada: ${totalOutDur}`);

    const lastScene = props.scenes[props.scenes.length - 1];
    assert.equal(lastScene?.lowerThird, undefined, 'La escena final de cierre nunca debe tener lowerThird sobre el CTA');
    assert.equal(lastScene?.bigNumber, undefined, 'La escena final de cierre nunca debe tener bigNumber');

    for (const s of props.scenes) {
      if (/incident_diagram_scene|editorial_facts_card|remotion_scene_map/i.test(s.imagePath)) {
        assert.equal(s.videoPath, undefined, `Escena protegida no debe ser pisada por B-roll: ${s.imagePath}`);
      }
      if (/incident_diagram_scene|editorial_facts_card/i.test(s.imagePath)) {
        assert.equal(s.bigNumber, undefined, `bigNumber no debe tapar ${s.imagePath}`);
      }
      if (s.videoPath && typeof s.videoDurationSec === 'number') {
        assert.ok(
          s.durationSec <= s.videoDurationSec - (s.videoStartSec ?? 0),
          `Escena B-roll (${s.durationSec}s) excede clip útil (${s.videoDurationSec}s) y causaría bucle`
        );
      }
    }
  });

  it('buildSharpPinSvg incluye cápsula pinLabel cuando se pasa y mantiene compatibilidad sin ella', () => {
    const svgWithLabel = buildSharpPinSvg(1240, 2200, 620, 1220, 1.35, 'Av. Ordóñez Lasso, Cuenca').toString(
      'utf-8'
    );
    assert.ok(svgWithLabel.includes('Av. Ordóñez Lasso, Cuenca'));
    assert.ok(svgWithLabel.includes('text-anchor="middle"'));

    const svgNoLabel = buildSharpPinSvg(1240, 2200, 620, 1220, 1.35).toString('utf-8');
    assert.equal(svgNoLabel.includes('text-anchor="middle"'), false);
  });

  it('renderEditorialFactsInfogramScene genera JPEG 1080x1920 limpio para la escena de puntos clave', async () => {
    const work = join(tmpdir(), `cholofino-pr54-infogram-${Date.now()}`);
    mkdirSync(work, { recursive: true });
    try {
      const outJpg = resolve(work, 'facts_card.jpg');
      const ok = await renderEditorialFactsInfogramScene({
        outPath: outJpg,
        badge: 'Energía',
        title: 'Centrosur inicia mantenimiento programado en subestación de Ordóñez Lasso',
        locationLabel: 'Av. Ordóñez Lasso, Cuenca',
        keyPoints: [
          'Las maniobras técnicas arrancaron a las 06:00 de este domingo.',
          'Se redistribuyó la carga para evitar cortes prolongados en sectores cercanos.',
        ],
        isUrgent: false,
        fonts: loadFonts(),
      });
      assert.equal(ok, true);
      assert.ok(existsSync(outJpg));
      const meta = await sharp(outJpg).metadata();
      assert.equal(meta.width, 1080);
      assert.equal(meta.height, 1920);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('cierra todas las variantes habladas con cholofino.com, pronuncia sin elisiones y anima logo + redes con paralaje horizontal', () => {
    assert.ok(/cholofino\.com/i.test(CHOLOFINO_OUTRO_TEXT));
    assert.ok(CHOLOFINO_OUTRO_VARIANTS.every((v) => /cholofino\.com/i.test(v)));

    const spoken = toTtsSpokenText('Para más noticias, visita nuestra página web cholofino.com.');
    assert.equal(spoken, 'Para más noticias, visita nuestra página web: Cholo Fino, punto com.');
    assert.equal(toTtsSpokenText('Cholofino Noticias'), 'Cholo Fino Noticias');

    const propsWithLogo = buildNewsReelProps({
      title: 'Nota de prueba con logo',
      hook: 'Titular breve',
      sourceName: 'Cholofino',
      badge: 'Cuenca',
      zone: 'Cuenca',
      keyPoints: ['Punto uno de prueba.', 'Punto dos de prueba.'],
      photoPaths: ['/tmp/a.jpg', '/tmp/b.jpg'],
      totalDurationSec: 16,
      bodyNarration: 'Cuerpo breve.',
      outroNarration: CHOLOFINO_OUTRO_TEXT,
      bodyDurationSec: 11,
      outroStartSec: 11.2,
      outroDurationSec: 4.2,
      mixedAudioPath: '/tmp/audio.mp3',
      logoPath: '/tmp/cholofino-logo-512.png',
    });
    assert.equal(propsWithLogo.logoPath, '/tmp/cholofino-logo-512.png');

    const rendererSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/pipeline/src/media/editorialLiteRenderer.ts'),
      'utf-8'
    );
    assert.ok(rendererSrc.includes('ed_outro_veil.png'));
    assert.ok(rendererSrc.includes('ed_outro_logo.png'));
    assert.ok(rendererSrc.includes('ed_outro_brand.png'));
    assert.ok(rendererSrc.includes('ed_outro_socials.png'));
    assert.ok(rendererSrc.includes('Facebook'));
    assert.ok(rendererSrc.includes('Messenger'));
    assert.ok(rendererSrc.includes('Instagram'));
    assert.ok(rendererSrc.includes('fitsWithoutLoop'));
    assert.equal(rendererSrc.includes('ed_outro_cta_sub.png'), false);

    const remotionSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/video-remotion/src/NewsReel.tsx'),
      'utf-8'
    );
    assert.ok(remotionSrc.includes('OutroScrollParallaxCta'));
    assert.ok(remotionSrc.includes('Instagram'));
    assert.ok(remotionSrc.includes('Messenger'));

    const slugAstroSrc = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/noticias/[slug].astro'),
      'utf-8'
    );
    assert.ok(slugAstroSrc.includes('cholofinoHorizontalScrollReveal'));
    assert.ok(slugAstroSrc.includes('cholofinoHorizontalParallaxFast'));
    assert.ok(slugAstroSrc.includes('cholofino-logo-512.png'));
    assert.ok(slugAstroSrc.includes('Instagram'));
    assert.ok(slugAstroSrc.includes('prefers-reduced-motion: reduce'));
    assert.equal(slugAstroSrc.includes('define:vars'), false);
  });
});
