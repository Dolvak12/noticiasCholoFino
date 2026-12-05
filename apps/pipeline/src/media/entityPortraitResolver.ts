import { BOT_USER_AGENT } from '../config/sources.js';

export interface FeaturedPersonCandidate {
  url: string;
  creditLabel: string;
  isPortrait: true;
  personName: string;
}

const PERSON_ALIASES: Array<{ match: RegExp; canonical: string }> = [
  {
    match: /\b(cristian zamora|alcalde de cuenca|alcalde zamora)\b/i,
    canonical: 'Cristian Zamora',
  },
  {
    match: /\b(jota lloret|jotismo|juan cristobal lloret|prefecto del azuay|prefecto lloret)\b/i,
    canonical: 'Juan Cristóbal Lloret',
  },
  {
    match: /\b(marisol penaloza|vicealcaldesa de cuenca|vicealcaldesa penaloza)\b/i,
    canonical: 'Marisol Peñaloza',
  },
  {
    match: /\b(daniel noboa|presidente noboa)\b/i,
    canonical: 'Daniel Noboa',
  },
  {
    match: /\bveronica abad\b/i,
    canonical: 'Verónica Abad',
  },
  {
    match: /\bmiguel angel loor\b/i,
    canonical: 'Miguel Ángel Loor',
  },
  {
    match: /\benner valencia\b/i,
    canonical: 'Enner Valencia',
  },
  {
    match: /\bmoises caicedo\b/i,
    canonical: 'Moisés Caicedo',
  },
  {
    match: /\bpiero hincapie\b/i,
    canonical: 'Piero Hincapié',
  },
  {
    match: /\brichard carapaz\b/i,
    canonical: 'Richard Carapaz',
  },
];

const NON_PERSON_STOPWORDS = new Set([
  'municipio',
  'prefectura',
  'alcaldia',
  'policia',
  'universidad',
  'ministerio',
  'gobierno',
  'asamblea',
  'concejo',
  'consejo',
  'centro',
  'parque',
  'estadio',
  'copa',
  'liga',
  'cuenca',
  'azuay',
  'canar',
  'ecuador',
  'quito',
  'guayaquil',
  'tranvia',
  'etapa',
  'centrosur',
  'emov',
  'naciones',
  'corte',
  'fiscalia',
  'defensoria',
  'contraloria',
  'banco',
  'instituto',
  'hospital',
  'casa',
  'puente',
  'via',
  'avenida',
  'calle',
  'plaza',
  'iglesia',
  'catedral',
  'nino',
  'viajero',
  'primavera',
  'estrategia',
  'regional',
  'nacional',
  'deportivo',
  'independiente',
  'catolica',
  'valle',
  'salud',
  'publica',
  'azogues',
  'loja',
  'latinoamerica',
]);

const UNWANTED_PORTRAIT_MEDIA_RE =
  /(logo|flag|coat_of_arms|escudo|bandera|map|mapa|icon|signature|firma|sello|chart|diagram|seal|emblem)/i;

function normalizeFolded(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function isLikelyPersonCandidate(phrase: string): boolean {
  const words = phrase.trim().split(/\s+/);
  if (words.length < 2 || words.length > 3) return false;
  for (const w of words) {
    const clean = normalizeFolded(w).replace(/[^a-z]/g, '');
    if (clean.length < 3 || NON_PERSON_STOPWORDS.has(clean)) {
      return false;
    }
  }
  return true;
}

/**
 * Detecta personas protagonistas citadas en titular, etiquetas o resumen.
 * Prioriza autoridades locales del Azuay/Cuenca y figuras nacionales conocidas.
 */
export function detectFeaturedPeople(
  title: string,
  tags: string[],
  summary = ''
): string[] {
  const combined = `${title} ${(tags || []).join(' ')} ${summary}`;
  const folded = normalizeFolded(combined);

  const found: string[] = [];
  const seen = new Set<string>();

  for (const entry of PERSON_ALIASES) {
    if (entry.match.test(folded) && !seen.has(entry.canonical)) {
      seen.add(entry.canonical);
      found.push(entry.canonical);
    }
  }

  const properRe =
    /\b([A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}){1,2})\b/g;
  let m: RegExpExecArray | null;
  while ((m = properRe.exec(title)) !== null) {
    const cand = m[1].trim();
    if (!seen.has(cand) && isLikelyPersonCandidate(cand)) {
      seen.add(cand);
      found.push(cand);
      if (found.length >= 3) break;
    }
  }

  return found.slice(0, 3);
}

/**
 * Busca retratos reales con licencia abierta en Wikipedia (ES) y Wikimedia Commons
 * sin filtrar etiquetas de retrato/ceremonia.
 */
export async function fetchPersonCandidates(
  personName: string
): Promise<FeaturedPersonCandidate[]> {
  const cleanName = personName.trim();
  if (!cleanName) return [];

  const out: FeaturedPersonCandidate[] = [];
  const seenUrls = new Set<string>();

  // 1. Wikipedia ES Summary API (directa y rápida para autoridades y figuras públicas)
  try {
    const wikiTitle = encodeURIComponent(cleanName.replace(/\s+/g, '_'));
    const res = await fetch(
      `https://es.wikipedia.org/api/rest_v1/page/summary/${wikiTitle}`,
      {
        signal: AbortSignal.timeout(6500),
        headers: {
          'User-Agent': BOT_USER_AGENT,
          Accept: 'application/json',
        },
      }
    );
    if (res.ok) {
      const data = (await res.json()) as {
        originalimage?: { source?: string };
        thumbnail?: { source?: string };
      };
      const url = (data.originalimage?.source || data.thumbnail?.source || '').trim();
      if (
        url.startsWith('https://') &&
        !/\.(svg|gif)(\?|$)/i.test(url) &&
        !UNWANTED_PORTRAIT_MEDIA_RE.test(url)
      ) {
        seenUrls.add(url);
        out.push({
          url,
          creditLabel: `Foto: ${cleanName} (Wikipedia / Wikimedia Commons)`,
          isPortrait: true,
          personName: cleanName,
        });
      }
    }
  } catch {
    // Seguir con Wikimedia Commons
  }

  // 2. Wikimedia Commons search (permite retratos/actos oficiales)
  try {
    const apiUrl =
      'https://commons.wikimedia.org/w/api.php?action=query&generator=search' +
      `&gsrsearch=${encodeURIComponent(cleanName)}` +
      '&gsrnamespace=6&gsrlimit=6&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1280&format=json';
    const res = await fetch(apiUrl, {
      signal: AbortSignal.timeout(7500),
      headers: {
        'User-Agent': BOT_USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (res.ok) {
      const data = (await res.json()) as {
        query?: {
          pages?: Record<
            string,
            {
              title?: string;
              imageinfo?: Array<{
                url?: string;
                thumburl?: string;
                mime?: string;
                width?: number;
                height?: number;
                extmetadata?: {
                  Artist?: { value?: string };
                  LicenseShortName?: { value?: string };
                };
              }>;
            }
          >;
        };
      };

      for (const page of Object.values(data.query?.pages || {})) {
        const pageTitle = page.title || '';
        if (UNWANTED_PORTRAIT_MEDIA_RE.test(pageTitle)) continue;
        const info = page.imageinfo?.[0];
        if (!info) continue;
        const mime = (info.mime || '').toLowerCase();
        if (mime !== 'image/jpeg' && mime !== 'image/png') continue;
        if ((info.width ?? 0) < 420 || (info.height ?? 0) < 350) continue;

        const url = (info.thumburl || info.url || '').trim();
        if (!url.startsWith('https://') || seenUrls.has(url)) continue;

        const rawArtist = info.extmetadata?.Artist?.value || 'Wikimedia Commons';
        const artist =
          rawArtist.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 48) ||
          'Colaborador';
        const lic = (info.extmetadata?.LicenseShortName?.value || 'CC').trim();

        seenUrls.add(url);
        out.push({
          url,
          creditLabel: `Foto: ${cleanName} · ${artist} (${lic} · Wikimedia Commons)`,
          isPortrait: true,
          personName: cleanName,
        });
      }
    }
  } catch {
    // Devolver lo encontrado hasta ahora
  }

  return out;
}
