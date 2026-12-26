export const ARCHIVE_OR_PAGINATION_URL_RE =
  /(?:\/page\/\d+(?:\/|$|\?)|\/pagina\/\d+(?:\/|$|\?)|[?&]paged=\d+|\/archivo[s]?(?:\/|$)|\/hemeroteca(?:\/|$))/i;

const SPANISH_MONTHS: Record<string, number> = {
  enero: 1,
  febrero: 2,
  marzo: 3,
  abril: 4,
  mayo: 5,
  junio: 6,
  julio: 7,
  agosto: 8,
  septiembre: 9,
  setiembre: 9,
  octubre: 10,
  noviembre: 11,
  diciembre: 12,
};

const HISTORICAL_FRAMING_RE =
  /\b(?:sentencia|antecedente|precedente|desde\s+el|desde\s+\d|vigente\s+desde|ley\s+de|decreto\s+de|contrato\s+de|firmad[oa]\s+en|fundad[oa]|inaugurad[oa]|fallecid[oa]|registrad[oa]\s+en\s+20|en\s+comparacion|respecto\s+a|hace\s+\d+|periodo\s+20\d\d|el\s+ano\s+pasado|en\s+el\s+ano\s+20)\b/i;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 2000 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function toMiddayUtcIso(year: number, month: number, day: number): string | undefined {
  if (!isValidCalendarDate(year, month, day)) return undefined;
  return new Date(Date.UTC(year, month - 1, day, 12, 0, 0)).toISOString();
}

function foldPlain(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function getEcuadorDateParts(ms: number): { dateKey: string; hour: number } {
  const dateKey = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil',
  }).format(new Date(ms));
  const rawHour = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Guayaquil',
    hour: '2-digit',
    hour12: false,
  }).format(new Date(ms));
  const hour = Number.parseInt(rawHour, 10) % 24;
  return { dateKey, hour: Number.isFinite(hour) ? hour : 0 };
}

/**
 * Returns true if the URL is an archive, pagination (`/page/593`), or hemeroteca hub rather than a single news post.
 */
export function isArchiveOrPaginationUrl(url: string): boolean {
  return ARCHIVE_OR_PAGINATION_URL_RE.test(String(url || '').trim());
}

/**
 * Extracts a calendar publication date embedded in a URL (`/YYYY/MM/DD/` or `YYYY-MM-DD`).
 */
export function extractDateFromUrl(url: string): string | undefined {
  const clean = String(url || '').trim();
  if (!clean) return undefined;

  const slashMatch = clean.match(/(?:^|\/)(20\d{2})\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])(?:\/|$|\?)/);
  if (slashMatch) {
    return toMiddayUtcIso(
      Number.parseInt(slashMatch[1], 10),
      Number.parseInt(slashMatch[2], 10),
      Number.parseInt(slashMatch[3], 10)
    );
  }

  const dashMatch = clean.match(/\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/);
  if (dashMatch) {
    return toMiddayUtcIso(
      Number.parseInt(dashMatch[1], 10),
      Number.parseInt(dashMatch[2], 10),
      Number.parseInt(dashMatch[3], 10)
    );
  }

  return undefined;
}

function parseMetaTagAttr(tagHtml: string, attrName: string): string | undefined {
  const m = tagHtml.match(new RegExp(`\\b${attrName}\\s*=\\s*["']([^"']+)["']`, 'i'));
  return m?.[1]?.trim();
}

/**
 * Extracts the canonical article publication timestamp from HTML metadata (`article:published_time`,
 * meta pubdate/date tags, JSON-LD `datePublished`, or `<time datetime>`), ignoring `dateModified`.
 */
export function extractPublishedDateFromHtml(html: string): string | undefined {
  const rawHtml = String(html || '');
  if (!rawHtml) return undefined;

  const metaTags = rawHtml.match(/<meta\b[^>]*>/gi) || [];

  // 1. <meta property="article:published_time" content="...">
  for (const tag of metaTags) {
    const prop = parseMetaTagAttr(tag, 'property')?.toLowerCase();
    if (prop === 'article:published_time' || prop === 'og:article:published_time') {
      const content = parseMetaTagAttr(tag, 'content');
      if (content) {
        const ms = Date.parse(content);
        if (Number.isFinite(ms)) return new Date(ms).toISOString();
      }
    }
  }

  // 2. <meta name="pubdate|publish-date|date|DC.date.issued" content="...">
  for (const tag of metaTags) {
    const name = parseMetaTagAttr(tag, 'name')?.toLowerCase();
    if (
      name === 'pubdate' ||
      name === 'publish-date' ||
      name === 'publishdate' ||
      name === 'date' ||
      name === 'dc.date.issued' ||
      name === 'dc.date'
    ) {
      const content = parseMetaTagAttr(tag, 'content');
      if (content) {
        const ms = Date.parse(content);
        if (Number.isFinite(ms)) return new Date(ms).toISOString();
      }
    }
  }

  // 3. JSON-LD "datePublished": "..." (never dateModified)
  const jsonLdScripts = rawHtml.match(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) || [];
  for (const script of jsonLdScripts) {
    const m = script.match(/"datePublished"\s*:\s*"([^"]+)"/i);
    if (m?.[1]) {
      const ms = Date.parse(m[1].trim());
      if (Number.isFinite(ms)) return new Date(ms).toISOString();
    }
  }
  const inlineDatePublished = rawHtml.match(/"datePublished"\s*:\s*"([^"]+)"/i);
  if (inlineDatePublished?.[1]) {
    const ms = Date.parse(inlineDatePublished[1].trim());
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }

  // 4. <time datetime="...">
  const timeMatch = rawHtml.match(/<time\b[^>]*\bdatetime\s*=\s*["']([^"']+)["'][^>]*>/i);
  if (timeMatch?.[1]) {
    const ms = Date.parse(timeMatch[1].trim());
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }

  return undefined;
}

const HORA_EN_QUE_YA_ES_DE_AYER = 6;

/**
 * Solo lo del día, por decisión del dueño (25 dic 2026). Lo de anoche, desde las 19:00, vale únicamente en la madrugada:
 * al amanecer ya es de ayer.
 */
export function evaluateFreshnessIso(
  publishedAtIso: string | undefined,
  options?: {
    nowMs?: number;
    maxAgeHours?: number;
    requireSameEcuadorDayOrLatePrevEvening?: boolean;
  }
): { fresh: boolean; ageHours: number; reason?: string } {
  const nowMs = options?.nowMs ?? Date.now();
  const envMaxHours = Number.parseInt(process.env.MAX_ARTICLE_AGE_HOURS || '', 10);
  const maxAgeHours = options?.maxAgeHours ?? (Number.isFinite(envMaxHours) && envMaxHours > 0 ? envMaxHours : 20);
  const requireSameDay = options?.requireSameEcuadorDayOrLatePrevEvening ?? true;

  if (!publishedAtIso || !String(publishedAtIso).trim()) {
    return { fresh: false, ageHours: Number.POSITIVE_INFINITY, reason: 'missing-or-invalid-date' };
  }

  const pubMs = Date.parse(String(publishedAtIso).trim());
  if (!Number.isFinite(pubMs)) {
    return { fresh: false, ageHours: Number.POSITIVE_INFINITY, reason: 'missing-or-invalid-date' };
  }

  const futureHours = (pubMs - nowMs) / 3600_000;
  if (futureHours > 6) {
    return { fresh: false, ageHours: -futureHours, reason: 'future-date' };
  }

  const ageHours = Math.max(0, (nowMs - pubMs) / 3600_000);
  if (ageHours > maxAgeHours) {
    return { fresh: false, ageHours, reason: 'stale-age-hours' };
  }

  if (requireSameDay) {
    const itemEc = getEcuadorDateParts(pubMs);
    const todayEc = getEcuadorDateParts(nowMs);
    if (itemEc.dateKey < todayEc.dateKey) {
      const [iy, im, id] = itemEc.dateKey.split('-').map((n) => Number.parseInt(n, 10));
      const [ty, tm, td] = todayEc.dateKey.split('-').map((n) => Number.parseInt(n, 10));
      const diffDays = Math.round(
        (Date.UTC(ty, tm - 1, td) - Date.UTC(iy, im - 1, id)) / (24 * 60 * 60 * 1000)
      );
      if (diffDays >= 2 || itemEc.hour < 19 || todayEc.hour >= HORA_EN_QUE_YA_ES_DE_AYER) {
        return { fresh: false, ageHours, reason: 'stale-previous-ecuador-day' };
      }
    }
  }

  return { fresh: true, ageHours };
}

const OPINION_OR_COLUMN_URL_RE =
  /(?:^|\/)(?:opinion|cartas-al-director|cartas-de-lectores|editorial|editoriales|columnistas?|columnas|blogs?|empresas-marketing)(?:\/|$|\?)/i;

const OPINION_OR_COLUMN_HEADLINE_RE =
  /^(?:opinion|columna|editorial|carta\s+al\s+director)\s*[:|–-]/i;

const OPINION_OR_PROMO_PHRASE_RE =
  /\b(?:cartas\s+al\s+director|revela\s+el\s+error\s+que\s+cometen\s+las\s+empresas)\b/i;

/**
 * Returns true if the URL or headline belongs to opinion, letters to the editor,
 * editorials, or generic marketing columns rather than hard local news.
 */
export function isOpinionOrEditorialColumn(
  url: string,
  title = '',
  summary = ''
): boolean {
  const cleanUrl = String(url || '').trim();
  if (cleanUrl && OPINION_OR_COLUMN_URL_RE.test(foldPlain(cleanUrl))) {
    return true;
  }
  const cleanTitle = foldPlain(title).trim();
  if (cleanTitle && OPINION_OR_COLUMN_HEADLINE_RE.test(cleanTitle)) {
    return true;
  }
  const combined = `${cleanTitle} ${foldPlain(summary).slice(0, 300)}`.trim();
  return Boolean(combined && OPINION_OR_PROMO_PHRASE_RE.test(combined));
}

/**
 * Returns true when an ISO timestamp falls in the overnight CMS/print batch-dump
 * window in Ecuador (00:00-05:30 ECT), when TV/print outlets bulk-upload older features.
 */
export function isOvernightBatchDumpTimestamp(publishedAtIso: string | undefined): boolean {
  if (!publishedAtIso || !String(publishedAtIso).trim()) return false;
  const ms = Date.parse(String(publishedAtIso).trim());
  if (!Number.isFinite(ms)) return false;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Guayaquil',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ms));
  const hour = (Number.parseInt(parts.find((p) => p.type === 'hour')?.value || '', 10) || 0) % 24;
  const minute = Number.parseInt(parts.find((p) => p.type === 'minute')?.value || '', 10) || 0;
  return hour < 5 || (hour === 5 && minute <= 30);
}

/**
 * Evaluates whether an article is fresh enough for Facebook distribution (strict <=6h for routine
 * posts and blocks aged overnight 00:00-05:30 ECT batch dumps), while allowing <=8h for violent/breaking news.
 */
export function evaluateSocialFreshnessForFacebook(params: {
  publishedAtIso?: string;
  nowMs?: number;
  maxRoutineHours?: number;
  maxBreakingHours?: number;
  isBreakingOrViolence?: boolean;
}): { eligible: boolean; ageHours: number; reason?: string } {
  const iso = String(params.publishedAtIso || '').trim();
  if (!iso) return { eligible: true, ageHours: 0 };
  const pubMs = Date.parse(iso);
  if (!Number.isFinite(pubMs)) return { eligible: true, ageHours: 0 };

  const nowMs = params.nowMs ?? Date.now();
  const envRoutine = Number.parseInt(process.env.FB_MAX_SOCIAL_AGE_HOURS || '', 10);
  const maxRoutineHours =
    params.maxRoutineHours ?? (Number.isFinite(envRoutine) && envRoutine > 0 ? envRoutine : 6);
  const maxBreakingHours = params.maxBreakingHours ?? 8;
  const ageHours = Math.max(0, (nowMs - pubMs) / 3600_000);

  if (params.isBreakingOrViolence) {
    return ageHours <= maxBreakingHours
      ? { eligible: true, ageHours }
      : { eligible: false, ageHours, reason: 'social-stale-breaking' };
  }

  if (isOvernightBatchDumpTimestamp(iso) && ageHours > 4) {
    return { eligible: false, ageHours, reason: 'overnight-batch-dump' };
  }
  if (ageHours > maxRoutineHours) {
    return { eligible: false, ageHours, reason: 'social-stale-over-6h' };
  }
  return { eligible: true, ageHours };
}

function findExplicitDatesWithIndices(
  text: string
): Array<{ year: number; month: number; day: number; isoDate: string; index: number; endIndex: number }> {
  const results: Array<{
    year: number;
    month: number;
    day: number;
    isoDate: string;
    index: number;
    endIndex: number;
  }> = [];
  const raw = String(text || '');
  if (!raw) return results;

  const esRe =
    /\b([0-3]?\d)\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s+(?:de|del)\s+(20\d{2})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = esRe.exec(raw)) !== null) {
    const day = Number.parseInt(m[1], 10);
    const month = SPANISH_MONTHS[m[2].toLowerCase()] || 0;
    const year = Number.parseInt(m[3], 10);
    if (isValidCalendarDate(year, month, day)) {
      results.push({
        year,
        month,
        day,
        isoDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        index: m.index,
        endIndex: m.index + m[0].length,
      });
    }
  }

  const isoRe = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g;
  while ((m = isoRe.exec(raw)) !== null) {
    const year = Number.parseInt(m[1], 10);
    const month = Number.parseInt(m[2], 10);
    const day = Number.parseInt(m[3], 10);
    if (isValidCalendarDate(year, month, day)) {
      results.push({
        year,
        month,
        day,
        isoDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        index: m.index,
        endIndex: m.index + m[0].length,
      });
    }
  }

  const dmyRe = /\b(0?[1-9]|[12]\d|3[01])\/(0?[1-9]|1[0-2])\/(20\d{2})\b/g;
  while ((m = dmyRe.exec(raw)) !== null) {
    const day = Number.parseInt(m[1], 10);
    const month = Number.parseInt(m[2], 10);
    const year = Number.parseInt(m[3], 10);
    if (isValidCalendarDate(year, month, day)) {
      results.push({
        year,
        month,
        day,
        isoDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        index: m.index,
        endIndex: m.index + m[0].length,
      });
    }
  }

  return results;
}

/**
 * Inspects rewritten article metadata and lead copy (`factBox`, `title`, `summary`, `keyPoints`, first 2 paragraphs)
 * to catch historical events presented as today's news (e.g., an event dated "14 de mayo de 2025" in Dec 2026).
 */
export function detectStaleEventDateInArticle(
  article: {
    title?: string;
    summary?: string;
    factBox?: Array<{ label: string; value: string }>;
    keyPoints?: string[];
    body?: string;
  },
  nowMs = Date.now(),
  maxPastDays = 4
): { stale: boolean; detectedDate?: string; reason?: string } {
  const maxPastMs = Math.max(1, maxPastDays) * 24 * 60 * 60 * 1000;
  const nowEcDateKey = getEcuadorDateParts(nowMs).dateKey;
  const [ny, nm, nd] = nowEcDateKey.split('-').map((n) => Number.parseInt(n, 10));
  const nowEcMiddayMs = Date.UTC(ny, nm - 1, nd, 12, 0, 0);

  const isDateTooOld = (year: number, month: number, day: number): boolean => {
    const candidateMs = Date.UTC(year, month - 1, day, 12, 0, 0);
    return nowEcMiddayMs - candidateMs > maxPastMs;
  };

  // Check 1: factBox event/election/session dates
  const factEventLabelRe = /fecha|elecci[oó]n|sesi[oó]n|ocurri[oó]|hecho|suceso/i;
  const factIgnoreLabelRe =
    /precedente|sentencia|vigencia|inicio de obra|fundaci[oó]n|plazo|l[ií]mite|cierre|pr[oó]ximo/i;
  for (const row of article.factBox || []) {
    const label = String(row?.label || '');
    const value = String(row?.value || '');
    if (!factEventLabelRe.test(label) || factIgnoreLabelRe.test(label)) continue;
    for (const d of findExplicitDatesWithIndices(value)) {
      if (isDateTooOld(d.year, d.month, d.day)) {
        return { stale: true, detectedDate: d.isoDate, reason: 'stale-factbox-date' };
      }
    }
  }

  // Check 2: title, summary, keyPoints, first 2 paragraphs of body
  const firstTwoParagraphs = String(article.body || '')
    .split(/\r?\n\s*\r?\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !p.startsWith('##'))
    .slice(0, 2);

  const sections = [
    String(article.title || ''),
    String(article.summary || ''),
    ...(article.keyPoints || []).map((k) => String(k || '')),
    ...firstTwoParagraphs,
  ].filter(Boolean);

  for (const section of sections) {
    const dates = findExplicitDatesWithIndices(section);
    for (const d of dates) {
      if (!isDateTooOld(d.year, d.month, d.day)) continue;
      const start = Math.max(0, d.index - 80);
      const end = Math.min(section.length, d.endIndex + 80);
      const contextFolded = foldPlain(section.slice(start, end));
      if (!HISTORICAL_FRAMING_RE.test(contextFolded)) {
        return { stale: true, detectedDate: d.isoDate, reason: 'stale-event-date-in-copy' };
      }
    }
  }

  return { stale: false };
}

/** El día en Ecuador de una fecha: a las 19:00 de Cuenca en horario universal ya es mañana. */
export const diaEnEcuador = (iso: string): string => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? getEcuadorDateParts(ms).dateKey : iso.slice(0, 10);
};

const MESES = Object.keys(SPANISH_MONTHS).join('|');
const ES_ACTUAL = /\b(hoy|ayer|anoche|esta (?:manana|tarde|noche|madrugada)|este (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)|en las ultimas horas)\b/i;

/** Fechas que son el punto de partida de una novedad, no el hecho: "rige desde el 16", "el crimen ocurrido el martes 22". */
const ES_ANTECEDENTE = /\b(desde|vigencia|pasado|ultimo|antecedente|declarad[oa]|dispuso|ratific\w+|ocurrid[oa]|entre|elecciones|investig\w+|detenid\w+|procesad\w+|denunci\w+)\b/i;
const esAntecedente = (texto: string, i: number): boolean => ES_ANTECEDENTE.test(foldPlain(texto.slice(Math.max(0, i - 48), i)));

/** Días entre hoy y cada fecha escrita sin año. "Avenida 24 de Mayo" o "9 de Octubre" no son fechas: llevan el mes con mayúscula. */
function diasDesdeFechasSinAnio(texto: string, nowMs: number): Array<{ dias: number; antecedente: boolean }> {
  const [y, m, d] = getEcuadorDateParts(nowMs).dateKey.split('-').map(Number) as [number, number, number];
  const hoy = Date.UTC(y, m - 1, d);
  const sale: Array<{ dias: number; antecedente: boolean }> = [];
  for (const x of texto.matchAll(new RegExp(`(?<![\\d.,:])([0-3]?\\d)(?: (?:y|al?|o) ([0-3]?\\d))? de (${MESES})(?! (?:de|del) (?:19|20)\\d{2})\\b`, 'g'))) {
    if (/\b(?:avenida|av\.|calle|barrio|parque|plaza|mercado|escuela|colegio|unidad educativa|cooperativa|club)\s+$/i.test(texto.slice(Math.max(0, x.index - 20), x.index))) continue;
    const mes = SPANISH_MONTHS[x[3]!]!;
    const ms = Date.UTC(y, mes - 1, Number(x[2] ?? x[1]));
    // "El 4 de enero", leído en diciembre, es el que viene.
    const dias = Math.round((hoy - ms) / 86_400_000);
    sale.push({ dias: dias > 300 ? -1 : dias < -300 ? dias + 365 : dias, antecedente: esAntecedente(texto, x.index) });
  }
  return sale;
}

/**
 * La nota se publicó hoy, pero ¿cuenta algo de hoy? Si todas las fechas que da son de hace tres días o más y nada dice que
 * haya una novedad, es una noticia vieja con fecha nueva. Un antecedente junto a una fecha reciente no la descarta.
 */
export function cuentaAlgoDeOtroDia(
  nota: { title: string; summary?: string; keyPoints?: readonly string[]; factBox?: ReadonlyArray<{ label: string; value: string }>; body?: string },
  nowMs = Date.now()
): boolean {
  const texto = [nota.title, nota.summary ?? '', ...(nota.keyPoints ?? []), ...(nota.factBox ?? []).map((f) => `${f.label}: ${f.value}`), nota.body ?? ''].join('. ');
  if (ES_ACTUAL.test(foldPlain(texto))) return false;
  const [y, m, d] = getEcuadorDateParts(nowMs).dateKey.split('-').map(Number) as [number, number, number];
  const fechas = [
    ...findExplicitDatesWithIndices(texto).map((f) => ({ dias: Math.round((Date.UTC(y, m - 1, d) - Date.UTC(f.year, f.month - 1, f.day)) / 86_400_000), antecedente: esAntecedente(texto, f.index) })),
    ...diasDesdeFechasSinAnio(texto, nowMs),
  ];
  // Una sola fecha reciente o futura basta. Más de un mes atrás es historia, no el hecho.
  if (fechas.some((f) => f.dias < 3)) return false;
  return fechas.some((f) => !f.antecedente && f.dias <= 31);
}
