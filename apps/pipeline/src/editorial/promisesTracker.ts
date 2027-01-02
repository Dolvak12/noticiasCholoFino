import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  estadoVisible,
  InvestigationDossierSchema,
  leerContratos,
  leerPromesas,
  slugifyCivicEntity,
  type Contrato,
  type DossierLink,
} from '@cholofino/shared';
import type { DossierBundle } from './patternDetector.js';

/**
 * Seguimiento continuo de compromisos públicos («¿Cumplieron?») cruzado con contratos SERCOP.
 * Las promesas en `plazo-vencido` generan borradores Nivel C (`review_required`, `humanApproved: false`)
 * con preguntas objetivas de rendición de cuentas, jamás acusaciones.
 */

export interface PromiseStatusCounts {
  total: number;
  sinAsumir: number;
  pendiente: number;
  enMarcha: number;
  plazoVencido: number;
  cumplida: number;
  incumplida: number;
}

export interface UpcomingPromiseItem {
  id: string;
  autoridad: string;
  cargo: string;
  titulo: string;
  fechaLimite: string;
  daysRemaining: number;
  relatedContractCodes: string[];
}

export interface PromisesTrackerReport {
  todayEc: string;
  asumenDate?: string;
  actualizado?: string;
  counts: PromiseStatusCounts;
  upcomingWithinWindow: UpcomingPromiseItem[];
  overdueDossiers: DossierBundle[];
}

const STOPWORDS = new Set([
  'para', 'como', 'este', 'esta', 'sobre', 'entre', 'desde', 'hasta', 'cuenca',
  'azuay', 'ecuador', 'canton', 'ciudad', 'primer', 'primero', 'cuatro', 'anos',
  'todos', 'todas', 'donde', 'cuando', 'mediante', 'nuevo', 'nueva', 'plan',
]);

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
    if (w.length >= 4 && !STOPWORDS.has(w)) out.add(w);
  }
  return out;
}

function matchRelatedContracts(
  promiseText: string,
  contratos: readonly Contrato[],
  maxMatches = 3
): Contrato[] {
  const pTokens = tokenize(promiseText);
  if (pTokens.size === 0 || contratos.length === 0) return [];
  const scored: Array<{ score: number; c: Contrato }> = [];
  for (const c of contratos) {
    const cTokens = tokenize(`${c.entidad} ${c.objeto} ${c.tipo}`);
    let overlap = 0;
    for (const t of pTokens) {
      if (cTokens.has(t)) overlap += 1;
    }
    if (overlap >= 2) scored.push({ score: overlap, c });
  }
  return scored
    .sort((a, b) => b.score - a.score || b.c.fechaAdjudicacion.localeCompare(a.c.fechaAdjudicacion))
    .slice(0, maxMatches)
    .map((x) => x.c);
}

function readJsonSafe(path: string): unknown | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf-8'));
  } catch {
    return null;
  }
}

export function auditPromisesTracker(
  repoRoot: string,
  todayEc: string,
  options: {
    upcomingWindowDays?: number;
    promesasOverride?: unknown;
    contratosOverride?: unknown;
  } = {}
): PromisesTrackerReport {
  const upcomingWindowDays = Math.max(1, options.upcomingWindowDays ?? 30);
  const counts: PromiseStatusCounts = {
    total: 0,
    sinAsumir: 0,
    pendiente: 0,
    enMarcha: 0,
    plazoVencido: 0,
    cumplida: 0,
    incumplida: 0,
  };
  const upcomingWithinWindow: UpcomingPromiseItem[] = [];
  const overdueDossiers: DossierBundle[] = [];

  const promesasRaw =
    options.promesasOverride ?? readJsonSafe(resolve(repoRoot, 'apps/web/src/content/promesas.json'));
  if (!promesasRaw) {
    return { todayEc, counts, upcomingWithinWindow, overdueDossiers };
  }
  const promesasData = leerPromesas(promesasRaw).datos;
  if (!promesasData) {
    return { todayEc, counts, upcomingWithinWindow, overdueDossiers };
  }

  const contratosRaw =
    options.contratosOverride ?? readJsonSafe(resolve(repoRoot, 'apps/web/src/content/contratos.json'));
  const contratos: Contrato[] = contratosRaw ? (leerContratos(contratosRaw).datos?.contratos ?? []) : [];

  const todayMs = Date.parse(`${todayEc}T00:00:00Z`);

  for (const auth of promesasData.autoridades) {
    for (const promesa of auth.promesas) {
      counts.total += 1;
      const status = estadoVisible(promesa, promesasData.asumen, todayEc);
      if (status === 'sin-asumir') counts.sinAsumir += 1;
      else if (status === 'pendiente') counts.pendiente += 1;
      else if (status === 'en-marcha') counts.enMarcha += 1;
      else if (status === 'plazo-vencido') counts.plazoVencido += 1;
      else if (status === 'cumplida') counts.cumplida += 1;
      else if (status === 'incumplida') counts.incumplida += 1;

      const related = matchRelatedContracts(
        `${auth.lugar} ${auth.cargo} ${promesa.titulo} ${promesa.detalle}`,
        contratos
      );

      if (
        promesa.fechaLimite &&
        status !== 'cumplida' &&
        status !== 'incumplida' &&
        status !== 'plazo-vencido' &&
        Number.isFinite(todayMs)
      ) {
        const limitMs = Date.parse(`${promesa.fechaLimite}T00:00:00Z`);
        if (Number.isFinite(limitMs)) {
          const daysRemaining = Math.round((limitMs - todayMs) / 86_400_000);
          if (daysRemaining >= 0 && daysRemaining <= upcomingWindowDays) {
            upcomingWithinWindow.push({
              id: promesa.id,
              autoridad: auth.nombre,
              cargo: auth.cargo,
              titulo: promesa.titulo,
              fechaLimite: promesa.fechaLimite,
              daysRemaining,
              relatedContractCodes: related.map((c) => c.codigo),
            });
          }
        }
      }

      if (status === 'plazo-vencido') {
        const slug = slugifyCivicEntity('promesa-vencida', `${promesa.id}-${todayEc}`).slice(0, 160);
        const dossier = InvestigationDossierSchema.parse({
          slug,
          title: `Plazo vencido por verificar (${auth.nombre}): ${promesa.titulo}`.slice(0, 220),
          autonomyLevel: 'C',
          status: 'review_required',
          humanApproved: false,
          summary:
            `El plazo registrado (${promesa.plazo || 'sin detalle'}, límite ${promesa.fechaLimite || 'n/d'}) llegó a su fecha sin constancia de cierre en promesas.json. Requiere verificación oficial y revisión humana antes de publicar.`.slice(
              0,
              1200
            ),
          facts: [
            {
              statement: `Compromiso registrado: "${promesa.titulo}" (${promesa.fuente.nombre}, ${promesa.fuente.fecha}).`.slice(
                0,
                800
              ),
              sourceRef: promesa.fuente.url.slice(0, 300),
              verifiedAt: promesa.fuente.fecha,
            },
            ...(related.map((c) => ({
              statement: `Contrato SERCOP relacionado por tema/territorio: ${c.codigo} (${c.entidad}) por USD ${c.adjudicado.toFixed(2)}.`.slice(
                0,
                800
              ),
              sourceRef: `sercop:${c.ocid}`.slice(0, 300),
              verifiedAt: c.fechaAdjudicacion,
            }))),
          ],
          hypotheses: [
            '¿Qué informe oficial de avance o entrega emitió la autoridad respecto al plazo registrado?',
          ],
          timeline: [
            {
              date: promesa.fuente.fecha,
              event: `Registro de declaración pública en ${promesa.fuente.nombre}`,
              sourceRef: promesa.fuente.url.slice(0, 300),
            },
            ...(promesa.fechaLimite
              ? [
                  {
                    date: promesa.fechaLimite,
                    event: 'Fecha límite calculada según el plazo declarado',
                  },
                ]
              : []),
          ],
        });

        const links: DossierLink[] = [
          {
            targetType: 'promise',
            targetRef: promesa.id.slice(0, 240),
            relation: 'subject',
            note: `${auth.nombre} · ${auth.cargo}`,
          },
          ...related.map((c) => ({
            targetType: 'contract' as const,
            targetRef: c.ocid.slice(0, 240),
            relation: 'evidence' as const,
            note: c.codigo,
          })),
        ];

        overdueDossiers.push({ dossier, links });
      }
    }
  }

  upcomingWithinWindow.sort((a, b) => a.daysRemaining - b.daysRemaining);
  return {
    todayEc,
    asumenDate: promesasData.asumen,
    actualizado: promesasData.actualizado,
    counts,
    upcomingWithinWindow,
    overdueDossiers,
  };
}
