import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { renderNewsReelEditorialLite } from '../media/editorialLiteRenderer.js';
import { buildSharpPinSvg } from '../media/osmMapGenerator.js';
import { prepareSceneImageForRemotion, type RemotionNewsReelProps } from '../media/remotionBridge.js';
import { loadFonts } from '../media/videoGenerator.js';

describe('PR #70 · Mapas nítidos 1:1 en video vertical y telemetría sin doble pin', () => {
  it('encuadra mapas horizontales 16:9 en tarjeta nítida sin estirar 4x y recorta el encabezado superior', async () => {
    const work = mkdtempSync(join(tmpdir(), 'cholofino-pr70-card-'));
    try {
      const srcMap = resolve(work, 'sample-map.webp');
      const outJpg = resolve(work, 'framed-map.jpg');

      const topRedBanner = Buffer.alloc(1200 * 140 * 3);
      for (let i = 0; i < topRedBanner.length; i += 3) {
        topRedBanner[i] = 220;
        topRedBanner[i + 1] = 20;
        topRedBanner[i + 2] = 20;
      }
      await sharp({
        create: { width: 1200, height: 675, channels: 3, background: { r: 210, g: 225, b: 195 } },
      })
        .composite([{ input: topRedBanner, raw: { width: 1200, height: 140, channels: 3 }, left: 0, top: 0 }])
        .webp({ quality: 92 })
        .toFile(srcMap);

      await prepareSceneImageForRemotion({
        sourcePath: srcMap,
        outPath: outJpg,
        cropTopMapHeader: true,
      });

      const { data, info } = await sharp(outJpg).raw().toBuffer({ resolveWithObject: true });
      assert.equal(info.width, 1080);
      assert.equal(info.height, 1920);

      // Margen superior oscurecido/desenfocado (~30% brillo): canal G muy por debajo de la tarjeta central
      const topIdx = (120 * info.width + 540) * info.channels;
      // Centro de la tarjeta encuadrada (y=640): conserva alta luminancia original sin estiramiento
      const cardIdx = (640 * info.width + 540) * info.channels;
      assert.ok(
        data[cardIdx + 1] > 160 && data[topIdx + 1] < 95,
        `Se esperaba tarjeta nítida (G=${data[cardIdx + 1]}) sobre fondo oscuro (G=${data[topIdx + 1]})`
      );
      // Encabezado rojo removido (verde dominante respecto a rojo en y=20)
      const headerProbeIdx = (20 * info.width + 540) * info.channels;
      assert.ok(data[headerProbeIdx + 1] > data[headerProbeIdx]);
    } finally {
      try {
        rmSync(work, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
      } catch {
        // mejor esfuerzo limpiando archivos temporales en Windows
      }
    }
  });

  it('renderNewsReelEditorialLite genera ed_map_pulse.png como píldora telemétrica compacta sin doble diana', async () => {
    const work = mkdtempSync(join(tmpdir(), 'cholofino-pr70-pulse-'));
    try {
      const coverPath = resolve(work, 'cover.jpg');
      const mapPath = resolve(work, 'cuenca_map.jpg');
      const outroPath = resolve(work, 'outro.jpg');
      const audioMp3 = resolve(work, 'voice.mp3');
      const renderDir = resolve(work, 'render');
      const outMp4 = resolve(work, 'out.mp4');
      mkdirSync(renderDir, { recursive: true });

      await Promise.all([
        sharp({ create: { width: 1080, height: 1920, channels: 3, background: { r: 24, g: 38, b: 56 } } })
          .jpeg()
          .toFile(coverPath),
        sharp({ create: { width: 1080, height: 1920, channels: 3, background: { r: 30, g: 52, b: 44 } } })
          .jpeg()
          .toFile(mapPath),
        sharp({ create: { width: 1080, height: 1920, channels: 3, background: { r: 18, g: 24, b: 36 } } })
          .jpeg()
          .toFile(outroPath),
      ]);

      execFileSync(
        'ffmpeg',
        ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '7.5', '-q:a', '6', audioMp3],
        { stdio: 'pipe' }
      );

      const props: RemotionNewsReelProps = {
        hook: 'Obras viales avanzan en Cuenca',
        sourceLabel: 'Cholofino Noticias · Cuenca',
        badgeLabel: 'Movilidad',
        isUrgent: false,
        scenes: [
          { imagePath: coverPath, durationSec: 2.3 },
          { imagePath: mapPath, durationSec: 2.8 },
          { imagePath: outroPath, durationSec: 2.4 },
        ],
        captions: [
          { word: 'Cuenca', start: 0.2, end: 0.9 },
          { word: 'avanza', start: 1.0, end: 1.8 },
        ],
        outroStartSec: 5.1,
        audioPath: audioMp3,
      };

      const res = await renderNewsReelEditorialLite({
        props,
        workDir: renderDir,
        outMp4Path: outMp4,
        fonts: loadFonts(),
        fps: 20,
      });

      assert.ok(existsSync(res.outputPath));
      const pulsePath = resolve(renderDir, 'ed_map_pulse.png');
      assert.ok(existsSync(pulsePath));
      const pulseMeta = await sharp(pulsePath).metadata();
      assert.ok((pulseMeta.width ?? 0) >= 300, `Ancho esperado >= 300px, obtenido ${pulseMeta.width}`);
      assert.ok((pulseMeta.height ?? 999) <= 90, `Alto esperado <= 90px, obtenido ${pulseMeta.height}`);
    } finally {
      try {
        rmSync(work, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
      } catch {
        // mejor esfuerzo limpiando archivos temporales en Windows
      }
    }
  });

  it('buildSharpPinSvg aplica radios estilizados no sobredimensionados y mantiene cx/cy y etiqueta', () => {
    const svg = buildSharpPinSvg(1240, 2200, 620, 820, 1, 'Barrial Blanco').toString('utf-8');
    assert.ok(svg.includes('<svg width="1240" height="2200"'));
    assert.ok(svg.includes('cx="620" cy="820" r="62"'));
    assert.ok(svg.includes('cx="620" cy="820" r="35"'));
    assert.ok(svg.includes('cx="620" cy="820" r="13"'));
    assert.ok(svg.includes('Barrial Blanco'));
  });
});
