import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { ExternalJudgeGateOutcome } from './externalEditorialJudge.js';

export const EDITORIAL_QUALITY_MEMORY_PATH = 'data/editorial-quality-memory.json';
const MAX_MEMORY_RECORDS = 200;

export interface EditorialQualityRecord {
  recordedAt: string;
  slugHint: string;
  writerSlot: string | null;
  judgeSlot: string | null;
  judgeStatus: 'verified_cross_model' | 'external_unavailable';
  initialScore: number;
  finalScore: number;
  rewritten: boolean;
  publishable: boolean;
  finalVerdict: 'approve' | 'rewrite_required' | 'human_review_required';
  patternCodes: string[];
  quarantineReasons: string[];
}

export interface EditorialQualityMemorySummary {
  totalEvaluated: number;
  approvedFirstPass: number;
  rewrittenAndApproved: number;
  quarantined: number;
  externalUnavailableCount: number;
  avgInitialScore: number;
  avgFinalScore: number;
  topRecurringPatterns: Array<{ code: string; count: number }>;
}

export interface EditorialQualityMemoryFile {
  version: 1;
  updatedAt: string;
  summary: EditorialQualityMemorySummary;
  records: EditorialQualityRecord[];
}

const PATTERN_HINTS_ES: Record<string, string> = {
  intra_article_repetition:
    'Evita subtítulos ## o párrafos finales que repitan el titular o la entradilla; cada bloque debe aportar un dato nuevo o recortarse.',
  stale_recap_as_breaking:
    'Si el hecho ocurrió hace más de 10 días, NO uses verbos en presente como última hora; encuádralo como balance, contexto o transición.',
  generic_citizen_impact:
    'En citizenImpact pon solo acciones, plazos, rutas o trámites concretos de la fuente; si no hay dato práctico, déjalo vacío.',
  entity_spelling:
    'Verifica la ortografía exacta de autoridades y sectores de Cuenca/Azuay (por ejemplo: Marisol Peñaloza, Cristian Zamora, Sayausí, Gualaceo).',
  geography_error:
    'Verifica la provincia exacta de cada cantón antes de nombrarla (Azogues, Biblián, La Troncal, Déleg, El Tambo y Suscal pertenecen a Cañar; Santa Isabel, Gualaceo, Paute, Sígsig y Girón pertenecen a Azuay).',
  unsupported_claim:
    'No agregues cifras, fechas, cargos ni causas que no estén explícitamente en las fuentes crudas.',
  sensationalism:
    'Elimina adjetivos exagerados y atribuye siempre señalamientos o denuncias a la autoridad o fuente oficial correspondiente.',
};

function computeSummary(records: readonly EditorialQualityRecord[]): EditorialQualityMemorySummary {
  const totalEvaluated = records.length;
  let approvedFirstPass = 0;
  let rewrittenAndApproved = 0;
  let quarantined = 0;
  let externalUnavailableCount = 0;
  let sumInitial = 0;
  let sumFinal = 0;
  const patternCounts = new Map<string, number>();

  for (const r of records) {
    sumInitial += r.initialScore;
    sumFinal += r.finalScore;
    if (r.judgeStatus === 'external_unavailable') externalUnavailableCount += 1;
    if (!r.publishable) quarantined += 1;
    else if (r.rewritten) rewrittenAndApproved += 1;
    else approvedFirstPass += 1;

    for (const code of r.patternCodes) {
      patternCounts.set(code, (patternCounts.get(code) ?? 0) + 1);
    }
  }

  const topRecurringPatterns = [...patternCounts.entries()]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return {
    totalEvaluated,
    approvedFirstPass,
    rewrittenAndApproved,
    quarantined,
    externalUnavailableCount,
    avgInitialScore: totalEvaluated > 0 ? Number((sumInitial / totalEvaluated).toFixed(1)) : 0,
    avgFinalScore: totalEvaluated > 0 ? Number((sumFinal / totalEvaluated).toFixed(1)) : 0,
    topRecurringPatterns,
  };
}

export function loadEditorialQualityMemory(repoRoot: string): EditorialQualityMemoryFile {
  const filePath = resolve(repoRoot, EDITORIAL_QUALITY_MEMORY_PATH);
  if (!existsSync(filePath)) {
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      summary: computeSummary([]),
      records: [],
    };
  }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<EditorialQualityMemoryFile>;
    const records = Array.isArray(parsed.records) ? parsed.records : [];
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      summary: computeSummary(records),
      records,
    };
  } catch {
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      summary: computeSummary([]),
      records: [],
    };
  }
}

export function recordEditorialQualityEvaluation(
  repoRoot: string,
  slugHint: string,
  outcome: ExternalJudgeGateOutcome
): EditorialQualityMemoryFile {
  const current = loadEditorialQualityMemory(repoRoot);
  const passFinal = outcome.pass3 ?? outcome.pass2 ?? outcome.pass1;
  const allPatterns = Array.from(
    new Set([
      ...outcome.pass1.patternCodes,
      ...(outcome.pass2?.patternCodes ?? []),
      ...(outcome.pass3?.patternCodes ?? []),
    ])
  );

  const entry: EditorialQualityRecord = {
    recordedAt: new Date().toISOString(),
    slugHint: String(slugHint || '').slice(0, 120),
    writerSlot: outcome.pass1.writerSlot,
    judgeSlot: passFinal.judgeSlot ?? outcome.pass1.judgeSlot,
    judgeStatus: passFinal.judgeStatus,
    initialScore: outcome.pass1.externalScore,
    finalScore: passFinal.externalScore,
    rewritten: outcome.rewritten,
    publishable: outcome.publishable,
    finalVerdict: outcome.finalVerdict,
    patternCodes: allPatterns,
    quarantineReasons: outcome.quarantineReasons.slice(0, 6),
  };

  const nextRecords = [...current.records, entry].slice(-MAX_MEMORY_RECORDS);
  const updated: EditorialQualityMemoryFile = {
    version: 1,
    updatedAt: entry.recordedAt,
    summary: computeSummary(nextRecords),
    records: nextRecords,
  };

  const filePath = resolve(repoRoot, EDITORIAL_QUALITY_MEMORY_PATH);
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(updated, null, 2)}\n`, 'utf-8');
  renameSync(tmpPath, filePath);
  return updated;
}

/**
 * Devuelve recordatorios estilísticos breves basados en patrones recurrentes (>= minOccurrences).
 * Solo lectura: nunca modifica reglas legales ni compuertas de seguridad.
 */
export function getEditorialLearningHints(
  repoRoot: string,
  options: { minOccurrences?: number; maxHints?: number } = {}
): string[] {
  const minOccurrences = options.minOccurrences ?? 3;
  const maxHints = options.maxHints ?? 4;
  const memory = loadEditorialQualityMemory(repoRoot);
  const hints: string[] = [];

  for (const item of memory.summary.topRecurringPatterns) {
    if (item.count < minOccurrences) continue;
    const text = PATTERN_HINTS_ES[item.code];
    if (text) hints.push(text);
    if (hints.length >= maxHints) break;
  }

  return hints;
}
