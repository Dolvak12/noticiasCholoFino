import dotenv from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncCuencaStreetsOsm } from './intelligence/cuencaStreetsOsmSync.js';
import {
  harvestCuencaOpenPhotos,
  harvestMapillaryCuencaPhotos,
} from './intelligence/cuencaOpenPhotosHarvester.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const force = argv.includes('--force');
  const maxArg = argv.find((a) => a.startsWith('--max-photos='))?.slice('--max-photos='.length);
  const maxPhotos = maxArg ? Math.max(1, Math.min(20, Number.parseInt(maxArg, 10) || 8)) : 8;

  const streets = await syncCuencaStreetsOsm({
    repoRoot: REPO_ROOT,
    force,
    dryRun,
  });
  const photos = await harvestCuencaOpenPhotos({
    repoRoot: REPO_ROOT,
    maxPhotos,
    dryRun,
  });
  const mapillary = await harvestMapillaryCuencaPhotos({
    repoRoot: REPO_ROOT,
    maxPhotos,
    dryRun,
  });

  console.log(
    JSON.stringify(
      {
        ok: streets.ok || photos.ok || mapillary.ok,
        dryRun,
        streets,
        photos,
        mapillary,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error('[sync-cuenca-geo] Error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
