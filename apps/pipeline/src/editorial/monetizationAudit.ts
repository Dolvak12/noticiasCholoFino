import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SponsorsConfigSchema } from '@cholofino/shared';

/**
 * Auditoría honesta de sostenibilidad económica e inventario comercial real.
 * Prohibido inventar visitas web o ingresos: si no existe analítica conectada,
 * reporta `webPageviews: null` y muestra únicamente métricas reales verificadas.
 */

export type SponsorSlot = 'top' | 'sidebar' | 'article' | 'popup';

export interface SlotInventoryStatus {
  slot: SponsorSlot;
  status: 'disponible' | 'autocampa_house' | 'comercial_externo';
  houseSponsors: string[];
  externalSponsors: string[];
}

export interface MonetizationAuditReport {
  checkedAt: string;
  sponsorsEnabled: boolean;
  slots: SlotInventoryStatus[];
  externalCommercialOccupancyPct: number;
  availableSlots: SponsorSlot[];
  houseOnlySlots: SponsorSlot[];
  verifiedReach: {
    articlesLast30d: number;
    reelsAnalyzed: number;
    reelsTotalPlays: number;
    reelsAvgWatchSec: number;
    reelsAvgCompletionPct: number | null;
    webPageviews: null;
    webPageviewsNote: string;
  };
}

const ALL_SLOTS: readonly SponsorSlot[] = ['top', 'sidebar', 'article', 'popup'];

export function auditMonetizationInventory(
  repoRoot: string,
  options: { nowMs?: number } = {}
): MonetizationAuditReport {
  const nowMs = options.nowMs ?? Date.now();
  const sponsorsPath = resolve(repoRoot, 'apps/web/src/content/sponsors.json');
  let sponsorsEnabled = false;
  const activeSponsors: Array<{ name: string; tier: 'house' | 'local' | 'partner'; slots: SponsorSlot[] }> = [];

  if (existsSync(sponsorsPath)) {
    try {
      const raw = JSON.parse(readFileSync(sponsorsPath, 'utf-8'));
      const parsed = SponsorsConfigSchema.safeParse(raw);
      if (parsed.success) {
        sponsorsEnabled = parsed.data.enabled;
        for (const s of parsed.data.sponsors) {
          if (s.active) {
            activeSponsors.push({ name: s.name, tier: s.tier, slots: s.slots });
          }
        }
      }
    } catch {
      // fail-open
    }
  }

  const slots: SlotInventoryStatus[] = ALL_SLOTS.map((slot) => {
    const houseSponsors = activeSponsors
      .filter((s) => s.tier === 'house' && s.slots.includes(slot))
      .map((s) => s.name);
    const externalSponsors = activeSponsors
      .filter((s) => s.tier !== 'house' && s.slots.includes(slot))
      .map((s) => s.name);
    const status: SlotInventoryStatus['status'] =
      externalSponsors.length > 0
        ? 'comercial_externo'
        : houseSponsors.length > 0
          ? 'autocampa_house'
          : 'disponible';
    return { slot, status, houseSponsors, externalSponsors };
  });

  const externalCount = slots.filter((s) => s.status === 'comercial_externo').length;
  const availableSlots = slots.filter((s) => s.status === 'disponible').map((s) => s.slot);
  const houseOnlySlots = slots.filter((s) => s.status === 'autocampa_house').map((s) => s.slot);

  // Notas publicadas últimos 30 días
  const newsDir = resolve(repoRoot, 'apps/web/src/content/news');
  let articlesLast30d = 0;
  const cutoffMs = nowMs - 30 * 86_400_000;
  if (existsSync(newsDir)) {
    for (const file of readdirSync(newsDir)) {
      if (!file.endsWith('.md')) continue;
      const m = file.match(/^(\d{4}-\d{2}-\d{2})-/);
      if (m) {
        const ts = Date.parse(`${m[1]}T00:00:00Z`);
        if (Number.isFinite(ts) && ts >= cutoffMs && ts <= nowMs + 86_400_000) {
          articlesLast30d += 1;
        }
      }
    }
  }

  // Métricas verificadas de Meta Reels (data/video-insights.json)
  let reelsAnalyzed = 0;
  let reelsTotalPlays = 0;
  let reelsAvgWatchSec = 0;
  let reelsAvgCompletionPct: number | null = null;
  const insightsPath = resolve(repoRoot, 'data/video-insights.json');
  if (existsSync(insightsPath)) {
    try {
      const ins = JSON.parse(readFileSync(insightsPath, 'utf-8')) as {
        summary?: {
          reelsAnalyzed?: number;
          totalPlays?: number;
          avgWatchSec?: number;
          avgCompletionPct?: number | null;
        };
      };
      if (ins.summary) {
        reelsAnalyzed = Number(ins.summary.reelsAnalyzed ?? 0);
        reelsTotalPlays = Number(ins.summary.totalPlays ?? 0);
        reelsAvgWatchSec = Number(ins.summary.avgWatchSec ?? 0);
        reelsAvgCompletionPct =
          typeof ins.summary.avgCompletionPct === 'number' ? ins.summary.avgCompletionPct : null;
      }
    } catch {
      // fail-open
    }
  }

  return {
    checkedAt: new Date(nowMs).toISOString(),
    sponsorsEnabled,
    slots,
    externalCommercialOccupancyPct: Math.round((externalCount / ALL_SLOTS.length) * 100),
    availableSlots,
    houseOnlySlots,
    verifiedReach: {
      articlesLast30d,
      reelsAnalyzed,
      reelsTotalPlays,
      reelsAvgWatchSec,
      reelsAvgCompletionPct,
      webPageviews: null,
      webPageviewsNote: 'Sin analítica web de pageviews conectada al pipeline; no se estiman ni inventan visitas.',
    },
  };
}
