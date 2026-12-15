import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { sanitizeText, slugify } from '@cholofino/shared';

export const MAX_ARTICLE_TAGS = 5;

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_NEWS_CONTENT_DIR = resolve(__dirname, '../../../../apps/web/src/content/news');

export interface ExistingTagInfo {
  label: string;
  count: number;
}

/**
 * Mapa fijo de sinónimos editoriales para consolidar tags hacia una taxonomía limpia
 * y evitar páginas /tema/ duplicadas o huérfanas con 1 sola nota.
 */
export const TAG_SYNONYM_MAP: Record<string, string> = {
  // Typos frecuentes
  azsuy: 'azuay',
  ceunca: 'cuenca',
  ecaudor: 'ecuador',
  giron: 'girón',
  canar: 'cañar',

  // Tránsito y movilidad
  'accidente-de-transito': 'transito',
  'accidentes-de-transito': 'transito',
  'siniestro-vial': 'transito',
  'siniestros-viales': 'transito',
  'transito-vehicular': 'transito',
  choque: 'transito',
  atropello: 'transito',
  volcamiento: 'transito',
  emov: 'transito',
  'emov-ep': 'transito',
  'agente-civil': 'transito',
  'agentes-civiles': 'transito',

  // Municipio / Alcaldía de Cuenca
  alcaldia: 'municipio-de-cuenca',
  'alcaldia-de-cuenca': 'municipio-de-cuenca',
  municipio: 'municipio-de-cuenca',
  'municipio-cuenca': 'municipio-de-cuenca',
  'concejo-cantonal': 'municipio-de-cuenca',
  'gad-cuenca': 'municipio-de-cuenca',

  // Agua potable / ETAPA
  'agua-potable': 'etapa',
  alcantarillado: 'etapa',
  'etapa-ep': 'etapa',
  'corte-de-agua': 'etapa',
  'cortes-de-agua': 'etapa',
  'agua-en-cuenca': 'etapa',

  // Vialidad y carreteras
  vias: 'vialidad',
  carretera: 'vialidad',
  carreteras: 'vialidad',
  'cierre-vial': 'vialidad',
  'cierres-viales': 'vialidad',
  'emergencia-vial': 'vialidad',
  deslizamiento: 'vialidad',
  derrumbe: 'vialidad',
  'cuenca-molleturo': 'molleturo',

  // Seguridad y justicia
  inseguridad: 'seguridad',
  robo: 'seguridad',
  robos: 'seguridad',
  asalto: 'seguridad',
  asaltos: 'seguridad',
  sicariato: 'seguridad',
  linchamiento: 'seguridad',
  delincuencia: 'seguridad',
  criminalidad: 'seguridad',
  cronica: 'seguridad',
  sucesos: 'seguridad',
  policia: 'policia-nacional',
  dinased: 'policia-nacional',
  'guardia-ciudadana-cuenca': 'guardia-ciudadana',
  'cacm-c': 'guardia-ciudadana',
  cacm: 'guardia-ciudadana',
  'carcel-de-turi': 'turi',

  // Entidades y servicios
  prefectura: 'prefectura-del-azuay',
  'prefectura-azuay': 'prefectura-del-azuay',
  luz: 'centrosur',
  electricidad: 'centrosur',
  apagon: 'centrosur',
  apagones: 'centrosur',
  'corte-de-luz': 'centrosur',
  'cortes-de-luz': 'centrosur',
  'centrosur-ep': 'centrosur',
  'sector-electrico': 'energia',
  hidroelectricas: 'energia',

  // Clima y emergencias
  lluvia: 'clima',
  lluvias: 'clima',
  inundacion: 'clima',
  inundaciones: 'clima',
  'fenomeno-de-el-nino': 'clima',
  'fenomeno-el-nino': 'clima',
  inamhi: 'clima',

  // Transporte, deportes, salud y política
  'tranvia-de-cuenca': 'tranvia',
  'tranvia-cuatro-rios': 'tranvia',
  ligapro: 'futbol',
  'liga-pro': 'futbol',
  'seleccion-ecuatoriana': 'futbol',
  'seleccion-de-ecuador': 'futbol',
  'ponce-enriquez': 'camilo-ponce-enriquez',
  hospital: 'salud',
  hospitales: 'salud',
  msp: 'salud',
  asamblea: 'asamblea-nacional',
  impuestos: 'sri',
  navidad: 'navidad',
};

const CANONICAL_KNOWN_LABELS: ReadonlySet<string> = new Set([
  'transito',
  'municipio-de-cuenca',
  'etapa',
]);

let cachedNewsTags: { dir: string; loadedAtMs: number; tags: Map<string, ExistingTagInfo> } | null = null;

/**
 * Lee los tags ya publicados en apps/web/src/content/news para reutilizarlos antes de inventar nuevos.
 */
export function loadExistingNewsTags(
  newsDir: string = DEFAULT_NEWS_CONTENT_DIR
): Map<string, ExistingTagInfo> {
  const now = Date.now();
  if (
    cachedNewsTags &&
    cachedNewsTags.dir === newsDir &&
    now - cachedNewsTags.loadedAtMs < 60_000
  ) {
    return cachedNewsTags.tags;
  }

  const tags = new Map<string, ExistingTagInfo>();
  if (!existsSync(newsDir)) {
    return tags;
  }

  let files: string[];
  try {
    files = readdirSync(newsDir).filter((f) => f.endsWith('.md'));
  } catch {
    return tags;
  }

  for (const fname of files) {
    try {
      const content = readFileSync(resolve(newsDir, fname), 'utf-8');
      const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (!fmMatch?.[1]) continue;
      const parsed = YAML.parse(fmMatch[1]) as { tags?: unknown } | null;
      if (!parsed || !Array.isArray(parsed.tags)) continue;

      const seenInNote = new Set<string>();
      for (const raw of parsed.tags) {
        if (typeof raw !== 'string') continue;
        const clean = sanitizeText(raw).trim();
        const s = slugify(clean);
        if (!s || seenInNote.has(s)) continue;
        seenInNote.add(s);

        const prev = tags.get(s);
        if (prev) {
          prev.count += 1;
        } else {
          tags.set(s, { label: clean, count: 1 });
        }
      }
    } catch {
      // Omitir archivos con frontmatter malformado sin detener la corrida
    }
  }

  cachedNewsTags = { dir: newsDir, loadedAtMs: now, tags };
  return tags;
}

const STOPWORDS_ES = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'en', 'y', 'por', 'para', 'con']);

function meaningfulSlugTokens(slug: string): string[] {
  return slug
    .split('-')
    .filter((tok) => tok.length >= 3 && !STOPWORDS_ES.has(tok));
}

function findMatchingExistingTag(
  candidateSlug: string,
  existingTags: ReadonlyMap<string, ExistingTagInfo>
): string | null {
  if (!candidateSlug || existingTags.size === 0) return null;

  const exact = existingTags.get(candidateSlug);
  if (exact) return exact.label;

  const candTokens = meaningfulSlugTokens(candidateSlug);
  if (candTokens.length === 0) return null;

  let bestLabel: string | null = null;
  let bestScore = 0;

  for (const [exSlug, info] of existingTags.entries()) {
    const exTokens = meaningfulSlugTokens(exSlug);
    if (exTokens.length === 0) continue;

    // Reutilizar si comparten todos los tokens principales o hay inclusión directa clara
    const candContainsAllEx = exTokens.every((t) => candTokens.includes(t));
    const exContainsAllCand = candTokens.every((t) => exTokens.includes(t));
    if (!candContainsAllEx && !exContainsAllCand) continue;

    const score = info.count * 10 + (exTokens.length === candTokens.length ? 5 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestLabel = info.label;
    }
  }

  return bestLabel;
}

export interface NormalizeArticleTagsOptions {
  fallbackZone: string;
  fallbackCategory: string;
  existingTags?: ReadonlyMap<string, ExistingTagInfo>;
  newsDir?: string;
  maxTags?: number;
}

/**
 * Normaliza, aplica mapa de sinónimos, reutiliza tags existentes y limita a máximo 5 tags por nota.
 */
export function normalizeArticleTags(
  rawTags: unknown,
  options: NormalizeArticleTagsOptions
): string[] {
  const maxTags = Math.max(2, Math.min(MAX_ARTICLE_TAGS, options.maxTags ?? MAX_ARTICLE_TAGS));
  const existingTags =
    options.existingTags ??
    (options.newsDir === '' ? new Map() : loadExistingNewsTags(options.newsDir));

  const bySlug = new Map<string, string>();
  const list = Array.isArray(rawTags) ? rawTags : [];

  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = sanitizeText(item).replace(/^#+/, '').trim();
    if (trimmed.length < 2 || trimmed.length > 40) continue;

    const bareKey = trimmed
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const rawSlug = slugify(trimmed);
    if (!rawSlug) continue;

    const mapped = TAG_SYNONYM_MAP[rawSlug] || TAG_SYNONYM_MAP[bareKey];
    let candidate = mapped || trimmed;
    let finalSlug = slugify(candidate);
    if (!finalSlug) continue;

    // Prioriza tags ya existentes en apps/web/src/content/news antes de inventar uno nuevo
    if (!CANONICAL_KNOWN_LABELS.has(candidate)) {
      const reused = findMatchingExistingTag(finalSlug, existingTags);
      if (reused) {
        candidate = reused;
        finalSlug = slugify(candidate) || finalSlug;
      }
    }

    const prev = bySlug.get(finalSlug);
    if (
      !prev ||
      (!CANONICAL_KNOWN_LABELS.has(prev) &&
        !/[\u00C0-\u017F]/.test(prev) &&
        /[\u00C0-\u017F]/.test(candidate))
    ) {
      bySlug.set(finalSlug, candidate);
    }

    if (bySlug.size >= maxTags) break;
  }

  if (bySlug.size < 2) {
    const fallbacks = [
      options.fallbackZone.toLowerCase(),
      options.fallbackCategory.toLowerCase(),
      'ecuador',
    ];
    for (const fb of fallbacks) {
      const k = slugify(fb);
      if (k && !bySlug.has(k)) {
        const reused = findMatchingExistingTag(k, existingTags);
        bySlug.set(k, reused || fb);
      }
      if (bySlug.size >= 2) break;
    }
  }

  return Array.from(bySlug.values()).slice(0, maxTags);
}
