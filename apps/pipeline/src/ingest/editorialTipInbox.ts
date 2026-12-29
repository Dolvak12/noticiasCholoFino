import { existsSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { sanitizeText, type Category, type Zone } from '@cholofino/shared';
import type { RawNewsItem } from './rssIngestor.js';

export const EDITORIAL_TIP_MARKER = 'EDITORIAL_P0_TELEGRAM';
const MAX_TIP_AGE_MS = 18 * 60 * 60 * 1000;
const SUPABASE_TIMEOUT_MS = 6000;

let warnedMissingSupabaseEnv = false;

export function resetEditorialTipInboxWarningsForTest(): void {
  warnedMissingSupabaseEnv = false;
}

export interface LocalEditorialTipFile {
  id: string;
  title: string;
  summary: string;
  url?: string;
  category?: Category;
  zone?: Zone;
  createdAt: string;
}

interface SupabaseEditorialTipRow {
  id: string;
  category?: string;
  title: string;
  description: string;
  parish_or_sector?: string;
  created_at: string;
  moderation_note?: string;
}

export function getEditorialTipsDir(repoRoot: string): string {
  return resolve(repoRoot, 'apps/pipeline/out/editorial-tips');
}

function defaultTipLink(id: string): string {
  return `https://cholofino.com/denuncias/#editorial-tip-${id}`;
}

function mapCategory(raw?: string): Category {
  const clean = String(raw || '').toLowerCase();
  if (clean === 'politica' || clean === 'negocios' || clean === 'deportes' || clean === 'cultura') {
    return clean;
  }
  return 'actualidad';
}

function mapLocalTipToRaw(entry: LocalEditorialTipFile): RawNewsItem {
  const cleanTitle = sanitizeText(entry.title).slice(0, 140);
  const cleanSummary = sanitizeText(entry.summary || entry.title).slice(0, 1400);
  return {
    sourceId: 'editorial-tip-local',
    sourceName: 'Mesa de Redacción Cholofino',
    sourceType: 'official',
    defaultCategory: mapCategory(entry.category),
    defaultZone: entry.zone || 'Cuenca',
    title: cleanTitle,
    link: entry.url && /^https?:\/\//i.test(entry.url) ? entry.url.trim() : defaultTipLink(entry.id),
    publishedAt: new Date(entry.createdAt).toISOString(),
    rawSummary: cleanSummary,
    publisherLabel: 'Mesa de Redacción Cholofino',
  };
}

function mapSupabaseTipToRaw(row: SupabaseEditorialTipRow): RawNewsItem {
  const sector = sanitizeText(row.parish_or_sector || 'Cuenca');
  const cleanTitle = sanitizeText(row.title).slice(0, 140);
  const cleanDesc = sanitizeText(row.description || row.title).slice(0, 1400);
  const summaryWithSector = sector && !cleanDesc.toLowerCase().includes(sector.toLowerCase())
    ? `${cleanDesc} Sector: ${sector}, Cuenca.`
    : cleanDesc;
  return {
    sourceId: 'telegram-redaccion-p0',
    sourceName: 'Mesa de Redacción Cholofino',
    sourceType: 'official',
    defaultCategory: 'actualidad',
    defaultZone: 'Cuenca',
    title: cleanTitle,
    link: defaultTipLink(row.id),
    publishedAt: new Date(row.created_at).toISOString(),
    rawSummary: summaryWithSector,
    publisherLabel: 'Mesa de Redacción Cholofino',
  };
}

/**
 * Loads express P0 editorial tips from:
 * 1) Local Oracle/MCP drop-in folder (`apps/pipeline/out/editorial-tips/*.json`)
 * 2) Approved Telegram `/alerta` / `/p0` entries in Supabase (`citizen_reports`)
 *
 * Strictly fail-open: network/parse failures never block the main pipeline.
 */
export async function loadEditorialTips(
  repoRoot: string,
  options: { nowMs?: number } = {}
): Promise<RawNewsItem[]> {
  const nowMs = options.nowMs ?? Date.now();
  const collected: RawNewsItem[] = [];
  const seenLinks = new Set<string>();

  // 1) Local drop-in tips (Oracle / MCP bridge)
  const dir = getEditorialTipsDir(repoRoot);
  if (existsSync(dir)) {
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
      const fullPath = resolve(dir, file);
      try {
        const entry = JSON.parse(readFileSync(fullPath, 'utf-8')) as LocalEditorialTipFile;
        const createdMs = Date.parse(String(entry?.createdAt || ''));
        if (!entry?.id || !entry?.title || !Number.isFinite(createdMs) || nowMs - createdMs > MAX_TIP_AGE_MS) {
          unlinkSync(fullPath);
          continue;
        }
        const item = mapLocalTipToRaw(entry);
        if (!seenLinks.has(item.link)) {
          seenLinks.add(item.link);
          collected.push(item);
        }
      } catch {
        try {
          unlinkSync(fullPath);
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }

  // 2) Supabase Telegram /alerta /p0 tips (fail-open)
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || '')
    .trim()
    .replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !serviceKey) {
    if (!warnedMissingSupabaseEnv) {
      warnedMissingSupabaseEnv = true;
      console.warn(
        '[EditorialTips] Supabase no configurado (faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY); omitiendo lectura.'
      );
    }
  } else {
    try {
      const query =
        `${supabaseUrl}/rest/v1/citizen_reports` +
        `?moderation_note=eq.${encodeURIComponent(EDITORIAL_TIP_MARKER)}` +
        `&status=eq.approved&order=created_at.desc&limit=6`;
      const res = await fetch(query, {
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
      });
      if (res.ok) {
        const rows = (await res.json()) as SupabaseEditorialTipRow[];
        if (Array.isArray(rows)) {
          for (const row of rows) {
            const createdMs = Date.parse(String(row?.created_at || ''));
            if (!row?.id || !row?.title || !Number.isFinite(createdMs)) continue;
            if (nowMs - createdMs > MAX_TIP_AGE_MS) continue;
            const item = mapSupabaseTipToRaw(row);
            if (!seenLinks.has(item.link)) {
              seenLinks.add(item.link);
              collected.push(item);
            }
          }
        }
      } else {
        console.warn(
          `[EditorialTips] Error consultando Supabase (HTTP ${res.status}); continuando fail-open.`
        );
      }
    } catch (err) {
      const errType = err instanceof Error ? err.name || 'Error' : 'UnknownError';
      console.warn(
        `[EditorialTips] Supabase inaccesible (${errType}); continuando fail-open.`
      );
    }
  }

  return collected.sort(
    (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)
  );
}

/**
 * Deletes local `.json` tip files once their links have been processed.
 */
export function consumeLocalEditorialTips(repoRoot: string, links: Set<string>): void {
  const dir = getEditorialTipsDir(repoRoot);
  if (!existsSync(dir) || links.size === 0) return;
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const fullPath = resolve(dir, file);
    try {
      const entry = JSON.parse(readFileSync(fullPath, 'utf-8')) as LocalEditorialTipFile;
      const itemLink = entry.url && /^https?:\/\//i.test(entry.url)
        ? entry.url.trim()
        : defaultTipLink(entry.id);
      if (links.has(itemLink)) {
        unlinkSync(fullPath);
      }
    } catch {
      // ignore
    }
  }
}
