import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import {
  EditorialCardGenerator,
  splitBicolorHeadline,
} from '../media/cardGenerator.js';
import {
  DEFAULT_SOCIAL_VISUAL_MEMORY,
  syncSocialVisualMemoryFromOutbox,
} from '../media/visualBrandMemory.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');
const read = (p: string) => readFileSync(resolve(REPO_ROOT, p), 'utf-8');

describe('PR #151 — Cero azulado-negro con rojos, memoria visual autoaprendible, fixes tipográficos y GEO', () => {
  it('elimina paletas azulado-negro prohibidas en global.css, Header, NewsCard, cardGenerator y videoGenerator', () => {
    const banned = ['#0b1120', '#111827', '#182235', 'rgba(7, 11, 22', 'rgba(15, 23, 42'];
    const files = [
      'apps/web/src/styles/global.css',
      'apps/web/src/components/Header.astro',
      'apps/web/src/components/NewsCard.astro',
      'apps/pipeline/src/media/cardGenerator.ts',
      'apps/pipeline/src/media/videoGenerator.ts',
    ];

    for (const relPath of files) {
      const src = read(relPath).toLowerCase();
      for (const token of banned) {
        assert.equal(
          src.includes(token),
          false,
          `Se encontró paleta prohibida "${token}" en ${relPath}`
        );
      }
    }
  });

  it('corrige falso positivo "ETAPA" en titulares comunes pero mantiene el resaltado institucional', () => {
    const sportsTokens = splitBicolorHeadline(
      'Jorge Sampaoli anuncia acciones legales contra L’Équipe por acusación sobre su etapa en el Marsella'
    );
    const sportsEtapa = sportsTokens.find((t) => t.text === 'ETAPA');
    assert.ok(sportsEtapa, 'Debe existir el token ETAPA en el titular deportivo');
    assert.equal(sportsEtapa.highlight, false, 'No debe resaltar la palabra común "etapa"');

    const utilityTokens = splitBicolorHeadline(
      'ETAPA EP anuncia corte de agua en Monay en Cuenca'
    );
    const utilityEtapa = utilityTokens.find((t) => t.text === 'ETAPA');
    assert.ok(utilityEtapa, 'Debe existir el token ETAPA en el titular de agua');
    assert.equal(utilityEtapa.highlight, true, 'Debe resaltar la sigla institucional ETAPA');
  });

  it('normaliza guiones Unicode en títulos y renderiza FB (1080x1350), Story (1080x1920) y Carrusel sin tinte azulado-negro dominante', async () => {
    const cardGenSrc = read('apps/pipeline/src/media/cardGenerator.ts');
    assert.ok(cardGenSrc.includes('\\u2010-\\u2015\\u2212'));

    const tmpRoot = join(tmpdir(), `cholofino-pr151-cards-${Date.now()}`);
    const webPublicDir = resolve(tmpRoot, 'apps/web/public');
    const imagesDir = resolve(webPublicDir, 'images');
    const carouselDir = resolve(tmpRoot, 'carousel');
    mkdirSync(imagesDir, { recursive: true });
    mkdirSync(carouselDir, { recursive: true });

    try {
      const logoSrc = resolve(REPO_ROOT, 'apps/web/public/images/cholofino-logo-512.png');
      if (existsSync(logoSrc)) {
        await sharp(readFileSync(logoSrc)).png().toFile(resolve(imagesDir, 'cholofino-logo-512.png'));
      }

      // Foto neutral cálida tipo paisaje urbano diurno
      const photoPath = resolve(tmpRoot, 'sample-warm.jpg');
      await sharp({
        create: { width: 1400, height: 1100, channels: 3, background: { r: 158, g: 148, b: 132 } },
      })
        .jpeg({ quality: 88 })
        .toFile(photoPath);

      const gen = new EditorialCardGenerator(webPublicDir);

      const lightRes = await gen.generateArticleMedia({
        slug: '2026-12-20-via-e582-molleturo-test',
        title: 'Vía E582 Cuenca\u2011Molleturo cerrada en km 95',
        summary: 'Deslizamiento de material bloquea el paso vehicular desde la madrugada.',
        category: 'actualidad',
        categoryLabel: 'Actualidad',
        zone: 'Cuenca',
        sourceName: 'Fuente Test',
        publishedLabel: '20 dic 2026',
        sourcePhotoOverride: photoPath,
        templateOverride: 'editorial-light',
        carouselOutDir: carouselDir,
        keyPoints: [
          'Cierre total en el kilómetro 95 de la vía E582.',
          'Maquinaria evalúa estabilidad del talud.',
          'Se recomienda usar la ruta alterna Zhud-Cochancay.',
        ],
        factBox: [{ label: 'Sector', value: 'km 95 · E582' }],
      });

      const fbMeta = await sharp(readFileSync(lightRes.fbCardAbsolutePath)).metadata();
      assert.equal(fbMeta.width, 1080);
      assert.equal(fbMeta.height, 1350);

      const storyMeta = await sharp(readFileSync(lightRes.storyCardAbsolutePath)).metadata();
      assert.equal(storyMeta.width, 1080);
      assert.equal(storyMeta.height, 1920);

      assert.ok(lightRes.carouselAbsolutePaths && lightRes.carouselAbsolutePaths.length >= 4);
      const slide2Buf = readFileSync(lightRes.carouselAbsolutePaths[1]!);
      const { data: slide2Px, info: slide2Info } = await sharp(slide2Buf)
        .extract({ left: 80, top: 220, width: 220, height: 120 })
        .raw()
        .toBuffer({ resolveWithObject: true });
      let sumSlide2 = 0;
      const nPx2 = slide2Info.width * slide2Info.height;
      for (let i = 0; i < nPx2; i += 1) {
        const o = i * slide2Info.channels;
        sumSlide2 += (slide2Px[o]! + slide2Px[o + 1]! + slide2Px[o + 2]!) / 3;
      }
      assert.ok(sumSlide2 / nPx2 > 225, `Lámina 2 de carrusel debe ser papel marfil claro, promedio=${(sumSlide2 / nPx2).toFixed(1)}`);

      // Story CTA inferior debe ser papel marfil claro, no azul marino (zona libre entre texto y dominio)
      const { data: ctaPx, info: ctaInfo } = await sharp(readFileSync(lightRes.storyCardAbsolutePath))
        .extract({ left: 460, top: 1712, width: 200, height: 32 })
        .raw()
        .toBuffer({ resolveWithObject: true });
      let sumCta = 0;
      const nCta = ctaInfo.width * ctaInfo.height;
      for (let i = 0; i < nCta; i += 1) {
        const o = i * ctaInfo.channels;
        sumCta += (ctaPx[o]! + ctaPx[o + 1]! + ctaPx[o + 2]!) / 3;
      }
      assert.ok(sumCta / nCta > 220, `CTA de Story debe ser papel marfil claro, promedio=${(sumCta / nCta).toFixed(1)}`);

      // Impact-bicolor inferior no debe tener sesgo azulado (B no supera a R+12 en promedio)
      const impactRes = await gen.generateArticleMedia({
        slug: '2026-12-20-alerta-seguridad-cuenca-test',
        title: 'Alerta de operativo de emergencia en el centro de Cuenca',
        summary: 'Despliegue preventivo en el sector céntrico.',
        category: 'actualidad',
        categoryLabel: 'Actualidad',
        zone: 'Cuenca',
        sourceName: 'Fuente Test',
        publishedLabel: '20 dic 2026',
        sourcePhotoOverride: photoPath,
        templateOverride: 'impact-bicolor',
      });
      const { data: impPx, info: impInfo } = await sharp(readFileSync(impactRes.fbCardAbsolutePath))
        .extract({ left: 40, top: 1260, width: 220, height: 60 })
        .raw()
        .toBuffer({ resolveWithObject: true });
      let rSum = 0;
      let bSum = 0;
      const nImp = impInfo.width * impInfo.height;
      for (let i = 0; i < nImp; i += 1) {
        const o = i * impInfo.channels;
        rSum += impPx[o]!;
        bSum += impPx[o + 2]!;
      }
      assert.ok(
        bSum / nImp - rSum / nImp < 10,
        `Scrim inferior impact-bicolor no debe verse azulado (R=${(rSum / nImp).toFixed(1)}, B=${(bSum / nImp).toFixed(1)})`
      );
    } finally {
      try {
        rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
      } catch {
        // Windows TMP libvips handle release
      }
    }
  });

  it('syncSocialVisualMemoryFromOutbox ajusta pesos ante monotonía, bloquea editorial-dark y es idempotente', () => {
    const tmpRoot = join(tmpdir(), `cholofino-pr151-mem-${Date.now()}`);
    mkdirSync(resolve(tmpRoot, 'data'), { recursive: true });
    try {
      const memPath = resolve(tmpRoot, 'data/social-visual-memory.json');
      writeFileSync(memPath, JSON.stringify(DEFAULT_SOCIAL_VISUAL_MEMORY, null, 2), 'utf-8');

      // 10 posts con palabras de impacto => impact-bicolor > 45% => sube editorial-light
      const fakeOutbox = Array.from({ length: 10 }, (_, idx) => ({
        slug: `2026-12-20-alerta-corte-via-${idx}`,
        title: `Alerta de cierre vial y operativo ${idx} en Cuenca`,
        categoryLabel: 'Actualidad',
        status: 'done',
      }));
      writeFileSync(resolve(tmpRoot, 'data/outbox.json'), JSON.stringify(fakeOutbox, null, 2), 'utf-8');

      const first = syncSocialVisualMemoryFromOutbox(tmpRoot, { nowIso: '2026-12-20T12:00:00Z' });
      assert.equal(first.updated, true);
      assert.equal(first.reason, 'synced');
      assert.ok(first.appliedAdjustments.length > 0);

      const saved = JSON.parse(readFileSync(memPath, 'utf-8')) as typeof DEFAULT_SOCIAL_VISUAL_MEMORY;
      assert.equal(saved.variantWeights['editorial-dark'], 0);
      assert.ok(saved.variantWeights['editorial-light'] > DEFAULT_SOCIAL_VISUAL_MEMORY.variantWeights['editorial-light']);
      assert.ok(saved.bannedPalettes.includes('#0b1120'));

      const second = syncSocialVisualMemoryFromOutbox(tmpRoot, { nowIso: '2026-12-20T13:00:00Z' });
      assert.equal(second.updated, false);
      assert.equal(second.reason, 'already_synced');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('refuerza señales GEO en robots.txt.ts, BaseLayout.astro y llms.txt.ts', () => {
    const robots = read('apps/web/src/pages/robots.txt.ts');
    assert.ok(robots.includes('User-agent: GPTBot'));
    assert.ok(robots.includes('User-agent: Google-Extended'));
    assert.ok(robots.includes('User-agent: Applebot-Extended'));

    const layout = read('apps/web/src/layouts/BaseLayout.astro');
    assert.ok(layout.includes("'@type': 'GeoCoordinates'"));
    assert.ok(layout.includes('knowsAbout:'));
    assert.ok(layout.includes('content="#141413"'));

    const llms = read('apps/web/src/pages/llms.txt.ts');
    assert.ok(llms.includes('/denuncias/'));
    assert.ok(llms.includes('Red de Denuncias Ciudadanas'));
  });
});
