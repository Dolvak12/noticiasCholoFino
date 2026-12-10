import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  buildSharpPinSvg,
  computeHdMapCropBox,
} from '../media/osmMapGenerator.js';
import { prepareSceneImageForRemotion } from '../media/remotionBridge.js';
import { detectVerifiedPublicOfficials } from '../media/entityPortraitResolver.js';
import { isUnsafeFaceOrGraphicStockCandidate } from '../media/pixabayClient.js';

describe('Mapas HD 1:1 sin pixelado y rostros permitidos solo para autoridades/figuras públicas', () => {
  it('calcula recortes centrados dentro del mosaico 5x9 y genera SVG nítido en resolución final', () => {
    const webCrop = computeHdMapCropBox(1280, 2304, 640, 1152, 1200, 675);
    assert.equal(webCrop.left, 40);
    assert.equal(webCrop.top, 815);
    assert.equal(webCrop.pinInCropX, 600);
    assert.equal(webCrop.pinInCropY, 337);

    const vidCrop = computeHdMapCropBox(1280, 2304, 640, 1152, 1240, 2200);
    assert.equal(vidCrop.left, 20);
    assert.equal(vidCrop.top, 52);
    assert.equal(vidCrop.pinInCropX, 620);
    assert.equal(vidCrop.pinInCropY, 1100);

    const svg = buildSharpPinSvg(1240, 2200, vidCrop.pinInCropX, vidCrop.pinInCropY, 1.35).toString('utf-8');
    assert.ok(svg.includes('<svg width="1240" height="2200"'));
    assert.ok(svg.includes('cx="620" cy="1100"'));
  });

  it('no recorta mapas ya verticales 9:16 y sí recorta mapas horizontales 16:9 al preparar escenas', async () => {
    const work = join(tmpdir(), `cholofino-hd-map-test-${Date.now()}`);
    mkdirSync(work, { recursive: true });
    try {
      // Mapa vertical HD (1240x2200): debe conservar la franja superior azul y no sufrir recorte de 30%
      const vertSrc = resolve(work, 'vert-map.jpg');
      const vertOut = resolve(work, 'vert-out.jpg');
      const topBlue = Buffer.alloc(1240 * 300 * 3);
      for (let i = 0; i < topBlue.length; i += 3) {
        topBlue[i] = 20;
        topBlue[i + 1] = 80;
        topBlue[i + 2] = 220;
      }
      await sharp({
        create: { width: 1240, height: 2200, channels: 3, background: { r: 20, g: 40, b: 30 } },
      })
        .composite([{ input: topBlue, raw: { width: 1240, height: 300, channels: 3 }, left: 0, top: 0 }])
        .jpeg()
        .toFile(vertSrc);

      await prepareSceneImageForRemotion({
        sourcePath: vertSrc,
        outPath: vertOut,
        cropTopMapHeader: true,
      });
      const vertMeta = await sharp(vertOut).metadata();
      assert.equal(vertMeta.width, 1080);
      assert.equal(vertMeta.height, 1920);
      const { data: vData, info: vInfo } = await sharp(vertOut).raw().toBuffer({ resolveWithObject: true });
      const topPx = (20 * vInfo.width + 540) * vInfo.channels;
      assert.ok(vData[topPx + 2] > 150, `Se esperaba conservar franja superior azul en mapa vertical, blue=${vData[topPx + 2]}`);

      // Mapa horizontal 16:9 (1200x675): sí debe recortar el banner superior UBICACIÓN
      const horizSrc = resolve(work, 'horiz-map.webp');
      const horizOut = resolve(work, 'horiz-out.jpg');
      const topRedBanner = Buffer.alloc(1200 * 140 * 3);
      for (let i = 0; i < topRedBanner.length; i += 3) {
        topRedBanner[i] = 230;
        topRedBanner[i + 1] = 20;
        topRedBanner[i + 2] = 20;
      }
      await sharp({
        create: { width: 1200, height: 675, channels: 3, background: { r: 15, g: 120, b: 45 } },
      })
        .composite([{ input: topRedBanner, raw: { width: 1200, height: 140, channels: 3 }, left: 0, top: 0 }])
        .webp()
        .toFile(horizSrc);

      await prepareSceneImageForRemotion({
        sourcePath: horizSrc,
        outPath: horizOut,
        cropTopMapHeader: true,
      });
      const { data: hData, info: hInfo } = await sharp(horizOut).raw().toBuffer({ resolveWithObject: true });
      const hTopPx = (20 * hInfo.width + 540) * hInfo.channels;
      assert.ok(hData[hTopPx + 1] > hData[hTopPx], 'Debe recortar franja superior en mapa horizontal 16:9');
    } finally {
      try {
        if (existsSync(work)) rmSync(work, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
      } catch {
        // mejor esfuerzo
      }
    }
  });

  it('habilita rostros verificados de autoridades/figuras públicas en delitos graves y bloquea ciudadanos privados', () => {
    const mayorCrime = detectVerifiedPublicOfficials(
      'Fiscalía vincula al alcalde Cristian Zamora en investigación por peculado en Cuenca',
      ['cuenca', 'fiscalia'],
      'La diligencia judicial analiza contratos municipales.'
    );
    assert.ok(mayorCrime.includes('Cristian Zamora'));

    const titledOfficial = detectVerifiedPublicOfficials(
      'Procesan a la asambleísta Sofía Andrade por presunto tráfico de influencias',
      ['ecuador'],
      'La audiencia se realizó en Quito.'
    );
    assert.ok(titledOfficial.includes('Sofía Andrade'));

    const privateCrime = detectVerifiedPublicOfficials(
      'Cuenca: Sentencian a 13 años de prisión a adulto mayor por abuso sexual',
      ['cuenca', 'justicia'],
      'Un tribunal de Azuay dictó sentencia contra Juan Carlos Rojas.'
    );
    assert.equal(privateCrime.length, 0);

    assert.equal(isUnsafeFaceOrGraphicStockCandidate('Bible, book, scripture, holy-book'), true);
  });
});
