/**
 * Benchmark editorial automático determinista para evaluar la calidad periodística
 * de notas de Cholofino antes o después de publicación.
 *
 * Inspirado en estándares públicos de redacción (BBC Editorial Guidelines, Reuters
 * Handbook of Journalism, AP Stylebook, y prácticas de precisión local tipo Primicias/GK).
 *
 * NOTA: Esta puntuación detecta patrones, estructura, atribución y riesgos obvios;
 * nunca sustituye la verificación fáctica ni el juicio editorial humano.
 */

import {
  detectIntraArticleRepetition,
  detectKnownEntitySpellingErrors,
  detectStaleRecapAsBreaking,
} from './externalEditorialJudge.js';

export type EditorialIndicatorKey =
  | 'headlinePrecision'
  | 'leadClarity'
  | 'localContext'
  | 'sourceAttribution'
  | 'verifiableData'
  | 'structureAndScannability'
  | 'factualSeparation'
  | 'minorAndSensitiveSafety'
  | 'readability'
  | 'readerUtility';

export interface EditorialIndicatorResult {
  score: number;
  max: 10;
  status: 'pass' | 'warn' | 'fail';
  note: string;
}

export interface EditorialBenchmarkInput {
  title: string;
  summary: string;
  keyPoints?: string[];
  bodyParagraphs: string[];
  sections?: Array<{ heading: string; paragraphs: string[] }>;
  factBox?: Array<{ label: string; value: string }>;
  citizenImpact?: string;
  locationQuery?: string;
  category?: string;
  zone?: string;
  sources?: Array<{ name?: string; url?: string }>;
  publishedDateEc?: string;
}

export interface EditorialQualityBenchmarkReport {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D';
  requiresHumanReview: boolean;
  indicators: Record<EditorialIndicatorKey, EditorialIndicatorResult>;
  recommendations: string[];
  safetyFlags: string[];
  disclaimer: string;
}

export const EDITORIAL_BENCHMARK_DISCLAIMER =
  'La evaluación automática detecta patrones y vacíos estructurales; no sustituye la verificación fáctica ni el criterio editorial humano.';

const AI_CLICHES_RE = [
  /en un mundo cada vez m[aá]s/i,
  /no es solo\s+[^,.]+,\s*es\s+/i,
  /cabe destacar que/i,
  /sin lugar a dudas/i,
  /en este contexto/i,
  /en este sentido/i,
  /un hito hist[oó]rico/i,
  /revoluciona(?:r|n|do)?/i,
  /descubre c[oó]mo/i,
  /lo que nadie te cuenta/i,
  /te contamos todo/i,
];

const CLICKBAIT_RE = [
  /no vas a creer/i,
  /impactante video/i,
  /mira lo que pas[oó]/i,
  /urgente[!]{2,}/i,
  /imperdible/i,
  /secreto revelado/i,
];

const EXTERNAL_MEDIA_LEAK_RE =
  /\b(seg[uú]n\s+(?:el\s+mercurio|diario\s+el\s+mercurio|la\s+voz\s+del\s+tomebamba|telerama|primicias|el\s+universo|expreso|teleamazonas|ecuavisa))\b/i;

const OFFICIAL_ENTITY_RE =
  /\b(etapa(?:\s+ep)?|emov(?:\s+ep)?|emac(?:\s+ep)?|municipi[oa]\s+de\s+cuenca|alcald[ií]a|prefectura\s+del\s+azuay|polic[ií]a\s+nacional|dinased|fiscal[ií]a|bomberos|riesgos|sngr|inocar|inamhi|ministerio|arcotel|sri|iess|msp|tranv[ií]a|consejo\s+de\s+la\s+judicatura|cne|corte\s+constitucional|defensor[ií]a)\b/i;

const ATTRIBUTION_VERB_RE =
  /\b(inform[oó]|indic[oó]|se[ñn]al[oó]|precis[oó]|report[oó]|confirm[oó]|sostuvo|afirm[oó]|explic[oó]|detall[oó]|anunci[oó]|comunic[oó]|advirti[oó]|seg[uú]n)(?![a-záéíóúñ])/i;

const LOCAL_CUENCA_RE =
  /\b(cuenca|azuay|tomebamba|yanuncay|tarqui|mach[aá]ngara|molleturo|el\s+vecino|totoracocha|san\s+blas|san\s+sebasti[aá]n|sucre|gil\s+ram[ií]rez|huayna\s+c[aá]pac|bellavista|el\s+bat[aá]n|ca[ñn]aribamba|yanuncay|monay|ricaurte|ba[ñn]os|sayaus[ií]|san\s+joaqu[ií]n|turi|el\s+valle|nulti|ord[oó][ñn]ez\s+lasso|remigio\s+crespo|solano|huaynacapac|parque\s+calder[oó]n|feria\s+libre|terminal\s+terrestre|panamericana|gir[oó]n|gualaceo|paute|sig[s]?ig|santa\s+isabel|paute|camilo\s+ponce)\b/i;

const SENSITIVE_INCIDENT_RE =
  /\b(adolescente|menor\s+de\s+edad|ni[ñn][oa]|detenid[oa]|aprehendid[oa]|sospechos[oa]|arma\s+de\s+fuego|balacera|sicariato|homicidio|asesinato|femicidio|violaci[oó]n|abuso\s+sexual|secuestro|robo|asalto|siniestro|accidente\s+de\s+tr[aá]nsito|fallecid[oa])\b/i;

const MINOR_MENTION_RE =
  /\b(adolescente|menor\s+de\s+edad|ni[ñn][oa]\s+de\s+\d+\s+a[ñn]os|estudiante\s+de\s+\d+\s+a[ñn]os)\b/i;

const MINOR_NAMED_PATTERN_RE =
  /\b(?:adolescente|menor(?:\s+de\s+edad)?)\s+(?:identificad[oa]\s+como|llamad[oa]|de\s+nombre)\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+/i;

const PRESUMPTION_CUES_RE =
  /\b(presunt[oa]|habr[ií]a|seg[uú]n\s+reporte\s+preliminar|preliminar|investigaci[oó]n|aprehendid[oa]|sin\s+sentencia|por\s+confirmar|posible)\b/i;

const ECUADOR_PLATE_RE = /\b[A-Z]{3}-\d{3,4}\b/;

const MORBID_TERMS_RE =
  /\b(charco\s+de\s+sangre|desmembrad[oa]|sesos|agonizaba|cad[aá]ver\s+ensangrentado|video\s+expl[ií]cito|im[aá]genes\s+fuertes)\b/i;

const LOADED_OPINION_RE =
  /\b(indignante|escandaloso|inaceptable|vergonzoso|h[eé]roe|villano|brutalmente\s+merecido|criminal\s+confeso\s+sin\s+juicio)\b/i;

const ACTIONABLE_UTILITY_RE =
  /\b(horario|ruta\s+alterna|rutas\s+alternas|cierre|desv[ií]o|revisi[oó]n|requisito|tr[aá]mite|plazo|fecha\s+l[ií]mite|corte\s+de|suspensi[oó]n|atenci[oó]n|servicio|emergencia|ecu\s*911|l[ií]nea\s+\d+|revisar|evitar|tomar\s+precauciones|recomienda)\b/i;

function statusFromScore(score: number): 'pass' | 'warn' | 'fail' {
  if (score >= 7) return 'pass';
  if (score >= 4) return 'warn';
  return 'fail';
}

function countWords(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  return clean.split(/\s+/).length;
}

function joinArticleText(input: EditorialBenchmarkInput): string {
  const sectionText = (input.sections || [])
    .flatMap((s) => [s.heading, ...s.paragraphs])
    .join(' ');
  const factText = (input.factBox || []).map((f) => `${f.label}: ${f.value}`).join(' ');
  return [
    input.title,
    input.summary,
    ...(input.keyPoints || []),
    ...input.bodyParagraphs,
    sectionText,
    factText,
    input.citizenImpact || '',
  ]
    .filter(Boolean)
    .join(' ');
}

function gradeFromScore(score: number): 'A' | 'B' | 'C' | 'D' {
  if (score >= 85) return 'A';
  if (score >= 70) return 'B';
  if (score >= 55) return 'C';
  return 'D';
}

export function evaluateEditorialQuality(
  input: EditorialBenchmarkInput
): EditorialQualityBenchmarkReport {
  const recommendations: string[] = [];
  const safetyFlags: string[] = [];

  const title = (input.title || '').trim();
  const summary = (input.summary || '').trim();
  const body = (input.bodyParagraphs || []).filter((p) => p && p.trim().length > 0);
  const lead = body[0] || summary;
  const fullText = joinArticleText(input);
  const bodyOnly = body.join(' ');
  const totalWords = countWords(fullText);

  // 1. Headline precision
  let headlineScore = 10;
  const headlineNotes: string[] = [];
  if (title.length < 35) {
    headlineScore -= 4;
    headlineNotes.push('titular demasiado corto');
    recommendations.push('Ampliar el titular (55–95 caracteres) con lugar, entidad o impacto concreto.');
  } else if (title.length > 108) {
    headlineScore -= 3;
    headlineNotes.push('titular extenso');
    recommendations.push('Acortar el titular a menos de 105 caracteres para Google News y móvil.');
  }
  const lettersOnly = title.replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ]/g, '');
  const upperLetters = title.replace(/[^A-ZÁÉÍÓÚÑ]/g, '');
  if (lettersOnly.length >= 10 && upperLetters.length / lettersOnly.length > 0.65) {
    headlineScore -= 3;
    headlineNotes.push('exceso de mayúsculas');
    recommendations.push('Evitar titulares en mayúsculas sostenidas.');
  }
  if (CLICKBAIT_RE.some((re) => re.test(title))) {
    headlineScore -= 5;
    headlineNotes.push('patrón clickbait detectado');
    recommendations.push('Eliminar expresiones sensacionalistas o de cebo del titular.');
  }
  const refDateEc =
    input.publishedDateEc && /^\d{4}-\d{2}-\d{2}$/.test(input.publishedDateEc)
      ? input.publishedDateEc
      : '';
  const sectionParagraphSet = new Set(
    (input.sections || []).flatMap((s) => s.paragraphs.map((p) => p.trim()))
  );
  const judgeBodyParagraphs =
    sectionParagraphSet.size > 0
      ? body.filter((p) => !sectionParagraphSet.has(p.trim()))
      : body;
  const judgeInput = {
    title,
    summary,
    keyPoints: input.keyPoints,
    bodyParagraphs: judgeBodyParagraphs.length > 0 ? judgeBodyParagraphs : body,
    sections: input.sections,
    factBox: input.factBox,
    citizenImpact: input.citizenImpact,
  };
  const staleRecap = refDateEc ? detectStaleRecapAsBreaking(judgeInput, title, refDateEc) : { isStale: false };
  if (staleRecap.isStale) {
    headlineScore = Math.min(headlineScore, 4);
    headlineNotes.push(`hecho antiguo en presente (${staleRecap.newestEventDate || 'previo'})`);
    recommendations.push(
      staleRecap.reason || 'Reencuadrar titular en pasado o como balance/contexto.'
    );
  }
  headlineScore = Math.max(0, Math.min(10, headlineScore));

  // 2. Lead clarity
  let leadScore = 10;
  const leadWords = countWords(lead);
  const leadNotes: string[] = [];
  if (leadWords < 16) {
    leadScore -= 5;
    leadNotes.push('entrada insuficiente (<16 palabras)');
    recommendations.push('Desarrollar el primer párrafo con qué ocurrió, dónde, quién informa y qué cambia.');
  } else if (leadWords > 75) {
    leadScore -= 2;
    leadNotes.push('entrada sobrecargada (>75 palabras)');
    recommendations.push('Dividir el párrafo inicial para mejorar escaneo en móvil.');
  }
  if (!ATTRIBUTION_VERB_RE.test(lead) && !/\b(en|de|por|con|tras)\b/i.test(lead)) {
    leadScore -= 2;
    leadNotes.push('falta anclaje informativo');
  }
  leadScore = Math.max(0, Math.min(10, leadScore));

  // 3. Local context
  let localScore = 4;
  const localMatches = fullText.match(LOCAL_CUENCA_RE);
  if (localMatches && localMatches.length > 0) localScore += 4;
  if (input.locationQuery && input.locationQuery.trim().length >= 5) localScore += 2;
  else if (/\b(av\.?|avenida|calle|v[ií]a|km\s*\d+|sector|barrio|parroquia|cant[oó]n)\b/i.test(fullText)) {
    localScore += 1;
  }
  localScore = Math.min(10, localScore);
  if (localScore < 7) {
    recommendations.push('Añadir sector, avenida, parroquia o ubicación exacta cuando conste en las fuentes.');
  }

  // 4. Source attribution
  let sourceScore = 10;
  const sourceNotes: string[] = [];
  const hasOfficial = OFFICIAL_ENTITY_RE.test(fullText);
  const hasVerb = ATTRIBUTION_VERB_RE.test(fullText);
  const hasSourcesMeta = Array.isArray(input.sources) && input.sources.length > 0;
  if (!hasOfficial && !hasSourcesMeta) {
    sourceScore -= 5;
    sourceNotes.push('sin entidad oficial ni fuentes declaradas');
    recommendations.push('Registrar al menos una fuente verificable y nombrar el organismo o vocero oficial.');
  } else if (!hasVerb) {
    sourceScore -= 3;
    sourceNotes.push('faltan verbos de atribución');
  }
  if (EXTERNAL_MEDIA_LEAK_RE.test(fullText)) {
    sourceScore -= 4;
    sourceNotes.push('mención de medio externo dentro del cuerpo');
    recommendations.push('Mover la atribución a medios externos únicamente al bloque de fuentes.');
  }
  sourceScore = Math.max(0, Math.min(10, sourceScore));

  // 5. Verifiable data
  let dataScore = 1;
  const numericHits = fullText.match(/\b\d+(?:[.,:/-]\d+)*\b/g) || [];
  if (numericHits.length >= 5) dataScore += 5;
  else if (numericHits.length >= 3) dataScore += 3;
  else if (numericHits.length >= 2) dataScore += 2;
  else if (numericHits.length >= 1) dataScore += 1;
  const factCount = (input.factBox || []).length;
  if (factCount >= 4) dataScore += 4;
  else if (factCount >= 3) dataScore += 3;
  else if (factCount >= 1) dataScore += 1;
  dataScore = Math.min(10, dataScore);
  if (totalWords < 280 || numericHits.length < 2 || dataScore < 7) {
    recommendations.push(
      'Enriquecer la nota con cifras, fechas, montos, comparativas y al menos 4 datos verificables en factBox cuando consten en las fuentes.'
    );
  }

  // 6. Structure and scannability
  let structureScore = 0;
  if (body.length >= 4) structureScore += 4;
  else if (body.length >= 2) structureScore += 2;
  if ((input.sections || []).length >= 2) structureScore += 3;
  if ((input.keyPoints || []).length >= 2) structureScore += 2;
  if (totalWords >= 220) structureScore += 1;
  const repetitionFindings = detectIntraArticleRepetition(judgeInput);
  const repBlocks = repetitionFindings.filter((f) => f.code === 'intra_article_repetition');
  const genericImpactFinding = repetitionFindings.find((f) => f.code === 'generic_citizen_impact');
  if (repBlocks.length > 0) {
    structureScore = Math.max(0, structureScore - Math.min(6, repBlocks.length * 3));
    for (const r of repBlocks) recommendations.push(r.message);
  }
  structureScore = Math.min(10, structureScore);
  if (structureScore < 7) {
    recommendations.push('Organizar la nota con puntos clave, al menos 2 secciones temáticas y 4+ párrafos claros.');
  }

  // 7. Factual separation (facts vs statements vs opinion)
  let separationScore = 10;
  const sepNotes: string[] = [];
  const loadedHits = fullText.match(LOADED_OPINION_RE) || [];
  if (loadedHits.length > 0) {
    separationScore -= Math.min(6, loadedHits.length * 3);
    sepNotes.push('adjetivos valorativos detectados');
    recommendations.push('Eliminar adjetivos editorializantes y separar hechos comprobados de declaraciones.');
  }
  if (!hasVerb) {
    separationScore -= 3;
    sepNotes.push('falta distinguir declaraciones mediante atribución');
  }
  const isSensitive = SENSITIVE_INCIDENT_RE.test(fullText);
  if (isSensitive && !PRESUMPTION_CUES_RE.test(fullText)) {
    separationScore -= 3;
    sepNotes.push('falta calificar datos preliminares o presunción');
    recommendations.push('En sucesos o operativos, aclarar qué es preliminar y usar presunción de inocencia.');
  }
  const spellingErrors = detectKnownEntitySpellingErrors(judgeInput);
  if (spellingErrors.length > 0) {
    separationScore -= Math.min(6, spellingErrors.length * 3);
    sepNotes.push(`ortografía de entidad (${spellingErrors.map((e) => `${e.wrong}->${e.expected}`).join(', ')})`);
    for (const e of spellingErrors) recommendations.push(e.message);
  }
  separationScore = Math.max(0, Math.min(10, separationScore));

  // 8. Minor and sensitive safety
  let safetyScore = 10;
  const safetyNotes: string[] = [];
  if (MINOR_NAMED_PATTERN_RE.test(fullText)) {
    safetyScore = 0;
    safetyFlags.push('Posible identificación nominal de menor de edad.');
    recommendations.push('Retirar inmediatamente nombres o datos identificables de menores de edad.');
  } else if (MINOR_MENTION_RE.test(fullText) && !PRESUMPTION_CUES_RE.test(fullText)) {
    safetyScore -= 3;
    safetyFlags.push('Nota involucra menor de edad sin lenguaje de resguardo/presunción.');
    recommendations.push('Revisar manualmente el resguardo de identidad y contexto legal por presencia de menor.');
  }
  if (ECUADOR_PLATE_RE.test(fullText)) {
    safetyScore -= 4;
    safetyFlags.push('Posible placa vehicular expuesta.');
    recommendations.push('Eliminar placas de vehículos particulares antes de publicar.');
  }
  if (MORBID_TERMS_RE.test(fullText)) {
    safetyScore -= 4;
    safetyFlags.push('Lenguaje gráfico o morboso detectado.');
    recommendations.push('Suprimir descripciones gráficas o morbosas.');
  }
  safetyScore = Math.max(0, Math.min(10, safetyScore));

  // 9. Readability & anti-AI-cliché
  let readabilityScore = 10;
  const readNotes: string[] = [];
  const clicheMatches = AI_CLICHES_RE.filter((re) => re.test(fullText));
  if (clicheMatches.length > 0) {
    readabilityScore -= Math.min(9, clicheMatches.length * 3);
    readNotes.push(`${clicheMatches.length} cliché(s) de IA detectado(s)`);
    recommendations.push('Reescribir frases genéricas de IA en voz periodística directa.');
  }
  const sentences = bodyOnly.split(/[.!?]+/).map((s) => s.trim()).filter((s) => s.length > 5);
  const avgSentenceWords =
    sentences.length > 0 ? countWords(bodyOnly) / sentences.length : countWords(bodyOnly);
  if (avgSentenceWords > 34) {
    readabilityScore -= 3;
    readNotes.push(`oraciones muy largas (promedio ${Math.round(avgSentenceWords)} palabras)`);
    recommendations.push('Acortar oraciones para mantener ritmo ágil y claro.');
  }
  readabilityScore = Math.max(0, Math.min(10, readabilityScore));

  // 10. Reader utility
  let utilityScore = 4;
  if (input.citizenImpact && input.citizenImpact.trim().length >= 30) utilityScore += 3;
  if (ACTIONABLE_UTILITY_RE.test(fullText)) utilityScore += 3;
  if (genericImpactFinding) {
    utilityScore = Math.min(utilityScore, 5);
    recommendations.push(genericImpactFinding.message);
  }
  utilityScore = Math.min(10, utilityScore);
  if (utilityScore < 7) {
    recommendations.push('Añadir qué hacer o saber (horarios, plazos, trámites) solo si el dossier lo trae; si no, omitir citizenImpact.');
  }

  const indicators: Record<EditorialIndicatorKey, EditorialIndicatorResult> = {
    headlinePrecision: {
      score: headlineScore,
      max: 10,
      status: statusFromScore(headlineScore),
      note: headlineNotes.join('; ') || `Titular claro (${title.length} caracteres).`,
    },
    leadClarity: {
      score: leadScore,
      max: 10,
      status: statusFromScore(leadScore),
      note: leadNotes.join('; ') || `Entrada adecuada (${leadWords} palabras).`,
    },
    localContext: {
      score: localScore,
      max: 10,
      status: statusFromScore(localScore),
      note: localScore >= 7 ? 'Contexto local presente.' : 'Contexto hiperlocal débil.',
    },
    sourceAttribution: {
      score: sourceScore,
      max: 10,
      status: statusFromScore(sourceScore),
      note: sourceNotes.join('; ') || 'Atribución clara a fuentes/entidades.',
    },
    verifiableData: {
      score: dataScore,
      max: 10,
      status: statusFromScore(dataScore),
      note: `${numericHits.length} dato(s) numérico(s), ${factCount} ítem(s) en factBox.`,
    },
    structureAndScannability: {
      score: structureScore,
      max: 10,
      status: statusFromScore(structureScore),
      note: `${body.length} párrafo(s), ${(input.sections || []).length} sección(es), ${(input.keyPoints || []).length} punto(s) clave.`,
    },
    factualSeparation: {
      score: separationScore,
      max: 10,
      status: statusFromScore(separationScore),
      note: sepNotes.join('; ') || 'Separación adecuada entre hechos y versiones.',
    },
    minorAndSensitiveSafety: {
      score: safetyScore,
      max: 10,
      status: statusFromScore(safetyScore),
      note: safetyNotes.join('; ') || (safetyFlags.length > 0 ? safetyFlags.join(' ') : 'Sin alertas críticas.'),
    },
    readability: {
      score: readabilityScore,
      max: 10,
      status: statusFromScore(readabilityScore),
      note: readNotes.join('; ') || `Lectura fluida (~${Math.round(avgSentenceWords)} palabras/oración).`,
    },
    readerUtility: {
      score: utilityScore,
      max: 10,
      status: statusFromScore(utilityScore),
      note: utilityScore >= 7 ? 'Utilidad ciudadana clara.' : 'Poca orientación práctica para el lector.',
    },
  };

  const rawScore = Object.values(indicators).reduce((sum, item) => sum + item.score, 0);
  let score = rawScore;
  if (safetyFlags.length > 0) score = Math.min(score, 69);
  if (staleRecap.isStale) score = Math.min(score, 74);
  if (spellingErrors.length > 0) score = Math.min(score, 78);
  if (repBlocks.length > 0) score = Math.min(score, 82);
  const grade = gradeFromScore(score);
  const requiresHumanReview =
    safetyFlags.length > 0 ||
    safetyScore <= 7 ||
    score < 70 ||
    staleRecap.isStale ||
    spellingErrors.length > 0;

  return {
    score,
    grade,
    requiresHumanReview,
    indicators,
    recommendations: Array.from(new Set(recommendations)),
    safetyFlags,
    disclaimer: EDITORIAL_BENCHMARK_DISCLAIMER,
  };
}
