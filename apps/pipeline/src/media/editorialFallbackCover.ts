import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';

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

const CATEGORY_PALETTE: Record<string, { bgTop: string; bgBottom: string; accent: string; label: string }> = {
  actualidad: {
    bgTop: '#161b26',
    bgBottom: '#0c1018',
    accent: '#dc2626',
    label: 'ACTUALIDAD',
  },
  politica: {
    bgTop: '#132038',
    bgBottom: '#0a1222',
    accent: '#2563eb',
    label: 'POLÍTICA',
  },
  negocios: {
    bgTop: '#0f2626',
    bgBottom: '#071617',
    accent: '#0d9488',
    label: 'NEGOCIOS',
  },
  deportes: {
    bgTop: '#11291b',
    bgBottom: '#08170f',
    accent: '#16a34a',
    label: 'DEPORTES',
  },
  cultura: {
    bgTop: '#2c1e12',
    bgBottom: '#180f08',
    accent: '#d97706',
    label: 'CULTURA',
  },
};

function cleanPlateText(text: string): string {
  return String(text || '')
    .replace(/[→➔➜]/g, '>>')
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function clampHeadline(title: string, maxLen = 108): string {
  const clean = cleanPlateText(title);
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, maxLen - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${lastSpace > 40 ? cut.slice(0, lastSpace) : cut}…`;
}

/**
 * Generates a unique 1200x675 WebP editorial news plate tailored to the article's
 * headline, category, zone, and source so no two articles share generic fallback covers.
 */
export async function generateUniqueEditorialCover(input: {
  outPath: string;
  title: string;
  category: string;
  zone?: string;
  sourceName: string;
  dateLabel?: string;
}): Promise<string> {
  const dir = dirname(input.outPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

  const fonts = loadEditorialFonts();
  const key = (input.category || 'actualidad').toLowerCase().trim();
  const palette = CATEGORY_PALETTE[key] || CATEGORY_PALETTE.actualidad;
  const headline = clampHeadline(input.title);
  const zoneLabel = cleanPlateText(input.zone || 'Cuenca · Azuay').toUpperCase();
  const sourceLabel = cleanPlateText(input.sourceName || 'Cholofino Noticias');
  const dateStamp =
    cleanPlateText(input.dateLabel || '') ||
    new Date().toLocaleDateString('es-EC', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'America/Guayaquil',
    });

  const headlineFontSize = headline.length > 78 ? 44 : headline.length > 56 ? 50 : 56;

  const tree = {
    type: 'div',
    props: {
      style: {
        width: '1200px',
        height: '675px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '56px 68px',
        background: `linear-gradient(135deg, ${palette.bgTop} 0%, ${palette.bgBottom} 100%)`,
        color: '#f8fafc',
        fontFamily: 'Outfit',
        position: 'relative',
      },
      children: [
        {
          type: 'div',
          props: {
            style: {
              position: 'absolute',
              top: '0',
              left: '0',
              width: '1200px',
              height: '10px',
              backgroundColor: palette.accent,
            },
          },
        },
        {
          type: 'div',
          props: {
            style: {
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              width: '100%',
            },
            children: [
              {
                type: 'div',
                props: {
                  style: {
                    display: 'flex',
                    alignItems: 'center',
                    gap: '14px',
                  },
                  children: [
                    {
                      type: 'div',
                      props: {
                        style: {
                          backgroundColor: palette.accent,
                          color: '#ffffff',
                          fontSize: '18px',
                          fontWeight: 700,
                          letterSpacing: '0.1em',
                          padding: '8px 18px',
                          borderRadius: '4px',
                        },
                        children: palette.label,
                      },
                    },
                    {
                      type: 'div',
                      props: {
                        style: {
                          color: '#cbd5e1',
                          fontSize: '18px',
                          fontWeight: 700,
                          letterSpacing: '0.08em',
                        },
                        children: zoneLabel,
                      },
                    },
                  ],
                },
              },
              {
                type: 'div',
                props: {
                  style: {
                    color: '#e2e8f0',
                    fontSize: '18px',
                    fontWeight: 700,
                    letterSpacing: '0.14em',
                  },
                  children: 'CHOLOFINO NOTICIAS',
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
              gap: '18px',
              borderLeft: `8px solid ${palette.accent}`,
              paddingLeft: '28px',
              marginTop: '12px',
              marginBottom: '12px',
            },
            children: [
              {
                type: 'div',
                props: {
                  style: {
                    fontFamily: 'Playfair Display',
                    fontSize: `${headlineFontSize}px`,
                    fontWeight: 700,
                    lineHeight: 1.15,
                    color: '#ffffff',
                  },
                  children: headline,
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
              justifyContent: 'space-between',
              alignItems: 'center',
              borderTop: '1px solid rgba(255,255,255,0.16)',
              paddingTop: '20px',
              color: '#94a3b8',
              fontSize: '19px',
            },
            children: [
              {
                type: 'div',
                props: {
                  style: { fontWeight: 700, color: '#cbd5e1' },
                  children: `Fuente informativa: ${sourceLabel}`,
                },
              },
              {
                type: 'div',
                props: {
                  style: { color: '#94a3b8' },
                  children: `${dateStamp} · Cuenca, Ecuador`,
                },
              },
            ],
          },
        },
      ],
    },
  };

  const svg = await satori(tree as Parameters<typeof satori>[0], {
    width: 1200,
    height: 675,
    fonts: [
      { name: 'Playfair Display', data: fonts.serifBold, weight: 700, style: 'normal' },
      { name: 'Outfit', data: fonts.sansRegular, weight: 400, style: 'normal' },
      { name: 'Outfit', data: fonts.sansBold, weight: 700, style: 'normal' },
    ],
  });

  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: 1200 },
  });
  const pngBuffer = resvg.render().asPng();

  await sharp(pngBuffer)
    .resize(1200, 675, { fit: 'cover' })
    .webp({ quality: 88 })
    .toFile(input.outPath);

  return input.outPath;
}
