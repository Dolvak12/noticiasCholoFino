import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';
import { renderCleanEditorialBackdropBuffer } from './editorialFallbackCover.js';
import type { GeneratedMediaAssets, MediaProvider } from './provider.js';
import { loadSocialVisualMemory } from './visualBrandMemory.js';

const require = createRequire(import.meta.url);

export type EditorialCardVariant = 'editorial-dark' | 'impact-bicolor' | 'editorial-light';

export interface BicolorHeadlineToken {
  text: string;
  highlight: boolean;
}

interface LoadedFonts {
  serifBold: Buffer;
  sansRegular: Buffer;
  sansBold: Buffer;
  sansBlack: Buffer;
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
  const sansBlack = readFileSync(
    resolve(outfitPkg, 'files/outfit-latin-900-normal.woff')
  );

  cachedFonts = { serifBold, sansRegular, sansBold, sansBlack };
  return cachedFonts;
}

const CATEGORY_ACCENT: Record<string, string> = {
  Actualidad: '#b91c1c',
  Política: '#44403c',
  Negocios: '#0f766e',
  Deportes: '#15803d',
  Cultura: '#b45309',
};

function cleanEditorialText(str: string): string {
  return String(str || '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\u00A0/g, ' ')
    .replace(/[→➔➜]/g, '>>')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const TRAILING_CONNECTOR_RE =
  /[\s,;:]+(?:de|del|a|al|en|y|o|e|u|la|el|los|las|un|una|unos|unas|para|por|con|sin|sobre|que|se|su|sus)$/i;

function truncateAtWordBoundary(text: string, maxLen: number): string {
  const clean = cleanEditorialText(text);
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  let trimmed = (lastSpace > Math.floor(maxLen * 0.55) ? sliced.slice(0, lastSpace) : sliced).trimEnd();
  while (TRAILING_CONNECTOR_RE.test(trimmed) && trimmed.length > 24) {
    trimmed = trimmed.replace(TRAILING_CONNECTOR_RE, '').trimEnd();
  }
  return `${trimmed}…`;
}

function resolveRealFallbackBackdropPhoto(
  webPublicDir: string,
  slug: string,
  category: string
): string | null {
  const bankDir = resolve(webPublicDir, 'images/cuenca-bank');
  if (existsSync(bankDir)) {
    try {
      const files = readdirSync(bankDir)
        .filter((f) => /\.(jpe?g|webp|png)$/i.test(f))
        .sort();
      if (files.length > 0) {
        const picked = files[hashSeed(slug || 'cuenca') % files.length]!;
        const abs = resolve(bankDir, picked);
        if (existsSync(abs)) return abs;
      }
    } catch {
      // seguir al respaldo por categoría
    }
  }
  const cleanCat = (category || 'actualidad').toLowerCase().trim();
  for (const cand of [
    resolve(webPublicDir, 'images/fallbacks', `${cleanCat}.jpg`),
    resolve(webPublicDir, 'images/fallbacks', `${cleanCat}.webp`),
    resolve(webPublicDir, 'images/fallbacks/actualidad.jpg'),
  ]) {
    if (existsSync(cand)) return cand;
  }
  return null;
}

function foldAscii(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const HIGH_IMPACT_TITLE_PATTERN =
  /\b(alerta|emergencia|robo|asalt\w*|dinased|fallecid\w*|muert\w*|asesinat\w*|sicariat\w*|accidente|choque|siniestro|corte|suspenden|cierres?|paro|sismo|urgente|ultima\s+hora|deportivo\s+cuenca|gol\w*|campeon\w*|operativo)\b/i;

const SECURITY_ALERT_PATTERN =
  /\b(alerta|emergencia|robo|asalt\w*|dinased|fallecid\w*|muert\w*|asesinat\w*|sicariat\w*|accidente|choque|siniestro|urgente|ultima\s+hora)\b/i;

/**
 * Selecciona el estilo visual de tarjeta Cholofino para evitar monotonía en el feed
 * manteniendo identidad consistente con la categoría y urgencia de cada noticia.
 */
export function selectEditorialCardVariant(input: {
  slug: string;
  title: string;
  categoryLabel: string;
  isTextPlateCover?: boolean;
}): EditorialCardVariant {
  const foldedTitle = foldAscii(cleanEditorialText(input.title));
  if (HIGH_IMPACT_TITLE_PATTERN.test(foldedTitle)) {
    return 'impact-bicolor';
  }
  if (input.isTextPlateCover) {
    return 'editorial-light';
  }
  if (foldAscii(input.categoryLabel) === 'cultura') {
    return 'editorial-light';
  }

  const visualMemory = loadSocialVisualMemory();
  const editorialLightWeight = visualMemory.variantWeights['editorial-light'];
  const bucket = (hashSeed(input.slug || input.title) % 100) / 100;
  return bucket < editorialLightWeight ? 'editorial-light' : 'impact-bicolor';
}

const STOPWORDS_ES = new Set([
  'a',
  'al',
  'ante',
  'con',
  'contra',
  'de',
  'del',
  'desde',
  'durante',
  'e',
  'el',
  'en',
  'entre',
  'es',
  'esta',
  'este',
  'estos',
  'estas',
  'fue',
  'han',
  'hasta',
  'la',
  'las',
  'le',
  'les',
  'lo',
  'los',
  'mas',
  'o',
  'para',
  'pero',
  'por',
  'que',
  'se',
  'sin',
  'sobre',
  'su',
  'sus',
  'tras',
  'un',
  'una',
  'uno',
  'unos',
  'unas',
  'y',
]);

const HIGH_SIGNAL_TOKENS = new Set([
  'cuenca',
  'azuay',
  'austro',
  'ecuador',
  'emov',
  'dinased',
  'centrosur',
  'tranvia',
  'prefectura',
  'alcaldia',
  'gualaceo',
  'paute',
  'molleturo',
  'giron',
  'canar',
  'narancay',
  'suspendido',
  'suspenden',
  'cierre',
  'cierran',
  'alerta',
  'urgente',
  'emergencia',
  'aprobado',
  'gratis',
  'multa',
  'corte',
]);

function isEtapaUtilityContext(rawToken: string, fullTitle: string): boolean {
  const bare = foldAscii(rawToken).replace(/[^a-z0-9]/g, '');
  if (bare !== 'etapa') return false;
  const foldedTitle = foldAscii(fullTitle);
  if (/\bsu\s+etapa\b/i.test(foldedTitle)) return false;
  if (/^ETAPA$/.test(rawToken.replace(/[^A-Za-z]/g, ''))) return true;
  return /\b(etapa\s+ep|agua\s+potable|alcantarillado|acueducto|hidro|cortes?\s+de\s+agua|cuenca)\b/i.test(
    foldedTitle
  );
}

/**
 * Divide el titular en palabras resaltando cifras, entidades y focos clave sin saturar el bloque.
 */
export function splitBicolorHeadline(title: string): BicolorHeadlineToken[] {
  const cleanedTitle = cleanEditorialText(title);
  const words = cleanedTitle
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return [];

  const maxHighlights = Math.max(1, Math.min(Math.ceil(words.length * 0.45), words.length - 1));
  const highlightedFlags = words.map((raw) => {
    const bare = foldAscii(raw).replace(/[^a-z0-9%$]/g, '');
    if (!bare || STOPWORDS_ES.has(bare)) return false;
    if (/[\d%$]/.test(raw) || /\busd\b/i.test(bare)) return true;
    if (bare === 'etapa') return isEtapaUtilityContext(raw, cleanedTitle);
    return HIGH_SIGNAL_TOKENS.has(bare);
  });

  // Asegurar que no excedamos el 45-50% de tokens resaltados para mantener contraste bicolor
  let count = highlightedFlags.filter(Boolean).length;
  if (count > maxHighlights) {
    for (let i = 0; i < words.length && count > maxHighlights; i += 1) {
      if (highlightedFlags[i] && !/[\d%$]/.test(words[i]!)) {
        highlightedFlags[i] = false;
        count -= 1;
      }
    }
    for (let i = words.length - 1; i >= 0 && count > maxHighlights; i -= 1) {
      if (highlightedFlags[i]) {
        highlightedFlags[i] = false;
        count -= 1;
      }
    }
  }

  // Si ninguna palabra cayó por regla de cifra/entidad, destacar las últimas 2-3 palabras de impacto
  if (count === 0) {
    let added = 0;
    for (let i = words.length - 1; i >= 0 && added < Math.min(3, maxHighlights); i -= 1) {
      const bare = foldAscii(words[i]!).replace(/[^a-z0-9]/g, '');
      if (!bare || STOPWORDS_ES.has(bare)) continue;
      if (bare === 'etapa' && !isEtapaUtilityContext(words[i]!, cleanedTitle)) continue;
      highlightedFlags[i] = true;
      added += 1;
    }
    if (added === 0 && words.length > 0) {
      highlightedFlags[words.length - 1] = true;
    }
  }

  return words.map((w, i) => ({
    text: w.toLocaleUpperCase('es-EC'),
    highlight: Boolean(highlightedFlags[i]),
  }));
}

/**
 * Generador editorial 100% open source (Satori + Resvg + Sharp).
 * - Portada Web (1200x675 WebP): fotografía real limpia sin texto duplicado.
 * - Tarjeta Facebook (1080x1350 JPEG): 3 estilos editoriales propios full-bleed / marfil sin mencionar fuentes externas.
 * - Historia vertical (1080x1920 JPEG): full-bleed limpio hacia cholofino.com.
 */
export function isSyntheticDarkBackdropPath(filePath?: string): boolean {
  return Boolean(filePath && /-vid-primary\.(?:jpe?g|png|webp)$/i.test(filePath));
}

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
    templateOverride?: EditorialCardVariant;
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

    // 1. Portada Web limpia 1200x675 WebP (sin texto encima)
    if (!(input.preserveExistingCover && existsSync(webCoverAbsolutePath))) {
      if (existsSync(chosenBasePhoto) && chosenBasePhoto !== webCoverAbsolutePath) {
        await sharp(chosenBasePhoto)
          .resize(1200, 675, { fit: 'cover', position: 'attention' })
          .webp({ quality: 78, effort: 5 })
          .toFile(webCoverAbsolutePath);
      }
    }

    const sourcePhotoPath = existsSync(webCoverAbsolutePath)
      ? webCoverAbsolutePath
      : existsSync(chosenBasePhoto)
        ? chosenBasePhoto
        : null;

    if (sourcePhotoPath) {
      await sharp(sourcePhotoPath)
        .resize(600, 338, { fit: 'cover', position: 'centre' })
        .webp({ quality: 74, effort: 5 })
        .toFile(webCoverSmAbsolutePath);
    }

    const usableBackdropOverride =
      input.cardBackdropOverride &&
      existsSync(input.cardBackdropOverride) &&
      !isSyntheticDarkBackdropPath(input.cardBackdropOverride)
        ? input.cardBackdropOverride
        : null;

    // Usamos preferiblemente la foto original antes de recortarla a 16:9 cuando exista para conservar aire vertical 4:5 / 9:16
    const rawPhotoPreferred =
      usableBackdropOverride
        ? usableBackdropOverride
        : input.sourcePhotoOverride && existsSync(input.sourcePhotoOverride)
          ? input.sourcePhotoOverride
          : sourcePhotoPath;

    const fbVariant: EditorialCardVariant =
      input.templateOverride ??
      selectEditorialCardVariant({
        slug: input.slug,
        title: input.title,
        categoryLabel: input.categoryLabel,
        isTextPlateCover: input.isTextPlateCover,
      });

    const realPlateFallback = input.isTextPlateCover
      ? (usableBackdropOverride ??
          resolveRealFallbackBackdropPhoto(this.webPublicDir, input.slug, input.category))
      : null;

    const fbPhotoSource: string | Buffer | null = input.isTextPlateCover
      ? (realPlateFallback ??
          (await renderCleanEditorialBackdropBuffer({
            category: input.category,
            width: 1080,
            height: fbVariant === 'editorial-light' ? 1040 : 1350,
            variant: 'studio',
            format: 'jpeg',
          })))
      : rawPhotoPreferred;

    const hasRealFbPhoto = Boolean(!input.isTextPlateCover ? rawPhotoPreferred : realPlateFallback);

    let fbPhotoDataUri = '';
    if (fbPhotoSource) {
      const targetHeight = fbVariant === 'editorial-light' ? 1040 : 1350;
      const fbInput = typeof fbPhotoSource === 'string' ? readFileSync(fbPhotoSource) : fbPhotoSource;
      const jpegBuf = await sharp(fbInput)
        .resize(1080, targetHeight, { fit: 'cover', position: 'centre' })
        .jpeg({ quality: 86 })
        .toBuffer();
      fbPhotoDataUri = `data:image/jpeg;base64,${jpegBuf.toString('base64')}`;
    }

    // Logo oficial Sombrero Andino Minimal (blanco/transparente)
    const logoPath = resolve(this.webPublicDir, 'images/cholofino-logo-512.png');
    let logoDataUri = '';
    if (existsSync(logoPath)) {
      const logoBuf = await sharp(readFileSync(logoPath)).resize(52, 52).png().toBuffer();
      logoDataUri = `data:image/png;base64,${logoBuf.toString('base64')}`;
    }

    const satoriFonts = [
      { name: 'Playfair Display', data: fonts.serifBold, weight: 700 as const, style: 'normal' as const },
      { name: 'Outfit', data: fonts.sansRegular, weight: 400 as const, style: 'normal' as const },
      { name: 'Outfit', data: fonts.sansBold, weight: 700 as const, style: 'normal' as const },
      { name: 'Outfit', data: fonts.sansBlack, weight: 900 as const, style: 'normal' as const },
    ];

    const cleanTitle = cleanEditorialText(input.title);
    const cleanSummary = truncateAtWordBoundary(input.summary, 118);
    const cleanZone = cleanEditorialText(input.zone || 'Cuenca');
    const cleanCategory = cleanEditorialText(input.categoryLabel || 'Actualidad');
    const cleanPublished = cleanEditorialText(input.publishedLabel || '');
    const eyebrowDate = cleanPublished ? `${cleanZone} · ${cleanPublished}` : cleanZone;

    const headlineSizeSerif =
      cleanTitle.length > 105 ? 42 : cleanTitle.length > 82 ? 48 : cleanTitle.length > 56 ? 56 : 62;
    const isSecurityImpact = SECURITY_ALERT_PATTERN.test(foldAscii(cleanTitle));
    const impactAccentColor = isSecurityImpact ? '#b91c1c' : '#d97706';
    const impactHighlightTextColor = isSecurityImpact ? '#fde68a' : '#fbbf24';

    // 2. Tarjeta Facebook 4:5 (1080x1350 JPEG) con 3 plantillas editoriales propias
    let fbTree: Record<string, unknown>;

    if (fbVariant === 'impact-bicolor') {
      const tokens = splitBicolorHeadline(cleanTitle);
      const impactFontSize =
        cleanTitle.length > 105 ? 42 : cleanTitle.length > 78 ? 48 : cleanTitle.length > 52 ? 56 : 62;

      fbTree = {
        type: 'div',
        props: {
          style: {
            width: '1080px',
            height: '1350px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            position: 'relative',
            overflow: 'hidden',
            backgroundColor: '#11100f',
            fontFamily: 'Outfit',
          },
          children: [
            ...(fbPhotoDataUri
              ? [
                  {
                    type: 'img',
                    props: {
                      src: fbPhotoDataUri,
                      width: 1080,
                      height: 1350,
                      style: {
                        position: 'absolute',
                        top: '0',
                        left: '0',
                        width: '1080px',
                        height: '1350px',
                        objectFit: 'cover',
                      },
                    },
                  },
                ]
              : []),
            // Scrim superior suave para que los badges top respiren sin perder la foto
            {
              type: 'div',
              props: {
                style: {
                  position: 'absolute',
                  top: '0',
                  left: '0',
                  width: '1080px',
                  height: '200px',
                  background:
                    'linear-gradient(180deg, rgba(18, 17, 16, 0.58) 0%, rgba(18, 17, 16, 0.22) 55%, rgba(18, 17, 16, 0) 100%)',
                },
              },
            },
            // Scrim inferior cinematográfico en carbón neutro cálido
            {
              type: 'div',
              props: {
                style: {
                  position: 'absolute',
                  bottom: '0',
                  left: '0',
                  width: '1080px',
                  height: '660px',
                  background:
                    'linear-gradient(180deg, rgba(18, 17, 16, 0) 0%, rgba(18, 17, 16, 0.48) 38%, rgba(18, 17, 16, 0.86) 72%, rgba(18, 17, 16, 0.95) 100%)',
                },
              },
            },
            // Barra superior: píldora fecha/zona + sello CHOLOFINO
            {
              type: 'div',
              props: {
                style: {
                  position: 'relative',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '44px 56px 0',
                  width: '1080px',
                  boxSizing: 'border-box',
                },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: {
                        backgroundColor: impactAccentColor,
                        color: isSecurityImpact ? '#ffffff' : '#141210',
                        padding: '10px 22px',
                        borderRadius: '10px',
                        fontSize: '21px',
                        fontWeight: 900,
                        letterSpacing: '0.06em',
                        textTransform: 'uppercase',
                      },
                      children: eyebrowDate.toLocaleUpperCase('es-EC'),
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        alignItems: 'center',
                        gap: '12px',
                        backgroundColor: 'rgba(20, 19, 17, 0.78)',
                        border: '1px solid rgba(255, 255, 255, 0.22)',
                        padding: '8px 18px',
                        borderRadius: '12px',
                      },
                      children: [
                        ...(logoDataUri
                          ? [
                              {
                                type: 'img',
                                props: {
                                  src: logoDataUri,
                                  width: 38,
                                  height: 38,
                                  style: { width: '38px', height: '38px', borderRadius: '8px' },
                                },
                              },
                            ]
                          : []),
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontFamily: 'Playfair Display',
                              fontSize: '24px',
                              fontWeight: 700,
                              letterSpacing: '0.08em',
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
            // Bloque inferior centrado bicolor
            {
              type: 'div',
              props: {
                style: {
                  position: 'relative',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  padding: '0 58px 40px',
                  gap: '16px',
                  width: '1080px',
                  boxSizing: 'border-box',
                },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: {
                        fontSize: '25px',
                        fontWeight: 700,
                        letterSpacing: '0.20em',
                        color: '#fafaf9',
                        textTransform: 'uppercase',
                      },
                      children: cleanCategory.toLocaleUpperCase('es-EC'),
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        width: '100%',
                        height: '4px',
                        backgroundColor: impactAccentColor,
                        borderRadius: '2px',
                      },
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'center',
                        alignItems: 'baseline',
                        columnGap: '14px',
                        rowGap: '4px',
                        paddingTop: '4px',
                        paddingBottom: '8px',
                      },
                      children: tokens.map((tok) => ({
                        type: 'span',
                        props: {
                          style: {
                            fontFamily: 'Outfit',
                            fontSize: `${impactFontSize}px`,
                            fontWeight: 900,
                            lineHeight: 1.08,
                            letterSpacing: '-0.015em',
                            color: tok.highlight ? impactHighlightTextColor : '#ffffff',
                            textShadow: '0 4px 18px rgba(0, 0, 0, 0.75)',
                          },
                          children: tok.text,
                        },
                      })),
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
                        borderTop: '1px solid rgba(255, 255, 255, 0.18)',
                        paddingTop: '18px',
                      },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontSize: '18px',
                              fontWeight: 700,
                              letterSpacing: '0.12em',
                              color: '#d6d3d1',
                              textTransform: 'uppercase',
                            },
                            children: `CHOLOFINO NOTICIAS · ${cleanZone.toLocaleUpperCase('es-EC')}`,
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontSize: '23px',
                              fontWeight: 900,
                              letterSpacing: '0.03em',
                              color: '#fbbf24',
                            },
                            children: 'cholofino.com',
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
      };
    } else if (fbVariant === 'editorial-light') {
      const lightHeadlineSize =
        cleanTitle.length > 98 ? 44 : cleanTitle.length > 74 ? 50 : cleanTitle.length > 52 ? 56 : 62;

      fbTree = {
        type: 'div',
        props: {
          style: {
            width: '1080px',
            height: '1350px',
            display: 'flex',
            flexDirection: 'column',
            backgroundColor: '#f7f6f2',
            color: '#141210',
            fontFamily: 'Outfit',
            overflow: 'hidden',
          },
          children: [
            // Bloque editorial superior limpio sobre papel marfil
            {
              type: 'div',
              props: {
                style: {
                  display: 'flex',
                  flexDirection: 'column',
                  padding: '38px 62px 26px',
                  gap: '18px',
                  backgroundColor: '#f7f6f2',
                },
                children: [
                  // Cabecera centrada logo + wordmark CHOLOFINO
                  {
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: '8px',
                      },
                      children: [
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
                                        width: 44,
                                        height: 44,
                                        style: {
                                          width: '46px',
                                          height: '46px',
                                          borderRadius: '10px',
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
                                    fontSize: '34px',
                                    fontWeight: 700,
                                    letterSpacing: '0.10em',
                                    color: '#141210',
                                  },
                                  children: 'CHOLOFINO',
                                },
                              },
                            ],
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              width: '54px',
                              height: '4px',
                              backgroundColor: accent,
                              borderRadius: '2px',
                            },
                          },
                        },
                      ],
                    },
                  },
                  // Eyebrow fecha/zona + categoría
                  {
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '16px',
                        paddingTop: '6px',
                      },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              display: 'flex',
                              alignItems: 'center',
                              gap: '12px',
                            },
                            children: [
                              {
                                type: 'div',
                                props: {
                                  style: {
                                    width: '5px',
                                    height: '26px',
                                    backgroundColor: accent,
                                    borderRadius: '2px',
                                  },
                                },
                              },
                              {
                                type: 'div',
                                props: {
                                  style: {
                                    fontSize: '23px',
                                    fontWeight: 700,
                                    color: '#57534e',
                                  },
                                  children: eyebrowDate,
                                },
                              },
                            ],
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              backgroundColor: accent,
                              color: '#ffffff',
                              padding: '7px 18px',
                              borderRadius: '8px',
                              fontSize: '18px',
                              fontWeight: 700,
                              letterSpacing: '0.08em',
                              textTransform: 'uppercase',
                            },
                            children: cleanCategory,
                          },
                        },
                      ],
                    },
                  },
                  // Titular editorial serif negro de alto impacto
                  {
                    type: 'div',
                    props: {
                      style: {
                        fontFamily: 'Playfair Display',
                        fontSize: `${lightHeadlineSize}px`,
                        fontWeight: 700,
                        lineHeight: 1.11,
                        letterSpacing: '-0.015em',
                        color: '#141210',
                      },
                      children: cleanTitle,
                    },
                  },
                ],
              },
            },
            // Región fotográfica inferior con degradado suave desde papel marfil
            {
              type: 'div',
              props: {
                style: {
                  flex: 1,
                  width: '1080px',
                  display: 'flex',
                  position: 'relative',
                  overflow: 'hidden',
                  backgroundColor: '#1c1917',
                },
                children: [
                  ...(fbPhotoDataUri
                    ? [
                        {
                          type: 'img',
                          props: {
                            src: fbPhotoDataUri,
                            width: 1080,
                            height: 1040,
                            style: {
                              position: 'absolute',
                              top: '0',
                              left: '0',
                              width: '1080px',
                              height: '1040px',
                              objectFit: 'cover',
                            },
                          },
                        },
                      ]
                    : []),
                  {
                    type: 'div',
                    props: {
                      style: {
                        position: 'absolute',
                        top: '0',
                        left: '0',
                        width: '1080px',
                        height: '72px',
                        background:
                          'linear-gradient(180deg, rgba(247, 246, 242, 1) 0%, rgba(247, 246, 242, 0.55) 45%, rgba(247, 246, 242, 0) 100%)',
                      },
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        position: 'absolute',
                        bottom: '0',
                        left: '0',
                        width: '1080px',
                        height: '136px',
                        background:
                          'linear-gradient(180deg, rgba(18, 17, 16, 0) 0%, rgba(18, 17, 16, 0.30) 44%, rgba(18, 17, 16, 0.72) 78%, rgba(18, 17, 16, 0.88) 100%)',
                      },
                    },
                  },
                  ...(!hasRealFbPhoto && (cleanSummary.length > 0 || (input.keyPoints || []).length > 0)
                    ? [
                        {
                          type: 'div',
                          props: {
                            style: {
                              position: 'relative',
                              flex: 1,
                              alignSelf: 'center',
                              margin: '64px 62px 96px',
                              padding: '44px 48px',
                              borderRadius: '18px',
                              backgroundColor: 'rgba(247, 246, 242, 0.95)',
                              border: '1px solid #d6d3d1',
                              borderLeft: `8px solid ${accent}`,
                              display: 'flex',
                              flexDirection: 'column',
                              justifyContent: 'center',
                              gap: '24px',
                            },
                            children: [
                              {
                                type: 'div',
                                props: {
                                  style: {
                                    fontSize: '32px',
                                    fontWeight: 700,
                                    lineHeight: 1.38,
                                    color: '#141210',
                                  },
                                  children: cleanSummary,
                                },
                              },
                              ...(input.keyPoints || []).slice(0, 3).map((pt) => ({
                                type: 'div',
                                props: {
                                  style: {
                                    fontSize: '25px',
                                    fontWeight: 400,
                                    lineHeight: 1.35,
                                    color: '#44403c',
                                  },
                                  children: `• ${truncateAtWordBoundary(pt, 110)}`,
                                },
                              })),
                            ],
                          },
                        },
                      ]
                    : []),
                  {
                    type: 'div',
                    props: {
                      style: {
                        position: 'absolute',
                        bottom: '28px',
                        left: '62px',
                        right: '62px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontSize: '18px',
                              fontWeight: 700,
                              letterSpacing: '0.12em',
                              color: '#e7e5e4',
                              textTransform: 'uppercase',
                            },
                            children: `CUENCA · AUSTRO · ECUADOR`,
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontSize: '23px',
                              fontWeight: 900,
                              letterSpacing: '0.03em',
                              color: '#fbbf24',
                            },
                            children: 'cholofino.com',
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
      };
    } else {
      // 'editorial-dark': 100% full-bleed photo, centered clean Sombrero logo top, crisp Playfair + summary deck bottom
      const includeSummary = cleanTitle.length <= 92 && cleanSummary.length >= 24;

      fbTree = {
        type: 'div',
        props: {
          style: {
            width: '1080px',
            height: '1350px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            position: 'relative',
            overflow: 'hidden',
            backgroundColor: '#141413',
            color: '#fafaf9',
            fontFamily: 'Outfit',
          },
          children: [
            ...(fbPhotoDataUri
              ? [
                  {
                    type: 'img',
                    props: {
                      src: fbPhotoDataUri,
                      width: 1080,
                      height: 1350,
                      style: {
                        position: 'absolute',
                        top: '0',
                        left: '0',
                        width: '1080px',
                        height: '1350px',
                        objectFit: 'cover',
                      },
                    },
                  },
                ]
              : []),
            // Scrim superior suave para el encabezado centrado
            {
              type: 'div',
              props: {
                style: {
                  position: 'absolute',
                  top: '0',
                  left: '0',
                  width: '1080px',
                  height: '240px',
                  background:
                    'linear-gradient(180deg, rgba(18, 17, 16, 0.72) 0%, rgba(18, 17, 16, 0.30) 55%, rgba(18, 17, 16, 0) 100%)',
                },
              },
            },
            // Scrim inferior en carbón neutro cálido
            {
              type: 'div',
              props: {
                style: {
                  position: 'absolute',
                  bottom: '0',
                  left: '0',
                  width: '1080px',
                  height: '720px',
                  background:
                    'linear-gradient(180deg, rgba(18, 17, 16, 0) 0%, rgba(18, 17, 16, 0.46) 36%, rgba(18, 17, 16, 0.86) 72%, rgba(18, 17, 16, 0.96) 100%)',
                },
              },
            },
            // Cabecera centrada oficial CHOLOFINO
            {
              type: 'div',
              props: {
                style: {
                  position: 'relative',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  paddingTop: '44px',
                  gap: '10px',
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
                        ...(logoDataUri
                          ? [
                              {
                                type: 'img',
                                props: {
                                  src: logoDataUri,
                                  width: 48,
                                  height: 48,
                                  style: { width: '48px', height: '48px', borderRadius: '10px' },
                                },
                              },
                            ]
                          : []),
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontFamily: 'Playfair Display',
                              fontSize: '36px',
                              fontWeight: 700,
                              letterSpacing: '0.11em',
                              color: '#ffffff',
                              textShadow: '0 2px 12px rgba(0,0,0,0.65)',
                            },
                            children: 'CHOLOFINO',
                          },
                        },
                      ],
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        width: '48px',
                        height: '4px',
                        backgroundColor: accent,
                        borderRadius: '2px',
                      },
                    },
                  },
                ],
              },
            },
            // Bloque editorial inferior
            {
              type: 'div',
              props: {
                style: {
                  position: 'relative',
                  display: 'flex',
                  flexDirection: 'column',
                  padding: '0 64px 42px',
                  gap: '18px',
                },
                children: [
                  // Eyebrow con barra vertical acento + fecha/zona + categoría
                  {
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '16px',
                      },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              display: 'flex',
                              alignItems: 'center',
                              gap: '12px',
                            },
                            children: [
                              {
                                type: 'div',
                                props: {
                                  style: {
                                    width: '5px',
                                    height: '26px',
                                    backgroundColor: accent,
                                    borderRadius: '2px',
                                  },
                                },
                              },
                              {
                                type: 'div',
                                props: {
                                  style: {
                                    fontSize: '24px',
                                    fontWeight: 700,
                                    color: '#f5f5f4',
                                  },
                                  children: eyebrowDate,
                                },
                              },
                            ],
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              backgroundColor: accent,
                              color: '#ffffff',
                              padding: '7px 18px',
                              borderRadius: '8px',
                              fontSize: '18px',
                              fontWeight: 700,
                              letterSpacing: '0.08em',
                              textTransform: 'uppercase',
                            },
                            children: cleanCategory,
                          },
                        },
                      ],
                    },
                  },
                  // Titular serif principal
                  {
                    type: 'div',
                    props: {
                      style: {
                        fontFamily: 'Playfair Display',
                        fontSize: `${headlineSizeSerif}px`,
                        fontWeight: 700,
                        lineHeight: 1.11,
                        letterSpacing: '-0.015em',
                        color: '#ffffff',
                        textShadow: '0 4px 18px rgba(0, 0, 0, 0.65)',
                      },
                      children: cleanTitle,
                    },
                  },
                  ...(includeSummary
                    ? [
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontSize: '26px',
                              fontWeight: 400,
                              lineHeight: 1.38,
                              color: '#d6d3d1',
                            },
                            children: cleanSummary,
                          },
                        },
                      ]
                    : []),
                  // Pie minimalista de marca
                  {
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        borderTop: '1px solid rgba(255, 255, 255, 0.18)',
                        paddingTop: '18px',
                        marginTop: '4px',
                      },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontSize: '18px',
                              fontWeight: 700,
                              letterSpacing: '0.12em',
                              color: '#a8a29e',
                              textTransform: 'uppercase',
                            },
                            children: 'CUENCA · AUSTRO · ECUADOR',
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontSize: '24px',
                              fontWeight: 900,
                              letterSpacing: '0.03em',
                              color: '#fbbf24',
                            },
                            children: 'cholofino.com',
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
      };
    }

    const fbSvg = await satori(fbTree as Parameters<typeof satori>[0], {
      width: 1080,
      height: 1350,
      fonts: satoriFonts,
    });

    const fbPngBuffer = new Resvg(fbSvg, { fitTo: { mode: 'width', value: 1080 } })
      .render()
      .asPng();
    await sharp(fbPngBuffer)
      .jpeg({ quality: 86, mozjpeg: true })
      .toFile(fbCardAbsolutePath);

    // 3. Historia vertical 9:16 (1080x1920 JPEG) full-bleed limpio hacia cholofino.com
    const storyPhotoSource: string | Buffer | null = input.isTextPlateCover
      ? (realPlateFallback ??
          (await renderCleanEditorialBackdropBuffer({
            category: input.category,
            width: 1080,
            height: 1920,
            variant: 'studio',
            format: 'jpeg',
          })))
      : rawPhotoPreferred;

    let storyPhotoDataUri = fbPhotoDataUri;
    if (storyPhotoSource) {
      const storyInput = typeof storyPhotoSource === 'string' ? readFileSync(storyPhotoSource) : storyPhotoSource;
      const storyBuf = await sharp(storyInput)
        .resize(1080, 1920, { fit: 'cover', position: 'centre' })
        .jpeg({ quality: 84 })
        .toBuffer();
      storyPhotoDataUri = `data:image/jpeg;base64,${storyBuf.toString('base64')}`;
    }

    const storyHeadlineSize =
      cleanTitle.length > 96 ? 48 : cleanTitle.length > 72 ? 56 : cleanTitle.length > 48 ? 62 : 68;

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
            position: 'relative',
            overflow: 'hidden',
            backgroundColor: '#141413',
            color: '#fafaf9',
            fontFamily: 'Outfit',
          },
          children: [
            ...(storyPhotoDataUri
              ? [
                  {
                    type: 'img',
                    props: {
                      src: storyPhotoDataUri,
                      width: 1080,
                      height: 1920,
                      style: {
                        position: 'absolute',
                        top: '0',
                        left: '0',
                        width: '1080px',
                        height: '1920px',
                        objectFit: 'cover',
                      },
                    },
                  },
                ]
              : []),
            {
              type: 'div',
              props: {
                style: {
                  position: 'absolute',
                  top: '0',
                  left: '0',
                  width: '1080px',
                  height: '380px',
                  background:
                    'linear-gradient(180deg, rgba(18, 17, 16, 0.72) 0%, rgba(18, 17, 16, 0.30) 55%, rgba(18, 17, 16, 0) 100%)',
                },
              },
            },
            {
              type: 'div',
              props: {
                style: {
                  position: 'absolute',
                  bottom: '0',
                  left: '0',
                  width: '1080px',
                  height: '860px',
                  background:
                    'linear-gradient(180deg, rgba(18, 17, 16, 0) 0%, rgba(18, 17, 16, 0.48) 32%, rgba(18, 17, 16, 0.88) 68%, rgba(18, 17, 16, 0.96) 100%)',
                },
              },
            },
            // Cabecera Story dentro de zona segura FB/IG Stories (>=248px para no chocar con avatar y nombre de página)
            {
              type: 'div',
              props: {
                style: {
                  position: 'relative',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '248px 58px 0',
                  width: '1080px',
                  boxSizing: 'border-box',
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
                        fontSize: '23px',
                        fontWeight: 700,
                        letterSpacing: '0.08em',
                        textTransform: 'uppercase',
                      },
                      children: `${cleanZone} · ${cleanCategory}`,
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        backgroundColor: 'rgba(20, 19, 17, 0.80)',
                        color: '#ffffff',
                        padding: '10px 20px',
                        borderRadius: '12px',
                        border: '1px solid rgba(255,255,255,0.22)',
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
                                  style: { width: '44px', height: '44px', borderRadius: '8px' },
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
                              letterSpacing: '0.07em',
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
            // Bloque editorial inferior dentro de zona segura (bottom >= 140px para no chocar con UI de Stories)
            {
              type: 'div',
              props: {
                style: {
                  position: 'relative',
                  display: 'flex',
                  flexDirection: 'column',
                  padding: '0 64px 148px',
                  gap: '24px',
                },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        alignItems: 'center',
                        gap: '12px',
                      },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              width: '6px',
                              height: '28px',
                              backgroundColor: accent,
                              borderRadius: '2px',
                            },
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontSize: '24px',
                              fontWeight: 700,
                              color: '#e7e5e4',
                            },
                            children: eyebrowDate,
                          },
                        },
                      ],
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        fontFamily: 'Playfair Display',
                        fontSize: `${storyHeadlineSize}px`,
                        fontWeight: 700,
                        lineHeight: 1.12,
                        letterSpacing: '-0.015em',
                        color: '#ffffff',
                        textShadow: '0 4px 18px rgba(0,0,0,0.65)',
                      },
                      children: cleanTitle,
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        fontSize: '30px',
                        lineHeight: 1.42,
                        color: '#d6d3d1',
                      },
                      children: cleanSummary,
                    },
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        backgroundColor: '#f7f6f2',
                        border: '1px solid rgba(255, 255, 255, 0.28)',
                        padding: '20px 30px',
                        borderRadius: '14px',
                      },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              fontSize: '23px',
                              fontWeight: 700,
                              color: '#44403c',
                              letterSpacing: '0.03em',
                            },
                            children: 'LEE LA NOTA COMPLETA EN',
                          },
                        },
                        {
                          type: 'div',
                          props: {
                            style: {
                              display: 'flex',
                              alignItems: 'center',
                              gap: '10px',
                              fontSize: '26px',
                              fontWeight: 900,
                              color: '#141210',
                              letterSpacing: '0.03em',
                            },
                            children: [
                              {
                                type: 'div',
                                props: {
                                  style: {
                                    width: '8px',
                                    height: '8px',
                                    borderRadius: '4px',
                                    backgroundColor: '#b91c1c',
                                  },
                                },
                              },
                              'CHOLOFINO.COM',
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
          body: cleanKeys[2] || cleanSummary,
          debate: '¿Cómo se vive esto en tu sector de Cuenca? Te leemos en comentarios.',
          footer: 'Nota completa en cholofino.com · Primer comentario (4/4)',
        },
      ];

      const extraSlides: string[] = [];
      for (let idx = 0; idx < slideSpecs.length; idx++) {
        const spec = slideSpecs[idx]!;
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
                boxSizing: 'border-box',
                backgroundColor: '#f7f6f2',
                color: '#141210',
                fontFamily: 'Outfit',
                borderTop: `6px solid ${accent}`,
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      borderBottom: '2px solid #e7e5e4',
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
                                  color: '#141210',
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
                            color: '#b45309',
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
                            color: '#141210',
                            borderLeft: `6px solid ${accent}`,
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
                                  backgroundColor: '#ffffff',
                                  border: '1px solid #d6d3d1',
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
                                        color: '#b45309',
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
                                        color: '#141210',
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
                                  backgroundColor: '#ffffff',
                                  border: '1px solid #d6d3d1',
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
                                        color: '#b45309',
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
                                        color: '#141210',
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
                          style: { fontSize: '21px', color: '#57534e', fontWeight: 700 },
                          children: cleanEditorialText(`${cleanZone} · ${cleanCategory} · ${cleanPublished}`),
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            backgroundColor: '#1c1917',
                            color: '#f7f6f2',
                            padding: '20px 28px',
                            borderRadius: '12px',
                            fontSize: '24px',
                            fontWeight: 700,
                            textAlign: 'center',
                            borderBottom: '3px solid #fbbf24',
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
