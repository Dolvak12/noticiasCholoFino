import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RewrittenArticle } from '../ai/paraphraser.js';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import { hashUrl } from '../store/stateStore.js';
import { evaluateEditorialQuality } from './qualityBenchmark.js';

/**
 * Los sucesos se aprueban solos, pero no a ciegas: sin respaldo, sin atribución o con datos que exponen a una persona
 * particular no salen. Lo retenido se vuelve a revisar cuando aparece otra fuente.
 */
const AUTORIDAD =
  /\b(polic[ií]a|fiscal[ií]a|ecu ?911|bomberos|gobernaci[oó]n|gobernador[a]?|dinased|comisi[oó]n de tr[aá]nsito|cte|emov|ministerio|municipio|alcald[ií]a|prefectura|ej[eé]rcito|fuerzas armadas|snai|consejo de la judicatura|tribunal|juzgado|gesti[oó]n de riesgos|cruz roja|hospital|guardia ciudadana|sgr)\b/i;
// "identificado como Juan…", "alias…" o "Juan Pérez, de 34 años": nombrar a quien aún no tiene sentencia es el mayor riesgo.
const NOMBRE = '[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:\\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ.]+)+';
const PERSONA_EXPUESTA = [
  new RegExp(`(?:identificad[oa]s? como|responde al nombre de|de nombre)\\s+(?:alias\\s+)?${NOMBRE}`),
  /\balias\s+[“"«']?[A-ZÁÉÍÓÚÑ]/,
  new RegExp(`${NOMBRE},?\\s+de\\s+\\d{1,2}\\s+años`),
  // "Juan P. falleció": el 29 de diciembre de 2026 salió así una víctima. "Manuel J. Calle" es una calle y "Serie B." un torneo.
  /(?<![\p{L}\d])(?!(?:Serie|Grupo|Zona|Bloque|Plan|Clase|Tipo|Categoría|Vitamina|Hepatitis|Influenza|Torre|Edificio|Línea|Ruta|Lote|Manzana|Sala|Liga|Copa|Puerta|Anexo|Planta|Parqueadero)\s)\p{Lu}\p{Ll}{2,}\s\p{Lu}\.(?=\s*(?:$|[,;:)"”»]|(?:\p{Ll}|\d)))/u,
];

export const exponeAUnParticular = (texto: string): boolean => PERSONA_EXPUESTA.some((re) => re.test(texto));

export interface Revision {
  aprobada: boolean;
  motivos: string[];
}

export function revisarSuceso(article: Partial<RewrittenArticle>, raw: Partial<RawNewsItem> | undefined, fuentes: string[]): Revision {
  const cuerpo = [...(article.bodyParagraphs ?? []), ...(article.sections ?? []).flatMap((s) => s.paragraphs)];
  const texto = [article.title, article.summary, ...(article.keyPoints ?? []), ...cuerpo].filter(Boolean).join(' ');
  // La ficha, Facebook y el video también se publican.
  const guion = article.videoScript;
  const todo = [texto, ...(article.factBox ?? []).map((f) => f.value), article.citizenImpact, article.fbCaption, ...(guion ? Object.values(guion).flat() : [])]
    .filter((t) => typeof t === 'string')
    .join('\n');
  const calidad = evaluateEditorialQuality({
    title: article.title ?? '',
    summary: article.summary ?? '',
    keyPoints: article.keyPoints,
    bodyParagraphs: article.bodyParagraphs ?? [],
    sections: article.sections,
    factBox: article.factBox,
    citizenImpact: article.citizenImpact,
    locationQuery: article.locationQuery,
    category: article.category,
    zone: article.zone,
    sources: fuentes.map((name) => ({ name, url: raw?.link ?? '' })),
  });
  const oficial = raw?.sourceType === 'official' || /\.gob\.ec\b/.test(raw?.link ?? '');
  const citaAutoridad = AUTORIDAD.test(cuerpo.join(' '));

  const motivos = [...calidad.safetyFlags];
  if (!oficial && fuentes.length < 2 && !citaAutoridad) motivos.push('No nombra una autoridad ni hay segunda fuente.');
  if (exponeAUnParticular(todo)) motivos.push('Nombra a una persona particular involucrada.');
  if (calidad.score < 70) motivos.push(`Calidad editorial ${calidad.score}/100, mínimo 70.`);
  return { aprobada: motivos.length === 0, motivos };
}

/** Traduce lo que retuvo la nota en un encargo para rehacerla: así un hecho violento no se pierde por la redacción. */
export function comoCorregir(motivos: string[]): string[] {
  return motivos.map((m) => {
    if (m.startsWith('Nombra a una persona')) {
      return 'Quita de toda la nota (titular, claves, cuerpo, ficha, Facebook y guion) los nombres, iniciales y alias de víctimas, detenidos y sospechosos. Di "un hombre de 34 años", "una mujer", "un adolescente".';
    }
    if (m.startsWith('No nombra una autoridad')) {
      return 'Di en el cuerpo qué autoridad informó o investiga (Policía, Fiscalía, ECU 911, Bomberos, EMOV), solo si consta en el dossier. Si no consta, no la inventes: di que falta la versión oficial.';
    }
    return m;
  });
}

/** En out/ porque es la única carpeta del worker que sobrevive cuando se reconstruye el contenedor. */
const archivo = (repoRoot: string, link: string) => resolve(repoRoot, 'apps/pipeline/out/revision', `${hashUrl(link)}.json`);

export function anotarRetenida(repoRoot: string, link: string, fuentes: number, motivos: string[]): void {
  mkdirSync(resolve(repoRoot, 'apps/pipeline/out/revision'), { recursive: true });
  const intentos = (leerRetenida(repoRoot, link)?.intentos ?? 0) + 1;
  writeFileSync(archivo(repoRoot, link), JSON.stringify({ fecha: new Date().toISOString(), fuentes, motivos, intentos }), 'utf-8');
}

function leerRetenida(repoRoot: string, link: string): { fuentes?: number; intentos?: number } | undefined {
  try {
    return JSON.parse(readFileSync(archivo(repoRoot, link), 'utf-8')) as { fuentes?: number; intentos?: number };
  } catch {
    return undefined;
  }
}

const INTENTOS_CON_PASE = 3;

/**
 * Evita gastar IA en cada vuelta: una nota retenida solo se rehace si ahora la cubren más fuentes. Un hecho violento con
 * pase tiene tres oportunidades.
 */
export function sigueRetenida(repoRoot: string, link: string, fuentes: number, pase = false): boolean {
  const previa = leerRetenida(repoRoot, link);
  if (!previa) return false;
  if (pase && (previa.intentos ?? 1) < INTENTOS_CON_PASE) return false;
  return fuentes <= Number(previa.fuentes ?? 0);
}
