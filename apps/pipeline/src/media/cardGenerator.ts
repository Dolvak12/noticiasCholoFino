import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';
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
  }): Promise<GeneratedMediaAssets> {
    const fonts = loadEditorialFonts();
    const outDir = resolve(this.webPublicDir, 'images/news');
    if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

    const accent = CATEGORY_ACCENT[input.categoryLabel] ?? '#b91c1c';
    const webCoverRelativePath = `/images/news/${input.slug}-cover.webp`;
    const webCoverSmRelativePath = `/images/news/${input.slug}-cover-sm.webp`;
    const fbCardRelativePath = `/images/news/${input.slug}-fb.jpg`;
    const webCoverAbsolutePath = resolve(outDir, `${input.slug}-cover.webp`);
    const webCoverSmAbsolutePath = resolve(outDir, `${input.slug}-cover-sm.webp`);
    const fbCardAbsolutePath = resolve(outDir, `${input.slug}-fb.jpg`);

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
          .webp({ quality: 86 })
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
        .resize(600, 338, { fit: 'cover', position: 'attention' })
        .webp({ quality: 80 })
        .toFile(webCoverSmAbsolutePath);

      const jpegBuf = await sharp(sourcePhotoPath)
        .resize(1080, 560, { fit: 'cover', position: 'attention' })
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
                            children: `Fuente: ${input.sourceName} · ${input.publishedLabel}`,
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

    return {
      webCoverRelativePath,
      webCoverSmRelativePath,
      fbCardRelativePath,
      webCoverAbsolutePath,
      webCoverSmAbsolutePath,
      fbCardAbsolutePath,
    };
  }
}
