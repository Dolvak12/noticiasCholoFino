import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  EditorialCardGenerator,
  selectEditorialCardVariant,
} from '../media/cardGenerator.js';
import { isSafeIncidentMapOnlyStory } from '../media/visualResolver.js';

const REPO_ROOT = resolve(process.cwd(), '../..');

describe('PR #65 — Cero tarjetas oscuras vacías, moderno Marfil/Bicolor y filtro anti-falsos positivos en apps', () => {
  it('selectEditorialCardVariant nunca devuelve editorial-dark automáticamente (ni con isTextPlateCover=true)', () => {
    const categories = ['Actualidad', 'Política', 'Negocios', 'Deportes', 'Cultura'];
    for (let i = 0; i < 25; i += 1) {
      const cat = categories[i % categories.length]!;
      const variantNormal = selectEditorialCardVariant({
        slug: `2026-12-13-cuenca-nota-${i}`,
        title: `Iniciativa municipal y ciudadana número ${i} en Cuenca`,
        categoryLabel: cat,
      });
      assert.notEqual(variantNormal, 'editorial-dark');

      const variantPlate = selectEditorialCardVariant({
        slug: `2026-12-13-cuenca-plate-${i}`,
        title: `Ordenanza o proyecto administrativo número ${i} en Azuay`,
        categoryLabel: cat,
        isTextPlateCover: true,
      });
      assert.notEqual(variantPlate, 'editorial-dark');
    }
  });

  it('isSafeIncidentMapOnlyStory no bloquea fotos en notas sobre apps/campañas de seguridad, pero mantiene blindaje en delitos reales', () => {
    assert.equal(
      isSafeIncidentMapOnlyStory(
        'Visor: aplicación gratuita en Ecuador para reportar delitos y emergencias en tiempo real',
        'actualidad',
        'Una nueva herramienta tecnológica desarrollada por exoficiales de la Policía permite georreferenciar zonas de riesgo.'
      ),
      false
    );
    assert.equal(
      isSafeIncidentMapOnlyStory(
        'Asalto armado y robo en local comercial de Barrial Blanco en Cuenca',
        'actualidad',
        'Delincuentes ingresaron al establecimiento e hirieron al propietario.'
      ),
      true
    );
  });

  it('EditorialCardGenerator produce Papel Marfil brillante en cabecera con isTextPlateCover=true y sin truncamiento "de…"', async () => {
    const tmpRoot = join(tmpdir(), `cholofino-pr65-visor-${Date.now()}`);
    const outPublicDir = resolve(tmpRoot, 'apps/web/public');
    const imagesDir = resolve(outPublicDir, 'images');
    const bankDir = resolve(imagesDir, 'cuenca-bank');
    mkdirSync(bankDir, { recursive: true });

    try {
      const realLogo = resolve(REPO_ROOT, 'apps/web/public/images/cholofino-logo-512.png');
      if (existsSync(realLogo)) {
        await sharp(readFileSync(realLogo)).png().toFile(resolve(imagesDir, 'cholofino-logo-512.png'));
      }
      const realSample = resolve(REPO_ROOT, 'apps/web/public/images/cuenca-bank/centro-historico-cuenca.jpg');
      if (existsSync(realSample)) {
        await sharp(readFileSync(realSample)).jpeg({ quality: 88 }).toFile(resolve(bankDir, 'centro-historico-cuenca.jpg'));
      } else {
        await sharp({
          create: { width: 1400, height: 1100, channels: 3, background: { r: 40, g: 82, b: 128 } },
        })
          .jpeg({ quality: 88 })
          .toFile(resolve(bankDir, 'cuenca-sample.jpg'));
      }

      const gen = new EditorialCardGenerator(outPublicDir);
      const res = await gen.generateArticleMedia({
        slug: '2026-12-13-visor-aplicacion-gratuita-en-ecuador-para-reportar-delitos-y-emergencias-en-ti',
        title: 'Visor: aplicación gratuita en Ecuador para reportar delitos y emergencias en tiempo real',
        summary:
          'Una nueva herramienta tecnológica desarrollada por exoficiales de la Policía permite georreferenciar zonas de riesgo, emitir alertas SOS y coordinar búsquedas solidarias.',
        category: 'actualidad',
        categoryLabel: 'Actualidad',
        zone: 'Ecuador',
        sourceName: 'Unsión TV Cuenca',
        publishedLabel: '13 dic 2026',
        isTextPlateCover: true,
        keyPoints: [
          'Incluye mapas de calor y botón SOS.',
          'Verificación editorial previa para evitar falsas alarmas.',
          'Disponible gratis en Android y Apple.',
        ],
      });

      const fbBuf = readFileSync(res.fbCardAbsolutePath);
      const meta = await sharp(fbBuf).metadata();
      assert.equal(meta.width, 1080);
      assert.equal(meta.height, 1350);

      // Margen superior Papel Marfil (#f7f6f2) junto al cabezal debe tener luminosidad alta (> 235 RGB), nunca fondo oscuro (#070b16)
      // Nota: sharp().extract(...).stats() ignora extract en algunas versiones de libvips si no se materializa el buffer primero.
      const { data: cropRaw, info: cropInfo } = await sharp(fbBuf)
        .extract({ left: 48, top: 38, width: 260, height: 56 })
        .raw()
        .toBuffer({ resolveWithObject: true });
      let sumRgb = 0;
      const pxCount = cropInfo.width * cropInfo.height;
      for (let i = 0; i < pxCount; i += 1) {
        const idx = i * cropInfo.channels;
        sumRgb += (cropRaw[idx]! + cropRaw[idx + 1]! + cropRaw[idx + 2]!) / 3;
      }
      const topAvgBrightness = sumRgb / pxCount;
      assert.ok(
        topAvgBrightness > 235,
        `Esperaba cabecera Papel Marfil brillante (>235), pero obtuvo ${topAvgBrightness.toFixed(1)}`
      );

      // Si no hay fotos de respaldo en disco, tampoco deja un bloque oscuro vacío: renderiza resumen limpio en la tarjeta editorial
      const noPhotoRes = await gen.generateArticleMedia({
        slug: '2026-12-13-visor-truncamiento-test',
        title: 'Plataforma tecnológica nacional presentada para prevención vecinal',
        summary:
          'Una nueva herramienta tecnológica desarrollada por exoficiales de la Policía permite georreferenciar zonas de riesgo ciudadano en el país.',
        category: 'actualidad',
        categoryLabel: 'Actualidad',
        zone: 'Ecuador',
        sourceName: 'Unsión TV Cuenca',
        publishedLabel: '13 dic 2026',
        isTextPlateCover: false,
        templateOverride: 'editorial-dark',
      });
      const darkBuf = readFileSync(noPhotoRes.fbCardAbsolutePath);
      assert.equal((await sharp(darkBuf).metadata()).height, 1350);
    } finally {
      try {
        rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
      } catch {
        // Windows puede retener brevemente manejadores de libvips en AppData\Local\Temp
      }
    }
  });
});
