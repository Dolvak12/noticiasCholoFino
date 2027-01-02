import type { RewrittenArticle } from '../ai/paraphraser.js';
import {
  ExternalJudgeUnavailableError,
  type LLMProvider,
  type LLMProviderSlotId,
} from '../ai/provider.js';
import { raices } from './redaccion.js';

export type ExternalJudgeVerdict = 'approve' | 'rewrite_required' | 'human_review_required';
export type ExternalJudgeStatus = 'verified_cross_model' | 'external_unavailable';

export interface ArticleForJudge {
  title: string;
  summary: string;
  keyPoints?: string[];
  bodyParagraphs: string[];
  sections?: Array<{ heading: string; paragraphs: string[] }>;
  factBox?: Array<{ label: string; value: string }>;
  citizenImpact?: string;
}

export interface RepetitionFinding {
  code: 'intra_article_repetition' | 'generic_citizen_impact';
  section?: string;
  novelRatio?: number;
  message: string;
}

export interface StaleRecapFinding {
  isStale: boolean;
  newestEventDate?: string;
  daysOld?: number;
  reason?: string;
}

export interface EntitySpellingFinding {
  wrong: string;
  expected: string;
  message: string;
}

export interface ExternalJudgeEvaluation {
  verdict: ExternalJudgeVerdict;
  judgeStatus: ExternalJudgeStatus;
  externalVerified: boolean;
  externalScore: number;
  writerSlot: LLMProviderSlotId | null;
  judgeSlot: LLMProviderSlotId | null;
  judgeLabel: string | null;
  unsupportedClaims: string[];
  staleRecapAsBreaking: boolean;
  repetitionIssues: string[];
  entitySpellingIssues: string[];
  sensationalismIssues: string[];
  concreteFixInstructions: string[];
  patternCodes: string[];
}

export interface ExternalJudgeGateOutcome {
  publishable: boolean;
  article: RewrittenArticle;
  rewritten: boolean;
  pass1: ExternalJudgeEvaluation;
  pass2: ExternalJudgeEvaluation | null;
  finalVerdict: ExternalJudgeVerdict;
  quarantineReasons: string[];
}

const SPANISH_MONTHS: Record<string, number> = {
  enero: 0,
  febrero: 1,
  marzo: 2,
  abril: 3,
  mayo: 4,
  junio: 5,
  julio: 6,
  agosto: 7,
  septiembre: 8,
  setiembre: 8,
  octubre: 9,
  noviembre: 10,
  diciembre: 11,
};

const PRESENT_BREAKING_VERB_RE =
  /\b(gana|vence|aprueba|fija|dicta|inaugura|confirma|anuncia|declara|registra|prohibe|prohíbe|ordena|suspende|detiene|captura|cierra|habilita)\b/i;

const EXPLICIT_RECAP_FRAMING_RE =
  /\b(balance|resumen|recuento|claves de 20\d{2}|en 20\d{2}|hitos de|tras los comicios|se prepara para asumir|a meses de|lo que deja|repaso)\b/i;

const GENERIC_CITIZEN_IMPACT_RE =
  /\b(definir la planificaci[oó]n y los servicios|las autoridades.{0,25}asumir[aá]n funciones|impactar[aá] en la vida de los ciudadanos|la ciudadan[ií]a debe mantenerse informada|se recomienda estar atento a los canales oficiales|el nuevo periodo institucional)\b/i;

const CONCRETE_UTILITY_SIGNAL_RE =
  /\b(\d{1,2}[:.]\d{2}|\d+\s*(?:%|usd|d[oó]lares|km|metros|d[ií]as|horas|minutos)|l[ií]nea\s*\d+|v[ií]a\s+[a-záéíóúñ]+|av\.?\s+[a-záéíóúñ]+|calle\s+[a-záéíóúñ]+|parroquia|etapa|centrosur|emov|sri|tranv[ií]a|911|ecu\s*-?\s*911|corte|desv[ií]o|tarifa|plazo|tr[aá]mite|multa|inscripci[oó]n|cronograma|cupos?|turnos?|r[uú]c|web|portal|enlace|verific[a-záéíóúñ]+)\b/i;

const KNOWN_ENTITY_SPELLING_RULES: ReadonlyArray<{
  wrong: string;
  expected: string;
  re: RegExp;
}> = [
  {
    wrong: 'Marisol Peñalosa',
    expected: 'Marisol Peñaloza',
    re: /\bMarisol\s+Peñalosa\b/i,
  },
  {
    wrong: 'Christian Zamora',
    expected: 'Cristian Zamora',
    re: /\bChristian\s+Zamora\b/i,
  },
  {
    wrong: 'Juan Cristobal Lloret',
    expected: 'Juan Cristóbal Lloret',
    re: /\bJuan\s+Cristobal\s+Lloret\b/,
  },
  {
    wrong: 'Gualaseo',
    expected: 'Gualaceo',
    re: /\bGualaseo\b/i,
  },
  {
    wrong: 'Sayausi',
    expected: 'Sayausí',
    re: /\bSayausi\b/,
  },
];

function stripAccentsLower(input: string): string {
  return String(input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Detecta secciones repetitivas que solo parafrasean la apertura sin aportar hechos nuevos,
 * y citizenImpact genérico de relleno sin acción ni dato concreto.
 */
export function detectIntraArticleRepetition(article: ArticleForJudge): RepetitionFinding[] {
  const findings: RepetitionFinding[] = [];
  const seenRoots = new Set<string>();
  const seedText = [
    article.title,
    article.summary,
    ...article.bodyParagraphs.slice(0, 2),
  ]
    .filter(Boolean)
    .join(' ');
  for (const r of raices(seedText)) seenRoots.add(r);

  // Comparar párrafos adicionales del cuerpo
  for (let i = 2; i < article.bodyParagraphs.length; i += 1) {
    const p = (article.bodyParagraphs[i] || '').trim();
    const words = p.split(/\s+/).filter(Boolean);
    if (words.length >= 16) {
      const pRoots = raices(p);
      if (pRoots.size >= 5) {
        let novel = 0;
        for (const r of pRoots) if (!seenRoots.has(r)) novel += 1;
        const novelRatio = Number((novel / pRoots.size).toFixed(2));
        if (novelRatio < 0.35) {
          findings.push({
            code: 'intra_article_repetition',
            section: `párrafo ${i + 1}`,
            novelRatio,
            message: `Párrafo ${i + 1} repite información ya dicha (${Math.round(novelRatio * 100)}% raíces nuevas).`,
          });
        }
        for (const r of pRoots) seenRoots.add(r);
      }
    }
  }

  // Comparar secciones ## contra todo lo previo
  for (const sec of article.sections ?? []) {
    const secText = (sec.paragraphs || []).join(' ').trim();
    const words = secText.split(/\s+/).filter(Boolean);
    if (words.length >= 12) {
      const sRoots = raices(secText);
      if (sRoots.size >= 5) {
        let novel = 0;
        for (const r of sRoots) if (!seenRoots.has(r)) novel += 1;
        const novelRatio = Number((novel / sRoots.size).toFixed(2));
        if (novelRatio < 0.35) {
          findings.push({
            code: 'intra_article_repetition',
            section: sec.heading,
            novelRatio,
            message: `Sección "## ${sec.heading}" repite el texto previo sin aportar datos nuevos (${Math.round(novelRatio * 100)}% raíces nuevas).`,
          });
        }
        for (const r of sRoots) seenRoots.add(r);
      }
    }
  }

  // Detectar citizenImpact de relleno genérico
  const ci = (article.citizenImpact || '').trim();
  if (ci.length > 0) {
    const isGenericPhrase = GENERIC_CITIZEN_IMPACT_RE.test(ci);
    const hasConcreteSignal = CONCRETE_UTILITY_SIGNAL_RE.test(ci);
    if (isGenericPhrase && !hasConcreteSignal) {
      findings.push({
        code: 'generic_citizen_impact',
        message: 'citizenImpact genérico de relleno sin acción, plazo, ruta, tarifa o servicio concreto.',
      });
    }
  }

  return findings;
}

function parseDateCandidatesFromText(text: string, refYear: number): Date[] {
  const dates: Date[] = [];
  const lower = stripAccentsLower(text);

  // ISO YYYY-MM-DD
  for (const m of lower.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)) {
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);
    if (mo >= 0 && mo <= 11 && d >= 1 && d <= 31) {
      dates.push(new Date(Date.UTC(y, mo, d)));
    }
  }

  // DD de <mes> de YYYY
  for (const m of lower.matchAll(
    /\b(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+de\s+(20\d{2}))?\b/g
  )) {
    const d = Number(m[1]);
    const mo = SPANISH_MONTHS[m[2]!];
    const y = m[3] ? Number(m[3]) : refYear;
    if (mo !== undefined && d >= 1 && d <= 31) {
      dates.push(new Date(Date.UTC(y, mo, d)));
    }
  }

  // Solo <mes> de YYYY (asume último día del mes para ser conservador)
  for (const m of lower.matchAll(
    /\b(?:en|de|del|desde|hasta|comicios\s+de|elecciones\s+de)?\s*(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s+de\s+(20\d{2})\b/g
  )) {
    const mo = SPANISH_MONTHS[m[1]!];
    const y = Number(m[2]);
    if (mo !== undefined) {
      const endOfMonth = new Date(Date.UTC(y, mo + 1, 0));
      dates.push(endOfMonth);
    }
  }

  return dates;
}

/**
 * Detecta hechos antiguos (> 10 días antes de todayEc) titulados en presente como última hora
 * sin encuadre explícito de balance/resumen/recuento.
 */
export function detectStaleRecapAsBreaking(
  article: ArticleForJudge,
  rawTitle: string,
  todayEc: string
): StaleRecapFinding {
  const title = (article.title || '').trim();
  if (EXPLICIT_RECAP_FRAMING_RE.test(title)) {
    return { isStale: false };
  }
  if (!PRESENT_BREAKING_VERB_RE.test(title)) {
    return { isStale: false };
  }

  const todayMs = Date.parse(`${todayEc}T12:00:00Z`);
  if (!Number.isFinite(todayMs)) return { isStale: false };
  const refYear = new Date(todayMs).getUTCFullYear();

  // Revisar principalmente titular, bajada y primer párrafo (evita confundir fechas futuras de posesión o leyes)
  const leadScope = [title, article.summary, article.bodyParagraphs[0] || ''].join(' ');
  const candidates = parseDateCandidatesFromText(leadScope, refYear).filter(
    (d) => d.getTime() <= todayMs
  );
  if (candidates.length === 0) return { isStale: false };

  // Tomar la fecha pasada más reciente mencionada en la apertura del hecho
  candidates.sort((a, b) => b.getTime() - a.getTime());
  const newestPast = candidates[0]!;
  const daysOld = Math.floor((todayMs - newestPast.getTime()) / 86_400_000);

  if (daysOld > 10) {
    const dateStr = newestPast.toISOString().slice(0, 10);
    return {
      isStale: true,
      newestEventDate: dateStr,
      daysOld,
      reason: `Titular en presente ("${title.slice(0, 70)}") sobre hecho de hace ~${daysOld} días (${dateStr}) sin encuadre de balance/resumen (fuente: "${rawTitle.slice(0, 60)}").`,
    };
  }
  return { isStale: false };
}

/**
 * Detecta errores conocidos de ortografía en nombres propios de autoridades y lugares de Cuenca/Azuay.
 */
export function detectKnownEntitySpellingErrors(article: ArticleForJudge): EntitySpellingFinding[] {
  const allText = [
    article.title,
    article.summary,
    ...(article.keyPoints ?? []),
    ...article.bodyParagraphs,
    ...(article.sections ?? []).flatMap((s) => [s.heading, ...s.paragraphs]),
    article.citizenImpact ?? '',
  ].join('\n');

  const hits: EntitySpellingFinding[] = [];
  for (const rule of KNOWN_ENTITY_SPELLING_RULES) {
    if (rule.re.test(allText)) {
      hits.push({
        wrong: rule.wrong,
        expected: rule.expected,
        message: `Posible error en nombre propio: aparece "${rule.wrong}" en lugar de "${rule.expected}".`,
      });
    }
  }
  return hits;
}

function inferSlotFromProviderName(name: string): LLMProviderSlotId | null {
  const n = String(name || '').toLowerCase();
  if (n.includes('gemini')) return 'gemini';
  if (n.includes('groq')) return 'groq';
  if (n.includes('nvidia')) return 'nvidia';
  if (n.includes('cerebras')) return 'cerebras';
  if (n.includes('mistral')) return 'mistral';
  if (n.includes('openrouter')) return 'openrouter';
  if (n.includes('deepseek')) return 'deepseek';
  if (n.includes('cloudflare')) return 'cloudflare';
  if (n.includes('hugging')) return 'huggingface';
  if (n.includes('ollama')) return 'ollama';
  return null;
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  const fenced = clean.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1]!.trim() : clean;
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1));
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function toStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((x) => String(x ?? '').trim())
    .filter(Boolean)
    .slice(0, 12);
}

/**
 * Audita de forma adversarial el borrador usando una familia de IA DISTINTA a la que redactó
 * (`judgeSlot !== writerSlot`), a ciegas respecto al auto-puntaje interno.
 */
export async function evaluateWithExternalEditorialJudge(input: {
  article: ArticleForJudge;
  rawTitle: string;
  sourceFacts: string;
  todayEc: string;
  writerSlot?: LLMProviderSlotId | null;
  provider: LLMProvider;
  isSensitiveNivelC?: boolean;
}): Promise<ExternalJudgeEvaluation> {
  const isSensitive = Boolean(input.isSensitiveNivelC);
  const writerSlot =
    input.writerSlot ??
    input.provider.getLastUsedProvider?.().slot ??
    inferSlotFromProviderName(input.provider.name);

  // 1. Pre-auditoría determinista (el LLM externo no puede invalidarla)
  const repFindings = detectIntraArticleRepetition(input.article);
  const staleFinding = detectStaleRecapAsBreaking(input.article, input.rawTitle, input.todayEc);
  const spellFindings = detectKnownEntitySpellingErrors(input.article);

  const detRepIssues = repFindings.map((f) => f.message);
  const detSpellIssues = spellFindings.map((f) => f.message);
  const detFixInstructions = [
    ...(staleFinding.isStale && staleFinding.reason
      ? [`Reencuadra el titular y la entrada en tiempo pasado o como balance/resumen (no como última hora): ${staleFinding.reason}`]
      : []),
    ...repFindings.map((f) =>
      f.code === 'generic_citizen_impact'
        ? 'Reemplaza citizenImpact por una consecuencia o acción concreta respaldada por la fuente (o déjalo vacío si no hay dato práctico).'
        : `Elimina o reescribe la repetición detectada: ${f.message} Aporta datos distintos de la fuente o recorta el subtítulo redundante.`
    ),
    ...spellFindings.map((f) => `Corrige el nombre propio "${f.wrong}" por "${f.expected}".`),
  ];

  const patternCodes = new Set<string>();
  for (const f of repFindings) patternCodes.add(f.code);
  if (staleFinding.isStale) patternCodes.add('stale_recap_as_breaking');
  if (spellFindings.length > 0) patternCodes.add('entity_spelling');

  const deterministicHasFlaws =
    staleFinding.isStale || repFindings.length > 0 || spellFindings.length > 0;

  // Sin método de exclusión de familia -> jamás usar el mismo proveedor redactor
  if (!input.provider.generateJsonExcludingSlot) {
    return {
      verdict: isSensitive
        ? 'human_review_required'
        : deterministicHasFlaws
          ? 'rewrite_required'
          : 'approve',
      judgeStatus: 'external_unavailable',
      externalVerified: false,
      externalScore: deterministicHasFlaws ? 62 : 75,
      writerSlot,
      judgeSlot: null,
      judgeLabel: null,
      unsupportedClaims: [],
      staleRecapAsBreaking: staleFinding.isStale,
      repetitionIssues: detRepIssues,
      entitySpellingIssues: detSpellIssues,
      sensationalismIssues: [],
      concreteFixInstructions: detFixInstructions,
      patternCodes: [...patternCodes],
    };
  }

  const blindDraft = {
    title: input.article.title,
    summary: input.article.summary,
    keyPoints: input.article.keyPoints ?? [],
    bodyParagraphs: input.article.bodyParagraphs,
    sections: input.article.sections ?? [],
    citizenImpact: input.article.citizenImpact ?? '',
  };

  const messages = [
    {
      role: 'system' as const,
      content:
        'Eres un editor jefe externo y adversarial que audita borradores de Cholofino Noticias (Cuenca, Ecuador). NO redactaste este texto. Tu trabajo es encontrar errores reales, alucinaciones, hechos viejos vendidos como noticia de hoy, repeticiones vacías y sensacionalismo. Responde únicamente con un objeto JSON válido.',
    },
    {
      role: 'user' as const,
      content: `FECHA ACTUAL EN ECUADOR: ${input.todayEc}

FUENTES CRUDAS (ÚNICA VERDAD PERMITIDA):
${input.sourceFacts.slice(0, 4500)}

BORRADOR A AUDITAR (JSON):
${JSON.stringify(blindDraft)}

Evalúa con rigor y devuelve EXACTAMENTE este JSON:
{
  "verdict": "approve" | "rewrite_required" | "human_review_required",
  "externalScore": número 0..100,
  "unsupportedClaims": ["cualquier cifra, fecha, nombre, cargo o acusación que NO esté respaldada por FUENTES CRUDAS"],
  "staleRecapAsBreaking": true o false (true si es un hecho de hace >10 días titulado en presente como última hora),
  "repetitionIssues": ["secciones o párrafos que repiten la apertura sin datos nuevos"],
  "entitySpellingIssues": ["nombres propios, apellidos o instituciones mal escritos o inconsistentes"],
  "sensationalismIssues": ["frases acusatorias sin sentencia, exageraciones o falta de atribución"],
  "concreteFixInstructions": ["instrucción breve y accionable para corregir cada problema"]
}`,
    },
  ];

  try {
    const judgeCall = await input.provider.generateJsonExcludingSlot(writerSlot, messages);
    const parsed = extractJsonObject(judgeCall.raw);
    if (!parsed) {
      throw new ExternalJudgeUnavailableError('El juez externo devolvió JSON inválido.');
    }

    const unsupportedClaims = toStringArray(parsed.unsupportedClaims);
    const llmRepIssues = toStringArray(parsed.repetitionIssues);
    const llmSpellIssues = toStringArray(parsed.entitySpellingIssues);
    const sensationalismIssues = toStringArray(parsed.sensationalismIssues);
    const llmFixes = toStringArray(parsed.concreteFixInstructions);
    const llmStale = Boolean(parsed.staleRecapAsBreaking);
    const rawScore = Number(parsed.externalScore);
    const externalScore = Number.isFinite(rawScore)
      ? Math.max(0, Math.min(100, Math.round(rawScore)))
      : 50;

    if (unsupportedClaims.length > 0) patternCodes.add('unsupported_claim');
    if (llmStale) patternCodes.add('stale_recap_as_breaking');
    if (llmRepIssues.length > 0) patternCodes.add('intra_article_repetition');
    if (llmSpellIssues.length > 0) patternCodes.add('entity_spelling');
    if (sensationalismIssues.length > 0) patternCodes.add('sensationalism');

    const rawVerdict = String(parsed.verdict || '').trim();
    let verdict: ExternalJudgeVerdict =
      rawVerdict === 'human_review_required'
        ? 'human_review_required'
        : rawVerdict === 'rewrite_required'
          ? 'rewrite_required'
          : 'approve';

    const hasSevereIssue =
      unsupportedClaims.length > 0 ||
      sensationalismIssues.length > 0 ||
      llmStale ||
      staleFinding.isStale ||
      repFindings.length > 0 ||
      spellFindings.length > 0 ||
      llmRepIssues.length > 0 ||
      llmSpellIssues.length > 0;

    if (hasSevereIssue && verdict === 'approve') {
      verdict = isSensitive && (unsupportedClaims.length > 0 || sensationalismIssues.length > 0)
        ? 'human_review_required'
        : 'rewrite_required';
    }
    if (isSensitive && unsupportedClaims.length > 0 && verdict === 'rewrite_required') {
      verdict = 'human_review_required';
    }

    const mergedFixes = Array.from(new Set([...detFixInstructions, ...llmFixes])).slice(0, 10);
    const effectiveScore = deterministicHasFlaws
      ? Math.min(externalScore, staleFinding.isStale ? 55 : 68)
      : externalScore;

    return {
      verdict,
      judgeStatus: 'verified_cross_model',
      externalVerified: true,
      externalScore: effectiveScore,
      writerSlot,
      judgeSlot: judgeCall.slot,
      judgeLabel: judgeCall.label,
      unsupportedClaims,
      staleRecapAsBreaking: staleFinding.isStale || llmStale,
      repetitionIssues: Array.from(new Set([...detRepIssues, ...llmRepIssues])),
      entitySpellingIssues: Array.from(new Set([...detSpellIssues, ...llmSpellIssues])),
      sensationalismIssues,
      concreteFixInstructions: mergedFixes,
      patternCodes: [...patternCodes],
    };
  } catch (err) {
    if (!(err instanceof ExternalJudgeUnavailableError)) {
      // Cualquier fallo de red/timeout se trata con honestidad como external_unavailable
    }
    return {
      verdict: isSensitive
        ? 'human_review_required'
        : deterministicHasFlaws
          ? 'rewrite_required'
          : 'approve',
      judgeStatus: 'external_unavailable',
      externalVerified: false,
      externalScore: deterministicHasFlaws ? 60 : 75,
      writerSlot,
      judgeSlot: null,
      judgeLabel: null,
      unsupportedClaims: [],
      staleRecapAsBreaking: staleFinding.isStale,
      repetitionIssues: detRepIssues,
      entitySpellingIssues: detSpellIssues,
      sensationalismIssues: [],
      concreteFixInstructions: detFixInstructions,
      patternCodes: [...patternCodes],
    };
  }
}

function collectQuarantineReasons(evalRes: ExternalJudgeEvaluation): string[] {
  const out: string[] = [];
  if (evalRes.unsupportedClaims.length > 0) {
    out.push(`Afirmaciones sin respaldo: ${evalRes.unsupportedClaims.slice(0, 3).join('; ')}`);
  }
  if (evalRes.staleRecapAsBreaking) {
    out.push('Hecho antiguo presentado en presente como última hora.');
  }
  if (evalRes.repetitionIssues.length > 0) {
    out.push(`Repetición interna: ${evalRes.repetitionIssues.slice(0, 2).join('; ')}`);
  }
  if (evalRes.entitySpellingIssues.length > 0) {
    out.push(`Ortografía de entidades: ${evalRes.entitySpellingIssues.slice(0, 2).join('; ')}`);
  }
  if (evalRes.sensationalismIssues.length > 0) {
    out.push(`Sensacionalismo/atribución: ${evalRes.sensationalismIssues.slice(0, 2).join('; ')}`);
  }
  if (out.length === 0) {
    out.push(
      evalRes.judgeStatus === 'external_unavailable'
        ? 'Juez externo no disponible para nota sensible (fail-closed).'
        : `Rechazada por juez externo (${evalRes.verdict}).`
    );
  }
  return out;
}

/**
 * Orquestador Opción A (fail-strict):
 * - Aprobada en pasada 1 -> publica.
 * - human_review_required -> retiene inmediatamente.
 * - rewrite_required -> ejecuta 1 sola reescritura dirigida y re-audita con IA ajena.
 *   Si vuelve a fallar o la reescritura no existe -> retiene (cuarentena).
 */
export async function enforceExternalEditorialJudgeGate(input: {
  article: RewrittenArticle;
  rawTitle: string;
  sourceFacts: string;
  todayEc: string;
  writerSlot?: LLMProviderSlotId | null;
  provider: LLMProvider;
  isSensitiveNivelC?: boolean;
  rewriteFn: (
    draft: RewrittenArticle,
    instructions: string[]
  ) => Promise<RewrittenArticle | null>;
}): Promise<ExternalJudgeGateOutcome> {
  const pass1 = await evaluateWithExternalEditorialJudge({
    article: input.article,
    rawTitle: input.rawTitle,
    sourceFacts: input.sourceFacts,
    todayEc: input.todayEc,
    writerSlot: input.writerSlot,
    provider: input.provider,
    isSensitiveNivelC: input.isSensitiveNivelC,
  });

  if (pass1.verdict === 'approve') {
    return {
      publishable: true,
      article: input.article,
      rewritten: false,
      pass1,
      pass2: null,
      finalVerdict: 'approve',
      quarantineReasons: [],
    };
  }

  if (pass1.verdict === 'human_review_required') {
    return {
      publishable: false,
      article: input.article,
      rewritten: false,
      pass1,
      pass2: null,
      finalVerdict: 'human_review_required',
      quarantineReasons: collectQuarantineReasons(pass1),
    };
  }

  // rewrite_required -> 1 sola reescritura dirigida
  let rewrittenDraft: RewrittenArticle | null = null;
  try {
    rewrittenDraft = await input.rewriteFn(input.article, pass1.concreteFixInstructions);
  } catch {
    rewrittenDraft = null;
  }

  if (!rewrittenDraft) {
    return {
      publishable: false,
      article: input.article,
      rewritten: false,
      pass1,
      pass2: null,
      finalVerdict: 'rewrite_required',
      quarantineReasons: [
        ...collectQuarantineReasons(pass1),
        'No se pudo generar la reescritura correctiva (fail-strict).',
      ],
    };
  }

  const pass2 = await evaluateWithExternalEditorialJudge({
    article: rewrittenDraft,
    rawTitle: input.rawTitle,
    sourceFacts: input.sourceFacts,
    todayEc: input.todayEc,
    writerSlot: input.writerSlot,
    provider: input.provider,
    isSensitiveNivelC: input.isSensitiveNivelC,
  });

  if (pass2.verdict === 'approve') {
    return {
      publishable: true,
      article: rewrittenDraft,
      rewritten: true,
      pass1,
      pass2,
      finalVerdict: 'approve',
      quarantineReasons: [],
    };
  }

  return {
    publishable: false,
    article: rewrittenDraft,
    rewritten: true,
    pass1,
    pass2,
    finalVerdict: pass2.verdict,
    quarantineReasons: collectQuarantineReasons(pass2),
  };
}
