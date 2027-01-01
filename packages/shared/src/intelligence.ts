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
