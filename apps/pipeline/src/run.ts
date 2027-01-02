import dotenv from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BREAKING_DAILY_OVERFLOW_MAX,
  CATEGORY_LABELS,
  CUENCA_STRONG_TERMS,
  DEFAULT_CURATED_DAILY_ARTICLES,
  OTHER_CITY_HYPERLOCAL_REGEX,
  computeHourlyPacedDailyCap,
  countPublishedTodayInIndex,
  formatDateEc,
  isForeignNonEcuadorStory,
  normalizeForMatch,
  slugify,
  stripHydrographicCuenca,
  type ArticleFrontmatter,
} from '@cholofino/shared';
import { OFFICIAL_SOURCES } from './config/sources.js';
import { ingestSource, tieneFechaDudosa, type RawNewsItem } from './ingest/rssIngestor.js';
import {
  clusterRawItems,
  computeClusterPriorityScore,
  enrichCluster,
  type EnrichedCluster,
  extractArticleTextAndImage,
  isAustroViolenceBreakingStory,
  isBreakingHighImpactCluster,
  isCuencaAzuayCriticalBreakingCluster,
  isSocialRadarUrl,
  isStrictVideoOnlyCrimeStory,
  isYoutubeUrl,
} from './ingest/enricher.js';
import { politeFetch } from './ingest/fetcher.js';
import { hashUrl, StateStore } from './store/stateStore.js';
import { anotarRetenida, comoCorregir, revisarSuceso, sigueRetenida } from './editorial/revisionAutomatica.js';
import { resolverRepetida } from './editorial/repetidas.js';
import { loadYoutubeInbox, consumeYoutubeInbox } from './ingest/youtubeInbox.js';
import { loadEditorialTips, consumeLocalEditorialTips } from './ingest/editorialTipInbox.js';
import {
  APPROVED_DOSSIER_SOURCE_ID,
  loadApprovedInvestigationDossiers,
  markApprovedDossiersPublished,
} from './ingest/approvedDossierInbox.js';
import {
  discoverBreakingAndCompetitorNewsViaTavily,
  discoverCuencaNewsViaTavily,
} from './ingest/tavilyClient.js';
import { discoverDistilledSidecarNews } from './ingest/sidecarFeedRadar.js';
import { discoverScrapeAtlasNews } from './ingest/scrapeAtlasRadar.js';
import {
  cuentaAlgoDeOtroDia,
  detectStaleEventDateInArticle,
  diaEnEcuador,
  evaluateFreshnessIso,
  evaluateSocialFreshnessForFacebook,
  extractDateFromUrl,
  isArchiveOrPaginationUrl,
  isOpinionOrEditorialColumn,
} from './ingest/freshnessGuard.js';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import {
  loadEditorialQueue,
  mergeFreshAndQueuedItems,
  saveEditorialQueue,
  type PasoHechoDuro,
  type QueuedEditorialItem,
} from './store/editorialQueue.js';
import { createLLMProvider } from './ai/provider.js';
import {
  paraphraseArticle,
  reviseArticleForEditorialQuality,
  type RewrittenArticle,
} from './ai/paraphraser.js';
import {
  evaluateEditorialGuard,
  FUERA_DEL_ENFOQUE,
  isCuencaAzuayOrHighImpact,
  isOtherCityMunicipalStory,
  recordarFueraDelEnfoque,
  sendToQuarantine,
  yaSalioDelEnfoque,
} from './ai/guard.js';
import { EditorialCardGenerator } from './media/cardGenerator.js';
import {
  enforcePipelinePublicationPolicy,
  loadPublishedIndexEntries,
} from './editorial/gate.js';
import {
  evaluateAdvertorialFilter,
  logRejectedAdvertorial,
} from './editorial/advertorialFilter.js';
import { evaluateEditorialQuality } from './editorial/qualityBenchmark.js';
import { bloqueAntecedentes, buscarAntecedentes, hallazgosDeRedaccion } from './editorial/redaccion.js';
import { enriquecerAntecedentesConObservatorio } from './editorial/civicContextBridge.js';
import { asegurarCoherencia } from './editorial/coherencia.js';
import { enforceExternalEditorialJudgeGate } from './editorial/externalEditorialJudge.js';
import {
  getEditorialLearningHints,
  recordEditorialQualityEvaluation,
} from './editorial/editorialQualityMemory.js';
import { recordPipelineTelemetry } from './store/intelligenceDb.js';
import {
  cupoDelDia,
  esHechoDuro,
  HORAS_DEL_PASE,
  nombraOtroLugarDelAustro,
  nombreVisibleFuente,
  tienePase,
} from './editorial/hechosDuros.js';
import { evaluarFrenoCalidad } from './editorial/frenoCalidad.js';
import {
  isSafeIncidentMapOnlyStory,
  resolveVisualsForArticle,
} from './media/visualResolver.js';
import { offloadArticleMediaToR2 } from './media/r2Storage.js';
import { generateArticleAudioMp3, generateNewsVideo } from './media/videoGenerator.js';
import {
  analyzeVideoInsightsFile,
  clipNarrationAtBoundary,
  readLearnedMaxNarrationChars,
  syncVideoBrandMemoryFromInsights,
} from './media/videoLearningSummary.js';
import { syncSocialVisualMemoryFromOutbox } from './media/visualBrandMemory.js';
import {
  appendArticleUpdate,
  pingIndexNow,
  pingWebSubHub,
  writeArticleMarkdown,
} from './publish/webPublisher.js';
import {
  hasRecentFacebookPost,
  publishCarouselToFacebookPage,
  publishPhotoStoryToFacebookPage,
  publishToFacebookPage,
  publishVideoToFacebookPage,
} from './publish/fbPublisher.js';
import { enqueueOutboxItem, loadOutbox } from './publish/outbox.js';
import {
  classifyEditorialPriorityTier,
  countOverflowDispatchedFacebookTodayEc,
  countRegularDispatchedFacebookTodayEc,
  evaluateFacebookDailyCap,
  evaluateVideoRenderFeasibility,
  isAutoReelEligibleByPriority,
} from './publish/outboxPolicy.js';
import { publishToTelegramChannel } from './publish/telegramPublisher.js';
import { respetarTurnoDelRespaldo } from './utils/turnoDelRespaldo.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
const PASES_POR_VUELTA = 3;
const NOVEDAD_DE_UN_CASO =
  /\b(?:detien\w*|detenid[oa]s?|captur\w*|aprehend\w*|identific\w*|a[ií]sla\w*|sentenci\w*|procesad[oa]s?|prisi[oó]n|audiencia|investiga\w*|allana\w*)\b/i;
const LISTADOS_SIN_FECHA = new Set(OFFICIAL_SOURCES.filter((f) => f.type === 'html-list').map((f) => f.id));
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

export function resolveVideoScriptForRun(
  rewritten: Pick<
    RewrittenArticle,
    'title' | 'summary' | 'keyPoints' | 'zone' | 'category' | 'videoScript'
  >
): NonNullable<RewrittenArticle['videoScript']> {
  if (rewritten.videoScript && rewritten.videoScript.narration?.trim()) {
    return rewritten.videoScript;
  }
  const points = (rewritten.keyPoints || []).slice(0, 2).join('. ');
  let narrationRaw = `${rewritten.title}. ${rewritten.summary}${points ? ` ${points}` : ''}`.trim();
  if (narrationRaw.length < 80) {
    narrationRaw = `${narrationRaw} Mantente informado en Cholofino Noticias Cuenca.`.trim();
  }
  return {
    hook: rewritten.title.slice(0, 95),
    coverTitle: rewritten.title.slice(0, 44).toUpperCase(),
    closingQuestion: `¿Cómo ves esta situación en ${rewritten.zone}? Cuéntanos en comentarios.`,
    narration: narrationRaw.slice(0, 560),
    visualQueries: [
      `${rewritten.zone} ecuador`,
      rewritten.category,
      `cuenca ecuador ${rewritten.category}`,
    ],
  };
}

function parseCliArgs(argv: string[]) {
  const dryRun = argv.includes('--dry-run') || process.env.npm_config_dry_run === 'true';
  const skipFb = argv.includes('--skip-fb') || process.env.npm_config_skip_fb === 'true';
  const forceFb = argv.includes('--force-fb') || process.env.npm_config_force_fb === 'true';
  const deferSocial =
    argv.includes('--defer-social') ||
    process.env.DEFER_SOCIAL_PUBLISH === 'true' ||
    process.env.npm_config_defer_social === 'true';
  const withVideo = argv.includes('--with-video') || process.env.npm_config_with_video === 'true';
  const limitArg = argv.find((a) => a.startsWith('--limit='));
  const providerArg = argv.find((a) => a.startsWith('--provider='));

  const limitRaw = limitArg
    ? limitArg.split('=')[1]
    : process.env.npm_config_limit || process.env.MAX_ARTICLES_PER_RUN || '3';
  const limit = Math.max(1, Number.parseInt(limitRaw || '3', 10));

  const providerOverride = providerArg
    ? providerArg.split('=')[1]
    : process.env.npm_config_provider || undefined;
  return { dryRun, skipFb, forceFb, deferSocial, withVideo, limit, providerOverride };
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const siteUrl = (process.env.SITE_URL || 'https://cholofino.com').replace(/\/$/, '');

  console.log('=== Cholofino Pipeline v6.0 ===');
  console.log(`Modo: ${args.dryRun ? 'DRY-RUN (sin escribir ni publicar)' : 'PRODUCCIÓN'}`);

  const videoLearning = analyzeVideoInsightsFile(REPO_ROOT);
  if (videoLearning) {
    console.log(
      `[VideoLearning] Reels=${videoLearning.reelsAnalyzed} | 3s=${videoLearning.avgRetention3sPct}% -> 10s=${videoLearning.avgRetention10sPct}% (caída ${videoLearning.dropOff3to10PctPoints} pts) | bottleneck=${videoLearning.bottleneck} | acción="${videoLearning.actions[0] || 'mantener'}"`
    );
    try {
      const syncRes = syncVideoBrandMemoryFromInsights(REPO_ROOT);
      if (syncRes.updated) {
        console.log(
          `[VideoLearning] video-brand-memory.json actualizado (${syncRes.appliedAdjustments.join(', ') || 'baseline sincronizado'})`
        );
      }
    } catch (syncErr) {
      console.warn(
        '[VideoLearning] Error no fatal sincronizando memoria de marca:',
        syncErr instanceof Error ? syncErr.message : String(syncErr)
      );
    }
  }

  try {
    const visualSync = syncSocialVisualMemoryFromOutbox(REPO_ROOT);
    if (visualSync.updated) {
      console.log(
        `[VisualLearning] social-visual-memory.json sincronizado (posts=${visualSync.postsAnalyzed}, light=${visualSync.editorialLightSharePct}%, impact=${visualSync.impactBicolorSharePct}%${visualSync.appliedAdjustments.length > 0 ? `, ajustes="${visualSync.appliedAdjustments.join('; ')}"` : ''})`
      );
    }
  } catch (visualErr) {
    console.warn(
      '[VisualLearning] Error no fatal sincronizando memoria visual:',
      visualErr instanceof Error ? visualErr.message : String(visualErr)
    );
  }

  const rawMaxDaily = (
    process.env.MAX_DAILY_ARTICLES ?? String(DEFAULT_CURATED_DAILY_ARTICLES)
  ).trim();
  const maxDailyArticles =
    rawMaxDaily === '0'
      ? 0
      : Math.max(
          1,
          Number.parseInt(rawMaxDaily || String(DEFAULT_CURATED_DAILY_ARTICLES), 10) ||
            DEFAULT_CURATED_DAILY_ARTICLES
        );
  const hourlyPacingEnabled =
    maxDailyArticles > 0 &&
    !args.dryRun &&
    process.env.FORCE_DAILY_LIMIT !== 'true' &&
    process.env.DISABLE_HOURLY_PACING !== 'true' &&
    process.env.ENABLE_HOURLY_PACING === 'true';
  const effectiveBreakingMax = hourlyPacingEnabled
    ? computeHourlyPacedDailyCap({
        baseDailyMax: maxDailyArticles,
        isBreakingOrCritical: true,
        allowNightRoutine: process.env.ALLOW_NIGHT_ROUTINE_PUBLISH === 'true',
      })
    : maxDailyArticles > 0
      ? maxDailyArticles + BREAKING_DAILY_OVERFLOW_MAX
      : 0;
  const entradasDelIndice = loadPublishedIndexEntries(REPO_ROOT);
  const publicadasEstaCorrida: Array<{ firstPublishedAt: string; normalizedTitle: string; summary: string }> = [];
  const publishedTodayEc = countPublishedTodayInIndex(entradasDelIndice);
  if (
    !args.dryRun &&
    process.env.FORCE_DAILY_LIMIT !== 'true' &&
    maxDailyArticles > 0 &&
    effectiveBreakingMax >= 0 &&
    publishedTodayEc >= effectiveBreakingMax
  ) {
    console.log(
      `[Ritmo diario] Tope máximo diario (${publishedTodayEc}/${effectiveBreakingMax} notas) alcanzado hoy: en esta vuelta solo salen los sucesos con pase.`
    );
  }

  const store = new StateStore(REPO_ROOT);
  const llm = createLLMProvider(args.providerOverride);
  const mediaGen = new EditorialCardGenerator(WEB_PUBLIC_DIR);

  console.log(`LLM Provider activo: ${llm.name}`);

  // 1. Ingesta ética de fuentes oficiales
  const rawPool: RawNewsItem[] = [];
  for (const source of OFFICIAL_SOURCES) {
    try {
      const items = await ingestSource(source);
      console.log(`[Ingesta] ${source.id}: ${items.length} ítems`);
      rawPool.push(...items);
    } catch (err) {
      console.warn(`[Ingesta] Fuente omitida (${source.id}):`, (err as Error).message);
    }
  }

  try {
    const tavilyItems = await discoverCuencaNewsViaTavily(REPO_ROOT);
    if (tavilyItems.length > 0) {
      console.log(`[Ingesta] tavily-cuenca-radar: ${tavilyItems.length} ítems`);
      rawPool.push(...tavilyItems);
    }
  } catch (err) {
    console.warn('[Ingesta] Radar Tavily Cuenca omitido:', (err as Error).message);
  }

  try {
    const breakingItems = await discoverBreakingAndCompetitorNewsViaTavily(REPO_ROOT);
    if (breakingItems.length > 0) {
      console.log(`[Ingesta] tavily-breaking-competitor: ${breakingItems.length} ítems`);
      rawPool.push(...breakingItems);
    }
  } catch (err) {
    console.warn('[Ingesta] Radar Tavily Última Hora/Competencia omitido:', (err as Error).message);
  }

  try {
    const sidecarItems = await discoverDistilledSidecarNews(REPO_ROOT);
    if (sidecarItems.length > 0) {
      console.log(
        `[Ingesta] distilled-sidecars (RSSHub/Changedetection): ${sidecarItems.length} ítems`
      );
      rawPool.push(...sidecarItems);
    }
  } catch (err) {
    console.warn('[Ingesta] Sidecars destilados omitidos:', (err as Error).message);
  }

  try {
    const scrapeAtlasItems = await discoverScrapeAtlasNews(REPO_ROOT);
    if (scrapeAtlasItems.length > 0) {
      console.log(`[Ingesta] scrapeatlas: ${scrapeAtlasItems.length} ítems`);
      // El lector ve la página que informó, no la herramienta con la que se leyó.
      rawPool.push(
        ...scrapeAtlasItems.map((it) => ({
          ...it,
          sourceName: nombreVisibleFuente(it.sourceName),
          ...(it.publisherLabel ? { publisherLabel: nombreVisibleFuente(it.publisherLabel) } : {}),
        }))
      );
    }
  } catch (err) {
    console.warn('[Ingesta] Radar ScrapeAtlas omitido:', (err as Error).message);
  }

  // Alertas P0 de redacción (buzón local MCP/Oracle + /alerta y /p0 en Telegram vía Supabase).
  const editorialTips = await loadEditorialTips(REPO_ROOT);
  if (editorialTips.length > 0) {
    console.log(`[Mesa de Redacción P0] ${editorialTips.length} alerta(s) listas para corroborar y redactar.`);
    rawPool.unshift(...editorialTips);
  }
  const approvedDossiers = await loadApprovedInvestigationDossiers();
  if (approvedDossiers.length > 0) {
    console.log(
      `[Investigaciones Aprobadas] ${approvedDossiers.length} expediente(s) con visto bueno humano listos para redactar.`
    );
    editorialTips.push(...approvedDossiers);
    rawPool.unshift(...approvedDossiers);
  }

  // Bloques de noticieros de YouTube ya transcritos por el vigía (yt-watch) entran PRIMERO.
  const youtubePool = loadYoutubeInbox(REPO_ROOT);
  if (youtubePool.length > 0) {
    console.log(`[YouTube Inbox] ${youtubePool.length} bloques de noticiero listos para investigar y redactar.`);
  }
  const queuedPool = loadEditorialQueue(REPO_ROOT);
  const mergedPool = [
    ...editorialTips,
    ...youtubePool,
    ...mergeFreshAndQueuedItems(rawPool, queuedPool).filter(
      (it) =>
        !youtubePool.some((y) => y.link === it.link) &&
        !editorialTips.some((t) => t.link === it.link)
    ),
  ];
  const consumedYoutubeLinks = new Set<string>();
  const publishedDossierLinks = new Set<string>();
  let updatedCount = 0;
  const maxUpdatesPerRun = Math.max(0, Number.parseInt(process.env.MAX_UPDATES_PER_RUN || '3', 10));
  if (queuedPool.length > 0) {
    console.log(`[Cola Editorial] Cargadas ${queuedPool.length} notas en espera para sostener constancia.`);
  }

  // Agrupar despachos de distintas fuentes que cubran el mismo hecho
  const clusters = clusterRawItems(mergedPool);
  // Los hechos duros recientes se atienden primero: la corrida solo publica un par de notas.
  const esDuroReciente = (c: (typeof clusters)[number]) =>
    !tieneFechaDudosa(c.primary, LISTADOS_SIN_FECHA) &&
    esHechoDuro(c.primary.title, c.primary.rawSummary) &&
    Date.now() - Date.parse(c.primary.publishedAt) < 12 * 3600_000;
  // Pase total a los hechos violentos del Austro (decisión del dueño, 25 dic 2026).
  const conPase = new Set(
    clusters.filter((c) =>
      [c.primary, ...c.related].some((m) => tienePase({ title: m.title, summary: m.rawSummary, link: m.link }))
    )
  );
  // Los listados sin fecha van después: suelen traer crímenes de hace meses y no deben gastar el tiempo de los de hoy.
  const turno = (c: (typeof clusters)[number]) =>
    conPase.has(c) && !tieneFechaDudosa(c.primary, LISTADOS_SIN_FECHA) ? 2 : conPase.has(c) || esDuroReciente(c) ? 1 : 0;
  clusters.sort((a, b) => turno(b) - turno(a));

  let publishedCount = 0;
  let publicadasConPase = 0;
  let quedanConPase = false;
  let videosGeneratedThisRun = 0;
  let nationalPublishedCount = 0;
  let quarantinedCount = 0;
  let skippedDupCount = 0;
  const deferredQueue: QueuedEditorialItem[] = [];

  const pasos: PasoHechoDuro[] = [];
  let enCurso: { titulo: string; fuente: string; publicadas: number } | undefined;
  let ultimoMotivo = '';
  const escuchar = (original: typeof console.log) => (...partes: unknown[]) => {
    const texto = String(partes[0] ?? '');
    // Solo los avisos de filtros propios; un error externo podría traer direcciones o claves.
    if (/^\[(?:Filtro|Cuarentena|Coherencia|Revisión|Dedup|Ritmo|Cuota)/.test(texto)) ultimoMotivo = texto;
    original(...partes);
  };
  const [logOriginal, warnOriginal] = [console.log, console.warn];
  console.log = escuchar(logOriginal);
  console.warn = escuchar(warnOriginal);
  const cerrarPaso = () => {
    if (enCurso) {
      pasos.push({
        hora: new Date().toISOString(),
        titulo: enCurso.titulo.slice(0, 140),
        fuente: enCurso.fuente.slice(0, 60),
        resultado:
          publishedCount > enCurso.publicadas
            ? 'publicada'
            : ultimoMotivo.replace(/(?:->|https?:|\/)\S*.*$/, '').trim().slice(0, 180) || 'en cola o ya publicada',
      });
    }
    enCurso = undefined;
    ultimoMotivo = '';
  };

  const runStartedMs = Date.now();
  const softDeadlineMinutes = Math.max(
    10,
    Number.parseInt(process.env.PIPELINE_SOFT_DEADLINE_MINUTES || '38', 10) || 38
  );
  const enrichTimeoutMs = Math.max(
    15_000,
    Number.parseInt(process.env.ENRICH_CLUSTER_TIMEOUT_MS || '90000', 10) || 90_000
  );

  for (const cluster of clusters) {
    cerrarPaso();
    const elapsedMin = (Date.now() - runStartedMs) / 60_000;
    if (elapsedMin >= softDeadlineMinutes) {
      console.log(
        `[Ciclo] Presupuesto de tiempo alcanzado (${elapsedMin.toFixed(1)}m >= ${softDeadlineMinutes}m); cerrando corrida limpiamente para evitar timeout.`
      );
      break;
    }
    const clusterPase = conPase.has(cluster);
    if (clusterPase || esDuroReciente(cluster)) {
      enCurso = { titulo: cluster.primary.title, fuente: cluster.primary.sourceName, publicadas: publishedCount };
    }
    // El límite por corrida cuenta solo las demás notas. Los sucesos van de tres en tres para no llenar la memoria del
    // servidor: si quedan más, el motor se despierta enseguida y sigue con ellos.
    const limitReachedForRun = clusterPase
      ? publicadasConPase >= PASES_POR_VUELTA
      : publishedCount - publicadasConPase >= args.limit;
    const clusterBreakingPreCheck =
      isCuencaAzuayCriticalBreakingCluster(cluster) || isBreakingHighImpactCluster(cluster);
    const clusterDuro = esHechoDuro(cluster.primary.title, cluster.primary.rawSummary);
    const dailyCapReachedForRun =
      !args.dryRun &&
      process.env.FORCE_DAILY_LIMIT !== 'true' &&
      maxDailyArticles > 0 &&
      !cupoDelDia({
        entradas: [...entradasDelIndice, ...publicadasEstaCorrida],
        topeBase: maxDailyArticles,
        duro: clusterDuro,
        pase: clusterPase,
        urgente: clusterBreakingPreCheck,
        conRitmo: hourlyPacingEnabled,
        nocheRutina: process.env.ALLOW_NIGHT_ROUTINE_PUBLISH === 'true',
      }).permitido;

    const raw = cluster.primary;
    const vigencia = (iso: string | undefined, horas = HORAS_DEL_PASE) =>
      evaluateFreshnessIso(iso, clusterPase ? { requireSameEcuadorDayOrLatePrevEvening: false, maxAgeHours: horas } : undefined);
    // Un suceso que tropezó por la redacción espera la próxima vuelta, aunque su fuente ya no lo muestre.
    const volverAIntentar = () => {
      if (clusterPase && !args.dryRun && !tieneFechaDudosa(raw, LISTADOS_SIN_FECHA)) {
        deferredQueue.push({ item: raw, queuedAt: new Date().toISOString(), localScore: 10 });
      }
    };
    const markYoutubeConsumed = () => {
      for (const member of [raw, ...(cluster.related || [])]) {
        if (youtubePool.some((y) => y.link === member.link)) consumedYoutubeLinks.add(member.link);
      }
    };
    if (isArchiveOrPaginationUrl(raw.link)) {
      markYoutubeConsumed();
      console.log(`[Filtro Vigencia URL] Omitida URL de archivo/paginación: ${raw.link}`);
      continue;
    }
    if (isOpinionOrEditorialColumn(raw.link, raw.title, raw.rawSummary)) {
      markYoutubeConsumed();
      console.log(`[Filtro Opinión] Omitida columna/opinión/marketing: ${raw.title}`);
      continue;
    }
    const urlDateIso = extractDateFromUrl(raw.link);
    if (urlDateIso) {
      // El enlace solo dice el día (cuenta desde las 7:00); la hora la da la fuente.
      const urlFreshness = vigencia(urlDateIso, HORAS_DEL_PASE + 17);
      if (!urlFreshness.fresh) {
        markYoutubeConsumed();
        console.log(
          `[Filtro Vigencia URL] Omitida nota por fecha en enlace (${urlDateIso}, ${urlFreshness.reason}): ${raw.title}`
        );
        continue;
      }
    }
    const feedFreshness = vigencia(raw.publishedAt);
    if (!feedFreshness.fresh) {
      markYoutubeConsumed();
      console.log(
        `[Filtro Vigencia] Omitida nota antigua (${raw.publishedAt}, ${feedFreshness.reason}): ${raw.title}`
      );
      continue;
    }

    if (yaSalioDelEnfoque(REPO_ROOT, raw.link)) {
      ultimoMotivo = 'Ya descartada: es vieja o no ocurrió en el Austro';
      markYoutubeConsumed();
      continue;
    }
    const geoCheck = isCuencaAzuayOrHighImpact(raw);
    if (!geoCheck.accepted) {
      markYoutubeConsumed();
      if (!limitReachedForRun && !dailyCapReachedForRun) {
        console.log(`[Filtro Cuenca/Azuay] Omitida (${geoCheck.reason}): ${raw.title}`);
      }
      continue;
    }

    const advertorialCheck = evaluateAdvertorialFilter({
      title: raw.title,
      summary: raw.rawSummary,
      url: raw.link,
      sourceName: raw.sourceName,
    });
    if (advertorialCheck.rejected) {
      markYoutubeConsumed();
      if (!args.dryRun) {
        logRejectedAdvertorial(
          REPO_ROOT,
          {
            title: raw.title,
            summary: raw.rawSummary,
            url: raw.link,
            sourceName: raw.sourceName,
          },
          advertorialCheck
        );
      }
      console.log(
        `[Filtro Anti-Publicidad] Omitida (score=${advertorialCheck.score}): ${raw.title}`
      );
      continue;
    }

    if (sigueRetenida(REPO_ROOT, raw.link, cluster.allSourceNames.length, clusterPase)) {
      ultimoMotivo = 'Retenida en una vuelta anterior; espera otra fuente';
      markYoutubeConsumed();
      continue;
    }

    const otrasNotas = new Set<string>();
    const leerPagina = async (): Promise<string | undefined> => {
      if (isYoutubeUrl(raw.link) || isSocialRadarUrl(raw.link)) return undefined;
      try {
        const pagina = extractArticleTextAndImage((await politeFetch(raw.link, 1)).body, raw.link);
        if (pagina.publishedAt && !vigencia(pagina.publishedAt).fresh) return undefined;
        return pagina.text;
      } catch {
        return undefined;
      }
    };
    // Mismo hecho con datos nuevos => se ANEXA a la nota existente; otro hecho => sigue como nota propia.
    const atenderRepetida = async (title: string, summary: string, sinFecha: boolean): Promise<string | undefined> => {
      if (args.dryRun || sinFecha || process.env.DEDUP_APPEND_UPDATES === 'false') {
        const dup = store.isDuplicate(raw.link, title, new Date(), raw.publishedAt, summary, otrasNotas);
        return dup.duplicate ? dup.matchSlug ?? 'mismo enlace' : undefined;
      }
      const r = await resolverRepetida({
        repoRoot: REPO_ROOT,
        store,
        llm,
        raw,
        title,
        summary,
        otras: otrasNotas,
        puedeAnexar: updatedCount < maxUpdatesPerRun,
        leerPagina,
      });
      if (r.estado === 'nueva') return undefined;
      const slug = r.dup.matchSlug;
      if (!slug) return 'mismo enlace';
      if (
        r.texto &&
        appendArticleUpdate({
          repoRoot: REPO_ROOT,
          slug,
          updateText: r.texto,
          sourceName: raw.sourceName,
          sourceUrl: raw.link,
        })
      ) {
        updatedCount++;
        console.log(`[Actualización] ${slug} <= ${raw.sourceName}: ${r.texto.slice(0, 90)}...`);
      }
      if (r.anotar) {
        // Registrar la URL para que el mismo despacho no vuelva a evaluarse.
        store.recordPublished({
          urlHash: hashUrl(raw.link),
          sourceUrl: raw.link,
          slug,
          normalizedTitle: raw.title,
          publishedAt: raw.publishedAt,
          firstPublishedAt: new Date().toISOString(),
          isUpdate: true,
        });
        store.save();
      }
      return slug;
    };

    const yaPublicada = await atenderRepetida(raw.title, raw.rawSummary, tieneFechaDudosa(raw, LISTADOS_SIN_FECHA));
    if (yaPublicada) {
      markYoutubeConsumed();
      skippedDupCount++;
      ultimoMotivo = `Ya publicada: ${yaPublicada}`;
      continue;
    }

    if (limitReachedForRun || dailyCapReachedForRun) {
      ultimoMotivo = limitReachedForRun ? 'En cola: límite de esta vuelta' : 'En cola: tope del día';
      if (clusterPase) quedanConPase = true;
      markYoutubeConsumed();
      // Sin fecha comprobada no ocupa un lugar en la cola: su fuente se vuelve a leer en cada corrida.
      if (tieneFechaDudosa(raw, LISTADOS_SIN_FECHA)) continue;
      deferredQueue.push({
        item: raw,
        queuedAt: new Date().toISOString(),
        localScore: geoCheck.localScore,
      });
      if (deferredQueue.length >= 12) {
        if (dailyCapReachedForRun) {
          console.log(`[Ritmo diario] Límite diario (${maxDailyArticles}) alcanzado en esta corrida.`);
        }
        break;
      }
      continue;
    }

    const isLocalAzuay = geoCheck.localScore >= 2;
    if (!isLocalAzuay && !clusterPase && nationalPublishedCount >= 1) {
      markYoutubeConsumed();
      console.log(`[Cuota 80%+ Local] Límite nacional por corrida alcanzado, omitiendo: ${raw.title}`);
      continue;
    }

    try {
      const clusterPriorityScore = computeClusterPriorityScore(cluster);
      const clusterIsBreaking = isBreakingHighImpactCluster(cluster);
      const clusterBreakingOverflow = isCuencaAzuayCriticalBreakingCluster(cluster);
      const minSocialPriority = Number.parseInt(process.env.FB_MIN_PRIORITY_SCORE || '6', 10);
      const promoteToSocial =
        clusterPase || clusterBreakingOverflow || clusterIsBreaking || clusterPriorityScore >= minSocialPriority;

      // 2. Ojos de investigación: cruce multi-fuente + HTML + Gemini Vision en infografías oficiales
      let enrichTimer: ReturnType<typeof setTimeout> | undefined;
      const enrichment: EnrichedCluster = await Promise.race([
        enrichCluster(cluster, llm, { repoRoot: REPO_ROOT }),
        new Promise<never>((_, reject) => {
          enrichTimer = setTimeout(
            () => reject(new Error(`enrichCluster timeout (${enrichTimeoutMs}ms)`)),
            enrichTimeoutMs
          );
        }),
      ])
        .catch((err): EnrichedCluster => {
          console.warn(
            `[Enrich Timeout] ${raw.title.slice(0, 70)}: ${(err as Error).message}; usando resumen RSS.`
          );
          return {
            cluster,
            combinedSummary: `DESPACHO PRINCIPAL (${raw.sourceName}):\n${raw.rawSummary.slice(0, 1500)}`,
            sourceNames: [...cluster.allSourceNames],
            additionalSources: [],
          };
        })
        .finally(() => {
          if (enrichTimer) clearTimeout(enrichTimer);
        });
      if (enrichment.extractedPublishedAt) {
        const htmlFreshness = vigencia(enrichment.extractedPublishedAt);
        if (!htmlFreshness.fresh) {
          markYoutubeConsumed();
          // Una nota vieja no rejuvenece: se recuerda para no abrirla en cada vuelta.
          if (!args.dryRun && htmlFreshness.reason !== 'future-date') recordarFueraDelEnfoque(REPO_ROOT, raw.link);
          console.log(
            `[Filtro Vigencia HTML] Omitida nota con fecha original antigua (${enrichment.extractedPublishedAt}, ${htmlFreshness.reason}): ${raw.title}`
          );
          continue;
        }
      }

      if (tieneFechaDudosa(raw, LISTADOS_SIN_FECHA) && !enrichment.extractedPublishedAt) {
        markYoutubeConsumed();
        if (!args.dryRun) anotarRetenida(REPO_ROOT, raw.link, cluster.allSourceNames.length, ['Sin fecha comprobada']);
        console.log(`[Filtro Vigencia] Omitida: no se pudo comprobar la fecha de "${raw.title}"`);
        continue;
      }

      // 3. Redacción periodística propia y validada con Zod
      const antecedentes = enriquecerAntecedentesConObservatorio(
        REPO_ROOT,
        { title: raw.title, summary: raw.rawSummary.slice(0, 600) },
        buscarAntecedentes(REPO_ROOT, { title: raw.title, summary: raw.rawSummary.slice(0, 600) })
      );
      const learningHints = getEditorialLearningHints(REPO_ROOT);
      let rewritten = await paraphraseArticle(raw, llm, enrichment, antecedentes);
      const writerSlot = llm.getLastUsedProvider?.().slot ?? null;
      const qualitySources = [
        { name: raw.sourceName, url: raw.link },
        ...(enrichment.additionalSources || []).map((s) => ({ name: s.name, url: s.url })),
      ];
      const scoreDraft = (draft: RewrittenArticle) =>
        evaluateEditorialQuality({
          title: draft.title,
          summary: draft.summary,
          keyPoints: draft.keyPoints,
          bodyParagraphs: draft.bodyParagraphs,
          sections: draft.sections,
          factBox: draft.factBox,
          citizenImpact: draft.citizenImpact,
          locationQuery: draft.locationQuery,
          category: draft.category,
          zone: draft.zone,
          sources: qualitySources,
        });
      let qualityReport = scoreDraft(rewritten);
      if (
        llm.name !== 'extractive' &&
        (qualityReport.indicators.factualSeparation.score < 10 ||
          qualityReport.indicators.sourceAttribution.score < 10 ||
          qualityReport.safetyFlags.length > 0 ||
          qualityReport.score < 85 ||
          hallazgosDeRedaccion(rewritten).length > 0)
      ) {
        const revised = await reviseArticleForEditorialQuality(
          rewritten,
          qualityReport,
          raw,
          llm,
          enrichment,
          antecedentes
        );
        if (revised) {
          const revisedReport = scoreDraft(revised);
          const reducesSafetyFlags =
            revisedReport.safetyFlags.length < qualityReport.safetyFlags.length;
          const keepsSafetyAndImprovesScore =
            revisedReport.safetyFlags.length <= qualityReport.safetyFlags.length &&
            (revisedReport.score > qualityReport.score ||
              (revisedReport.score === qualityReport.score &&
                (revisedReport.indicators.factualSeparation.score >
                  qualityReport.indicators.factualSeparation.score ||
                  revisedReport.indicators.sourceAttribution.score >
                    qualityReport.indicators.sourceAttribution.score)));
          const mejoraRedaccion =
            revisedReport.safetyFlags.length <= qualityReport.safetyFlags.length &&
            revisedReport.score >= Math.max(70, qualityReport.score - 5) &&
            hallazgosDeRedaccion(revised).length < hallazgosDeRedaccion(rewritten).length;
          if (reducesSafetyFlags || keepsSafetyAndImprovesScore || mejoraRedaccion) {
            console.log(
              `[EditorialQA AutoFix] score ${qualityReport.score}->${revisedReport.score} (factualSeparation ${qualityReport.indicators.factualSeparation.score}->${revisedReport.indicators.factualSeparation.score})`
            );
            rewritten = revised;
            qualityReport = revisedReport;
          }
        }
      }
      console.log(
        `[EditorialQA] ${rewritten.title.slice(0, 60)}: score=${qualityReport.score}/100 (${qualityReport.grade}) review=${qualityReport.requiresHumanReview}`
      );
      if (qualityReport.safetyFlags.length > 0) {
        console.warn(
          `[EditorialQA Safety] Alertas en "${rewritten.title.slice(0, 60)}": ${qualityReport.safetyFlags.join(' | ')}`
        );
      }
      // Un hecho violento que la revisión retendría se rehace antes de perderlo: sin nombres y con quién informó.
      if (clusterPase && llm.name !== 'extractive') {
        const pendiente = revisarSuceso(rewritten, raw, enrichment.sourceNames);
        if (!pendiente.aprobada) {
          const corregida = await reviseArticleForEditorialQuality(
            rewritten,
            qualityReport,
            raw,
            llm,
            enrichment,
            antecedentes,
            comoCorregir(pendiente.motivos)
          );
          if (corregida && revisarSuceso(corregida, raw, enrichment.sourceNames).motivos.length < pendiente.motivos.length) {
            rewritten = corregida;
            qualityReport = scoreDraft(corregida);
            console.log(`[Pase violencia] Rehecha para poder salir: ${pendiente.motivos.join(' ').slice(0, 160)}`);
          }
        }
      }
      const coherencia = await asegurarCoherencia(rewritten, antecedentes, llm, (borrador, problemas) =>
        reviseArticleForEditorialQuality(borrador, scoreDraft(borrador), raw, llm, enrichment, antecedentes, problemas),
        { title: raw.title, texto: `${raw.rawSummary}\n${enrichment.combinedSummary}` }
      );
      if (!coherencia.publicable) {
        markYoutubeConsumed();
        quarantinedCount++;
        if (!args.dryRun) anotarRetenida(REPO_ROOT, raw.link, cluster.allSourceNames.length, coherencia.motivos);
        volverAIntentar();
        console.warn(`[Coherencia] Retenida "${rewritten.title.slice(0, 70)}": ${coherencia.motivos.join(' ')}`);
        continue;
      }
      rewritten = coherencia.article;

      // Juez Editorial Externo Cross-Model (Opción A: fail-strict con 1 reescritura dirigida)
      if (llm.name !== 'extractive') {
        const todayEc = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'America/Guayaquil',
        }).format(new Date());
        const isSensitiveNivelC = Boolean(
          clusterPase || qualityReport.requiresHumanReview || qualityReport.safetyFlags.length > 0
        );
        const judgeSourceFacts = [
          raw.title,
          raw.rawSummary,
          enrichment.combinedSummary,
          antecedentes.length > 0 ? bloqueAntecedentes(antecedentes) : '',
        ]
          .filter(Boolean)
          .join('\n');
        const judgeOutcome = await enforceExternalEditorialJudgeGate({
          article: rewritten,
          rawTitle: raw.title,
          sourceFacts: judgeSourceFacts,
          todayEc,
          writerSlot,
          provider: llm,
          isSensitiveNivelC,
          rewriteFn: async (draft, instructions) =>
            reviseArticleForEditorialQuality(
              draft,
              scoreDraft(draft),
              raw,
              llm,
              enrichment,
              antecedentes,
              [...instructions, ...learningHints].slice(0, 10)
            ),
        });
        const finalJudge = judgeOutcome.pass3 ?? judgeOutcome.pass2 ?? judgeOutcome.pass1;
        console.log(
          `[JuezExterno] ${rewritten.title.slice(0, 55)} | writer=${writerSlot ?? 'unknown'} judge=${finalJudge.judgeSlot ?? 'none'} (${finalJudge.judgeStatus}) score=${judgeOutcome.pass1.externalScore}->${finalJudge.externalScore} verdict=${judgeOutcome.finalVerdict} publishable=${judgeOutcome.publishable}`
        );
        if (!args.dryRun) {
          try {
            recordEditorialQualityEvaluation(REPO_ROOT, rewritten.title, judgeOutcome);
          } catch (memErr) {
            console.warn(
              '[JuezExterno] No se pudo guardar editorial-quality-memory.json:',
              memErr instanceof Error ? memErr.message : String(memErr)
            );
          }
          await recordPipelineTelemetry({
            service: 'editorial',
            stage: 'external_judge',
            status: judgeOutcome.publishable
              ? finalJudge.judgeStatus === 'external_unavailable'
                ? 'warn'
                : 'ok'
              : 'warn',
            metrics: {
              writerSlot: writerSlot ?? 'unknown',
              judgeSlot: finalJudge.judgeSlot ?? 'none',
              judgeStatus: finalJudge.judgeStatus,
              initialScore: judgeOutcome.pass1.externalScore,
              finalScore: finalJudge.externalScore,
              rewritten: judgeOutcome.rewritten,
              publishable: judgeOutcome.publishable,
            },
          }).catch(() => {});
        }
        if (!judgeOutcome.publishable) {
          markYoutubeConsumed();
          quarantinedCount++;
          if (!args.dryRun) {
            anotarRetenida(
              REPO_ROOT,
              raw.link,
              cluster.allSourceNames.length,
              judgeOutcome.quarantineReasons
            );
          }
          volverAIntentar();
          console.warn(
            `[JuezExterno] Retenida "${rewritten.title.slice(0, 70)}": ${judgeOutcome.quarantineReasons.join(' | ')}`
          );
          continue;
        }
        rewritten = judgeOutcome.article;
        if (judgeOutcome.rewritten) {
          qualityReport = scoreDraft(rewritten);
        }
      }
      const staleCopy = detectStaleEventDateInArticle(
        {
          title: rewritten.title,
          summary: rewritten.summary,
          factBox: rewritten.factBox,
          keyPoints: rewritten.keyPoints,
          body: rewritten.bodyParagraphs.slice(0, 3).join('\n\n'),
        },
        Date.now(),
        2
      );
      const deOtroDia = cuentaAlgoDeOtroDia({
        title: rewritten.title,
        summary: rewritten.summary,
        keyPoints: rewritten.keyPoints,
        factBox: rewritten.factBox,
        body: rewritten.bodyParagraphs.join('\n\n'),
      });
      // "Detienen al sospechoso del crimen del martes" es noticia de hoy sobre un hecho de otro día.
      const novedadDelCaso = clusterPase && NOVEDAD_DE_UN_CASO.test(raw.title);
      if ((staleCopy.stale || deOtroDia) && !novedadDelCaso) {
        markYoutubeConsumed();
        quarantinedCount++;
        const qPath = sendToQuarantine(
          REPO_ROOT,
          `stale-${slugify(rewritten.title).slice(0, 48)}`,
          `Nota con fecha histórica (${staleCopy.detectedDate || 'desconocida'}, ${staleCopy.reason || 'cuenta algo de otro día'})`,
          { raw, rewritten }
        );
        console.warn(
          `[Cuarentena Vigencia] Omitida nota con fecha histórica (${staleCopy.detectedDate}, ${staleCopy.reason}): ${rewritten.title} -> ${qPath}`
        );
        continue;
      }
      // Revalidar duplicado de hecho usando titular y bajada finales redactados (evita publicar el mismo suceso redactado distinto)
      const repetidaAlFinal = await atenderRepetida(
        rewritten.title,
        rewritten.summary,
        tieneFechaDudosa(raw, LISTADOS_SIN_FECHA) && !enrichment.extractedPublishedAt
      );
      if (repetidaAlFinal) {
        markYoutubeConsumed();
        skippedDupCount++;
        console.log(`[Dedup post-redacción] ${raw.title} => ${repetidaAlFinal}`);
        continue;
      }
      // El sicariato de Azogues del 24 de diciembre se descartó como extranjero porque la redacción no nombró el lugar.
      const isForeignFinal =
        isForeignNonEcuadorStory(rewritten.title, rewritten.summary, raw.link) && !nombraOtroLugarDelAustro(raw.title);
      if (isForeignFinal) {
        quarantinedCount++;
        const qPath = sendToQuarantine(
          REPO_ROOT,
          `foreign-${slugify(rewritten.title).slice(0, 48)}`,
          'Nota internacional fuera de Ecuador',
          {
            raw,
            rewritten,
          }
        );
        console.warn(`[Cuarentena Geo] Omitida nota internacional: ${rewritten.title} -> ${qPath}`);
        continue;
      }
      const isCuencaAzuayFinal =
        rewritten.zone === 'Cuenca' ||
        rewritten.zone === 'Azuay' ||
        rewritten.zone === 'Cañar';
      const normRewritten = normalizeForMatch(`${rewritten.title} ${rewritten.summary}`);
      const hasCuencaInRewritten =
        (stripHydrographicCuenca(normRewritten).match(CUENCA_STRONG_TERMS) || []).length > 0;
      const isOtherProvinceLocal =
        !isCuencaAzuayFinal &&
        ((OTHER_CITY_HYPERLOCAL_REGEX.test(normRewritten) && !hasCuencaInRewritten) ||
          isOtherCityMunicipalStory(rewritten.title, rewritten.summary));
      if (isOtherProvinceLocal) {
        quarantinedCount++;
        const qPath = sendToQuarantine(REPO_ROOT, `${rewritten.zone}-${slugify(rewritten.title).slice(0, 48)}`, 'Nota local de otra ciudad fuera de Cuenca/Azuay', {
          raw,
          rewritten,
        });
        console.warn(`[Cuarentena Geo] Omitida nota de ${rewritten.zone}: ${rewritten.title} -> ${qPath}`);
        continue;
      }
      const isAustroFinal =
        rewritten.zone === 'Cuenca' ||
        rewritten.zone === 'Azuay' ||
        rewritten.zone === 'Cañar' ||
        /\b(cuenca|azuay|canar|azogues|biblian|la troncal|deleg|el tambo|suscal|gualaceo|paute|giron|sigsig|molleturo|austro)\b/i.test(
          normRewritten
        );
      const isStrictViolenceCrime = isStrictVideoOnlyCrimeStory(rewritten.title, rewritten.summary);
      const isCriticalAustroViolence =
        (isAustroViolenceBreakingStory(rewritten.title, rewritten.summary, rewritten.zone) ||
          (isStrictViolenceCrime && isAustroFinal)) &&
        !isOtherProvinceLocal;
      const forceViolenceVideo =
        (isCriticalAustroViolence || (isStrictViolenceCrime && isAustroFinal && !isOtherProvinceLocal)) &&
        process.env.FORCE_VIDEO_ON_CRITICAL_CRIME !== 'false';
      const effectiveBreakingOverflow =
        (clusterPase || clusterBreakingOverflow || isCriticalAustroViolence || forceViolenceVideo) &&
        isAustroFinal &&
        !isOtherProvinceLocal;
      const socialFreshness = evaluateSocialFreshnessForFacebook({
        publishedAtIso: enrichment.extractedPublishedAt || raw.publishedAt,
        isBreakingOrViolence: clusterPase || forceViolenceVideo || effectiveBreakingOverflow || clusterIsBreaking,
        ...(clusterPase ? { maxBreakingHours: HORAS_DEL_PASE } : {}),
      });
      const effectivePromoteToSocial =
        promoteToSocial && !isOtherProvinceLocal && socialFreshness.eligible;
      const baseSlug = slugify(rewritten.title);
      // El día de aquí: a las 19:00 en Cuenca la hora universal ya marca mañana.
      const datePrefix = diaEnEcuador(raw.publishedAt);
      const slug = `${datePrefix}-${baseSlug}`.slice(0, 95);

      const postAdvertorialCheck = evaluateAdvertorialFilter({
        title: rewritten.title,
        summary: rewritten.summary,
        url: raw.link,
        sourceName: enrichment.sourceNames.join(' / '),
      });
      if (postAdvertorialCheck.rejected) {
        markYoutubeConsumed();
        if (!args.dryRun) {
          logRejectedAdvertorial(
            REPO_ROOT,
            {
              title: rewritten.title,
              summary: rewritten.summary,
              url: raw.link,
              sourceName: enrichment.sourceNames.join(' / '),
            },
            postAdvertorialCheck
          );
          sendToQuarantine(
            REPO_ROOT,
            slug,
            `Publinota detectada post-parafraseo (${postAdvertorialCheck.reasons.join(', ')})`,
            { raw, rewritten }
          );
        }
        console.log(
          `[Filtro Anti-Publicidad Post] Omitida (score=${postAdvertorialCheck.score}): ${rewritten.title}`
        );
        continue;
      }

      // 4. Compuerta de seguridad editorial (anti-slop, anti-thin, riesgo legal)
      const guard = evaluateEditorialGuard(raw, rewritten);
      if (!guard.approved) {
        // Se recuerda la dirección para no volver a redactarla en cada vuelta.
        if (guard.reason?.startsWith(FUERA_DEL_ENFOQUE)) recordarFueraDelEnfoque(REPO_ROOT, raw.link);
        markYoutubeConsumed();
        quarantinedCount++;
        const qPath = sendToQuarantine(REPO_ROOT, slug, guard.reason || 'Rechazada', {
          raw,
          rewritten,
        });
        console.warn(`[Cuarentena] ${slug}: ${guard.reason} -> ${qPath}`);
        continue;
      }

      const categoryLabel = CATEGORY_LABELS[rewritten.category];
      const publishedLabel = formatDateEc(raw.publishedAt);
      const combinedSourceLabel = [...new Set(enrichment.sourceNames.map(nombreVisibleFuente))].join(' / ');

      // 4b. Freno de calidad previo a publicación (retiene en cuarentena sin borrar)
      const freno = evaluarFrenoCalidad({
        article: rewritten,
        sourceName: combinedSourceLabel,
        rawTitle: raw.title,
        rawSummary: raw.rawSummary,
      });
      if (!freno.aprobada) {
        markYoutubeConsumed();
        quarantinedCount++;
        const reason = freno.motivos.join(' | ');
        const qPath = sendToQuarantine(REPO_ROOT, `calidad-${slug}`, reason, {
          raw,
          rewritten,
          sourceName: combinedSourceLabel,
        });
        if (!args.dryRun) {
          anotarRetenida(REPO_ROOT, raw.link, cluster.allSourceNames.length, freno.motivos);
          volverAIntentar();
        }
        console.warn(`[Freno Calidad] Retenida ${slug}: ${reason} -> ${qPath}`);
        continue;
      }

      const policy = await enforcePipelinePublicationPolicy({
        repoRoot: REPO_ROOT,
        slug,
        title: rewritten.title,
        summary: rewritten.summary,
        sourceName: combinedSourceLabel,
        rawPayload: raw,
        rewrittenPayload: rewritten,
        dryRun: args.dryRun,
        publicadasEstaCorrida,
        hechoDuro: clusterDuro || esHechoDuro(rewritten.title, rewritten.summary),
        pase: clusterPase || tienePase({ title: rewritten.title, summary: rewritten.summary, zone: rewritten.zone, link: raw.link }),
        isBreakingOrCritical: Boolean(effectiveBreakingOverflow || clusterIsBreaking || forceViolenceVideo),
        useHourlyPacing: hourlyPacingEnabled,
      });
      if (!policy.allowed) {
        if (policy.reason === 'daily_limit_reached') {
          console.log(
            `[Ritmo diario] Límite diario (${policy.maxDaily}) alcanzado en esta corrida.`
          );
          break;
        }
        quarantinedCount++;
        volverAIntentar();
        continue;
      }

      if (args.dryRun) {
        const fbPreview = await publishToFacebookPage({
          imagePath: `apps/web/public/images/news/${slug}-fb.jpg`,
          caption: rewritten.fbCaption,
          articleUrl: `${siteUrl}/noticias/${slug}/`,
          tags: rewritten.tags,
          sourceName: combinedSourceLabel,
          dryRun: true,
        });

        console.log(`\n[DRY-RUN OK] ${slug}`);
        console.log(`  Titular: ${rewritten.title}`);
        console.log(`  Zona/Cat: ${rewritten.zone} · ${categoryLabel}`);
        console.log(`  Fuentes (${enrichment.sourceNames.length}): ${combinedSourceLabel}`);
        console.log(`  Claves: ${rewritten.keyPoints.join(' | ')}`);
        if (rewritten.videoScript) {
          console.log(`  Video hook: ${rewritten.videoScript.hook}`);
        }
        console.log(`  Payload FB:`, JSON.stringify(fbPreview.dryRunPayload, null, 2));
        publishedCount++;
        if (clusterPase) publicadasConPase++;
        continue;
      }

      // 5. Gate previo de viabilidad de despacho video + Ojos visuales + tarjetas Web/Móvil/FB
      const fbMaxRaw = process.env.FB_MAX_DAILY_POSTS?.trim();
      const fbMaxDaily =
        fbMaxRaw === '0' ? 0 : Math.max(1, Number.parseInt(fbMaxRaw || '8', 10) || 8);
      const fbOvfRaw = process.env.FB_BREAKING_OVERFLOW_MAX?.trim();
      const fbBreakingOverflowMax =
        fbOvfRaw === '0' ? 0 : Math.max(0, Number.parseInt(fbOvfRaw || '4', 10) || 4);
      const minFbGapMinutes = Math.max(
        15,
        Number.parseInt(process.env.FB_MIN_POST_GAP_MINUTES || '120', 10) || 120
      );
      const breakingMinGapMinutes = Math.max(
        10,
        Number.parseInt(process.env.FB_BREAKING_MIN_GAP_MINUTES || '30', 10) || 30
      );
      const rawViolenceGap = Number.parseInt(process.env.FB_VIOLENCE_MIN_GAP_MINUTES || '', 10);
      const violenceMinGapMinutes = Math.max(0, Number.isFinite(rawViolenceGap) ? rawViolenceGap : 5);
      const quietUntilHour = Math.max(
        0,
        Math.min(12, Number.parseInt(process.env.QUIET_UNTIL_HOUR || '6', 10) || 6)
      );
      const outboxSnapshot = loadOutbox(REPO_ROOT);
      const fbCapAllowsVideo =
        fbMaxDaily === 0 ||
        evaluateFacebookDailyCap({
          dispatchedToday: countRegularDispatchedFacebookTodayEc(outboxSnapshot),
          fbMaxDaily,
          breakingOverflowMax: fbBreakingOverflowMax,
          breakingOverflowEligible: effectiveBreakingOverflow,
          overflowDispatchedToday: countOverflowDispatchedFacebookTodayEc(outboxSnapshot),
          pase: clusterPase,
        }).allowed;
      const editorialTier = classifyEditorialPriorityTier({
        title: rewritten.title,
        categoryLabel,
        zone: rewritten.zone,
        isBreaking: clusterIsBreaking,
        breakingOverflowEligible: effectiveBreakingOverflow,
        videoOnly: forceViolenceVideo,
        priorityScore: clusterPriorityScore,
      });
      const reelEligibility = isAutoReelEligibleByPriority(editorialTier);
      console.log(
        `[PriorityTier] ${slug}: ${editorialTier} (reel=${reelEligibility.mode}, score=${clusterPriorityScore})`
      );
      // Un accidente o un incendio de aquí siempre lleva su video, aunque el ciclo no los pida: el tope diario de
      // Facebook los apagaba para todo y el incendio de Mollobamba salió solo con foto. En la web se ve igual.
      const videoDeHechoDuro =
        isAustroFinal &&
        !isOtherProvinceLocal &&
        (clusterPase || videosGeneratedThisRun < 2) &&
        esHechoDuro(rewritten.title, rewritten.summary);
      const videoCandidateRequested =
        (videoDeHechoDuro ||
          (args.withVideo && publishedCount === 0 && (args.forceFb || reelEligibility.eligible)) ||
          (forceViolenceVideo && videosGeneratedThisRun < 5) ||
          (args.withVideo && reelEligibility.mode === 'priority_immediate' && editorialTier === 'P0' && videosGeneratedThisRun < 3)) &&
        effectivePromoteToSocial;
      const videoFeasibility = evaluateVideoRenderFeasibility({
        title: rewritten.title,
        items: outboxSnapshot,
        fbMaxDaily,
        fbBreakingOverflowMax,
        minFbGapMinutes,
        breakingMinGapMinutes,
        violenceMinGapMinutes,
        quietUntilHour,
        isBreaking: clusterIsBreaking,
        breakingOverflowEligible: effectiveBreakingOverflow,
        videoOnly: forceViolenceVideo,
        strictViolenceCrime: forceViolenceVideo,
        priorityScore: clusterPriorityScore,
      });
      const shouldRenderVideo =
        videoCandidateRequested &&
        (args.forceFb || args.deferSocial || fbCapAllowsVideo) &&
        (args.forceFb || videoDeHechoDuro || videoFeasibility.feasible);
      if (videoCandidateRequested && (args.forceFb || args.deferSocial || fbCapAllowsVideo) && !shouldRenderVideo) {
        console.log(
          `[Video Pre-Gate] Omitiendo render MP4 de ${slug} (${videoFeasibility.reason}, espera~${videoFeasibility.estimatedWaitMinutes}m): se publicará como foto/carrusel para no desperdiciar render.`
        );
      }

      const willNeedMultiScene =
        process.env.FB_ENABLE_CAROUSEL === 'true' || shouldRenderVideo;
      const visuals = await resolveVisualsForArticle({
        slug,
        category: rewritten.category,
        zone: rewritten.zone,
        title: rewritten.title,
        summary: rewritten.summary,
        sourceName: combinedSourceLabel,
        tags: rewritten.tags,
        featuredPeople: rewritten.featuredPeople,
        officialImageUrl: enrichment.officialImageUrl,
        officialImageUrls: enrichment.officialImageUrls,
        visualQueries: rewritten.videoScript?.visualQueries,
        locationQuery: rewritten.locationQuery,
        datosDelLugar: { keyPoints: rewritten.keyPoints, factBox: rewritten.factBox },
        webPublicDir: WEB_PUBLIC_DIR,
        repoRoot: REPO_ROOT,
        dryRun: args.dryRun,
        needMultiSceneImages: willNeedMultiScene,
      });

      const media = await mediaGen.generateArticleMedia({
        slug,
        title: rewritten.title,
        summary: rewritten.summary,
        category: rewritten.category,
        categoryLabel,
        zone: rewritten.zone,
        sourceName: combinedSourceLabel,
        publishedLabel,
        sourcePhotoOverride: visuals.primaryPhotoPath,
        isTextPlateCover: visuals.primaryIsTextPlate,
        cardBackdropOverride: visuals.videoPrimaryPhotoPath,
        keyPoints: rewritten.keyPoints,
        factBox: rewritten.factBox,
        carouselOutDir: resolve(REPO_ROOT, 'apps/pipeline/out/tmp-carousel'),
      });

      const articleUrl = `${siteUrl}/noticias/${slug}/`;
      let fbPostId: string | undefined;
      let facebookVideoUrl: string | undefined;
      let videoPublishedSocial = false;
      let fbCooldownActive = false;
      let generatedVideoPath: string | undefined;
      let generatedVideoBrollRatio: number | undefined;

      if (!args.skipFb && !args.dryRun && !args.forceFb && !args.deferSocial) {
        const recentFb = await hasRecentFacebookPost(25);
        if (recentFb.recent) {
          fbCooldownActive = true;
          console.log(
            `[Facebook Cooldown] Ya existe una publicación hace ${recentFb.minutesAgo} min; omitiendo publicación FB para evitar ráfaga.`
          );
        }
      }

      // 6. Video broadcast 9:16 para la nota principal de la corrida o alertas críticas de violencia en el Austro (siempre Video/Reel)
      if (shouldRenderVideo) {
        const activeVideoScript = resolveVideoScriptForRun(rewritten);
        try {
          const videoRes = await generateNewsVideo({
            repoRoot: REPO_ROOT,
            webPublicDir: WEB_PUBLIC_DIR,
            slug,
            title: rewritten.title,
            hook: activeVideoScript.hook,
            coverTitle: activeVideoScript.coverTitle,
            closingQuestion: activeVideoScript.closingQuestion,
            narration: clipNarrationAtBoundary(
              activeVideoScript.narration,
              readLearnedMaxNarrationChars(REPO_ROOT, 560)
            ),
            visualQueries: activeVideoScript.visualQueries,
            keyPoints: rewritten.keyPoints,
            factBox: rewritten.factBox,
            categoryLabel,
            zone: rewritten.zone,
            badge: rewritten.badge,
            sourceName: combinedSourceLabel,
            primaryPhotoPath: visuals.videoPrimaryPhotoPath || media.webCoverAbsolutePath,
            secondaryPhotoPath: visuals.secondaryPhotoPath,
            tertiaryPhotoPath: visuals.tertiaryPhotoPath,
            extraPhotoPaths: visuals.extraPhotoPaths,
            ...(typeof visuals.mapLat === 'number' && typeof visuals.mapLon === 'number'
              ? { mapLat: visuals.mapLat, mapLon: visuals.mapLon }
              : {}),
            ...(visuals.mapImageRelativePath
              ? { mapImagePath: resolve(WEB_PUBLIC_DIR, visuals.mapImageRelativePath.replace(/^\/+/, '')), mapAttribution: visuals.mapAttribution }
              : {}),
            featuredPerson: visuals.featuredPerson,
            locationLabel: visuals.locationLabel,
            allowThematicBroll: visuals.allowThematicBroll,
            safeIncidentMode: isSafeIncidentMapOnlyStory(
              rewritten.title,
              rewritten.category,
              rewritten.summary
            ),
            primaryIsTextPlate: visuals.primaryIsTextPlate,
            fotosOficiales: enrichment.officialImageUrls,
          });
          generatedVideoPath = videoRes.videoAbsolutePath;
          generatedVideoBrollRatio = videoRes.brollRealRatio;
          videosGeneratedThisRun++;
          console.log(`[Video] Generado MP4 (${videoRes.durationSeconds}s): ${videoRes.videoAbsolutePath}`);

          if (!args.skipFb && !args.deferSocial && !fbCooldownActive && effectivePromoteToSocial) {
            const fbVid = await publishVideoToFacebookPage({
              videoPath: videoRes.videoAbsolutePath,
              title: rewritten.title,
              description: rewritten.fbCaption,
              articleUrl,
              tags: rewritten.tags,
              category: categoryLabel,
              zone: rewritten.zone,
              sourceName: combinedSourceLabel,
              dryRun: false,
            });
            fbPostId = fbVid.videoId;
            facebookVideoUrl = fbVid.videoUrl;
            videoPublishedSocial = fbVid.published;
            if (fbVid.published) {
              console.log(`[Facebook Video] Publicado ${fbVid.videoUrl || fbVid.hostedAssetUrl}`);
            } else {
              console.log('[Facebook Video] Sin ZAPIER_VIDEO_WEBHOOK_URL ni FB_PAGE_TOKEN; video guardado en local.');
            }
          }
        } catch (videoErr) {
          console.error(`[Video] Error generando MP4 (${slug}):`, (videoErr as Error).message);
        }
      }

      let audioUrl: string | undefined;
      if (!args.dryRun) {
        try {
          const fullAudioBody = [
            ...rewritten.bodyParagraphs,
            ...(rewritten.sections || []).flatMap((sec) => [sec.heading, ...sec.paragraphs]),
            rewritten.citizenImpact || '',
          ]
            .map((part) => String(part || '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim())
            .filter(Boolean)
            .join(' ');
          const audioRes = await generateArticleAudioMp3({
            repoRoot: REPO_ROOT,
            webPublicDir: WEB_PUBLIC_DIR,
            slug,
            title: rewritten.title,
            summary: rewritten.summary,
            bodyText: fullAudioBody,
            categoryLabel,
            badge: rewritten.badge,
            safeIncidentMode: isSafeIncidentMapOnlyStory(rewritten.title, rewritten.summary),
          });
          audioUrl = audioRes.audioRelativePath;
          console.log(`[Audio] Generado MP3 (${audioRes.voiceUsed}): ${audioUrl}`);
        } catch (err) {
          console.warn('[Audio] Omitido:', (err as Error).message);
        }
      }

      // 7. Offload de imágenes/MP3 a Cloudflare R2 (si está configurado) y publicación estática en apps/web/src/content/news/
      const offloadedMedia = await offloadArticleMediaToR2({
        repoRoot: REPO_ROOT,
        webPublicDir: WEB_PUBLIC_DIR,
        webCoverRelativePath: media.webCoverRelativePath,
        webCoverSmRelativePath: media.webCoverSmRelativePath,
        fbCardRelativePath: media.fbCardRelativePath,
        storyCardRelativePath: media.storyCardRelativePath,
        webCoverAbsolutePath: media.webCoverAbsolutePath,
        webCoverSmAbsolutePath: media.webCoverSmAbsolutePath,
        fbCardAbsolutePath: media.fbCardAbsolutePath,
        storyCardAbsolutePath: media.storyCardAbsolutePath,
        mapImageRelativePath: visuals.mapImageRelativePath,
        audioUrl,
        videoAbsolutePath: generatedVideoPath,
        dryRun: args.dryRun,
      });

      const frontmatter: ArticleFrontmatter = {
        id: hashUrl(raw.link),
        slug,
        title: rewritten.title,
        summary: rewritten.summary,
        keyPoints: rewritten.keyPoints,
        factBox: rewritten.factBox,
        citizenImpact: rewritten.citizenImpact,
        locationLabel: visuals.locationLabel,
        ...(typeof visuals.mapLat === 'number' && typeof visuals.mapLon === 'number'
          ? { mapLat: visuals.mapLat, mapLon: visuals.mapLon }
          : {}),
        mapImage: offloadedMedia.mapImage,
        additionalSources: enrichment.additionalSources.length
          ? enrichment.additionalSources
          : undefined,
        category: rewritten.category,
        zone: rewritten.zone,
        badge: rewritten.badge,
        publishedAt: raw.publishedAt,
        author: 'Redacción Cholofino',
        sourceName: combinedSourceLabel,
        sourceUrl: raw.link,
        sourceType: raw.sourceType,
        coverImage: offloadedMedia.coverImage,
        coverImageSm: offloadedMedia.coverImageSm,
        fbCardImage: offloadedMedia.fbCardImage,
        storyCardImage: offloadedMedia.storyCardImage,
        imageCredit: visuals.imageCredit,
        facebookVideoUrl,
        nativeVideoUrl: offloadedMedia.nativeVideoUrl,
        videoPublished: videoPublishedSocial ? true : undefined,
        audioUrl: offloadedMedia.audioUrl,
        ...(youtubeIdFromLink(raw.link) ? { youtubeVideoId: youtubeIdFromLink(raw.link) } : {}),
        tags: rewritten.tags,
        featured: publishedCount === 0,
        readingMinutes: 2,
      };

      const mdPath = writeArticleMarkdown({
        repoRoot: REPO_ROOT,
        frontmatter,
        paragraphs: rewritten.bodyParagraphs,
        sections: rewritten.sections,
        siteUrl,
      });

      const firstPublishedAtIso = new Date().toISOString();
      store.recordPublished({
        urlHash: hashUrl(raw.link),
        sourceUrl: raw.link,
        slug,
        normalizedTitle: rewritten.title,
        publishedAt: raw.publishedAt,
        firstPublishedAt: firstPublishedAtIso,
        summary: rewritten.summary,
        fbPostId,
      });
      if (!args.dryRun) store.save();

      if (process.env.DEFER_SEO_PING !== 'true') {
        await pingIndexNow(siteUrl, [articleUrl, `${siteUrl.replace(/\/$/, '')}/`]);
      }

      const enableCarousel = process.env.FB_ENABLE_CAROUSEL === 'true';
      // 8. Publicación diferida vía Outbox (espera HTTP 200 en Vercel) o publicación inmediata
      if (!effectivePromoteToSocial) {
        const webOnlyReason = isOtherProvinceLocal
          ? 'otra-provincia'
          : !socialFreshness.eligible
            ? `${socialFreshness.reason} (${socialFreshness.ageHours.toFixed(1)}h)`
            : `score=${clusterPriorityScore} < ${minSocialPriority}`;
        console.log(
          `[Web-Only] Nota (${webOnlyReason}) publicada solo en Web para proteger cupo FB.`
        );
      } else if (!args.skipFb && args.deferSocial && !args.dryRun) {
        if (forceViolenceVideo && !generatedVideoPath) {
          console.warn(
            `[Video-Only Guard] Bloqueado fallback a foto en FB para suceso violento (${slug}) porque no se generó MP4.`
          );
        } else {
          const storyImageUrl = offloadedMedia.storyCardImage.startsWith('http')
            ? offloadedMedia.storyCardImage
            : `${siteUrl.replace(/\/$/, '')}${offloadedMedia.storyCardImage}`;
          const outboxMode = generatedVideoPath
            ? 'video'
            : enableCarousel && media.carouselAbsolutePaths && media.carouselAbsolutePaths.length >= 2
              ? 'carousel'
              : 'photo';
          const queued = enqueueOutboxItem(REPO_ROOT, {
            slug,
            articleUrl,
            sourceUrl: raw.link,
            mode: outboxMode,
            title: rewritten.title,
            caption: rewritten.fbCaption,
            tags: rewritten.tags,
            categoryLabel,
            zone: rewritten.zone,
            sourceName: combinedSourceLabel,
            priorityScore: clusterPriorityScore,
            isBreaking: clusterIsBreaking,
            ...(effectiveBreakingOverflow ? { breakingOverflowEligible: true } : {}),
            ...(forceViolenceVideo ? { videoOnly: true } : {}),
            ...(generatedVideoPath ? { videoPath: generatedVideoPath } : {}),
            ...(typeof generatedVideoBrollRatio === 'number' ? { brollRealRatio: generatedVideoBrollRatio } : {}),
            ...(offloadedMedia.nativeVideoUrl ? { nativeVideoUrl: offloadedMedia.nativeVideoUrl } : {}),
            ...(enableCarousel && media.carouselAbsolutePaths
              ? { carouselPaths: media.carouselAbsolutePaths }
              : {}),
            fbCardPath: offloadedMedia.fbCardLocalPath,
            storyCardPath: offloadedMedia.storyCardLocalPath,
            storyImageUrl,
          });
          if (queued.slug === slug) {
            console.log(
              `[Outbox] Encolado ${slug} (${outboxMode}, score=${clusterPriorityScore}, breaking=${clusterIsBreaking}) para publicar en FB solo tras HTTP 200 en producción.`
            );
          } else {
            console.log(
              `[Outbox] Omitido encolado duplicado para ${slug} (ya cubierto por ${queued.slug}).`
            );
          }
        }
      } else if (!args.skipFb && !videoPublishedSocial && !fbCooldownActive && !forceViolenceVideo) {
        try {
          const fbRes =
            enableCarousel && media.carouselAbsolutePaths && media.carouselAbsolutePaths.length >= 2
              ? await publishCarouselToFacebookPage({
                  imagePaths: media.carouselAbsolutePaths,
                  caption: rewritten.fbCaption,
                  articleUrl,
                  tags: rewritten.tags,
                  category: categoryLabel,
                  zone: rewritten.zone,
                  sourceName: combinedSourceLabel,
                  dryRun: false,
                })
              : await publishToFacebookPage({
                  imagePath: offloadedMedia.fbCardLocalPath,
                  caption: rewritten.fbCaption,
                  articleUrl,
                  tags: rewritten.tags,
                  category: categoryLabel,
                  zone: rewritten.zone,
                  sourceName: combinedSourceLabel,
                  dryRun: false,
                });
          fbPostId = fbRes.postId;
          if (fbRes.published) {
            frontmatter.fbPublished = true;
            if (fbRes.postId) {
              frontmatter.fbPostId = fbRes.postId;
            }
            writeArticleMarkdown({
              repoRoot: REPO_ROOT,
              frontmatter,
              paragraphs: rewritten.bodyParagraphs,
              sections: rewritten.sections,
              siteUrl,
            });
            if (fbRes.postId) {
              store.recordPublished({
                urlHash: hashUrl(raw.link),
                sourceUrl: raw.link,
                slug,
                normalizedTitle: rewritten.title,
                publishedAt: raw.publishedAt,
                firstPublishedAt: firstPublishedAtIso,
                summary: rewritten.summary,
                fbPostId: fbRes.postId,
              });
              if (!args.dryRun) store.save();
            }
            console.log(`[Facebook] Publicado post ${fbRes.postId} (comentario ${fbRes.commentId ?? 'N/A'})`);
          } else {
            console.log('[Facebook] Sin FB_PAGE_TOKEN; la nota queda en respaldo automático Nivel 2 (/rss-fallback.xml -> Zapier).');
          }
        } catch (err) {
          console.warn(
            `[Facebook] Nivel 1 (Meta Graph API) falló (${(err as Error).message}); la nota queda en respaldo automático Nivel 2 (/rss-fallback.xml -> Zapier).`
          );
        }
      }

      if (!args.skipFb && !args.deferSocial && !fbCooldownActive && effectivePromoteToSocial) {
        try {
          const envDelayRaw = process.env.STORY_DELAY_SECONDS;
          const baseStoryDelay =
            envDelayRaw !== undefined
              ? Math.max(0, Number.parseInt(envDelayRaw, 10) || 0)
              : process.env.DEFER_SEO_PING === 'true'
                ? 360 + Math.floor(Math.random() * 181)
                : 0;
          if (baseStoryDelay > 0) {
            console.log(
              `[Facebook Story] Esperando ${baseStoryDelay}s (escalonamiento anti-ráfaga) antes de publicar Historia 9:16...`
            );
            await new Promise((r) => setTimeout(r, baseStoryDelay * 1000));
          }
          const storyImageUrl = offloadedMedia.storyCardImage.startsWith('http')
            ? offloadedMedia.storyCardImage
            : `${siteUrl.replace(/\/$/, '')}${offloadedMedia.storyCardImage}`;
          const storyRes = await publishPhotoStoryToFacebookPage({
            imagePath: offloadedMedia.storyCardLocalPath,
            storyImageUrl,
            title: rewritten.title,
            articleUrl,
            dryRun: false,
          });
          if (storyRes.published) {
            console.log(`[Facebook Story] Historia 9:16 publicada (${storyRes.storyId})`);
          }
        } catch (err) {
          console.warn('[Facebook Story] Omitida:', (err as Error).message);
        }
      }

      if (!args.deferSocial) {
        try {
          const tgRes = await publishToTelegramChannel({
            title: rewritten.title,
            summary: rewritten.summary,
            keyPoints: rewritten.keyPoints,
            zone: rewritten.zone,
            categoryLabel,
            articleUrl,
            imagePath: offloadedMedia.fbCardLocalPath,
            dryRun: args.dryRun,
          });
          if (tgRes.published) {
            console.log(`[Telegram Canal] Publicado mensaje ${tgRes.messageId}`);
          }
        } catch (err) {
          console.warn('[Telegram Canal] Omitido:', (err as Error).message);
        }
      }

      console.log(`[Web] Publicada nota: ${mdPath}`);
      markYoutubeConsumed();
      if (raw.sourceId === APPROVED_DOSSIER_SOURCE_ID) publishedDossierLinks.add(raw.link);
      publishedCount++;
      if (clusterPase) publicadasConPase++;
      publicadasEstaCorrida.push({
        firstPublishedAt: new Date().toISOString(),
        normalizedTitle: rewritten.title,
        summary: rewritten.summary,
      });
      if (!isLocalAzuay) nationalPublishedCount++;
    } catch (err) {
      console.error(`[Error procesando "${raw.title}"]:`, (err as Error).message);
      // Con el nombre del campo se sabe qué falló sin entrar al servidor.
      const campos = ((err as { issues?: Array<{ path?: unknown[] }> }).issues || []).map((i) => (i.path || []).join('.')).filter(Boolean);
      // Si fallaron todos los proveedores no cuenta como intento: no es culpa de la nota.
      if (clusterPase && !args.dryRun && !/proveedores IA fallaron/.test((err as Error).message)) {
        anotarRetenida(REPO_ROOT, raw.link, cluster.allSourceNames.length, [(err as Error).name]);
      }
      volverAIntentar();
      ultimoMotivo = `Error al redactar (${(err as Error).name}${campos.length > 0 ? `: ${[...new Set(campos)].slice(0, 4).join(', ')}` : ''})`;
    }
  }

  if (!args.dryRun) {
    cerrarPaso();
    saveEditorialQueue(REPO_ROOT, deferredQueue, 12, Date.now(), 14, pasos);
    if (quedanConPase) {
      mkdirSync(resolve(REPO_ROOT, 'apps/pipeline/out'), { recursive: true });
      writeFileSync(resolve(REPO_ROOT, 'apps/pipeline/out/wake-urgent'), new Date().toISOString(), 'utf-8');
    }
    // Lo diferido por tope ya vive en la cola editorial; lo decidido (publicado, dup, filtrado) sale del inbox.
    consumeYoutubeInbox(REPO_ROOT, consumedYoutubeLinks);
    consumeLocalEditorialTips(REPO_ROOT, consumedYoutubeLinks);
    if (publishedDossierLinks.size > 0) {
      await markApprovedDossiersPublished(publishedDossierLinks);
    }
    if (publishedCount > 0 || updatedCount > 0 || skippedDupCount > 0) {
      store.save();
      if (process.env.DEFER_SEO_PING !== 'true') {
        await pingWebSubHub(siteUrl);
      }
    }
  }

  store.logRun({
    dryRun: args.dryRun,
    provider: llm.name,
    rawCount: rawPool.length,
    publishedCount,
    quarantinedCount,
    skippedDupCount,
  });

  console.log(
    `\nResumen: publicadas=${publishedCount}, actualizadas=${updatedCount}, duplicadas=${skippedDupCount}, cuarentena=${quarantinedCount}`
  );
}

function youtubeIdFromLink(link: string): string | undefined {
  const m = link.match(/(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  return m?.[1];
}

const isDirectEntry =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  respetarTurnoDelRespaldo('Noticias');
  main().catch((err) => {
    console.error('Fallo fatal del pipeline:', err);
    process.exit(1);
  });
}
