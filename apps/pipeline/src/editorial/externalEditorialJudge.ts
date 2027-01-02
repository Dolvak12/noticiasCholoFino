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

export interface GeographyErrorFinding {
  place: string;
  wrongProvince: string;
  expectedProvince: string;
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
  geographyErrors?: string[];
  blockingIssues?: string[];
  styleIssues?: string[];
}

export interface ExternalJudgeGateOutcome {
  publishable: boolean;
  article: RewrittenArticle;
  rewritten: boolean;
  pass1: ExternalJudgeEvaluation;
  pass2: ExternalJudgeEvaluation | null;
  pass3?: ExternalJudgeEvaluation | null;
  rewriteAttempts?: number;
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

export const ECUADOR_CANTON_TO_PROVINCE: Readonly<Record<string, string>> = {
  // Azuay (15 cantones + parroquias clave de Cuenca)
  cuenca: 'azuay',
  'santa isabel': 'azuay',
  gualaceo: 'azuay',
  paute: 'azuay',
  sigsig: 'azuay',
  giron: 'azuay',
  chordeleg: 'azuay',
  nabon: 'azuay',
  ona: 'azuay',
  pucara: 'azuay',
  'san fernando': 'azuay',
  'camilo ponce enriquez': 'azuay',
  'ponce enriquez': 'azuay',
  'sevilla de oro': 'azuay',
  'el pan': 'azuay',
  guachapala: 'azuay',
  sayausi: 'azuay',
  ricaurte: 'azuay',
  sinincay: 'azuay',
  'el valle': 'azuay',
  banos: 'azuay',
  tarqui: 'azuay',
  molleturo: 'azuay',
  sidcay: 'azuay',
  turi: 'azuay',
  cumbe: 'azuay',
  paccha: 'azuay',
  llacao: 'azuay',
  nulti: 'azuay',
  'san joaquin': 'azuay',
  chaucha: 'azuay',
  'victoria del portete': 'azuay',
  // Cañar (7 cantones)
  azogues: 'canar',
  biblian: 'canar',
  canar: 'canar',
  'la troncal': 'canar',
  deleg: 'canar',
  'el tambo': 'canar',
  suscal: 'canar',
  // Principales ciudades de Ecuador
  quito: 'pichincha',
  guayaquil: 'guayas',
  machala: 'el oro',
  loja: 'loja',
  ambato: 'tungurahua',
  pillaro: 'tungurahua',
  riobamba: 'chimborazo',
  portoviejo: 'manabi',
  manta: 'manabi',
  ibarra: 'imbabura',
  macas: 'morona santiago',
  zamora: 'zamora chinchipe',
};

const PROVINCE_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  azuay: 'Azuay',
  canar: 'Cañar',
  pichincha: 'Pichincha',
  guayas: 'Guayas',
  'el oro': 'El Oro',
  loja: 'Loja',
  tungurahua: 'Tungurahua',
  chimborazo: 'Chimborazo',
  manabi: 'Manabí',
  imbabura: 'Imbabura',
  'morona santiago': 'Morona Santiago',
  'zamora chinchipe': 'Zamora Chinchipe',
};

const CANAR_PLACES_CHECK: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: 'Azogues', re: /\bazogues\b/ },
  { label: 'Biblián', re: /\bbiblian\b/ },
  { label: 'La Troncal', re: /\bla\s+troncal\b/ },
  { label: 'Déleg', re: /\bdeleg\b/ },
  { label: 'El Tambo', re: /\bel\s+tambo\b/ },
  { label: 'Suscal', re: /\bsuscal\b/ },
];

const AZUAY_PLACES_CHECK: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: 'Cuenca', re: /\bcuenca\b/ },
  { label: 'Santa Isabel', re: /\bsanta\s+isabel\b/ },
  { label: 'Gualaceo', re: /\bgualaceo\b/ },
  { label: 'Paute', re: /\bpaute\b/ },
  { label: 'Sígsig', re: /\bsigsig\b/ },
  { label: 'Girón', re: /\bgiron\b/ },
  { label: 'Chordeleg', re: /\bchordeleg\b/ },
  { label: 'Nabón', re: /\bnabon\b/ },
  { label: 'Pucará', re: /\bpucara\b/ },
  { label: 'San Fernando', re: /\bsan\s+fernando\b/ },
  { label: 'Camilo Ponce Enríquez', re: /\b(?:camilo\s+)?ponce\s+enriquez\b/ },
];

const AZUAY_WRONG_ATTR_RE =
  /\b(?:canton\s+azuay[oa]|ciudad\s+azuay[oa]|localidad\s+azuay[oa]|municipio\s+azuay[oa]|en\s+(?:la\s+provincia\s+de[l]?\s+)?azuay|provincia\s+de[l]?\s+azuay|azuay[oa])\b/;

const CANAR_WRONG_ATTR_RE =
  /\b(?:canton\s+canarense|ciudad\s+canarense|localidad\s+canarense|municipio\s+canarense|en\s+(?:la\s+provincia\s+de[l]?\s+)?canar|provincia\s+de[l]?\s+canar|canarense)\b/;

const AZUAY_ANY_PLACE_RE =
  /\b(?:cuenca|santa\s+isabel|gualaceo|paute|sigsig|giron|chordeleg|nabon|ona|pucara|san\s+fernando|ponce\s+enriquez|sevilla\s+de\s+oro|el\s+pan|guachapala)\b/;

const CANAR_ANY_PLACE_RE =
  /\b(?:azogues|biblian|la\s+troncal|deleg|el\s+tambo|suscal)\b/;

const GEO_CLAIM_DISALLOWED_RE =
  /\b(?:detuv|inform|confirm|diligenci|custodi|peritaj|reporte|ofreci|constru|consult|investigaci|polici|fiscali|camara|alcalde|delit|robo|asesinat|herid|fallecid|muert|siniestr|accident|licitaci|contrat|adjudic|sentenci|prision|juicio|denunci|autoridad|oficial|operativ|presunt|mencion|ubicacion\s+exacta|calle|avenida|km)\b/;

function getFullArticleText(article: ArticleForJudge): string {
  return [
    article.title,
    article.summary,
    ...(article.keyPoints ?? []),
    ...article.bodyParagraphs,
    ...(article.sections ?? []).flatMap((s) => [s.heading, ...s.paragraphs]),
    article.citizenImpact ?? '',
  ].join('\n');
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Detecta errores reales de atribución territorial/provincial en Ecuador (Azuay vs Cañar),
 * p. ej. describir a Azogues como "cantón azuayo" o a Santa Isabel como "provincia de Cañar".
 */
export function detectTerritorialGeographyErrors(
  article: ArticleForJudge
): GeographyErrorFinding[] {
  const blocks = [
    article.title,
    article.summary,
    ...(article.keyPoints ?? []),
    ...article.bodyParagraphs,
    ...(article.sections ?? []).flatMap((s) => [s.heading, ...s.paragraphs]),
  ];

  const findings: GeographyErrorFinding[] = [];
  const seen = new Set<string>();

  for (const block of blocks) {
    const sentences = String(block || '').split(/(?<=[.!?])\s+|\n+/);
    for (const rawSentence of sentences) {
      const sentence = stripAccentsLower(rawSentence)
        // Ignorar corredores interprovinciales tipo "vía Cuenca-Azogues" o "desde Cuenca hacia Azogues"
        .replace(/\b(?:via|autopista|carretera|tramo|corredor|ruta|panamericana)\s+[a-z\s]+[\s-]+(?:azogues|cuenca|biblian|gualaceo|paute)\b/g, ' ')
        .trim();
      if (!sentence) continue;

      // Subcláusulas de coma/punto y coma para evitar falsos cruces entre dos ciudades distintas en una oración larga
      const clauses = sentence.split(/[;:]+/);
      for (const clause of clauses) {
        const hasAzuayPlace = AZUAY_ANY_PLACE_RE.test(clause);
        const hasCanarPlace = CANAR_ANY_PLACE_RE.test(clause);

        // 1) Cantón de Cañar mal atribuido a Azuay
        if (hasCanarPlace && AZUAY_WRONG_ATTR_RE.test(clause)) {
          for (const p of CANAR_PLACES_CHECK) {
            const m = p.re.exec(clause);
            if (!m) continue;
            // Ventana de ~120 caracteres alrededor de la mención
            const winStart = Math.max(0, m.index - 40);
            const winEnd = Math.min(clause.length, m.index + m[0].length + 120);
            const windowText = clause.slice(winStart, winEnd);
            // Solo omitir si en la misma ventana inmediata aparece también un cantón de Azuay y no dice "cantón azuayo" pegado
            const directAzuayLabel = /\b(?:azogues|biblian|la\s+troncal|deleg|el\s+tambo|suscal)\b[^,.]{0,55}\b(?:canton\s+azuay[oa]|en\s+(?:la\s+provincia\s+de[l]?\s+)?azuay|provincia\s+de[l]?\s+azuay)\b|\bcanton\s+azuay[oa]\b/.test(windowText);
            if (directAzuayLabel || (!hasAzuayPlace && AZUAY_WRONG_ATTR_RE.test(windowText))) {
              const key = `${p.label}|azuay`;
              if (!seen.has(key)) {
                seen.add(key);
                findings.push({
                  place: p.label,
                  wrongProvince: 'Azuay',
                  expectedProvince: 'Cañar',
                  message: `Error geográfico: "${p.label}" pertenece a la provincia de Cañar, no a Azuay.`,
                });
              }
            }
          }
        }

        // 2) Cantón de Azuay mal atribuido a Cañar
        if (hasAzuayPlace && CANAR_WRONG_ATTR_RE.test(clause)) {
          for (const p of AZUAY_PLACES_CHECK) {
            const m = p.re.exec(clause);
            if (!m) continue;
            const winStart = Math.max(0, m.index - 40);
            const winEnd = Math.min(clause.length, m.index + m[0].length + 120);
            const windowText = clause.slice(winStart, winEnd);
            const directCanarLabel = /\b(?:cuenca|santa\s+isabel|gualaceo|paute|sigsig|giron|chordeleg|nabon|pucara|san\s+fernando|(?:camilo\s+)?ponce\s+enriquez)\b[^,.]{0,55}\b(?:canton\s+canarense|en\s+(?:la\s+provincia\s+de[l]?\s+)?canar|provincia\s+de[l]?\s+canar)\b|\bcanton\s+canarense\b/.test(windowText);
            if (directCanarLabel || (!hasCanarPlace && CANAR_WRONG_ATTR_RE.test(windowText))) {
              const key = `${p.label}|canar`;
              if (!seen.has(key)) {
                seen.add(key);
                findings.push({
                  place: p.label,
                  wrongProvince: 'Cañar',
                  expectedProvince: 'Azuay',
                  message: `Error geográfico: "${p.label}" pertenece a la provincia de Azuay, no a Cañar.`,
                });
              }
            }
          }
        }
      }
    }
  }

  return findings;
}

/**
 * Devuelve true únicamente si `claim` es una observación geográfica breve, pura y VERDADERA
 * de Ecuador respaldada por un cantón/parroquia presente en `articleText`.
 * Jamás filtra afirmaciones mixtas, acciones policiales/cifras ni geografías erróneas.
 */
export function isVerifiedEcuadorGeoFact(claim: string, articleText: string): boolean {
  const clean = String(claim || '').trim();
  if (!clean || clean.length > 60) return false;
  if (/\d/.test(clean)) return false;

  const normClaim = stripAccentsLower(clean).replace(/[.,;:!?'"()]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normClaim) return false;
  if (GEO_CLAIM_DISALLOWED_RE.test(normClaim)) return false;
  if (/\b(?:azuay[oa]|canarense)\b/.test(normClaim) && /\b(?:azogues|biblian|la\s+troncal|deleg|el\s+tambo|suscal)\b/.test(normClaim)) {
    return false;
  }

  const normArticle = stripAccentsLower(articleText);

  // Caso 1: "Ecuador" / "en Ecuador"
  if (/^(?:en\s+)?ecuador$/.test(normClaim)) {
    return Object.keys(ECUADOR_CANTON_TO_PROVINCE).some((place) =>
      new RegExp(`\\b${escapeRegExp(place)}\\b`).test(normArticle)
    );
  }

  // Caso 2: mención pura de provincia ("Azuay", "provincia de Azuay", "provincia del Cañar", etc.)
  const provOnly = normClaim.match(
    /^(?:en\s+|ubicad[oa]\s+en\s+|perteneciente\s+a\s+)?(?:la\s+)?(?:provincia\s+de[l]?\s+)?(azuay|canar|pichincha|guayas|el oro|loja|tungurahua|chimborazo|manabi|imbabura|morona santiago|zamora chinchipe)$/
  );
  if (provOnly) {
    const prov = provOnly[1]!;
    return Object.entries(ECUADOR_CANTON_TO_PROVINCE).some(
      ([place, expectedProv]) =>
        expectedProv === prov && new RegExp(`\\b${escapeRegExp(place)}\\b`).test(normArticle)
    );
  }

  // Caso 3: "<canton/parroquia> (esta|queda|pertenece|en) (provincia de)? <provincia>"
  const pairMatch = normClaim.match(
    /^(?:el\s+canton\s+|la\s+parroquia\s+|la\s+ciudad\s+de\s+)?([a-z\s]+?)\s+(?:esta\s+en|queda\s+en|pertenece\s+a|se\s+ubica\s+en|en)\s+(?:la\s+)?(?:provincia\s+de[l]?\s+)?(azuay|canar|pichincha|guayas|el oro|loja|tungurahua|chimborazo|manabi|imbabura|morona santiago|zamora chinchipe)$/
  );
  if (pairMatch) {
    const place = pairMatch[1]!.trim();
    const claimedProv = pairMatch[2]!.trim();
    const expectedProv = ECUADOR_CANTON_TO_PROVINCE[place];
    if (expectedProv && expectedProv === claimedProv) {
      return new RegExp(`\\b${escapeRegExp(place)}\\b`).test(normArticle);
    }
    return false;
  }

  // Caso 4: "<canton> (azuay|canar)" o "canton <canton> en <provincia>" ya cubiertos; no aceptar frases libres
  const displayProvMatch = PROVINCE_DISPLAY_NAMES[normClaim];
  if (displayProvMatch) {
    return Object.entries(ECUADOR_CANTON_TO_PROVINCE).some(
      ([place, expectedProv]) =>
        expectedProv === normClaim && new RegExp(`\\b${escapeRegExp(place)}\\b`).test(normArticle)
    );
  }

  return false;
}

const SEVERE_SENSATIONALISM_RE =
  /\b(?:acusaci|sentencia|difam|menor(?:es)?\s+de\s+edad|victima|identidad|cedula|placa|reporte\s+oficial|fuente\s+oficial|organizadores\s+confirmaron|diligencia|custodia|peritaje|alucinaci|manipulaci|inventad|sesgo|ajeno|no\s+relacionada|sin\s+relacion|fuera\s+de\s+tema|contexto\s+politico|no\s+tiene\s+relacion|cambio\s+el\s+escenario|falsa\s+autoridad|autoridad\s+inventada)\b/;

const MINOR_STYLE_TONE_RE =
  /\b(?:presunt[oa]\s+delito|ilicito|alerta|moviliza\s+a\s+los\s+propietarios|preocupacion|urgencia|vaga|estilo|tono|enfasis|redaccion|subjetiva|interpretacion)\b/;

const HUMAN_ESCALATION_RE =
  /\b(?:privacidad|menor(?:es)?|victima|difam|acusaci|sentencia|identidad|cedula|placa)\b/;

function partitionSensationalismIssues(issues: readonly string[]): {
  severe: string[];
  minorStyle: string[];
} {
  const severe: string[] = [];
  const minorStyle: string[] = [];
  for (const item of issues) {
    const norm = stripAccentsLower(item);
    if (SEVERE_SENSATIONALISM_RE.test(norm)) {
      severe.push(item);
    } else if (MINOR_STYLE_TONE_RE.test(norm)) {
      minorStyle.push(item);
    } else {
      // Fail-safe: cualquier alerta ambigua se mantiene como bloqueante
      severe.push(item);
    }
  }
  return { severe, minorStyle };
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
  passNumber?: number;
}): Promise<ExternalJudgeEvaluation> {
  const isSensitive = Boolean(input.isSensitiveNivelC);
  const passNumber = Math.max(1, input.passNumber ?? 1);
  const writerSlot =
    input.writerSlot ??
    input.provider.getLastUsedProvider?.().slot ??
    inferSlotFromProviderName(input.provider.name);

  // 1. Pre-auditoría determinista (el LLM externo no puede invalidarla)
  const repFindings = detectIntraArticleRepetition(input.article);
  const staleFinding = detectStaleRecapAsBreaking(input.article, input.rawTitle, input.todayEc);
  const spellFindings = detectKnownEntitySpellingErrors(input.article);
  const geoFindings = detectTerritorialGeographyErrors(input.article);

  const detRepIssues = repFindings.map((f) => f.message);
  const detSpellIssues = spellFindings.map((f) => f.message);
  const geoErrorMessages = geoFindings.map((f) => f.message);
  const detFixInstructions = [
    ...(staleFinding.isStale && staleFinding.reason
      ? [`Reencuadra el titular y la entrada en tiempo pasado o como balance/resumen (no como última hora): ${staleFinding.reason}`]
      : []),
    ...geoFindings.map((f) => `Corrige el error geográfico: ${f.place} pertenece a la provincia de ${f.expectedProvince}, no a ${f.wrongProvince}.`),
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
  if (geoFindings.length > 0) patternCodes.add('geography_error');

  const deterministicHasFlaws =
    staleFinding.isStale ||
    repFindings.length > 0 ||
    spellFindings.length > 0 ||
    geoFindings.length > 0;
  const detBlockingIssues = [
    ...geoErrorMessages,
    ...detSpellIssues,
    ...(staleFinding.isStale && staleFinding.reason ? [staleFinding.reason] : []),
  ];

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
      externalScore: geoFindings.length > 0 ? 50 : deterministicHasFlaws ? 62 : 75,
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
      geographyErrors: geoErrorMessages,
      blockingIssues: detBlockingIssues,
      styleIssues: detRepIssues,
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

  const fullArticleText = getFullArticleText(input.article);

  const messages = [
    {
      role: 'system' as const,
      content:
        'Eres un editor jefe externo y adversarial que audita borradores de Cholofino Noticias (Cuenca, Ecuador). NO redactaste este texto. Tu trabajo es encontrar errores reales (alucinaciones, atribuciones oficiales inventadas, errores geográficos, hechos viejos vendidos como noticia de hoy, acusaciones sin sentencia o temas ajenos). Responde únicamente con un objeto JSON válido.',
    },
    {
      role: 'user' as const,
      content: `FECHA ACTUAL EN ECUADOR: ${input.todayEc}

FUENTES CRUDAS (ÚNICA VERDAD PERMITIDA):
${input.sourceFacts.slice(0, 4500)}

BORRADOR A AUDITAR (JSON):
${JSON.stringify(blindDraft)}

REGLAS DE CALIBRACIÓN OBLIGATORIAS:
- Conocimiento geográfico oficial de Ecuador: mencionar la provincia correcta de un cantón citado (ej. Santa Isabel -> provincia de Azuay, Azogues -> provincia de Cañar, Cuenca -> Azuay, Píllaro -> Tungurahua) es VÁLIDO y NO va en unsupportedClaims. Equivocar la provincia (ej. llamar a Azogues "cantón azuayo") SÍ es un error factual grave.
- Términos periodísticos neutrales y estándar ("presunto robo", "presunto delito", "alerta") NO son sensacionalismo.
- SÍ reporta en unsupportedClaims cualquier cifra, fecha, nombre, cita, procedimiento policial no confirmado ("cadena de custodia", "peritajes correspondientes", "revisión de cámaras"), atribución oficial inventada ("según el reporte oficial" si no existe parte oficial) o tema político/minero ajeno al hecho.
- Separa errores factuales bloqueantes de observaciones menores de estilo. Si no hay errores factuales, geográficos ni legales graves y la redacción es clara (externalScore >= 78), devuelve "verdict": "approve" aunque exista una observación menor de estilo.

Evalúa con rigor y devuelve EXACTAMENTE este JSON:
{
  "verdict": "approve" | "rewrite_required" | "human_review_required",
  "externalScore": número 0..100,
  "unsupportedClaims": ["cualquier cifra, fecha, nombre, cargo, procedimiento policial o acusación que NO esté respaldada por FUENTES CRUDAS"],
  "staleRecapAsBreaking": true o false (true si es un hecho de hace >10 días titulado en presente como última hora),
  "repetitionIssues": ["secciones o párrafos que repiten la apertura sin datos nuevos"],
  "entitySpellingIssues": ["nombres propios, apellidos, instituciones o provincias mal escritos o equivocados"],
  "sensationalismIssues": ["frases acusatorias sin sentencia, exageraciones, temas ajenos o atribuciones oficiales inventadas"],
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

    const rawUnsupportedClaims = toStringArray(parsed.unsupportedClaims);
    const filteredUnsupportedClaims = rawUnsupportedClaims.filter(
      (claim) => !isVerifiedEcuadorGeoFact(claim, fullArticleText)
    );
    const llmRepIssues = toStringArray(parsed.repetitionIssues);
    const llmSpellIssues = toStringArray(parsed.entitySpellingIssues);
    const rawSensationalismIssues = toStringArray(parsed.sensationalismIssues);
    const { severe: severeSensationalism, minorStyle: minorStyleTone } =
      partitionSensationalismIssues(rawSensationalismIssues);
    const llmFixes = toStringArray(parsed.concreteFixInstructions);
    const llmStale = Boolean(parsed.staleRecapAsBreaking);
    const rawScore = Number(parsed.externalScore);
    const externalScore = Number.isFinite(rawScore)
      ? Math.max(0, Math.min(100, Math.round(rawScore)))
      : 50;

    if (filteredUnsupportedClaims.length > 0) patternCodes.add('unsupported_claim');
    if (llmStale) patternCodes.add('stale_recap_as_breaking');
    if (llmRepIssues.length > 0) patternCodes.add('intra_article_repetition');
    if (llmSpellIssues.length > 0) patternCodes.add('entity_spelling');
    if (severeSensationalism.length > 0) patternCodes.add('sensationalism');

    const staleMsg = staleFinding.isStale
      ? staleFinding.reason || 'Hecho antiguo presentado en presente como última hora.'
      : llmStale
        ? 'Hecho antiguo presentado en presente como última hora.'
        : null;

    const blockingIssues = Array.from(
      new Set([
        ...filteredUnsupportedClaims,
        ...geoErrorMessages,
        ...detSpellIssues,
        ...llmSpellIssues,
        ...(staleMsg ? [staleMsg] : []),
        ...severeSensationalism,
      ])
    );
    const styleIssues = Array.from(new Set([...detRepIssues, ...llmRepIssues, ...minorStyleTone]));

    const rawVerdict = String(parsed.verdict || '').trim();
    let verdict: ExternalJudgeVerdict;

    if (blockingIssues.length > 0) {
      // Regla de oro anti-bypass: con bloqueantes jamás se aprueba sin importar externalScore.
      const hasHardLegalOrPrivacyEscalation =
        rawVerdict === 'human_review_required' &&
        blockingIssues.some((item) => HUMAN_ESCALATION_RE.test(stripAccentsLower(item)));
      verdict = hasHardLegalOrPrivacyEscalation ? 'human_review_required' : 'rewrite_required';
    } else if (
      detRepIssues.length === 0 &&
      (styleIssues.length === 0 ||
        (passNumber === 1 && externalScore >= 82) ||
        (passNumber >= 2 && externalScore >= 78))
    ) {
      // Sin bloqueantes factuales/geográficos/legales y con puntaje alto: aprobar aunque haya 1 nota menor de estilo.
      verdict = 'approve';
    } else {
      verdict = 'rewrite_required';
    }

    const mergedFixes = Array.from(new Set([...detFixInstructions, ...llmFixes])).slice(0, 10);
    const effectiveScore = deterministicHasFlaws
      ? Math.min(externalScore, geoFindings.length > 0 ? 50 : staleFinding.isStale ? 55 : 68)
      : externalScore;

    return {
      verdict,
      judgeStatus: 'verified_cross_model',
      externalVerified: true,
      externalScore: effectiveScore,
      writerSlot,
      judgeSlot: judgeCall.slot,
      judgeLabel: judgeCall.label,
      unsupportedClaims: filteredUnsupportedClaims,
      staleRecapAsBreaking: staleFinding.isStale || llmStale,
      repetitionIssues: Array.from(new Set([...detRepIssues, ...llmRepIssues])),
      entitySpellingIssues: Array.from(new Set([...detSpellIssues, ...llmSpellIssues])),
      sensationalismIssues: severeSensationalism,
      concreteFixInstructions: mergedFixes,
      patternCodes: [...patternCodes],
      geographyErrors: geoErrorMessages,
      blockingIssues,
      styleIssues,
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
      externalScore: geoFindings.length > 0 ? 50 : deterministicHasFlaws ? 60 : 75,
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
      geographyErrors: geoErrorMessages,
      blockingIssues: detBlockingIssues,
      styleIssues: detRepIssues,
    };
  }
}

function collectQuarantineReasons(evalRes: ExternalJudgeEvaluation): string[] {
  const out: string[] = [];
  if (evalRes.geographyErrors && evalRes.geographyErrors.length > 0) {
    out.push(`Error geográfico: ${evalRes.geographyErrors.slice(0, 2).join('; ')}`);
  }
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
 * Orquestador Opción A (fail-strict) con reescrituras acotadas (máx. 2, cero bucles infinitos):
 * - Aprobada en pasada 1 -> publica.
 * - human_review_required -> retiene inmediatamente.
 * - rewrite_required -> ejecuta hasta `maxRewrites` (default 2, tope duro 2) reescrituras dirigidas
 *   y re-audita con IA ajena. Corta tras intento 1 si no hubo progreso real.
 *   Si persisten bloqueantes en nota sensible -> human_review_required (cuarentena).
 */
export async function enforceExternalEditorialJudgeGate(input: {
  article: RewrittenArticle;
  rawTitle: string;
  sourceFacts: string;
  todayEc: string;
  writerSlot?: LLMProviderSlotId | null;
  provider: LLMProvider;
  isSensitiveNivelC?: boolean;
  maxRewrites?: number;
  rewriteFn: (
    draft: RewrittenArticle,
    instructions: string[]
  ) => Promise<RewrittenArticle | null>;
}): Promise<ExternalJudgeGateOutcome> {
  const maxRewrites = Math.max(1, Math.min(2, Math.floor(input.maxRewrites ?? 2)));

  const pass1 = await evaluateWithExternalEditorialJudge({
    article: input.article,
    rawTitle: input.rawTitle,
    sourceFacts: input.sourceFacts,
    todayEc: input.todayEc,
    writerSlot: input.writerSlot,
    provider: input.provider,
    isSensitiveNivelC: input.isSensitiveNivelC,
    passNumber: 1,
  });

  if (pass1.verdict === 'approve') {
    return {
      publishable: true,
      article: input.article,
      rewritten: false,
      pass1,
      pass2: null,
      pass3: null,
      rewriteAttempts: 0,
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
      pass3: null,
      rewriteAttempts: 0,
      finalVerdict: 'human_review_required',
      quarantineReasons: collectQuarantineReasons(pass1),
    };
  }

  let currentDraft = input.article;
  let lastEval = pass1;
  let pass2: ExternalJudgeEvaluation | null = null;
  let pass3: ExternalJudgeEvaluation | null = null;
  let rewriteAttempts = 0;

  for (let attempt = 1; attempt <= maxRewrites; attempt += 1) {
    let rewrittenDraft: RewrittenArticle | null = null;
    try {
      rewrittenDraft = await input.rewriteFn(currentDraft, lastEval.concreteFixInstructions);
    } catch {
      rewrittenDraft = null;
    }

    if (!rewrittenDraft) {
      return {
        publishable: false,
        article: currentDraft,
        rewritten: rewriteAttempts > 0,
        pass1,
        pass2,
        pass3,
        rewriteAttempts,
        finalVerdict:
          input.isSensitiveNivelC && (lastEval.blockingIssues?.length ?? 0) > 0
            ? 'human_review_required'
            : lastEval.verdict,
        quarantineReasons: [
          ...collectQuarantineReasons(lastEval),
          'No se pudo generar la reescritura correctiva (fail-strict).',
        ],
      };
    }

    rewriteAttempts = attempt;
    currentDraft = rewrittenDraft;

    const nextEval = await evaluateWithExternalEditorialJudge({
      article: currentDraft,
      rawTitle: input.rawTitle,
      sourceFacts: input.sourceFacts,
      todayEc: input.todayEc,
      writerSlot: input.writerSlot,
      provider: input.provider,
      isSensitiveNivelC: input.isSensitiveNivelC,
      passNumber: attempt + 1,
    });

    if (attempt === 1) pass2 = nextEval;
    else pass3 = nextEval;

    if (nextEval.verdict === 'approve') {
      return {
        publishable: true,
        article: currentDraft,
        rewritten: true,
        pass1,
        pass2,
        pass3,
        rewriteAttempts,
        finalVerdict: 'approve',
        quarantineReasons: [],
      };
    }

    if (nextEval.verdict === 'human_review_required') {
      return {
        publishable: false,
        article: currentDraft,
        rewritten: true,
        pass1,
        pass2,
        pass3,
        rewriteAttempts,
        finalVerdict: 'human_review_required',
        quarantineReasons: collectQuarantineReasons(nextEval),
      };
    }

    // Freno anti-desperdicio: tras el intento 1, solo intentar el 2 si hubo progreso real
    if (attempt === 1 && maxRewrites >= 2) {
      const improvedScore = nextEval.externalScore > lastEval.externalScore;
      const fewerBlocking =
        (nextEval.blockingIssues?.length ?? 99) < (lastEval.blockingIssues?.length ?? 99);
      const fewerRepetition = nextEval.repetitionIssues.length < lastEval.repetitionIssues.length;
      if (!improvedScore && !fewerBlocking && !fewerRepetition) {
        lastEval = nextEval;
        break;
      }
    }

    lastEval = nextEval;
  }

  const finalVerdict: ExternalJudgeVerdict =
    input.isSensitiveNivelC && (lastEval.blockingIssues?.length ?? 0) > 0
      ? 'human_review_required'
      : lastEval.verdict;

  return {
    publishable: false,
    article: currentDraft,
    rewritten: rewriteAttempts > 0,
    pass1,
    pass2,
    pass3,
    rewriteAttempts,
    finalVerdict,
    quarantineReasons: collectQuarantineReasons(lastEval),
  };
}
