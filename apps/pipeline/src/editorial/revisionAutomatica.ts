import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
];

export interface Revision {
  aprobada: boolean;
  motivos: string[];
}

export function revisarSuceso(article: Partial<RewrittenArticle>, raw: Partial<RawNewsItem> | undefined, fuentes: string[]): Revision {
  const cuerpo = [...(article.bodyParagraphs ?? []), ...(article.sections ?? []).flatMap((s) => s.paragraphs)];
  const texto = [article.title, article.summary, ...(article.keyPoints ?? []), ...cuerpo].filter(Boolean).join(' ');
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
  if (PERSONA_EXPUESTA.some((re) => re.test(texto))) motivos.push('Nombra a una persona particular involucrada.');
  if (calidad.score < 70) motivos.push(`Calidad editorial ${calidad.score}/100, mínimo 70.`);
  return { aprobada: motivos.length === 0, motivos };
}

/** En out/ porque es la única carpeta del worker que sobrevive cuando se reconstruye el contenedor. */
const archivo = (repoRoot: string, link: string) => resolve(repoRoot, 'apps/pipeline/out/revision', `${hashUrl(link)}.json`);

export function anotarRetenida(repoRoot: string, link: string, fuentes: number, motivos: string[]): void {
  mkdirSync(resolve(repoRoot, 'apps/pipeline/out/revision'), { recursive: true });
  writeFileSync(archivo(repoRoot, link), JSON.stringify({ fecha: new Date().toISOString(), fuentes, motivos }), 'utf-8');
}

/** Evita gastar IA en cada vuelta: una nota retenida solo se rehace si ahora la cubren más fuentes. */
export function sigueRetenida(repoRoot: string, link: string, fuentes: number): boolean {
  const f = archivo(repoRoot, link);
  if (!existsSync(f)) return false;
  try {
    return fuentes <= Number((JSON.parse(readFileSync(f, 'utf-8')) as { fuentes?: number }).fuentes ?? 0);
  } catch {
    return false;
  }
}
