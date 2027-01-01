import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  detectContractChanges,
  extractCivicEntitiesFromContract,
  getEcuadorDateKey,
  leerContratos,
  slugifyCivicEntity,
  type Contrato,
} from '@cholofino/shared';
import { buscar, esDeEntidadDeCuenca, esDelCantonCuenca, fichaDe, registro, type Hallado } from './ingest/sercop.js';
import {
  fetchLatestContractsFromDb,
  recordContractSnapshots,
  recordPipelineTelemetry,
  upsertCivicEntities,
  upsertInvestigationDossier,
} from './store/intelligenceDb.js';

/**
 * npm run pipeline:contratos [-- --max=40]
 * Actualiza la página /contratos/ con los contratos adjudicados más grandes del cantón Cuenca en el año.
 * No publica en redes. El portal responde lento: puede tardar cerca de una hora. Conviene correrlo desde Ecuador.
 */
const ARCHIVO = resolve(dirname(fileURLToPath(import.meta.url)), '../../web/src/content/contratos.json');
const PALABRAS = ['cuenca', 'azuay'];

async function main() {
  const max = Number(process.argv.find((a) => a.startsWith('--max='))?.slice(6)) || 40;
  const hoy = getEcuadorDateKey();
  const anio = Number(hoy.slice(0, 4));
  const vistos = new Map<string, Hallado>();
  for (const palabra of PALABRAS) {
    for (const h of await buscar(anio, palabra)) if (esDeEntidadDeCuenca(h)) vistos.set(h.ocid, h);
    console.log(`[Contratos] «${palabra}»: ${vistos.size} procesos de entidades de Cuenca`);
  }
  // No filtrar por `suppliers`: el buscador lo deja vacío en contratos ya adjudicados. El 29 dic 2026 así se perdían los más grandes.
  const mayores = [...vistos.values()]
    .filter((h) => Number(h.amount) > 0 && esDelCantonCuenca({ region: h.region, localidad: h.locality, entidad: h.buyer, objeto: h.description }))
    .sort((a, b) => Number(b.amount) - Number(a.amount))
    .slice(0, max);

  const contratos: Contrato[] = [];
  for (const h of mayores) {
    const r = await registro(h.ocid);
    const ficha = r && fichaDe(r);
    if (ficha) contratos.push(ficha);
    else console.warn(`[Contratos] Sin datos suficientes: ${h.ocid}`);
  }
  const nuevo = { actualizado: hoy, desde: `${anio}-01-01`, revisados: vistos.size, contratos: contratos.sort((a, b) => b.adjudicado - a.adjudicado) };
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

  const entRes = await upsertCivicEntities(entidades);
  const dbRes = await recordContractSnapshots(contratos);
  if (dbRes.ok) {
    console.log(`[Contratos] Histórico Supabase sincronizado (${dbRes.count ?? 0} snapshots, ${entRes.count ?? 0} entidades).`);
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
    },
  });
}

main().catch((err) => {
  console.error(`[Contratos] No se actualizó: ${(err as Error).message}. La página sigue con los datos anteriores.`);
  process.exit(1);
});
