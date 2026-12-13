import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { buildExtractiveArticle } from '../ai/paraphraser.js';
import {
  EditorialCardGenerator,
  selectEditorialCardVariant,
  splitBicolorHeadline,
  type EditorialCardVariant,
} from '../media/cardGenerator.js';
import { buildNewsReelProps } from '../media/remotionBridge.js';
import { composeSocialCaption, formatExternalSourceLine } from '../publish/fbPublisher.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');

describe('Rediseño de tarjetas Cholofino (3 estilos) y atribución limpia en descripción FB', () => {
  it('selecciona variantes editoriales según urgencia, categoría y text-plate sin repetirse', () => {
    assert.equal(
      selectEditorialCardVariant({
        slug: '2026-12-10-dinased-asalto-cuenca',
        title: 'DINASED investiga asalto y fallecimiento en el centro de Cuenca',
        categoryLabel: 'Actualidad',
      }),
      'impact-bicolor'
    );

    assert.equal(
      selectEditorialCardVariant({
        slug: '2026-12-10-corte-emov-via',
        title: 'Operativo EMOV y cierre en el distribuidor de Gapal',
        categoryLabel: 'Actualidad',
        isTextPlateCover: true,
      }),
      'impact-bicolor'
    );

    assert.equal(
      selectEditorialCardVariant({
        slug: '2026-12-10-bomberos-allana',
        title: 'Diligencias administrativas en institución cantonal del Azuay',
        categoryLabel: 'Política',
        isTextPlateCover: true,
      }),
      'editorial-light'
    );

    assert.equal(
      selectEditorialCardVariant({
        slug: '2026-12-10-teatro-sucre',
        title: 'Teatro Sucre abre agenda escénica de diciembre en Cuenca',
        categoryLabel: 'Cultura',
      }),
      'editorial-light'
    );
  });

  it('resalta entre 15% y 60% de palabras clave en splitBicolorHeadline sin destacar artículos sueltos', () => {
    const tokens = splitBicolorHeadline('Suspenden clases presenciales y cierran 3 vías en Cuenca');
    assert.ok(tokens.length >= 6);
    const highlighted = tokens.filter((t) => t.highlight);
    const ratio = highlighted.length / tokens.length;
    assert.ok(ratio >= 0.15 && ratio <= 0.6, `Ratio inesperado: ${ratio}`);
    assert.ok(tokens.some((t) => t.text === 'CUENCA' && t.highlight));
    assert.ok(tokens.some((t) => t.text === '3' && t.highlight));
    assert.equal(tokens.find((t) => t.text === 'Y')?.highlight, false);
    assert.equal(tokens.find((t) => t.text === 'EN')?.highlight, false);
  });

  it('renderiza los 3 estilos FB (1080x1350) y Story (1080x1920) sin mencionar vercel.app ni fuentes externas', async () => {
    const tmpRoot = join(tmpdir(), `cholofino-cards-${Date.now()}`);
    const webPublicDir = resolve(tmpRoot, 'apps/web/public');
    const imagesDir = resolve(webPublicDir, 'images');
    mkdirSync(imagesDir, { recursive: true });

    try {
      const logoSrc = resolve(REPO_ROOT, 'apps/web/public/images/cholofino-logo-512.png');
      if (existsSync(logoSrc)) {
        const logoBuf = readFileSync(logoSrc);
        await sharp(logoBuf).png().toFile(resolve(imagesDir, 'cholofino-logo-512.png'));
      }

      const photoSrcPath = resolve(tmpRoot, 'sample-photo.jpg');
      await sharp({
        create: { width: 1400, height: 1100, channels: 3, background: { r: 26, g: 52, b: 84 } },
      })
        .jpeg({ quality: 88 })
        .toFile(photoSrcPath);

      const gen = new EditorialCardGenerator(webPublicDir);
      const variants: EditorialCardVariant[] = ['editorial-dark', 'impact-bicolor', 'editorial-light'];
      for (const variant of variants) {
        const res = await gen.generateArticleMedia({
          slug: `2026-12-10-test-${variant}`,
          title: 'Intercambiador de Gapal arranca obra en Cuenca con inversión de USD 14 millones',
          summary: 'Desvíos escalonados regirán desde enero en el acceso sur de la autopista.',
          category: 'actualidad',
          categoryLabel: variant === 'editorial-light' ? 'Cultura' : 'Actualidad',
          zone: 'Cuenca',
          sourceName: 'Diario El Mercurio',
          publishedLabel: '10 dic 2026',
          sourcePhotoOverride: photoSrcPath,
          templateOverride: variant,
          keyPoints: ['Obra arranca en enero.', 'Desvíos en 3 carriles.', 'Inversión de USD 14 millones.'],
        });

        const fbMeta = await sharp(readFileSync(res.fbCardAbsolutePath)).metadata();
        assert.equal(fbMeta.width, 1080);
        assert.equal(fbMeta.height, 1350);
        assert.ok(readFileSync(res.fbCardAbsolutePath).byteLength < 450_000);

        const storyMeta = await sharp(readFileSync(res.storyCardAbsolutePath)).metadata();
        assert.equal(storyMeta.width, 1080);
        assert.equal(storyMeta.height, 1920);
        assert.ok(readFileSync(res.storyCardAbsolutePath).byteLength < 450_000);
      }

      const cardGenSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/cardGenerator.ts'), 'utf-8');
      assert.equal(cardGenSrc.includes('CHOLOFINO-NOTICIAS.VERCEL.APP'), false);
      assert.equal(cardGenSrc.includes('input.sourceName'), false);
    } finally {
      try {
        rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
      } catch {
        // Mejor esfuerzo en limpieza Windows TMP (libvips puede retener descriptor brevemente)
      }
    }
  });

  it('omite medios externos en extractivo y video chrome, acreditándolos solo en descripción FB', () => {
    const extractive = buildExtractiveArticle({
      sourceId: 'el-mercurio',
      sourceName: 'Diario El Mercurio',
      sourceType: 'verified-media',
      defaultCategory: 'actualidad',
      defaultZone: 'Cuenca',
      title: 'Cierre nocturno en la autopista Cuenca-Azogues por mantenimiento',
      link: 'https://elmercurio.example/nota',
      publishedAt: '2026-12-10T12:00:00.000Z',
      rawSummary: 'La vía tendrá paso restringido entre las 22:00 y las 04:00 por trabajos viales.',
      publisherLabel: 'Diario El Mercurio',
    });

    const combinedText = [
      extractive.title,
      extractive.summary,
      ...extractive.keyPoints,
      ...extractive.bodyParagraphs,
      ...(extractive.factBox || []).map((f) => `${f.label}: ${f.value}`),
    ].join(' ');
    assert.equal(combinedText.includes('El Mercurio'), false);

    const props = buildNewsReelProps({
      title: 'Cierre nocturno en la autopista Cuenca-Azogues',
      hook: 'Paso restringido desde esta noche.',
      sourceName: 'Diario El Mercurio',
      badge: 'Vialidad',
      zone: 'Cuenca',
      keyPoints: ['Trabajos nocturnos de 22:00 a 04:00.'],
      photoPaths: ['/tmp/1.jpg', '/tmp/2.jpg'],
      totalDurationSec: 18,
      bodyNarration: 'Paso restringido en Cuenca.',
      outroNarration: 'Esto fue Cholofino Noticias.',
      bodyDurationSec: 14,
      outroStartSec: 14.2,
      outroDurationSec: 3.2,
      mixedAudioPath: '/tmp/audio.mp3',
    });
    assert.equal(props.sourceLabel, 'Cholofino Noticias · Cuenca');
    assert.equal(
      props.scenes.some((s) => s.lowerThird?.role.includes('El Mercurio')),
      false
    );

    assert.equal(formatExternalSourceLine('Diario El Mercurio / Redacción Cholofino'), '\n\n📌 Fuente: Diario El Mercurio');
    assert.equal(formatExternalSourceLine('Redacción Cholofino / Radar DINASED'), '');

    const prevCommentOnly = process.env.FB_COMMENT_ONLY_LINK;
    try {
      process.env.FB_COMMENT_ONLY_LINK = 'false';
      const withExternal = composeSocialCaption(
        'Paso restringido en la autopista Cuenca-Azogues.',
        'https://cholofino.com/noticias/via/',
        '#Cuenca #CholofinoNoticias',
        'actualidad',
        'Diario El Mercurio / Unsión TV (YouTube)'
      );
      assert.ok(withExternal.includes('📌 Fuente: Diario El Mercurio · Unsión TV'));

      const withoutExternal = composeSocialCaption(
        'Investigación propia sobre el Tranvía de Cuenca.',
        'https://cholofino.com/noticias/tranvia/',
        '#Cuenca #CholofinoNoticias',
        'actualidad',
        'Redacción Cholofino'
      );
      assert.equal(withoutExternal.includes('📌 Fuente:'), false);
    } finally {
      if (prevCommentOnly === undefined) delete process.env.FB_COMMENT_ONLY_LINK;
      else process.env.FB_COMMENT_ONLY_LINK = prevCommentOnly;
    }
  });
});
