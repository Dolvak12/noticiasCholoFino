import {
  canPublishDossierAutonomously,
  computeContractSnapshotHash,
  ContratoSchema,
  DossierLinkSchema,
  InvestigationDossierSchema,
  type CivicEntity,
  type Contrato,
  type DossierLink,
  type InvestigationDossier,
  type PipelineTelemetry,
} from '@cholofino/shared';
import type { OcrExtractionResult } from '../ingest/ocrDocumentParser.js';
import type { ReelInsightRecord } from '../publish/videoInsights.js';

const SUPABASE_TIMEOUT_MS = 6000;
let warnedMissingEnv = false;

export interface IntelligenceDbWriteResult {
  ok: boolean;
  count?: number;
  skipped?: boolean;
  reason?: string;
}

export function resetIntelligenceDbWarningsForTest(): void {
  warnedMissingEnv = false;
}

function getSupabaseCredentials(): { url: string; serviceKey: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || '')
    .trim()
    .replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) {
    if (!warnedMissingEnv) {
      warnedMissingEnv = true;
      console.warn(
        '[intelligenceDb] SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY ausentes; escritura de inteligencia omitida (fail-open).'
      );
    }
    return null;
  }
  return { url, serviceKey };
}

async function postRest(
  pathWithQuery: string,
  body: unknown,
  prefer: string
): Promise<IntelligenceDbWriteResult> {
  const creds = getSupabaseCredentials();
  if (!creds) {
    return { ok: false, skipped: true, reason: 'supabase_env_missing' };
  }

  try {
    const res = await fetch(`${creds.url}${pathWithQuery}`, {
      method: 'POST',
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
      headers: {
        apikey: creds.serviceKey,
        Authorization: `Bearer ${creds.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: prefer,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      console.warn(`[intelligenceDb] Supabase respondió HTTP ${res.status} en ${pathWithQuery.split('?')[0]}.`);
      return { ok: false, reason: `http_${res.status}` };
    }
    const count = Array.isArray(body) ? body.length : 1;
    return { ok: true, count };
  } catch (err) {
    const kind = err instanceof Error ? err.name : 'network_error';
    console.warn(`[intelligenceDb] Error de red (${kind}) en ${pathWithQuery.split('?')[0]}.`);
    return { ok: false, reason: kind };
  }
}

export async function recordContractSnapshots(
  contracts: readonly Contrato[]
): Promise<IntelligenceDbWriteResult> {
  if (contracts.length === 0) {
    return { ok: true, count: 0, skipped: true, reason: 'empty_batch' };
  }
  const rows = contracts.map((c) => ({
    ocid: c.ocid,
    codigo: c.codigo,
    entidad: c.entidad,
    objeto: c.objeto,
    canton: c.canton,
    tipo: c.tipo,
    modalidad: c.modalidad,
    referencial: c.referencial ?? null,
    adjudicado: c.adjudicado,
    fecha_adjudicacion: c.fechaAdjudicacion,
    proveedor: c.proveedor ?? null,
    participantes: c.participantes ?? null,
    firmado: c.firmado ?? null,
    termina_plazo: c.terminaPlazo ?? null,
    snapshot_hash: computeContractSnapshotHash(c),
  }));
  return postRest(
    '/rest/v1/public_contracts_history?on_conflict=ocid,snapshot_hash',
    rows,
    'resolution=ignore-duplicates,return=minimal'
  );
}

/**
 * Registra únicamente metadatos y hash SHA-256 de OCRia-nano en Supabase.
 * Nunca envía markdownText crudo ni contenido sensible del documento.
 */
export async function recordDocumentRegistryEntry(
  ocrResult: OcrExtractionResult,
  options: { r2Key?: string; extractedMeta?: Record<string, unknown> } = {}
): Promise<IntelligenceDbWriteResult> {
  if (!ocrResult.sha256) {
    return { ok: false, skipped: true, reason: 'missing_sha256' };
  }
  const row = {
    sha256: ocrResult.sha256,
    r2_key: options.r2Key ?? null,
    source_url: ocrResult.metadata.sourceUrl ?? null,
    institution: ocrResult.metadata.institution ?? null,
    document_date: ocrResult.metadata.documentDate ?? null,
    engine: ocrResult.engine,
    status: ocrResult.status,
    confidence: ocrResult.confidenceEstimate,
    requires_human_review: ocrResult.requiresHumanReview,
    extracted_meta: options.extractedMeta ?? {
      modelId: ocrResult.modelId,
      isDuplicate: ocrResult.isDuplicate,
      warningsCount: ocrResult.warnings.length,
    },
  };
  return postRest(
    '/rest/v1/documents_registry?on_conflict=sha256',
    [row],
    'resolution=merge-duplicates,return=minimal'
  );
}

export async function recordReelPerformanceBatch(
  reels: readonly ReelInsightRecord[],
  snapshotDate: string
): Promise<IntelligenceDbWriteResult> {
  if (reels.length === 0) {
    return { ok: true, count: 0, skipped: true, reason: 'empty_batch' };
  }
  const rows = reels.map((r) => ({
    reel_id: r.reelId,
    slug: r.slug ?? null,
    category: r.categoryLabel ?? null,
    duration_sec: r.durationSec ?? null,
    plays: r.totalPlays ?? r.viewsField ?? 0,
    replays: r.replays ?? 0,
    avg_watch_sec: r.avgWatchSec ?? null,
    retention_3s_pct: r.retention?.retentionAt3sPct ?? null,
    retention_10s_pct: r.retention?.retentionAt10sPct ?? null,
    completion_pct: r.completionRatePct ?? null,
    broll_real_ratio: typeof r.brollRealRatio === 'number' ? r.brollRealRatio : null,
    snapshot_date: snapshotDate,
  }));
  return postRest(
    '/rest/v1/reel_performance_history?on_conflict=reel_id,snapshot_date',
    rows,
    'resolution=merge-duplicates,return=minimal'
  );
}

export async function recordPipelineTelemetry(
  event: PipelineTelemetry
): Promise<IntelligenceDbWriteResult> {
  return postRest(
    '/rest/v1/pipeline_telemetry',
    [
      {
        service: event.service,
        stage: event.stage,
        status: event.status,
        duration_ms: event.durationMs ?? null,
        metrics: event.metrics ?? {},
      },
    ],
    'return=minimal'
  );
}

/**
 * Persiste un expediente periodístico aplicando la compuerta dura de Nivel C antes de tocar la red.
 */
export async function upsertInvestigationDossier(
  input: InvestigationDossier
): Promise<IntelligenceDbWriteResult> {
  const parsed = InvestigationDossierSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, skipped: true, reason: 'invalid_dossier_schema' };
  }
  const dossier = parsed.data;
  if (dossier.status === 'published') {
    const gate = canPublishDossierAutonomously(dossier);
    if (!gate.allowed) {
      return { ok: false, skipped: true, reason: gate.reason };
    }
  }
  return postRest(
    '/rest/v1/investigation_dossiers?on_conflict=slug',
    [
      {
        slug: dossier.slug,
        title: dossier.title,
        autonomy_level: dossier.autonomyLevel,
        status: dossier.status,
        human_approved: dossier.humanApproved,
        human_approved_at: dossier.humanApprovedAt ?? null,
        summary: dossier.summary ?? null,
        facts_json: dossier.facts,
        hypotheses_json: dossier.hypotheses,
        timeline_json: dossier.timeline,
        updated_at: new Date().toISOString(),
      },
    ],
    'resolution=merge-duplicates,return=minimal'
  );
}

/**
 * Persiste un expediente periodístico y devuelve su UUID para encadenar `dossier_links`.
 * Aplica la compuerta dura de Nivel C antes de tocar la red.
 */
export async function upsertInvestigationDossierWithLinks(
  input: InvestigationDossier,
  links: readonly DossierLink[]
): Promise<IntelligenceDbWriteResult & { dossierId?: string; linkedCount?: number }> {
  const parsed = InvestigationDossierSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, skipped: true, reason: 'invalid_dossier_schema' };
  }
  const dossier = parsed.data;
  if (dossier.status === 'published') {
    const gate = canPublishDossierAutonomously(dossier);
    if (!gate.allowed) {
      return { ok: false, skipped: true, reason: gate.reason };
    }
  }

  const validLinks: DossierLink[] = [];
  for (const link of links) {
    const lp = DossierLinkSchema.safeParse(link);
    if (lp.success) validLinks.push(lp.data);
  }

  const creds = getSupabaseCredentials();
  if (!creds) {
    return { ok: false, skipped: true, reason: 'supabase_env_missing' };
  }

  try {
    const res = await fetch(
      `${creds.url}/rest/v1/investigation_dossiers?on_conflict=slug&select=id,slug`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
        headers: {
          apikey: creds.serviceKey,
          Authorization: `Bearer ${creds.serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=representation',
        },
        body: JSON.stringify([
          {
            slug: dossier.slug,
            title: dossier.title,
            autonomy_level: dossier.autonomyLevel,
            status: dossier.status,
            human_approved: dossier.humanApproved,
            human_approved_at: dossier.humanApprovedAt ?? null,
            summary: dossier.summary ?? null,
            facts_json: dossier.facts,
            hypotheses_json: dossier.hypotheses,
            timeline_json: dossier.timeline,
            updated_at: new Date().toISOString(),
          },
        ]),
      }
    );

    if (!res.ok) {
      console.warn(
        `[intelligenceDb] Supabase respondió HTTP ${res.status} en /rest/v1/investigation_dossiers.`
      );
      return { ok: false, reason: `http_${res.status}` };
    }

    const rows = (await res.json()) as Array<{ id?: unknown }>;
    const dossierId = typeof rows?.[0]?.id === 'string' ? rows[0].id : undefined;
    if (!dossierId || validLinks.length === 0) {
      return { ok: true, count: 1, ...(dossierId ? { dossierId } : {}), linkedCount: 0 };
    }

    const linkRes = await linkDossierItems(dossierId, validLinks);
    return {
      ok: linkRes.ok,
      count: 1,
      dossierId,
      linkedCount: linkRes.ok ? (linkRes.count ?? validLinks.length) : 0,
      ...(linkRes.ok ? {} : { reason: linkRes.reason }),
    };
  } catch (err) {
    const kind = err instanceof Error ? err.name : 'network_error';
    console.warn(`[intelligenceDb] Error de red (${kind}) en /rest/v1/investigation_dossiers.`);
    return { ok: false, reason: kind };
  }
}

/**
 * Registra o actualiza entidades cívicas y territoriales deduplicando por slug.
 */
export async function upsertCivicEntities(
  entities: readonly CivicEntity[]
): Promise<IntelligenceDbWriteResult> {
  if (entities.length === 0) {
    return { ok: true, count: 0, skipped: true, reason: 'empty_batch' };
  }
  const bySlug = new Map<string, CivicEntity>();
  for (const entity of entities) {
    bySlug.set(entity.slug, entity);
  }
  const rows = [...bySlug.values()].map((e) => ({
    slug: e.slug,
    entity_type: e.entityType,
    display_name: e.displayName,
    ruc_or_code: e.rucOrCode ?? null,
    canton: e.canton,
    parish_or_sector: e.parishOrSector ?? null,
    lat: e.lat ?? null,
    lng: e.lng ?? null,
    metadata: e.metadata ?? {},
    updated_at: new Date().toISOString(),
  }));
  return postRest(
    '/rest/v1/civic_entities?on_conflict=slug',
    rows,
    'resolution=merge-duplicates,return=minimal'
  );
}

/**
 * Crea vínculos cruzados idempotentes entre un expediente y artículos, contratos, documentos, denuncias o entidades.
 */
export async function linkDossierItems(
  dossierId: string,
  links: readonly DossierLink[]
): Promise<IntelligenceDbWriteResult> {
  if (!dossierId || links.length === 0) {
    return { ok: true, count: 0, skipped: true, reason: 'empty_batch' };
  }
  const rows = links.map((l) => ({
    dossier_id: dossierId,
    target_type: l.targetType,
    target_ref: l.targetRef,
    relation: l.relation,
    note: l.note ?? null,
  }));
  return postRest(
    '/rest/v1/dossier_links?on_conflict=dossier_id,target_type,target_ref',
    rows,
    'resolution=ignore-duplicates,return=minimal'
  );
}

/**
 * Lee el último snapshot conocido por OCID desde Supabase en modo fail-open.
 */
export async function fetchLatestContractsFromDb(limit = 200): Promise<Contrato[]> {
  const creds = getSupabaseCredentials();
  if (!creds) return [];
  const clamped = Math.max(1, Math.min(500, limit));
  const query =
    `/rest/v1/public_contracts_history?select=ocid,codigo,entidad,objeto,canton,tipo,modalidad,referencial,adjudicado,fecha_adjudicacion,proveedor,participantes,firmado,termina_plazo,captured_at&order=captured_at.desc&limit=${clamped}`;
  try {
    const res = await fetch(`${creds.url}${query}`, {
      method: 'GET',
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
      headers: {
        apikey: creds.serviceKey,
        Authorization: `Bearer ${creds.serviceKey}`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      console.warn(`[intelligenceDb] Supabase GET respondió HTTP ${res.status} en public_contracts_history.`);
      return [];
    }
    const raw = await res.json();
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: Contrato[] = [];
    for (const row of raw as Array<Record<string, unknown>>) {
      const ocid = String(row.ocid || '');
      if (!ocid || seen.has(ocid)) continue;
      seen.add(ocid);
      const parsed = ContratoSchema.safeParse({
        ocid,
        codigo: row.codigo,
        objeto: row.objeto,
        entidad: row.entidad,
        canton: row.canton ?? 'Cuenca',
        tipo: row.tipo,
        modalidad: row.modalidad,
        ...(row.referencial != null ? { referencial: Number(row.referencial) } : {}),
        adjudicado: Number(row.adjudicado),
        fechaAdjudicacion: row.fecha_adjudicacion,
        ...(row.proveedor ? { proveedor: String(row.proveedor) } : {}),
        ...(row.participantes != null ? { participantes: Number(row.participantes) } : {}),
        ...(row.firmado ? { firmado: String(row.firmado) } : {}),
        ...(row.termina_plazo ? { terminaPlazo: String(row.termina_plazo) } : {}),
      });
      if (parsed.success) out.push(parsed.data);
    }
    return out;
  } catch (err) {
    const kind = err instanceof Error ? err.name : 'network_error';
    console.warn(`[intelligenceDb] Error de red (${kind}) leyendo public_contracts_history.`);
    return [];
  }
}
