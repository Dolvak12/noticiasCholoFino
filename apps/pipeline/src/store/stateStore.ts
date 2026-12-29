import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import YAML from 'yaml';

export interface PublishedIndexEntry {
  urlHash: string;
  sourceUrl: string;
  slug: string;
  normalizedTitle: string;
  publishedAt: string;
  /** Hora real en que Cholofino publicó (no la fecha de la fuente). Base del tope diario y del dedup por hecho. */
  firstPublishedAt?: string;
  /** Bajada guardada para comparar hechos, no solo titulares. */
  summary?: string;
  /** Solo registra que un despacho se anexó como actualización a `slug` (no cuenta para el tope diario). */
  isUpdate?: boolean;
  fbPostId?: string;
}

export type DuplicateKind = 'url' | 'title' | 'event';

export interface DuplicateCheck {
  duplicate: boolean;
  reason?: string;
  kind?: DuplicateKind;
  matchSlug?: string;
}

const STOPWORDS = new Set([
  'de', 'la', 'el', 'en', 'y', 'a', 'los', 'las', 'del', 'por', 'para',
  'con', 'un', 'una', 'que', 'se', 'al', 'su', 'sus', 'es', 'como', 'mas',
  'sin', 'sobre', 'entre', 'tras', 'ante', 'desde', 'hacia', 'este', 'esta',
]);

const GENERIC_EVENT_WORDS = new Set([
  'cuenca', 'ecuador', 'azuay', 'hoy', 'ciudad', 'pais', 'nacional', 'local',
  'provincia', 'nuevo', 'nueva', 'atiende', 'deja', 'afecta', 'mantiene',
  'realiza', 'presenta', 'registra', 'registran', 'confirma', 'anuncia',
  'informa', 'reportan', 'autoridades', 'activo', 'activa', 'monitoreo',
]);

const AZUAY_PARISH_ANCHORS = [
  'sayausi', 'ricaurte', 'banos', 'turi', 'el valle', 'paccha', 'tarqui',
  'cumbe', 'gualaceo', 'paute', 'giron', 'sigsig', 'santa isabel',
  'chordeleg', 'nabon', 'ona', 'pucara', 'san fernando', 'molleturo', 'chaucha',
];

const CUENCA_PARISH_ONLY_ANCHORS = [
  'sayausi', 'ricaurte', 'banos', 'turi', 'el valle', 'paccha', 'tarqui',
  'cumbe', 'molleturo', 'chaucha',
];

const CANAR_SPECIFIC_CANTON_ANCHORS = [
  'la troncal', 'azogues', 'biblian', 'deleg', 'el tambo', 'suscal',
];

const CANTON_ANCHORS: Array<{ canonical: string; aliases: string[] }> = [
  // Azuay
  { canonical: 'cuenca', aliases: ['cuenca'] },
  { canonical: 'gualaceo', aliases: ['gualaceo'] },
  { canonical: 'paute', aliases: ['paute'] },
  { canonical: 'giron', aliases: ['giron'] },
  { canonical: 'sigsig', aliases: ['sigsig'] },
  { canonical: 'santa isabel', aliases: ['santa isabel'] },
  { canonical: 'chordeleg', aliases: ['chordeleg'] },
  { canonical: 'nabon', aliases: ['nabon'] },
  { canonical: 'ona', aliases: ['ona'] },
  { canonical: 'pucara', aliases: ['pucara'] },
  { canonical: 'san fernando', aliases: ['san fernando'] },
  { canonical: 'camilo ponce enriquez', aliases: ['camilo ponce enriquez', 'ponce enriquez'] },
  { canonical: 'el pan', aliases: ['el pan'] },
  { canonical: 'guachapala', aliases: ['guachapala'] },
  { canonical: 'sevilla de oro', aliases: ['sevilla de oro'] },
  // Cañar (el cantón homónimo "canar" se maneja aparte para no chocar con "La Troncal, Cañar")
  { canonical: 'la troncal', aliases: ['la troncal'] },
  { canonical: 'azogues', aliases: ['azogues'] },
  { canonical: 'biblian', aliases: ['biblian'] },
  { canonical: 'deleg', aliases: ['deleg'] },
  { canonical: 'el tambo', aliases: ['el tambo'] },
  { canonical: 'suscal', aliases: ['suscal'] },
  // Principales ciudades/cantones de Ecuador
  { canonical: 'quito', aliases: ['quito'] },
  { canonical: 'guayaquil', aliases: ['guayaquil'] },
  { canonical: 'machala', aliases: ['machala'] },
  { canonical: 'loja', aliases: ['loja'] },
  { canonical: 'ambato', aliases: ['ambato'] },
  { canonical: 'riobamba', aliases: ['riobamba'] },
  { canonical: 'manta', aliases: ['manta'] },
  { canonical: 'portoviejo', aliases: ['portoviejo'] },
  { canonical: 'esmeraldas', aliases: ['esmeraldas'] },
  { canonical: 'santo domingo', aliases: ['santo domingo'] },
  { canonical: 'ibarra', aliases: ['ibarra'] },
  { canonical: 'latacunga', aliases: ['latacunga'] },
  { canonical: 'babahoyo', aliases: ['babahoyo'] },
  { canonical: 'milagro', aliases: ['milagro'] },
  { canonical: 'duran', aliases: ['duran'] },
  { canonical: 'quevedo', aliases: ['quevedo'] },
  { canonical: 'macas', aliases: ['macas'] },
  { canonical: 'zamora', aliases: ['zamora'] },
  { canonical: 'pasaje', aliases: ['pasaje'] },
  { canonical: 'santa rosa', aliases: ['santa rosa'] },
  { canonical: 'huaquillas', aliases: ['huaquillas'] },
  { canonical: 'el guabo', aliases: ['el guabo'] },
  { canonical: 'zaruma', aliases: ['zaruma'] },
  { canonical: 'pinas', aliases: ['pinas'] },
];

/**
 * Tokens genéricos de crónica roja / sucesos (en forma normalizada como sale de `extractEventTokens`)
 * que por sí solos no identifican un hecho único ni bastan para marcar dos notas como duplicadas.
 */
export const GENERIC_CRIME_FACT_TOKENS = new Set([
  'deten', 'detenido', 'presunto', 'presunta', 'presuntamente',
  'robo', 'asalt', 'asalto', 'armado', 'armada', 'mano',
  'aprehend', 'implicado', 'sospechoso', 'policia', 'delito',
  'operativo', 'persona', 'ciudadano', 'sujeto',
]);

export function filterSpecificFactTokens(tokens: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const tok of tokens) {
    if (!GENERIC_CRIME_FACT_TOKENS.has(tok)) out.add(tok);
  }
  return out;
}

const EVENT_WINDOW_MS = 18 * 60 * 60 * 1000;
const STATIC_EVENT_WINDOW_MS = 48 * 60 * 60 * 1000;
const ROAD_DISRUPTION_RE =
  /\b(cierre|cerrad[oa]|deslizamiento|derrumbe|roca|socavon|bloqueo|habilitad[oa]|paso parcial|inundacion|desbordamiento)\b/i;
const EVOLVING_INCIDENT_RE =
  /\b(cierre|cerrad[oa]|deslizamiento|derrumbe|roca|socavon|bloqueo|habilitad[oa]|paso parcial|inundac\w*|desbord\w*|lluvia\w*|emergencia|corte de agua|apagon\w*)\b/i;

function stripAccentsLower(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function singularizeSpanishToken(token: string): string {
  if (/^renunci\w*/.test(token)) return 'renuncia';
  if (/^dimit\w*/.test(token)) return 'renuncia';
  if (/^gobern\w*/.test(token)) return 'gobern';
  if (/^alcald\w*/.test(token)) return 'alcald';
  if (/^certific\w*/.test(token)) return 'certific';
  if (/^cumpl\w*/.test(token)) return 'cumpl';
  if (/^(?:suspend|suspens)\w*/.test(token)) return 'suspend';
  if (/^sancion\w*/.test(token)) return 'sancion';
  if (/^investig\w*/.test(token)) return 'investig';
  if (/^deten\w*/.test(token)) return 'deten';
  if (/^desbord\w*/.test(token)) return 'desbord';
  if (/^inundac\w*/.test(token)) return 'inundac';
  if (/^desliz\w*/.test(token)) return 'desliz';
  if (/^aprehend\w*/.test(token)) return 'aprehend';
  if (/^asalt\w*/.test(token)) return 'asalt';
  if (/^homicidi\w*/.test(token)) return 'homicidi';
  if (/^asesin\w*/.test(token)) return 'asesin';
  if (/^entrad\w*/.test(token)) return 'entrad';
  if (/^bolet\w*/.test(token)) return 'bolet';
  if (/^inscri[bp]\w*/.test(token)) return 'inscrib';
  if (/^alternat\w*|^altern[oa]s?$/.test(token)) return 'alterna';
  if (token.length >= 5 && token.endsWith('s') && !token.endsWith('ss')) {
    return token.slice(0, -1);
  }
  return token;
}

export function extractEventTokens(title: string): Set<string> {
  const words = stripAccentsLower(title)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => (/^\d{1,3}$/.test(w) || w.length > 2) && !STOPWORDS.has(w) && !GENERIC_EVENT_WORDS.has(w))
    .map(singularizeSpanishToken)
    .filter((w) => (/^\d{1,3}$/.test(w) || w.length > 2) && !GENERIC_EVENT_WORDS.has(w));
  return new Set(words);
}

function extractKmAnchors(text: string): Set<string> {
  const norm = stripAccentsLower(text);
  const out = new Set<string>();
  const matches = norm.matchAll(/\b(?:km|kilometro)\s*\.?\s*(\d{1,3})\b/g);
  for (const m of matches) {
    if (m[1]) out.add(m[1]);
  }
  return out;
}

function extractParishAnchors(text: string): Set<string> {
  const norm = ` ${stripAccentsLower(text).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ')} `;
  const out = new Set<string>();
  for (const place of AZUAY_PARISH_ANCHORS) {
    if (norm.includes(` ${place} `)) {
      out.add(place);
    }
  }
  return out;
}

function setsOverlap(a: Set<string>, b: Set<string>): boolean {
  for (const item of a) {
    if (b.has(item)) return true;
  }
  return false;
}

export function extractCantonAnchors(text: string): Set<string> {
  const rawNorm = stripAccentsLower(text)
    .replace(/\bcuenca(?:s)?\s+(?:hidrografic[ao]s?|fluvial(?:es)?|del?\s+rio|alta|media|baja)\b/g, ' ');
  const norm = ` ${rawNorm.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  const out = new Set<string>();

  for (const entry of CANTON_ANCHORS) {
    if (entry.aliases.some((alias) => norm.includes(` ${alias} `))) {
      out.add(entry.canonical);
    }
  }

  for (const parish of CUENCA_PARISH_ONLY_ANCHORS) {
    if (norm.includes(` ${parish} `)) {
      out.add('cuenca');
      break;
    }
  }

  const hasSpecificCanarCanton = CANAR_SPECIFIC_CANTON_ANCHORS.some((c) => out.has(c));
  if (!hasSpecificCanarCanton) {
    const withoutProvince = norm.replace(/\bprovincia\s+(?:del?\s+)?canar\b/g, ' ');
    if (withoutProvince.includes(' canar ')) {
      out.add('canar');
    }
  }

  return out;
}

export function hasConflictingLocationAnchor(a: string, b: string): boolean {
  const kmA = extractKmAnchors(a);
  const kmB = extractKmAnchors(b);
  if (kmA.size > 0 && kmB.size > 0 && !setsOverlap(kmA, kmB)) {
    return true;
  }

  const placeA = extractParishAnchors(a);
  const placeB = extractParishAnchors(b);
  if (placeA.size > 0 && placeB.size > 0 && !setsOverlap(placeA, placeB)) {
    return true;
  }

  const cantonA = extractCantonAnchors(a);
  const cantonB = extractCantonAnchors(b);
  if (cantonA.size > 0 && cantonB.size > 0 && !setsOverlap(cantonA, cantonB)) {
    return true;
  }

  return false;
}

const TRACKING_PARAM_RE = /^(utm_\w+|fbclid|gclid|igshid|mc_cid|mc_eid|ref|amp|s)$/i;

/**
 * Normaliza una URL para que la misma nota no parezca nueva por http/https, www, slash final,
 * anclas o parámetros de rastreo. En YouTube conserva v= y t= (cada bloque del noticiero es distinto).
 */
export function canonicalizeUrl(url: string): string {
  const raw = String(url || '').trim();
  try {
    const u = new URL(raw);
    u.hash = '';
    u.protocol = 'https:';
    u.hostname = u.hostname.toLowerCase().replace(/^(www\.|m\.)/, '');
    const isYoutube = /(^|\.)youtube\.com$|^youtu\.be$/.test(u.hostname);
    for (const key of [...u.searchParams.keys()]) {
      if (isYoutube ? !['v', 't'].includes(key) : TRACKING_PARAM_RE.test(key)) {
        u.searchParams.delete(key);
      }
    }
    u.searchParams.sort();
    const path = u.pathname.replace(/\/+$/, '') || '/';
    const qs = u.searchParams.toString();
    return `${u.hostname}${path}${qs ? `?${qs}` : ''}`.toLowerCase();
  } catch {
    return raw.toLowerCase().replace(/\/+$/, '');
  }
}

export function hashUrl(url: string): string {
  return createHash('sha256').update(url.trim().toLowerCase()).digest('hex').slice(0, 16);
}

/** Tokens del HECHO (título + bajada): lugares, instituciones, personas y cifras. */
export function extractFactTokens(title: string, summary = ''): Set<string> {
  const tokens = extractEventTokens(`${title} ${summary}`);
  for (const km of extractKmAnchors(`${title} ${summary}`)) tokens.add(`km${km}`);
  for (const n of stripAccentsLower(`${title} ${summary}`).match(/\b\d{1,3}(?:[.,]\d{3})+\b|\b\d{2,}\b/g) || []) {
    tokens.add(n.replace(/[.,]/g, ''));
  }
  return tokens;
}

/** Cifras (≥2 dígitos) que trae un texto; sirve para saber si una nota repetida aporta datos nuevos. */
export function extractNumbers(text: string): Set<string> {
  const out = new Set<string>();
  for (const n of String(text || '').match(/\b\d{1,3}(?:[.,]\d{3})+\b|\b\d{2,}\b/g) || []) {
    out.add(n.replace(/[.,]/g, ''));
  }
  return out;
}

export function normalizeTitleTokens(title: string): Set<string> {
  const clean = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
  return new Set(clean);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Computes normalized Spanish event-token overlap and Jaccard similarity between two headlines,
 * honoring conflicting kilometer/parish anchors.
 */
export function computeEventSimilarity(
  aText: string,
  bText: string
): { intersection: number; overlap: number; jaccard: number; conflictingLocation: boolean } {
  const conflictingLocation = hasConflictingLocationAnchor(aText, bText);
  if (conflictingLocation) {
    return { intersection: 0, overlap: 0, jaccard: 0, conflictingLocation: true };
  }
  const tokensA = extractEventTokens(aText);
  const tokensB = extractEventTokens(bText);
  if (tokensA.size === 0 || tokensB.size === 0) {
    return { intersection: 0, overlap: 0, jaccard: 0, conflictingLocation: false };
  }
  let intersection = 0;
  for (const tok of tokensA) {
    if (tokensB.has(tok)) intersection++;
  }
  const minSize = Math.min(tokensA.size, tokensB.size);
  const overlap = minSize > 0 ? intersection / minSize : 0;
  const jaccard = jaccardSimilarity(tokensA, tokensB);
  return { intersection, overlap, jaccard, conflictingLocation: false };
}

/**
 * Almacén ligero y portable (JSON atómico rastreable en Git) para deduplicación
 * persistente entre ejecuciones locales y runners efímeros de GitHub Actions.
 */
export class StateStore {
  private entries: PublishedIndexEntry[] = [];
  private readonly indexPath: string;
  private readonly runsLogPath: string;
  private readonly repoRoot: string;

  constructor(repoRoot: string) {
    this.repoRoot = repoRoot;
    this.indexPath = resolve(repoRoot, 'data/published-index.json');
    this.runsLogPath = resolve(repoRoot, 'apps/pipeline/data/runs.jsonl');
    this.load();
  }

  private recoverFromMarkdown(): PublishedIndexEntry[] {
    const newsDir = resolve(this.repoRoot, 'apps/web/src/content/news');
    if (!existsSync(newsDir)) return [];
    const recovered: PublishedIndexEntry[] = [];
    for (const file of readdirSync(newsDir).filter((f) => f.endsWith('.md'))) {
      try {
        const raw = readFileSync(resolve(newsDir, file), 'utf-8');
        const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (!m?.[1]) continue;
        const fm = YAML.parse(m[1]) as Record<string, unknown>;
        const slug = String(fm.slug || file.replace(/\.md$/, ''));
        const sourceUrl = String(fm.sourceUrl || '');
        const normalizedTitle = String(fm.title || slug);
        const publishedAt = String(fm.publishedAt || new Date().toISOString());
        if (!sourceUrl) continue;
        recovered.push({
          urlHash: hashUrl(sourceUrl),
          sourceUrl,
          slug,
          normalizedTitle,
          publishedAt,
          ...(typeof fm.summary === 'string' && fm.summary.trim() ? { summary: fm.summary.trim() } : {}),
          ...(typeof fm.fbPostId === 'string' ? { fbPostId: fm.fbPostId } : {}),
        });
      } catch {
        // Ignorar archivo individual ilegible
      }
    }
    return recovered;
  }

  private reconcileMissingFromMarkdown(): void {
    const newsDir = resolve(this.repoRoot, 'apps/web/src/content/news');
    if (!existsSync(newsDir)) return;
    const knownSlugs = new Set(this.entries.map((e) => e.slug));
    const knownHashes = new Set(this.entries.map((e) => e.urlHash));
    const knownCanonUrls = new Set(
      this.entries.filter((e) => e.sourceUrl).map((e) => canonicalizeUrl(e.sourceUrl))
    );
    let reconciled = 0;
    for (const file of readdirSync(newsDir).filter((f) => f.endsWith('.md'))) {
      const fileSlug = file.replace(/\.md$/, '');
      if (knownSlugs.has(fileSlug)) continue;
      try {
        const raw = readFileSync(resolve(newsDir, file), 'utf-8');
        const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (!m?.[1]) continue;
        const fm = YAML.parse(m[1]) as Record<string, unknown>;
        const slug = String(fm.slug || fileSlug);
        if (knownSlugs.has(slug)) continue;
        const sourceUrl = String(fm.sourceUrl || '').trim();
        if (!sourceUrl) continue;
        const urlHash = hashUrl(sourceUrl);
        const canon = canonicalizeUrl(sourceUrl);
        if (knownHashes.has(urlHash) || knownCanonUrls.has(canon)) continue;
        this.entries.push({
          urlHash,
          sourceUrl,
          slug,
          normalizedTitle: String(fm.title || fileSlug),
          publishedAt: String(fm.publishedAt || ''),
          ...(typeof fm.summary === 'string' && fm.summary.trim() ? { summary: fm.summary.trim() } : {}),
          ...(typeof fm.fbPostId === 'string' ? { fbPostId: fm.fbPostId } : {}),
        });
        knownSlugs.add(slug);
        knownHashes.add(urlHash);
        knownCanonUrls.add(canon);
        reconciled++;
      } catch {
        // Ignorar archivo individual ilegible
      }
    }
    if (reconciled > 0) {
      console.warn(
        `[StateStore] Reconciliadas ${reconciled} nota(s) .md presentes en disco que faltaban en published-index.json.`
      );
    }
  }

  private load(): void {
    if (!existsSync(this.indexPath)) {
      this.entries = this.recoverFromMarkdown();
      return;
    }
    try {
      const raw = readFileSync(this.indexPath, 'utf-8');
      const parsed = JSON.parse(raw);
      this.entries = Array.isArray(parsed) ? parsed : [];
      this.reconcileMissingFromMarkdown();
    } catch (err) {
      console.warn(
        `[StateStore] published-index.json corrupto (${(err as Error).message}); reconstruyendo desde notas .md...`
      );
      this.entries = this.recoverFromMarkdown();
    }
  }

  isDuplicate(
    sourceUrl: string,
    title: string,
    now: Date = new Date(),
    incomingPublishedAt?: string,
    incomingSummary?: string,
    /** Notas que ya se comprobó que cuentan otro hecho. */
    excepto?: ReadonlySet<string>
  ): DuplicateCheck {
    const h = hashUrl(sourceUrl);
    const canon = canonicalizeUrl(sourceUrl);
    const urlMatch = this.entries.find(
      (e) => e.urlHash === h || (e.sourceUrl && canonicalizeUrl(e.sourceUrl) === canon)
    );
    if (urlMatch) {
      return { duplicate: true, kind: 'url', matchSlug: urlMatch.slug, reason: 'URL ya publicada anteriormente' };
    }

    const incomingTokens = normalizeTitleTokens(title);
    const incomingEventTokens = extractEventTokens(title);
    const incomingFacts = extractFactTokens(title, incomingSummary || '');
    const nowMs = now.getTime();
    const incomingPubMs = incomingPublishedAt ? Date.parse(incomingPublishedAt) : Number.NaN;
    const incomingNorm = stripAccentsLower(title);
    const incomingFullNorm = stripAccentsLower(`${title} ${incomingSummary || ''}`);

    for (const existing of this.entries.slice(-300)) {
      if (excepto?.has(existing.slug)) continue;
      const existingTokens = normalizeTitleTokens(existing.normalizedTitle);
      const sim = jaccardSimilarity(incomingTokens, existingTokens);
      if (sim >= 0.65) {
        return {
          duplicate: true,
          kind: 'title',
          matchSlug: existing.slug,
          reason: `Titular similar (${Math.round(sim * 100)}%) a "${existing.slug}"`,
        };
      }

      // Ventana medida con la hora REAL de publicación de Cholofino cuando existe.
      const publishedMs = Date.parse(existing.firstPublishedAt || existing.publishedAt);
      const sourcePubMs = Date.parse(existing.publishedAt);
      if (
        !hasConflictingLocationAnchor(title, existing.normalizedTitle) &&
        Number.isFinite(publishedMs) &&
        nowMs - publishedMs >= -3600_000 &&
        nowMs - publishedMs <= 72 * 3600_000 &&
        sim >= 0.55
      ) {
        return {
          duplicate: true,
          kind: 'title',
          matchSlug: existing.slug,
          reason: `Titular muy parecido en <72h (${Math.round(sim * 100)}%) a "${existing.slug}"`,
        };
      }
      const existingFullNorm = stripAccentsLower(`${existing.normalizedTitle} ${existing.summary || ''}`);
      const isEvolvingIncident =
        EVOLVING_INCIDENT_RE.test(incomingNorm) ||
        EVOLVING_INCIDENT_RE.test(stripAccentsLower(existing.normalizedTitle));
      const effectiveWindowMs = isEvolvingIncident ? EVENT_WINDOW_MS : STATIC_EVENT_WINDOW_MS;
      const withinWindow =
        Number.isFinite(publishedMs) &&
        nowMs - publishedMs >= -3600_000 &&
        nowMs - publishedMs <= effectiveWindowMs;
      const sameOriginalPubWindow =
        Number.isFinite(incomingPubMs) &&
        Number.isFinite(sourcePubMs) &&
        Math.abs(incomingPubMs - sourcePubMs) <= EVENT_WINDOW_MS;
      if (!withinWindow && !sameOriginalPubWindow) continue;

      // Misma vía/parroquia con afectación vial en <18h = mismo tema aunque cambie el kilómetro
      // (km 90, 92 y 96 de la Cuenca–Molleturo el mismo día son UNA historia que se actualiza).
      if (
        setsOverlap(extractParishAnchors(incomingFullNorm), extractParishAnchors(existingFullNorm)) &&
        ROAD_DISRUPTION_RE.test(incomingFullNorm) &&
        ROAD_DISRUPTION_RE.test(existingFullNorm)
      ) {
        return {
          duplicate: true,
          kind: 'event',
          matchSlug: existing.slug,
          reason: `Mismo incidente vial reciente (<18h) en "${existing.slug}"`,
        };
      }

      const { intersection, overlap, jaccard: jaccardEvent, conflictingLocation } = computeEventSimilarity(
        title,
        existing.normalizedTitle
      );
      if (conflictingLocation) continue;
      if (intersection > 0 && ((intersection >= 3 && overlap >= 0.5) || (intersection >= 2 && jaccardEvent >= 0.45))) {
        return {
          duplicate: true,
          kind: 'event',
          matchSlug: existing.slug,
          reason: `Mismo evento reciente ya cubierto en "${existing.slug}"`,
        };
      }

      // Hecho = título + bajada (lugares, instituciones, personas, cifras). Atrapa titulares redactados distinto.
      if (incomingSummary && existing.summary) {
        const existingFacts = extractFactTokens(existing.normalizedTitle, existing.summary);
        let shared = 0;
        for (const tok of incomingFacts) if (existingFacts.has(tok)) shared++;
        const minFacts = Math.min(incomingFacts.size, existingFacts.size);
        if (
          minFacts > 0 &&
          ((shared >= 5 && shared / minFacts >= 0.45) ||
            (shared >= 7 && shared / minFacts >= 0.28))
        ) {
          return {
            duplicate: true,
            kind: 'event',
            matchSlug: existing.slug,
            reason: `Mismo hecho (${shared} datos en común) ya cubierto en "${existing.slug}"`,
          };
        }
      }
    }

    return { duplicate: false };
  }

  /** Busca una entrada publicada por slug (para anexar actualizaciones en vez de duplicar). */
  findBySlug(slug: string): PublishedIndexEntry | undefined {
    return this.entries.find((e) => e.slug === slug);
  }

  recordPublished(entry: PublishedIndexEntry): void {
    if (!entry.isUpdate) {
      const canon = entry.sourceUrl ? canonicalizeUrl(entry.sourceUrl) : '';
      const existingIdx = this.entries.findIndex(
        (e) =>
          !e.isUpdate &&
          (e.urlHash === entry.urlHash ||
            (e.slug === entry.slug && canon && e.sourceUrl && canonicalizeUrl(e.sourceUrl) === canon))
      );
      if (existingIdx >= 0) {
        const prev = this.entries[existingIdx];
        this.entries[existingIdx] = {
          ...prev,
          ...entry,
          firstPublishedAt: prev.firstPublishedAt || entry.firstPublishedAt,
          fbPostId: entry.fbPostId ?? prev.fbPostId,
          summary: entry.summary ?? prev.summary,
        };
        return;
      }
    }
    this.entries.push(entry);
    // Mantener últimos 1000 registros en el índice activo
    if (this.entries.length > 1000) {
      this.entries = this.entries.slice(-1000);
    }
  }

  save(): void {
    mkdirSync(dirname(this.indexPath), { recursive: true });
    writeFileSync(this.indexPath, JSON.stringify(this.entries, null, 2) + '\n', 'utf-8');
  }

  logRun(summary: Record<string, unknown>): void {
    try {
      mkdirSync(dirname(this.runsLogPath), { recursive: true });
      appendFileSync(
        this.runsLogPath,
        JSON.stringify({ timestamp: new Date().toISOString(), ...summary }) + '\n',
        'utf-8'
      );
    } catch {
      // No bloquear el pipeline por fallo de log
    }
  }
}
