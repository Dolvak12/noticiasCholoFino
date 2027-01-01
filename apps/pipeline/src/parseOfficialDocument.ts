import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendOcrAuditRecord,
  parseDocumentWithOcriaNano,
} from './ingest/ocrDocumentParser.js';
import { recordDocumentRegistryEntry } from './store/intelligenceDb.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');

function readArg(argv: string[], prefix: string): string | undefined {
  const hit = argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : undefined;
}

async function main() {
  const argv = process.argv.slice(2);
  const filePath = argv.find((a) => !a.startsWith('--'));
  if (!filePath) {
    console.error(
      'Uso: npm --workspace @cholofino/pipeline run ocr:parse -- <ruta-pdf-o-imagen> [--institution=ETAPA] [--source-url=https://...]'
    );
    process.exit(1);
  }

  const institution = readArg(argv, '--institution=');
  const sourceUrl = readArg(argv, '--source-url=');
  const documentDate = readArg(argv, '--date=');

  const result = await parseDocumentWithOcriaNano({
    filePath,
    ...(institution ? { institution } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(documentDate ? { documentDate } : {}),
  });

  try {
    appendOcrAuditRecord(REPO_ROOT, result);
  } catch (err) {
    console.warn(
      '[ocr:parse] Aviso: no se pudo registrar auditoría OCR:',
      err instanceof Error ? err.message : String(err)
    );
  }

  await recordDocumentRegistryEntry(result);

  console.log(JSON.stringify(result, null, 2));
  if (result.status !== 'ok') {
    process.exitCode = result.status === 'runtime_unavailable' ? 2 : 1;
  }
}

main().catch((err) => {
  console.error('[ocr:parse] Error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
