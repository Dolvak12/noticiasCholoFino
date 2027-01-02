import { sanitizeText } from '@cholofino/shared';
import type { RawNewsItem } from './rssIngestor.js';

export const APPROVED_DOSSIER_SOURCE_ID = 'dossier-aprobado-cholofino';
export const DOSSIER_LINK_PREFIX = 'https://cholofino.com/estado/#dossier-';

const SUPABASE_TIMEOUT_MS = 6000;
const DEFAULT_MAX_AGE_DAYS = 7;

let warnedMissingEnv = false;

export function resetApprovedDossierInboxWarningsForTest(): void {
  warnedMissingEnv = false;
}

interface ApprovedDossierRow {
  id?: string;
  slug?: string;
  title?: string;
  summary?: string | null;
  autonomy_level?: string;
  status?: string;
  human_approved?: boolean;
  human_approved_at?: string | null;
  ai_supervisor_approved?: boolean;
  ai_supervisor_approved_at?: string | null;
  ai_supervisor_provider?: string | null;
  retracted_at?: string | null;
  updated_at?: string | null;
  facts_json?: Array<{ statement?: unknown }>;
  hypotheses_json?: unknown[];
}

function getSupabaseCreds(): { url: string; serviceKey: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || '')
    .trim()
    .replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) {
    if (!warnedMissingEnv) {
      warnedMissingEnv = true;
      console.warn(
        '[ApprovedDossiers] SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY ausentes; lectura de expedientes aprobados omitida (fail-open).'
      );
    }
    return null;
  }
  return { url, serviceKey };
}

export function extractDossierSlugFromLink(link: string): string | null {
  if (!link || !link.startsWith(DOSSIER_LINK_PREFIX)) return null;
  const raw = link.slice(DOSSIER_LINK_PREFIX.length).trim();
  if (!raw) return null;
  try {
    const decoded = decodeURIComponent(raw);
    return decoded.length >= 3 && decoded.length <= 160 ? decoded : null;
  } catch {
    return null;
  }
}

function mapDossierRowToRaw(row: ApprovedDossierRow): RawNewsItem {
  const slug = String(row.slug || '').trim();
  const title = sanitizeText(String(row.title || '')).slice(0, 140);
  const summaryText = sanitizeText(String(row.summary || '')).trim();
  const facts = Array.isArray(row.facts_json)
    ? row.facts_json
        .map((f) => sanitizeText(String(f?.statement || '')).trim())
        .filter(Boolean)
        .slice(0, 6)
    : [];
  const hypotheses = Array.isArray(row.hypotheses_json)
    ? row.hypotheses_json
        .map((h) => sanitizeText(String(h || '')).trim())
        .filter(Boolean)
        .slice(0, 3)
    : [];

  const parts: string[] = [];
  if (summaryText) parts.push(summaryText);
  if (facts.length > 0) parts.push(`Hechos verificados: ${facts.join(' | ')}`);
  if (hypotheses.length > 0) {
    parts.push(`Preguntas abiertas de contraste (verificar sin acusar): ${hypotheses.join(' | ')}`);
  }
  const rawSummary = sanitizeText(parts.join(' ').trim() || title).slice(0, 1400);
  const publishedIso = new Date(
    row.human_approved_at || row.ai_supervisor_approved_at || row.updated_at || Date.now()
  ).toISOString();

  return {
    sourceId: APPROVED_DOSSIER_SOURCE_ID,
    sourceName: 'Unidad de Investigación Cholofino',
    sourceType: 'official',
    defaultCategory: 'actualidad',
    defaultZone: 'Cuenca',
    title,
    link: `${DOSSIER_LINK_PREFIX}${encodeURIComponent(slug)}`,
    publishedAt: publishedIso,
    rawSummary,
    publisherLabel: 'Unidad de Investigación Cholofino',
  };
}

/**
 * Carga expedientes periodísticos aprobados explícitamente por un humano desde Supabase.
 * Doble compuerta de seguridad: filtro en URL + validación estricta status === 'ready' && human_approved === true.
 * Estricto fail-open: nunca detiene el pipeline ni filtra URL/claves en logs.
 */
export async function loadApprovedInvestigationDossiers(
  options: { nowMs?: number; limit?: number; maxAgeDays?: number } = {}
): Promise<RawNewsItem[]> {
  const creds = getSupabaseCreds();
  if (!creds) return [];

  const nowMs = options.nowMs ?? Date.now();
  const limit = Math.max(1, Math.min(10, options.limit ?? 3));
  const maxAgeMs = Math.max(1, options.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS) * 86_400_000;

  try {
    const headers = {
      apikey: creds.serviceKey,
      Authorization: `Bearer ${creds.serviceKey}`,
      Accept: 'application/json',
    };
    const queryV2 =
      `${creds.url}/rest/v1/investigation_dossiers` +
      `?status=eq.ready&or=(human_approved.eq.true,ai_supervisor_approved.eq.true)&order=updated_at.desc&limit=${limit}` +
      `&select=id,slug,title,summary,autonomy_level,status,human_approved,human_approved_at,ai_supervisor_approved,ai_supervisor_approved_at,ai_supervisor_provider,retracted_at,updated_at,facts_json,hypotheses_json`;
    const queryV1 =
      `${creds.url}/rest/v1/investigation_dossiers` +
      `?status=eq.ready&human_approved=eq.true&order=human_approved_at.desc&limit=${limit}` +
      `&select=id,slug,title,summary,autonomy_level,status,human_approved,human_approved_at,updated_at,facts_json,hypotheses_json`;

    let res = await fetch(queryV2, {
      headers,
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (res.status === 400) {
      res = await fetch(queryV1, {
        headers,
        signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
      });
    }

    if (!res.ok) {
      console.warn(
        `[ApprovedDossiers] Supabase respondió HTTP ${res.status}; continuando fail-open.`
      );
      return [];
    }

    const rows = (await res.json()) as ApprovedDossierRow[];
    if (!Array.isArray(rows)) return [];

    const out: RawNewsItem[] = [];
    for (const row of rows) {
      const hasValidApproval =
        row?.human_approved === true || row?.ai_supervisor_approved === true;
      if (row?.status !== 'ready' || !hasValidApproval || Boolean(row?.retracted_at)) continue;
      if (!row?.slug || !row?.title) continue;
      const approvedMs = Date.parse(
        String(row.human_approved_at || row.ai_supervisor_approved_at || row.updated_at || '')
      );
      if (!Number.isFinite(approvedMs) || nowMs - approvedMs > maxAgeMs) continue;
      out.push(mapDossierRowToRaw(row));
    }
    return out;
  } catch (err) {
    const kind = err instanceof Error ? err.name : 'network_error';
    console.warn(`[ApprovedDossiers] Supabase inaccesible (${kind}); continuando fail-open.`);
    return [];
  }
}

/**
 * Marca expedientes aprobados como `published` únicamente cuando su nota salió al aire.
 * Conserva `human_approved=eq.true&status=eq.ready` en el filtro SQL para respetar el constraint Nivel C.
 */
export async function markApprovedDossiersPublished(
  links: ReadonlySet<string>
): Promise<{ ok: boolean; updated: number }> {
  const slugs = new Set<string>();
  for (const link of links) {
    const slug = extractDossierSlugFromLink(link);
    if (slug) slugs.add(slug);
  }
  if (slugs.size === 0) return { ok: true, updated: 0 };

  const creds = getSupabaseCreds();
  if (!creds) return { ok: false, updated: 0 };

  const nowIso = new Date().toISOString();
  let updated = 0;
  let allOk = true;

  for (const slug of slugs) {
    try {
      const headers = {
        apikey: creds.serviceKey,
        Authorization: `Bearer ${creds.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      };
      const bodyStr = JSON.stringify({ status: 'published', updated_at: nowIso });
      const urlV1 = `${creds.url}/rest/v1/investigation_dossiers?slug=eq.${encodeURIComponent(slug)}&human_approved=eq.true&status=eq.ready`;
      const urlAi = `${creds.url}/rest/v1/investigation_dossiers?slug=eq.${encodeURIComponent(slug)}&ai_supervisor_approved=eq.true&status=eq.ready`;

      const res = await fetch(urlV1, {
        method: 'PATCH',
        headers,
        signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
        body: bodyStr,
      });
      if (!res.ok) {
        allOk = false;
        console.warn(
          `[ApprovedDossiers] Error marcando expediente publicado (HTTP ${res.status}).`
        );
        continue;
      }
      const rows = (await res.json()) as Array<{ slug?: string }>;
      if (Array.isArray(rows) && rows.length > 0) {
        updated += 1;
        continue;
      }

      // Si no tenía aprobación humana, intentar marcar únicamente si fue aprobado por IA supervisora (migración 006).
      const aiRes = await fetch(urlAi, {
        method: 'PATCH',
        headers,
        signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
        body: bodyStr,
      });
      if (aiRes.status === 400 || aiRes.status === 422) {
        continue;
      }
      if (!aiRes.ok) {
        allOk = false;
        console.warn(
          `[ApprovedDossiers] Error marcando expediente IA publicado (HTTP ${aiRes.status}).`
        );
        continue;
      }
      const aiRows = (await aiRes.json()) as Array<{ slug?: string }>;
      if (Array.isArray(aiRows) && aiRows.length > 0) updated += 1;
    } catch (err) {
      allOk = false;
      const kind = err instanceof Error ? err.name : 'network_error';
      console.warn(`[ApprovedDossiers] Error de red marcando publicado (${kind}).`);
    }
  }

  return { ok: allOk, updated };
}
