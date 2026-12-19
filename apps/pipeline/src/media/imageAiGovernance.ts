import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface ImageAiVersionRecord {
  id: string;
  baseModel: string;
  weightsUrl?: string;
  sizeMb?: number;
  datasetCount: number;
  steps?: number;
  trainDuration?: string;
  status: 'archived_rejected' | 'experimental_superseded' | 'experimental_candidate' | 'approved_prod';
  humanReview: {
    approved: boolean;
    notes: string;
  };
  scores: {
    busAnatomy: number;
    riverAuthenticity: number;
    urbanRealism: number;
    overall: number;
  };
}

export interface ImageAiRegistry {
  schemaVersion: string;
  updatedAt: string;
  productionStatus: 'disconnected' | 'shadow' | 'enabled';
  productionGuardEnv: string;
  note: string;
  learningDistinction: {
    modelTraining: string[];
    promptEngineeringOnly: string[];
  };
  versions: ImageAiVersionRecord[];
  openGaps: string[];
  promotionCriteria: {
    minOverallScore: number;
    minBusAnatomyScore: number;
    minRiverAuthenticityScore: number;
    requiresExplicitHumanSignOff: boolean;
    requiresOptInEnvFlag: string;
  };
}

export interface PromotionGateResult {
  allowed: boolean;
  reasons: string[];
  candidateId?: string;
}

export function isCustomLoraEnabledInProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ENABLE_CUSTOM_LORA_PROD === 'true' && Boolean(env.CUSTOM_LORA_API_URL?.trim());
}

export function loadImageAiRegistry(repoRoot: string): ImageAiRegistry | null {
  const registryPath = resolve(repoRoot, 'data/image-ai-registry.json');
  if (!existsSync(registryPath)) return null;
  try {
    return JSON.parse(readFileSync(registryPath, 'utf-8')) as ImageAiRegistry;
  } catch {
    return null;
  }
}

export function evaluateImageAiPromotionGate(
  registry: ImageAiRegistry,
  candidateId: string
): PromotionGateResult {
  const candidate = registry.versions.find((v) => v.id === candidateId);
  if (!candidate) {
    return { allowed: false, reasons: [`Versión ${candidateId} no registrada en image-ai-registry.json.`] };
  }

  const reasons: string[] = [];
  const { promotionCriteria } = registry;
  if (candidate.status === 'archived_rejected') {
    reasons.push(`La versión ${candidateId} fue rechazada/archivada.`);
  }
  if (promotionCriteria.requiresExplicitHumanSignOff && !candidate.humanReview.approved) {
    reasons.push('Falta aprobación humana explícita en humanReview.approved.');
  }
  if (candidate.scores.overall < promotionCriteria.minOverallScore) {
    reasons.push(
      `Puntaje global ${candidate.scores.overall} inferior al mínimo ${promotionCriteria.minOverallScore}.`
    );
  }
  if (candidate.scores.busAnatomy < promotionCriteria.minBusAnatomyScore) {
    reasons.push(
      `Anatomía de bus ${candidate.scores.busAnatomy} inferior al mínimo ${promotionCriteria.minBusAnatomyScore}.`
    );
  }
  if (candidate.scores.riverAuthenticity < promotionCriteria.minRiverAuthenticityScore) {
    reasons.push(
      `Autenticidad de ríos ${candidate.scores.riverAuthenticity} inferior al mínimo ${promotionCriteria.minRiverAuthenticityScore}.`
    );
  }

  return {
    allowed: reasons.length === 0,
    reasons,
    candidateId,
  };
}
