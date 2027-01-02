import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  verifyMediaDeepOsint,
  verifyMediaFileForensics,
} from './media/osintMediaVerifier.js';

function readArg(argv: string[], prefix: string): string | undefined {
  const hit = argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : undefined;
}

async function main() {
  const argv = process.argv.slice(2);
  const filePath = argv.find((a) => !a.startsWith('--'));
  if (!filePath) {
    console.error(
      'Uso: npm run pipeline:osint-verify -- <ruta-archivo> [--claimed-date=2027-01-01] [--allow-outside-cuenca] [--deep] [--with-vision]'
    );
    process.exit(1);
  }
  const claimedDateIso = readArg(argv, '--claimed-date=');
  const expectCuenca = !argv.includes('--allow-outside-cuenca');
  const deep = argv.includes('--deep');
  const enableGeminiVision = argv.includes('--with-vision');

  const report = deep
    ? await verifyMediaDeepOsint(readFileSync(filePath), {
        filename: filePath,
        ...(claimedDateIso ? { claimedDateIso } : {}),
        expectCuenca,
        enableGeminiVision,
      })
    : verifyMediaFileForensics(filePath, {
        ...(claimedDateIso ? { claimedDateIso } : {}),
        expectCuenca,
      });

  console.log(JSON.stringify(report, null, 2));
  if (report.verdict === 'alerta_manipulacion') process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[osint:verify] Error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
