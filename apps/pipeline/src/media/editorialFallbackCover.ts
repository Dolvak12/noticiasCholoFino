import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';
import { renderFondoTinta, renderPortadaTinta } from './escenaTinta.js';
import { classifyIncidentDiagramArchetype } from './incidentDiagramGenerator.js';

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
    bgTop: '#1c1917',
    bgBottom: '#0c0a09',
    accent: '#dc2626',
    label: 'ACTUALIDAD',
  },
  politica: {
    bgTop: '#1f1c19',
    bgBottom: '#0e0c0b',
    accent: '#b91c1c',
    label: 'POLÍTICA',
  },
  negocios: {
    bgTop: '#1c1a17',
    bgBottom: '#0d0c0a',
    accent: '#d97706',
    label: 'NEGOCIOS',
  },
  deportes: {
    bgTop: '#1a1c19',
    bgBottom: '#0b0c0b',
    accent: '#15803d',
    label: 'DEPORTES',
  },
  cultura: {
    bgTop: '#241c14',
    bgBottom: '#120e0a',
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

function clampHeadline(title: string, maxLen = 104): string {
  const clean = cleanPlateText(title);
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, maxLen - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${lastSpace > 40 ? cut.slice(0, lastSpace) : cut}…`;
}

export type CleanBackdropVariant = 'radar' | 'studio' | 'grid';

/**
 * Fondo sin letras para notas sin foto: paisaje andino en tinta sobre papel crema.
 * Los fondos oscuros con haces de luz, radares o cuadrículas quedaron prohibidos por el editor.
 */
export async function renderCleanEditorialBackdropBuffer(input: {
  category: string;
  width?: number;
  height?: number;
  variant?: CleanBackdropVariant;
  format?: 'jpeg' | 'webp' | 'png';
}): Promise<Buffer> {
  const width = Math.max(320, Math.round(input.width || 1200));
  const height = Math.max(320, Math.round(input.height || 675));
  const variant = input.variant || 'radar';
  const pipeline = sharp(
    await renderFondoTinta({ width, height, tipo: variant === 'studio' ? 'ciudad' : variant === 'grid' ? 'cerros' : 'via' })
  );
  if (input.format === 'webp') return pipeline.webp({ quality: 86 }).toBuffer();
  if (input.format === 'png') return pipeline.png().toBuffer();
  return pipeline.jpeg({ quality: 88 }).toBuffer();
}

/** Guarda en disco el fondo de reserva en tinta (ver renderCleanEditorialBackdropBuffer). */
export async function generateCleanEditorialBackdrop(input: {
  outPath: string;
  category: string;
  width?: number;
  height?: number;
  variant?: CleanBackdropVariant;
}): Promise<string> {
  const dir = dirname(input.outPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

  const lower = input.outPath.toLowerCase();
  const format = lower.endsWith('.webp')
    ? 'webp'
    : lower.endsWith('.jpg') || lower.endsWith('.jpeg')
      ? 'jpeg'
      : 'png';

  const buf = await renderCleanEditorialBackdropBuffer({
    category: input.category,
    width: input.width,
    height: input.height,
    variant: input.variant,
    format,
  });

  writeFileSync(input.outPath, buf);
  return input.outPath;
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

  // En un suceso la portada es la escena dibujada, sin letras encima; en lo demás, titular sobre el paisaje.
  const archetype = classifyIncidentDiagramArchetype(input.title);
  const paisaje = await renderPortadaTinta({ archetype, title: input.title, width: 1200, height: 675 });
  if (archetype) {
    await sharp(paisaje).webp({ quality: 88 }).toFile(input.outPath);
    return input.outPath;
  }

  const fonts = loadEditorialFonts();
  const key = (input.category || 'actualidad').toLowerCase().trim();
  const palette = CATEGORY_PALETTE[key] || CATEGORY_PALETTE.actualidad;
  const headline = clampHeadline(input.title);
  const zoneLabel = cleanPlateText(input.zone || 'Cuenca · Azuay').toUpperCase().slice(0, 28);
  const headlineFontSize = headline.length > 74 ? 40 : headline.length > 52 ? 46 : 52;

  const tree = {
    type: 'div',
    props: {
      style: {
        width: '1200px',
        height: '675px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-start',
        paddingTop: '48px',
        paddingBottom: '48px',
        boxSizing: 'border-box',
        color: '#231D19',
        fontFamily: 'Outfit',
        position: 'relative',
        overflow: 'hidden',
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
              width: '1064px',
              maxWidth: '1064px',
              overflow: 'hidden',
            },
            children: [
              {
                type: 'div',
                props: {
                  style: {
                    display: 'flex',
                    alignItems: 'center',
                    gap: '14px',
                    maxWidth: '720px',
                    overflow: 'hidden',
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
                          flexShrink: 0,
                        },
                        children: palette.label,
                      },
                    },
                    {
                      type: 'div',
                      props: {
                        style: {
                          color: '#57504A',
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
                    color: '#231D19',
                    fontSize: '17px',
                    fontWeight: 700,
                    letterSpacing: '0.12em',
                    flexShrink: 0,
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
              width: '1064px',
              maxWidth: '1064px',
              boxSizing: 'border-box',
              borderLeft: `8px solid ${palette.accent}`,
              paddingLeft: '28px',
              paddingRight: '12px',
              marginTop: '34px',
              marginBottom: '12px',
              overflow: 'hidden',
            },
            children: [
              {
                type: 'div',
                props: {
                  style: {
                    width: '1016px',
                    maxWidth: '1016px',
                    fontFamily: 'Playfair Display',
                    fontSize: `${headlineFontSize}px`,
                    fontWeight: 700,
                    lineHeight: 1.15,
                    color: '#231D19',
                    wordBreak: 'break-word',
                  },
                  children: headline,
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

  await sharp(paisaje)
    .composite([{ input: pngBuffer }])
    .webp({ quality: 88 })
    .toFile(input.outPath);

  return input.outPath;
}
