import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  extractDocumentIntelligence,
  isCrimeOrPoliceNews,
  leerContratos,
  leerPromesas,
  locateCuencaTerritory,
  type Contrato,
  type Promesa,
} from '@cholofino/shared';
import type { Antecedente } from './redaccion.js';

interface CacheEntry {
  repoRoot: string;
  signature: string;
  contratos: Contrato[];
  promesas: Array<{ autoridad: string; cargo: string; promesa: Promesa }>;
}

const STOPWORDS = new Set([
  'para', 'como', 'este', 'esta', 'estos', 'estas', 'sobre', 'entre', 'desde',
  'hasta', 'cuenca', 'azuay', 'ecuador', 'canton', 'ciudad', 'gobierno', 'publica',
  'publico', 'servicio', 'servicios', 'proyecto', 'programa', 'adquisicion',
  'contratacion', 'proceso', 'mediante', 'todos', 'todas', 'anos', 'meses',
  'donde', 'cuando', 'porque', 'contra', 'segun', 'durante', 'hacia', 'bajo',
]);

let cache: CacheEntry | null = null;

export function limpiarCacheContextoObservatorio(): void {
  cache = null;
}

function normalize(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of normalize(text).split(/[^a-z0-9]+/)) {
    if (w.length >= 4 && !STOPWORDS.has(w)) {
      out.add(w);
    }
  }
  return out;
}

function getFileSignature(path: string): string {
  if (!existsSync(path)) return 'missing';
  try {
    const st = statSync(path);
    return `${st.size}:${Math.floor(st.mtimeMs)}`;
  } catch {
    return 'err';
  }
}

function loadObservatorioData(repoRoot: string): {
  contratos: Contrato[];
  promesas: Array<{ autoridad: string; cargo: string; promesa: Promesa }>;
} {
  const contratosPath = resolve(repoRoot, 'apps/web/src/content/contratos.json');
  const promesasPath = resolve(repoRoot, 'apps/web/src/content/promesas.json');
  const signature = `${getFileSignature(contratosPath)}|${getFileSignature(promesasPath)}`;

  if (cache && cache.repoRoot === repoRoot && cache.signature === signature) {
    return { contratos: cache.contratos, promesas: cache.promesas };
  }

  let contratos: Contrato[] = [];
  if (existsSync(contratosPath)) {
    try {
      const raw = JSON.parse(readFileSync(contratosPath, 'utf-8'));
      contratos = leerContratos(raw).datos?.contratos ?? [];
    } catch {
      contratos = [];
    }
  }

  const promesas: Array<{ autoridad: string; cargo: string; promesa: Promesa }> = [];
  if (existsSync(promesasPath)) {
    try {
      const raw = JSON.parse(readFileSync(promesasPath, 'utf-8'));
      const parsed = leerPromesas(raw).datos;
      if (parsed) {
        for (const a of parsed.autoridades) {
          for (const p of a.promesas) {
            promesas.push({ autoridad: a.nombre, cargo: a.cargo, promesa: p });
          }
        }
      }
    } catch {
      // fail-open
    }
  }

  cache = { repoRoot, signature, contratos, promesas };
  return { contratos, promesas };
}

function sharedTokenCount(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const token of a) {
    if (b.has(token)) count += 1;
  }
  return count;
}

/**
 * Cruza una noticia en redacción contra contratos SERCOP y promesas de Observatorio Cuenca.
 * Fail-open y estricto: jamás mezcla contratos/promesas con noticias policiales o de violencia,
 * ni emite lenguaje acusatorio.
 */
export function buscarContextoObservatorio(
  repoRoot: string,
  nota: { title: string; summary?: string },
  opciones: { maximo?: number } = {}
): Antecedente[] {
  const title = nota.title || '';
  const summary = nota.summary || '';
  if (isCrimeOrPoliceNews(title, summary)) return [];

  const maxItems = Math.max(0, opciones.maximo ?? 2);
  if (maxItems === 0) return [];

  const { contratos, promesas } = loadObservatorioData(repoRoot);
  if (contratos.length === 0 && promesas.length === 0) return [];

  const combinedText = `${title} ${summary}`;
  const territory = locateCuencaTerritory(combinedText);
  const intel = extractDocumentIntelligence(combinedText);
  const articleTokens = tokenize(combinedText);
  const instNorms = new Set(intel.institutions.map(normalize));

  const scored: Array<{ score: number; item: Antecedente }> = [];

  for (const c of contratos) {
    const cText = `${c.entidad} ${c.objeto} ${c.tipo}`;
    const cTerritory = locateCuencaTerritory(cText);
    const cIntel = extractDocumentIntelligence(cText);
    const cTokens = tokenize(cText);

    const sameTerritory = !territory.cantonal && cTerritory.id === territory.id;
    const sameInstitution =
      cIntel.institutions.some((i) => instNorms.has(normalize(i))) ||
      [...instNorms].some((i) => normalize(c.entidad).includes(i) || i.includes(normalize(c.entidad)));
    const overlap = sharedTokenCount(articleTokens, cTokens);

    let score = 0;
    if (sameTerritory && overlap >= 1) score += 6 + overlap;
    else if (sameTerritory) score += 4;
    if (sameInstitution && overlap >= 2) score += 5 + overlap;
    else if (sameInstitution && overlap >= 1) score += 3;

    if (score >= 4) {
      const amountFmt = c.adjudicado.toLocaleString('en-US', { maximumFractionDigits: 2 });
      const keyPoints = [
        `Modalidad: ${c.modalidad}`,
        `Código SERCOP: ${c.codigo}`,
        ...(c.terminaPlazo ? [`Plazo registrado: ${c.terminaPlazo}`] : []),
      ];
      scored.push({
        score,
        item: {
          slug: `observatorio-contrato-${c.codigo.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}`,
          fecha: c.fechaAdjudicacion,
          title: `Contexto SERCOP (${c.entidad}): ${c.codigo}`,
          summary: `${c.objeto.slice(0, 200)} · Adjudicado USD ${amountFmt}${c.proveedor ? ` · Proveedor jurídico: ${c.proveedor}` : ''}.`.slice(
            0,
            400
          ),
          keyPoints,
        },
      });
    }
  }

  for (const entry of promesas) {
    const pText = `${entry.autoridad} ${entry.cargo} ${entry.promesa.titulo} ${entry.promesa.detalle}`;
    const pTerritory = locateCuencaTerritory(pText);
    const pTokens = tokenize(pText);
    const overlap = sharedTokenCount(articleTokens, pTokens);
    const sameTerritory = !territory.cantonal && pTerritory.id === territory.id;

    let score = 0;
    if (sameTerritory && overlap >= 1) score += 5 + overlap;
    else if (overlap >= 2) score += 2 + overlap;

    if (score >= 4) {
      scored.push({
        score,
        item: {
          slug: `observatorio-promesa-${entry.promesa.id}`,
          fecha: entry.promesa.fuente.fecha,
          title: `Compromiso registrado (${entry.autoridad}): ${entry.promesa.titulo}`,
          summary: `${entry.promesa.detalle.slice(0, 220)} · Estado: ${entry.promesa.estado}.`,
          keyPoints: [
            `Fuente: ${entry.promesa.fuente.nombre}`,
            ...(entry.promesa.plazo ? [`Plazo declarado: ${entry.promesa.plazo}`] : []),
          ],
        },
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || b.item.fecha.localeCompare(a.item.fecha))
    .slice(0, maxItems)
    .map((x) => x.item);
}

/**
 * Une antecedentes periodísticos previos con contexto fáctico de Observatorio Cuenca sin duplicar slugs.
 */
export function enriquecerAntecedentesConObservatorio(
  repoRoot: string,
  nota: { title: string; summary?: string },
  existentes: readonly Antecedente[],
  opciones: { maxTotal?: number; maxObservatorio?: number } = {}
): Antecedente[] {
  const maxTotal = Math.max(1, opciones.maxTotal ?? 5);
  const maxObservatorio = Math.max(0, opciones.maxObservatorio ?? 2);
  const obs = buscarContextoObservatorio(repoRoot, nota, { maximo: maxObservatorio });

  const seen = new Set<string>();
  const out: Antecedente[] = [];
  for (const item of [...existentes, ...obs]) {
    if (!item.slug || seen.has(item.slug)) continue;
    seen.add(item.slug);
    out.push(item);
    if (out.length >= maxTotal) break;
  }
  return out;
}
