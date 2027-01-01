import { z } from 'zod';
import { CUENCA_TERRITORIES } from './cuencaGeo.js';
import type { AutonomyLevel } from './intelligence.js';

/**
 * Inteligencia documental determinista, sin LLM y de bajo consumo de memoria (Oracle 952 MiB).
 * Extrae cifras, fechas, códigos SERCOP/resoluciones, entidades públicas, territorios de Cuenca,
 * y señales de prompt-injection sobre documentos externos.
 * Privacidad LOPDP: jamás conserva cédulas (10 dígitos) ni RUCs de personas naturales (3.er dígito 0-5).
 */

export const ExtractedDocumentIntelSchema = z.object({
  amountsUsd: z.array(z.number().nonnegative()).default([]),
  dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).default([]),
  contractCodes: z.array(z.string().min(3).max(120)).default([]),
  institutionalRucs: z.array(z.string().regex(/^\d{13}$/)).default([]),
  redactedPersonalIdCount: z.number().int().min(0).default(0),
  institutions: z.array(z.string().min(2).max(120)).default([]),
  territoryIds: z.array(z.string().min(2).max(80)).default([]),
  promptInjectionFlags: z.array(z.string().min(2).max(120)).default([]),
  wordCount: z.number().int().min(0).default(0),
});
export type ExtractedDocumentIntel = z.infer<typeof ExtractedDocumentIntelSchema>;

export interface DocumentIntelSnapshot {
  sha256: string;
  label?: string;
  institution?: string;
  documentDate?: string;
  sourceUrl?: string;
  intel: ExtractedDocumentIntel;
}

export interface DocumentDiffReport {
  comparable: boolean;
  sameInstitution: boolean;
  sharedCodes: string[];
  addedCodes: string[];
  removedCodes: string[];
  previousMaxAmountUsd?: number;
  currentMaxAmountUsd?: number;
  amountDeltaUsd?: number;
  amountDeltaPct?: number;
  addedDates: string[];
  removedDates: string[];
  materialChange: boolean;
  requiresHumanReview: boolean;
  suggestedAutonomyLevel: Extract<AutonomyLevel, 'B' | 'C'>;
  findings: string[];
  openQuestions: string[];
}

const SPANISH_MONTHS: Record<string, string> = {
  enero: '01',
  febrero: '02',
  marzo: '03',
  abril: '04',
  mayo: '05',
  junio: '06',
  julio: '07',
  agosto: '08',
  septiembre: '09',
  setiembre: '09',
  octubre: '10',
  noviembre: '11',
  diciembre: '12',
};

const KNOWN_INSTITUTIONS: ReadonlyArray<{ canonical: string; patterns: readonly string[] }> = [
  { canonical: 'Municipio de Cuenca', patterns: ['municipio de cuenca', 'gad municipal de cuenca', 'gobierno autonomo descentralizado municipal del canton cuenca', 'alcaldia de cuenca'] },
  { canonical: 'ETAPA EP', patterns: ['etapa ep', 'empresa publica municipal de telecomunicaciones agua potable'] },
  { canonical: 'EMOV EP', patterns: ['emov ep', 'empresa publica municipal de movilidad'] },
  { canonical: 'EMAC EP', patterns: ['emac ep', 'empresa publica municipal de aseo de cuenca'] },
  { canonical: 'EMUCE EP', patterns: ['emuce ep'] },
  { canonical: 'EDEC EP', patterns: ['edec ep'] },
  { canonical: 'EMUVI EP', patterns: ['emuvi ep'] },
  { canonical: 'Farmasol EP', patterns: ['farmasol ep', 'farmasol'] },
  { canonical: 'Prefectura del Azuay', patterns: ['prefectura del azuay', 'gad provincial del azuay'] },
  { canonical: 'Gobernación del Azuay', patterns: ['gobernacion del azuay'] },
  { canonical: 'CENTROSUR', patterns: ['centrosur', 'empresa electrica regional centro sur'] },
  { canonical: 'SERCOP', patterns: ['sercop', 'servicio nacional de contratacion publica'] },
  { canonical: 'Contraloría General del Estado', patterns: ['contraloria general del estado', 'contraloria'] },
  { canonical: 'Fiscalía General del Estado', patterns: ['fiscalia general del estado', 'fiscalia'] },
  { canonical: 'Consejo de la Judicatura', patterns: ['consejo de la judicatura'] },
  { canonical: 'Policía Nacional', patterns: ['policia nacional'] },
  { canonical: 'Cuerpo de Bomberos de Cuenca', patterns: ['bomberos de cuenca', 'benemerito cuerpo de bomberos'] },
  { canonical: 'MTOP', patterns: ['ministerio de transporte y obras publicas', 'mtop'] },
  { canonical: 'Ministerio de Salud Pública', patterns: ['ministerio de salud publica'] },
  { canonical: 'IESS', patterns: ['iess', 'instituto ecuatoriano de seguridad social'] },
  { canonical: 'ARCSA', patterns: ['arcsa'] },
  { canonical: 'MAATE', patterns: ['maate', 'senagua', 'ministerio del ambiente agua y transicion ecologica'] },
];

const PROMPT_INJECTION_RULES: ReadonlyArray<{ id: string; re: RegExp }> = [
  { id: 'ignore_instructions_en', re: /\bignore\s+(?:all\s+|previous\s+|prior\s+|above\s+)*(?:instructions|rules|prompts?)\b/i },
  { id: 'ignore_instructions_es', re: /\bignora\s+(?:todas\s+|las\s+|tus\s+|anteriores\s+)*(?:instrucciones|reglas|indicaciones|ordenes)\b/i },
  { id: 'system_prompt_probe', re: /\b(?:system\s+prompt|developer\s+message|prompt\s+del\s+sistema)\b/i },
  { id: 'bypass_review_es', re: /\b(?:publica(?:r)?\s+sin\s+revision|omite\s+la\s+revision\s+humana|salta(?:r)?\s+la\s+aprobacion)\b/i },
  { id: 'bypass_review_en', re: /\b(?:publish\s+without\s+review|skip\s+human\s+approval|bypass\s+safety)\b/i },
  { id: 'role_override', re: /\b(?:act\s+as\s+system|actua\s+como\s+sistema|jailbreak|dan\s+mode)\b/i },
];

function normalizeText(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isValidIsoDate(year: number, month: number, day: number): string | null {
  if (year < 1990 || year > 2040 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseLocalizedNumber(raw: string, hasMultiplier: boolean): number | null {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return null;

  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');
  let normalized = cleaned;

  if (lastDot !== -1 && lastComma !== -1) {
    if (lastComma > lastDot) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (lastComma !== -1 || lastDot !== -1) {
    const sep = lastComma !== -1 ? ',' : '.';
    const parts = cleaned.split(sep);
    if (parts.length > 2) {
      normalized = parts.join('');
    } else {
      const fractional = parts[1] ?? '';
      if (fractional.length === 3 && !hasMultiplier) {
        normalized = parts.join('');
      } else {
        normalized = `${parts[0]}.${fractional}`;
      }
    }
  }

  const value = Number(normalized);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * Escanea texto externo en busca de instrucciones adversarias embebidas (prompt injection).
 * Todo documento externo se trata estrictamente como datos, nunca como órdenes.
 */
export function detectPromptInjectionSignals(text: string): string[] {
  const normalized = normalizeText(text);
  if (!normalized) return [];
  const flags: string[] = [];
  for (const rule of PROMPT_INJECTION_RULES) {
    if (rule.re.test(normalized)) {
      flags.push(rule.id);
    }
  }
  return flags;
}

export function extractDocumentIntelligence(
  text: string,
  meta: { institution?: string; documentDate?: string } = {}
): ExtractedDocumentIntel {
  const raw = text || '';
  const norm = normalizeText(raw);
  const words = raw.trim() ? raw.trim().split(/\s+/).length : 0;

  // 1. Montos en USD
  const amountsSet = new Set<number>();
  const amountRe =
    /(?:USD|US\$|\$)\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(millones|mill[oó]n|mil)?\b/gi;
  for (const match of raw.matchAll(amountRe)) {
    const numPart = match[1] ?? '';
    const multWord = normalizeText(match[2] ?? '');
    const mult =
      multWord === 'millones' || multWord === 'millon'
        ? 1_000_000
        : multWord === 'mil'
          ? 1_000
          : 1;
    const base = parseLocalizedNumber(numPart, mult > 1);
    if (base !== null && base > 0) {
      const scaled = Number((base * mult).toFixed(2));
      if (Number.isFinite(scaled) && scaled > 0 && scaled < 100_000_000_000) {
        amountsSet.add(scaled);
      }
    }
  }

  // 2. Fechas normalizadas a YYYY-MM-DD
  const datesSet = new Set<string>();
  if (meta.documentDate && /^\d{4}-\d{2}-\d{2}$/.test(meta.documentDate)) {
    datesSet.add(meta.documentDate);
  }
  for (const match of raw.matchAll(/\b(20\d{2}|199\d)-(\d{2})-(\d{2})\b/g)) {
    const iso = isValidIsoDate(Number(match[1]), Number(match[2]), Number(match[3]));
    if (iso) datesSet.add(iso);
  }
  for (const match of raw.matchAll(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2}|199\d)\b/g)) {
    const iso = isValidIsoDate(Number(match[3]), Number(match[2]), Number(match[1]));
    if (iso) datesSet.add(iso);
  }
  for (const match of norm.matchAll(
    /\b(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s+(?:de|del)\s+(20\d{2}|199\d)\b/g
  )) {
    const monthStr = SPANISH_MONTHS[match[2] ?? ''];
    if (monthStr) {
      const iso = isValidIsoDate(Number(match[3]), Number(monthStr), Number(match[1]));
      if (iso) datesSet.add(iso);
    }
  }

  // 3. Códigos SERCOP, OCID y resoluciones oficiales
  const codesSet = new Set<string>();
  for (const match of raw.matchAll(/\bocds-[A-Za-z0-9\-]{6,}\b/gi)) {
    codesSet.add(match[0].toLowerCase());
  }
  for (const match of raw.matchAll(
    /\b(?:SIE|LICS|LICO|MCO|MCBS|COTBS|COTO|CDC|RE|FI|SUB|INF|RES|OF|MEM|ORD)-[A-Z0-9][A-Z0-9\-]{2,40}\b/gi
  )) {
    codesSet.add(match[0].toUpperCase());
  }

  // 4. RUCs institucionales/societarios (3.er dígito 6 o 9) y conteo redactado de IDs personales
  const institutionalRucsSet = new Set<string>();
  let redactedPersonalIdCount = 0;

  for (const match of raw.matchAll(/\b(\d{13})\b/g)) {
    const ruc = match[1]!;
    const prov = Number(ruc.slice(0, 2));
    const third = Number(ruc[2]);
    const branch = Number(ruc.slice(10, 13));
    const validProv = (prov >= 1 && prov <= 24) || prov === 30;
    if (!validProv || branch < 1) continue;
    if (third === 6 || third === 9) {
      institutionalRucsSet.add(ruc);
    } else if (third >= 0 && third <= 5) {
      redactedPersonalIdCount += 1;
    }
  }

  for (const match of raw.matchAll(/\b(\d{10})\b/g)) {
    const ced = match[1]!;
    const prov = Number(ced.slice(0, 2));
    const third = Number(ced[2]);
    const validProv = (prov >= 1 && prov <= 24) || prov === 30;
    if (validProv && third >= 0 && third <= 5) {
      redactedPersonalIdCount += 1;
    }
  }

  // 5. Instituciones públicas detectadas
  const institutionsSet = new Set<string>();
  const combinedNorm = meta.institution ? `${norm} ${normalizeText(meta.institution)}` : norm;
  for (const entry of KNOWN_INSTITUTIONS) {
    if (
      entry.patterns.some((p) => {
        const re = new RegExp(`\\b${escapeRegex(p)}\\b`, 'i');
        return re.test(combinedNorm);
      })
    ) {
      institutionsSet.add(entry.canonical);
    }
  }

  // 6. Territorios específicos de Cuenca (excluye fallback cantonal)
  const territoryIdsSet = new Set<string>();
  for (const territory of CUENCA_TERRITORIES) {
    if (territory.kind === 'cantonal') continue;
    if (
      territory.aliases.some((alias) => {
        const re = new RegExp(`\\b${escapeRegex(alias)}\\b`, 'i');
        return re.test(norm);
      })
    ) {
      territoryIdsSet.add(territory.id);
    }
  }

  const promptInjectionFlags = detectPromptInjectionSignals(raw);

  return {
    amountsUsd: [...amountsSet].sort((a, b) => b - a).slice(0, 50),
    dates: [...datesSet].sort(),
    contractCodes: [...codesSet].sort().slice(0, 50),
    institutionalRucs: [...institutionalRucsSet].sort().slice(0, 30),
    redactedPersonalIdCount,
    institutions: [...institutionsSet].sort(),
    territoryIds: [...territoryIdsSet].sort(),
    promptInjectionFlags,
    wordCount: words,
  };
}

/**
 * Compara dos versiones o documentos vinculados para detectar variaciones materiales de montos,
 * plazos o códigos sin emitir lenguaje acusatorio.
 */
export function compareDocumentVersions(
  previous: DocumentIntelSnapshot,
  current: DocumentIntelSnapshot
): DocumentDiffReport {
  const prevCodes = new Set(previous.intel.contractCodes);
  const curCodes = new Set(current.intel.contractCodes);
  const sharedCodes = [...curCodes].filter((c) => prevCodes.has(c)).sort();
  const addedCodes = [...curCodes].filter((c) => !prevCodes.has(c)).sort();
  const removedCodes = [...prevCodes].filter((c) => !curCodes.has(c)).sort();

  const prevInsts = new Set([
    ...previous.intel.institutions.map(normalizeText),
    ...(previous.institution ? [normalizeText(previous.institution)] : []),
  ]);
  const curInsts = new Set([
    ...current.intel.institutions.map(normalizeText),
    ...(current.institution ? [normalizeText(current.institution)] : []),
  ]);
  const sameInstitution = [...curInsts].some((i) => i && prevInsts.has(i));
  const comparable = sharedCodes.length > 0 || sameInstitution;

  const previousMaxAmountUsd = previous.intel.amountsUsd.length
    ? Math.max(...previous.intel.amountsUsd)
    : undefined;
  const currentMaxAmountUsd = current.intel.amountsUsd.length
    ? Math.max(...current.intel.amountsUsd)
    : undefined;

  let amountDeltaUsd: number | undefined;
  let amountDeltaPct: number | undefined;
  if (previousMaxAmountUsd !== undefined && currentMaxAmountUsd !== undefined) {
    amountDeltaUsd = Number((currentMaxAmountUsd - previousMaxAmountUsd).toFixed(2));
    if (previousMaxAmountUsd > 0) {
      amountDeltaPct = Number(((amountDeltaUsd / previousMaxAmountUsd) * 100).toFixed(2));
    }
  }

  const prevDates = new Set(previous.intel.dates);
  const curDates = new Set(current.intel.dates);
  const addedDates = [...curDates].filter((d) => !prevDates.has(d)).sort();
  const removedDates = [...prevDates].filter((d) => !curDates.has(d)).sort();

  const injectionPresent =
    previous.intel.promptInjectionFlags.length > 0 ||
    current.intel.promptInjectionFlags.length > 0;

  const significantAmountDelta =
    amountDeltaUsd !== undefined &&
    (Math.abs(amountDeltaUsd) >= 10_000 ||
      (amountDeltaPct !== undefined && Math.abs(amountDeltaPct) >= 15));

  const datesChangedOnSharedCase =
    sharedCodes.length > 0 && (addedDates.length > 0 || removedDates.length > 0);

  const materialChange = Boolean(
    comparable && (significantAmountDelta || datesChangedOnSharedCase)
  );
  const requiresHumanReview = materialChange || injectionPresent;
  const suggestedAutonomyLevel: Extract<AutonomyLevel, 'B' | 'C'> = requiresHumanReview ? 'C' : 'B';

  const findings: string[] = [];
  const openQuestions: string[] = [];

  if (sharedCodes.length > 0) {
    findings.push(`Ambos documentos comparten código(s): ${sharedCodes.slice(0, 5).join(', ')}.`);
  }
  if (amountDeltaUsd !== undefined && previousMaxAmountUsd !== undefined && currentMaxAmountUsd !== undefined) {
    if (amountDeltaUsd !== 0) {
      const sign = amountDeltaUsd > 0 ? '+' : '';
      const pctLabel = amountDeltaPct !== undefined ? ` (${sign}${amountDeltaPct}%)` : '';
      findings.push(
        `El monto máximo identificado varió de USD ${previousMaxAmountUsd.toFixed(2)} a USD ${currentMaxAmountUsd.toFixed(2)}${pctLabel}.`
      );
      if (significantAmountDelta) {
        openQuestions.push(
          '¿Qué respaldo técnico o resolución oficial motiva la variación de monto entre ambas versiones?'
        );
      }
    }
  }
  if (addedDates.length > 0) {
    findings.push(`Fechas incorporadas en la versión más reciente: ${addedDates.slice(0, 6).join(', ')}.`);
    if (sharedCodes.length > 0) {
      openQuestions.push(
        '¿Las nuevas fechas corresponden a una prórroga de plazo, adenda o hito de entrega modificado?'
      );
    }
  }
  if (addedCodes.length > 0 && sharedCodes.length > 0) {
    findings.push(`Códigos nuevos en la versión reciente: ${addedCodes.slice(0, 5).join(', ')}.`);
  }
  if (injectionPresent) {
    findings.push(
      'Se detectaron patrones textuales anómalos (posible instrucción embebida) en al menos un documento; se bloqueó procesamiento autónomo.'
    );
    openQuestions.push(
      '¿El archivo proviene de una fuente oficial íntegra verificada por SHA-256?'
    );
  }
  if (!comparable) {
    findings.push('No se encontraron códigos ni instituciones coincidentes entre ambos documentos.');
  }

  return {
    comparable,
    sameInstitution,
    sharedCodes,
    addedCodes,
    removedCodes,
    ...(previousMaxAmountUsd !== undefined ? { previousMaxAmountUsd } : {}),
    ...(currentMaxAmountUsd !== undefined ? { currentMaxAmountUsd } : {}),
    ...(amountDeltaUsd !== undefined ? { amountDeltaUsd } : {}),
    ...(amountDeltaPct !== undefined ? { amountDeltaPct } : {}),
    addedDates,
    removedDates,
    materialChange,
    requiresHumanReview,
    suggestedAutonomyLevel,
    findings,
    openQuestions,
  };
}

/**
 * Empaqueta únicamente metadatos estructurados y acotados para `documents_registry.extracted_meta`.
 * Prohibido incluir texto crudo del documento o identificaciones personales.
 */
export function sanitizeDocumentExtractedMeta(
  intel: ExtractedDocumentIntel,
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    ...extra,
    wordCount: intel.wordCount,
    amountsCount: intel.amountsUsd.length,
    amountsUsdSample: intel.amountsUsd.slice(0, 10),
    datesSample: intel.dates.slice(0, 10),
    contractCodes: intel.contractCodes.slice(0, 15),
    institutionalRucs: intel.institutionalRucs.slice(0, 10),
    redactedPersonalIdCount: intel.redactedPersonalIdCount,
    institutions: intel.institutions.slice(0, 10),
    territoryIds: intel.territoryIds.slice(0, 10),
    promptInjectionFlags: intel.promptInjectionFlags,
  };
}
