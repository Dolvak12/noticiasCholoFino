import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ContratoSchema, type Contrato } from './contratos.js';

/**
 * Núcleo compartido Cholofino 2027: contratos Zod, hash determinista de contratos
 * y compuerta dura de autonomía editorial (Niveles A / B / C).
 */
export const AutonomyLevelSchema = z.enum(['A', 'B', 'C']);
export type AutonomyLevel = z.infer<typeof AutonomyLevelSchema>;

export const CivicEntityTypeSchema = z.enum([
  'institution',
  'public_official',
  'supplier_org',
  'parish_or_sector',
  'public_work',
]);

export const CivicEntitySchema = z.object({
  slug: z.string().min(2).max(160),
  entityType: CivicEntityTypeSchema,
  displayName: z.string().min(2).max(200),
  rucOrCode: z.string().max(60).optional(),
  canton: z.string().min(2).max(80).default('Cuenca'),
  parishOrSector: z.string().max(100).optional(),
  lat: z.number().min(-3.12).max(-2.68).optional(),
  lng: z.number().min(-79.42).max(-78.75).optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});
export type CivicEntity = z.infer<typeof CivicEntitySchema>;

export const ContractHistorySnapshotSchema = ContratoSchema.extend({
  snapshotHash: z.string().min(16),
  capturedAt: z.string().optional(),
});
export type ContractHistorySnapshot = z.infer<typeof ContractHistorySnapshotSchema>;

export const DocumentRegistryEntrySchema = z.object({
  sha256: z.string().min(16),
  r2Key: z.string().max(300).optional(),
  sourceUrl: z.string().url().optional(),
  institution: z.string().max(200).optional(),
  documentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  engine: z.string().min(2).max(80).default('liteparse-ocria-nano'),
  status: z.enum(['ok', 'runtime_unavailable', 'parse_error', 'file_missing']),
  confidence: z.number().min(0).max(1),
  requiresHumanReview: z.boolean(),
  extractedMeta: z.record(z.string(), z.unknown()).default({}),
});
export type DocumentRegistryEntry = z.infer<typeof DocumentRegistryEntrySchema>;

export const DossierFactSchema = z.object({
  statement: z.string().min(5).max(800),
  sourceRef: z.string().min(2).max(300),
  verifiedAt: z.string().optional(),
});

export const DossierTimelineItemSchema = z.object({
  date: z.string().min(4).max(30),
  event: z.string().min(4).max(500),
  sourceRef: z.string().max(300).optional(),
});

export const InvestigationDossierSchema = z.object({
  slug: z.string().min(3).max(160),
  title: z.string().min(8).max(220),
  autonomyLevel: AutonomyLevelSchema.default('C'),
  status: z.enum(['open', 'review_required', 'ready', 'published', 'archived']).default('open'),
  humanApproved: z.boolean().default(false),
  humanApprovedAt: z.string().optional(),
  aiSupervisorApproved: z.boolean().optional(),
  aiSupervisorApprovedAt: z.string().optional(),
  aiSupervisorProvider: z.string().max(80).optional(),
  retractedAt: z.string().optional(),
  retractedReason: z.string().max(400).optional(),
  summary: z.string().max(1200).optional(),
  facts: z.array(DossierFactSchema).default([]),
  hypotheses: z.array(z.string().min(4).max(600)).default([]),
  timeline: z.array(DossierTimelineItemSchema).default([]),
});
export type InvestigationDossier = z.infer<typeof InvestigationDossierSchema>;

export const DossierLinkSchema = z.object({
  targetType: z.enum(['article', 'contract', 'document', 'citizen_report', 'promise', 'entity']),
  targetRef: z.string().min(1).max(240),
  relation: z.enum(['evidence', 'antecedent', 'contradiction', 'followup', 'subject']).default('evidence'),
  note: z.string().max(400).optional(),
});
export type DossierLink = z.infer<typeof DossierLinkSchema>;

export const PipelineTelemetrySchema = z.object({
  service: z.string().min(2).max(60),
  stage: z.string().min(2).max(80),
  status: z.enum(['ok', 'warn', 'error']),
  durationMs: z.number().int().min(0).optional(),
  metrics: z.record(z.string(), z.unknown()).default({}),
});
export type PipelineTelemetry = z.infer<typeof PipelineTelemetrySchema>;

export const ReelPerformancePointSchema = z.object({
  reelId: z.string().min(2).max(120),
  slug: z.string().max(180).optional(),
  category: z.string().max(80).optional(),
  durationSec: z.number().min(0).optional(),
  plays: z.number().int().min(0).default(0),
  replays: z.number().int().min(0).default(0),
  avgWatchSec: z.number().min(0).optional(),
  retention3sPct: z.number().min(0).max(100).optional(),
  retention10sPct: z.number().min(0).max(100).optional(),
  completionPct: z.number().min(0).max(100).optional(),
  brollRealRatio: z.number().min(0).max(1).optional(),
  snapshotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export type ReelPerformancePoint = z.infer<typeof ReelPerformancePointSchema>;

/**
 * Hash determinista sobre los campos relevantes de un contrato SERCOP.
 * Permite registrar adendas/cambios reales en public_contracts_history sin duplicar snapshots idénticos.
 */
export function computeContractSnapshotHash(contract: Contrato): string {
  const canonical = JSON.stringify({
    ocid: contract.ocid,
    codigo: contract.codigo,
    entidad: contract.entidad.trim(),
    objeto: contract.objeto.trim(),
    tipo: contract.tipo.trim(),
    modalidad: contract.modalidad,
    referencial: contract.referencial ?? null,
    adjudicado: Number(contract.adjudicado.toFixed(2)),
    fechaAdjudicacion: contract.fechaAdjudicacion,
    proveedor: contract.proveedor?.trim() ?? null,
    participantes: contract.participantes ?? null,
    firmado: contract.firmado ?? null,
    terminaPlazo: contract.terminaPlazo ?? null,
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 32);
}

/**
 * Compuerta dura en código para impedir publicación automática sin verificación ni revisión humana en Nivel C.
 */
export function canPublishDossierAutonomously(
  dossier: Pick<InvestigationDossier, 'autonomyLevel' | 'humanApproved' | 'facts' | 'hypotheses'>
): { allowed: boolean; reason: string } {
  if (dossier.facts.length === 0) {
    return { allowed: false, reason: 'no_verified_facts' };
  }
  if (dossier.autonomyLevel === 'C' && !dossier.humanApproved) {
    return { allowed: false, reason: 'nivel_c_requires_human_approval' };
  }
  if (dossier.autonomyLevel === 'B' && dossier.hypotheses.length > 0 && !dossier.humanApproved) {
    return { allowed: false, reason: 'nivel_b_open_hypotheses_need_review' };
  }
  return { allowed: true, reason: 'ok' };
}

export const SupervisorGateAuditSchema = z.object({
  approved: z.boolean(),
  crossModelVerified: z.boolean(),
  hasPrimaryOfficialSource: z.boolean(),
  containsNaturalPersonName: z.boolean(),
  containsAccusatoryLanguage: z.boolean(),
  provider: z.string().max(80).optional(),
  reasons: z.array(z.string().max(300)).default([]),
});
export type SupervisorGateAudit = z.infer<typeof SupervisorGateAuditSchema>;

/**
 * Compuerta dual para Opción 2 (migración 006): permite publicar un expediente con aprobación humana
 * explícita O con aprobación de IA supervisora cross-model blindada (sin personas naturales ni acusaciones).
 * Nunca sustituye ni falsifica `humanApproved`.
 */
export function canPublishWithSupervisorGate(
  dossier: Pick<
    InvestigationDossier,
    'autonomyLevel' | 'humanApproved' | 'facts' | 'hypotheses' | 'retractedAt'
  >,
  audit?: SupervisorGateAudit | null
): { allowed: boolean; mode: 'human' | 'ai_supervisor' | 'blocked'; reason: string } {
  if (dossier.retractedAt) {
    return { allowed: false, mode: 'blocked', reason: 'dossier_retracted' };
  }
  if (dossier.facts.length === 0) {
    return { allowed: false, mode: 'blocked', reason: 'no_verified_facts' };
  }
  if (dossier.humanApproved) {
    return { allowed: true, mode: 'human', reason: 'ok' };
  }
  if (dossier.autonomyLevel === 'A') {
    return { allowed: true, mode: 'human', reason: 'ok' };
  }
  if (!audit) {
    return { allowed: false, mode: 'blocked', reason: 'supervisor_audit_missing' };
  }
  if (audit.containsNaturalPersonName) {
    return { allowed: false, mode: 'blocked', reason: 'natural_person_detected' };
  }
  if (audit.containsAccusatoryLanguage) {
    return { allowed: false, mode: 'blocked', reason: 'accusatory_language_detected' };
  }
  if (!audit.hasPrimaryOfficialSource) {
    return { allowed: false, mode: 'blocked', reason: 'missing_primary_official_source' };
  }
  if (!audit.crossModelVerified) {
    return { allowed: false, mode: 'blocked', reason: 'cross_model_verification_required' };
  }
  if (!audit.approved) {
    return { allowed: false, mode: 'blocked', reason: 'supervisor_rejected' };
  }
  return { allowed: true, mode: 'ai_supervisor', reason: 'ok' };
}

export const DossierSourceItemSchema = z.object({
  label: z.string().min(2).max(240),
  url: z.string().max(400).optional(),
  kind: z.enum(['official', 'sercop', 'ocr_document', 'media', 'citizen_report']).default('official'),
});
export type DossierSourceItem = z.infer<typeof DossierSourceItemSchema>;

export const DossierContradictionSchema = z.object({
  topic: z.string().min(3).max(200),
  claimA: z.string().min(3).max(500),
  claimB: z.string().min(3).max(500),
  status: z.enum(['open', 'clarified']).default('open'),
});
export type DossierContradiction = z.infer<typeof DossierContradictionSchema>;

export const DossierPartyResponseSchema = z.object({
  party: z.string().min(2).max(200),
  status: z.enum(['pending', 'requested', 'received', 'declined']).default('pending'),
  requestedAt: z.string().max(40).optional(),
  respondedAt: z.string().max(40).optional(),
  summary: z.string().max(1200).default('Sin respuesta institucional registrada todavía.'),
});
export type DossierPartyResponse = z.infer<typeof DossierPartyResponseSchema>;

/**
 * Plantilla periodística de 10 secciones obligatorias (Pilar B — Cholofino Investigaciones).
 */
export const StructuredInvestigationReportSchema = z.object({
  slug: z.string().min(3).max(160),
  title: z.string().min(8).max(220),
  autonomyLevel: AutonomyLevelSchema.default('C'),
  humanApproved: z.boolean().default(false),
  centralQuestion: z.string().min(8).max(400),
  context: z.string().min(8).max(2000),
  hypotheses: z.array(z.string().min(4).max(600)).default([]),
  sources: z.array(DossierSourceItemSchema).default([]),
  documentaryEvidence: z.array(DossierFactSchema).default([]),
  timeline: z.array(DossierTimelineItemSchema).default([]),
  contradictions: z.array(DossierContradictionSchema).default([]),
  partyResponses: z.array(DossierPartyResponseSchema).default([]),
  pendingInfo: z.array(z.string().min(3).max(400)).default([]),
  conclusions: z.string().max(1500),
});
export type StructuredInvestigationReport = z.infer<typeof StructuredInvestigationReportSchema>;

export function buildStructuredInvestigationReport(
  dossier: InvestigationDossier,
  extra: Partial<StructuredInvestigationReport> = {}
): StructuredInvestigationReport {
  const uniqueSources = new Map<string, DossierSourceItem>();
  for (const s of extra.sources ?? []) {
    uniqueSources.set(s.label, s);
  }
  for (const f of dossier.facts) {
    if (f.sourceRef && !uniqueSources.has(f.sourceRef)) {
      const isHttp = /^https?:\/\//i.test(f.sourceRef);
      uniqueSources.set(f.sourceRef, {
        label: f.sourceRef.slice(0, 240),
        ...(isHttp ? { url: f.sourceRef } : {}),
        kind: /sercop|ocds|contract/i.test(f.sourceRef) ? 'sercop' : 'official',
      });
    }
  }

  const partyResponses: DossierPartyResponse[] =
    extra.partyResponses && extra.partyResponses.length > 0
      ? extra.partyResponses
      : [
          {
            party: 'Entidad o parte consultada',
            status: 'pending',
            summary: 'Sin respuesta institucional registrada todavía.',
          },
        ];

  const pendingInfo: string[] =
    extra.pendingInfo && extra.pendingInfo.length > 0
      ? extra.pendingInfo
      : [
          'Confirmar versión oficial actualizada de las entidades vinculadas antes de publicar conclusiones definitivas.',
        ];

  const conclusions =
    extra.conclusions ??
    (dossier.humanApproved
      ? `Expediente revisado y aprobado bajo compuerta Nivel C con ${dossier.facts.length} evidencia(s) documental(es).`
      : 'Borrador en verificación Nivel C: no se publican acusaciones ni conclusiones sin revisión humana y derecho de réplica.');

  return StructuredInvestigationReportSchema.parse({
    slug: dossier.slug,
    title: dossier.title,
    autonomyLevel: dossier.autonomyLevel,
    humanApproved: dossier.humanApproved,
    centralQuestion:
      extra.centralQuestion ?? `¿Qué respaldan los documentos oficiales y registros públicos sobre: ${dossier.title}?`,
    context:
      extra.context ??
      dossier.summary ??
      `Expediente documental abierto en Cuenca y Azuay con ${dossier.facts.length} hecho(s) registrado(s).`,
    hypotheses: extra.hypotheses ?? dossier.hypotheses,
    sources: [...uniqueSources.values()],
    documentaryEvidence: extra.documentaryEvidence ?? dossier.facts,
    timeline: extra.timeline ?? dossier.timeline,
    contradictions: extra.contradictions ?? [],
    partyResponses,
    pendingInfo,
    conclusions,
  });
}
