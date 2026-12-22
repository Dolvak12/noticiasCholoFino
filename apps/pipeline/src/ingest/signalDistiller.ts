import {
  isAzuayCanarStrict,
  isBureaucraticBoilerplate,
  isForeignCuencaSpainStory,
  isForeignNonEcuadorStory,
  isNonNewsUtilityPage,
  isPromotionalAdvertorial,
  normalizeForMatch,
  sanitizeText,
  scoreCuencaAzuayRelevance,
} from '@cholofino/shared';
import { deobfuscateSocialCrimeText } from './enricher.js';

export type DistilledSignalTier =
  | 'P0_CRIME_EMERGENCY'
  | 'P1_LOCAL_ALERT'
  | 'P2_SERVICE_OFFICIAL'
  | 'DROP_NOISE';

export type DistilledSignalOrigin = 'rsshub-social' | 'rsshub-telegram' | 'changedetection';

export interface DistilledSignalInput {
  title: string;
  summary: string;
  link: string;
  publishedAt: string;
  origin: DistilledSignalOrigin;
  nowMs?: number;
}

export interface DistilledSignalResult {
  accepted: boolean;
  tier: DistilledSignalTier;
  score: number;
  reasons: string[];
  cleanTitle: string;
  cleanSummary: string;
}

const MAX_SIGNAL_AGE_MS = 24 * 60 * 60 * 1000;
const MIN_ACCEPT_SCORE = 55;

const HTML_CHROME_NOISE_RE =
  /^(?:aceptar\s+(?:todas\s+las\s+)?cookies?|pol[ií]tica\s+de\s+privacidad|t[eé]rminos\s+y\s+condiciones|iniciar\s+sesi[oó]n|registrarse|todos\s+los\s+derechos\s+reservados|men[uú]\s+principal|buscar\s+en\s+el\s+sitio|saltar\s+al\s+contenido|s[ií]guenos\s+en|copyright\s*©?|©\s*\d{4}|leer\s+m[aá]s|ver\s+m[aá]s|inicio\s*>\s*)/i;

const CUENCA_STRICT_HOSTS_RE =
  /(?:^|\.)(?:bomberos\.gob\.ec|emov\.gob\.ec|guardiaciudadanacuenca\.gob\.ec|cronicacuenca\.com|cuenca\.gob\.ec|etapa\.net\.ec|centrosur\.gob\.ec)$/i;

const CUENCA_HYPERLOCAL_SPOT_RE =
  /\b(tomebamba|yanuncay|machangara|tarqui|molleturo|el cajas|cajas|turi|monay|ricaurte|banos|sayausi|quingeo|el valle|san joaquin|nulti|paccha|llacao|sinincay|sidcay|cumbe|santa ana|checa|chiquintad|chaucha|feria libre|el arenal|terminal terrestre|parque calderon|san blas|san sebastian|totoracocha|el vecino|bellavista|el batan|huayna capac|ordonez lasso|avenida espana|remigio crespo|solano|las americas|gran colombia|calle larga|gualaceo|paute|sigsig|giron|santa isabel|ponce enriquez|chordeleg|nabon|zona 6)\b/i;

const P0_CRIME_EMERGENCY_RE =
  /\b(sicariato|asesinat[oa]|asesinad[oa]|homicidio|femicidio|balacera|tiroteo|ataque\s+armad[oa]|impactos?\s+de\s+bala|balead[oa]s?|acribillad[oa]s?|arma\s+de\s+fuego|arma\s+blanca|cortopunzante[s]?|armad[oa]s?|fallecid[oa]|muerte\s+violenta|cuerpo\s+sin\s+vida|hallad[oa]s?\s+sin\s+vida|sin\s+signos\s+vitales|cad[aá]ver(?:es)?|crimen(?:es)?|secuestro|extorsion|vacuna[sd]?|linchamiento|justicia\s+por\s+mano\s+propia|allanamiento|dinased|carcel\s+de\s+turi|ponce\s+enriquez|incendio|rescate|deslizamiento|derrumbe|inundacion|accidente\s+de\s+transito|siniestro|atropell[oa]|choque|volcamiento|aprehend(?:id[oa]s?|io|ieron)|detenid[oa]s?|prision\s+preventiva|rob(?:o|os|ad[oa]s?|aron)|asalt(?:o|os|ad[oa]s?|aron)|abigeato)\b/i;

const P1_LOCAL_ALERT_SERVICE_RE =
  /\b(emov|etapa|centrosur|emac|corte\s+de\s+agua|corte\s+de\s+luz|suspension\s+de\s+agua|cierre\s+vial|via\s+molleturo|via\s+cuenca|ecu\s*911|bomberos|guardia\s+ciudadana|cacm[- ]?c|fiscalia|policia\s+nacional|operativo|alerta|lluvia[s]?|creciente|desvio|desvios|tranvia)\b/i;

const ONLY_TEMPLATE_CHROME_RE =
  /^(?:[\s|•·.,:-]*(?:cookies?|pol[ií]tica\s+de\s+privacidad|iniciar\s+sesi[oó]n|todos\s+los\s+derechos\s+reservados|men[uú]\s+principal|buscar\s+en\s+el\s+sitio|inicio|contacto|redes\s+sociales)[\s|•·.,:-]*)+$/i;

function cleanFragment(raw: string, maxLen: number): string {
  return sanitizeText(
    String(raw || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  ).slice(0, maxLen);
}

function isStrictCuencaHost(link: string): boolean {
  try {
    return CUENCA_STRICT_HOSTS_RE.test(new URL(link).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Destilador determinista de señal (<2ms CPU, 0 LLM, 0 VRAM):
 * filtra ruido social, menús HTML, Cuenca (España) y notas viejas antes del pipeline.
 */
export function distillBreakingSignal(input: DistilledSignalInput): DistilledSignalResult {
  const nowMs = input.nowMs ?? Date.now();
  const cleanTitle = cleanFragment(input.title, 180);
  const cleanSummary = cleanFragment(input.summary, 1400);
  const reasons: string[] = [];

  if (cleanTitle.length < 18) {
    return {
      accepted: false,
      tier: 'DROP_NOISE',
      score: 0,
      reasons: ['titular muy corto (<18 caracteres)'],
      cleanTitle,
      cleanSummary,
    };
  }

  if (
    ONLY_TEMPLATE_CHROME_RE.test(cleanTitle) ||
    (HTML_CHROME_NOISE_RE.test(cleanTitle) && cleanSummary.length < 60)
  ) {
    return {
      accepted: false,
      tier: 'DROP_NOISE',
      score: 0,
      reasons: ['ruido de plantilla HTML o aviso de cookies'],
      cleanTitle,
      cleanSummary,
    };
  }

  const pubMs = Date.parse(input.publishedAt);
  if (!Number.isFinite(pubMs)) {
    return {
      accepted: false,
      tier: 'DROP_NOISE',
      score: 0,
      reasons: ['fecha inválida'],
      cleanTitle,
      cleanSummary,
    };
  }
  const ageMs = nowMs - pubMs;
  if (ageMs > MAX_SIGNAL_AGE_MS || ageMs < -3 * 60 * 60 * 1000) {
    return {
      accepted: false,
      tier: 'DROP_NOISE',
      score: 0,
      reasons: ['fuera de ventana de frescura (24h)'],
      cleanTitle,
      cleanSummary,
    };
  }

  if (isForeignCuencaSpainStory(cleanTitle, cleanSummary, input.link)) {
    return {
      accepted: false,
      tier: 'DROP_NOISE',
      score: 0,
      reasons: ['falso positivo geográfico Cuenca (España)'],
      cleanTitle,
      cleanSummary,
    };
  }

  if (isForeignNonEcuadorStory(cleanTitle, cleanSummary, input.link)) {
    return {
      accepted: false,
      tier: 'DROP_NOISE',
      score: 0,
      reasons: ['nota internacional fuera de Ecuador'],
      cleanTitle,
      cleanSummary,
    };
  }

  if (isBureaucraticBoilerplate(cleanTitle, cleanSummary)) {
    return {
      accepted: false,
      tier: 'DROP_NOISE',
      score: 0,
      reasons: ['boletín burocrático o LOTAIP'],
      cleanTitle,
      cleanSummary,
    };
  }

  if (isPromotionalAdvertorial(cleanTitle, cleanSummary)) {
    return {
      accepted: false,
      tier: 'DROP_NOISE',
      score: 0,
      reasons: ['contenido promocional o publinota'],
      cleanTitle,
      cleanSummary,
    };
  }

  if (isNonNewsUtilityPage(cleanTitle, cleanSummary)) {
    return {
      accepted: false,
      tier: 'DROP_NOISE',
      score: 0,
      reasons: ['página de utilidad estática o directorio'],
      cleanTitle,
      cleanSummary,
    };
  }

  const combined = `${cleanTitle} ${cleanSummary}`;
  const deobfuscated = deobfuscateSocialCrimeText(combined);
  const folded = normalizeForMatch(deobfuscated);
  const localScore = scoreCuencaAzuayRelevance(combined);
  const fromStrictCuencaSite =
    input.origin === 'changedetection' && isStrictCuencaHost(input.link);
  const isCanarAustro = isAzuayCanarStrict(combined);

  if (localScore < 2 && !fromStrictCuencaSite && !isCanarAustro) {
    return {
      accepted: false,
      tier: 'DROP_NOISE',
      score: 10,
      reasons: ['sin señal territorial de Cuenca/Azuay'],
      cleanTitle,
      cleanSummary,
    };
  }

  let score = 0;
  if (localScore >= 2) {
    score += 35;
    reasons.push('territorio_cuenca_azuay');
  } else if (fromStrictCuencaSite) {
    score += 30;
    reasons.push('dominio_institucional_cuenca');
  } else if (isCanarAustro) {
    score += 35;
    reasons.push('territorio_canar_austro');
  }

  if (CUENCA_HYPERLOCAL_SPOT_RE.test(folded)) {
    score += 15;
    reasons.push('sector_o_via_hiperlocal');
  }

  let tier: DistilledSignalTier = 'DROP_NOISE';
  if (P0_CRIME_EMERGENCY_RE.test(deobfuscated)) {
    score += 40;
    tier = 'P0_CRIME_EMERGENCY';
    reasons.push('cronica_roja_o_emergencia');
  } else if (P1_LOCAL_ALERT_SERVICE_RE.test(folded)) {
    score += 25;
    tier = input.origin === 'changedetection' ? 'P2_SERVICE_OFFICIAL' : 'P1_LOCAL_ALERT';
    reasons.push('alerta_o_servicio_local');
  }

  if (
    localScore < 2 &&
    !fromStrictCuencaSite &&
    isCanarAustro &&
    tier !== 'P0_CRIME_EMERGENCY'
  ) {
    return {
      accepted: false,
      tier: 'DROP_NOISE',
      score: 15,
      reasons: ['canar_solo_p0_emergencia_violencia'],
      cleanTitle,
      cleanSummary,
    };
  }

  if (ageMs <= 3 * 60 * 60 * 1000) {
    score += 10;
    reasons.push('frescura_3h');
  } else if (ageMs <= 12 * 60 * 60 * 1000) {
    score += 5;
    reasons.push('frescura_12h');
  }

  score = Math.min(100, score);
  const accepted = score >= MIN_ACCEPT_SCORE && tier !== 'DROP_NOISE';
  if (!accepted) {
    reasons.push(`score_insuficiente(${score}<${MIN_ACCEPT_SCORE})`);
  }

  return {
    accepted,
    tier: accepted ? tier : 'DROP_NOISE',
    score,
    reasons,
    cleanTitle,
    cleanSummary,
  };
}

function normalizeLineForDiff(line: string): string {
  return line
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const DATE_ONLY_OR_COUNTER_RE =
  /^(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{1,2}:\d{2}(?::\d{2})?|\d+\s+(?:comentarios?|vistas?|likes?|compartidos?))$/i;

/**
 * Extrae únicamente las líneas genuinamente nuevas de un snapshot HTML/texto
 * de changedetection.io comparando contra el snapshot anterior y descartando menús/cookies.
 */
export function extractNewLinesFromHtmlDiff(
  latestText: string,
  previousText?: string
): string[] {
  const prevSet = new Set(
    String(previousText || '')
      .split(/\r?\n/)
      .map(normalizeLineForDiff)
      .filter((l) => l.length >= 16)
      .map((l) => l.toLowerCase())
  );

  const seen = new Set<string>();
  const added: string[] = [];
  for (const rawLine of String(latestText || '').split(/\r?\n/)) {
    const line = normalizeLineForDiff(rawLine);
    if (line.length < 24 || line.length > 320) continue;
    if (HTML_CHROME_NOISE_RE.test(line) || DATE_ONLY_OR_COUNTER_RE.test(line)) continue;
    const key = line.toLowerCase();
    if (prevSet.has(key) || seen.has(key)) continue;
    seen.add(key);
    added.push(line);
    if (added.length >= 5) break;
  }
  return added;
}
