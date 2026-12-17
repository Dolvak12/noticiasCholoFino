import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEFAULT_CURATED_DAILY_ARTICLES,
  computeHourlyPacedDailyCap,
  countPublishedTodayInIndex,
  evaluatePublicationPolicy,
  type PublishedIndexLike,
  type PublicationPolicyResult,
} from '@cholofino/shared';
import { sendToQuarantine } from '../ai/guard.js';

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

async function notifyCrimeReviewOnTelegram(
  slug: string,
  title: string,
  sourceName: string,
  summary: string
): Promise<void> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim();
  if (!botToken || !chatId) return;

  const text =
    `[Revisión obligatoria · Sucesos/Policía]\n\n` +
    `${title}\n\n` +
    `Fuente: ${sourceName}\n` +
    `Resumen: ${summary.slice(0, 260)}\n` +
    `Archivo retenido en quarantine/${slug}.json`;

  try {
    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(6000),
      body: JSON.stringify({
        chat_id: chatId,
        text,
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Aprobar', callback_data: `approve:${slug.slice(0, 50)}` },
              { text: '❌ Descartar', callback_data: `reject:${slug.slice(0, 50)}` },
            ],
          ],
        },
      }),
    });
  } catch {
    // Do not block pipeline if Telegram notification fails
  }
}

/**
 * Evaluates shared crime/police review and daily article cap policy, quarantining
 * and notifying Telegram whenever a crime/police story is held back.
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
  publishedThisRun?: number;
  isBreakingOrCritical?: boolean;
  useHourlyPacing?: boolean;
  now?: Date;
}): Promise<PublicationPolicyResult> {
  const indexEntries = loadPublishedIndexEntries(input.repoRoot);
  const effectiveEntries =
    input.publishedThisRun && input.publishedThisRun > 0
      ? [
          ...indexEntries,
          ...Array.from({ length: input.publishedThisRun }, () => ({
            publishedAt: new Date().toISOString(),
          })),
        ]
      : indexEntries;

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

  let effectiveMaxDaily = baseMaxDaily;
  if (hourlyPacingActive) {
    effectiveMaxDaily = computeHourlyPacedDailyCap({
      baseDailyMax: baseMaxDaily,
      now: input.now,
      isBreakingOrCritical: input.isBreakingOrCritical,
      allowNightRoutine: process.env.ALLOW_NIGHT_ROUTINE_PUBLISH === 'true',
    });
    if (effectiveMaxDaily < 0) {
      return {
        allowed: false,
        reason: 'daily_limit_reached',
        publishedToday: countPublishedTodayInIndex(effectiveEntries, input.now),
        maxDaily: baseMaxDaily,
      };
    }
  }

  const policy = evaluatePublicationPolicy({
    title: input.title,
    summary: input.summary,
    indexEntries: effectiveEntries,
    maxDailyArticles: effectiveMaxDaily,
    allowAutoCrimePublish: process.env.ALLOW_AUTO_CRIME_PUBLISH !== 'false',
    forceDailyLimit: Boolean(input.dryRun) || process.env.FORCE_DAILY_LIMIT === 'true',
    now: input.now,
  });

  if (!policy.allowed && policy.reason === 'crime_review_required' && !input.dryRun) {
    const qPath = sendToQuarantine(
      input.repoRoot,
      input.slug,
      'Requiere aprobación humana (sucesos/policía)',
      {
        raw: input.rawPayload,
        rewritten: input.rewrittenPayload,
      }
    );
    console.warn(`[Revisión Humana] ${input.slug} retenida en cuarentena: ${qPath}`);
    await notifyCrimeReviewOnTelegram(
      input.slug,
      input.title,
      input.sourceName,
      input.summary || ''
    );
  }

  return policy;
}
