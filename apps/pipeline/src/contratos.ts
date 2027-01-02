import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildCivicProjectsCatalog,
  detectContractChanges,
  extractCivicEntitiesFromContract,
  getEcuadorDateKey,
  leerContratos,
  leerPromesas,
  slugifyCivicEntity,
  type Contrato,
} from '@cholofino/shared';
import {
  buscar,
  esDeEntidadDeCuenca,
  esDelCantonCuenca,
  extraerDocumentosPdfSercop,
  fichaDe,
  registro,
  type Hallado,
} from './ingest/sercop.js';
import { isAllowedOfficialPdfUrl } from './intelligence/officialDocumentHarvester.js';
import {
  fetchLatestContractsFromDb,
  recordContractSnapshots,
  recordPipelineTelemetry,
  upsertCivicEntities,
  upsertCivicProjects,
  upsertInvestigationDossier,
} from './store/intelligenceDb.js';

/**
 * npm run pipeline:contratos [-- --max=40]
 * Actualiza la página /contratos/ con los contratos adjudicados más grandes del cantón Cuenca en el año.
 * No publica en redes. El portal responde lento: puede tardar cerca de una hora. Conviene correrlo desde Ecuador.
 */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const ARCHIVO = resolve(REPO_ROOT, 'apps/web/src/content/contratos.json');
const CANDIDATES_FILE = resolve(REPO_ROOT, 'data/sercop-document-candidates.json');
const PALABRAS = ['cuenca', 'azuay', 'etapa', 'emov', 'emac', 'centrosur'];

export interface SercopDocumentCandidateRecord {
  ocid: string;
  codigo: string;
  entidad: string;
  pdfUrls: string[];
}

export interface SercopDocumentCandidatesFile {
  updatedAt: string;
  totalContractsWithDocs: number;
  totalPdfUrls: number;
  records: SercopDocumentCandidateRecord[];
}

/** En Q1 (enero–marzo) consulta también el año anterior para no quedar sin contratos al iniciar el año. */
export function resolveSercopYearsForSync(todayEc: string): number[] {
  const m = String(todayEc || '').match(/^(\d{4})-(\d{2})-/);
  const anio = m ? Number(m[1]) : Number(getEcuadorDateKey().slice(0, 4));
  const mes = m ? Number(m[2]) : Number(getEcuadorDateKey().slice(5, 7));
  if (mes >= 1 && mes <= 3) return [anio, anio - 1];
  return [anio];
}

/** Filtra estrictamente URLs HTTPS de hosts oficiales permitidos y arma el manifiesto para el harvester PDF. */
export function buildSercopDocumentCandidates(
  entries: readonly SercopDocumentCandidateRecord[],
  updatedAt: string
): SercopDocumentCandidatesFile {
  const records: SercopDocumentCandidateRecord[] = [];
  const seenUrls = new Set<string>();
  for (const e of entries) {
    const validUrls = [...new Set(e.pdfUrls.filter((u) => isAllowedOfficialPdfUrl(u)))];
    if (validUrls.length === 0) continue;
    for (const u of validUrls) seenUrls.add(u);
    records.push({
      ocid: e.ocid,
      codigo: e.codigo,
      entidad: e.entidad,
      pdfUrls: validUrls,
    });
  }
  return {
    updatedAt,
    totalContractsWithDocs: records.length,
    totalPdfUrls: seenUrls.size,
    records,
  };
}

async function main() {
  const max = Number(process.argv.find((a) => a.startsWith('--max='))?.slice(6)) || 40;
  const hoy = getEcuadorDateKey();
  const years = resolveSercopYearsForSync(hoy);
  const anioPrincipal = years[0]!;
  const vistos = new Map<string, Hallado>();
  for (const y of years) {
    for (const palabra of PALABRAS) {
      for (const h of await buscar(y, palabra)) if (esDeEntidadDeCuenca(h)) vistos.set(h.ocid, h);
      console.log(`[Contratos] ${y} «${palabra}»: ${vistos.size} procesos de entidades de Cuenca`);
    }
  }
  // No filtrar por `suppliers`: el buscador lo deja vacío en contratos ya adjudicados. El 29 dic 2026 así se perdían los más grandes.
  const mayores = [...vistos.values()]
    .filter((h) => Number(h.amount) > 0 && esDelCantonCuenca({ region: h.region, localidad: h.locality, entidad: h.buyer, objeto: h.description }))
    .sort((a, b) => Number(b.amount) - Number(a.amount))
    .slice(0, max);

  const contratos: Contrato[] = [];
  const docEntries: SercopDocumentCandidateRecord[] = [];
  for (const h of mayores) {
    const r = await registro(h.ocid);
    const ficha = r && fichaDe(r);
    if (ficha) {
      contratos.push(ficha);
      const pdfUrls = extraerDocumentosPdfSercop(r);
      if (pdfUrls.length > 0) {
        docEntries.push({ ocid: ficha.ocid, codigo: ficha.codigo, entidad: ficha.entidad, pdfUrls });
      }
    } else console.warn(`[Contratos] Sin datos suficientes: ${h.ocid}`);
  }
  const nuevo = {
    actualizado: hoy,
    desde: `${years.at(-1) ?? anioPrincipal}-01-01`,
    revisados: vistos.size,
    contratos: contratos.sort((a, b) => b.adjudicado - a.adjudicado),
  };
  const { errores } = leerContratos(nuevo);
  if (errores.length > 0) throw new Error(errores.join('; '));

  // En enero el año recién empieza: no se borra la lista del año anterior hasta que haya con qué reemplazarla.
  const anterior = leerContratos(JSON.parse(readFileSync(ARCHIVO, 'utf-8'))).datos;
  if (anterior && contratos.length < Math.min(10, anterior.contratos.length)) {
    console.log(`[Contratos] Solo ${contratos.length} contratos; se conserva la lista del ${anterior.actualizado}.`);
    return;
  }
  const previosDb = await fetchLatestContractsFromDb(200);
  const previos = previosDb.length > 0 ? previosDb : (anterior?.contratos ?? []);
  const cambios = detectContractChanges(previos, contratos);
  const entidades = contratos.flatMap(extractCivicEntitiesFromContract);

  writeFileSync(ARCHIVO, `${JSON.stringify(nuevo, null, 2)}\n`, 'utf-8');
  console.log(`[Contratos] Guardados ${contratos.length} contratos en contratos.json (${cambios.length} novedades detectadas).`);

  const docCandidates = buildSercopDocumentCandidates(docEntries, new Date().toISOString());
  mkdirSync(dirname(CANDIDATES_FILE), { recursive: true });
  writeFileSync(CANDIDATES_FILE, `${JSON.stringify(docCandidates, null, 2)}\n`, 'utf-8');
  console.log(`[Contratos] Candidatos PDF SERCOP guardados (${docCandidates.totalPdfUrls} URLs en ${docCandidates.totalContractsWithDocs} contratos).`);

  const entRes = await upsertCivicEntities(entidades);
  const dbRes = await recordContractSnapshots(contratos);
  if (dbRes.ok) {
    console.log(`[Contratos] Histórico Supabase sincronizado (${dbRes.count ?? 0} snapshots, ${entRes.count ?? 0} entidades).`);
  }

  let obrasSynced = false;
  try {
    const promesasPath = resolve(REPO_ROOT, 'apps/web/src/content/promesas.json');
    const promesas = leerPromesas(JSON.parse(readFileSync(promesasPath, 'utf-8'))).datos;
    const obrasCatalog = buildCivicProjectsCatalog({
      contratos: nuevo,
      promesas,
      todayEc: hoy,
    });
    const obrasRes = await upsertCivicProjects(obrasCatalog.projects);
    obrasSynced = obrasRes.ok;
    if (obrasRes.ok) {
      console.log(`[Contratos] Obras cívicas sincronizadas (${obrasRes.count ?? 0} proyectos).`);
    }
  } catch (err) {
    console.warn(`[Contratos] No se pudo sincronizar civic_projects (fail-open): ${(err as Error).message}`);
  }

  let reviewDrafts = 0;
  for (const cambio of cambios.filter((c) => c.suggestedAutonomyLevel === 'C')) {
    const draftRes = await upsertInvestigationDossier({
      slug: slugifyCivicEntity('contrato', `${cambio.codigo}-${cambio.changeType}`),
      title: `Revisión Nivel C: ${cambio.entidad} · ${cambio.codigo}`.slice(0, 220),
      autonomyLevel: 'C',
      status: 'review_required',
      humanApproved: false,
      summary: cambio.summary,
      facts: [{ statement: cambio.summary, sourceRef: cambio.ocid }],
      hypotheses: [],
      timeline: [{ date: hoy, event: cambio.summary, sourceRef: cambio.ocid }],
    });
    if (draftRes.ok) reviewDrafts++;
  }

  await recordPipelineTelemetry({
    service: 'sercop',
    stage: 'sync_contratos',
    status: dbRes.ok || dbRes.skipped ? 'ok' : 'warn',
    metrics: {
      count: contratos.length,
      revisados: vistos.size,
      entitiesCount: entRes.count ?? 0,
      changesDetected: cambios.length,
      reviewDraftsCreated: reviewDrafts,
      dbSynced: dbRes.ok,
      obrasSynced,
    },
  });
}

const isDirectEntry =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  main().catch((err) => {
    console.error(`[Contratos] No se actualizó: ${(err as Error).message}. La página sigue con los datos anteriores.`);
    process.exit(1);
  });
}
