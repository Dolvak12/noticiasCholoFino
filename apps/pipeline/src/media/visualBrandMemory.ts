import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface SocialVisualFeedbackEntry {
  date: string;
  source: string;
  note: string;
  syncKey?: string;
}

export interface SocialVisualMemory {
  version: number;
  schemaVersion: string;
  updatedAt: string;
  status: string;
  preferredSurface: string;
  bannedPalettes: string[];
  variantWeights: {
    'editorial-light': number;
    'impact-bicolor': number;
    'editorial-dark': number;
  };
  typographyGuards: {
    normalizeUnicodeDashes: boolean;
    strictAcronymHighlight: string[];
  };
  styleRules: string[];
  metricsSnapshot: {
    postsAnalyzed: number;
    editorialLightSharePct: number;
    impactBicolorSharePct: number;
    lastSyncOutboxCount: number;
    lastSlug?: string;
  };
  feedbackLog: SocialVisualFeedbackEntry[];
}

export interface SocialVisualSyncResult {
  updated: boolean;
  reason: 'synced' | 'already_synced' | 'missing_outbox' | 'missing_memory' | 'no_done_posts' | 'error';
  postsAnalyzed: number;
  editorialLightSharePct: number;
  impactBicolorSharePct: number;
  appliedAdjustments: string[];
}

export const DEFAULT_SOCIAL_VISUAL_MEMORY: SocialVisualMemory = {
  version: 1,
  schemaVersion: '1.0.0',
  updatedAt: '2026-12-20',
  status: 'active',
  preferredSurface: 'warm-editorial-paper-and-neutral-charcoal',
  bannedPalettes: [
    '#0b1120',
    '#111827',
    '#182235',
    '#0f172a',
    '#070b16',
    '#090d18',
    'rgba(7, 11, 22',
    'rgba(15, 23, 42',
  ],
  variantWeights: {
    'editorial-light': 0.72,
    'impact-bicolor': 0.28,
    'editorial-dark': 0,
  },
  typographyGuards: {
    normalizeUnicodeDashes: true,
    strictAcronymHighlight: ['ETAPA'],
  },
  styleRules: [
    'Prohibido usar fondos azulado-negro (#0b1120, #0f172a, #070b16) combinados con rojo intenso en tarjetas, historias, carruseles o modo oscuro web.',
    'Priorizar papel marfil editorial (#f7f6f2) en tarjetas estándar y carruseles, y carbón neutro cálido (#141413 / rgba(18, 17, 16, ...)) en scrims fotográficos y modo oscuro.',
    "Normalizar guiones tipográficos Unicode (U+2010..U+2015, U+2212) a ASCII '-' para evitar cajas de glifo faltante en Playfair Display.",
    "Resaltar ETAPA solo cuando aparece como sigla institucional o en contexto de agua/servicios de Cuenca, nunca la palabra común 'etapa'.",
  ],
  metricsSnapshot: {
    postsAnalyzed: 0,
    editorialLightSharePct: 72,
    impactBicolorSharePct: 28,
    lastSyncOutboxCount: 0,
  },
  feedbackLog: [],
};

const HIGH_IMPACT_TITLE_RE =
  /\b(alerta|emergencia|robo|asalt\w*|dinased|fallecid\w*|muert\w*|asesinat\w*|sicariat\w*|accidente|choque|siniestro|corte|suspenden|cierres?|paro|sismo|urgente|ultima\s+hora|deportivo\s+cuenca|gol\w*|campeon\w*|operativo)\b/i;

function foldAscii(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function resolveDefaultRepoRoot(): string {
  const cwd = process.cwd();
  const candidates = [
    cwd,
    resolve(cwd, '../..'),
    resolve(dirname(fileURLToPath(import.meta.url)), '../../../..'),
  ];
  for (const cand of candidates) {
    if (existsSync(resolve(cand, 'data/social-visual-memory.json'))) {
      return cand;
    }
  }
  return resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
}

function normalizeVariantWeights(raw?: Partial<SocialVisualMemory['variantWeights']>): SocialVisualMemory['variantWeights'] {
  const lightRaw = Number(raw?.['editorial-light']);
  const light = clamp(Number.isFinite(lightRaw) ? lightRaw : 0.72, 0.6, 0.85);
  const impact = round2(1 - light);
  return {
    'editorial-light': round2(light),
    'impact-bicolor': impact,
    'editorial-dark': 0,
  };
}

export function loadSocialVisualMemory(repoRoot?: string): SocialVisualMemory {
  const root = repoRoot || resolveDefaultRepoRoot();
  const filePath = resolve(root, 'data/social-visual-memory.json');
  if (!existsSync(filePath)) {
    return {
      ...DEFAULT_SOCIAL_VISUAL_MEMORY,
      bannedPalettes: [...DEFAULT_SOCIAL_VISUAL_MEMORY.bannedPalettes],
      variantWeights: { ...DEFAULT_SOCIAL_VISUAL_MEMORY.variantWeights },
      typographyGuards: {
        ...DEFAULT_SOCIAL_VISUAL_MEMORY.typographyGuards,
        strictAcronymHighlight: [...DEFAULT_SOCIAL_VISUAL_MEMORY.typographyGuards.strictAcronymHighlight],
      },
      styleRules: [...DEFAULT_SOCIAL_VISUAL_MEMORY.styleRules],
      metricsSnapshot: { ...DEFAULT_SOCIAL_VISUAL_MEMORY.metricsSnapshot },
      feedbackLog: [],
    };
  }

  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<SocialVisualMemory>;
    const bannedSet = new Set([
      ...DEFAULT_SOCIAL_VISUAL_MEMORY.bannedPalettes,
      ...(Array.isArray(parsed.bannedPalettes) ? parsed.bannedPalettes.map(String) : []),
    ]);

    return {
      version: Number(parsed.version || 1),
      schemaVersion: String(parsed.schemaVersion || '1.0.0'),
      updatedAt: String(parsed.updatedAt || DEFAULT_SOCIAL_VISUAL_MEMORY.updatedAt),
      status: String(parsed.status || 'active'),
      preferredSurface: String(parsed.preferredSurface || DEFAULT_SOCIAL_VISUAL_MEMORY.preferredSurface),
      bannedPalettes: Array.from(bannedSet),
      variantWeights: normalizeVariantWeights(parsed.variantWeights),
      typographyGuards: {
        normalizeUnicodeDashes: parsed.typographyGuards?.normalizeUnicodeDashes !== false,
        strictAcronymHighlight:
          Array.isArray(parsed.typographyGuards?.strictAcronymHighlight) &&
          parsed.typographyGuards.strictAcronymHighlight.length > 0
            ? parsed.typographyGuards.strictAcronymHighlight.map(String)
            : [...DEFAULT_SOCIAL_VISUAL_MEMORY.typographyGuards.strictAcronymHighlight],
      },
      styleRules:
        Array.isArray(parsed.styleRules) && parsed.styleRules.length > 0
          ? parsed.styleRules.map(String)
          : [...DEFAULT_SOCIAL_VISUAL_MEMORY.styleRules],
      metricsSnapshot: {
        postsAnalyzed: Number(parsed.metricsSnapshot?.postsAnalyzed || 0),
        editorialLightSharePct: Number(parsed.metricsSnapshot?.editorialLightSharePct ?? 72),
        impactBicolorSharePct: Number(parsed.metricsSnapshot?.impactBicolorSharePct ?? 28),
        lastSyncOutboxCount: Number(parsed.metricsSnapshot?.lastSyncOutboxCount || 0),
        ...(parsed.metricsSnapshot?.lastSlug ? { lastSlug: String(parsed.metricsSnapshot.lastSlug) } : {}),
      },
      feedbackLog: Array.isArray(parsed.feedbackLog) ? parsed.feedbackLog.slice(-25) : [],
    };
  } catch {
    return {
      ...DEFAULT_SOCIAL_VISUAL_MEMORY,
      bannedPalettes: [...DEFAULT_SOCIAL_VISUAL_MEMORY.bannedPalettes],
      variantWeights: { ...DEFAULT_SOCIAL_VISUAL_MEMORY.variantWeights },
      typographyGuards: {
        ...DEFAULT_SOCIAL_VISUAL_MEMORY.typographyGuards,
        strictAcronymHighlight: [...DEFAULT_SOCIAL_VISUAL_MEMORY.typographyGuards.strictAcronymHighlight],
      },
      styleRules: [...DEFAULT_SOCIAL_VISUAL_MEMORY.styleRules],
      metricsSnapshot: { ...DEFAULT_SOCIAL_VISUAL_MEMORY.metricsSnapshot },
      feedbackLog: [],
    };
  }
}

interface OutboxEntryLite {
  slug?: string;
  title?: string;
  categoryLabel?: string;
  status?: string;
}

export function syncSocialVisualMemoryFromOutbox(
  repoRoot: string,
  options: { nowIso?: string } = {}
): SocialVisualSyncResult {
  const outboxPath = resolve(repoRoot, 'data/outbox.json');
  const memoryPath = resolve(repoRoot, 'data/social-visual-memory.json');

  if (!existsSync(outboxPath)) {
    return {
      updated: false,
      reason: 'missing_outbox',
      postsAnalyzed: 0,
      editorialLightSharePct: 0,
      impactBicolorSharePct: 0,
      appliedAdjustments: [],
    };
  }
  if (!existsSync(memoryPath)) {
    return {
      updated: false,
      reason: 'missing_memory',
      postsAnalyzed: 0,
      editorialLightSharePct: 0,
      impactBicolorSharePct: 0,
      appliedAdjustments: [],
    };
  }

  try {
    const rawOutbox = JSON.parse(readFileSync(outboxPath, 'utf-8')) as unknown;
    const items = (Array.isArray(rawOutbox) ? rawOutbox : []) as OutboxEntryLite[];
    const donePosts = items.filter((item) => item && item.status === 'done').slice(-30);
    if (donePosts.length === 0) {
      return {
        updated: false,
        reason: 'no_done_posts',
        postsAnalyzed: 0,
        editorialLightSharePct: 0,
        impactBicolorSharePct: 0,
        appliedAdjustments: [],
      };
    }

    const memory = loadSocialVisualMemory(repoRoot);
    const totalDoneCount = items.filter((item) => item && item.status === 'done').length;
    const lastSlug = String(donePosts[donePosts.length - 1]?.slug || '');
    const syncKey = `${totalDoneCount}:${donePosts.length}:${lastSlug}`;

    if (
      memory.metricsSnapshot.lastSyncOutboxCount === totalDoneCount &&
      memory.metricsSnapshot.lastSlug === lastSlug &&
      memory.feedbackLog.some((entry) => entry.syncKey === syncKey)
    ) {
      return {
        updated: false,
        reason: 'already_synced',
        postsAnalyzed: memory.metricsSnapshot.postsAnalyzed,
        editorialLightSharePct: memory.metricsSnapshot.editorialLightSharePct,
        impactBicolorSharePct: memory.metricsSnapshot.impactBicolorSharePct,
        appliedAdjustments: [],
      };
    }

    let currentLight = memory.variantWeights['editorial-light'];
    let lightCount = 0;
    let impactCount = 0;

    for (const post of donePosts) {
      const foldedTitle = foldAscii(post.title || '');
      const cat = foldAscii(post.categoryLabel || '');
      const isImpact =
        HIGH_IMPACT_TITLE_RE.test(foldedTitle) ||
        (cat !== 'cultura' && (hashSeed(post.slug || post.title || '') % 100) / 100 >= currentLight);
      if (isImpact) impactCount += 1;
      else lightCount += 1;
    }

    const editorialLightSharePct = round2((lightCount / donePosts.length) * 100);
    const impactBicolorSharePct = round2((impactCount / donePosts.length) * 100);
    const appliedAdjustments: string[] = [];

    if (impactBicolorSharePct > 45) {
      const nextLight = clamp(round2(currentLight + 0.04), 0.6, 0.85);
      if (nextLight !== currentLight) {
        appliedAdjustments.push(
          `editorial-light ${currentLight}->${nextLight} (impact-bicolor=${impactBicolorSharePct}% > 45%)`
        );
        currentLight = nextLight;
      }
    } else if (impactBicolorSharePct < 15) {
      const nextLight = clamp(round2(Math.max(0.75, currentLight - 0.03)), 0.6, 0.85);
      if (nextLight !== currentLight) {
        appliedAdjustments.push(
          `editorial-light ${currentLight}->${nextLight} (impact-bicolor=${impactBicolorSharePct}% < 15%)`
        );
        currentLight = nextLight;
      }
    }

    const updatedWeights = normalizeVariantWeights({
      'editorial-light': currentLight,
      'impact-bicolor': round2(1 - currentLight),
      'editorial-dark': 0,
    });

    const dateIso = (options.nowIso || new Date().toISOString()).slice(0, 10);
    const nextMemory: SocialVisualMemory = {
      ...memory,
      updatedAt: dateIso,
      bannedPalettes: Array.from(
        new Set([...DEFAULT_SOCIAL_VISUAL_MEMORY.bannedPalettes, ...memory.bannedPalettes])
      ),
      variantWeights: updatedWeights,
      metricsSnapshot: {
        postsAnalyzed: donePosts.length,
        editorialLightSharePct,
        impactBicolorSharePct,
        lastSyncOutboxCount: totalDoneCount,
        lastSlug,
      },
      feedbackLog: [
        ...memory.feedbackLog,
        {
          date: dateIso,
          source: 'outbox-visual-loop',
          syncKey,
          note:
            appliedAdjustments.length > 0
              ? `Ajuste automático (${donePosts.length} posts): ${appliedAdjustments.join('; ')}.`
              : `Balance estable (${donePosts.length} posts): light=${editorialLightSharePct}%, impact=${impactBicolorSharePct}%, dark=0%.`,
        },
      ].slice(-25),
    };

    writeFileSync(memoryPath, `${JSON.stringify(nextMemory, null, 2)}\n`, 'utf-8');

    return {
      updated: true,
      reason: 'synced',
      postsAnalyzed: donePosts.length,
      editorialLightSharePct,
      impactBicolorSharePct,
      appliedAdjustments,
    };
  } catch {
    return {
      updated: false,
      reason: 'error',
      postsAnalyzed: 0,
      editorialLightSharePct: 0,
      impactBicolorSharePct: 0,
      appliedAdjustments: [],
    };
  }
}
