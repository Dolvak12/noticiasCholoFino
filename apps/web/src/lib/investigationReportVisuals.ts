/**
 * Utilidades puras para informes periodísticos de investigación estilo NYT y benchmarks reales de Cuenca.
 * Sin dependencias de Node ni librerías externas: corre igual en navegador (Astro/Vite) y en pruebas (tsx).
 */

export interface PublicContractSummary {
  ocid: string;
  codigo: string;
  entidad: string;
  objeto?: string;
  tipo?: string;
  modalidad: string;
  referencial?: number | null;
  adjudicado: number;
  fecha_adjudicacion?: string | null;
  proveedor?: string | null;
  participantes?: number | null;
  firmado?: string | null;
  termina_plazo?: string | null;
}

export interface CantonContractBenchmarks {
  totalContracts: number;
  totalAdjudicado: number | null;
  avgAdjudicado: number | null;
  medianAdjudicado: number | null;
  avgParticipantes: number | null;
  directaPct: number | null;
  avgDeltaVsReferencialPct: number | null;
}

export interface ContractComparisonBar {
  codigo: string;
  entidad: string;
  referencial: number | null;
  adjudicado: number;
  referencialBarPct: number | null;
  adjudicadoBarPct: number;
  deltaPct: number | null;
  cantonAvgBarPct: number | null;
  participantes: number | null;
}

export interface DeclaracionVsDocumentoPair {
  label: string;
  declaracionOHipotesis: string;
  evidenciaDocumental: string;
  sourceRef: string;
}

export interface DossierLike {
  slug?: string;
  title?: string;
  summary?: string | null;
  facts_json?: Array<{ statement?: unknown; sourceRef?: unknown; source?: unknown; verifiedAt?: unknown }>;
  hypotheses_json?: unknown[];
  timeline_json?: Array<{ date?: unknown; event?: unknown; sourceRef?: unknown }>;
}

function toFiniteNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function normalize(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOPWORDS = new Set([
  'para', 'como', 'sobre', 'entre', 'desde', 'hasta', 'donde', 'cuando', 'cuenca', 'azuay',
  'contrato', 'contratos', 'publico', 'publica', 'seguimiento', 'variacion', 'expediente',
  'sercop', 'segun', 'este', 'esta', 'estos', 'estas', 'ante', 'tras', 'unos', 'unas', 'todo',
  'toda', 'todos', 'todas', 'obra', 'obras', 'informe', 'datos', 'proyecto', 'canton', 'ciudad',
]);

/**
 * Calcula métricas reales del cantón Cuenca sobre `public_contracts_history`.
 * Si no hay contratos, devuelve `null` en cada métrica (cero cifras inventadas).
 */
export function computeCantonContractBenchmarks(
  contracts: ReadonlyArray<PublicContractSummary>
): CantonContractBenchmarks {
  const valid = contracts.filter((c) => {
    const adj = toFiniteNumber(c?.adjudicado);
    return adj !== null && adj > 0;
  });

  if (valid.length === 0) {
    return {
      totalContracts: 0,
      totalAdjudicado: null,
      avgAdjudicado: null,
      medianAdjudicado: null,
      avgParticipantes: null,
      directaPct: null,
      avgDeltaVsReferencialPct: null,
    };
  }

  const amounts = valid
    .map((c) => Number(c.adjudicado))
    .sort((a, b) => a - b);
  const totalAdjudicado = amounts.reduce((acc, n) => acc + n, 0);
  const mid = Math.floor(amounts.length / 2);
  const medianAdjudicado =
    amounts.length % 2 === 0
      ? (amounts[mid - 1]! + amounts[mid]!) / 2
      : amounts[mid]!;

  const partValues = valid
    .map((c) => toFiniteNumber(c.participantes))
    .filter((n): n is number => n !== null && n >= 1);
  const avgParticipantes =
    partValues.length > 0
      ? round2(partValues.reduce((a, b) => a + b, 0) / partValues.length)
      : null;

  const directaCount = valid.filter((c) => normalize(c.modalidad) === 'directa').length;
  const directaPct = round1((directaCount / valid.length) * 100);

  const deltas: number[] = [];
  for (const c of valid) {
    const ref = toFiniteNumber(c.referencial);
    const adj = Number(c.adjudicado);
    if (ref !== null && ref > 0) {
      deltas.push(((adj - ref) / ref) * 100);
    }
  }
  const avgDeltaVsReferencialPct =
    deltas.length > 0
      ? round1(deltas.reduce((a, b) => a + b, 0) / deltas.length)
      : null;

  return {
    totalContracts: valid.length,
    totalAdjudicado: round2(totalAdjudicado),
    avgAdjudicado: round2(totalAdjudicado / valid.length),
    medianAdjudicado: round2(medianAdjudicado),
    avgParticipantes,
    directaPct,
    avgDeltaVsReferencialPct,
  };
}

/**
 * Empareja contratos públicos con un expediente según OCID, código exacto, entidad o términos clave.
 */
export function matchDossierContracts(
  dossier: DossierLike,
  contracts: ReadonlyArray<PublicContractSummary>,
  limit = 6
): PublicContractSummary[] {
  if (!Array.isArray(contracts) || contracts.length === 0) return [];

  const factsText = Array.isArray(dossier.facts_json)
    ? dossier.facts_json
        .map((f) => `${String(f?.statement || '')} ${String(f?.sourceRef || f?.source || '')}`)
        .join(' ')
    : '';
  const haystack = normalize(`${dossier.title || ''} ${dossier.summary || ''} ${factsText}`);
  const tokens = new Set(
    haystack
      .split(' ')
      .filter((t) => t.length >= 5 && !STOPWORDS.has(t))
  );

  const scored: Array<{ contract: PublicContractSummary; score: number }> = [];
  const seenOcid = new Set<string>();

  for (const c of contracts) {
    if (!c || !c.ocid || seenOcid.has(c.ocid)) continue;
    let score = 0;
    const ocidNorm = normalize(c.ocid);
    const codeNorm = normalize(c.codigo);
    const entNorm = normalize(c.entidad);
    const objNorm = normalize(c.objeto || '');

    if (ocidNorm && haystack.includes(ocidNorm)) score += 100;
    if (codeNorm && codeNorm.length >= 5 && haystack.includes(codeNorm)) score += 80;
    if (entNorm) {
      const entWords = entNorm.split(' ').filter((w) => w.length >= 4 && !STOPWORDS.has(w));
      const matchedEnt = entWords.filter((w) => haystack.includes(w));
      if (matchedEnt.length >= 2 || (entWords.length === 1 && matchedEnt.length === 1)) {
        score += 20;
      }
    }
    if (objNorm && tokens.size > 0) {
      let overlap = 0;
      for (const tok of tokens) {
        if (objNorm.includes(tok)) overlap += 1;
      }
      if (overlap >= 2) score += overlap * 5;
    }

    if (score >= 20) {
      seenOcid.add(c.ocid);
      scored.push({ contract: c, score });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || Number(b.contract.adjudicado) - Number(a.contract.adjudicado))
    .slice(0, Math.max(1, limit))
    .map((x) => x.contract);
}

/**
 * Construye barras comparativas normalizadas (0–100) entre monto referencial, adjudicado y promedio cantonal.
 */
export function buildContractComparisonBars(
  matchedContracts: ReadonlyArray<PublicContractSummary>,
  benchmarks: CantonContractBenchmarks
): ContractComparisonBar[] {
  const valid = matchedContracts.filter((c) => (toFiniteNumber(c.adjudicado) ?? 0) > 0);
  if (valid.length === 0) return [];

  let maxVal = 0;
  for (const c of valid) {
    maxVal = Math.max(maxVal, Number(c.adjudicado), toFiniteNumber(c.referencial) ?? 0);
  }
  if (benchmarks.avgAdjudicado !== null && benchmarks.avgAdjudicado > 0) {
    maxVal = Math.max(maxVal, benchmarks.avgAdjudicado);
  }
  if (maxVal <= 0) return [];

  const cantonAvgBarPct =
    benchmarks.avgAdjudicado !== null && benchmarks.avgAdjudicado > 0
      ? round1(Math.min(100, (benchmarks.avgAdjudicado / maxVal) * 100))
      : null;

  return valid.map((c) => {
    const adj = Number(c.adjudicado);
    const ref = toFiniteNumber(c.referencial);
    const hasRef = ref !== null && ref > 0;
    const deltaPct = hasRef ? round1(((adj - ref!) / ref!) * 100) : null;
    return {
      codigo: c.codigo,
      entidad: c.entidad,
      referencial: hasRef ? round2(ref!) : null,
      adjudicado: round2(adj),
      referencialBarPct: hasRef ? round1(Math.min(100, (ref! / maxVal) * 100)) : null,
      adjudicadoBarPct: round1(Math.min(100, (adj / maxVal) * 100)),
      deltaPct,
      cantonAvgBarPct,
      participantes: toFiniteNumber(c.participantes),
    };
  });
}

/**
 * Empareja hipótesis o declaraciones abiertas con evidencia documental registrada (sin inventar contradicciones).
 */
export function extractDeclaracionVsDocumentoPairs(
  dossier: DossierLike
): DeclaracionVsDocumentoPair[] {
  const hypotheses = Array.isArray(dossier.hypotheses_json)
    ? dossier.hypotheses_json.map((h) => String(h || '').trim()).filter(Boolean)
    : [];
  const facts = Array.isArray(dossier.facts_json)
    ? dossier.facts_json
        .map((f) => ({
          statement: String(f?.statement || '').trim(),
          sourceRef: String(f?.sourceRef || f?.source || 'Archivo documental').trim(),
        }))
        .filter((f) => f.statement.length > 0)
    : [];

  const count = Math.min(4, Math.max(0, Math.min(hypotheses.length, facts.length)));
  const out: DeclaracionVsDocumentoPair[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push({
      label: `Cruce documental #${i + 1}`,
      declaracionOHipotesis: hypotheses[i]!,
      evidenciaDocumental: facts[i]!.statement,
      sourceRef: facts[i]!.sourceRef,
    });
  }
  return out;
}

export function estimateEditorialReadMinutes(dossier: DossierLike): number {
  const textParts = [
    String(dossier.title || ''),
    String(dossier.summary || ''),
    ...(Array.isArray(dossier.facts_json) ? dossier.facts_json.map((f) => String(f?.statement || '')) : []),
    ...(Array.isArray(dossier.hypotheses_json) ? dossier.hypotheses_json.map((h) => String(h || '')) : []),
    ...(Array.isArray(dossier.timeline_json) ? dossier.timeline_json.map((t) => String(t?.event || '')) : []),
  ];
  const words = textParts.join(' ').trim().split(/\s+/).filter(Boolean).length;
  return Math.max(2, Math.ceil(words / 200));
}

export const CUENCA_PARISH_TERMS: ReadonlyArray<{ name: string; pattern: string }> = [
  { name: 'Baños', pattern: 'banos' },
  { name: 'Sayausí', pattern: 'sayausi' },
  { name: 'Ricaurte', pattern: 'ricaurte' },
  { name: 'Turi', pattern: 'turi' },
  { name: 'El Valle', pattern: 'el valle' },
  { name: 'Sinincay', pattern: 'sinincay' },
  { name: 'Molleturo', pattern: 'molleturo' },
  { name: 'Nulti', pattern: 'nulti' },
  { name: 'Tarqui', pattern: 'tarqui' },
  { name: 'San Joaquín', pattern: 'san joaquin' },
  { name: 'Cumbe', pattern: 'cumbe' },
  { name: 'Chiquintad', pattern: 'chiquintad' },
  { name: 'Paccha', pattern: 'paccha' },
  { name: 'Llacao', pattern: 'llacao' },
  { name: 'Sidcay', pattern: 'sidcay' },
  { name: 'Checa', pattern: 'checa' },
  { name: 'Chaucha', pattern: 'chaucha' },
  { name: 'Quingeo', pattern: 'quingeo' },
  { name: 'Santa Ana', pattern: 'santa ana' },
  { name: 'Octavio Cordero', pattern: 'octavio cordero' },
  { name: 'Victoria del Portete', pattern: 'victoria del portete' },
  { name: 'Centro Histórico', pattern: 'centro historico' },
];

export function detectMentionedCuencaParishes(dossier: DossierLike): string[] {
  const hay = normalize(
    [
      dossier.title || '',
      dossier.summary || '',
      ...(Array.isArray(dossier.facts_json) ? dossier.facts_json.map((f) => String(f?.statement || '')) : []),
      ...(Array.isArray(dossier.timeline_json) ? dossier.timeline_json.map((t) => String(t?.event || '')) : []),
    ].join(' ')
  );
  const found: string[] = [];
  for (const p of CUENCA_PARISH_TERMS) {
    if (new RegExp(`\\b${p.pattern}\\b`, 'i').test(hay)) {
      found.push(p.name);
    }
  }
  return found.slice(0, 6);
}
