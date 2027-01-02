import dotenv from 'dotenv';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildCivicProjectsCatalog,
  detectContractChanges,
  InvestigationDossierSchema,
  leerPromesas,
  slugifyCivicEntity,
  type ContractChangeAlert,
  type Contrato,
  type DossierLink,
} from '@cholofino/shared';
import { leerNotas } from './historias.js';
import { proponerHistorias, type NotaHistoria } from './editorial/proponerHistorias.js';
import {
  buildDossierFromPattern,
  buildDossierFromStoryProposal,
  detectRecurringPatterns,
  type DossierBundle,
} from './editorial/patternDetector.js';
import { buildIntelligenceSeedSummary } from './syncIntelligenceSeed.js';
import { auditPromisesTracker } from './editorial/promisesTracker.js';
import {
  harvestOfficialDocuments,
  type HarvestOfficialDocumentsReport,
} from './intelligence/officialDocumentHarvester.js';
import {
  shouldRefreshCuencaStreets,
  syncCuencaStreetsOsm,
  readCuencaStreetsFile,
} from './intelligence/cuencaStreetsOsmSync.js';
import {
  harvestCuencaOpenPhotos,
  harvestMapillaryCuencaPhotos,
} from './intelligence/cuencaOpenPhotosHarvester.js';
import { auditDossierWithCrossModelSupervisor } from './editorial/nivelCSupervisorAgent.js';
import { createLLMProvider, type LLMProvider } from './ai/provider.js';
import {
  fetchLatestContractsFromDb,
  fetchPendingReviewDossiers,
  recordAiSupervisorApproval,
  recordContractSnapshots,
  recordPipelineTelemetry,
  recordReelPerformanceBatch,
  upsertCivicEntities,
  upsertCivicProjects,
  upsertInvestigationDossierWithLinks,
} from './store/intelligenceDb.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

interface PulseState {
  lastRunAt?: string;
  lastAlertDate?: string;
  lastAlertHash?: string;
  lastNivelCCount?: number;
}

export interface AutonomousPulseOptions {
  repoRoot?: string;
  dryRun?: boolean;
  skipSeed?: boolean;
  skipInvestigar?: boolean;
  skipTelegram?: boolean;
  skipDocumentHarvest?: boolean;
  skipSupervisor?: boolean;
  skipCuencaGeo?: boolean;
  supervisorProviderOverride?: LLMProvider;
  windowDays?: number;
  minOccurrences?: number;
  todayEc?: string;
  previousContractsOverride?: Contrato[];
  currentContractsOverride?: Contrato[];
  articlesOverride?: NotaHistoria[];
}

export interface AutonomousPulseReport {
  ok: boolean;
  dryRun: boolean;
  todayEc: string;
  durationMs: number;
  seed: {
    contractsCount: number;
    entitiesCount: number;
    reelsCount: number;
    synced: boolean;
  };
  contractChanges: {
    total: number;
    nivelC: number;
  };
  investigations: {
    articlesScanned: number;
    storyClusters: number;
    recurringPatterns: number;
    dossiersPrepared: number;
    nivelCPrepared: number;
    dossiersPersisted: number;
  };
  documentsHarvested: HarvestOfficialDocumentsReport;
  cuencaGeo: {
    streetsTotal: number;
    streetsRefreshed: boolean;
    openPhotosAdded: number;
    openPhotosTotal: number;
    mapillaryAdded: number;
    mapillarySkippedReason?: string;
  };
  supervisorAudit: {
    evaluated: number;
    approvedByAi: number;
    blocked: number;
    retractAlertsSent: number;
  };
  promises: {
    total: number;
    sinAsumir: number;
    overdue: number;
    upcoming30d: number;
    asumenDate?: string;
    actualizado?: string;
  };
  civicProjects: {
    total: number;
    contracted: number;
    announced: number;
    overdueWithoutAct: number;
    synced: boolean;
  };
  telegram: {
    attempted: boolean;
    sent: boolean;
    skippedReason?: string;
  };
  errors: string[];
}

function getTodayEc(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date());
}

function getStatePath(repoRoot: string): string {
  return resolve(repoRoot, 'data/autonomous-pulse-state.json');
}

function loadPulseState(repoRoot: string): PulseState {
  const path = getStatePath(repoRoot);
  if (!existsSync(path)) return {};
  try {
    const raw = JSON.parse(readFileSync(path, 'utf-8'));
    return raw && typeof raw === 'object' ? (raw as PulseState) : {};
  } catch {
    return {};
  }
}

function savePulseState(repoRoot: string, state: PulseState): void {
  const path = getStatePath(repoRoot);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf-8');
  renameSync(tmp, path);
}

function buildDossierFromContractChange(alert: ContractChangeAlert, todayEc: string): DossierBundle {
  const slug = slugifyCivicEntity(
    'adenda',
    `${alert.codigo.slice(0, 60)}-${alert.changeType}-${todayEc}`
  ).slice(0, 160);
  const dossier = InvestigationDossierSchema.parse({
    slug,
    title: `Variación SERCOP (${alert.entidad}): ${alert.codigo}`.slice(0, 220),
    autonomyLevel: 'C',
    status: 'review_required',
    humanApproved: false,
    summary: `${alert.summary} Detectado por comparación automática; requiere revisión humana antes de publicar.`.slice(
      0,
      1200
    ),
    facts: [
      {
        statement: alert.summary.slice(0, 800),
        sourceRef: `sercop:${alert.ocid}`,
        verifiedAt: todayEc,
      },
    ],
    hypotheses: [
      'Confirmar con la entidad contratante la resolución o informe técnico que respalda la variación.',
    ],
    timeline: [
      {
        date: todayEc,
        event: alert.summary.slice(0, 500),
        sourceRef: `sercop:${alert.ocid}`,
      },
    ],
  });
  const links: DossierLink[] = [
    {
      targetType: 'contract',
      targetRef: alert.ocid.slice(0, 240),
      relation: 'evidence',
      note: `${alert.changeType} (${alert.codigo})`,
    },
    {
      targetType: 'entity',
      targetRef: slugifyCivicEntity('inst', alert.entidad),
      relation: 'subject',
      note: alert.entidad,
    },
  ];
  return { dossier, links };
}

async function sendTelegramNivelCDigest(
  nivelCItems: ReadonlyArray<{ bundle: DossierBundle; dossierId?: string }>,
  todayEc: string
): Promise<{ attempted: boolean; sent: boolean; skippedReason?: string }> {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim();
  if (!token || !chatId) {
    return { attempted: false, sent: false, skippedReason: 'telegram_env_missing' };
  }

  const top = nivelCItems.slice(0, 5);
  const inlineKeyboard: Array<Array<{ text: string; callback_data: string }>> = [];
  for (let i = 0; i < top.length; i += 1) {
    const id = top[i]!.dossierId;
    if (id && /^[a-f0-9-]{36}$/i.test(id)) {
      inlineKeyboard.push([
        { text: `✅ Aprobar #${i + 1}`, callback_data: `approve_dossier:${id}` },
        { text: `🗂️ Archivar #${i + 1}`, callback_data: `archive_dossier:${id}` },
      ]);
    }
  }

  const lines = [
    `[Cholofino · Pulso Autónomo ${todayEc}]`,
    `${nivelCItems.length} hallazgo(s) Nivel C pendientes de revisión humana (nada se publicó solo):`,
    ...top.map((item, i) => `${i + 1}. ${item.bundle.dossier.title}`),
    ...(nivelCItems.length > 5 ? [`... y ${nivelCItems.length - 5} adicional(es).`] : []),
    'Toca un botón o envía /expedientes para revisar pendientes.',
  ];

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      signal: AbortSignal.timeout(8_000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: lines.join('\n'),
        disable_web_page_preview: true,
        ...(inlineKeyboard.length > 0 ? { reply_markup: { inline_keyboard: inlineKeyboard } } : {}),
      }),
    });
    if (!res.ok) {
      return { attempted: true, sent: false, skippedReason: `http_${res.status}` };
    }
    return { attempted: true, sent: true };
  } catch (err) {
    const kind = err instanceof Error ? err.name : 'network_error';
    return { attempted: true, sent: false, skippedReason: kind };
  }
}

/**
 * Orquestador autónomo diario ligero (ejecución estrictamente en serie para Oracle 952 MiB).
 * Une Observatorio Cuenca, Cholofino Investigaciones y alerta idempotente Nivel C por Telegram.
 */
export async function runAutonomousPulse(
  options: AutonomousPulseOptions = {}
): Promise<AutonomousPulseReport> {
  const startedAt = Date.now();
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const dryRun = Boolean(options.dryRun);
  const todayEc = options.todayEc ?? getTodayEc();
  const errors: string[] = [];

  // 1. Observatorio Cuenca: semilla + detección de variaciones SERCOP
  const seedSummary = buildIntelligenceSeedSummary(repoRoot);
  const currentContracts = options.currentContractsOverride ?? seedSummary.contracts;
  let previousContracts: Contrato[] = options.previousContractsOverride ?? [];
  let seedSynced = false;

  if (!options.previousContractsOverride && !dryRun && !options.skipSeed) {
    try {
      previousContracts = await fetchLatestContractsFromDb(200);
    } catch (err) {
      errors.push(`fetch_contracts:${err instanceof Error ? err.name : 'error'}`);
    }
  }

  const contractChanges =
    previousContracts.length > 0
      ? detectContractChanges(previousContracts, currentContracts)
      : [];
  const nivelCContractChanges = contractChanges.filter(
    (c) => c.suggestedAutonomyLevel === 'C'
  );

  if (!dryRun && !options.skipSeed) {
    const entRes = await upsertCivicEntities(seedSummary.entities);
    const conRes = await recordContractSnapshots(currentContracts);
    const reelRes =
      seedSummary.reels.length > 0 && seedSummary.reelsSnapshotDate
        ? await recordReelPerformanceBatch(seedSummary.reels, seedSummary.reelsSnapshotDate)
        : { ok: true, count: 0, skipped: true };
    seedSynced = entRes.ok && conRes.ok && reelRes.ok;
    if (!entRes.ok) errors.push(`entities:${entRes.reason ?? 'err'}`);
    if (!conRes.ok) errors.push(`contracts:${conRes.reason ?? 'err'}`);
    if (!reelRes.ok) errors.push(`reels:${reelRes.reason ?? 'err'}`);
  }

  // 2. Cholofino Investigaciones: patrones territoriales + clústeres + adendas Nivel C
  let articlesScanned = 0;
  let storyClustersCount = 0;
  let recurringPatternsCount = 0;
  const bundles: DossierBundle[] = nivelCContractChanges.map((c) =>
    buildDossierFromContractChange(c, todayEc)
  );

  // 2b. Seguimiento continuo de promesas y plazos vencidos (fail-open)
  let promisesSummary: AutonomousPulseReport['promises'] = {
    total: 0,
    sinAsumir: 0,
    overdue: 0,
    upcoming30d: 0,
  };
  try {
    const promisesReport = auditPromisesTracker(repoRoot, todayEc, { upcomingWindowDays: 30 });
    promisesSummary = {
      total: promisesReport.counts.total,
      sinAsumir: promisesReport.counts.sinAsumir,
      overdue: promisesReport.counts.plazoVencido,
      upcoming30d: promisesReport.upcomingWithinWindow.length,
      ...(promisesReport.asumenDate ? { asumenDate: promisesReport.asumenDate } : {}),
      ...(promisesReport.actualizado ? { actualizado: promisesReport.actualizado } : {}),
    };
    bundles.push(...promisesReport.overdueDossiers);
  } catch (err) {
    errors.push(`promises:${err instanceof Error ? err.name : 'error'}`);
  }

  let notasParaObras: NotaHistoria[] = [];
  if (!options.skipInvestigar) {
    const notas = options.articlesOverride ?? leerNotas(resolve(repoRoot, 'apps/web/src/content/news'));
    notasParaObras = notas;
    articlesScanned = notas.length;
    const patterns = detectRecurringPatterns(notas, {
      windowDays: options.windowDays ?? 90,
      minOccurrences: options.minOccurrences ?? 3,
    });
    const storyClusters = proponerHistorias(notas);
    storyClustersCount = storyClusters.length;
    recurringPatternsCount = patterns.length;

    for (const p of patterns) {
      bundles.push(buildDossierFromPattern(p));
    }
    for (const s of storyClusters.slice(0, 10)) {
      bundles.push(buildDossierFromStoryProposal(s));
    }
  }

  let dossiersPersisted = 0;
  const dossierIdBySlug = new Map<string, string>();
  if (!dryRun) {
    for (const bundle of bundles) {
      const res = await upsertInvestigationDossierWithLinks(bundle.dossier, bundle.links);
      if (res.ok) {
        dossiersPersisted += 1;
        if (res.dossierId) {
          dossierIdBySlug.set(bundle.dossier.slug, res.dossierId);
        }
      } else {
        errors.push(`dossier:${res.reason ?? 'err'}`);
      }
    }
  }

  // 2b-bis. ¿Qué está construyendo Cuenca? (catálogo territorial fail-open; migración 007)
  const civicProjectsSummary: AutonomousPulseReport['civicProjects'] = {
    total: 0,
    contracted: 0,
    announced: 0,
    overdueWithoutAct: 0,
    synced: false,
  };
  try {
    const promesasPath = resolve(repoRoot, 'apps/web/src/content/promesas.json');
    const promesasData = existsSync(promesasPath)
      ? leerPromesas(JSON.parse(readFileSync(promesasPath, 'utf-8'))).datos
      : null;
    const obrasCatalog = buildCivicProjectsCatalog({
      contratos: {
        actualizado: todayEc,
        desde: `${todayEc.slice(0, 4)}-01-01`,
        revisados: currentContracts.length,
        contratos: currentContracts,
      },
      promesas: promesasData,
      articles: notasParaObras.length > 0 ? notasParaObras : (options.articlesOverride ?? []),
      todayEc,
    });
    civicProjectsSummary.total = obrasCatalog.totalProjects;
    civicProjectsSummary.contracted = obrasCatalog.contractedCount;
    civicProjectsSummary.announced = obrasCatalog.announcedCount;
    civicProjectsSummary.overdueWithoutAct = obrasCatalog.overdueWithoutActCount;
    if (!dryRun && !options.skipSeed && obrasCatalog.projects.length > 0) {
      const obrasRes = await upsertCivicProjects(obrasCatalog.projects);
      civicProjectsSummary.synced = obrasRes.ok;
      if (!obrasRes.ok && obrasRes.reason && obrasRes.reason !== 'schema_007_not_applied' && obrasRes.reason !== 'supabase_env_missing') {
        errors.push(`civic_projects:${obrasRes.reason}`);
      }
    }
  } catch (err) {
    errors.push(`civic_projects:${err instanceof Error ? err.name : 'error'}`);
  }

  // 3. Alerta diaria idempotente por Telegram para hallazgos Nivel C
  // 2c. Recolector automático de PDFs oficiales (fail-open, <= 4 MB, solo allowlist oficial)
  let documentsHarvested: HarvestOfficialDocumentsReport = {
    discovered: 0,
    attempted: 0,
    ingested: 0,
    skipped: 0,
    errors: [],
    sha256s: [],
  };
  if (!dryRun && !options.skipDocumentHarvest) {
    try {
      const sercopCandidatesPath = resolve(repoRoot, 'data/sercop-document-candidates.json');
      const sercopRecords: unknown[] = [...currentContracts];
      if (existsSync(sercopCandidatesPath)) {
        try {
          const parsed = JSON.parse(readFileSync(sercopCandidatesPath, 'utf-8')) as {
            records?: unknown[];
          };
          if (Array.isArray(parsed.records)) {
            sercopRecords.push(...parsed.records);
          }
        } catch {
          errors.push('sercop_candidates_parse');
        }
      }
      documentsHarvested = await harvestOfficialDocuments({
        maxDocuments: 5,
        sercopRecords,
        sercopCandidatesPath,
      });
    } catch (err) {
      errors.push(`pdf_harvest:${err instanceof Error ? err.name : 'error'}`);
    }
  }

  // 2c-bis. Callejero OpenStreetMap de Cuenca (cada 30 días) + fotos abiertas Wikimedia CC BY-SA (VPS + R2, fail-open)
  const existingStreets = readCuencaStreetsFile(repoRoot);
  const cuencaGeo: AutonomousPulseReport['cuencaGeo'] = {
    streetsTotal: existingStreets?.totalStreets ?? 0,
    streetsRefreshed: false,
    openPhotosAdded: 0,
    openPhotosTotal: 0,
    mapillaryAdded: 0,
  };
  if (!dryRun && !options.skipSeed && !options.skipCuencaGeo) {
    try {
      if (shouldRefreshCuencaStreets(repoRoot, 30)) {
        const sRes = await syncCuencaStreetsOsm({ repoRoot, maxAgeDays: 30 });
        cuencaGeo.streetsTotal = sRes.totalStreets;
        cuencaGeo.streetsRefreshed = sRes.refreshed;
        if (!sRes.ok && sRes.error) errors.push(`cuenca_osm:${sRes.error}`);
      }
      const pRes = await harvestCuencaOpenPhotos({ repoRoot, maxPhotos: 6 });
      cuencaGeo.openPhotosAdded = pRes.added;
      cuencaGeo.openPhotosTotal = pRes.totalPhotos;
      const mRes = await harvestMapillaryCuencaPhotos({ repoRoot, maxPhotos: 6 });
      cuencaGeo.mapillaryAdded = mRes.added;
      cuencaGeo.openPhotosTotal = mRes.totalPhotos;
      if (mRes.skippedReason) cuencaGeo.mapillarySkippedReason = mRes.skippedReason;
    } catch (err) {
      errors.push(`cuenca_geo:${err instanceof Error ? err.name : 'error'}`);
    }
  }

  // 2d. Subagente Supervisor Cross-Model para expedientes review_required (Opción 2 blindada)
  const supervisorAudit = {
    evaluated: 0,
    approvedByAi: 0,
    blocked: 0,
    retractAlertsSent: 0,
  };
  if (!dryRun && !options.skipSupervisor) {
    try {
      const pendingRows = await fetchPendingReviewDossiers(5);
      if (pendingRows.length > 0) {
        let supervisorProvider: LLMProvider | undefined = options.supervisorProviderOverride;
        if (!supervisorProvider) {
          try {
            supervisorProvider = createLLMProvider();
          } catch {
            supervisorProvider = undefined;
          }
        }
        const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
        const tgChatId = (process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim();

        for (const row of pendingRows) {
          const parsed = InvestigationDossierSchema.safeParse({
            slug: row.slug,
            title: row.title,
            autonomyLevel: row.autonomy_level,
            status: 'review_required',
            humanApproved: false,
            summary: row.summary ?? undefined,
            facts: row.facts_json,
            hypotheses: row.hypotheses_json,
            timeline: row.timeline_json,
          });
          if (!parsed.success) continue;

          supervisorAudit.evaluated += 1;
          const outcome = await auditDossierWithCrossModelSupervisor(parsed.data, {
            ...(supervisorProvider ? { provider: supervisorProvider } : {}),
            writerSlot: 'gemini',
          });
          if (!outcome.audit.approved) {
            supervisorAudit.blocked += 1;
            continue;
          }

          const patchRes = await recordAiSupervisorApproval(row.id, {
            provider: outcome.audit.provider || 'cross-model-supervisor',
            auditJson: outcome.audit as unknown as Record<string, unknown>,
          });
          if (!patchRes.ok) {
            supervisorAudit.blocked += 1;
            if (patchRes.reason && patchRes.reason !== 'migration_006_pending') {
              errors.push(`supervisor_patch:${patchRes.reason}`);
            }
            continue;
          }

          supervisorAudit.approvedByAi += 1;
          if (!options.skipTelegram && tgToken && tgChatId) {
            try {
              const alertRes = await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
                method: 'POST',
                signal: AbortSignal.timeout(8_000),
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  chat_id: tgChatId,
                  disable_web_page_preview: true,
                  text: [
                    `[Cholofino · Aprobado por Supervisor IA (${row.autonomy_level})]`,
                    `Expediente: ${row.title}`,
                    `Proveedor juez: ${outcome.audit.provider || 'externo'}`,
                    `Evidencias oficiales: ${row.facts_json.length} · Cero acusaciones / cero personas naturales.`,
                    'Si detectas cualquier error, retíralo en 1 toque:',
                  ].join('\n'),
                  reply_markup: {
                    inline_keyboard: [
                      [{ text: '🛑 Retirar ya', callback_data: `retract_dossier:${row.id}` }],
                    ],
                  },
                }),
              });
              if (alertRes.ok) supervisorAudit.retractAlertsSent += 1;
            } catch {
              // fail-open
            }
          }
        }
      }
    } catch (err) {
      errors.push(`supervisor:${err instanceof Error ? err.name : 'error'}`);
    }
  }

  const nivelCBundles = bundles.filter((b) => b.dossier.autonomyLevel === 'C');
  const digestInput = `${todayEc}|${nivelCBundles
    .map((b) => b.dossier.slug)
    .sort()
    .join('|')}`;
  const digestHash = createHash('sha256').update(digestInput).digest('hex').slice(0, 16);
  const state = loadPulseState(repoRoot);

  let telegram: AutonomousPulseReport['telegram'] = {
    attempted: false,
    sent: false,
    skippedReason: 'no_nivel_c_items',
  };

  if (nivelCBundles.length > 0) {
    if (dryRun) {
      telegram = { attempted: false, sent: false, skippedReason: 'dry_run' };
    } else if (options.skipTelegram) {
      telegram = { attempted: false, sent: false, skippedReason: 'skip_telegram' };
    } else if (state.lastAlertDate === todayEc && state.lastAlertHash === digestHash) {
      telegram = { attempted: false, sent: false, skippedReason: 'already_notified_today' };
    } else {
      telegram = await sendTelegramNivelCDigest(
        nivelCBundles.map((bundle) => ({
          bundle,
          ...(dossierIdBySlug.has(bundle.dossier.slug)
            ? { dossierId: dossierIdBySlug.get(bundle.dossier.slug) }
            : {}),
        })),
        todayEc
      );
      if (telegram.sent) {
        state.lastAlertDate = todayEc;
        state.lastAlertHash = digestHash;
      }
    }
  }

  if (!dryRun) {
    try {
      savePulseState(repoRoot, {
        ...state,
        lastRunAt: new Date().toISOString(),
        lastNivelCCount: nivelCBundles.length,
      });
    } catch (err) {
      errors.push(`state_write:${err instanceof Error ? err.name : 'error'}`);
    }

    const durationMs = Date.now() - startedAt;
    const telRes = await recordPipelineTelemetry({
      service: 'autonomous_pulse',
      stage: 'daily_cycle',
      status: errors.length === 0 ? 'ok' : 'warn',
      durationMs,
      metrics: {
        seedSynced,
        contractsCount: currentContracts.length,
        contractChangesNivelC: nivelCContractChanges.length,
        articlesScanned,
        recurringPatterns: recurringPatternsCount,
        dossiersPrepared: bundles.length,
        dossiersPersisted,
        nivelCPrepared: nivelCBundles.length,
        promisesTotal: promisesSummary.total,
        promisesOverdue: promisesSummary.overdue,
        promisesUpcoming30d: promisesSummary.upcoming30d,
        telegramSent: telegram.sent,
      },
    });
    if (!telRes.ok && !telRes.skipped) {
      errors.push(`telemetry:${telRes.reason ?? 'err'}`);
    }
  }

  return {
    ok: errors.length === 0,
    dryRun,
    todayEc,
    durationMs: Date.now() - startedAt,
    seed: {
      contractsCount: currentContracts.length,
      entitiesCount: seedSummary.entitiesCount,
      reelsCount: seedSummary.reelsCount,
      synced: seedSynced,
    },
    contractChanges: {
      total: contractChanges.length,
      nivelC: nivelCContractChanges.length,
    },
    investigations: {
      articlesScanned,
      storyClusters: storyClustersCount,
      recurringPatterns: recurringPatternsCount,
      dossiersPrepared: bundles.length,
      nivelCPrepared: nivelCBundles.length,
      dossiersPersisted,
    },
    documentsHarvested,
    cuencaGeo,
    supervisorAudit,
    promises: promisesSummary,
    civicProjects: civicProjectsSummary,
    telegram,
    errors,
  };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run') || process.env.npm_config_dry_run === 'true';
  const report = await runAutonomousPulse({
    dryRun,
    skipSeed: argv.includes('--skip-seed'),
    skipInvestigar: argv.includes('--skip-investigar'),
    skipTelegram: argv.includes('--skip-telegram'),
    skipDocumentHarvest: argv.includes('--skip-pdf-harvest'),
    skipSupervisor: argv.includes('--skip-supervisor'),
    skipCuencaGeo: argv.includes('--skip-cuenca-geo'),
  });
  console.log(JSON.stringify(report, null, 2));
}

const isDirectEntry =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  main().catch((err) => {
    console.error('[autonomous-pulse] Error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
