import { normalizarVuelco } from '../editorial/vuelcos.js';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readability } from '@mozilla/readability';
import { safeParseHtml } from '../security/safeHtmlParser.js';
import {
  CUENCA_STRONG_TERMS,
  OTHER_CITY_HYPERLOCAL_REGEX,
  normalizeForMatch,
  sanitizeText,
  scoreCuencaAzuayRelevance,
  stripHydrographicCuenca,
} from '@cholofino/shared';
import type { LLMProvider } from '../ai/provider.js';
import { politeFetch } from './fetcher.js';
import { detectFeaturedPeople } from '../media/entityPortraitResolver.js';
import { harvestOfficialPortraits } from '../media/peopleBank.js';
import { cleanSourceAttribution, searchOpenNewsEcuador } from './googleNewsRadar.js';
import {
  extractPublishedDateFromHtml,
  isOvernightBatchDumpTimestamp,
} from './freshnessGuard.js';
import type { RawNewsItem } from './rssIngestor.js';
import {
  CUENCA_RESEARCH_DOMAINS,
  isOfficialEcuadorDomain,
  isTavilyConfigured,
  tavilySearchNews,
} from './tavilyClient.js';

const DEFAULT_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

export function isYoutubeUrl(urlStr: string): boolean {
  return /(?:youtube\.com|youtu\.be)/i.test(String(urlStr || ''));
}

export function isSocialRadarUrl(urlStr: string): boolean {
  return /(?:tiktok\.com|instagram\.com|facebook\.com)/i.test(String(urlStr || ''));
}

export function formatYoutubeAttributionSource(rawName: string): string {
  const stripped = cleanSourceAttribution(rawName)
    .replace(/\s*\((?:YouTube|Radar Social|Radar Última Hora)\)\s*$/i, '')
    .trim();
  if (!stripped || /unsi[oó]n/i.test(stripped)) {
    return 'Unsión TV';
  }
  return stripped;
}

/**
 * Clave del medio para saber si dos fuentes son el MISMO medio (Unsión TV en YouTube = unsion.tv = "Unsion Noticias").
 * Un medio no puede confirmarse a sí mismo: eso dejaría sin "según Unsión TV" una nota que solo dio Unsión.
 */
export function outletKey(nameOrUrl: string): string {
  const raw = String(nameOrUrl || '');
  if (/^https?:\/\//i.test(raw)) {
    try {
      // Para URLs, la primera etiqueta del dominio es el medio (unsion.tv -> unsion, elmercurio.com.ec -> elmercurio).
      return new URL(raw).hostname.toLowerCase().replace(/^(www|m)\./, '').split('.')[0] || '';
    } catch {
      return '';
    }
  }
  const folded = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\(youtube\)/g, ' ')
    .replace(/\b(tv|television|canal|radio|diario|noticias|cuenca|ecuador|ec|com|el|la|los|las)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim();
  return folded.split(/\s+/)[0] || '';
}

export function isSameOutlet(a: string, b: string): boolean {
  const ka = outletKey(a);
  const kb = outletKey(b);
  if (ka.length < 4 || kb.length < 4) return ka.length > 0 && ka === kb;
  return ka === kb || ka.includes(kb) || kb.includes(ka);
}

export interface NewsCluster {
  primary: RawNewsItem;
  related: RawNewsItem[];
  allSourceNames: string[];
}

export interface AdditionalSourceRef {
  name: string;
  url: string;
}

export interface EnrichedCluster {
  cluster: NewsCluster;
  combinedSummary: string;
  officialImageUrl?: string;
  officialImageUrls?: string[];
  visionNotes?: string;
  extractedPublishedAt?: string;
  sourceNames: string[];
  additionalSources: AdditionalSourceRef[];
}

const STOPWORDS = new Set([
  'para', 'como', 'sobre', 'entre', 'desde', 'hasta', 'este', 'esta', 'estos',
  'estas', 'tras', 'ante', 'bajo', 'contra', 'donde', 'cuando', 'quien',
  'cuenca', 'azuay', 'ecuador', 'quito', 'guayaquil', 'noticia', 'noticias',
]);

function significantTokens(text: string): Set<string> {
  const cleaned = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ');
  return new Set(
    cleaned
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !STOPWORDS.has(w))
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter);
}

/**
 * Agrupa ítems de distintas fuentes que cubren un mismo hecho dentro de 24 horas
 * para redactar una síntesis multi-fuente más rica sin copiar a un solo medio.
 */
const RURAL_CUENCA_AND_SAFETY_RE_PART =
  'linchamiento|linchad[oa]s?|linchar|justicia por mano propia|justicia indigena|quema de vehiculo|incendi(?:an|aron) (?:un |el |dos )?(?:vehiculo|camion|moto|auto)|retenid[oa]s? por (?:moradores|comuneros)|abigeato|cuatrer[oa]s?';

/**
 * Normaliza NFD/minúsculas y decodifica censura leetspeak común de Facebook/TikTok
 * (ej. rob4do, del!ncuentes, 4rmados, apreh£ndido) sin alterar números de placas ni horas.
 */
export function deobfuscateSocialCrimeText(text: string): string {
  const claro = String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\brob4([a-z]+)/g, 'roba$1')
    .replace(/\bas4lt([a-z]*)/g, 'asalt$1')
    .replace(/\b4rm(a|as|ad[oa]s?|amento)\b/g, 'arm$1')
    .replace(/\bdel[!1]nc([a-z]*)/g, 'delinc$1')
    .replace(/\bapreh[£3]nd([a-z]*)/g, 'aprehend$1')
    .replace(/\bm4t(a|ar|aron|an|o)\b/g, 'mat$1')
    .replace(/\bl[!1]nch([a-z]*)/g, 'linch$1')
    .replace(/\bmu3rt([a-z]*)/g, 'muert$1')
    .replace(/\bh0micid([a-z]*)/g, 'homicid$1')
    .replace(/\bs[!1]cariat([a-z]*)/g, 'sicariat$1')
    .replace(/\bcoc4in([a-z]*)/g, 'cocain$1')
    .replace(/\bm£nor([a-z]*)/g, 'menor$1')
    .replace(/\bsecu3str([a-z]*)/g, 'secuestr$1')
    .replace(/\bviol4c([a-z]*)/g, 'violac$1');
  return normalizarVuelco(claro);
}

// Con límite a los dos lados: "robot" contaba como robo (29 dic 2026, el robot Da Vinci salió como delito) y "aprobar" también.
const ROBO_RE_PART = '\\brob(?:os?|a[nr]?|ad[oa]s?|aron|aban?|ando|ar\\w+)\\b';

const BREAKING_URGENCY_RE = new RegExp(
  `(dinased|levantamiento de cadaver|muerte violenta|criminalistica|ecu\\s*911|corte de agua|turbiedad|sustag|corte de luz|apagon|cierre vial|derrumbe|deslizamiento|inundacion|desbordad|aluvion|emergencia|siniestro|choque|vuelco|atropell|accidente de transito|accidente vial|chocan|chocaron|colision|volcamiento|herid[oa]s?\\b|explosion|${ROBO_RE_PART}|asalto|asalt|hurto|asesinat|homicid|sicariat|femicid|balacer|tiroteo|secuestr|extorsion|detenid|aprehend|captur|allanamiento|operativo|narcotrafico|abuso sexual|violacion|sentencian?\\s+a\\s+\\d+|condenad[oa]s?\\s+a\\s+\\d+|prision\\s+preventiva|desaparecid[oa]|incendio|emov|guardia ciudadana|cacm-c|estado etilico|alcohol|clausur|decreto|estado de excepcion|toque de queda|impuesto|iva\\b|decimo|iess|gasolina|combustible|pasaje|tarifa|protesta|paro|huelga|fallec|muert|cadaver|tce|renunci|destituc|fiscalia|peculado|corrupcion|${RURAL_CUENCA_AND_SAFETY_RE_PART})`,
  'i'
);

export const CRITICAL_SAFETY_BREAKING_RE = new RegExp(
  `(dinased|levantamiento de cadaver|muerte violenta|criminalistica|${ROBO_RE_PART}|asalto|asalt|asesinat|homicid|sicariat|femicid|balacer|tiroteo|secuestr|extorsion|atentado|violencia armada|fallec|muert|cadaver|atropell|choque fatal|siniestro|ecu\\s*911|allanamiento|aprehend|detenid|abuso sexual|violacion|sentencian?\\s+a\\s+\\d+|condenad[oa]s?\\s+a\\s+\\d+|prision\\s+preventiva|desaparecid[oa]|incendio\\s+(?:estructural|forestal|en)|deslizamiento|derrumbe|inundacion|aluvion|cierre vial|corte de agua|corte de luz|apagon|${RURAL_CUENCA_AND_SAFETY_RE_PART})`,
  'i'
);

export const CRITICAL_VIOLENCE_CRIME_RE = new RegExp(
  `(dinased|levantamiento de cadaver|muerte violenta|criminalistica|${ROBO_RE_PART}|asalto[s]?|asaltan|asaltaron|asaltante[s]?|atraco[s]?|hurtaron|asesinat\\w*|intento de asesinato|tentativa de (?:asesinato|homicidio|femicidio)|homicid\\w*|sicariat\\w*|femicid\\w*|balacer\\w*|tiroteo|balead[oa]|apunala[dr]|secuestr\\w*|extorsion|abuso[s]? sexual(?:es)?|abuso infantil|abuso a menor|violacion(?:es)?|violencia|atentado|cadaver|sentencian?\\s+a\\s+\\d+|condenad[oa]s?\\s+a\\s+\\d+|prision\\s+preventiva|allanamiento|aprehend|detenid|${RURAL_CUENCA_AND_SAFETY_RE_PART})`,
  'i'
);

// El \b inicial es obligatorio: sin él, "aprobó" y "aprobar" contaban como robo y la nota no salía en Facebook.
const STRICT_VIDEO_ONLY_CRIME_RE = new RegExp(
  `\\b(?:dinased|levantamiento de cadaver|muerte violenta|criminalistica|${ROBO_RE_PART}|asalto[s]?|asaltan|asaltaron|asaltante[s]?|atraco[s]?|hurtaron|asesinat\\w*|intento de asesinato|tentativa de (?:asesinato|homicidio|femicidio)|homicid\\w*|sicariat\\w*|femicid\\w*|balacer\\w*|tiroteo|balead[oa]|apunala[dr]|secuestr\\w*|extorsion|abuso[s]? sexual(?:es)?|abuso infantil|abuso a menor|violacion(?:es)?|atentado|${RURAL_CUENCA_AND_SAFETY_RE_PART})`,
  'i'
);

const NON_INCIDENT_CRIME_TOOL_RE =
  /\b(aplicacion\s+(?:movil|gratuita)|app\s+para\s+reportar|campana\s+de\s+prevencion|taller\s+de\s+seguridad)\b/i;

/**
 * Returns true when a story reports a violent/property crime incident (robbery, assault, murder,
 * attempted murder, kidnapping, sexual/child abuse, or lynching) that MUST strictly publish as Video/Reel only.
 */
export function isStrictVideoOnlyCrimeStory(title: string, summary = ''): boolean {
  const normTitle = deobfuscateSocialCrimeText(title);
  if (NON_INCIDENT_CRIME_TOOL_RE.test(normTitle) && !STRICT_VIDEO_ONLY_CRIME_RE.test(normTitle)) {
    return false;
  }
  const norm = deobfuscateSocialCrimeText(`${title} ${summary.slice(0, 260)}`);
  if (NON_INCIDENT_CRIME_TOOL_RE.test(normTitle) && !/\brobaron|asalt|asesin|homicid|secuestr|abuso|linch\b/.test(normTitle)) {
    return false;
  }
  return STRICT_VIDEO_ONLY_CRIME_RE.test(norm);
}

const AUSTRO_REGION_RE =
  /\b(cuenca|azuay|canar|azogues|biblian|la troncal|gualaceo|paute|sigsig|giron|santa isabel|molleturo|camilo ponce|chordeleg|nabon|sayausi|ricaurte|quingeo|banos|turi|tarqui|cumbe|el valle|san joaquin|nulti|paccha|llacao|sinincay|sidcay|victoria del portete|santa ana|checa|chiquintad|octavio cordero|chaucha|austro)\b/i;

/**
 * Returns true for violent crime, robbery, murder, kidnapping, abuse, or DINASED alerts
 * occurring in the Austro (Cuenca/Azuay/Cañar) so they bypass regular daily caps as Video/Reels.
 */
export function isAustroViolenceBreakingStory(
  title: string,
  summary: string,
  zone: string
): boolean {
  const norm = deobfuscateSocialCrimeText(`${title} ${summary.slice(0, 320)}`);
  if (!CRITICAL_VIOLENCE_CRIME_RE.test(norm)) return false;

  const hasNonAustroCity = OTHER_CITY_HYPERLOCAL_REGEX.test(norm);
  const titleHasAustro = AUSTRO_REGION_RE.test(
    stripHydrographicCuenca(normalizeForMatch(title))
  );
  if (hasNonAustroCity && !titleHasAustro) return false;

  return (
    zone === 'Cuenca' ||
    zone === 'Azuay' ||
    zone === 'Cañar' ||
    AUSTRO_REGION_RE.test(stripHydrographicCuenca(norm))
  );
}

const INSTITUTIONAL_FLUFF_RE =
  /\b(taller(?:es)?|capacitacion(?:es)?|feria artesanal|fomentar el turismo|receso judicial|receso administrativo|firma de convenio|suscribe convenio|mesa tecnica|jornada de socializacion|sesion solemne|rinde homenaje|entrega de certificados|reconocimiento institucional|campana (?:de sensibilizacion|navidena|solidari[oa]|regalazuay)|fortalece lazos)\b/i;

const BOLSILLO_RE =
  /\b(planillas?|cobros?|tarifas?|tasas?|multas?|facturas?|pasajes?|impuestos?|predios?|predial|estafas?|billetes falsos|alza de precios?|suben? (?:el|los) precios?)\b/i;

function foldPriorityText(cluster: NewsCluster): string {
  return deobfuscateSocialCrimeText(`${cluster.primary.title} ${cluster.primary.rawSummary.slice(0, 320)}`);
}

/**
 * Computes a priority score favoring fresh (<3h-6h) local Cuenca/Azuay breaking stories
 * (crime, EMOV/traffic, utilities, high-impact policy) while demoting ceremonial press filler.
 */
export function computeClusterPriorityScore(cluster: NewsCluster, now = Date.now()): number {
  const pubMs = new Date(cluster.primary.publishedAt).getTime();
  const ageHours = Number.isFinite(pubMs) ? Math.max(0, (now - pubMs) / 3600_000) : 999;
  const recencyPts =
    ageHours <= 2 ? 9 : ageHours <= 4 ? 7 : ageHours <= 6 ? 5 : ageHours <= 12 ? 2 : ageHours <= 24 ? 1 : 0;

  const localScore = scoreCuencaAzuayRelevance(
    `${cluster.primary.title} ${cluster.primary.rawSummary.slice(0, 400)}`,
    cluster.primary.defaultZone
  );
  const localPts = localScore >= 4 ? 5 : localScore >= 2 ? 3 : 0;

  const normText = foldPriorityText(cluster);
  const hasBreakingImpact = BREAKING_URGENCY_RE.test(normText);
  const urgencyPts = hasBreakingImpact ? 5 : 0;
  const consensusPts = Math.min(3, cluster.related.length) * 2;
  const isYoutubeCluster =
    isYoutubeUrl(cluster.primary.link) || String(cluster.primary.sourceId || '').endsWith('-yt');
  const ytFreshBonus = ageHours <= 6 && isYoutubeCluster ? 3 : 0;
  // Lo que toca el bolsillo es lo que más se ve completo: el video del cobro doble de EMAC retuvo el 70 %.
  const bolsilloPts = BOLSILLO_RE.test(normText) ? 3 : 0;
  const fluffPenalty = !hasBreakingImpact && INSTITUTIONAL_FLUFF_RE.test(normText) ? -5 : 0;
  const overnightDumpPenalty =
    !hasBreakingImpact &&
    cluster.primary.sourceType !== 'official' &&
    isOvernightBatchDumpTimestamp(cluster.primary.publishedAt) &&
    ageHours > 4
      ? -3
      : 0;

  return Math.max(
    0,
    recencyPts + localPts + urgencyPts + consensusPts + ytFreshBonus + bolsilloPts + fluffPenalty + overnightDumpPenalty
  );
}

/**
 * Returns true for fresh (<=12h) high-impact breaking stories eligible to claim Facebook's reserved alert slot.
 */
export function isBreakingHighImpactCluster(cluster: NewsCluster, now = Date.now()): boolean {
  const pubMs = new Date(cluster.primary.publishedAt).getTime();
  const ageHours = Number.isFinite(pubMs) ? Math.max(0, (now - pubMs) / 3600_000) : 999;
  if (ageHours > 12) return false;
  return BREAKING_URGENCY_RE.test(foldPriorityText(cluster)) && computeClusterPriorityScore(cluster, now) >= 13;
}

/**
 * Returns true strictly for fresh (<=6h) local Cuenca/Azuay critical safety/DINASED/utility
 * breaking incidents eligible for controlled Facebook overflow (+2/day max).
 */
export function isCuencaAzuayCriticalBreakingCluster(
  cluster: NewsCluster,
  now = Date.now()
): boolean {
  const pubMs = new Date(cluster.primary.publishedAt).getTime();
  const ageHours = Number.isFinite(pubMs) ? Math.max(0, (now - pubMs) / 3600_000) : 999;
  if (ageHours > 6) return false;

  const titleNorm = normalizeForMatch(cluster.primary.title);
  const titleHasCuenca = (stripHydrographicCuenca(titleNorm).match(CUENCA_STRONG_TERMS) || []).length > 0;
  if (OTHER_CITY_HYPERLOCAL_REGEX.test(titleNorm) && !titleHasCuenca) {
    return false;
  }

  // No usar defaultZone para evitar que medios cuencanos cubriendo otras provincias (ej. Santa Elena/Salinas)
  // reciban puntos locales artificiales ni activen overflow de última hora en Facebook.
  const localScore = scoreCuencaAzuayRelevance(
    `${cluster.primary.title} ${cluster.primary.rawSummary.slice(0, 400)}`
  );
  if (localScore < 2) return false;

  return CRITICAL_SAFETY_BREAKING_RE.test(foldPriorityText(cluster));
}

export function clusterRawItems(items: RawNewsItem[]): NewsCluster[] {
  const now = Date.now();
  const isFresh48h = (iso: string) => now - new Date(iso).getTime() <= 1000 * 60 * 60 * 48;
  const localScoreOf = (item: RawNewsItem) =>
    scoreCuencaAzuayRelevance(`${item.title} ${item.rawSummary.slice(0, 400)}`, item.defaultZone);

  const sorted = [...items].sort((a, b) => {
    const aFresh = isFresh48h(a.publishedAt);
    const bFresh = isFresh48h(b.publishedAt);
    if (aFresh !== bFresh) return aFresh ? -1 : 1;

    const aLocal = localScoreOf(a) >= 2 ? 1 : 0;
    const bLocal = localScoreOf(b) >= 2 ? 1 : 0;
    if (aLocal !== bLocal) return bLocal - aLocal;

    return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
  });

  const clusters: Array<{ cluster: NewsCluster; tokens: Set<string>; ts: number }> = [];

  for (const item of sorted) {
    const tokens = significantTokens(`${item.title} ${item.rawSummary.slice(0, 140)}`);
    const ts = new Date(item.publishedAt).getTime();

    let matched = false;
    for (const c of clusters) {
      const within24h = Math.abs(c.ts - ts) <= 1000 * 60 * 60 * 24;
      if (within24h && jaccard(c.tokens, tokens) >= 0.42) {
        c.cluster.related.push(item);
        if (!c.cluster.allSourceNames.includes(item.sourceName)) {
          c.cluster.allSourceNames.push(item.sourceName);
        }
        matched = true;
        break;
      }
    }

    if (!matched) {
      clusters.push({
        cluster: {
          primary: item,
          related: [],
          allSourceNames: [item.sourceName],
        },
        tokens,
        ts,
      });
    }
  }

  const scoredClusters = clusters.map((c) => c.cluster);
  return scoredClusters.sort((a, b) => {
    const scoreDiff = computeClusterPriorityScore(b, now) - computeClusterPriorityScore(a, now);
    if (scoreDiff !== 0) return scoreDiff;
    return new Date(b.primary.publishedAt).getTime() - new Date(a.primary.publishedAt).getTime();
  });
}

function extractJsonLdArticleBody(html: string): string {
  const blocks = Array.from(
    html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)
  );
  let longest = '';
  for (const m of blocks) {
    try {
      const parsed = JSON.parse(m[1].trim()) as Record<string, unknown> | Array<Record<string, unknown>>;
      const stack: unknown[] = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (stack.length > 0) {
        const cur = stack.pop();
        if (!cur || typeof cur !== 'object') continue;
        const obj = cur as Record<string, unknown>;
        if (typeof obj.articleBody === 'string') {
          const cleaned = sanitizeText(obj.articleBody);
          if (cleaned.length > longest.length) longest = cleaned;
        }
        if (Array.isArray(obj['@graph'])) stack.push(...(obj['@graph'] as unknown[]));
      }
    } catch {
      // Ignorar JSON-LD mal formado
    }
  }
  return longest;
}

function isEditorialPhotoCandidateUrl(urlStr: string): boolean {
  if (!urlStr || !urlStr.startsWith('https://')) return false;
  if (/\.(svg|gif|ico)(\?|$)/i.test(urlStr)) return false;
  if (
    /(?:^|[/._-])(logo|icon|ico|favicon|avatar|banner|footer|header|escudo|sello|sprite|badge|pixel|ads|share|whatsapp|facebook|twitter|instagram|youtube|blank|spacer|default-avatar)(?:[/._-]|$)/i.test(
      urlStr
    )
  ) {
    return false;
  }
  return true;
}

function extractJsonLdImageUrls(html: string, baseUrl: string): string[] {
  const urls: string[] = [];
  const blocks = Array.from(
    html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)
  );
  for (const m of blocks) {
    try {
      const parsed = JSON.parse(m[1].trim()) as unknown;
      const stack: unknown[] = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (stack.length > 0) {
        const cur = stack.pop();
        if (!cur || typeof cur !== 'object') continue;
        const obj = cur as Record<string, unknown>;
        const imgField = obj.image;
        const rawCandidates: string[] = [];
        if (typeof imgField === 'string') {
          rawCandidates.push(imgField);
        } else if (Array.isArray(imgField)) {
          for (const item of imgField) {
            if (typeof item === 'string') rawCandidates.push(item);
            else if (item && typeof item === 'object' && typeof (item as { url?: unknown }).url === 'string') {
              rawCandidates.push((item as { url: string }).url);
            }
          }
        } else if (imgField && typeof imgField === 'object' && typeof (imgField as { url?: unknown }).url === 'string') {
          rawCandidates.push((imgField as { url: string }).url);
        }
        for (const raw of rawCandidates) {
          try {
            const resolved = new URL(raw.trim(), baseUrl).toString();
            if (isEditorialPhotoCandidateUrl(resolved) && !urls.includes(resolved)) {
              urls.push(resolved);
            }
          } catch {
            // ignorar URL inválida
          }
        }
        if (Array.isArray(obj['@graph'])) stack.push(...(obj['@graph'] as unknown[]));
      }
    } catch {
      // ignorar JSON-LD mal formado
    }
  }
  return urls;
}

function extractBodyEditorialImages(html: string, baseUrl: string): string[] {
  const mainSlice =
    html.match(/<(?:article|main)\b[^>]*>([\s\S]{0,80000}?)<\/(?:article|main)>/i)?.[1] || html;
  const imgTags = Array.from(mainSlice.matchAll(/<img\b[^>]*>/gi)).slice(0, 40);
  const preferred: string[] = [];
  const other: string[] = [];

  for (const tag of imgTags) {
    const srcMatch =
      tag[0].match(/\bdata-src=["']([^"']+)["']/i) ||
      tag[0].match(/\bdata-lazy-src=["']([^"']+)["']/i) ||
      tag[0].match(/\bsrc=["']([^"']+)["']/i);
    const rawSrc = srcMatch?.[1]?.trim();
    if (!rawSrc || rawSrc.startsWith('data:')) continue;
    try {
      const resolved = new URL(rawSrc, baseUrl).toString();
      if (!/\.(jpe?g|png|webp)(\?|$)/i.test(resolved)) continue;
      if (!isEditorialPhotoCandidateUrl(resolved)) continue;
      if (/\/(noticias|uploads|files|images|media|wp-content\/uploads)\//i.test(resolved)) {
        if (!preferred.includes(resolved)) preferred.push(resolved);
      } else if (!other.includes(resolved)) {
        other.push(resolved);
      }
    } catch {
      // ignorar
    }
  }

  return [...preferred, ...other].slice(0, 6);
}

/**
 * Extractor 100% local y open-source usando @mozilla/readability + linkedom + JSON-LD.
 * Reemplaza servicios externos como Jina Reader sin límites ni errores 422.
 */
export function extractArticleTextAndImage(
  html: string,
  baseUrl: string
): {
  text: string;
  imageUrl?: string;
  imageUrls: string[];
  publishedAt?: string;
} {
  const ogMatch =
    html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) ||
    html.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i);

  const imageUrls: string[] = [];
  const pushImg = (candidate?: string) => {
    if (candidate && isEditorialPhotoCandidateUrl(candidate) && !imageUrls.includes(candidate)) {
      imageUrls.push(candidate);
    }
  };

  if (ogMatch?.[1]) {
    try {
      pushImg(new URL(ogMatch[1], baseUrl).toString());
    } catch {
      // ignorar URL inválida
    }
  }
  for (const u of extractJsonLdImageUrls(html, baseUrl)) pushImg(u);
  for (const u of extractBodyEditorialImages(html, baseUrl)) pushImg(u);

  const imageUrl = imageUrls[0];

  let readabilityText = '';
  try {
    const dom = safeParseHtml(html);
    if (dom.ok) {
      Object.defineProperty(dom.document, 'documentURI', { value: baseUrl, configurable: true });
      const parsed = new Readability(dom.document as unknown as Document).parse();
      if (parsed?.textContent) {
        readabilityText = parsed.textContent
          .replace(/\r?\n\s*\r?\n+/g, '\n\n')
          .replace(/[ \t]+/g, ' ')
          .trim();
      }
    }
  } catch {
    readabilityText = '';
  }

  const jsonLdBody = extractJsonLdArticleBody(html);

  const cleanHtml = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ');

  const pMatches = Array.from(cleanHtml.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi))
    .map((m) => sanitizeText(m[1]))
    .filter(
      (p) =>
        p.length >= 45 &&
        !/cookies|pol[ií]tica de privacidad|derechos reservados|suscr[ií]bete/i.test(p)
    );
  const pFallback = pMatches.slice(0, 14).join('\n\n');

  const best = [readabilityText, jsonLdBody, pFallback].sort((a, b) => b.length - a.length)[0] || '';
  const publishedAt = extractPublishedDateFromHtml(html);
  return {
    text: best.slice(0, 5500),
    imageUrl,
    imageUrls: imageUrls.slice(0, 6),
    ...(publishedAt ? { publishedAt } : {}),
  };
}

function isOfficialDomain(urlStr: string): boolean {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return host.endsWith('.gob.ec') || host.endsWith('.net.ec') || host.endsWith('.edu.ec');
  } catch {
    return false;
  }
}

async function analyzeOfficialInfographic(
  imageUrl: string,
  llm: LLMProvider
): Promise<string | undefined> {
  if (!llm.analyzeImage) return undefined;
  try {
    const res = await fetch(imageUrl, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'image/*' },
    });
    if (!res.ok) return undefined;
    const mime = res.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg';
    if (!mime.startsWith('image/')) return undefined;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > 3 * 1024 * 1024) return undefined;

    const notes = await llm.analyzeImage(
      buf.toString('base64'),
      mime,
      'Analiza esta imagen o infografía de un comunicado oficial ecuatoriano. Si contiene texto útil (horarios, fechas, sectores, barrios, vías cerradas, requisitos o cifras), extráelo en máximo 4 viñetas cortas y precisas. Si es solo una foto sin datos escritos o no aporta datos concretos, responde exactamente: SIN_DATOS_ADICIONALES.'
    );

    if (!notes || notes.includes('SIN_DATOS_ADICIONALES')) return undefined;
    return sanitizeText(notes).slice(0, 800);
  } catch {
    return undefined;
  }
}

/** Alimenta el banco de caras con fotos de páginas oficiales cuyo pie nombra a una persona de la nota. */
function harvestPortraitsSafely(html: string, url: string, title: string, text: string): void {
  try {
    const people = detectFeaturedPeople(title, [], text.slice(0, 2000));
    if (people.length === 0) return;
    const added = harvestOfficialPortraits(html, url, people, { title, text });
    if (added > 0) console.log(`[Banco de caras] +${added} foto(s) oficial(es) desde ${new URL(url).hostname}`);
  } catch {
    // nunca bloquear el enriquecimiento por esto
  }
}

export async function enrichCluster(
  cluster: NewsCluster,
  llm: LLMProvider,
  options?: { repoRoot?: string }
): Promise<EnrichedCluster> {
  const repoRoot = options?.repoRoot || DEFAULT_REPO_ROOT;
  const { primary, related, allSourceNames } = cluster;
  const isYoutubePrimary = isYoutubeUrl(primary.link);
  const isExternalVideoOrSocial = isYoutubePrimary || isSocialRadarUrl(primary.link);
  const parts: string[] = [
    `DESPACHO PRINCIPAL (${primary.sourceName}):\n${sanitizeText(primary.rawSummary).slice(0, 1500)}`,
  ];

  const officialImageUrls: string[] = [];
  const pushOfficialImage = (candidate?: string) => {
    if (
      candidate &&
      isOfficialDomain(candidate) &&
      !officialImageUrls.includes(candidate) &&
      officialImageUrls.length < 4
    ) {
      officialImageUrls.push(candidate);
    }
  };
  pushOfficialImage(primary.imageUrl);

  let extractedPublishedAt: string | undefined;

  if (!isExternalVideoOrSocial) {
    try {
      const pageRes = await politeFetch(primary.link, 1);
      const extracted = extractArticleTextAndImage(pageRes.body, primary.link);
      extractedPublishedAt = extracted.publishedAt;
      harvestPortraitsSafely(pageRes.body, primary.link, primary.title, `${primary.rawSummary} ${extracted.text}`);
      if (extracted.text.length > primary.rawSummary.length + 60) {
        parts[0] = `ARTÍCULO COMPLETO EXTRAÍDO (${primary.sourceName}):\n${extracted.text}`;
      }
      for (const u of extracted.imageUrls) pushOfficialImage(u);
    } catch {
      // Continuar con el resumen RSS si el sitio bloquea HTML o expira
    }
  }

  const workingRelated: RawNewsItem[] = [...related];
  if (isExternalVideoOrSocial && isTavilyConfigured()) {
    const ytHits = await tavilySearchNews(repoRoot, {
      query: primary.title,
      includeDomains: CUENCA_RESEARCH_DOMAINS,
      maxResults: 5,
      timeRange: 'day',
      topic: 'news',
    });
    const primaryTokens = significantTokens(primary.title);
    let addedFromTavily = 0;
    for (const hit of ytHits) {
      if (addedFromTavily >= 2) break;
      if (isYoutubeUrl(hit.url) || isSocialRadarUrl(hit.url)) continue;
      if (hit.url === primary.link || workingRelated.some((r) => r.link === hit.url)) continue;
      // El propio medio (p. ej. unsion.tv para un bloque de Unsión en YouTube) no cuenta como confirmación.
      if (isSameOutlet(hit.url, primary.sourceName) || isSameOutlet(hit.sourceName, primary.sourceName)) continue;
      if (primaryTokens.size >= 2) {
        const hitTokens = significantTokens(`${hit.title} ${hit.content.slice(0, 300)}`);
        let overlap = 0;
        for (const tok of hitTokens) {
          if (primaryTokens.has(tok)) overlap++;
        }
        if (overlap < 2) continue;
      }
      workingRelated.push({
        sourceId: 'tavily-yt-verify',
        sourceName: hit.sourceName,
        sourceType: isOfficialEcuadorDomain(hit.url) ? 'official' : 'verified-media',
        defaultCategory: primary.defaultCategory,
        defaultZone: primary.defaultZone,
        title: hit.title,
        link: hit.url,
        publishedAt: hit.publishedDate || primary.publishedAt,
        rawSummary: hit.content,
        publisherLabel: hit.sourceName,
      });
      addedFromTavily++;
    }
  }

  const additionalSources: AdditionalSourceRef[] = [];
  const enrichedSources: string[] = [];
  const addSourceName = (rawName: string) => {
    const clean = cleanSourceAttribution(rawName);
    if (clean && !enrichedSources.some((s) => s.toLowerCase() === clean.toLowerCase())) {
      enrichedSources.push(clean);
    }
  };
  for (const name of allSourceNames) {
    addSourceName(name);
  }

  const maxRelatedToInclude = isExternalVideoOrSocial ? 3 : 2;
  for (let i = 0; i < Math.min(workingRelated.length, maxRelatedToInclude); i++) {
    const rel = workingRelated[i];
    const relSourceName = cleanSourceAttribution(rel.sourceName) || rel.sourceName;
    pushOfficialImage(rel.imageUrl);
    let relBody = `${rel.title}. ${sanitizeText(rel.rawSummary).slice(0, 900)}`;
    if (i === 0 && rel.sourceId !== 'tavily-yt-verify') {
      try {
        const relRes = await politeFetch(rel.link, 1);
        harvestPortraitsSafely(relRes.body, rel.link, rel.title, rel.rawSummary);
        const relExtracted = extractArticleTextAndImage(relRes.body, rel.link);
        if (relExtracted.text.length > relBody.length) {
          relBody = `${rel.title}.\n${relExtracted.text.slice(0, 1800)}`;
        }
        for (const u of relExtracted.imageUrls) pushOfficialImage(u);
      } catch {
        // Mantener resumen RSS del relacionado
      }
    }
    parts.push(`FUENTE COMPLEMENTARIA (${relSourceName}):\n${relBody}`);
    addSourceName(relSourceName);
    if (!additionalSources.some((a) => a.url === rel.link)) {
      additionalSources.push({ name: relSourceName, url: rel.link });
    }
  }

  let radarConfirmed = false;
  if (workingRelated.length < 3) {
    const primaryTokens = significantTokens(primary.title);
    const queryWords = Array.from(primaryTokens).slice(0, 5);
    if (queryWords.length >= 2) {
      const geo =
        primary.defaultZone === 'Cuenca' || primary.defaultZone === 'Azuay'
          ? 'Cuenca Ecuador'
          : primary.defaultZone === 'Cañar'
            ? 'Cañar Ecuador'
            : 'Ecuador';
      const hits = await searchOpenNewsEcuador(`${queryWords.join(' ')} ${geo}`, 8);
      const primarySourceLower = primary.sourceName.toLowerCase();
      const primaryTs = Date.parse(primary.publishedAt);
      const radarLines: string[] = [];

      for (const hit of hits) {
        if (radarLines.length >= 3) break;
        const hitTs = Date.parse(hit.publishedAt);
        if (
          Number.isFinite(primaryTs) &&
          Number.isFinite(hitTs) &&
          Math.abs(primaryTs - hitTs) > 1000 * 60 * 60 * 72
        ) {
          continue;
        }
        const cleanHitSource = cleanSourceAttribution(hit.sourceName) || hit.sourceName;
        const hitSourceLower = cleanHitSource.toLowerCase();
        if (
          primarySourceLower.includes(hitSourceLower) ||
          hitSourceLower.includes(primarySourceLower) ||
          isSameOutlet(cleanHitSource, primary.sourceName) ||
          isSameOutlet(hit.link, primary.sourceName)
        ) {
          continue;
        }
        const hitTitleTokens = significantTokens(hit.title);
        let titleOverlap = 0;
        for (const tok of hitTitleTokens) {
          if (primaryTokens.has(tok)) titleOverlap++;
        }
        const titleJaccard = jaccard(primaryTokens, hitTitleTokens);
        if (titleOverlap >= 3 || (titleOverlap >= 2 && titleJaccard >= 0.25)) {
          radarLines.push(
            `- ${cleanHitSource}: ${hit.title}${hit.snippet ? ` — ${hit.snippet}` : ''}`
          );
          addSourceName(cleanHitSource);
          if (
            additionalSources.length < 4 &&
            !additionalSources.some((a) => a.url === hit.link || a.name.toLowerCase() === hitSourceLower)
          ) {
            additionalSources.push({ name: cleanHitSource, url: hit.link });
          }
        }
      }

      if (radarLines.length > 0) {
        radarConfirmed = true;
        parts.push(
          `COBERTURA COMPLEMENTARIA EN MEDIOS (Bing + Google News):\n${radarLines.join('\n')}`
        );
      }
    }
  }

  const independentRelated = workingRelated.filter(
    (r) => !isSameOutlet(r.sourceName, primary.sourceName) && !isSameOutlet(r.link, primary.sourceName)
  );
  if (isExternalVideoOrSocial && independentRelated.length === 0 && !radarConfirmed) {
    const attrSource = formatYoutubeAttributionSource(primary.sourceName);
    parts.push(
      `ATRIBUCIÓN OBLIGATORIA SIN CONFIRMACIÓN EXTERNA: Este bloque audiovisual/social no tuvo confirmación de una segunda fuente independiente; redacta los hechos atribuyéndolos explícitamente "según ${attrSource}".`
    );
  }

  const officialImageUrl = officialImageUrls[0];

  let visionNotes: string | undefined;
  if (primary.sourceType === 'official' && officialImageUrl && isOfficialDomain(officialImageUrl)) {
    visionNotes = await analyzeOfficialInfographic(officialImageUrl, llm);
    if (visionNotes) {
      parts.push(`DATOS EXTRAÍDOS DE INFOGRAFÍA OFICIAL (Gemini Vision):\n${visionNotes}`);
    }
  }

  return {
    cluster,
    combinedSummary: parts.join('\n\n').slice(0, 7500),
    officialImageUrl,
    officialImageUrls,
    visionNotes,
    ...(extractedPublishedAt ? { extractedPublishedAt } : {}),
    sourceNames: enrichedSources,
    additionalSources: additionalSources.slice(0, 4),
  };
}
