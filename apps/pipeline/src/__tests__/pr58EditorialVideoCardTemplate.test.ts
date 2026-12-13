import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import {
  renderEditorialFactsInfogramScene,
  truncateAtWordBoundary,
} from '../media/aiEditorialImageGenerator.js';
import { loadFonts } from '../media/videoGenerator.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

function readRepoFile(relPath: string): string {
  return readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
}

describe('PR #58 — Plantilla editorial 9:16 Marfil + Impacto Bicolor sobre foto real', () => {
  it('truncateAtWordBoundary corta por palabra completa sin partir palabras a la mitad', () => {
    const longHeadline =
      'Festival gastronómico y feria artesanal dinamizan El Barranco de Cuenca este fin de semana con conciertos';
    const cut = truncateAtWordBoundary(longHeadline, 86);
    assert.ok(cut.endsWith('…'));
    assert.ok(cut.length <= 86);
    assert.equal(/\sde\s+se…$/i.test(cut), false);
    const stem = cut.slice(0, -1);
    assert.equal(longHeadline.startsWith(stem), true);
    assert.equal(longHeadline[stem.length], ' ');
  });

  it('renderEditorialFactsInfogramScene genera láminas Marfil e Impacto Bicolor 1080x1920 con foto real', async () => {
    const work = join(tmpdir(), `cholofino-pr58-cards-${Date.now()}`);
    mkdirSync(work, { recursive: true });
    try {
      const fonts = loadFonts();
      const logoPath = resolve(REPO_ROOT, 'apps/web/public/images/cholofino-logo-512.png');
      const marfilOut = resolve(work, 'card_marfil.jpg');
      const bicolorOut = resolve(work, 'card_bicolor.jpg');

      const sampleBg = resolve(work, 'bg_sample.jpg');
      await sharp({
        create: {
          width: 1080,
          height: 1920,
          channels: 3,
          background: { r: 34, g: 58, b: 84 },
        },
      })
        .jpeg({ quality: 85 })
        .toFile(sampleBg);

      const okMarfil = await renderEditorialFactsInfogramScene({
        outPath: marfilOut,
        badge: 'Cultura',
        title: 'Festival gastronómico y feria artesanal dinamizan El Barranco de Cuenca este fin de semana',
        locationLabel: 'El Barranco, Gil Ramírez Dávalos',
        keyPoints: [
          'Participan más de cuarenta artesanos y cocinas cuencanas.',
          'Presentaciones artísticas gratuitas junto al río Tomebamba.',
        ],
        isUrgent: false,
        variant: 'editorial-light',
        backgroundPhotoPath: sampleBg,
        logoPath: existsSync(logoPath) ? logoPath : undefined,
        fonts,
      });

      const okBicolor = await renderEditorialFactsInfogramScene({
        outPath: bicolorOut,
        badge: 'Seguridad Vial',
        title: 'Cierre preventivo y desvío en la vía Cuenca-Molleturo tras deslizamiento nocturno',
        locationLabel: 'Km 49 Cuenca-Molleturo',
        keyPoints: [
          'Maquinaria vial trabaja en la limpieza desde las 05:30.',
          'Vehículos livianos toman ruta alterna por Zhud con control.',
        ],
        isUrgent: true,
        variant: 'impact-bicolor',
        backgroundPhotoPath: sampleBg,
        logoPath: existsSync(logoPath) ? logoPath : undefined,
        fonts,
      });

      assert.equal(okMarfil, true);
      assert.equal(okBicolor, true);

      for (const p of [marfilOut, bicolorOut]) {
        assert.ok(existsSync(p));
        const meta = await sharp(p).metadata();
        assert.equal(meta.width, 1080);
        assert.equal(meta.height, 1920);
      }
    } finally {
      try {
        rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
      } catch {
        // Ignorar bloqueo temporal de descriptor en Windows
      }
    }
  });

  it('aiEditorialImageGenerator y editorialLiteRenderer eliminan el look AI antiguo y protegen márgenes en zoompan', () => {
    const genSrc = readRepoFile('apps/pipeline/src/media/aiEditorialImageGenerator.ts');
    assert.ok(genSrc.includes('Playfair Display'));
    assert.ok(genSrc.includes('#f7f6f2'));
    assert.ok(genSrc.includes('truncateAtWordBoundary'));
    assert.equal(genSrc.includes('INFOGRAFÍA EDITORIAL · CHOLOFINO.COM'), false);

    const rendererSrc = readRepoFile('apps/pipeline/src/media/editorialLiteRenderer.ts');
    assert.ok(rendererSrc.includes('isGraphicPlate'));
    assert.ok(rendererSrc.includes('min(1.015,1+0.015*on/'));
  });
});
