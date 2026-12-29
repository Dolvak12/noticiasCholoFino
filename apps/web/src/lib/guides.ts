export type GuideId =
  | 'tranvia-cuenca'
  | 'servicios-etapa-centrosur-cuenca'
  | 'cortes-de-agua-cuenca'
  | 'rutas-cuenca-guayaquil'
  | 'telefonos-emergencia-cuenca'
  | 'tramites-municipio-cuenca-azuay';

export interface GuideMeta {
  id: GuideId;
  title: string;
  shortTitle: string;
  href: string;
  badge: string;
  imagePath: string;
  /** Decide qué guía se sugiere dentro de una nota. */
  pattern: RegExp;
  /** Más estricto que `pattern`: qué notas se listan dentro de la guía. Si falta, se usa `pattern`. */
  newsPattern?: RegExp;
  /** Guías de estado del día: la nota más nueva va primero, aunque haya una investigación propia más vieja. */
  recentFirst?: boolean;
}

/** Última vez que una persona o el equipo revisó los datos fijos de las guías contra la fuente oficial. */
export const GUIAS_REVISADAS = '2026-12-29T15:00:00.000Z';

export interface ArticleMatchInput {
  slug?: string;
  title: string;
  summary: string;
  tags?: string[];
  publishedAt?: string;
  updatedAt?: string;
  sourceType?: string;
  isOriginalInvestigation?: boolean;
}

export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export const LOCAL_GUIDES: readonly GuideMeta[] = [
  {
    id: 'tranvia-cuenca',
    title: 'Horario del tranvía de Cuenca, tarifa y paradas',
    shortTitle: 'Horario del tranvía',
    href: '/guias/tranvia-cuenca/',
    badge: 'Movilidad Urbana',
    imagePath: '/images/cuenca-bank/tranvia-cuenca.jpg',
    pattern:
      /\b(tranvia|bus|buses electricos|emov|movilidad|transito|pasajero|peatonal|centro historico|terminal sur|alimentador|quitumbe|tarifa)\b/i,
    newsPattern: /\b(tranvia|tranviari[ao]s?)\b/i,
  },
  {
    id: 'servicios-etapa-centrosur-cuenca',
    title: 'Guía ETAPA y Centrosur: planillas, cortes y reportes',
    shortTitle: 'Guía ETAPA y Centrosur',
    href: '/guias/servicios-etapa-centrosur-cuenca/',
    badge: 'Servicios Públicos',
    imagePath: '/images/cuenca-bank/cajas-agua-azuay.jpg',
    pattern:
      /\b(etapa|agua potable|agua|alcantarillado|centrosur|energia|energia electrica|servicio electrico|paute|mazar|apagon|luz|planilla)\b/i,
    newsPattern:
      /\b(etapa ep|agua potable|alcantarillado|centrosur|energia electrica|servicio electrico|cortes? de luz|apagon(es)?|paute|mazar)\b/i,
  },
  {
    id: 'cortes-de-agua-cuenca',
    title: 'Cortes de agua en Cuenca: avisos y a quién llamar',
    shortTitle: 'Cortes de agua en Cuenca',
    href: '/guias/cortes-de-agua-cuenca/',
    badge: 'Agua potable',
    imagePath: '/images/cuenca-bank/cajas-agua-azuay.jpg',
    pattern:
      /\b(cortes? de agua|sin agua|suspension del servicio de agua|planta de sustag|planta potabilizadora|tanqueros?|turbiedad)\b/i,
    newsPattern:
      /^(?![\s\S]*\b(familias afectadas|ayuda humanitaria)\b)(?=[\s\S]*\b(agua potable|etapa ep|etapa pide|etapa programa|sin agua|cortes? de agua|red de agua)\b)(?=[\s\S]*\b(cortes?|sin agua|suspension|suspendid[ao]s?|suspendera|mantenimiento|racionar|racionamiento|turbiedad|sedimentos|tanqueros?|baja presion)\b)/i,
    recentFirst: true,
  },
  {
    id: 'rutas-cuenca-guayaquil',
    title: 'Rutas alternas Cuenca–Guayaquil y estado vial del Azuay',
    shortTitle: 'Rutas Cuenca–Guayaquil',
    href: '/guias/rutas-cuenca-guayaquil/',
    badge: 'Rutas del Azuay',
    imagePath: '/images/cuenca-bank/panoramica-cuenca-turi.jpg',
    pattern:
      /\b(via|vial|vialidad|molleturo|cajas|giron|pasaje|cuenca-azogues|sulupali|cierre|carretera|puente|derrumbe|deslizamiento|autopista|intercambiador)\b/i,
    newsPattern:
      /\b(molleturo|el empalme|zhud|cochancay|sulupali|cuenca-giron|giron-pasaje|vias? (de|del) azuay|vialidad)\b/i,
    recentFirst: true,
  },
  {
    id: 'telefonos-emergencia-cuenca',
    title: 'Teléfonos de emergencia en Cuenca y Azuay (911, ETAPA, Policía)',
    shortTitle: 'Teléfonos de emergencia',
    href: '/guias/telefonos-emergencia-cuenca/',
    badge: 'Seguridad y Urgencias',
    imagePath: '/images/cuenca-bank/centro-historico-cuenca.jpg',
    pattern:
      /\b(911|ecu 911|ecu911|policia|dinased|bombero|emergencia|hospital|salud|seguridad|extorsion|detenido|accidente|robo|asalto|fallecid|homicidio|sicariato)\b/i,
  },
  {
    id: 'tramites-municipio-cuenca-azuay',
    title: 'Trámites en Municipio de Cuenca, EMOV, Prefectura y SRI',
    shortTitle: 'Trámites Municipio y EMOV',
    href: '/guias/tramites-municipio-cuenca-azuay/',
    badge: 'Gestión Ciudadana',
    imagePath: '/images/cuenca-bank/parque-calderon-cuenca.jpg',
    pattern:
      /\b(municipio|municipal|alcaldia|prefectura|emov|sri|predio|predial|impuesto|matricula|patente|tramite|inversion|concejo|laudo|laudos|arbitraje|arbitrales|ordenanza)\b/i,
  },
];

function buildNormalizedSearchBlob(article: ArticleMatchInput): string {
  return normalizeForMatch(`${article.title} ${article.summary} ${(article.tags || []).join(' ')}`);
}

export function isOriginalArticle(article: Pick<ArticleMatchInput, 'sourceType' | 'isOriginalInvestigation'>): boolean {
  return Boolean(article.isOriginalInvestigation || article.sourceType === 'original');
}

export function getGuideMeta(id: GuideId): GuideMeta {
  const found = LOCAL_GUIDES.find((g) => g.id === id);
  if (!found) {
    throw new Error(`Unknown guide id: ${id}`);
  }
  return found;
}

export function getOtherGuides(currentId: GuideId): GuideMeta[] {
  return LOCAL_GUIDES.filter((g) => g.id !== currentId);
}

export function filterArticlesForGuide<T extends ArticleMatchInput>(
  articles: readonly T[],
  guideId: GuideId,
  limit = 6
): T[] {
  const guide = getGuideMeta(guideId);
  const newsPattern = guide.newsPattern ?? guide.pattern;
  return articles
    .filter((a) => newsPattern.test(buildNormalizedSearchBlob(a)))
    .sort((a, b) => {
      const aOrig = !guide.recentFirst && isOriginalArticle(a) ? 1 : 0;
      const bOrig = !guide.recentFirst && isOriginalArticle(b) ? 1 : 0;
      if (bOrig !== aOrig) return bOrig - aOrig;
      const aTime = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
      const bTime = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
      return bTime - aTime;
    })
    .slice(0, limit);
}

/** Fecha honesta de la guía: la de su nota más nueva o la de la última revisión de datos, la que sea posterior. */
export function fechaDeLaGuia(articles: readonly ArticleMatchInput[], guideId: GuideId): string {
  const fechas = filterArticlesForGuide(articles, guideId, articles.length)
    .map((a) => new Date(a.updatedAt || a.publishedAt || 0).getTime())
    .filter((t) => Number.isFinite(t));
  return new Date(Math.max(new Date(GUIAS_REVISADAS).getTime(), ...fechas)).toISOString();
}

export function matchContextualGuides(
  article: ArticleMatchInput,
  max = 2
): Array<{ title: string; href: string }> {
  const blob = buildNormalizedSearchBlob(article);
  const scored = LOCAL_GUIDES.map((g) => {
    const globalRegex = new RegExp(g.pattern.source, 'gi');
    const hits = blob.match(globalRegex);
    return {
      title: g.title,
      href: g.href,
      score: hits ? hits.length : 0,
    };
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return [
      {
        title: 'Cuenca Hoy: tablero en vivo de vías, agua, luz y servicios',
        href: '/cuenca-hoy/',
      },
    ];
  }

  return scored.slice(0, Math.max(1, max)).map(({ title, href }) => ({ title, href }));
}

export function buildGuideArticleSchema(params: {
  siteBase: string;
  pageUrl: string;
  headline: string;
  description: string;
  datePublished: string;
  dateModified: string;
  imagePath?: string;
}): Record<string, unknown> {
  const cleanBase = params.siteBase.replace(/\/$/, '');
  const relImage = params.imagePath || '/images/fallbacks/actualidad.jpg';
  const absImage = relImage.startsWith('http')
    ? relImage
    : `${cleanBase}${relImage.startsWith('/') ? relImage : `/${relImage}`}`;

  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: params.headline,
    description: params.description,
    image: [
      {
        '@type': 'ImageObject',
        url: absImage,
        width: 1200,
        height: 675,
      },
    ],
    datePublished: params.datePublished,
    dateModified: params.dateModified || params.datePublished,
    mainEntityOfPage: { '@type': 'WebPage', '@id': params.pageUrl },
    inLanguage: 'es-EC',
    author: {
      '@type': 'Organization',
      name: 'Redacción Cholofino',
      url: `${cleanBase}/sobre/#redaccion`,
    },
    publisher: {
      '@type': 'NewsMediaOrganization',
      name: 'Cholofino Noticias',
      url: cleanBase,
      logo: {
        '@type': 'ImageObject',
        url: `${cleanBase}/images/cholofino-logo-512.png`,
        width: 512,
        height: 512,
      },
    },
  };
}
