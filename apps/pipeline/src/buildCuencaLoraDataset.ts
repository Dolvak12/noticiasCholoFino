import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import type { CuencaMoeRoutingResult } from './media/cuencaMoeVisualRouter.js';
import type { CuencaBankPhotoEntry } from './media/cuencaPhotoBank.js';
import { getR2Config, signR2Request } from './media/r2Storage.js';

const NOISY_LORA_TOPICS = new Set([
  'interior',
  'ventana',
  'ventanas',
  'pasamanos',
  'asientos',
  'cabina de conduccion',
  'panel de control',
  'valla publicitaria',
  'cartel',
  'publicidad',
  'farmacia',
]);

const CAPTION_SKIP_TOPICS = new Set(['dia', 'cuenca', 'ecuador', 'azuay']);

const TOPIC_ENGLISH_HINTS: Record<string, string> = {
  'bus rojo': 'crimson-red Cuenca city bus with white stripe',
  'bus urbano': 'urban public bus',
  tranvia: 'red-and-silver Cuenca Tranvia light rail tram',
  calle: 'urban street',
  avenida: 'city avenue',
  'centro historico': 'historic center neighborhood',
  'arquitectura colonial': 'Andean colonial building with terracotta tile roof',
  'arquitectura urbana': 'everyday concrete and stucco urban buildings',
  acera: 'worn pedestrian sidewalk',
  adoquin: 'dark andesite cobblestone pavement',
  peatones: 'pedestrians walking',
  peaton: 'pedestrian on sidewalk',
  arboles: 'urban green trees',
  'cielo nublado': 'overcast highland sky',
  montanas: 'green Andean hills in background',
  'trafico vehicular': 'local street traffic and compact taxis',
  'cables electricos': 'concrete utility poles and overhead power lines',
  comercio: 'ground-floor local storefronts',
  'infraestructura urbana': 'civic street infrastructure',
};

function normalizeNorm(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface FilteredCuencaLoraDataset {
  clean: CuencaBankPhotoEntry[];
  excluded: Array<{ id: string; reason: string }>;
}

/**
 * Filters day-time user-captured Cuenca bank entries using B-LoRA / Kohya cleanliness rules,
 * stripping windshield/window interior reflections, billboards, and misleading white buses.
 */
export function filterCleanCuencaLoraEntries(
  entries: readonly CuencaBankPhotoEntry[]
): FilteredCuencaLoraDataset {
  const clean: CuencaBankPhotoEntry[] = [];
  const excluded: Array<{ id: string; reason: string }> = [];

  for (const entry of entries) {
    if (!/archivo propio/i.test(entry.creditLabel || '')) {
      excluded.push({ id: entry.id, reason: 'not-user-own-photo' });
      continue;
    }
    if (entry.timeOfDay !== 'day') {
      excluded.push({ id: entry.id, reason: `non-daytime:${entry.timeOfDay || 'unknown'}` });
      continue;
    }

    const topicsNorm = (entry.topics || []).map((t) => normalizeNorm(t));
    const noisyTopic = topicsNorm.find((t) => NOISY_LORA_TOPICS.has(t));
    if (noisyTopic) {
      excluded.push({ id: entry.id, reason: `noisy-topic:${noisyTopic}` });
      continue;
    }

    const cue = String(entry.visualCue || '');
    if (/\b(from inside|through a window|interior view|interior perspective)\b/i.test(cue)) {
      excluded.push({ id: entry.id, reason: 'interior-reflection-cue' });
      continue;
    }
    if (/\bwhite city bus\b|\bwhite bus\b/i.test(cue)) {
      excluded.push({ id: entry.id, reason: 'non-red-white-bus' });
      continue;
    }

    clean.push(entry);
  }

  return { clean, excluded };
}

/**
 * Builds a B-LoRA / Kohya style-disentangled caption describing concrete scene objects explicitly
 * so the distilled base model binds Cuenca lighting, pavements, utility lines, and local grit to `trigger`.
 */
export function buildDisentangledCuencaCaption(
  entry: CuencaBankPhotoEntry,
  trigger = 'cuencavibes'
): string {
  const cleanedCue = String(entry.visualCue || '')
    .replace(/\bin Cuenca,\s*Ecuador\b/gi, '')
    .replace(/\bCuenca,\s*Ecuador\b/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/\.\s*$/, '')
    .trim();

  const topicDetails = Array.from(
    new Set(
      (entry.topics || [])
        .map((t) => normalizeNorm(t))
        .filter((t) => t && !CAPTION_SKIP_TOPICS.has(t))
        .map((t) => TOPIC_ENGLISH_HINTS[t] || t)
    )
  ).slice(0, 6);

  const parts = [
    `${trigger}, everyday candid street photograph in Cuenca Ecuador`,
    cleanedCue || 'working Andean highland street scene with local architecture',
    topicDetails.length > 0 ? topicDetails.join(', ') : '',
    'overcast Andean highland daylight, unpolished documentary texture',
  ].filter(Boolean);

  return parts.join(', ').replace(/\s+/g, ' ').trim();
}

export type CuencaSparseExpertDomain = CuencaMoeRoutingResult['domain'];

/**
 * Assigns each clean Cuenca photo to its primary sparse MoE visual expert (`cuenca_transit`,
 * `cuenca_rios`, `cuenca_centro`, or `cuenca_barrios`) while keeping all photos in `cuenca_base`.
 */
export function classifyCuencaExpertDomain(entry: CuencaBankPhotoEntry): CuencaSparseExpertDomain {
  const topicsNorm = (entry.topics || []).map((t) => normalizeNorm(t));
  const cueNorm = normalizeNorm(entry.visualCue || '');

  if (
    topicsNorm.some((t) =>
      ['bus rojo', 'bus urbano', 'tranvia', 'transporte publico'].includes(t)
    ) ||
    /\b(red public bus|red and white.*bus|transit bus|tram|tranvia|streetcar)\b/.test(cueNorm)
  ) {
    return 'cuenca_transit';
  }

  if (
    topicsNorm.some((t) =>
      ['rio', 'tomebamba', 'yanuncay', 'machangara', 'cajas'].includes(t)
    ) ||
    /\b(river|tomebamba|yanuncay|embankment|waterfront|park)\b/.test(cueNorm)
  ) {
    return 'cuenca_rios';
  }

  if (
    topicsNorm.some((t) =>
      ['centro historico', 'arquitectura colonial', 'iglesia', 'adoquin', 'plaza'].includes(t)
    ) ||
    /\b(colonial|cobblestone|cathedral|church tower|historic center)\b/.test(cueNorm)
  ) {
    return 'cuenca_centro';
  }

  return 'cuenca_barrios';
}

export function partitionCuencaMoeDatasets(entries: readonly CuencaBankPhotoEntry[]): {
  cuenca_base: CuencaBankPhotoEntry[];
  experts: Record<CuencaSparseExpertDomain, CuencaBankPhotoEntry[]>;
  excluded: Array<{ id: string; reason: string }>;
} {
  const { clean, excluded } = filterCleanCuencaLoraEntries(entries);
  const experts: Record<CuencaSparseExpertDomain, CuencaBankPhotoEntry[]> = {
    cuenca_transit: [],
    cuenca_rios: [],
    cuenca_centro: [],
    cuenca_barrios: [],
  };

  for (const entry of clean) {
    experts[classifyCuencaExpertDomain(entry)].push(entry);
  }

  return { cuenca_base: clean, experts, excluded };
}

export async function generateCuencaLoraDataset(opts?: {
  repoRoot?: string;
  outDir?: string;
  trigger?: string;
}): Promise<{
  cleanCount: number;
  excludedCount: number;
  outDir: string;
  reportPath: string;
  moeManifestPath: string;
  expertCounts: Record<CuencaSparseExpertDomain, number>;
}> {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const repoRoot = opts?.repoRoot || resolve(__dirname, '../../..');
  const bankDir = resolve(repoRoot, 'apps/web/public/images/cuenca-bank');
  const manifestPath = resolve(bankDir, 'manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`Cuenca bank manifest not found: ${manifestPath}`);
  }

  const outBase = opts?.outDir || resolve(repoRoot, 'apps/pipeline/out/lora-dataset');
  const trigger = opts?.trigger || 'cuencavibes';
  const datasetDir = resolve(outBase, trigger);
  const expertsBaseDir = resolve(outBase, 'experts');
  mkdirSync(datasetDir, { recursive: true });
  for (const domain of [
    'cuenca_transit',
    'cuenca_rios',
    'cuenca_centro',
    'cuenca_barrios',
  ] as const) {
    mkdirSync(resolve(expertsBaseDir, domain), { recursive: true });
  }

  const entries = JSON.parse(readFileSync(manifestPath, 'utf-8')) as CuencaBankPhotoEntry[];
  const { cuenca_base: clean, excluded } = partitionCuencaMoeDatasets(entries);
  const expertCounts: Record<CuencaSparseExpertDomain, number> = {
    cuenca_transit: 0,
    cuenca_rios: 0,
    cuenca_centro: 0,
    cuenca_barrios: 0,
  };

  const cleanNames = new Set<string>();
  const fileDomains: Record<string, CuencaSparseExpertDomain> = {};
  let written = 0;
  for (const entry of clean) {
    const srcPath = resolve(bankDir, entry.file);
    if (!existsSync(srcPath)) {
      excluded.push({ id: entry.id, reason: 'missing-webp-file' });
      continue;
    }
    const safeName = entry.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const jpgName = `${safeName}.jpg`;
    const outJpg = resolve(datasetDir, jpgName);
    const outTxt = resolve(datasetDir, `${safeName}.txt`);

    await sharp(srcPath)
      .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 94, mozjpeg: true })
      .toFile(outJpg);

    writeFileSync(outTxt, buildDisentangledCuencaCaption(entry, trigger), 'utf-8');

    const expertDomain = classifyCuencaExpertDomain(entry);
    const expertDir = resolve(expertsBaseDir, expertDomain);
    copyFileSync(outJpg, resolve(expertDir, jpgName));
    writeFileSync(
      resolve(expertDir, `${safeName}.txt`),
      buildDisentangledCuencaCaption(entry, `${trigger}, ${expertDomain}`),
      'utf-8'
    );
    cleanNames.add(jpgName);
    fileDomains[jpgName] = expertDomain;
    expertCounts[expertDomain] += 1;
    written += 1;
  }

  const report = {
    generatedAt: new Date().toISOString(),
    trigger,
    totalManifestEntries: entries.length,
    cleanExportedCount: written,
    excludedCount: excluded.length,
    recommendedSteps: Math.max(1000, Math.min(1800, written * 22)),
    recommendedEpochs: '15-20 (batch_size=1, grad_accum=2)',
    datasetDir,
    expertCounts,
    excluded,
  };
  const reportPath = resolve(outBase, 'dataset_report.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf-8');

  const moeManifest = {
    generatedAt: report.generatedAt,
    architecture: 'Sparse MoLE (1 shared base expert + top-1 sparse domain expert)',
    sharedExpert: { name: 'cuenca_base', dir: datasetDir, count: written },
    routedExperts: {
      cuenca_transit: { dir: resolve(expertsBaseDir, 'cuenca_transit'), count: expertCounts.cuenca_transit },
      cuenca_rios: { dir: resolve(expertsBaseDir, 'cuenca_rios'), count: expertCounts.cuenca_rios },
      cuenca_centro: { dir: resolve(expertsBaseDir, 'cuenca_centro'), count: expertCounts.cuenca_centro },
      cuenca_barrios: { dir: resolve(expertsBaseDir, 'cuenca_barrios'), count: expertCounts.cuenca_barrios },
    },
    fileDomains,
  };
  const moeManifestPath = resolve(outBase, 'moe_manifest.json');
  writeFileSync(moeManifestPath, JSON.stringify(moeManifest, null, 2), 'utf-8');

  return {
    cleanCount: written,
    excludedCount: excluded.length,
    outDir: datasetDir,
    reportPath,
    moeManifestPath,
    expertCounts,
  };
}

export async function uploadLoraAssetToR2(
  filePath: string,
  objectKey: string,
  contentType: string
): Promise<string | null> {
  const cfg = getR2Config();
  if (!cfg || !existsSync(filePath)) return null;
  const buf = readFileSync(filePath);
  const cleanKey = objectKey.replace(/^\/+/, '');
  const signed = signR2Request({
    method: 'PUT',
    endpoint: cfg.endpoint,
    bucket: cfg.bucket,
    objectKey: cleanKey,
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    body: buf,
    contentType,
    cacheControl: 'public, max-age=3600',
  });
  const res = await fetch(signed.url, {
    method: 'PUT',
    headers: signed.headers,
    body: new Uint8Array(buf),
    signal: AbortSignal.timeout(90000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`R2 PUT ${cleanKey} failed HTTP ${res.status}: ${errText.slice(0, 140)}`);
  }
  return `${cfg.publicBaseUrl}/${cleanKey}`;
}

const isDirectMain =
  Boolean(process.argv[1]) &&
  resolve(fileURLToPath(import.meta.url)).toLowerCase() === resolve(process.argv[1]!).toLowerCase();

if (isDirectMain) {
  (async () => {
    const __dirname = dirname(fileURLToPath(import.meta.url));
    const repoRoot = resolve(__dirname, '../../..');
    try {
      const dotenv = await import('dotenv');
      dotenv.config({ path: resolve(repoRoot, '.env') });
    } catch {
      // Optional .env loading
    }
    const res = await generateCuencaLoraDataset({ repoRoot });
    console.log('LORA_DATASET_READY:', JSON.stringify(res, null, 2));

    if (process.argv.includes('--upload-r2') || process.env.UPLOAD_R2 === 'true') {
      const zipPath = resolve(dirname(res.moeManifestPath), 'cuencavibes_dataset.zip');
      const uploaded: Record<string, string | null> = {
        moeManifestUrl: await uploadLoraAssetToR2(
          res.moeManifestPath,
          'lora-datasets/moe_manifest.json',
          'application/json'
        ),
        datasetZipUrl: existsSync(zipPath)
          ? await uploadLoraAssetToR2(zipPath, 'lora-datasets/cuencavibes_dataset.zip', 'application/zip')
          : null,
      };
      console.log('LORA_DATASET_R2_URLS:', JSON.stringify(uploaded, null, 2));
    }
  })().catch((err) => {
    console.error('LORA_DATASET_ERROR:', err);
    process.exit(1);
  });
}
