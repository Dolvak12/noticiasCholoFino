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
  fbPostId?: string;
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

  return false;
}

export function hashUrl(url: string): string {
  return createHash('sha256').update(url.trim().toLowerCase()).digest('hex').slice(0, 16);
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
          ...(typeof fm.fbPostId === 'string' ? { fbPostId: fm.fbPostId } : {}),
        });
      } catch {
        // Ignorar archivo individual ilegible
      }
    }
    return recovered;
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
    incomingPublishedAt?: string
  ): { duplicate: boolean; reason?: string } {
    const h = hashUrl(sourceUrl);
    if (this.entries.some((e) => e.urlHash === h)) {
      return { duplicate: true, reason: 'URL ya publicada anteriormente' };
    }

    const incomingTokens = normalizeTitleTokens(title);
    const incomingEventTokens = extractEventTokens(title);
    const nowMs = now.getTime();
    const incomingPubMs = incomingPublishedAt ? Date.parse(incomingPublishedAt) : Number.NaN;
    const incomingNorm = stripAccentsLower(title);

    for (const existing of this.entries.slice(-150)) {
      const existingTokens = normalizeTitleTokens(existing.normalizedTitle);
      const sim = jaccardSimilarity(incomingTokens, existingTokens);
      if (sim >= 0.65) {
        return {
          duplicate: true,
          reason: `Titular similar (${Math.round(sim * 100)}%) a "${existing.slug}"`,
        };
      }

      const publishedMs = Date.parse(existing.publishedAt);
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
        Number.isFinite(publishedMs) &&
        Math.abs(incomingPubMs - publishedMs) <= EVENT_WINDOW_MS;

      if ((withinWindow || sameOriginalPubWindow) && !hasConflictingLocationAnchor(title, existing.normalizedTitle)) {
        if (
          setsOverlap(extractParishAnchors(title), extractParishAnchors(existing.normalizedTitle)) &&
          ROAD_DISRUPTION_RE.test(stripAccentsLower(title)) &&
          ROAD_DISRUPTION_RE.test(stripAccentsLower(existing.normalizedTitle))
        ) {
          return {
            duplicate: true,
            reason: `Mismo incidente vial reciente (<18h) en "${existing.slug}"`,
          };
        }

        const existingEventTokens = extractEventTokens(existing.normalizedTitle);
        if (incomingEventTokens.size > 0 && existingEventTokens.size > 0) {
          let intersection = 0;
          for (const tok of incomingEventTokens) {
            if (existingEventTokens.has(tok)) intersection++;
          }
          const minSize = Math.min(incomingEventTokens.size, existingEventTokens.size);
          const overlap = minSize > 0 ? intersection / minSize : 0;
          const jaccardEvent = jaccardSimilarity(incomingEventTokens, existingEventTokens);
          if ((intersection >= 3 && overlap >= 0.5) || (intersection >= 2 && jaccardEvent >= 0.45)) {
            return {
              duplicate: true,
              reason: `Mismo evento reciente (<18h) ya cubierto en "${existing.slug}"`,
            };
          }
        }
      }
    }

    return { duplicate: false };
  }

  recordPublished(entry: PublishedIndexEntry): void {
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
