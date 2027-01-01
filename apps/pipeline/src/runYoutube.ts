import { REGLAS_DINERO_PUBLICO, hablaDeDineroPublico } from './editorial/dineroPublico.js';
import { REGLAS_REDACCION, bloqueAntecedentes, buscarAntecedentes, pulirNota } from './editorial/redaccion.js';
import { enriquecerAntecedentesConObservatorio } from './editorial/civicContextBridge.js';
import dotenv from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function isGenericYoutubeLivestreamWrapper(title: string, summary = ''): boolean {
  const norm = `${title} ${summary}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^cuenca:\s*resumen\s+de\s+la\s+jornada\s+informativa/.test(norm)) {
    return true;
  }
  return (
    /(resumen\s+de\s+la\s+jornada\s+informativa|emision\s+informativa\s+de\s+la\s+fecha)/.test(
      norm
    ) &&
    /(acontecimientos\s+mas\s+relevantes|resumen\s+de\s+noticias\s+locales|actualidad\s+del\s+austro)/.test(
      norm
    )
  );
}
import { z } from 'zod';
import {
  CATEGORY_LABELS,
  formatDateEc,
  slugify,
  type ArticleFrontmatter,
} from '@cholofino/shared';
import { createLLMProvider } from './ai/provider.js';
import { RewrittenArticleSchema } from './ai/paraphraser.js';
import { diaEnEcuador, evaluateFreshnessIso } from './ingest/freshnessGuard.js';
import { evaluateEditorialGuard, isCuencaAzuayOrHighImpact } from './ai/guard.js';
import { enforcePipelinePublicationPolicy } from './editorial/gate.js';
import { searchOpenNewsEcuador } from './ingest/googleNewsRadar.js';
import {
  fetchRecentYoutubeVideos,
  fetchYoutubeTranscript,
  YOUTUBE_CHANNELS,
  type YoutubeVideoEntry,
} from './ingest/youtubeRadar.js';
import { EditorialCardGenerator } from './media/cardGenerator.js';
import { uploadVideoToR2IfConfigured } from './media/r2Storage.js';
import { isSafeIncidentMapOnlyStory, resolveVisualsForArticle } from './media/visualResolver.js';
import { generateNewsVideo } from './media/videoGenerator.js';
import { pingIndexNow, writeArticleMarkdown } from './publish/webPublisher.js';
import { enqueueOutboxItem } from './publish/outbox.js';
import { publishToFacebookPage, publishVideoToFacebookPage } from './publish/fbPublisher.js';
import { hashUrl, StateStore } from './store/stateStore.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

const YoutubeArticleSchema = RewrittenArticleSchema.extend({
  videoChapters: z
    .array(
      z.object({
        time: z.string().min(3).max(12),
        seconds: z.number().int().min(0),
        label: z.string().min(4).max(120),
      })
    )
    .max(6)
    .optional(),
});

function parseArgs(argv: string[]) {
  return {
    channel: argv.find((a) => a.startsWith('--channel='))?.split('=')[1],
    videoId: argv.find((a) => a.startsWith('--video-id='))?.split('=')[1],
    dryRun: argv.includes('--dry-run') || process.env.npm_config_dry_run === 'true',
    withVideo: argv.includes('--with-video') || process.env.npm_config_with_video === 'true',
    skipFb: argv.includes('--skip-fb') || process.env.npm_config_skip_fb === 'true',
    deferSocial: argv.includes('--defer-social') || process.env.DEFER_SOCIAL_PUBLISH === 'true',
    provider: argv.find((a) => a.startsWith('--provider='))?.split('=')[1],
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const siteUrl = (process.env.SITE_URL || 'https://cholofino.com').replace(
    /\/$/,
    ''
  );

  console.log('=== Radar YouTube Cholofino (RSS + Transcript + Cruce Web) ===');
  let target: YoutubeVideoEntry | undefined;

  if (args.videoId && /^[a-zA-Z0-9_-]{11}$/.test(args.videoId)) {
    const ch = YOUTUBE_CHANNELS[0];
    target = {
      videoId: args.videoId,
      title: `Cobertura audiovisual Ecuador (${args.videoId})`,
      description: '',
      link: `https://www.youtube.com/watch?v=${args.videoId}`,
      publishedAt: new Date().toISOString(),
      channelId: ch.id,
      channelName: 'YouTube Oficial',
      sourceType: 'verified-media',
      defaultCategory: 'actualidad',
      defaultZone: 'Cuenca',
    };
  } else {
    const videos = await fetchRecentYoutubeVideos(args.channel);
    const store = new StateStore(REPO_ROOT);
    for (const v of videos) {
      if (store.isDuplicate(v.link, v.title).duplicate || !evaluateFreshnessIso(v.publishedAt).fresh) continue;
      const tr = fetchYoutubeTranscript(v.videoId);
      if (!tr.ok || tr.count < 4) continue;
      const geoCheck = isCuencaAzuayOrHighImpact({
        title: v.title,
        rawSummary: `${v.description} ${tr.fullText.slice(0, 800)}`,
        defaultZone: v.channelId === 'tio-drezz' ? 'Ecuador' : v.defaultZone,
        sourceType: v.sourceType,
        link: v.link,
      });
      if (!geoCheck.accepted) {
        console.log(`[Radar YouTube] Omitido por filtro Cuenca/Ecuador (${geoCheck.reason}): ${v.title}`);
        continue;
      }
      target = v;
      break;
    }
  }

  if (!target) {
    console.log('No se encontraron videos recientes en los canales monitoreados.');
    return;
  }

  console.log(`Video seleccionado: [${target.channelName}] ${target.title} (${target.videoId})`);
  const transcript = fetchYoutubeTranscript(target.videoId);
  console.log(`Transcript extraído: ok=${transcript.ok}, segmentos=${transcript.count}`);

  // Cruzar con buscadores abiertos para corregir errores fonéticos de subtítulos automáticos
  const cleanTokens = target.title
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4)
    .slice(0, 5)
    .join(' ');
  const crossHits = await searchOpenNewsEcuador(`${cleanTokens} Ecuador`, 4);
  const crossBlock = crossHits.length
    ? crossHits
        .map((h) => `- ${h.sourceName}: ${h.title}${h.snippet ? ` — ${h.snippet}` : ''}`)
        .join('\n')
    : 'Sin coincidencias externas adicionales; apóyate estrictamente en título y descripción oficial.';

  const llm = createLLMProvider(args.provider);
  const systemPrompt = `Eres editor jefe de Cholofino Noticias (Cuenca y Ecuador).
Recibirás título, descripción, subtítulos automáticos [MM:SS] de un video de YouTube y titulares escritos en medios ecuatorianos para corregir ortografía exacta de nombres, lugares y cifras.

${REGLAS_REDACCION}

REGLAS ESTRICTAS:
- NUNCA copies subtítulos rotos ni inventes datos que no consten en título, descripción o cruce escrito.
- Responde ÚNICAMENTE con un JSON válido con esta ESTRUCTURA EXACTA:
{
  "title": "Titular informativo claro (15-110 chars)",
  "summary": "Bajada periodística de 1-2 frases (50-220 chars)",
  "keyPoints": ["Dato clave 1", "Dato clave 2", "Dato clave 3"],
  "bodyParagraphs": ["Párrafo entrada...", "Párrafo 2...", "Párrafo 3...", "Párrafo 4..."],
  "sections": [
    { "heading": "<el dato más útil de esta sección, en 4 a 9 palabras>", "paragraphs": ["...", "..."] },
    { "heading": "<otro dato propio de esta noticia>", "paragraphs": ["..."] }
  ],
  "factBox": [
    { "label": "Medio / Canal", "value": "..." },
    { "label": "Alcance", "value": "..." },
    { "label": "Tema central", "value": "..." }
  ],
  "citizenImpact": "(opcional) Qué hacer o saber, solo con datos del video. Si no hay nada concreto, omite el campo",
  "category": "actualidad",
  "zone": "Cuenca | Azuay | Cañar | Quito | Guayaquil | Ecuador",
  "badge": "Audiovisual",
  "tags": ["ecuador", "noticias"],
  "fbCaption": "Resumen breve para Facebook con 2 o 3 emojis contextuales acordes al hecho (sin URLs ni hashtags)",
  "videoScript": {
    "hook": "Frase de gancho informativa sin emojis",
    "narration": "Guion breve SIN emojis cerrando con: Para más noticias, visita nuestra página web cholofino.com.",
    "visualQueries": ["ecuador news", "quito street"]
  },
  "videoChapters": [
    { "time": "00:15", "seconds": 15, "label": "Tema inicial del bloque" },
    { "time": "01:40", "seconds": 100, "label": "Segundo punto destacado" }
  ]
}
NOTA: "category" SOLO puede ser uno de: "actualidad", "politica", "negocios", "deportes", "cultura". "zone" SOLO puede ser: "Cuenca", "Azuay", "Quito", "Guayaquil", "Ecuador".`;

  const userPrompt = `CANAL: ${target.channelName}
ZONA SUGERIDA: ${target.defaultZone}
TÍTULO OFICIAL DEL VIDEO: ${target.title}
DESCRIPCIÓN OFICIAL:
${target.description || 'No disponible'}

CRUCE DE VERIFICACIÓN ESCRITA (Bing + Google News):
${crossBlock}

TRANSCRIPT CON MINUTOS:
${transcript.fullText || 'Sin subtítulos disponibles.'}
${bloqueAntecedentes(enriquecerAntecedentesConObservatorio(REPO_ROOT, { title: target.title, summary: target.description }, buscarAntecedentes(REPO_ROOT, { title: target.title, summary: target.description })))}
${hablaDeDineroPublico(`${target.title} ${target.description} ${transcript.fullText ?? ''}`) ? REGLAS_DINERO_PUBLICO : ''}

Redacta el JSON completo incluyendo "videoChapters".`;

  const rawJson = await llm.generateJson([
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ]);

  const parsed = pulirNota(YoutubeArticleSchema.parse(JSON.parse(rawJson)));
  if (isGenericYoutubeLivestreamWrapper(parsed.title, parsed.summary)) {
    throw new Error(
      `Nota de YouTube rechazada por título o resumen genérico de transmisión: ${parsed.title}`
    );
  }
  const rawCompat = {
    sourceId: target.channelId,
    sourceName: target.channelName,
    sourceType: target.sourceType,
    defaultCategory: target.defaultCategory,
    defaultZone: target.defaultZone,
    title: target.title,
    link: target.link,
    publishedAt: target.publishedAt,
    rawSummary: target.description || target.title,
    publisherLabel: target.channelName,
  };

  const guard = evaluateEditorialGuard(rawCompat, parsed);
  if (!guard.approved) {
    throw new Error(`Nota de YouTube rechazada por compuerta editorial: ${guard.reason}`);
  }

  const slug = `${diaEnEcuador(target.publishedAt)}-${slugify(parsed.title)}`.slice(0, 95);

  const policy = await enforcePipelinePublicationPolicy({
    repoRoot: REPO_ROOT,
    slug,
    title: parsed.title,
    summary: parsed.summary,
    sourceName: target.channelName,
    rawPayload: rawCompat,
    rewrittenPayload: parsed,
    dryRun: args.dryRun,
  });
  if (!policy.allowed && !args.dryRun) {
    console.warn(`[YouTube] Bloqueado por política editorial (${policy.reason}): ${slug}`);
    return;
  }

  if (args.dryRun) {
    console.log(`\n[DRY-RUN YOUTUBE OK] ${slug}`);
    console.log(`  Titular: ${parsed.title}`);
    console.log(`  Capítulos: ${JSON.stringify(parsed.videoChapters || [])}`);
    console.log(`  FactBox: ${JSON.stringify(parsed.factBox || [])}`);
    console.log(`  Cruce externo (${crossHits.length}): ${crossHits.map((c) => c.sourceName).join(', ')}`);
    return;
  }

  const visuals = await resolveVisualsForArticle({
    slug,
    category: parsed.category,
    zone: parsed.zone,
    title: parsed.title,
    summary: parsed.summary,
    sourceName: target.channelName,
    tags: parsed.tags,
    visualQueries: parsed.videoScript?.visualQueries,
    locationQuery: parsed.locationQuery,
    webPublicDir: WEB_PUBLIC_DIR,
    repoRoot: REPO_ROOT,
  });

  const mediaGen = new EditorialCardGenerator(WEB_PUBLIC_DIR);
  const media = await mediaGen.generateArticleMedia({
    slug,
    title: parsed.title,
    summary: parsed.summary,
    category: parsed.category,
    categoryLabel: CATEGORY_LABELS[parsed.category],
    zone: parsed.zone,
    sourceName: target.channelName,
    publishedLabel: formatDateEc(target.publishedAt),
    sourcePhotoOverride: visuals.primaryPhotoPath,
    isTextPlateCover: visuals.primaryIsTextPlate,
    cardBackdropOverride: visuals.videoPrimaryPhotoPath,
    keyPoints: parsed.keyPoints,
    factBox: parsed.factBox,
    carouselOutDir: resolve(REPO_ROOT, 'apps/pipeline/out/tmp-carousel'),
  });

  const articleUrl = `${siteUrl}/noticias/${slug}/`;
  let fbPostId: string | undefined;
  let fbVideoUrl: string | undefined;
  let generatedVideoPath: string | undefined;

  if (args.withVideo && parsed.videoScript) {
    const vid = await generateNewsVideo({
      repoRoot: REPO_ROOT,
      webPublicDir: WEB_PUBLIC_DIR,
      slug,
      title: parsed.title,
      hook: parsed.videoScript.hook,
      coverTitle: parsed.videoScript.coverTitle,
      closingQuestion: parsed.videoScript.closingQuestion,
      narration: parsed.videoScript.narration,
      visualQueries: parsed.videoScript.visualQueries,
      keyPoints: parsed.keyPoints,
      factBox: parsed.factBox,
      categoryLabel: CATEGORY_LABELS[parsed.category],
      zone: parsed.zone,
      badge: parsed.badge,
      sourceName: target.channelName,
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
      safeIncidentMode: isSafeIncidentMapOnlyStory(parsed.title, parsed.category, parsed.summary),
      primaryIsTextPlate: visuals.primaryIsTextPlate,
    });
    generatedVideoPath = vid.videoAbsolutePath;
    if (!args.skipFb && !args.deferSocial) {
      const fbVid = await publishVideoToFacebookPage({
        videoPath: vid.videoAbsolutePath,
        title: parsed.title,
        description: parsed.fbCaption,
        articleUrl,
        tags: parsed.tags,
        category: CATEGORY_LABELS[parsed.category],
        zone: parsed.zone,
        sourceName: target.channelName,
        dryRun: false,
      });
      fbPostId = fbVid.videoId;
      fbVideoUrl = fbVid.videoUrl;
    }
  } else if (!args.skipFb && !args.deferSocial) {
    const fbRes = await publishToFacebookPage({
      imagePath: media.fbCardAbsolutePath,
      caption: parsed.fbCaption,
      articleUrl,
      tags: parsed.tags,
      category: CATEGORY_LABELS[parsed.category],
      zone: parsed.zone,
      sourceName: target.channelName,
      dryRun: false,
    });
    fbPostId = fbRes.postId;
  }

  if (!args.skipFb && args.deferSocial) {
    const enableCarousel = process.env.FB_ENABLE_CAROUSEL === 'true';
    enqueueOutboxItem(REPO_ROOT, {
      slug,
      articleUrl,
      sourceUrl: target.link,
      mode: generatedVideoPath
        ? 'video'
        : enableCarousel && media.carouselAbsolutePaths?.length
          ? 'carousel'
          : 'photo',
      title: parsed.title,
      caption: parsed.fbCaption,
      tags: parsed.tags,
      categoryLabel: CATEGORY_LABELS[parsed.category],
      zone: parsed.zone,
      sourceName: target.channelName,
      ...(generatedVideoPath ? { videoPath: generatedVideoPath } : {}),
      ...(enableCarousel && media.carouselAbsolutePaths
        ? { carouselPaths: media.carouselAbsolutePaths }
        : {}),
      fbCardPath: media.fbCardAbsolutePath,
      storyCardPath: media.storyCardAbsolutePath,
      storyImageUrl: `${siteUrl}${media.storyCardRelativePath}`,
    });
    console.log(`[Outbox] Nota YouTube ${slug} encolada para publicar en FB tras HTTP 200.`);
  }

  const additionalSources = crossHits
    .filter((h) => !h.sourceName.toLowerCase().includes(target.channelName.toLowerCase()))
    .slice(0, 3)
    .map((h) => ({ name: h.sourceName, url: h.link }));

  const nativeVideoUrl = await uploadVideoToR2IfConfigured(generatedVideoPath);

  const frontmatter: ArticleFrontmatter = {
    id: hashUrl(target.link),
    slug,
    title: parsed.title,
    summary: parsed.summary,
    keyPoints: parsed.keyPoints,
    factBox: parsed.factBox,
    citizenImpact: parsed.citizenImpact,
    locationLabel: visuals.locationLabel,
    ...(typeof visuals.mapLat === 'number' && typeof visuals.mapLon === 'number'
      ? { mapLat: visuals.mapLat, mapLon: visuals.mapLon }
      : {}),
    mapImage: visuals.mapImageRelativePath,
    youtubeVideoId: target.videoId,
    videoChapters: parsed.videoChapters,
    additionalSources: additionalSources.length ? additionalSources : undefined,
    category: parsed.category,
    zone: parsed.zone,
    badge: parsed.badge,
    publishedAt: target.publishedAt,
    author: 'Redacción Cholofino',
    sourceName: target.channelName,
    sourceUrl: target.link,
    sourceType: target.sourceType,
    coverImage: media.webCoverRelativePath,
    coverImageSm: media.webCoverSmRelativePath,
    fbCardImage: media.fbCardRelativePath,
    imageCredit: visuals.imageCredit,
    facebookVideoUrl: fbVideoUrl,
    ...(nativeVideoUrl ? { nativeVideoUrl } : {}),
    tags: parsed.tags,
    featured: false,
    readingMinutes: 2,
  };

  const mdPath = writeArticleMarkdown({
    repoRoot: REPO_ROOT,
    frontmatter,
    paragraphs: parsed.bodyParagraphs,
    sections: parsed.sections,
    siteUrl,
  });

  const store = new StateStore(REPO_ROOT);
  store.recordPublished({
    urlHash: hashUrl(target.link),
    sourceUrl: target.link,
    slug,
    normalizedTitle: parsed.title,
    publishedAt: target.publishedAt,
    fbPostId,
  });
  store.save();

  if (!args.deferSocial) {
    await pingIndexNow(siteUrl, articleUrl);
  }
  console.log(`✅ Nota audiovisual YouTube publicada: ${mdPath}`);
}

const isMainEntry =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMainEntry) {
  main().catch((err) => {
    console.error('Error en radar YouTube:', err);
    process.exit(1);
  });
}
