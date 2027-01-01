import {
  extractDocumentIntelligence,
  InvestigationDossierSchema,
  isCrimeOrPoliceNews,
  locateCuencaTerritory,
  slugifyCivicEntity,
  type AutonomyLevel,
  type CuencaTerritoryKind,
  type DocumentDiffReport,
  type DocumentIntelSnapshot,
  type DossierLink,
  type InvestigationDossier,
} from '@cholofino/shared';
import type { NotaHistoria, Propuesta } from './proponerHistorias.js';

export type CivicPatternTopic =
  | 'agua_y_saneamiento'
  | 'movilidad_y_vias'
  | 'obras_y_contratacion'
  | 'seguridad_ciudadana'
  | 'energia_y_servicios'
  | 'ambiente_y_riesgos';

export interface RecurringPatternProposal {
  id: string;
  territoryId: string;
  territoryName: string;
  territoryKind: CuencaTerritoryKind;
  topic: CivicPatternTopic;
  topicLabel: string;
  occurrences: number;
  uniqueSources: number;
  windowDays: number;
  firstDate: string;
  lastDate: string;
  sensible: boolean;
  autonomyLevel: Extract<AutonomyLevel, 'B' | 'C'>;
  institutions: string[];
  articles: NotaHistoria[];
  openQuestions: string[];
}

export interface DossierBundle {
  dossier: InvestigationDossier;
  links: DossierLink[];
}

const DAY_MS = 86_400_000;

const TOPIC_META: Record<
  CivicPatternTopic,
  { label: string; keywords: readonly string[]; questions: readonly string[] }
> = {
  obras_y_contratacion: {
    label: 'Obras y contratación pública',
    keywords: ['sercop', 'licitacion', 'adenda', 'adjudicad', 'contrato', 'presupuesto', 'obra publica', 'asfaltado', 'fiscalizacion'],
    questions: [
      '¿Cuál es el avance físico y presupuestario oficial de las intervenciones reportadas en el sector?',
      '¿Existen adendas, prórrogas o informes de fiscalización publicados en el portal oficial?',
    ],
  },
  agua_y_saneamiento: {
    label: 'Agua potable y saneamiento',
    keywords: ['etapa', 'agua potable', 'alcantarillado', 'fuga de agua', 'corte de agua', 'suspension de agua', 'tuberia', 'desabastecimiento', 'planta de tratamiento'],
    questions: [
      '¿Cuántos cortes o reparaciones se registran en este sector durante el periodo analizado?',
      '¿Qué plan de mantenimiento o inversión tiene previsto ETAPA EP para reducir la recurrencia?',
    ],
  },
  movilidad_y_vias: {
    label: 'Movilidad, tránsito y vialidad',
    keywords: ['emov', 'transito', 'bache', 'socavon', 'cerrada la via', 'cierre vial', 'puente', 'tranvia', 'deslizamiento en la via', 'accidente de transito', 'semaforo', 'via cuenca'],
    questions: [
      '¿Qué puntos críticos de la vía o intersección acumulan mayor incidencia en el periodo?',
      '¿Qué acciones correctivas han informado EMOV EP, Municipio de Cuenca o MTOP?',
    ],
  },
  seguridad_ciudadana: {
    label: 'Seguridad ciudadana',
    keywords: ['robo', 'asalto', 'operativo', 'policia', 'sicariato', 'delincuencia', 'allanamiento', 'fiscalia', 'detenido', 'aprehendido', 'inseguridad', 'extorsion'],
    questions: [
      '¿Qué cifras oficiales de intervención reportan Policía Nacional y Fiscalía en el sector?',
      '¿Qué medidas preventivas o de iluminación han solicitado las directivas barriales?',
    ],
  },
  energia_y_servicios: {
    label: 'Energía y servicios básicos',
    keywords: ['centrosur', 'apagon', 'corte de luz', 'sin luz', 'alumbrado publico', 'poste', 'energia electrica', 'subestacion'],
    questions: [
      '¿Cuál es la causa técnica informada para las interrupciones recurrentes del servicio eléctrico?',
      '¿Existe un cronograma oficial de reposición o mejora de alumbrado en la zona?',
    ],
  },
  ambiente_y_riesgos: {
    label: 'Ambiente, ríos y riesgos',
    keywords: ['tomebamba', 'yanuncay', 'tarqui', 'machangara', 'desbordamiento', 'inundacion', 'deslizamiento', 'incendio forestal', 'quebrada', 'deslave', 'creciente'],
    questions: [
      '¿Qué obras de mitigación o monitoreo hidrológico siguen pendientes en la zona?',
      '¿Qué recomendaciones vigentes mantienen Gestión de Riesgos y Bomberos para el sector?',
    ],
  },
};

const TOPIC_PRIORITY: readonly CivicPatternTopic[] = [
  'obras_y_contratacion',
  'agua_y_saneamiento',
  'energia_y_servicios',
  'ambiente_y_riesgos',
  'movilidad_y_vias',
  'seguridad_ciudadana',
];

function normalize(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function toIsoDateOnly(input: string): string {
  const m = (input || '').match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1]! : input.slice(0, 10);
}

/**
 * Clasifica determinísticamente una nota en un eje cívico para detección de patrones recurrentes.
 */
export function classifyCivicTopic(
  article: Pick<NotaHistoria, 'title' | 'summary' | 'tags'>
): CivicPatternTopic | null {
  const norm = normalize(`${article.title} ${article.summary} ${article.tags.join(' ')}`);
  if (!norm) return null;

  let bestTopic: CivicPatternTopic | null = null;
  let bestScore = 0;

  for (const topic of TOPIC_PRIORITY) {
    let score = 0;
    for (const kw of TOPIC_META[topic].keywords) {
      if (norm.includes(kw)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestTopic = topic;
    }
  }

  return bestScore > 0 ? bestTopic : null;
}

/**
 * Detecta patrones recurrentes en parroquias rurales o sectores urbanos específicos de Cuenca
 * dentro de una ventana configurable (por defecto 90 días, mínimo 3 notas distintas).
 * Descarta notas puramente cantonales para evitar falsos positivos genéricos.
 */
export function detectRecurringPatterns<T extends NotaHistoria>(
  articles: readonly T[],
  options: { windowDays?: number; minOccurrences?: number; nowMs?: number } = {}
): RecurringPatternProposal[] {
  const windowDays = Math.max(7, Math.min(365, options.windowDays ?? 90));
  const minOccurrences = Math.max(2, options.minOccurrences ?? 3);

  const uniqueBySlug = new Map<string, T>();
  for (const a of articles) {
    if (!a.slug || uniqueBySlug.has(a.slug)) continue;
    uniqueBySlug.set(a.slug, a);
  }
  const unique = [...uniqueBySlug.values()];
  if (unique.length === 0) return [];

  const maxArticleMs = unique.reduce((max, a) => {
    const t = Date.parse(a.publishedAt);
    return Number.isFinite(t) && t > max ? t : max;
  }, 0);
  const nowMs = options.nowMs ?? (maxArticleMs || Date.now());
  const minMs = nowMs - windowDays * DAY_MS;
  const maxMs = nowMs + DAY_MS;

  interface Bucket {
    territoryId: string;
    territoryName: string;
    territoryKind: CuencaTerritoryKind;
    topic: CivicPatternTopic;
    articles: T[];
  }
  const buckets = new Map<string, Bucket>();

  for (const article of unique) {
    const ts = Date.parse(article.publishedAt);
    if (!Number.isFinite(ts) || ts < minMs || ts > maxMs) continue;

    const topic = classifyCivicTopic(article);
    if (!topic) continue;

    const match = locateCuencaTerritory(
      `${article.title} ${article.summary} ${article.zone} ${article.tags.join(' ')}`
    );
    if (match.cantonal) continue;

    const key = `${match.id}::${topic}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        territoryId: match.id,
        territoryName: match.name,
        territoryKind: match.kind,
        topic,
        articles: [],
      };
      buckets.set(key, bucket);
    }
    bucket.articles.push(article);
  }

  const proposals: RecurringPatternProposal[] = [];
  for (const bucket of buckets.values()) {
    if (bucket.articles.length < minOccurrences) continue;

    const sorted = [...bucket.articles].sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
    const firstDate = toIsoDateOnly(sorted[0]!.publishedAt);
    const lastDate = toIsoDateOnly(sorted[sorted.length - 1]!.publishedAt);
    const monthKey = lastDate.slice(0, 7).replace('-', '');

    const institutionsSet = new Set<string>();
    let sensible = bucket.topic === 'seguridad_ciudadana' || bucket.topic === 'obras_y_contratacion';
    for (const a of sorted) {
      if (isCrimeOrPoliceNews(a.title, a.summary)) sensible = true;
      const intel = extractDocumentIntelligence(`${a.title} ${a.summary}`);
      for (const inst of intel.institutions) institutionsSet.add(inst);
    }

    const institutions = [...institutionsSet].sort();
    const mentionsLegalOrContract = institutions.some((i) =>
      /contralor|fiscal|sercop|judicatura/i.test(i)
    );
    const autonomyLevel: Extract<AutonomyLevel, 'B' | 'C'> =
      sensible || mentionsLegalOrContract ? 'C' : 'B';

    const uniqueSources = new Set(sorted.map((a) => a.sourceName).filter(Boolean)).size;
    proposals.push({
      id: `patron-${bucket.territoryId}-${bucket.topic.replace(/_/g, '-')}-${monthKey}`.slice(0, 160),
      territoryId: bucket.territoryId,
      territoryName: bucket.territoryName,
      territoryKind: bucket.territoryKind,
      topic: bucket.topic,
      topicLabel: TOPIC_META[bucket.topic].label,
      occurrences: sorted.length,
      uniqueSources,
      windowDays,
      firstDate,
      lastDate,
      sensible,
      autonomyLevel,
      institutions,
      articles: sorted,
      openQuestions: [...TOPIC_META[bucket.topic].questions],
    });
  }

  return proposals.sort((a, b) => {
    if (b.occurrences !== a.occurrences) return b.occurrences - a.occurrences;
    return b.lastDate.localeCompare(a.lastDate);
  });
}

/**
 * Convierte un patrón territorial recurrente en borrador de expediente Nivel B/C.
 * Siempre nace con `status: 'review_required'` y `humanApproved: false`.
 */
export function buildDossierFromPattern(proposal: RecurringPatternProposal): DossierBundle {
  const facts = proposal.articles.slice(0, 15).map((a) => ({
    statement: `${toIsoDateOnly(a.publishedAt)}: ${a.title}`.slice(0, 800),
    sourceRef: a.slug.slice(0, 300),
    verifiedAt: a.publishedAt,
  }));

  const timeline = proposal.articles.slice(0, 20).map((a) => ({
    date: toIsoDateOnly(a.publishedAt),
    event: `${a.title} (${a.sourceName})`.slice(0, 500),
    sourceRef: a.slug.slice(0, 300),
  }));

  const dossier = InvestigationDossierSchema.parse({
    slug: proposal.id,
    title: `Seguimiento en ${proposal.territoryName}: ${proposal.topicLabel}`.slice(0, 220),
    autonomyLevel: proposal.autonomyLevel,
    status: 'review_required',
    humanApproved: false,
    summary:
      `Se registraron ${proposal.occurrences} notas relacionadas en ${proposal.territoryName} entre ${proposal.firstDate} y ${proposal.lastDate} (${proposal.uniqueSources} fuente(s)). Requiere revisión editorial humana antes de publicar conclusiones.`.slice(
        0,
        1200
      ),
    facts,
    hypotheses: proposal.openQuestions.slice(0, 10),
    timeline,
  });

  const links: DossierLink[] = [
    ...proposal.articles.map((a) => ({
      targetType: 'article' as const,
      targetRef: a.slug.slice(0, 240),
      relation: 'evidence' as const,
      note: `${proposal.territoryName} · ${proposal.topicLabel}`,
    })),
    {
      targetType: 'entity',
      targetRef: slugifyCivicEntity('geo', proposal.territoryId),
      relation: 'subject',
      note: proposal.territoryName,
    },
    ...proposal.institutions.slice(0, 8).map((inst) => ({
      targetType: 'entity' as const,
      targetRef: slugifyCivicEntity('inst', inst),
      relation: 'subject' as const,
      note: inst,
    })),
  ];

  return { dossier, links };
}

/**
 * Convierte un clúster de `proponerHistorias()` en borrador persistible de expediente.
 */
export function buildDossierFromStoryProposal(proposal: Propuesta): DossierBundle {
  const sorted = [...proposal.notas].sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  const lead = sorted[0]!;
  const lastDate = toIsoDateOnly(sorted[sorted.length - 1]!.publishedAt);
  const baseSlug = slugifyCivicEntity('historia', `${lead.slug.slice(0, 90)}-${lastDate}`);

  const dossier = InvestigationDossierSchema.parse({
    slug: baseSlug,
    title: `Cronología sugerida: ${lead.title}`.slice(0, 220),
    autonomyLevel: proposal.sensible ? 'C' : 'B',
    status: 'review_required',
    humanApproved: false,
    summary:
      `Agrupación automática de ${sorted.length} nota(s) con similitud mínima ${proposal.parecido.toFixed(2)} (${proposal.fuentes.length} fuente(s)). Pendiente de confirmación editorial humana.`.slice(
        0,
        1200
      ),
    facts: sorted.slice(0, 15).map((n) => ({
      statement: `${toIsoDateOnly(n.publishedAt)}: ${n.title}`.slice(0, 800),
      sourceRef: n.slug.slice(0, 300),
      verifiedAt: n.publishedAt,
    })),
    hypotheses: [
      'Confirmar editorialmente si las notas corresponden al mismo hecho y merecen una cronología pública.',
    ],
    timeline: sorted.slice(0, 20).map((n) => ({
      date: toIsoDateOnly(n.publishedAt),
      event: `${n.title} (${n.sourceName})`.slice(0, 500),
      sourceRef: n.slug.slice(0, 300),
    })),
  });

  const links: DossierLink[] = sorted.map((n) => ({
    targetType: 'article',
    targetRef: n.slug.slice(0, 240),
    relation: 'antecedent',
    note: `parecido ${proposal.parecido.toFixed(2)}`,
  }));

  return { dossier, links };
}

/**
 * Convierte un diff documental material (o alerta de prompt-injection) en borrador Nivel C.
 */
export function buildDossierFromDocumentDiff(
  diff: DocumentDiffReport,
  previous: DocumentIntelSnapshot,
  current: DocumentIntelSnapshot
): DossierBundle {
  const shortPrev = previous.sha256.slice(0, 8);
  const shortCur = current.sha256.slice(0, 8);
  const refCode = diff.sharedCodes[0] || current.institution || previous.institution || 'doc';
  const slug = slugifyCivicEntity('docdiff', `${refCode}-${shortPrev}-${shortCur}`).slice(0, 160);

  const facts = diff.findings.slice(0, 10).map((f) => ({
    statement: f.slice(0, 800),
    sourceRef: `sha256:${current.sha256.slice(0, 16)}`,
    ...(current.documentDate ? { verifiedAt: current.documentDate } : {}),
  }));

  if (facts.length === 0) {
    facts.push({
      statement: `Comparación registrada entre documento ${shortPrev} y documento ${shortCur}.`,
      sourceRef: `sha256:${current.sha256.slice(0, 16)}`,
    });
  }

  const timeline = [
    {
      date: previous.documentDate || 'sin-fecha',
      event: `Documento base (${previous.label || shortPrev}) · sha256:${shortPrev}`,
      sourceRef: previous.sha256.slice(0, 300),
    },
    {
      date: current.documentDate || 'sin-fecha',
      event: `Versión comparada (${current.label || shortCur}) · sha256:${shortCur}`,
      sourceRef: current.sha256.slice(0, 300),
    },
  ];

  const dossier = InvestigationDossierSchema.parse({
    slug,
    title: `Revisión documental: ${diff.sharedCodes[0] || current.institution || previous.institution || 'comparación oficial'}`.slice(
      0,
      220
    ),
    autonomyLevel: 'C',
    status: 'review_required',
    humanApproved: false,
    summary:
      diff.findings.join(' ').slice(0, 1200) ||
      'Diferencias detectadas entre dos versiones documentales. Requiere validación humana antes de publicar.',
    facts,
    hypotheses:
      diff.openQuestions.length > 0
        ? diff.openQuestions.slice(0, 10)
        : ['Verificar con la institución emisora la vigencia y motivación técnica de la versión más reciente.'],
    timeline,
  });

  const links: DossierLink[] = [
    {
      targetType: 'document',
      targetRef: previous.sha256.slice(0, 240),
      relation: 'antecedent',
      note: previous.label || `Documento base ${shortPrev}`,
    },
    {
      targetType: 'document',
      targetRef: current.sha256.slice(0, 240),
      relation: diff.materialChange ? 'contradiction' : 'evidence',
      note: current.label || `Versión comparada ${shortCur}`,
    },
    ...diff.sharedCodes.slice(0, 5).map((code) => ({
      targetType: 'contract' as const,
      targetRef: code.slice(0, 240),
      relation: 'subject' as const,
      note: 'Código compartido entre versiones',
    })),
  ];

  return { dossier, links };
}
