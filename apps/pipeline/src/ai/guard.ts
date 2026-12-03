import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import type { RewrittenArticle } from './paraphraser.js';

const AI_SLOP_PATTERNS: RegExp[] = [
  /en un mundo cada vez m[aá]s/i,
  /no es solo .{3,40}, sino/i,
  /cabe destacar que/i,
  /sin lugar a dudas/i,
  /un hito hist[oó]rico/i,
  /en este sentido,/i,
  /descubre c[oó]mo/i,
];

const HIGH_RISK_DEFAMATION_TERMS = [
  'narcotraficante',
  'sicario',
  'violador',
  'estafador',
  'corrupto confeso',
];

export interface GuardResult {
  approved: boolean;
  reason?: string;
}

/**
 * Compuerta editorial automática para evitar publicación desatendida con clichés IA,
 * contenido vacío o riesgo legal sin respaldo oficial directo (.gob.ec).
 */
export function evaluateEditorialGuard(
  raw: RawNewsItem,
  article: RewrittenArticle
): GuardResult {
  const fullText = [article.title, article.summary, ...article.bodyParagraphs].join(' ');

  if (fullText.length < 180) {
    return { approved: false, reason: 'Contenido demasiado corto (regla anti-thin)' };
  }

  for (const pattern of AI_SLOP_PATTERNS) {
    if (pattern.test(fullText)) {
      return { approved: false, reason: `Detectado patrón de cliché IA: ${pattern.source}` };
    }
  }

  const isGobEc = raw.link.includes('.gob.ec');
  const lower = fullText.toLowerCase();
  if (!isGobEc && HIGH_RISK_DEFAMATION_TERMS.some((t) => lower.includes(t))) {
    return {
      approved: false,
      reason: 'Término penal sensible sin respaldo directo de dominio .gob.ec',
    };
  }

  return { approved: true };
}

export function sendToQuarantine(
  repoRoot: string,
  slug: string,
  reason: string,
  payload: unknown
): string {
  const dir = resolve(repoRoot, 'apps/pipeline/quarantine');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const file = resolve(dir, `${slug || Date.now()}.json`);
  writeFileSync(
    file,
    JSON.stringify({ quarantinedAt: new Date().toISOString(), reason, payload }, null, 2),
    'utf-8'
  );
  return file;
}
