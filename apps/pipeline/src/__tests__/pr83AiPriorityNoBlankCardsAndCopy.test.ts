import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  EditorialCardGenerator,
  isSyntheticDarkBackdropPath,
} from '../media/cardGenerator.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const read = (p: string) => readFileSync(resolve(REPO_ROOT, p), 'utf-8');

describe('PR #83 — Denuncias copy suave, cero tarjetas oscuras vacías, prioridad IA y sitemap dedup', () => {
  it('suaviza el aviso de denuncias manteniendo alerta por teléfonos/cédulas', () => {
    const src = read('apps/web/src/pages/denuncias.astro');
    assert.equal(src.includes('Sin nombres, placas ni teléfonos de otras personas.'), false);
    assert.ok(src.includes('Evita incluir números de teléfono o cédulas'));
    assert.ok(src.includes('nuestra redacción los protege antes de publicar'));
  });

  it('EditorialCardGenerator ignora fondos sintéticos *-vid-primary.jpg en isTextPlateCover', async () => {
    assert.equal(isSyntheticDarkBackdropPath('/tmp/2026-12-14-nota-vid-primary.jpg'), true);
    assert.equal(isSyntheticDarkBackdropPath('/tmp/2026-12-14-nota-cover.webp'), false);

    const tmpRoot = join(tmpdir(), `cholofino-pr83-nobg-${Date.now()}`);
    const outPublicDir = resolve(tmpRoot, 'apps/web/public');
    const imagesDir = resolve(outPublicDir, 'images');
    const bankDir = resolve(imagesDir, 'cuenca-bank');
    const fallbackDir = resolve(imagesDir, 'fallbacks');
    mkdirSync(bankDir, { recursive: true });
    mkdirSync(fallbackDir, { recursive: true });

    try {
      const darkSynthPath = resolve(tmpRoot, '2026-12-14-escasez-vid-primary.jpg');
      await sharp({
        create: { width: 1080, height: 1920, channels: 3, background: { r: 10, g: 14, b: 24 } },
      })
        .jpeg({ quality: 84 })
        .toFile(darkSynthPath);

      const gen = new EditorialCardGenerator(outPublicDir);
      // Sin banco de fotos ni fallbacks, al ignorar -vid-primary.jpg renderiza la caja de resumen (nunca tarjeta vacía)
      const res = await gen.generateArticleMedia({
        slug: '2026-12-14-escasez-test-pr83',
        title: 'Cuenca: Reportan escasez de combustible Eco en gasolineras',
        summary: 'Conductores reportan falta de diésel Eco en varias estaciones de servicio de Cuenca.',
        category: 'actualidad',
        categoryLabel: 'Actualidad',
        zone: 'Cuenca',
        sourceName: 'La Voz del Tomebamba',
        publishedLabel: '14 dic 2026',
        isTextPlateCover: true,
        cardBackdropOverride: darkSynthPath,
        keyPoints: ['Falta de diésel Eco reportada hoy.', 'Sin comunicado oficial aún.'],
      });
      assert.ok(existsSync(res.fbCardAbsolutePath));
      const { data: lowerHalf, info } = await sharp(readFileSync(res.fbCardAbsolutePath))
        .extract({ left: 120, top: 450, width: 840, height: 600 })
        .raw()
        .toBuffer({ resolveWithObject: true });
      let maxLuma = 0;
      for (let i = 0; i < info.width * info.height; i += 1) {
        const idx = i * info.channels;
        const luma = (lowerHalf[idx]! + lowerHalf[idx + 1]! + lowerHalf[idx + 2]!) / 3;
        if (luma > maxLuma) maxLuma = luma;
      }
      // La caja editorial con resumen blanco debe elevar la luminancia máxima > 200 (vs. gradiente oscuro vacío < 90)
      assert.ok(maxLuma > 200, `Esperaba texto blanco legible de resumen (maxLuma > 200), obtuvo ${maxLuma.toFixed(1)}`);
    } finally {
      try {
        rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
      } catch {
        // Windows cleanup best effort
      }
    }
  });

  it('visualResolver prioriza IA antes de cuenca-bank, promueve escenas secundarias y amplía dedup dHash', () => {
    const vr = read('apps/pipeline/src/media/visualResolver.ts');
    const ai = read('apps/pipeline/src/media/aiEditorialImageGenerator.ts');
    const aiPos = vr.indexOf('generateAiEditorialImage({');
    const bankPos = vr.indexOf('selectCuencaBankPhotos({');
    assert.ok(aiPos > 0 && bankPos > 0 && aiPos < bankPos, 'IA primaria debe correr antes de selectCuencaBankPhotos');
    assert.ok(vr.includes('promotableCandidates'));
    assert.ok(vr.includes('relaxedQa: true'));
    assert.ok(vr.includes('combustible|gasolin'));
    assert.ok(vr.includes('isVisuallyDuplicate(dhash, existingCoverIndex.dhashes, 10)'));
    assert.ok(ai.includes('combustible|gasolin') && ai.includes('relaxedQa?: boolean'));
  });

  it('sitemap.xml.ts deduplica etiquetas slugificadas por artículo', () => {
    const sm = read('apps/web/src/pages/sitemap.xml.ts');
    const tagsShared = read('packages/shared/src/tags.ts');
    assert.ok(sm.includes('getTagCounts('));
    assert.ok(tagsShared.includes('const seenInItem = new Set<string>();'));
  });
});
