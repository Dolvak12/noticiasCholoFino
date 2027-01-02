import { createHash } from 'node:crypto';
import { z } from 'zod';
import { enlaceOficial, preguntasDe, type Contrato, type ConfigContratos } from './contratos.js';
import { locateCuencaTerritory } from './cuencaGeo.js';
import { type ConfigPromesas, type Promesa } from './promesas.js';

export const CivicProjectStageSchema = z.enum([
  'anunciado',
  'en_permisos',
  'contratado',
  'en_ejecucion',
  'plazo_vencido_sin_acta',
  'terminado',
]);
export type CivicProjectStage = z.infer<typeof CivicProjectStageSchema>;

export const CivicProjectCategorySchema = z.enum([
  'agua_saneamiento',
  'vialidad_movilidad',
  'espacio_publico_cultura',
  'educacion_universidad',
  'energia_alumbrado',
  'salud_equipamiento',
  'otro',
]);
export type CivicProjectCategory = z.infer<typeof CivicProjectCategorySchema>;

export const CivicProjectOriginSchema = z.enum([
  'contrato_sercop',
  'promesa_oficial',
  'documento_oficial',
]);
export type CivicProjectOrigin = z.infer<typeof CivicProjectOriginSchema>;

export const CivicProjectMilestoneSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  stage: CivicProjectStageSchema,
  label: z.string().min(4).max(240),
  sourceLabel: z.string().min(2).max(120),
  sourceUrl: z.string().url().max(350),
});
export type CivicProjectMilestone = z.infer<typeof CivicProjectMilestoneSchema>;

export const CivicProjectQuestionSchema = z.object({
  dato: z.string().min(4).max(240),
  pregunta: z.string().min(4).max(200),
});

export const CivicProjectRelatedArticleSchema = z.object({
  slug: z.string().min(2).max(200),
  title: z.string().min(4).max(260),
  publishedAt: z.string(),
});

export const CivicProjectSchema = z.object({
  slug: z.string().min(3).max(140).regex(/^[a-z0-9-]+$/),
  title: z.string().min(8).max(220),
  summary: z.string().min(10).max(650),
  stage: CivicProjectStageSchema,
  stageLabel: z.string().min(3).max(60),
  category: CivicProjectCategorySchema,
  categoryLabel: z.string().min(3).max(60),
  origin: CivicProjectOriginSchema,
  promoter: z.string().min(3).max(200),
  contractor: z.string().min(2).max(160).optional(),
  budgetUsd: z.number().positive().optional(),
  referencialUsd: z.number().positive().optional(),
  territoryId: z.string().min(2).max(80),
  territoryName: z.string().min(2).max(100),
  parroquia: z.string().min(2).max(80).optional(),
  lat: z.number().min(-3.12).max(-2.68),
  lng: z.number().min(-79.42).max(-78.75),
  cantonal: z.boolean(),
  ocid: z.string().max(120).optional(),
  codigo: z.string().max(80).optional(),
  modalidad: z.enum(['abierta', 'directa', 'otra']).optional(),
  participantes: z.number().int().min(1).optional(),
  fechaAdjudicacion: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  firmado: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  terminaPlazo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  officialSourceUrl: z.string().url().max(350),
  documentCount: z.number().int().min(0).default(0),
  verificationNote: z.string().min(8).max(360),
  milestones: z.array(CivicProjectMilestoneSchema).default([]),
  citizenQuestions: z.array(CivicProjectQuestionSchema).default([]),
  relatedArticles: z.array(CivicProjectRelatedArticleSchema).default([]),
  snapshotHash: z.string().min(16).max(64),
});
export type CivicProject = z.infer<typeof CivicProjectSchema>;

export interface CivicProjectsArticleInput {
  slug: string;
  title: string;
  summary?: string;
  publishedAt: string;
  tags?: readonly string[];
}

export interface CivicProjectsCatalog {
  version: 1;
  generatedAt: string;
  todayEc: string;
  sercopActualizado: string | null;
  promesasActualizado: string | null;
  totalProjects: number;
  contractedCount: number;
  announcedCount: number;
  overdueWithoutActCount: number;
  verifiedCompletedCount: number;
  totalDocumentedUsd: number;
  countsByStage: Record<CivicProjectStage, number>;
  countsByCategory: Record<CivicProjectCategory, number>;
  projects: CivicProject[];
}

export const STAGE_META: Readonly<
  Record<CivicProjectStage, { label: string; shortLabel: string; color: string; description: string }>
> = {
  anunciado: {
    label: 'Anunciado (sin contrato)',
    shortLabel: 'Anunciado',
    color: '#64748b',
    description: 'Promesa o anuncio documentado en prensa; todavía no consta un contrato adjudicado en SERCOP.',
  },
  en_permisos: {
    label: 'En estudios o permisos',
    shortLabel: 'En permisos',
    color: '#8b5cf6',
    description: 'Etapa previa con estudios técnicos, precalificación o permisos documentados.',
  },
  contratado: {
    label: 'Contratado (por firmar)',
    shortLabel: 'Contratado',
    color: '#0284c7',
    description: 'Adjudicado en SERCOP; el registro OCDS todavía no reporta fecha de firma.',
  },
  en_ejecucion: {
    label: 'En ejecución (plazo vigente)',
    shortLabel: 'En ejecución',
    color: '#d97706',
    description: 'Contrato firmado con plazo de ejecución vigente según SERCOP.',
  },
  plazo_vencido_sin_acta: {
    label: 'Plazo vencido sin acta pública',
    shortLabel: 'Plazo vencido',
    color: '#dc2626',
    description: 'La fecha de término del contrato ya pasó y el registro público no incluye acta de entrega. No afirma incumplimiento.',
  },
  terminado: {
    label: 'Terminado (verificado)',
    shortLabel: 'Terminado',
    color: '#16a34a',
    description: 'Solo se asigna cuando existe acta de entrega-recepción u otra prueba documental verificada.',
  },
};

export const CATEGORY_META: Readonly<Record<CivicProjectCategory, { label: string }>> = {
  agua_saneamiento: { label: 'Agua y alcantarillado' },
  vialidad_movilidad: { label: 'Vialidad y movilidad' },
  espacio_publico_cultura: { label: 'Espacio público y cultura' },
  educacion_universidad: { label: 'Educación e infraestructura' },
  energia_alumbrado: { label: 'Energía y alumbrado' },
  salud_equipamiento: { label: 'Deporte y equipamiento' },
  otro: { label: 'Otras obras' },
};

const OBRA_CODE_PREFIX_RE = /^(?:LICO|MCO|COTOB|CDC)-/i;

const OBRA_INCLUDE_RE =
  /\b(alcantarillado|agua\s+potable|plaza\s+central|rehabilitacion\s+(?:de\s+la\s+via|y\s+restauracion)|carpeta\s+asfaltica|asfaltad\w*|paviment\w*|puente|intercambiador|paso\s+elevado|construccion\s+(?:de|del)|restauracion\s+de\s+la\s+casa|readecuacion\s+de|estadio\s+parroquial|piscina\s+olimpica|alumbrado\s+publico|obras\s+de\s+repotenciacion|edificio\s+institucional|mantenimiento\s+vial|mejoramiento\s+a\s+nivel\s+de\s+carpeta|parque\s+publico|centro\s+de\s+salud|hospital|escuela)\b/;

const OBRA_EXCLUDE_RE =
  /\b(infraestructura\s+(?:iaas|como\s+servicio)|equipos?\s+informaticos?|licenciamiento|pasajes?\s+aereos?|polizas?\s+de\s+seguros?|toma\s+de\s+lectura|servicio\s+de\s+internet|radio\s+comunicacion|soporte\s+tecnico|desechos\s+infecciosos|provisi[oó]n\s+de\s+repuestos|repuestos\s+y\s+accesorios|mantenimiento\s+preventivo\s+y\s+correctivo\s+de\s+los\s+vehiculos|pantallas\s+digitales|grupos\s+electrogenos|adquisicion\s+de\s+(?:autobuses|sistemas\s+anpr|materiales|equipos\s+experimentales|simulador)|lavado\s+de\s+veredas)\b/;

const PROMISE_WORK_INCLUDE_RE =
  /\b(paradas?\s+al\s+tranvia|vias?\s+productivas|iluminar\s+caminos|puente|estadio|hospital|alcantarillado|agua\s+potable|terminal\s+terrestre|malecon|asfalt|construir)\b/;

const STOPWORDS = new Set([
  'para', 'como', 'sobre', 'entre', 'donde', 'desde', 'hasta', 'cuenca', 'azuay', 'canton',
  'provincia', 'parroquia', 'sector', 'varias', 'publico', 'publica', 'municipal', 'sistema',
  'servicio', 'contrato', 'proyecto', 'etapa', 'obra', 'obras', 'nivel', 'calle', 'calles',
]);

function normalizeText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugifyProject(value: string): string {
  return normalizeText(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

/**
 * Clasifica estrictamente si un contrato SERCOP corresponde a obra civil / infraestructura física
 * (excluyendo arrendamientos de TI, IAAS, seguros, pasajes, suministros y limpieza).
 */
export function isPhysicalCivicWorkContract(contract: Contrato): boolean {
  const normObj = normalizeText(contract.objeto);
  if (OBRA_EXCLUDE_RE.test(normObj)) return false;
  if (OBRA_CODE_PREFIX_RE.test(contract.codigo.trim())) return true;
  return OBRA_INCLUDE_RE.test(normObj);
}

/**
 * Solo incorpora anuncios/promesas físicas dentro del ámbito Cuenca / Azuay provincial
 * (no ubica en el mapa de Cuenca obras exclusivas de otros cantones como Gualaceo o Girón).
 */
export function isPhysicalWorkPromise(promesa: Promesa, autoridadId: string, lugar: string): boolean {
  const inScope = lugar === 'Cuenca' || autoridadId === 'prefectura-azuay';
  if (!inScope) return false;
  const hay = normalizeText(`${promesa.titulo} ${promesa.detalle}`);
  if (/\b(inventario|fondo|ordenanzas?|subsidio|medio pasaje)\b/.test(hay)) return false;
  return PROMISE_WORK_INCLUDE_RE.test(hay);
}

export function classifyCivicProjectCategory(text: string): CivicProjectCategory {
  const n = normalizeText(text);
  if (/\b(alcantarillado|agua\s+potable|saneamiento|hidric\w*)\b/.test(n)) return 'agua_saneamiento';
  if (/\b(via|vial|asfalt\w*|carpeta|tranvia|puente|caminos?\s+rurales?|carretera|autopista)\b/.test(n)) {
    return 'vialidad_movilidad';
  }
  if (/\b(alumbrado|luz\s+y\s+vias|electric\w*|iluminar)\b/.test(n)) return 'energia_alumbrado';
  if (/\b(plaza|parque|restauracion|casa\s+moreno|edificio\s+institucional|malecon|patrimonio)\b/.test(n)) {
    return 'espacio_publico_cultura';
  }
  if (/\b(campus|universidad|escuela|colegio|aulas?)\b/.test(n)) return 'educacion_universidad';
  if (/\b(estadio|piscina|hospital|centro\s+de\s+salud|polideportivo|deportiv\w*)\b/.test(n)) {
    return 'salud_equipamiento';
  }
  return 'otro';
}

export function deriveContractProjectStage(
  contract: Pick<Contrato, 'firmado' | 'terminaPlazo'>,
  todayEc: string,
  hasVerifiedCompletionAct = false
): CivicProjectStage {
  if (hasVerifiedCompletionAct) return 'terminado';
  if (contract.terminaPlazo && contract.terminaPlazo < todayEc) {
    return 'plazo_vencido_sin_acta';
  }
  if (contract.firmado) {
    return 'en_ejecucion';
  }
  return 'contratado';
}

function shortenTitle(raw: string): string {
  const clean = raw.trim().replace(/\s+/g, ' ');
  if (clean.length <= 135) return clean;
  const cut = clean.slice(0, 132);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 70 ? cut.slice(0, lastSpace) : cut).replace(/[.,;:\s]+$/, '')}…`;
}

function computeHash(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex').slice(0, 24);
}

function matchRelatedArticles(
  projectText: string,
  territoryName: string,
  cantonal: boolean,
  articles: readonly CivicProjectsArticleInput[]
): Array<{ slug: string; title: string; publishedAt: string }> {
  const tokens = new Set(
    normalizeText(projectText)
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 5 && !STOPWORDS.has(t))
  );
  const normTerr = normalizeText(territoryName);
  const scored: Array<{ score: number; slug: string; title: string; publishedAt: string }> = [];

  for (const a of articles) {
    const hay = normalizeText(`${a.title} ${a.summary || ''} ${(a.tags || []).join(' ')}`);
    let hits = 0;
    for (const tk of tokens) {
      if (hay.includes(tk)) hits += 1;
    }
    const terrMatch = !cantonal && normTerr.length >= 4 && hay.includes(normTerr);
    const score = hits + (terrMatch ? 2 : 0);
    if (score >= (terrMatch ? 3 : 3)) {
      scored.push({ score, slug: a.slug, title: a.title, publishedAt: a.publishedAt });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0))
    .slice(0, 3)
    .map(({ slug, title, publishedAt }) => ({ slug, title, publishedAt }));
}

export interface BuildCivicProjectsInput {
  contratos: ConfigContratos | null;
  promesas: ConfigPromesas | null;
  articles?: readonly CivicProjectsArticleInput[];
  todayEc: string;
  generatedAt?: string;
}

/**
 * Construye el catálogo unificado de «¿Qué está construyendo Cuenca?»
 * separando estrictamente contratos SERCOP, anuncios/promesas y plazos vencidos sin acta.
 */
export function buildCivicProjectsCatalog(input: BuildCivicProjectsInput): CivicProjectsCatalog {
  const { contratos, promesas, todayEc } = input;
  const articles = input.articles ?? [];
  const projects: CivicProject[] = [];
  const seenSlugs = new Set<string>();

  for (const c of contratos?.contratos ?? []) {
    if (!isPhysicalCivicWorkContract(c)) continue;

    const geo = locateCuencaTerritory(`${c.parroquia || ''} ${c.objeto} ${c.entidad}`);
    const stage = deriveContractProjectStage(c, todayEc, false);
    const category = classifyCivicProjectCategory(`${c.objeto} ${c.tipo}`);
    const officialUrl = c.fuenteOficialUrl || enlaceOficial(c);

    let slug = slugifyProject(`obra-${c.codigo}`);
    if (seenSlugs.has(slug)) {
      slug = slugifyProject(`obra-${c.codigo}-${c.ocid.slice(-8)}`);
    }
    seenSlugs.add(slug);

    const milestones: CivicProjectMilestone[] = [
      {
        date: c.fechaAdjudicacion,
        stage: 'contratado',
        label: `Adjudicado en SERCOP (${c.codigo}) por USD ${Math.round(c.adjudicado).toLocaleString('es-EC')}.`,
        sourceLabel: 'Datos abiertos SERCOP',
        sourceUrl: officialUrl,
      },
    ];
    if (c.firmado) {
      milestones.push({
        date: c.firmado,
        stage: 'en_ejecucion',
        label: 'Firma de contrato registrada en OCDS SERCOP.',
        sourceLabel: 'Datos abiertos SERCOP',
        sourceUrl: officialUrl,
      });
    }
    if (c.terminaPlazo) {
      const overdue = c.terminaPlazo < todayEc;
      milestones.push({
        date: c.terminaPlazo,
        stage: overdue ? 'plazo_vencido_sin_acta' : 'en_ejecucion',
        label: overdue
          ? 'Fecha de fin de plazo vencida; el registro público no muestra acta de entrega.'
          : 'Fecha de finalización prevista según plazo contractual.',
        sourceLabel: 'Datos abiertos SERCOP',
        sourceUrl: officialUrl,
      });
    }

    const verificationNote =
      stage === 'plazo_vencido_sin_acta'
        ? 'Plazo contractual vencido según SERCOP sin acta de entrega pública; no implica retraso ni incumplimiento.'
        : stage === 'en_ejecucion'
          ? 'Contrato firmado con plazo vigente en SERCOP. El avance físico en obra no está publicado en OCDS.'
          : 'Contrato adjudicado en SERCOP aún sin fecha de firma en el registro OCDS.';

    const candidate: CivicProject = {
      slug,
      title: shortenTitle(c.objeto),
      summary: c.objeto.trim().slice(0, 620),
      stage,
      stageLabel: STAGE_META[stage].label,
      category,
      categoryLabel: CATEGORY_META[category].label,
      origin: 'contrato_sercop',
      promoter: c.entidad,
      ...(c.proveedor ? { contractor: c.proveedor } : {}),
      budgetUsd: c.adjudicado,
      ...(c.referencial ? { referencialUsd: c.referencial } : {}),
      territoryId: geo.id,
      territoryName: geo.name,
      ...(c.parroquia ? { parroquia: c.parroquia } : {}),
      lat: geo.lat,
      lng: geo.lng,
      cantonal: geo.cantonal,
      ocid: c.ocid,
      codigo: c.codigo,
      modalidad: c.modalidad,
      ...(c.participantes ? { participantes: c.participantes } : {}),
      fechaAdjudicacion: c.fechaAdjudicacion,
      ...(c.firmado ? { firmado: c.firmado } : {}),
      ...(c.terminaPlazo ? { terminaPlazo: c.terminaPlazo } : {}),
      officialSourceUrl: officialUrl,
      documentCount: c.documentosOficiales ?? 0,
      verificationNote,
      milestones,
      citizenQuestions: preguntasDe(c, todayEc),
      relatedArticles: matchRelatedArticles(c.objeto, geo.name, geo.cantonal, articles),
      snapshotHash: computeHash({
        ocid: c.ocid,
        stage,
        adjudicado: c.adjudicado,
        firmado: c.firmado ?? null,
        terminaPlazo: c.terminaPlazo ?? null,
      }),
    };

    const parsed = CivicProjectSchema.safeParse(candidate);
    if (parsed.success) projects.push(parsed.data);
  }

  for (const aut of promesas?.autoridades ?? []) {
    for (const pr of aut.promesas) {
      if (!isPhysicalWorkPromise(pr, aut.id, aut.lugar)) continue;
      const slug = slugifyProject(`anuncio-${pr.id}`);
      if (seenSlugs.has(slug)) continue;
      seenSlugs.add(slug);

      const geo = locateCuencaTerritory(`${pr.titulo} ${pr.detalle}`);
      const category = classifyCivicProjectCategory(`${pr.titulo} ${pr.detalle}`);
      const milestones: CivicProjectMilestone[] = [
        {
          date: pr.fuente.fecha,
          stage: 'anunciado',
          label: `Anuncio o compromiso documentado en ${pr.fuente.nombre}.`,
          sourceLabel: pr.fuente.nombre,
          sourceUrl: pr.fuente.url,
        },
      ];
      for (const prueba of pr.pruebas) {
        milestones.push({
          date: prueba.fecha,
          stage: 'anunciado',
          label: prueba.queMuestra,
          sourceLabel: prueba.nombre,
          sourceUrl: prueba.url,
        });
      }

      const candidate: CivicProject = {
        slug,
        title: shortenTitle(pr.titulo),
        summary: `${pr.detalle} (${aut.cargo} · ${aut.nombre}).`.slice(0, 620),
        stage: 'anunciado',
        stageLabel: STAGE_META.anunciado.label,
        category,
        categoryLabel: CATEGORY_META[category].label,
        origin: 'promesa_oficial',
        promoter: `${aut.cargo} (${aut.nombre})`,
        territoryId: geo.id,
        territoryName: geo.name,
        lat: geo.lat,
        lng: geo.lng,
        cantonal: geo.cantonal,
        officialSourceUrl: pr.fuente.url,
        documentCount: pr.pruebas.length,
        verificationNote:
          'Anuncio o promesa documentada en prensa; todavía no registra contrato adjudicado en SERCOP.',
        milestones,
        citizenQuestions: [
          {
            dato: 'El proyecto consta como compromiso público, sin código SERCOP vinculado aún.',
            pregunta: '¿Ya cuenta con estudios definitivos, permisos y partida presupuestaria?',
          },
        ],
        relatedArticles: matchRelatedArticles(`${pr.titulo} ${pr.detalle}`, geo.name, geo.cantonal, articles),
        snapshotHash: computeHash({
          promiseId: pr.id,
          titulo: pr.titulo,
          estado: pr.estado,
          pruebas: pr.pruebas.length,
        }),
      };

      const parsed = CivicProjectSchema.safeParse(candidate);
      if (parsed.success) projects.push(parsed.data);
    }
  }

  const stageOrder: Record<CivicProjectStage, number> = {
    plazo_vencido_sin_acta: 0,
    en_ejecucion: 1,
    contratado: 2,
    en_permisos: 3,
    anunciado: 4,
    terminado: 5,
  };
  projects.sort(
    (a, b) =>
      stageOrder[a.stage] - stageOrder[b.stage] ||
      (b.budgetUsd ?? 0) - (a.budgetUsd ?? 0) ||
      a.title.localeCompare(b.title, 'es')
  );

  const countsByStage: Record<CivicProjectStage, number> = {
    anunciado: 0,
    en_permisos: 0,
    contratado: 0,
    en_ejecucion: 0,
    plazo_vencido_sin_acta: 0,
    terminado: 0,
  };
  const countsByCategory: Record<CivicProjectCategory, number> = {
    agua_saneamiento: 0,
    vialidad_movilidad: 0,
    espacio_publico_cultura: 0,
    educacion_universidad: 0,
    energia_alumbrado: 0,
    salud_equipamiento: 0,
    otro: 0,
  };

  let contractedCount = 0;
  let announcedCount = 0;
  let totalDocumentedUsd = 0;
  for (const p of projects) {
    countsByStage[p.stage] += 1;
    countsByCategory[p.category] += 1;
    if (p.origin === 'contrato_sercop') {
      contractedCount += 1;
      totalDocumentedUsd += p.budgetUsd ?? 0;
    } else if (p.origin === 'promesa_oficial') {
      announcedCount += 1;
    }
  }

  return {
    version: 1,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    todayEc,
    sercopActualizado: contratos?.actualizado ?? null,
    promesasActualizado: promesas?.actualizado ?? null,
    totalProjects: projects.length,
    contractedCount,
    announcedCount,
    overdueWithoutActCount: countsByStage.plazo_vencido_sin_acta,
    verifiedCompletedCount: countsByStage.terminado,
    totalDocumentedUsd: Math.round(totalDocumentedUsd * 100) / 100,
    countsByStage,
    countsByCategory,
    projects,
  };
}
