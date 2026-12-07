import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

function clampHeadline(title: string, maxLen = 104): string {
  const clean = cleanPlateText(title);
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, maxLen - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${lastSpace > 40 ? cut.slice(0, lastSpace) : cut}…`;
}

export type CleanBackdropVariant = 'radar' | 'studio' | 'grid';

/**
 * Renders a 100% text-free, letter-free, logo-free dark broadcast backdrop buffer
 * so fallback video beats and card containers never leak giant cropped text plates.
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
  const key = (input.category || 'actualidad').toLowerCase().trim();
  const palette = CATEGORY_PALETTE[key] || CATEGORY_PALETTE.actualidad;

  const cx = Math.round(width * 0.5);
  const cy = Math.round(height * (variant === 'studio' ? 0.38 : 0.48));
  const minDim = Math.min(width, height);

  let patternSvg = '';
  if (variant === 'radar') {
    const r1 = Math.round(minDim * 0.22);
    const r2 = Math.round(minDim * 0.36);
    const r3 = Math.round(minDim * 0.5);
    const r4 = Math.round(minDim * 0.66);
    patternSvg = `
      <circle cx="${cx}" cy="${cy}" r="${r1}" fill="none" stroke="${palette.accent}" stroke-opacity="0.24" stroke-width="2"/>
      <circle cx="${cx}" cy="${cy}" r="${r2}" fill="none" stroke="#94a3b8" stroke-opacity="0.13" stroke-width="1.5" stroke-dasharray="10 10"/>
      <circle cx="${cx}" cy="${cy}" r="${r3}" fill="none" stroke="#94a3b8" stroke-opacity="0.10" stroke-width="1.5"/>
      <circle cx="${cx}" cy="${cy}" r="${r4}" fill="none" stroke="${palette.accent}" stroke-opacity="0.12" stroke-width="1"/>
      <line x1="${cx}" y1="0" x2="${cx}" y2="${height}" stroke="#94a3b8" stroke-opacity="0.08" stroke-width="1.5"/>
      <line x1="0" y1="${cy}" x2="${width}" y2="${cy}" stroke="#94a3b8" stroke-opacity="0.08" stroke-width="1.5"/>
      <line x1="${Math.round(cx - r3)}" y1="${Math.round(cy - r3 * 0.6)}" x2="${Math.round(cx + r3)}" y2="${Math.round(cy + r3 * 0.6)}" stroke="${palette.accent}" stroke-opacity="0.16" stroke-width="2"/>
    `;
  } else if (variant === 'studio') {
    patternSvg = `
      <polygon points="${Math.round(width * 0.15)},0 ${Math.round(width * 0.45)},0 ${Math.round(width * 0.85)},${height} ${Math.round(width * 0.42)},${height}" fill="${palette.accent}" fill-opacity="0.07"/>
      <polygon points="${Math.round(width * 0.58)},0 ${Math.round(width * 0.88)},0 ${Math.round(width * 0.48)},${height} ${Math.round(width * 0.12)},${height}" fill="#38bdf8" fill-opacity="0.04"/>
      <rect x="${Math.round(width * 0.08)}" y="${Math.round(height * 0.18)}" width="${Math.round(width * 0.84)}" height="3" rx="1.5" fill="${palette.accent}" fill-opacity="0.28"/>
      <rect x="${Math.round(width * 0.08)}" y="${Math.round(height * 0.82)}" width="${Math.round(width * 0.84)}" height="2" rx="1" fill="#e2e8f0" fill-opacity="0.10"/>
    `;
  } else {
    const lines: string[] = [];
    const step = Math.max(64, Math.round(minDim / 10));
    for (let x = step; x < width; x += step) {
      lines.push(
        `<line x1="${x}" y1="0" x2="${x}" y2="${height}" stroke="#cbd5e1" stroke-opacity="0.06" stroke-width="1"/>`
      );
    }
    for (let y = step; y < height; y += step) {
      lines.push(
        `<line x1="0" y1="${y}" x2="${width}" y2="${y}" stroke="#cbd5e1" stroke-opacity="0.06" stroke-width="1"/>`
      );
    }
    lines.push(
      `<rect x="0" y="${Math.round(height * 0.5) - 2}" width="${width}" height="4" fill="${palette.accent}" fill-opacity="0.20"/>`
    );
    patternSvg = lines.join('\n');
  }

  const svg = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${palette.bgTop}"/>
          <stop offset="100%" stop-color="${palette.bgBottom}"/>
        </linearGradient>
        <radialGradient id="glow" cx="${Math.round((cx / width) * 100)}%" cy="${Math.round((cy / height) * 100)}%" r="65%">
          <stop offset="0%" stop-color="${palette.accent}" stop-opacity="0.26"/>
          <stop offset="55%" stop-color="#0f172a" stop-opacity="0.06"/>
          <stop offset="100%" stop-color="#04060a" stop-opacity="0.72"/>
        </radialGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#bgGrad)"/>
      <rect width="${width}" height="${height}" fill="url(#glow)"/>
      ${patternSvg}
      <rect x="0" y="0" width="${width}" height="6" fill="${palette.accent}" fill-opacity="0.9"/>
    </svg>`
  );

  const pipeline = sharp(svg).resize(width, height);
  if (input.format === 'webp') return pipeline.webp({ quality: 86 }).toBuffer();
  if (input.format === 'png') return pipeline.png().toBuffer();
  return pipeline.jpeg({ quality: 88 }).toBuffer();
}

/**
 * Generates a 100% text-free, letter-free, logo-free dark broadcast backdrop
 * so fallback video beats and card containers never leak giant cropped text plates.
 */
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

  const fonts = loadEditorialFonts();
  const key = (input.category || 'actualidad').toLowerCase().trim();
  const palette = CATEGORY_PALETTE[key] || CATEGORY_PALETTE.actualidad;
  const headline = clampHeadline(input.title);
  const zoneLabel = cleanPlateText(input.zone || 'Cuenca · Azuay').toUpperCase().slice(0, 28);
  const sourceLabel = cleanPlateText(input.sourceName || 'Cholofino Noticias').slice(0, 48);
  const dateStamp =
    cleanPlateText(input.dateLabel || '') ||
    new Date().toLocaleDateString('es-EC', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'America/Guayaquil',
    });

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
        justifyContent: 'space-between',
        paddingTop: '48px',
        paddingBottom: '48px',
        boxSizing: 'border-box',
        background: `linear-gradient(135deg, ${palette.bgTop} 0%, ${palette.bgBottom} 100%)`,
        color: '#f8fafc',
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
              marginTop: '12px',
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
                    color: '#ffffff',
                    wordBreak: 'break-word',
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
              width: '1064px',
              maxWidth: '1064px',
              borderTop: '1px solid rgba(255,255,255,0.16)',
              paddingTop: '20px',
              color: '#94a3b8',
              fontSize: '19px',
              overflow: 'hidden',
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
                  style: { color: '#94a3b8', flexShrink: 0 },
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
