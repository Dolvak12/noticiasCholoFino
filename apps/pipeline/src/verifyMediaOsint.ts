import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyMediaFileForensics } from './media/osintMediaVerifier.js';

function readArg(argv: string[], prefix: string): string | undefined {
  const hit = argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : undefined;
}

function main() {
  const argv = process.argv.slice(2);
  const filePath = argv.find((a) => !a.startsWith('--'));
  if (!filePath) {
    console.error(
      'Uso: npm run pipeline:osint-verify -- <ruta-archivo> [--claimed-date=2027-01-01] [--allow-outside-cuenca]'
    );
    process.exit(1);
  }
  const claimedDateIso = readArg(argv, '--claimed-date=');
  const expectCuenca = !argv.includes('--allow-outside-cuenca');
  const report = verifyMediaFileForensics(filePath, {
    ...(claimedDateIso ? { claimedDateIso } : {}),
    expectCuenca,
  });
  console.log(JSON.stringify(report, null, 2));
  if (report.verdict === 'alerta_manipulacion') process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
