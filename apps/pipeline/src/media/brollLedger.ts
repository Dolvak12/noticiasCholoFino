import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export interface BrollLedgerEntry {
  key: string;
  usedAt: string;
  slug: string;
  tags?: string;
}

const DEFAULT_COOLDOWN_DAYS = 45;
const DEFAULT_MAX_ENTRIES = 300;
const DAY_MS = 24 * 60 * 60 * 1000;

export function getBrollLedgerPath(repoRoot: string): string {
  return resolve(repoRoot, 'apps/pipeline/out/cache/used-broll.json');
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function readRawLedger(ledgerPath: string): BrollLedgerEntry[] {
  if (!existsSync(ledgerPath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(ledgerPath, 'utf-8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is BrollLedgerEntry =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof (item as BrollLedgerEntry).key === 'string' &&
            typeof (item as BrollLedgerEntry).usedAt === 'string' &&
            typeof (item as BrollLedgerEntry).slug === 'string'
        )
    );
  } catch {
    return [];
  }
}

function filterActiveEntries(
  entries: readonly BrollLedgerEntry[],
  cooldownDays: number,
  nowMs: number
): BrollLedgerEntry[] {
  const maxAgeMs = Math.max(1, cooldownDays) * DAY_MS;
  return entries.filter((entry) => {
    const ts = Date.parse(entry.usedAt);
    return Number.isFinite(ts) && nowMs - ts <= maxAgeMs;
  });
}

/**
 * Loads recently used B-roll keys/URLs within the active cooldown window so clips do not repeat across Reels.
 */
export function loadUsedBrollKeys(
  repoRoot: string,
  cooldownDays = DEFAULT_COOLDOWN_DAYS,
  nowMs = Date.now()
): Set<string> {
  const entries = readRawLedger(getBrollLedgerPath(repoRoot));
  const active = filterActiveEntries(entries, cooldownDays, nowMs);
  return new Set(active.map((e) => e.key).filter(Boolean));
}

/**
 * Persists used B-roll identifiers/URLs into the lightweight disk ledger, pruning expired or excess entries.
 */
export function recordUsedBrollClips(
  repoRoot: string,
  clips: ReadonlyArray<{ keys: string[]; slug: string; tags?: string }>,
  opts?: { cooldownDays?: number; maxEntries?: number; nowMs?: number }
): void {
  const cooldownDays = opts?.cooldownDays ?? DEFAULT_COOLDOWN_DAYS;
  const maxEntries = Math.max(10, opts?.maxEntries ?? DEFAULT_MAX_ENTRIES);
  const nowMs = opts?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const ledgerPath = getBrollLedgerPath(repoRoot);

  const byKey = new Map<string, BrollLedgerEntry>();
  for (const entry of filterActiveEntries(readRawLedger(ledgerPath), cooldownDays, nowMs)) {
    byKey.set(entry.key, entry);
  }

  for (const clip of clips) {
    for (const rawKey of clip.keys) {
      const key = String(rawKey || '').trim();
      if (!key) continue;
      byKey.set(key, {
        key,
        usedAt: nowIso,
        slug: clip.slug,
        ...(clip.tags ? { tags: clip.tags.slice(0, 120) } : {}),
      });
    }
  }

  const pruned = Array.from(byKey.values())
    .sort((a, b) => Date.parse(b.usedAt) - Date.parse(a.usedAt))
    .slice(0, maxEntries);

  mkdirSync(dirname(ledgerPath), { recursive: true });
  writeFileSync(ledgerPath, JSON.stringify(pruned, null, 2) + '\n', 'utf-8');
}

/**
 * Deterministically rotates result pages per article/slot so stock searches do not always pick page 1 top results.
 */
export function pickBrollPage(slug: string, slotIndex = 0, maxPages = 3): number {
  const capped = Math.max(1, Math.floor(maxPages));
  return (hashSeed(`${slug}:page:${slotIndex}`) % capped) + 1;
}

/**
 * Picks a deterministic non-zero sub-clip start offset when the source MP4 has enough extra duration.
 */
export function computeBrollStartOffset(
  clipDurationSec: number,
  sceneDurationSec: number,
  slug: string,
  slotIndex = 0
): number {
  if (!Number.isFinite(clipDurationSec) || !Number.isFinite(sceneDurationSec)) return 0;
  if (clipDurationSec < sceneDurationSec + 2.5) return 0;

  const minOffset = 0.5;
  const maxOffset = Math.max(minOffset, clipDurationSec - sceneDurationSec - 0.5);
  const span = maxOffset - minOffset;
  if (span <= 0.1) return Number(minOffset.toFixed(2));

  const ratio = (hashSeed(`${slug}:offset:${slotIndex}`) % 1000) / 1000;
  return Number((minOffset + span * ratio).toFixed(2));
}
