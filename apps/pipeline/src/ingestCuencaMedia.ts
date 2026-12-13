import dotenv from 'dotenv';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { isR2Configured, uploadBufferToR2 } from './media/r2Storage.js';
import type { CuencaBrollEntry } from './media/cuencaBrollBank.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

interface PhotoBankManifestEntry {
  id: string;
  file: string;
  topics: string[];
  creditLabel: string;
  sourceTitle?: string;
  width?: number;
  height?: number;
  lat?: number;
  lon?: number;
  capturedAt?: string;
}

function parseCoordinatesCsv(csvPath: string): Map<string, { lat: number; lon: number }> {
  const coords = new Map<string, { lat: number; lon: number }>();
  if (!existsSync(csvPath)) return coords;

  const lines = readFileSync(csvPath, 'utf-8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (let i = 0; i < lines.length; i += 1) {
    const parts = lines[i]!.split(',').map((p) => p.trim());
    if (parts.length < 3) continue;
    const [file, latStr, lonStr] = parts;
    if (!file || /^archivo$/i.test(file)) continue;
    const lat = Number.parseFloat(latStr!);
    const lon = Number.parseFloat(lonStr!);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      coords.set(file, { lat, lon });
    }
  }
  return coords;
}

function inferCapturedIso(filename: string): string {
  const m = filename.match(/^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/);
  if (!m) return new Date().toISOString();
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}-05:00`;
}

function inferCuencaTopicsFromFile(filename: string): { topics: string[]; neighborhood: string } {
  const m = filename.match(/_(\d{2})(\d{2})\d{2}/);
  const hhmm = m ? Number.parseInt(`${m[1]}${m[2]}`, 10) : 1930;

  if (hhmm <= 1915) {
    return {
      neighborhood: 'Transporte Urbano / Centro de Cuenca',
      topics: [
        'bus',
        'transporte',
        'movilidad',
        'pasajeros',
        'cuenca',
        'trafico',
        'via',
        'actualidad',
      ],
    };
  }
  if (hhmm <= 1945) {
    return {
      neighborhood: 'Centro Histórico / Bici Pública EMOV',
      topics: [
        'emov',
        'movilidad',
        'centro historico',
        'calle',
        'cuenca',
        'trafico',
        'transporte',
        'ciudad',
        'actualidad',
      ],
    };
  }
  return {
    neighborhood: 'El Barranco / Centro Histórico de Cuenca',
    topics: [
      'barranco',
      'centro historico',
      'trafico',
      'movilidad',
      'bus',
      'calle',
      'cuenca',
      'seguridad',
      'noche',
      'actualidad',
    ],
  };
}

function probeDurationSeconds(mp4Path: string): number {
  try {
    const out = execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        mp4Path,
      ],
      { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }
    ).trim();
    const parsed = Number.parseFloat(out);
    return Number.isFinite(parsed) && parsed > 0 ? Number(Math.min(7, parsed).toFixed(2)) : 7;
  } catch {
    return 7;
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const dirArg = argv.find((a) => a.startsWith('--dir='))?.slice('--dir='.length) || process.env.npm_config_dir;
  const maxVideosRaw = argv.find((a) => a.startsWith('--max-videos='))?.slice('--max-videos='.length);
  const force = argv.includes('--force');
  const dryRun = argv.includes('--dry-run');

  const sourceDir = dirArg || 'C:\\Users\\USER\\Pictures\\Cuenca';
  if (!existsSync(sourceDir)) {
    throw new Error(`No existe la carpeta origen: ${sourceDir}`);
  }

  const maxVideos = maxVideosRaw ? Math.max(0, Number.parseInt(maxVideosRaw, 10) || 0) : Number.POSITIVE_INFINITY;
  const coordsMap = parseCoordinatesCsv(resolve(sourceDir, 'coordenadas.csv'));
  const files = readdirSync(sourceDir).sort();

  const bankDir = resolve(REPO_ROOT, 'apps/web/public/images/cuenca-bank');
  if (!existsSync(bankDir)) mkdirSync(bankDir, { recursive: true });
  const photoManifestPath = resolve(bankDir, 'manifest.json');
  const existingPhotos: PhotoBankManifestEntry[] = existsSync(photoManifestPath)
    ? (JSON.parse(readFileSync(photoManifestPath, 'utf-8')) as PhotoBankManifestEntry[])
    : [];
  const photoById = new Map(existingPhotos.map((p) => [p.id, p]));

  let photosAdded = 0;
  let photoBytesTotal = 0;

  for (const name of files) {
    const ext = extname(name).toLowerCase();
    if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) continue;

    const stem = basename(name, extname(name));
    const id = `cuenca-${stem}`;
    const outFileName = `${id}.webp`;
    const outPath = resolve(bankDir, outFileName);
    const metaInfo = inferCuencaTopicsFromFile(name);
    const gps = coordsMap.get(name) || { lat: -2.8973261, lon: -79.0053972 };

    if (!force && photoById.has(id) && existsSync(outPath)) {
      photoBytesTotal += readFileSync(outPath).byteLength;
      continue;
    }

    const srcPath = resolve(sourceDir, name);
    const buf = await sharp(srcPath)
      .rotate()
      .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 78, effort: 5 })
      .toBuffer();

    const meta = await sharp(buf).metadata();
    if (!dryRun) {
      writeFileSync(outPath, buf);
    }
    photoBytesTotal += buf.byteLength;
    photosAdded += 1;

    photoById.set(id, {
      id,
      file: outFileName,
      topics: metaInfo.topics,
      creditLabel: 'Archivo propio · Cholofino Cuenca',
      width: meta.width || 1280,
      height: meta.height || 960,
      lat: gps.lat,
      lon: gps.lon,
      capturedAt: inferCapturedIso(name),
    });
  }

  const finalPhotoManifest = Array.from(photoById.values());
  if (!dryRun) {
    writeFileSync(photoManifestPath, JSON.stringify(finalPhotoManifest, null, 2) + '\n', 'utf-8');
  }

  // 2. Videos -> recortar/comprimir vertical 720x1280 (<=7s, silencioso) y subir a Cloudflare R2
  const brollManifestPath = resolve(REPO_ROOT, 'data/cuenca-broll-manifest.json');
  const existingBroll: CuencaBrollEntry[] = existsSync(brollManifestPath)
    ? (JSON.parse(readFileSync(brollManifestPath, 'utf-8')) as CuencaBrollEntry[])
    : [];
  const brollById = new Map(existingBroll.map((v) => [v.id, v]));

  const r2Ready = isR2Configured();
  const tmpWorkDir = join(tmpdir(), `cholofino-cuenca-ingest-${Date.now()}`);
  mkdirSync(tmpWorkDir, { recursive: true });

  let videosProcessed = 0;
  let videosUploaded = 0;
  try {
    for (const name of files) {
      if (videosProcessed >= maxVideos) break;
      const ext = extname(name).toLowerCase();
      if (!['.mp4', '.mov', '.webm'].includes(ext)) continue;

      const stem = basename(name, extname(name));
      const id = `cuenca-vid-${stem}`;
      if (!force && brollById.has(id)) {
        continue;
      }

      videosProcessed += 1;
      const srcPath = resolve(sourceDir, name);
      const outMp4Name = `${id}.mp4`;
      const outMp4Tmp = resolve(tmpWorkDir, outMp4Name);
      const metaInfo = inferCuencaTopicsFromFile(name);
      const gps = coordsMap.get(name) || { lat: -2.8973261, lon: -79.0053972 };

      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-i',
          srcPath,
          '-t',
          '7',
          '-an',
          '-vf',
          'scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,setsar=1',
          '-c:v',
          'libx264',
          '-preset',
          'fast',
          '-crf',
          '26',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          '+faststart',
          outMp4Tmp,
        ],
        { stdio: 'pipe' }
      );

      const dur = probeDurationSeconds(outMp4Tmp);
      const mp4Buf = readFileSync(outMp4Tmp);
      const objectKey = `broll/cuenca/${outMp4Name}`;

      let r2Url = '';
      if (!dryRun && r2Ready) {
        r2Url = (await uploadBufferToR2(mp4Buf, objectKey, 'video/mp4')) || '';
        if (r2Url) videosUploaded += 1;
      }

      if (r2Url) {
        brollById.set(id, {
          id,
          file: outMp4Name,
          r2Url,
          durationSec: dur,
          lat: gps.lat,
          lon: gps.lon,
          neighborhood: metaInfo.neighborhood,
          topics: metaInfo.topics,
          creditLabel: 'Video propio · Cholofino Cuenca',
        });
      }
      console.log(
        `[Ingest Cuenca Video] ${name} -> ${(mp4Buf.byteLength / 1024).toFixed(0)} KB (${dur}s) ${r2Url ? 'R2 OK' : 'SKIP_UPLOAD'}`
      );
    }

    const finalBrollManifest = Array.from(brollById.values());
    if (!dryRun && !existsSync(dirname(brollManifestPath))) {
      mkdirSync(dirname(brollManifestPath), { recursive: true });
    }
    if (!dryRun) {
      writeFileSync(brollManifestPath, JSON.stringify(finalBrollManifest, null, 2) + '\n', 'utf-8');
    }

    console.log(
      JSON.stringify(
        {
          sourceDir,
          photosAdded,
          totalPhotosInBank: finalPhotoManifest.length,
          cuencaPhotosSizeMB: Number((photoBytesTotal / (1024 * 1024)).toFixed(2)),
          videosProcessed,
          videosUploaded,
          totalVideosInManifest: finalBrollManifest.length,
          r2Ready,
        },
        null,
        2
      )
    );
  } finally {
    rmSync(tmpWorkDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[Ingest Cuenca] Error:', err);
  process.exit(1);
});
