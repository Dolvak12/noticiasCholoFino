import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import type { RewrittenArticle } from './paraphraser.js';

const AI_SLOP_PATTERNS: RegExp[] = [
  /en un mundo cada vez m[aá]s/i,
  /no es solo .{3,40}, sino/i,
  /cabe destacar que/i,
  /sin lugar a dudas/i,
  /un hito hist[oó]rico/i,
  /en este sentido,/i,
  /descubre c[oó]mo/i,
];

const HIGH_RISK_DEFAMATION_TERMS = [
  'narcotraficante',
  'sicario',
  'violador',
  'estafador',
  'corrupto confeso',
];

const ECUADOR_GEO_REGEX =
  /\b(cuenca|azuay|ecuador|ecuatorian[oa]s?|quito|guayaquil|loja|canar|morona|el oro|manabi|guayas|pichincha|tungurahua|ambato|machala|manta|portoviejo|riobamba|ibarra|esmeraldas|galapagos|austro|tomebamba|etapa|emov|centrosur|sri|iess|cne|cpccs|ecu\s?911|asamblea nacional|presidencia|arcsa|bde|tranvia|deportivo cuenca|ligapro|gualaceo|paute|giron|banos|ricaurte|sayausi|totoracocha|cuencan[oa]s?)\b/i;

const CUENCA_STRONG_TERMS =
  /\b(cuenca|cuencan[oa]s?|azuay|azuay[oa]s?|gualaceo|paute|sigsig|giron|santa isabel|camilo ponce enriquez|ponce enriquez|chordeleg|nabon|ona|san fernando|pucara|guachapala|el pan|sevilla de oro|banos|ricaurte|sayausi|totoracocha|yanuncay|monay|challuabamba|el valle|san joaquin|tarqui|cumbe|nulti|paccha|llacao|sinincay|sidcay|victoria del portete|turi|parque calderon|cajas|molleturo|cuenca-giron|cuenca-azogues|cuenca-molleturo|austro|tomebamba|machangara|etapa ep|etapa|emov|centrosur|tranvia de cuenca|tranvia|deportivo cuenca|morlaco|ucuenca|universidad de cuenca|prefectura del azuay|alcaldia de cuenca|remigio crespo|solano|huayna capac|feria libre|el arenal|ordonez lasso|americas)\b/gi;

const HIGH_IMPACT_NATIONAL_REGEX =
  /\b(corte[s]? de luz|apagon|cenace|mazar|paute|sri|iva\b|impuesto|iess|salario basico|sueldo basico|decreto ejecutivo|estado de excepcion|toque de queda|emergencia nacional|seguridad nacional|asamblea nacional|presidencia de la republica|daniel noboa|elecciones|consulta popular|seleccion de ecuador|la tri|ligapro|combustibles|gasolina|subsidio|ministerio de salud|alerta sanitaria|corte constitucional)\b/i;

const OTHER_CITY_HYPERLOCAL_REGEX =
  /\b(en quito|municipio de quito|alcaldia de quito|metro de quito|fiestas de quito|avenida amazonas|en guayaquil|municipio de guayaquil|alcaldia de guayaquil|metrov[ií]a|en manta|en ambato|en machala|en santo domingo|en portoviejo|en esmeraldas|en ibarra|en riobamba|balzar|colimes|palestina|daule|milagro|babahoyo|quevedo|salitre|yaguachi|duran|samborondon|guayas)\b/i;

const HYDROGRAPHIC_BASIN_REGEX =
  /\b(?:la\s+)?cuenca\s+(?:del\s+(?:guayas|daule|babahoyo|jubones|esmeraldas|amazonas|napo|pastaza|mira|santiago|chone|portoviejo|cayambe|vinces|macul|pula)|hidrografica|alta|media|baja|fluvial)\b/gi;

const BUREAUCRATIC_BOILERPLATE_REGEX =
  /\b(donativos oficiales|donativos y protocolares|registro de activos de informacion|matriz lotaip|lotaip|rendicion de cuentas formulario|resolucion administrativa|resoluciones de delegacion|delegacion administrativa|procesos? de contratacion|actas de sesion ordinaria|convocatoria a concurso de meritos|infima cuantia)\b/i;

const PROMOTIONAL_ADVERTORIAL_REGEX =
  /\b(campana navidena|black friday|cyber monday|sorteo promocional|dinamica promocional|promocion imperdible|descuentos? de hasta|lanza su nueva coleccion|presenta su nueva linea|publinota|contenido patrocinado|etafashion|de prati|el minuto dorado|gana premios comprando|cupones de descuento|vertiv|centros? de datos|huella de calidad|reposteria|recetas? de fin de ano|presenta tecnologia|premio empresarial|publirreportaje|gastronomia de fin de ano)\b/i;

const FB_ENGAGEMENT_BAIT_PATTERNS: RegExp[] = [
  /dale\s+like\s+si/i,
  /comparte\s+si/i,
  /comenta\s+["']?s[ií]/i,
  /etiqueta\s+a\s+un\s+amigo/i,
];

function normalizeForMatch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function stripHydrographicCuenca(norm: string): string {
  return norm.replace(HYDROGRAPHIC_BASIN_REGEX, ' zona_fluvial ');
}

export function isEcuadorRelevant(text: string): boolean {
  return ECUADOR_GEO_REGEX.test(normalizeForMatch(text));
}

export function isBureaucraticBoilerplate(title: string, summary = ''): boolean {
  return BUREAUCRATIC_BOILERPLATE_REGEX.test(normalizeForMatch(`${title} ${summary.slice(0, 400)}`));
}

export function isPromotionalAdvertorial(title: string, summary = ''): boolean {
  return PROMOTIONAL_ADVERTORIAL_REGEX.test(normalizeForMatch(`${title} ${summary.slice(0, 500)}`));
}

export function isHighImpactNational(text: string): boolean {
  const norm = normalizeForMatch(text);
  return HIGH_IMPACT_NATIONAL_REGEX.test(norm) && !OTHER_CITY_HYPERLOCAL_REGEX.test(norm);
}

export function scoreCuencaAzuayRelevance(text: string, defaultZone?: string): number {
  const norm = stripHydrographicCuenca(normalizeForMatch(text));
  const matches = norm.match(CUENCA_STRONG_TERMS);
  let score = matches ? new Set(matches.map((m) => m.toLowerCase())).size * 2 : 0;
  if (defaultZone === 'Cuenca' || defaultZone === 'Azuay') {
    score += 2;
  }
  return score;
}

export function isCuencaAzuayOrHighImpact(raw: {
  title: string;
  rawSummary: string;
  defaultZone: string;
  sourceType?: string;
}): { accepted: boolean; localScore: number; reason?: string } {
  const text = `${raw.title} ${raw.rawSummary.slice(0, 900)}`;
  if (isBureaucraticBoilerplate(raw.title, raw.rawSummary)) {
    return {
      accepted: false,
      localScore: 0,
      reason: 'Boletín administrativo/LOTAIP sin interés informativo ciudadano',
    };
  }

  if (isPromotionalAdvertorial(raw.title, raw.rawSummary)) {
    return {
      accepted: false,
      localScore: 0,
      reason: 'Publinota o campaña comercial sin valor informativo ciudadano',
    };
  }

  const norm = normalizeForMatch(text);
  const normForLocal = stripHydrographicCuenca(norm);
  const explicitLocalMatches = normForLocal.match(CUENCA_STRONG_TERMS);
  const explicitLocalHits = explicitLocalMatches ? explicitLocalMatches.length : 0;
  if (OTHER_CITY_HYPERLOCAL_REGEX.test(norm) && explicitLocalHits === 0) {
    return { accepted: false, localScore: 0, reason: 'Nota hiperlocal de otra ciudad fuera del Azuay' };
  }

  const localScore = scoreCuencaAzuayRelevance(text, raw.defaultZone);
  if (explicitLocalHits > 0 || localScore >= 2) {
    return { accepted: true, localScore };
  }

  if (!isEcuadorRelevant(text) && raw.sourceType !== 'official') {
    return { accepted: false, localScore, reason: 'Nota internacional fuera de Ecuador' };
  }

  if (isHighImpactNational(text)) {
    return { accepted: true, localScore };
  }

  return {
    accepted: false,
    localScore,
    reason: 'Sin mención directa a Cuenca/Azuay ni impacto nacional prioritario',
  };
}

export interface GuardResult {
  approved: boolean;
  reason?: string;
}

/**
 * Compuerta editorial automática para evitar publicación desatendida con clichés IA,
 * contenido vacío o riesgo legal sin respaldo oficial directo (.gob.ec).
 */
export function evaluateEditorialGuard(
  raw: RawNewsItem,
  article: RewrittenArticle
): GuardResult {
  const fullText = [article.title, article.summary, ...article.bodyParagraphs].join(' ');

  if (isBureaucraticBoilerplate(article.title, article.summary)) {
    return { approved: false, reason: 'Boletín burocrático/LOTAIP descartado' };
  }

  if (isPromotionalAdvertorial(article.title, article.summary)) {
    return { approved: false, reason: 'Publinota o campaña comercial descartada' };
  }

  for (const pattern of FB_ENGAGEMENT_BAIT_PATTERNS) {
    if (pattern.test(article.fbCaption || '')) {
      return { approved: false, reason: `Detectado engagement bait en fbCaption: ${pattern.source}` };
    }
  }

  const bodyText = [
    ...article.bodyParagraphs,
    ...(article.sections || []).flatMap((s) => s.paragraphs),
  ].join(' ');
  const bodyWords = bodyText.trim().split(/\s+/).filter(Boolean).length;

  if (fullText.length < 180 || bodyWords < 160) {
    return { approved: false, reason: 'Contenido demasiado corto (<160 palabras, regla anti-thin)' };
  }

  if (raw.sourceType !== 'official' && !isEcuadorRelevant(fullText)) {
    return {
      approved: false,
      reason: 'Noticia internacional sin relación directa con Ecuador o Cuenca',
    };
  }

  for (const pattern of AI_SLOP_PATTERNS) {
    if (pattern.test(fullText)) {
      return { approved: false, reason: `Detectado patrón de cliché IA: ${pattern.source}` };
    }
  }

  const isGobEc = raw.link.includes('.gob.ec');
  const lower = fullText.toLowerCase();
  if (!isGobEc && HIGH_RISK_DEFAMATION_TERMS.some((t) => lower.includes(t))) {
    return {
      approved: false,
      reason: 'Término penal sensible sin respaldo directo de dominio .gob.ec',
    };
  }

  return { approved: true };
}

export function sendToQuarantine(
  repoRoot: string,
  slug: string,
  reason: string,
  payload: unknown
): string {
  const dir = resolve(repoRoot, 'apps/pipeline/quarantine');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const file = resolve(dir, `${slug || Date.now()}.json`);
  writeFileSync(
    file,
    JSON.stringify({ quarantinedAt: new Date().toISOString(), reason, payload }, null, 2),
    'utf-8'
  );
  return file;
}
