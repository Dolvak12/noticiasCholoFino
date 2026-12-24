import type { RewrittenArticle } from '../ai/paraphraser.js';
import { raices } from './redaccion.js';

export interface FrenoCalidadInput {
  article: RewrittenArticle;
  sourceName: string;
  rawTitle?: string;
  rawSummary?: string;
}

export interface FrenoCalidadResult {
  aprobada: boolean;
  motivos: string[];
}

const ETIQUETA_INTERNA_FUENTE_RE = /\((?:api|rsshub|scrapeatlas|wp|rss)\)/i;

const GENERIC_TOPIC_ROOTS = new Set([
  'cuenc', 'azuay', 'canar', 'ecuad', 'ciuda', 'munic', 'admin', 'gesti',
  'autor', 'entid', 'insti', 'servi', 'publi', 'infor', 'repor', 'preli',
  'actua', 'estad', 'fecha', 'meses', 'enero', 'febre', 'marzo', 'abril',
  'mayo', 'junio', 'julio', 'agost', 'septi', 'octub', 'novie', 'dicie',
  'medid', 'contr', 'norma', 'secto', 'zonas', 'pers', 'perso', 'ciud',
  'hacer', 'sobre', 'entre', 'desde', 'hasta', 'según', 'segun', 'durat',
  'duran', 'nuev', 'nuevo', 'nueva', 'tambi', 'adema', 'donde', 'quien',
  'cual', 'todos', 'todas', 'otros', 'otras', 'haber', 'estar', 'tener',
  'poder', 'deber', 'busca', 'sigue', 'manti', 'reali', 'indic', 'senal',
  'confi', 'preci', 'aclar', 'detal', 'parte', 'punto', 'hecho', 'forma',
  'casos', 'momen', 'valor', 'total', 'anual', 'diari', 'opera', 'sistem',
  'recurso', 'proye', 'fines', 'impact', 'riesg', 'segur',
]);

const STANDARD_SECTION_HEADINGS_RE =
  /\b(operativo|desarrollo|atencion|emergencia|recomendacion|prevencion|contexto|antecedente|canal de reclamo|tramite|horario|ruta alterna|alternativa|cierre|apertura|restriccion|detalle|medida|vigencia|investigacion|verificacion|saldo|pago|reclamo|servicio|explicacion)\b/;

const DISTINCT_SECOND_STORY_RE =
  /\b(tranvia|tranviari[oa]s?|laudo(?:s)? arbitrales?|pasajeros diarios|deficit operativo|buses electricos|linea 100|estadio|ligapro|deportivo cuenca|elecciones|corte de agua|tasa de recoleccion|licencia de conducir|matricula vehicular|pico y placa|paro nacional|sri|iess|cpe|cpccs|mineria ilegal)\b/;

const FILLER_VALUE_RE =
  /^(?:n\/?a|s\/?d|sin\s+datos?|sin\s+informacion|por\s+confirmar|no\s+aplica|pendiente|dato\s+general|varios|desconocido|none|null|tbd|-+|\.+)$/i;

const ENTITY_MISCONCEPTIONS: Array<{
  pattern: RegExp;
  motivo: string;
}> = [
  {
    pattern:
      /\bemac(?:\s+ep)?\b[^.]{0,90}\b(?:agua potable|alcantarillado)\b|\b(?:agua potable|alcantarillado)\b[^.]{0,90}\bemac(?:\s+ep)?\b/,
    motivo: 'Error factual de entidad: EMAC EP es la Empresa Pública Municipal de Aseo de Cuenca, no de agua potable ni alcantarillado.',
  },
  {
    pattern:
      /\bemac(?:\s+ep)?\b[^.]{0,60}\b(?:entidad|empresa)\s+estatal\b/,
    motivo: 'Error factual de entidad: EMAC EP es una empresa municipal, no estatal.',
  },
  {
    pattern:
      /\betapa(?:\s+ep)?\b[^.]{0,80}\b(?:aseo|recoleccion de basura)\b|\b(?:aseo|recoleccion de basura)\b[^.]{0,80}\betapa(?:\s+ep)?\b/,
    motivo: 'Error factual de entidad: ETAPA EP gestiona agua potable, alcantarillado y telecomunicaciones, no aseo.',
  },
  {
    pattern:
      /\betapa(?:\s+ep)?\b[^.]{0,60}\b(?:entidad|empresa)\s+estatal\b/,
    motivo: 'Error factual de entidad: ETAPA EP es una empresa municipal, no estatal.',
  },
  {
    pattern:
      /\bemov(?:\s+ep)?\b[^.]{0,80}\b(?:agua potable|alcantarillado|aseo|recoleccion de basura)\b/,
    motivo: 'Error factual de entidad: EMOV EP gestiona movilidad y tránsito, no agua potable ni aseo.',
  },
  {
    pattern:
      /\bemov(?:\s+ep)?\b[^.]{0,60}\b(?:entidad|empresa)\s+estatal\b/,
    motivo: 'Error factual de entidad: EMOV EP es una empresa municipal, no estatal.',
  },
];

const SPEAKER_ROLE_RE =
  /\b(?:gerente(?:\s+general)?|alcalde|alcaldesa|prefecto|prefecta|vicealcalde|vicealcaldesa|director|directora|subdirector|subdirectora|comandante|jefe|jefa|ministro|ministra|viceministro|viceministra|fiscal(?:\s+general)?|vocero|vocera|presidente|presidenta|vicepresidente|concejal|concejala|coordinador|coordinadora|gobernador|gobernadora|subsecretario|subsecretaria|secretario|secretaria|coronel|general|teniente|capitan|mayor|sargento|representante|directivo|directiva|titular|rector|rectora|abogado|abogada|juez|jueza|comisario|comisaria)\b/i;

const INSTITUTIONAL_SUBJECT_RE =
  /\b(?:policia|fuerzas armadas|ejercito|bomberos|ecu\s?911|municipio|alcaldia|prefectura|fiscalia|ministerio|asamblea|gobierno|entidad|empresa|administracion|autoridades|organismo|institucion|dependencia|corte|tribunal|contraloria|snai|sngr|inamhi|emov|etapa|emac|centrosur|farmasol|guardia ciudadana|reporte|informe|boletin|comunicado|sistema)\b/i;

const PERSONAL_DECL_VERB_RE =
  /\b([A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+){0,2})\s+(?:declar[oó]|manifest[oó]|expres[oó]|calific[oó]|intervino|asegur[oó]|afirm[oó]|sostuvo|enfatiz[oó]|explic[oó])\b/g;

const NAMED_PERSON_WITH_ROLE_RE =
  /\b[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+)?\s*,?\s*(?:el|la)?\s*(?:gerente|alcalde|alcaldesa|prefecto|prefecta|vicealcalde|vicealcaldesa|director|directora|subdirector|subdirectora|comandante|jefe|jefa|ministro|ministra|viceministro|viceministra|fiscal|vocero|vocera|presidente|presidenta|vicepresidente|concejal|concejala|coordinador|coordinadora|gobernador|gobernadora|subsecretario|subsecretaria|secretario|secretaria|coronel|general|teniente|capitan|mayor|sargento|representante|directivo|directiva|rector|rectora|abogado|abogada|juez|jueza|comisario|comisaria)\b|\b(?:gerente|alcalde|alcaldesa|prefecto|prefecta|vicealcalde|vicealcaldesa|director|directora|comandante|jefe|jefa|ministro|ministra|fiscal|vocero|vocera|presidente|presidenta|concejal|concejala|coordinador|coordinadora|gobernador|gobernadora|secretario|secretaria|coronel|teniente|capitan|mayor|sargento|representante|rector|rectora)\s+(?:general\s+|municipal\s+|provincial\s+|nacional\s+|de\s+(?:la\s+|el\s+)?[A-ZÁÉÍÓÚÑa-záéíóúñ]+\s+)?[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+/;

const NAMED_ROLE_REVERSE_RE =
  /\b[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+,\s+[^.;]{0,40}\b(?:gerente|alcalde|alcaldesa|prefecto|prefecta|director|directora|comandante|jefe|jefa|ministro|ministra|fiscal|vocero|vocera|presidente|presidenta|concejal|concejala|coordinador|coordinadora|gobernador|gobernadora|secretario|secretaria|coronel|teniente|capitan|representante|rector|rectora)\b/i;

function norm(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function topicRoots(text: string): Set<string> {
  const out = new Set<string>();
  for (const r of raices(text)) {
    if (r.length >= 4 && !GENERIC_TOPIC_ROOTS.has(r)) {
      out.add(r);
    }
  }
  return out;
}

function sharedCount(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n;
}

const SPANISH_NUM_WORDS: Record<string, string> = {
  cero: '0', un: '1', uno: '1', una: '1', dos: '2', tres: '3', cuatro: '4',
  cinco: '5', seis: '6', siete: '7', ocho: '8', nueve: '9', diez: '10',
  once: '11', doce: '12', trece: '13', catorce: '14', quince: '15',
  veinte: '20', treinta: '30', cuarenta: '40', cincuenta: '50', cien: '100',
};

function extractNumbersNormalized(text: string): string[] {
  const n = norm(text);
  const digits = (n.match(/\b\d+(?:[.,]\d+)?\b/g) || []).map((m) => m.replace(/[.,]/g, ''));
  const words = (n.match(/\b(?:cero|uno|una|un|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|veinte|treinta|cuarenta|cincuenta|cien)\b/g) || [])
    .map((w) => SPANISH_NUM_WORDS[w]!)
    .filter(Boolean);
  return [...new Set([...digits, ...words])].filter((m) => m.length >= 1);
}

function extractCoreTopicTerms(text: string): Set<string> {
  const out = new Set<string>();
  const matches = norm(text).match(DISTINCT_SECOND_STORY_RE.source ? new RegExp(DISTINCT_SECOND_STORY_RE.source, 'gi') : /$^/g);
  if (matches) {
    for (const m of matches) out.add(m.trim());
  }
  return out;
}

function hasSecondStorySignal(coreText: string, chunkText: string): string | null {
  const coreNorm = norm(coreText);
  const chunkNorm = norm(chunkText);
  const chunkTerms = extractCoreTopicTerms(chunkNorm);
  for (const term of chunkTerms) {
    if (!coreNorm.includes(term)) {
      return term;
    }
  }
  return null;
}

function hasNamedSpeakerWithRole(text: string, factBox: Array<{ label: string; value: string }>): boolean {
  const hay = text;
  if (NAMED_PERSON_WITH_ROLE_RE.test(hay) || NAMED_ROLE_REVERSE_RE.test(hay)) {
    return true;
  }
  for (const row of factBox) {
    const labelNorm = norm(row.label);
    if (/\b(vocero|autoridad|funcionario|declarante|entrevistado)\b/.test(labelNorm)) {
      const hasTwoCaps = /\b[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+\b/.test(row.value);
      if (hasTwoCaps && SPEAKER_ROLE_RE.test(norm(row.value))) {
        return true;
      }
    }
  }
  return false;
}

function detectUnattributedPersonalDeclaration(text: string): string | null {
  const directQuotes = text.match(/(?:«[^»]{20,}»|"[^"]{20,}"|“[^”]{20,}”)/g) || [];
  if (directQuotes.length > 0) {
    return 'cita textual';
  }
  PERSONAL_DECL_VERB_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PERSONAL_DECL_VERB_RE.exec(text)) !== null) {
    const subject = m[1] || '';
    const before = text.slice(Math.max(0, m.index - 35), m.index);
    const subjNorm = norm(`${before} ${subject}`);
    if (INSTITUTIONAL_SUBJECT_RE.test(subjNorm)) continue;
    // Ignorar encabezados de inicio de oración con palabra común como "El" / "La" / "Según"
    if (/^(?:el|la|los|las|un|una|esta|este|ese|esa|segun|tambien|ademas|luego|tras|ante)$/i.test(subject.trim())) {
      const prevSentenceTail = text.slice(Math.max(0, m.index - 45), m.index);
      if (INSTITUTIONAL_SUBJECT_RE.test(norm(prevSentenceTail))) continue;
    }
    if (/^(?:ciudadano|morador|vecino|testigo|usuario|directivo|funcionario|autoridad|vocero)$/i.test(norm(subject.trim()))) {
      return `declaración atribuida genéricamente ("${subject.trim()}")`;
    }
    if (/\s/.test(subject.trim())) {
      return `declaración personal ("${subject.trim()}")`;
    }
  }
  return null;
}

/**
 * Freno de calidad previo a publicación (retiene en cuarentena sin borrar).
 * Detecta: etiquetas internas en fuente, mezcla de noticias sin relación,
 * datos de relleno o cifras clave ajenas, errores de identidad en empresas
 * municipales de Cuenca y declaraciones personales sin nombre y cargo.
 */
export function evaluarFrenoCalidad(input: FrenoCalidadInput): FrenoCalidadResult {
  const { article, sourceName } = input;
  const motivos: string[] = [];

  // 1. Etiquetas internas en el nombre de fuente
  if (ETIQUETA_INTERNA_FUENTE_RE.test(sourceName || '')) {
    motivos.push(`La fuente expone una etiqueta interna no apta para lectura pública: "${sourceName}".`);
  }

  const coreText = `${article.title} ${article.summary}`;
  const coreRoots = topicRoots(coreText);
  const fullBodyText = [
    ...article.bodyParagraphs,
    ...(article.sections ?? []).flatMap((s) => [s.heading, ...s.paragraphs]),
  ].join('\n');
  const fullText = `${coreText}\n${fullBodyText}\n${(article.keyPoints ?? []).join('\n')}`;
  const fullTextNorm = norm(fullText);
  const factBox = article.factBox ?? [];

  // 2. Mezcla de dos noticias sin relación
  const sections = article.sections ?? [];
  for (const sec of sections) {
    const headingNorm = norm(sec.heading);
    const secText = `${sec.heading} ${sec.paragraphs.join(' ')}`;
    const secRoots = topicRoots(secText);
    const shared = sharedCount(coreRoots, secRoots);
    const secondTopic = hasSecondStorySignal(coreText, secText);
    if (secondTopic && shared === 0) {
      motivos.push(
        `Posible mezcla de dos noticias: la sección "${sec.heading}" introduce "${secondTopic}" sin relación con el titular.`
      );
    } else if (
      shared === 0 &&
      !STANDARD_SECTION_HEADINGS_RE.test(headingNorm) &&
      /\b(?:\d+[.,]\d+|\d+\s*(?:millon(?:es)?|mil|dolares|usd|pasajeros|%))\b/i.test(norm(secText))
    ) {
      motivos.push(
        `Posible mezcla de dos noticias: la sección "${sec.heading}" aporta cifras ajenas sin compartir el tema del titular.`
      );
    }
  }

  // Párrafos del cuerpo posteriores a la entrada
  for (let i = 1; i < article.bodyParagraphs.length; i++) {
    const p = article.bodyParagraphs[i] || '';
    const pRoots = topicRoots(p);
    const shared = sharedCount(coreRoots, pRoots);
    const secondTopic = hasSecondStorySignal(coreText, p);
    if (secondTopic && shared === 0) {
      motivos.push(
        `Posible mezcla de dos noticias en el cuerpo: aparece "${secondTopic}" sin relación con el titular.`
      );
      break;
    }
  }

  // 3. Datos de relleno o cifras clave ajenas al hecho
  const coreNumbersText = [
    article.title,
    article.summary,
    ...(article.bodyParagraphs.slice(0, 2)),
  ].join(' ');
  const fullEventTextWithoutFactBox = `${article.title} ${article.summary} ${fullBodyText}`;
  const fullEventNums = new Set(extractNumbersNormalized(fullEventTextWithoutFactBox));
  const coreNums = new Set(extractNumbersNormalized(coreNumbersText));

  for (const row of factBox) {
    const labelNorm = norm(row.label).trim();
    const valClean = String(row.value || '').trim();
    if (!valClean || FILLER_VALUE_RE.test(norm(valClean))) {
      motivos.push(`Ficha con dato de relleno en "${row.label}": "${valClean || '(vacío)'}".`);
      continue;
    }

    const rowNums = extractNumbersNormalized(valClean);
    const rowRoots = topicRoots(`${row.label} ${valClean}`);
    const rowShared = sharedCount(coreRoots, rowRoots);
    const secondTopic = hasSecondStorySignal(coreText, `${row.label} ${valClean}`);

    if (labelNorm.includes('cifra clave')) {
      if (rowNums.length > 0 && !rowNums.some((n) => fullEventNums.has(n))) {
        motivos.push(`La "Cifra clave" (${valClean}) no aparece en el hecho narrado en la nota.`);
      } else if (rowNums.length > 0 && secondTopic && rowShared === 0) {
        motivos.push(`La "Cifra clave" (${valClean}) parece pertenecer a otra noticia ("${secondTopic}").`);
      }
    } else if (rowNums.length > 0 && secondTopic && rowShared === 0 && !rowNums.some((n) => coreNums.has(n))) {
      motivos.push(
        `La fila de ficha "${row.label}: ${valClean}" parece pertenecer a otra noticia ("${secondTopic}").`
      );
    }
  }

  // 4. Contradicciones conocidas en empresas públicas municipales de Cuenca
  // Se omite una frase explícitamente de corrección para no bloquear fe de erratas.
  const textSinFeErratas = fullTextNorm.replace(/##\s*correccion[\s\S]*$/i, '');
  const titleSummaryNorm = norm(`${article.title} ${article.summary}`);
  const factBoxEntidadNorm = norm(
    factBox.filter((r) => /\bentidad\b/.test(norm(r.label))).map((r) => r.value).join(' ')
  );
  const municipalPrincipal = /\b(emac|etapa|emov)\b/.exec(`${titleSummaryNorm} ${factBoxEntidadNorm}`)?.[1];
  for (const rule of ENTITY_MISCONCEPTIONS) {
    if (rule.pattern.test(textSinFeErratas)) {
      motivos.push(rule.motivo);
    }
  }
  if (
    municipalPrincipal &&
    /\b(?:la\s+)?(?:entidad|empresa)\s+estatal\b/.test(textSinFeErratas) &&
    !/\b(?:gobierno nacional|ministerio|sri|iess|cnt|cnel|petroecuador|estado ecuatoriano)\b/.test(textSinFeErratas)
  ) {
    motivos.push(
      `Error factual de entidad: ${municipalPrincipal.toUpperCase()} EP es una empresa municipal, no estatal.`
    );
  }

  // 5. Declaraciones personales deben identificar nombre y cargo
  const declDetectada = detectUnattributedPersonalDeclaration(fullBodyText);
  if (declDetectada && !hasNamedSpeakerWithRole(fullText, factBox)) {
    motivos.push(`Hay una ${declDetectada} sin identificar nombre completo y cargo de quien habla.`);
  }

  return {
    aprobada: motivos.length === 0,
    motivos: [...new Set(motivos)],
  };
}
