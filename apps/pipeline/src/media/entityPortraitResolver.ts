import { BOT_USER_AGENT } from '../config/sources.js';
import { lookupPeopleBank } from './peopleBank.js';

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
  {
    match: /\brafael correa\b/i,
    canonical: 'Rafael Correa',
  },
  {
    match: /\bjorge glas\b/i,
    canonical: 'Jorge Glas',
  },
  {
    match: /\bdiana salazar\b/i,
    canonical: 'Diana Salazar',
  },
  {
    match: /\bpaola pabon\b/i,
    canonical: 'Paola Pabón',
  },
  {
    match: /\bpabel munoz\b/i,
    canonical: 'Pabel Muñoz',
  },
  {
    match: /\baquiles alvarez\b/i,
    canonical: 'Aquiles Álvarez',
  },
  {
    match: /\bwilman teran\b/i,
    canonical: 'Wilman Terán',
  },
  {
    match: /\bmarcelo cabrera\b/i,
    canonical: 'Marcelo Cabrera',
  },
  {
    match: /\bpedro palacios\b/i,
    canonical: 'Pedro Palacios',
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
  /(logo|flag|coat_of_arms|escudo|bandera|map|mapa|icon|signature|firma|sello|chart|diagram|seal|emblem|tomb|grave|tumba|lapida|mausoleo|cripta|crypt|monument|statue|estatua|busto|bust|plaque|placa|cemetery|cementerio|memorial|sepulcr|coffin|ataud|urn|urna|coin|moneda|billete|banknote|stamp|calle|street|building|edificio|mascot|mascota|botarga|disfraz|cuy|costume|festival|desfile|carnaval|comparsa|peluche|puppet|clown|payaso)/i;

const ECUADOR_TOPONYM_PHRASES = new Set([
  'camilo ponce enriquez',
  'ponce enriquez',
  'simon bolivar',
  'eloy alfaro',
  'vicente rocafuerte',
  'alejandro serrano aguilar',
  'vicente corral moscoso',
  'jose carrasco arteaga',
  'ordonez lasso',
  'remigio crespo',
  'antonio ante',
  'pedro vicente maldonado',
  'alfredo baquerizo moreno',
  'marcelino mariduena',
  'isidro ayora',
  'pedro carbo',
  'pedro moncayo',
  'gonzalo pizarro',
  'francisco de orellana',
  'general villamil',
  'santa isabel',
  'san fernando',
  'sevilla de oro',
  'santa elena',
  'santo domingo',
  'estero piedras',
  'parque calderon',
  'puente roto',
  'solano',
  'huayna capac',
  'molleturo',
  'gualaceo',
  'paute',
  'sigsig',
  'giron',
  'nabon',
  'chordeleg',
  'azogues',
  'biblian',
  'la troncal',
  'el tambo',
  'el pan',
  'guachapala',
  'pucara',
  'cuerpo de bomberos',
]);

const GEO_BEFORE_RE_PREFIX =
  '(?:canton|parroquia|municipio de|ciudad de|sector|barrio|via|carretera|avenida|av\\.?|calle|puente|rio|estero|hospital|clinica|estadio|parque|plaza|escuela|colegio|universidad|mercado|terminal|aeropuerto|emergencia a|emergencia en|afectaciones en|lluvias en|danos en|en el canton|en la parroquia)\\s+(?:el\\s+|la\\s+|los\\s+|las\\s+)?';

const GEO_AFTER_RE_SUFFIX =
  '\\s+y\\s+(?:molleturo|cuenca|gualaceo|paute|sigsig|giron|azuay|canar|azogues|tarqui|sayausi|banos|ricaurte)\\b';

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Returns true when a capitalized phrase functions as an Ecuadorian place/institution name
 * (e.g. "Camilo Ponce Enríquez", "Hospital Vicente Corral Moscoso") rather than a living person.
 */
export function isUsedAsToponymInText(candidate: string, fullText = ''): boolean {
  const normCand = normalizeFolded(candidate).replace(/\s+/g, ' ').trim();
  if (!normCand) return true;

  if (ECUADOR_TOPONYM_PHRASES.has(normCand)) return true;
  for (const topo of ECUADOR_TOPONYM_PHRASES) {
    if (normCand.includes(topo) || topo.includes(normCand)) {
      if (normCand.length >= 6 && topo.length >= 6) return true;
    }
  }

  const normText = normalizeFolded(fullText).replace(/\s+/g, ' ').trim();
  if (!normText) return false;

  const escapedCand = escapeRegex(normCand);
  const beforeRe = new RegExp(`${GEO_BEFORE_RE_PREFIX}${escapedCand}\\b`, 'i');
  if (beforeRe.test(normText)) return true;

  const afterRe = new RegExp(`\\b${escapedCand}${GEO_AFTER_RE_SUFFIX}`, 'i');
  if (afterRe.test(normText)) return true;

  return false;
}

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

export function isEcuadorianContext(text: string): boolean {
  const folded = normalizeFolded(text);
  return /\b(ecuador|ecuatorian[oa]s?|cuenca|azuay|quito|guayaquil|asamblea nacional|presidencia|ministerio|prefect|alcald)\b/.test(
    folded
  );
}

/**
 * Validates that a Wikidata entity payload represents a living human (P31=Q5, no P570 death date
 * unless explicitly permitted) linked to Ecuador (P27=Q736 or Ecuadorian Spanish description)
 * with a valid non-grave/non-emblem P18 portrait filename.
 */
export function isVerifiedEcuadorianHumanEntity(
  entity: {
    claims?: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>>;
    descriptions?: { es?: { value?: string } };
  },
  options?: { allowHistorical?: boolean }
): string | undefined {
  const claims = entity?.claims || {};
  const isHuman = (claims.P31 || []).some((c) => {
    const val = c?.mainsnak?.datavalue?.value as { id?: string } | undefined;
    return val?.id === 'Q5';
  });
  if (!isHuman) return undefined;

  if (!options?.allowHistorical && Array.isArray(claims.P570) && claims.P570.length > 0) {
    return undefined;
  }

  const isEcuadorCitizen = (claims.P27 || []).some((c) => {
    const val = c?.mainsnak?.datavalue?.value as { id?: string } | undefined;
    return val?.id === 'Q736';
  });
  const descEs = entity?.descriptions?.es?.value || '';
  if (!isEcuadorCitizen && !isEcuadorianContext(descEs)) {
    return undefined;
  }

  const p18Val = claims.P18?.[0]?.mainsnak?.datavalue?.value;
  if (typeof p18Val !== 'string') return undefined;
  const fileName = p18Val.trim();
  if (!fileName || /\.(svg|gif)(\?|$)/i.test(fileName) || UNWANTED_PORTRAIT_MEDIA_RE.test(fileName)) {
    return undefined;
  }
  return fileName;
}

function collectProperNameCandidates(
  sourceText: string,
  toponymContext: string,
  addCandidate: (name: string) => void,
  hasName: (name: string) => boolean,
  count: () => number
): void {
  const properRe =
    /\b([A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}){1,2})\b/g;
  let m: RegExpExecArray | null;
  while ((m = properRe.exec(sourceText)) !== null) {
    const cand = m[1].trim();
    if (
      !hasName(cand) &&
      isLikelyPersonCandidate(cand) &&
      !isUsedAsToponymInText(cand, toponymContext)
    ) {
      addCandidate(cand);
      if (count() >= 3) break;
    }
  }
}

/**
 * Detecta personas protagonistas citadas en titular, etiquetas, resumen o extracción LLM.
 * Cuando el titular ya nombra a una o más personas, NO cae en secundarios de la bajada/etiquetas.
 * Filtra topónimos ecuatorianos (cantones, hospitales, vías o estadios con nombres propios).
 */
export function detectFeaturedPeople(
  title: string,
  tags: string[],
  summary = '',
  extraPeople: string[] = []
): string[] {
  const headlineFound: string[] = [];
  const headlineSeen = new Set<string>();
  const addHeadline = (name: string) => {
    const clean = name.trim();
    if (clean && !headlineSeen.has(clean)) {
      headlineSeen.add(clean);
      headlineFound.push(clean);
    }
  };

  const foldedTitle = normalizeFolded(title);
  const titleAliasMatches: Array<{ canonical: string; index: number }> = [];
  for (const entry of PERSON_ALIASES) {
    const m = new RegExp(entry.match.source, 'i').exec(foldedTitle);
    if (m && !isUsedAsToponymInText(entry.canonical, title)) {
      titleAliasMatches.push({ canonical: entry.canonical, index: m.index });
    }
  }
  titleAliasMatches.sort((a, b) => a.index - b.index);
  for (const hit of titleAliasMatches) {
    addHeadline(hit.canonical);
  }
  collectProperNameCandidates(
    title,
    title,
    addHeadline,
    (n) => headlineSeen.has(n),
    () => headlineFound.length
  );
  if (headlineFound.length > 0) {
    return headlineFound.slice(0, 3);
  }

  const combined = `${title} ${(tags || []).join(' ')} ${summary} ${(extraPeople || []).join(' ')}`;
  const folded = normalizeFolded(combined);
  const searchSource = `${title}. ${summary}`;

  const found: string[] = [];
  const seen = new Set<string>();
  const addCandidate = (name: string) => {
    const clean = name.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      found.push(clean);
    }
  };

  for (const entry of PERSON_ALIASES) {
    if (entry.match.test(folded) && !isUsedAsToponymInText(entry.canonical, searchSource)) {
      addCandidate(entry.canonical);
    }
  }

  for (const extra of extraPeople) {
    if (found.length >= 3) break;
    if (isLikelyPersonCandidate(extra) && !isUsedAsToponymInText(extra, searchSource)) {
      addCandidate(extra);
    }
  }

  collectProperNameCandidates(
    searchSource,
    searchSource,
    addCandidate,
    (n) => seen.has(n),
    () => found.length
  );

  return found.slice(0, 3);
}

const PUBLIC_OFFICIAL_ROLE_RE =
  /(?:alcald(?:e|esa)|vicealcald(?:e|esa)|prefect[oa]|president[ea]|expresident[ea]|vicepresident[ea]|exvicepresident[ea]|ministr[oa]|exministr[oa]|asamble[ií]sta|concejal[a]?|gobernador[a]?|fiscal\s+general|contralor[a]?|defensor(?:a)?\s+del\s+pueblo|juez\s+nacional)/i;

/**
 * Returns only verified public officials/authorities mentioned in sensitive judicial or serious-crime
 * stories (never private citizens, victims, or minors) so verified institutional portraits can appear.
 */
export function detectVerifiedPublicOfficials(
  title: string,
  _tags: string[],
  summary = '',
  _extraPeople: string[] = []
): string[] {
  // Solo se admiten figuras públicas o autoridades nombradas directamente en el titular o bajada real.
  const candidates = detectFeaturedPeople(title, [], summary, []);
  if (candidates.length === 0) return [];

  const searchFolded = normalizeFolded(`${title}. ${summary}`);
  const out: string[] = [];

  for (const name of candidates) {
    const foldedName = normalizeFolded(name);
    const isKnownPublicAlias = PERSON_ALIASES.some(
      (entry) => entry.match.test(foldedName) || entry.canonical === name
    );
    const hasBankPhoto = lookupPeopleBank(name).length > 0;

    let hasExplicitOfficeTitle = false;
    if (!isKnownPublicAlias && !hasBankPhoto) {
      const esc = escapeRegex(foldedName);
      const roleNearName = new RegExp(
        `(?:${PUBLIC_OFFICIAL_ROLE_RE.source}[^.]{0,45}\\b${esc}\\b|\\b${esc}\\b[^.]{0,45}${PUBLIC_OFFICIAL_ROLE_RE.source})`,
        'i'
      );
      hasExplicitOfficeTitle = roleNearName.test(searchFolded);
    }

    if (isKnownPublicAlias || hasBankPhoto || hasExplicitOfficeTitle) {
      out.push(name);
    }
  }

  return out;
}

/**
 * Busca retratos reales de personas vivas con licencia abierta en Wikipedia (ES), Wikidata y Wikimedia Commons,
 * bloqueando topónimos, fallecidos históricos, tumbas o monumentos.
 */
export async function fetchPersonCandidates(
  personName: string,
  options?: { allowHistorical?: boolean }
): Promise<FeaturedPersonCandidate[]> {
  const cleanName = personName.trim();
  if (!cleanName) return [];

  const out: FeaturedPersonCandidate[] = [];
  const seenUrls = new Set<string>();

  // 0. Banco propio de caras (fotos oficiales ya verificadas por pie de foto): concejales, gerentes, directores.
  for (const cand of lookupPeopleBank(cleanName)) {
    if (!seenUrls.has(cand.url)) {
      seenUrls.add(cand.url);
      out.push(cand);
    }
  }

  const foldedName = normalizeFolded(cleanName);
  const isKnownAlias = PERSON_ALIASES.some(
    (entry) => entry.match.test(foldedName) || entry.canonical === cleanName
  );
  let confirmedLivingEcuadorian = false;
  let confirmedDeceasedHistorical = false;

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
        description?: string;
        extract?: string;
        originalimage?: { source?: string };
        thumbnail?: { source?: string };
      };
      const wikiMeta = `${data.description || ''} ${data.extract || ''}`;
      const isDeceasedBio =
        /\(\s*1[789]\d\d\s*[-–—]\s*(?:1[89]\d\d|20[0-2]\d)\s*\)|\b(?:fue un|fue una|fallecid[oa]|expresidente\b.*19\d\d)/i.test(
          wikiMeta
        );
      if (!options?.allowHistorical && isDeceasedBio) {
        confirmedDeceasedHistorical = true;
      } else {
        const wikiContextOk = isKnownAlias || isEcuadorianContext(wikiMeta);
        const url = (data.originalimage?.source || data.thumbnail?.source || '').trim();
        if (
          wikiContextOk &&
          url.startsWith('https://') &&
          !/\.(svg|gif)(\?|$)/i.test(url) &&
          !UNWANTED_PORTRAIT_MEDIA_RE.test(url)
        ) {
          seenUrls.add(url);
          confirmedLivingEcuadorian = true;
          out.push({
            url,
            creditLabel: `Foto: ${cleanName} (Wikipedia / Wikimedia Commons)`,
            isPortrait: true,
            personName: cleanName,
          });
        }
      }
    }
  } catch {
    // Seguir con Wikidata / Wikimedia Commons
  }

  // 1.5 Wikidata P18 (solo humanos vivos P31=Q5 vinculados a Ecuador Q736 o descripción ecuatoriana)
  try {
    const searchUrl =
      'https://www.wikidata.org/w/api.php?action=wbsearchentities&language=es&format=json&limit=3' +
      `&search=${encodeURIComponent(cleanName)}`;
    const sRes = await fetch(searchUrl, {
      signal: AbortSignal.timeout(6500),
      headers: { 'User-Agent': BOT_USER_AGENT, Accept: 'application/json' },
    });
    if (sRes.ok) {
      const sData = (await sRes.json()) as { search?: Array<{ id?: string }> };
      const ids = (sData.search || []).map((x) => x.id).filter((x): x is string => Boolean(x));
      if (ids.length > 0) {
        const entUrl =
          'https://www.wikidata.org/w/api.php?action=wbgetentities&props=claims|descriptions&format=json' +
          `&ids=${encodeURIComponent(ids.join('|'))}`;
        const eRes = await fetch(entUrl, {
          signal: AbortSignal.timeout(6500),
          headers: { 'User-Agent': BOT_USER_AGENT, Accept: 'application/json' },
        });
        if (eRes.ok) {
          const eData = (await eRes.json()) as {
            entities?: Record<
              string,
              {
                claims?: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>>;
                descriptions?: { es?: { value?: string } };
              }
            >;
          };
          for (const id of ids) {
            const entity = eData.entities?.[id];
            if (!entity) continue;
            if (!options?.allowHistorical && Array.isArray(entity.claims?.P570) && entity.claims.P570.length > 0) {
              confirmedDeceasedHistorical = true;
              continue;
            }
            const fileName = isVerifiedEcuadorianHumanEntity(entity, {
              allowHistorical: options?.allowHistorical,
            });
            if (!fileName) continue;
            confirmedLivingEcuadorian = true;
            const url = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(
              fileName.replace(/ /g, '_')
            )}?width=1280`;
            if (!seenUrls.has(url)) {
              seenUrls.add(url);
              out.push({
                url,
                creditLabel: `Foto: ${cleanName} (Wikidata / Wikimedia Commons)`,
                isPortrait: true,
                personName: cleanName,
              });
            }
          }
        }
      }
    }
  } catch {
    // Seguir con Wikimedia Commons
  }

  if (confirmedDeceasedHistorical && !options?.allowHistorical) {
    return [];
  }

  // 2. Wikimedia Commons search (solo si es figura verificada viva o alias conocido, evitando tumbas/estatuas)
  if (!isKnownAlias && !confirmedLivingEcuadorian) {
    return out;
  }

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
                  ImageDescription?: { value?: string };
                  ObjectName?: { value?: string };
                };
              }>;
            }
          >;
        };
      };

      for (const page of Object.values(data.query?.pages || {})) {
        const pageTitle = page.title || '';
        const info = page.imageinfo?.[0];
        if (!info) continue;
        const imageDesc = info.extmetadata?.ImageDescription?.value || '';
        const objectName = info.extmetadata?.ObjectName?.value || '';
        if (UNWANTED_PORTRAIT_MEDIA_RE.test(`${pageTitle} ${imageDesc} ${objectName}`)) continue;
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
