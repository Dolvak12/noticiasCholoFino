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
]);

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

  isDuplicate(sourceUrl: string, title: string): { duplicate: boolean; reason?: string } {
    const h = hashUrl(sourceUrl);
    if (this.entries.some((e) => e.urlHash === h)) {
      return { duplicate: true, reason: 'URL ya publicada anteriormente' };
    }

    const incomingTokens = normalizeTitleTokens(title);
    for (const existing of this.entries.slice(-150)) {
      const existingTokens = normalizeTitleTokens(existing.normalizedTitle);
      const sim = jaccardSimilarity(incomingTokens, existingTokens);
      if (sim >= 0.65) {
        return {
          duplicate: true,
          reason: `Titular similar (${Math.round(sim * 100)}%) a "${existing.slug}"`,
        };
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
