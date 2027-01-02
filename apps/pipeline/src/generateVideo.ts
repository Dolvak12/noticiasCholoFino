import { createHash } from 'node:crypto';
import dotenv from 'dotenv';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { ArticleFrontmatterSchema, CATEGORY_LABELS } from '@cholofino/shared';
import { isSafeIncidentMapOnlyStory, resolveVisualsForArticle } from './media/visualResolver.js';
import { generateNewsVideo } from './media/videoGenerator.js';
import {
  clipNarrationAtBoundary,
  readLearnedMaxNarrationChars,
} from './media/videoLearningSummary.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();
const NEWS_DIR = resolve(REPO_ROOT, 'apps/web/src/content/news');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

function parseArgs(argv: string[]) {
  const slugArg = argv.find((a) => a.startsWith('--slug='));
  const voiceArg = argv.find((a) => a.startsWith('--voice='));
  const engineArg = argv.find((a) => a.startsWith('--video-engine='));
  const modeArg = argv.find((a) => a.startsWith('--mode='));
  const rawMode = (modeArg ? modeArg.split('=')[1] : process.env.npm_config_mode || '').trim().toLowerCase();
  return {
    slug: slugArg ? slugArg.split('=')[1] : process.env.npm_config_slug,
    voice: voiceArg ? voiceArg.split('=')[1] : process.env.npm_config_voice,
    videoEngine: engineArg ? engineArg.split('=')[1] : process.env.npm_config_video_engine,
    mode: rawMode === 'investigacion' ? ('investigacion' as const) : ('standard' as const),
  };
}

async function resolveArticleImageUrlToCache(
  repoRoot: string,
  webPublicDir: string,
  rawUrl?: string
): Promise<string | undefined> {
  if (!rawUrl) return undefined;
  const clean = rawUrl.trim();
  if (!clean) return undefined;
  if (clean.startsWith('/images/')) {
    const abs = resolve(webPublicDir, clean.slice(1));
    return existsSync(abs) ? abs : undefined;
  }
  if (!/^https?:\/\//i.test(clean)) return undefined;

  const cacheDir = resolve(repoRoot, 'apps/pipeline/out/tmp-video/cdn-cache');
  mkdirSync(cacheDir, { recursive: true });
  const extMatch = clean.split('?')[0]?.match(/\.(jpg|jpeg|png|webp)$/i);
  const ext = extMatch?.[1]?.toLowerCase() || 'img';
  const hash = createHash('sha1').update(clean).digest('hex').slice(0, 14);
  const dst = resolve(cacheDir, `${hash}.${ext}`);
  if (existsSync(dst) && statSync(dst).size > 2000) return dst;

  try {
    const res = await fetch(clean, { headers: { 'User-Agent': 'CholofinoBot/1.0' } });
    if (!res.ok) return undefined;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 2000) return undefined;
    writeFileSync(dst, buf);
    return dst;
  } catch {
    return undefined;
  }
}

function parseArticleMarkdown(raw: string) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match?.[1]) throw new Error('Frontmatter YAML faltante');
  const fm = ArticleFrontmatterSchema.parse(YAML.parse(match[1]));
  const body = (match[2] || '').trim();
  return { fm, body };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const files = readdirSync(NEWS_DIR)
    .filter((f) => f.endsWith('.md'))
    .map((f) => ({
      file: f,
      mtime: statSync(resolve(NEWS_DIR, f)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);

  if (files.length === 0) {
    throw new Error('No hay noticias en apps/web/src/content/news');
  }

  const targetFile = args.slug
    ? files.find((f) => f.file === `${args.slug}.md` || f.file.includes(args.slug!))
    : files[0];

  if (!targetFile) {
    throw new Error(`No se encontró noticia para slug: ${args.slug}`);
  }

  if (args.videoEngine) {
    process.env.VIDEO_ENGINE = args.videoEngine;
  }

  const rawMd = readFileSync(resolve(NEWS_DIR, targetFile.file), 'utf-8');
  const { fm, body } = parseArticleMarkdown(rawMd);
  const categoryLabel = CATEGORY_LABELS[fm.category];
  const keyPoints = fm.keyPoints?.length ? fm.keyPoints : [fm.title, fm.summary];

  const bodyParagraphs = body
    .split(/\r?\n\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const p1 = bodyParagraphs[0] || fm.summary;
  const p1FirstSentence = (p1.split(/(?<=[.!?])\s+/)[0] || p1).trim();
  // Título, resumen y primer párrafo cuentan lo mismo: con el titular y los puntos clave cada frase aporta un dato nuevo.
  const narrationParts = (
    fm.keyPoints?.length
      ? [fm.title, ...fm.keyPoints]
      : [fm.title, p1FirstSentence]
  ).map((t) => (/[.!?]$/.test(t) ? t : `${t}.`));
  const rawNarration = narrationParts.join(' ');
  const narration =
    rawNarration.length <= 540
      ? rawNarration
      : `${rawNarration.slice(0, 535).replace(/\s+\S*$/, '')}.`;

  const visuals = await resolveVisualsForArticle({
    slug: fm.slug,
    category: fm.category,
    zone: fm.zone,
    title: fm.title,
    summary: fm.summary,
    sourceName: fm.sourceName,
    tags: fm.tags,
    locationQuery: fm.locationLabel,
    webPublicDir: WEB_PUBLIC_DIR,
    repoRoot: REPO_ROOT,
    dryRun: true,
  });

  const coverIsBakedMapOrPlate = /(?:Placa|Mapa sectorial)/i.test(fm.imageCredit || '');
  const coverFromFm = !coverIsBakedMapOrPlate
    ? await resolveArticleImageUrlToCache(REPO_ROOT, WEB_PUBLIC_DIR, fm.coverImage)
    : undefined;
  const mapFromFm = await resolveArticleImageUrlToCache(
    REPO_ROOT,
    WEB_PUBLIC_DIR,
    fm.mapImage
  );

  const nonMapCandidates = [
    coverFromFm,
    visuals.videoPrimaryPhotoPath,
    visuals.primaryPhotoPath,
    visuals.secondaryPhotoPath,
    visuals.tertiaryPhotoPath,
    ...(visuals.extraPhotoPaths || []),
  ].filter(
    (p): p is string =>
      Boolean(p && existsSync(p) && !(visuals.primaryIsTextPlate && p === visuals.primaryPhotoPath) && !/(?:-map-9x16\.jpg|-map\.webp|-sec\.webp)$/i.test(p))
  );
  const uniqueNonMap = Array.from(new Set(nonMapCandidates));

  const primary =
    uniqueNonMap[0] || visuals.videoPrimaryPhotoPath || visuals.primaryPhotoPath;
  const secondary =
    uniqueNonMap[1] ||
    (mapFromFm && mapFromFm !== primary ? mapFromFm : undefined) ||
    (visuals.secondaryPhotoPath && visuals.secondaryPhotoPath !== primary
      ? visuals.secondaryPhotoPath
      : primary);
  const tertiary =
    (mapFromFm && mapFromFm !== primary && mapFromFm !== secondary ? mapFromFm : undefined) ||
    uniqueNonMap[2] ||
    visuals.tertiaryPhotoPath;
  const extraPhotoPaths = uniqueNonMap.filter(
    (p) => p !== primary && p !== secondary && p !== tertiary
  ).slice(0, 3);

  const learnedMaxChars =
    args.mode === 'investigacion' ? 620 : readLearnedMaxNarrationChars(REPO_ROOT, 560);
  const learnedNarration = clipNarrationAtBoundary(narration, learnedMaxChars);
  console.log(
    `Generando video broadcast 9:16 para: ${fm.slug} (modo=${args.mode}, locución máx=${learnedMaxChars} chars, real=${learnedNarration.length})`
  );
  const result = await generateNewsVideo({
    repoRoot: REPO_ROOT,
    webPublicDir: WEB_PUBLIC_DIR,
    slug: fm.slug,
    title: fm.title,
    hook: fm.summary,
    narration: learnedNarration,
    keyPoints,
    factBox: fm.factBox,
    categoryLabel,
    zone: fm.zone,
    badge: fm.badge,
    sourceName: fm.sourceName,
    primaryPhotoPath: primary,
    secondaryPhotoPath: secondary,
    tertiaryPhotoPath: tertiary,
    ...(extraPhotoPaths.length > 0 ? { extraPhotoPaths } : {}),
    featuredPerson: visuals.featuredPerson,
    ...(visuals.mapImageRelativePath
      ? { mapImagePath: resolve(WEB_PUBLIC_DIR, visuals.mapImageRelativePath.replace(/^\/+/, '')), mapAttribution: visuals.mapAttribution }
      : {}),
    locationLabel: visuals.locationLabel || fm.locationLabel,
    allowThematicBroll: visuals.allowThematicBroll,
    safeIncidentMode: isSafeIncidentMapOnlyStory(fm.title, fm.category, fm.summary),
    primaryIsTextPlate: visuals.primaryIsTextPlate,
    voice: args.voice,
    editorialMode: args.mode,
  });

  console.log(
    `✅ Video listo (${result.durationSeconds}s, voz=${result.voice}): ${result.videoAbsolutePath}`
  );
}

main().catch((err) => {
  console.error('Error generando video:', err);
  process.exit(1);
});
