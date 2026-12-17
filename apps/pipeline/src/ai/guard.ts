import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  isBureaucraticBoilerplate,
  isCuencaAzuayOrHighImpact,
  isEcuadorRelevant,
  isForeignCuencaSpainStory,
  isHighImpactNational,
  isNonNewsUtilityPage,
  isOtherCityMunicipalStory,
  isPromotionalAdvertorial,
  scoreCuencaAzuayRelevance,
} from '@cholofino/shared';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import type { RewrittenArticle } from './paraphraser.js';

export {
  isBureaucraticBoilerplate,
  isCuencaAzuayOrHighImpact,
  isEcuadorRelevant,
  isForeignCuencaSpainStory,
  isHighImpactNational,
  isNonNewsUtilityPage,
  isOtherCityMunicipalStory,
  isPromotionalAdvertorial,
  scoreCuencaAzuayRelevance,
};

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

const FB_ENGAGEMENT_BAIT_PATTERNS: RegExp[] = [
  /dale\s+like\s+si/i,
  /comparte\s+si/i,
  /comenta\s+["']?s[ií]/i,
  /etiqueta\s+a\s+un\s+amigo/i,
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

  if (isBureaucraticBoilerplate(article.title, article.summary)) {
    return { approved: false, reason: 'Boletín burocrático/LOTAIP descartado' };
  }

  if (isPromotionalAdvertorial(article.title, article.summary)) {
    return { approved: false, reason: 'Publinota o campaña comercial descartada' };
  }

  if (isForeignCuencaSpainStory(article.title, article.summary)) {
    return { approved: false, reason: 'Falso positivo geográfico de Cuenca (España) descartado' };
  }

  if (isNonNewsUtilityPage(article.title, article.summary)) {
    return { approved: false, reason: 'Directorio, pronóstico estático o anuncio radial descartado' };
  }

  if (
    isOtherCityMunicipalStory(article.title, article.summary) ||
    ((article.zone === 'Guayaquil' || article.zone === 'Quito') &&
      !/\b(cuenca|azuay|austro|ecuador)\b/i.test(article.title))
  ) {
    return {
      approved: false,
      reason: 'Nota municipal o hiperlocal de otra ciudad fuera de Cuenca/Azuay',
    };
  }

  for (const pattern of FB_ENGAGEMENT_BAIT_PATTERNS) {
    if (pattern.test(article.fbCaption || '')) {
      return { approved: false, reason: `Detectado engagement bait en fbCaption: ${pattern.source}` };
    }
  }

  const bodyText = [
    ...article.bodyParagraphs,
    ...(article.sections || []).flatMap((s) => s.paragraphs),
  ].join(' ');
  const bodyWords = bodyText.trim().split(/\s+/).filter(Boolean).length;

  if (fullText.length < 180 || bodyWords < 160) {
    return { approved: false, reason: 'Contenido demasiado corto (<160 palabras, regla anti-thin)' };
  }

  if (raw.sourceType !== 'official' && !isEcuadorRelevant(fullText)) {
    return {
      approved: false,
      reason: 'Noticia internacional sin relación directa con Ecuador o Cuenca',
    };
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
