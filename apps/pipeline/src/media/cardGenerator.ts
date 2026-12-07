import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';
import { renderCleanEditorialBackdropBuffer } from './editorialFallbackCover.js';
import type { GeneratedMediaAssets, MediaProvider } from './provider.js';

const require = createRequire(import.meta.url);

interface LoadedFonts {
  serifBold: Buffer;
  sansRegular: Buffer;
  sansBold: Buffer;
}

let cachedFonts: LoadedFonts | null = null;

function loadEditorialFonts(): LoadedFonts {
  if (cachedFonts) return cachedFonts;

  const playfairPkg = dirname(require.resolve('@fontsource/playfair-display/package.json'));
  const outfitPkg = dirname(require.resolve('@fontsource/outfit/package.json'));

  const serifBold = readFileSync(
    resolve(playfairPkg, 'files/playfair-display-latin-700-normal.woff')
  );
  const sansRegular = readFileSync(
    resolve(outfitPkg, 'files/outfit-latin-400-normal.woff')
  );
  const sansBold = readFileSync(
    resolve(outfitPkg, 'files/outfit-latin-700-normal.woff')
  );

  cachedFonts = { serifBold, sansRegular, sansBold };
  return cachedFonts;
}

const CATEGORY_ACCENT: Record<string, string> = {
  Actualidad: '#b91c1c',
  Política: '#1d4ed8',
  Negocios: '#0f766e',
  Deportes: '#15803d',
  Cultura: '#b45309',
};

function cleanEditorialText(str: string): string {
  return String(str || '')
    .replace(/[→➔➜]/g, '>>')
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Generador editorial 100% open source (Satori + Resvg + Sharp).
 * - Portada Web (1200x675 WebP): fotografía real limpia sin texto duplicado.
 * - Tarjeta Facebook (1080x1350 JPEG < 350 KB): fotografía superior + banda roja + titular Playfair.
 */
export class EditorialCardGenerator implements MediaProvider {
  readonly name = 'satori-editorial-photo';

  constructor(private readonly webPublicDir: string) {}

  async generateArticleMedia(input: {
    slug: string;
    title: string;
    summary: string;
    category: string;
    categoryLabel: string;
    zone: string;
    sourceName: string;
    publishedLabel: string;
    preserveExistingCover?: boolean;
    sourcePhotoOverride?: string;
    isTextPlateCover?: boolean;
    cardBackdropOverride?: string;
    keyPoints?: string[];
    factBox?: Array<{ label: string; value: string }>;
    carouselOutDir?: string;
  }): Promise<GeneratedMediaAssets> {
    const fonts = loadEditorialFonts();
    const outDir = resolve(this.webPublicDir, 'images/news');
    if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

    const accent = CATEGORY_ACCENT[input.categoryLabel] ?? '#b91c1c';
    const webCoverRelativePath = `/images/news/${input.slug}-cover.webp`;
    const webCoverSmRelativePath = `/images/news/${input.slug}-cover-sm.webp`;
    const fbCardRelativePath = `/images/news/${input.slug}-fb.jpg`;
    const storyCardRelativePath = `/images/news/${input.slug}-story.jpg`;
    const webCoverAbsolutePath = resolve(outDir, `${input.slug}-cover.webp`);
    const webCoverSmAbsolutePath = resolve(outDir, `${input.slug}-cover-sm.webp`);
    const fbCardAbsolutePath = resolve(outDir, `${input.slug}-fb.jpg`);
    const storyCardAbsolutePath = resolve(outDir, `${input.slug}-story.jpg`);

    const fallbackPhoto = resolve(
      this.webPublicDir,
      `images/fallbacks/${input.category || 'actualidad'}.webp`
    );
    const chosenBasePhoto =
      input.sourcePhotoOverride && existsSync(input.sourcePhotoOverride)
        ? input.sourcePhotoOverride
        : fallbackPhoto;

    // 1. Asegurar portada web limpia 1200x675 WebP (sin texto encima)
    if (!(input.preserveExistingCover && existsSync(webCoverAbsolutePath))) {
      if (existsSync(chosenBasePhoto) && chosenBasePhoto !== webCoverAbsolutePath) {
        await sharp(chosenBasePhoto)
          .resize(1200, 675, { fit: 'cover', position: 'attention' })
          .webp({ quality: 78, effort: 5 })
          .toFile(webCoverAbsolutePath);
      }
    }

    // Preparar fotografía como JPEG Data URI y versión móvil 600x338 WebP para redes 3G/4G
    const sourcePhotoPath = existsSync(webCoverAbsolutePath)
      ? webCoverAbsolutePath
      : existsSync(chosenBasePhoto)
        ? chosenBasePhoto
        : null;

    let photoDataUri = '';
    if (sourcePhotoPath) {
      await sharp(sourcePhotoPath)
        .resize(600, 338, { fit: 'cover', position: 'centre' })
        .webp({ quality: 74, effort: 5 })
        .toFile(webCoverSmAbsolutePath);
    }

    const cardVisualInput: string | Buffer | null =
      input.cardBackdropOverride && existsSync(input.cardBackdropOverride)
        ? input.cardBackdropOverride
        : input.isTextPlateCover
          ? await renderCleanEditorialBackdropBuffer({
              category: input.category,
              width: 1200,
              height: 675,
              variant: 'studio',
              format: 'jpeg',
            })
          : sourcePhotoPath;

    if (cardVisualInput) {
      const jpegBuf = await sharp(cardVisualInput)
        .resize(1080, 560, { fit: 'cover', position: 'centre' })
        .jpeg({ quality: 84 })
        .toBuffer();
      photoDataUri = `data:image/jpeg;base64,${jpegBuf.toString('base64')}`;
    }

    // Cargar logo oficial Sombrero Andino Minimal para sellar la tarjeta Facebook
    const logoPath = resolve(this.webPublicDir, 'images/cholofino-logo-512.png');
    let logoDataUri = '';
    if (existsSync(logoPath)) {
      const logoBuf = await sharp(logoPath).resize(42, 42).png().toBuffer();
      logoDataUri = `data:image/png;base64,${logoBuf.toString('base64')}`;
    }

    const satoriFonts = [
      { name: 'Playfair Display', data: fonts.serifBold, weight: 700 as const, style: 'normal' as const },
      { name: 'Outfit', data: fonts.sansRegular, weight: 400 as const, style: 'normal' as const },
      { name: 'Outfit', data: fonts.sansBold, weight: 700 as const, style: 'normal' as const },
    ];

    // 2. Tarjeta Facebook 4:5 (1080x1350) con fotografía real arriba + bloque editorial abajo
    const fbSvg = await satori(
      {
        type: 'div',
        props: {
          style: {
            width: '1080px',
            height: '1350px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            backgroundColor: '#0b1120',
            color: '#f8fafc',
            fontFamily: 'Outfit',
          },
          children: [
            // Mitad superior: Fotografía real + badge flotante
            {
              type: 'div',
              props: {
                style: {
                  width: '1080px',
                  height: '560px',
                  display: 'flex',
                  position: 'relative',
                  overflow: 'hidden',
                  backgroundColor: '#1e293b',
                  borderBottom: `10px solid ${accent}`,
                },
                children: [
                  ...(photoDataUri
                    ? [
                        {
                          type: 'img',
                          props: {
                            src: photoDataUri,
                            width: 1080,
                            height: 560,
                            style: { width: '1080px', height: '560px', objectFit: 'cover' },
                          },
                        },
                      ]
                    : []),
                  {
                    type: 'div',
                    props: {
                      style: {
                        position: 'absolute',
                        top: '36px',
                        left: '48px',
                        right: '48px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              backgroundColor: accent,
                              color: '#ffffff',
                              padding: '10px 22px',
                              borderRadius: '8px',
                              fontSize: '22px',
                              fontWeight: 700,
                              letterSpacing: '0.06em',
                              textTransform: 'uppercase',
                            },
                            children: `${input.zone} · ${input.categoryLabel}`,
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              backgroundColor: 'rgba(11, 17, 32, 0.88)',
                              color: '#ffffff',
                              padding: '8px 18px',
                              borderRadius: '10px',
                              border: '1px solid rgba(255,255,255,0.18)',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '12px',
                            },
                            children: [
                              ...(logoDataUri
                                ? [
                                    {
                                      type: 'img',
                                      props: {
                                        src: logoDataUri,
                                        width: 42,
                                        height: 42,
                                        style: {
                                          width: '42px',
                                          height: '42px',
                                          borderRadius: '8px',
                                        },
                                      },
                                    },
                                  ]
                                : []),
                              {
                                type: 'div',
                                props: {
                                  style: {
                                    fontFamily: 'Playfair Display',
                                    fontSize: '26px',
                                    fontWeight: 700,
                                    letterSpacing: '0.03em',
                                  },
                                  children: 'CHOLOFINO',
                                },
                              },
                            ],
                          },
                        },
                      ],
                    },
                  },
                ],
              },
            },
            // Mitad inferior: Titular, bajada y barra CTA
            {
              type: 'div',
              props: {
                style: {
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  padding: '48px 56px 52px',
                  backgroundColor: '#0b1120',
                },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: { display: 'flex', flexDirection: 'column', gap: '22px' },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontFamily: 'Playfair Display',
                              fontSize: input.title.length > 82 ? '50px' : '58px',
                              fontWeight: 700,
                              lineHeight: 1.12,
                              color: '#ffffff',
                            },
                            children: input.title,
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontSize: '27px',
                              lineHeight: 1.45,
                              color: '#cbd5e1',
                            },
                            children: input.summary,
                          },
                        },
                      ],
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: { display: 'flex', flexDirection: 'column', gap: '16px' },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: { fontSize: '21px', color: '#94a3b8', fontWeight: 700 },
                            children: `Cholofino Noticias · ${input.zone} · ${input.publishedLabel}`,
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              backgroundColor: accent,
                              color: '#ffffff',
                              padding: '20px 28px',
                              borderRadius: '10px',
                              fontSize: '24px',
                              fontWeight: 700,
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                            },
                            children: [
                              {
                                type: 'div',
                                props: { children: 'Lee la nota completa en el enlace de la publicación' },
                              },
                              { type: 'div', props: { children: '>>' } },
                            ],
                          },
                        },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        },
      },
      { width: 1080, height: 1350, fonts: satoriFonts }
    );

    const fbPngBuffer = new Resvg(fbSvg, { fitTo: { mode: 'width', value: 1080 } })
      .render()
      .asPng();
    await sharp(fbPngBuffer)
      .jpeg({ quality: 86, mozjpeg: true })
      .toFile(fbCardAbsolutePath);

    // 3. Historia vertical 9:16 (1080x1920 JPEG) para Facebook / Instagram Stories
    let storyPhotoDataUri = photoDataUri;
    if (cardVisualInput) {
      const storyBuf = await sharp(cardVisualInput)
        .resize(1080, 920, { fit: 'cover', position: 'centre' })
        .jpeg({ quality: 84 })
        .toBuffer();
      storyPhotoDataUri = `data:image/jpeg;base64,${storyBuf.toString('base64')}`;
    }

    const storySvg = await satori(
      {
        type: 'div',
        props: {
          style: {
            width: '1080px',
            height: '1920px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            backgroundColor: '#0b1120',
            color: '#f8fafc',
            fontFamily: 'Outfit',
          },
          children: [
            {
              type: 'div',
              props: {
                style: {
                  width: '1080px',
                  height: '920px',
                  display: 'flex',
                  position: 'relative',
                  overflow: 'hidden',
                  backgroundColor: '#1e293b',
                  borderBottom: `12px solid ${accent}`,
                },
                children: [
                  ...(storyPhotoDataUri
                    ? [
                        {
                          type: 'img',
                          props: {
                            src: storyPhotoDataUri,
                            width: 1080,
                            height: 920,
                            style: { width: '1080px', height: '920px', objectFit: 'cover' },
                          },
                        },
                      ]
                    : []),
                  {
                    type: 'div',
                    props: {
                      style: {
                        position: 'absolute',
                        top: '76px',
                        left: '48px',
                        right: '48px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              backgroundColor: accent,
                              color: '#ffffff',
                              padding: '12px 24px',
                              borderRadius: '10px',
                              fontSize: '24px',
                              fontWeight: 700,
                              letterSpacing: '0.07em',
                              textTransform: 'uppercase',
                            },
                            children: `${input.zone} · ${input.categoryLabel}`,
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              backgroundColor: 'rgba(11, 17, 32, 0.90)',
                              color: '#ffffff',
                              padding: '10px 20px',
                              borderRadius: '12px',
                              border: '1px solid rgba(255,255,255,0.2)',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '12px',
                            },
                            children: [
                              ...(logoDataUri
                                ? [
                                    {
                                      type: 'img',
                                      props: {
                                        src: logoDataUri,
                                        width: 44,
                                        height: 44,
                                        style: {
                                          width: '44px',
                                          height: '44px',
                                          borderRadius: '8px',
                                        },
                                      },
                                    },
                                  ]
                                : []),
                              {
                                type: 'div',
                                props: {
                                  style: {
                                    fontFamily: 'Playfair Display',
                                    fontSize: '28px',
                                    fontWeight: 700,
                                  },
                                  children: 'CHOLOFINO',
                                },
                              },
                            ],
                          },
                        },
                      ],
                    },
                  },
                ],
              },
            },
            {
              type: 'div',
              props: {
                style: {
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  padding: '54px 58px 96px',
                  backgroundColor: '#0b1120',
                },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: { display: 'flex', flexDirection: 'column', gap: '28px' },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontFamily: 'Playfair Display',
                              fontSize: input.title.length > 76 ? '56px' : '64px',
                              fontWeight: 700,
                              lineHeight: 1.12,
                              color: '#ffffff',
                            },
                            children: input.title,
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontSize: '31px',
                              lineHeight: 1.46,
                              color: '#cbd5e1',
                            },
                            children: input.summary,
                          },
                        },
                      ],
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: { display: 'flex', flexDirection: 'column', gap: '18px' },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: { fontSize: '23px', color: '#94a3b8', fontWeight: 700 },
                            children: `Cholofino Noticias · ${input.zone} · ${input.publishedLabel}`,
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              backgroundColor: accent,
                              color: '#ffffff',
                              padding: '22px 30px',
                              borderRadius: '14px',
                              fontSize: '24px',
                              fontWeight: 700,
                              textAlign: 'center',
                              letterSpacing: '0.04em',
                            },
                            children: 'LEE LA NOTA COMPLETA EN CHOLOFINO-NOTICIAS.VERCEL.APP',
                          },
                        },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        },
      },
      { width: 1080, height: 1920, fonts: satoriFonts }
    );

    const storyPngBuffer = new Resvg(storySvg, { fitTo: { mode: 'width', value: 1080 } })
      .render()
      .asPng();
    await sharp(storyPngBuffer)
      .jpeg({ quality: 84, mozjpeg: true })
      .toFile(storyCardAbsolutePath);

    // 4. Láminas 2, 3 y 4 de Carrusel Facebook (1080x1350 JPEG) fuera de apps/web/public para no inflar el repo
    let carouselAbsolutePaths: string[] | undefined;
    const cleanKeys = (input.keyPoints || []).map((k) => cleanEditorialText(k)).filter(Boolean);
    if (cleanKeys.length >= 2) {
      const carouselDir =
        input.carouselOutDir || resolve(this.webPublicDir, '../../pipeline/out/tmp-carousel');
      if (!existsSync(carouselDir)) mkdirSync(carouselDir, { recursive: true });

      const slideSpecs: Array<{
        num: string;
        header: string;
        body: string;
        fact?: { label: string; value: string };
        debate?: string;
        footer: string;
      }> = [
        {
          num: '01',
          header: `CHOLOFINO · CLAVE 01`,
          body: cleanKeys[0],
          footer: 'Desliza para continuar >> (2/4)',
        },
        {
          num: '02',
          header: `CHOLOFINO · CLAVE 02`,
          body: cleanKeys[1],
          fact: input.factBox?.[0]
            ? {
                label: cleanEditorialText(input.factBox[0].label),
                value: cleanEditorialText(input.factBox[0].value),
              }
            : undefined,
          footer: 'Desliza para ver el cierre >> (3/4)',
        },
        {
          num: '03',
          header: `CHOLOFINO · CLAVE 03 Y DEBATE`,
          body: cleanKeys[2] || cleanEditorialText(input.summary),
          debate: '¿Cómo se vive esto en tu sector de Cuenca? Te leemos en comentarios.',
          footer: 'Nota completa en el primer comentario · Síguenos (4/4)',
        },
      ];

      const extraSlides: string[] = [];
      for (let idx = 0; idx < slideSpecs.length; idx++) {
        const spec = slideSpecs[idx];
        const slidePath = resolve(carouselDir, `${input.slug}-slide-${idx + 2}.jpg`);
        const slideSvg = await satori(
          {
            type: 'div',
            props: {
              style: {
                width: '1080px',
                height: '1350px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                padding: '64px 64px 58px',
                backgroundColor: '#0b1120',
                color: '#f8fafc',
                fontFamily: 'Outfit',
                borderTop: `14px solid ${accent}`,
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      borderBottom: '2px solid rgba(255,255,255,0.14)',
                      paddingBottom: '24px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            backgroundColor: accent,
                            color: '#ffffff',
                            padding: '10px 22px',
                            borderRadius: '8px',
                            fontSize: '22px',
                            fontWeight: 700,
                            letterSpacing: '0.07em',
                            textTransform: 'uppercase',
                          },
                          children: spec.header,
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            display: 'flex',
                            alignItems: 'center',
                            gap: '12px',
                          },
                          children: [
                            ...(logoDataUri
                              ? [
                                  {
                                    type: 'img',
                                    props: {
                                      src: logoDataUri,
                                      width: 42,
                                      height: 42,
                                      style: { width: '42px', height: '42px', borderRadius: '8px' },
                                    },
                                  },
                                ]
                              : []),
                            {
                              type: 'div',
                              props: {
                                style: {
                                  fontFamily: 'Playfair Display',
                                  fontSize: '28px',
                                  fontWeight: 700,
                                  color: '#ffffff',
                                },
                                children: 'CHOLOFINO',
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '28px',
                      marginTop: '12px',
                      marginBottom: '12px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontFamily: 'Playfair Display',
                            fontSize: '112px',
                            fontWeight: 700,
                            lineHeight: 1,
                            color: '#fbbf24',
                          },
                          children: spec.num,
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontFamily: 'Playfair Display',
                            fontSize: spec.body.length > 120 ? '44px' : '52px',
                            fontWeight: 700,
                            lineHeight: 1.24,
                            color: '#ffffff',
                            borderLeft: `8px solid ${accent}`,
                            paddingLeft: '28px',
                          },
                          children: spec.body,
                        },
                      },
                      ...(spec.fact
                        ? [
                            {
                              type: 'div',
                              props: {
                                style: {
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '8px',
                                  backgroundColor: '#131d33',
                                  border: '2px solid rgba(251, 191, 36, 0.45)',
                                  borderRadius: '14px',
                                  padding: '22px 26px',
                                },
                                children: [
                                  {
                                    type: 'div',
                                    props: {
                                      style: {
                                        fontSize: '20px',
                                        fontWeight: 700,
                                        color: '#fbbf24',
                                        textTransform: 'uppercase',
                                        letterSpacing: '0.07em',
                                      },
                                      children: spec.fact.label,
                                    },
                                  },
                                  {
                                    type: 'div',
                                    props: {
                                      style: {
                                        fontSize: '28px',
                                        fontWeight: 700,
                                        color: '#f8fafc',
                                      },
                                      children: spec.fact.value,
                                    },
                                  },
                                ],
                              },
                            },
                          ]
                        : []),
                      ...(spec.debate
                        ? [
                            {
                              type: 'div',
                              props: {
                                style: {
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '8px',
                                  backgroundColor: '#131d33',
                                  border: '2px solid rgba(56, 189, 248, 0.45)',
                                  borderRadius: '14px',
                                  padding: '24px 28px',
                                },
                                children: [
                                  {
                                    type: 'div',
                                    props: {
                                      style: {
                                        fontSize: '20px',
                                        fontWeight: 700,
                                        color: '#38bdf8',
                                        textTransform: 'uppercase',
                                        letterSpacing: '0.07em',
                                      },
                                      children: 'OPINA CUENCA',
                                    },
                                  },
                                  {
                                    type: 'div',
                                    props: {
                                      style: {
                                        fontSize: '30px',
                                        fontWeight: 700,
                                        lineHeight: 1.32,
                                        color: '#ffffff',
                                      },
                                      children: spec.debate,
                                    },
                                  },
                                ],
                              },
                            },
                          ]
                        : []),
                    ],
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '14px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: { fontSize: '21px', color: '#94a3b8', fontWeight: 700 },
                          children: cleanEditorialText(`${input.zone} · ${input.categoryLabel} · ${input.publishedLabel}`),
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            backgroundColor: accent,
                            color: '#ffffff',
                            padding: '20px 28px',
                            borderRadius: '12px',
                            fontSize: '24px',
                            fontWeight: 700,
                            textAlign: 'center',
                          },
                          children: spec.footer,
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
          { width: 1080, height: 1350, fonts: satoriFonts }
        );

        const slidePng = new Resvg(slideSvg, { fitTo: { mode: 'width', value: 1080 } })
          .render()
          .asPng();
        await sharp(slidePng).jpeg({ quality: 85, mozjpeg: true }).toFile(slidePath);
        extraSlides.push(slidePath);
      }

      if (extraSlides.length >= 2) {
        carouselAbsolutePaths = [fbCardAbsolutePath, ...extraSlides];
      }
    }

    return {
      webCoverRelativePath,
      webCoverSmRelativePath,
      fbCardRelativePath,
      storyCardRelativePath,
      webCoverAbsolutePath,
      webCoverSmAbsolutePath,
      fbCardAbsolutePath,
      storyCardAbsolutePath,
      carouselAbsolutePaths,
    };
  }
}
