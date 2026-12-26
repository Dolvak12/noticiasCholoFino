import { cupoDelDia, esHechoDuro, tienePase } from './hechosDuros.js';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEFAULT_CURATED_DAILY_ARTICLES,
  evaluatePublicationPolicy,
  isCrimeOrPoliceNews,
  type PublishedIndexLike,
  type PublicationPolicyResult,
} from '@cholofino/shared';
import type { RewrittenArticle } from '../ai/paraphraser.js';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import { anotarRetenida, revisarSuceso } from './revisionAutomatica.js';

/**
 * Loads `data/published-index.json` entries for shared daily rate-limit checks.
 */
export function loadPublishedIndexEntries(repoRoot: string): PublishedIndexLike[] {
  const indexPath = resolve(repoRoot, 'data/published-index.json');
  if (!existsSync(indexPath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(indexPath, 'utf-8'));
    return Array.isArray(parsed) ? (parsed as PublishedIndexLike[]) : [];
  } catch {
    return [];
  }
}

/**
 * Aplica el tope diario y revisa sola las notas de sucesos: salen si pasan la revisión automática y, si no, quedan
 * retenidas hasta que otra fuente las respalde.
 */
export async function enforcePipelinePublicationPolicy(input: {
  repoRoot: string;
  slug: string;
  title: string;
  summary?: string;
  sourceName: string;
  rawPayload?: unknown;
  rewrittenPayload?: unknown;
  dryRun?: boolean;
  publicadasEstaCorrida?: Array<{ firstPublishedAt: string; normalizedTitle: string; summary: string }>;
  hechoDuro?: boolean;
  pase?: boolean;
  isBreakingOrCritical?: boolean;
  useHourlyPacing?: boolean;
  now?: Date;
}): Promise<PublicationPolicyResult> {
  const indexEntries = loadPublishedIndexEntries(input.repoRoot);
  const effectiveEntries = [...indexEntries, ...(input.publicadasEstaCorrida ?? [])];

  const rawMaxDaily = (
    process.env.MAX_DAILY_ARTICLES ?? String(DEFAULT_CURATED_DAILY_ARTICLES)
  ).trim();
  const baseMaxDaily =
    rawMaxDaily === '0'
      ? 0
      : Math.max(
          1,
          Number.parseInt(rawMaxDaily || String(DEFAULT_CURATED_DAILY_ARTICLES), 10) ||
            DEFAULT_CURATED_DAILY_ARTICLES
        );

  const hourlyPacingActive =
    baseMaxDaily > 0 &&
    !input.dryRun &&
    process.env.FORCE_DAILY_LIMIT !== 'true' &&
    process.env.DISABLE_HOURLY_PACING !== 'true' &&
    (Boolean(input.useHourlyPacing) || process.env.ENABLE_HOURLY_PACING === 'true');

  const sinTope = Boolean(input.dryRun) || process.env.FORCE_DAILY_LIMIT === 'true';
  const cupo = cupoDelDia({
    entradas: effectiveEntries,
    topeBase: baseMaxDaily,
    duro: input.hechoDuro ?? esHechoDuro(input.title, input.summary),
    pase:
      input.pase ??
      tienePase({
        title: input.title,
        summary: input.summary,
        zone: (input.rewrittenPayload as Partial<RewrittenArticle> | undefined)?.zone,
        link: (input.rawPayload as Partial<RawNewsItem> | undefined)?.link,
      }),
    urgente: Boolean(input.isBreakingOrCritical),
    conRitmo: hourlyPacingActive,
    nocheRutina: process.env.ALLOW_NIGHT_ROUTINE_PUBLISH === 'true',
    ahora: input.now,
  });
  if (!sinTope && !cupo.permitido) {
    return { allowed: false, reason: 'daily_limit_reached', publishedToday: cupo.publicadas, maxDaily: baseMaxDaily };
  }

  const raw = input.rawPayload as Partial<RawNewsItem> | undefined;
  const fuentes = input.sourceName.split(' / ').filter(Boolean);
  const revision = isCrimeOrPoliceNews(input.title, input.summary)
    ? revisarSuceso(
        { title: input.title, summary: input.summary, ...(input.rewrittenPayload as Partial<RewrittenArticle> | undefined) },
        raw,
        fuentes
      )
    : undefined;
  const policy = evaluatePublicationPolicy({
    title: input.title,
    summary: input.summary,
    indexEntries: effectiveEntries,
    // El cupo ya se revisó arriba; aquí solo queda la compuerta de sucesos.
    maxDailyArticles: 0,
    // ALLOW_AUTO_CRIME_PUBLISH=false retiene todos los sucesos, pasen o no la revisión.
    allowAutoCrimePublish: process.env.ALLOW_AUTO_CRIME_PUBLISH !== 'false' && revision?.aprobada !== false,
    forceDailyLimit: Boolean(input.dryRun) || process.env.FORCE_DAILY_LIMIT === 'true',
    now: input.now,
  });

  policy.maxDaily = baseMaxDaily;
  if (policy.reason === 'crime_review_required' && !input.dryRun) {
    const motivos = revision?.motivos ?? [];
    console.warn(`[Revisión automática] Retenida ${input.slug}: ${motivos.join(' ') || 'sucesos desactivados'}`);
    if (raw?.link) anotarRetenida(input.repoRoot, raw.link, fuentes.length, motivos);
  }

  return policy;
}
