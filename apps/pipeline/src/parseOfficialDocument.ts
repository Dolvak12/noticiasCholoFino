import { readFileSync } from 'node:fs';
import { basename, dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  compareDocumentVersions,
  extractDocumentIntelligence,
  sanitizeDocumentExtractedMeta,
  type DocumentDiffReport,
  type DocumentIntelSnapshot,
  type ExtractedDocumentIntel,
} from '@cholofino/shared';
import {
  appendOcrAuditRecord,
  computeDocumentSha256,
  estimateOcrTextConfidence,
  parseDocumentWithOcriaNano,
  type OcrExtractionResult,
} from './ingest/ocrDocumentParser.js';
import { extractDigitalPdfText } from './ingest/lightweightPdfExtractor.js';
import {
  detectSupportedOcrMime,
  extractTextWithGeminiVisionOcr,
} from './ingest/geminiVisionOcrOffload.js';
import { buildDossierFromDocumentDiff } from './editorial/patternDetector.js';
import {
  recordDocumentRegistryEntry,
  recordPipelineTelemetry,
  upsertInvestigationDossierWithLinks,
} from './store/intelligenceDb.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');

function readArg(argv: string[], prefix: string): string | undefined {
  const hit = argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : undefined;
}

function isPlainTextDocument(filePath: string): boolean {
  const ext = extname(filePath).toLowerCase();
  return ext === '.txt' || ext === '.md';
}

export async function loadOfficialDocumentForAnalysis(
  params: {
    filePath: string;
    institution?: string;
    sourceUrl?: string;
    documentDate?: string;
  },
  options: {
    apiKey?: string;
    visionFetchImpl?: typeof fetch;
    visionModels?: readonly string[];
  } = {}
): Promise<OcrExtractionResult> {
  if (isPlainTextDocument(params.filePath)) {
    const sha256 = computeDocumentSha256(params.filePath);
    if (!sha256) {
      return {
        engine: 'unavailable_fallback',
        modelId: 'llamaindex/OCRia-nano',
        status: 'file_missing',
        sha256: null,
        isDuplicate: false,
        markdownText: '',
        confidenceEstimate: 0,
        requiresHumanReview: true,
        warnings: [`Archivo no encontrado: ${params.filePath}`],
        metadata: params,
      };
    }
    const markdownText = readFileSync(params.filePath, 'utf-8').trim();
    const confidenceEstimate = estimateOcrTextConfidence(markdownText);
    return {
      engine: 'liteparse-ocria-nano',
      modelId: 'llamaindex/OCRia-nano',
      status: 'ok',
      sha256,
      isDuplicate: false,
      markdownText,
      confidenceEstimate,
      requiresHumanReview: confidenceEstimate < 0.72 || markdownText.length < 40,
      warnings: ['Lectura directa de texto/markdown oficial (sin OCR binario).'],
      metadata: params,
    };
  }

  const ocrResult = await parseDocumentWithOcriaNano({
    filePath: params.filePath,
    ...(params.institution ? { institution: params.institution } : {}),
    ...(params.sourceUrl ? { sourceUrl: params.sourceUrl } : {}),
    ...(params.documentDate ? { documentDate: params.documentDate } : {}),
  });

  if (ocrResult.status === 'runtime_unavailable') {
    const ext = extname(params.filePath).toLowerCase();
    const extraWarnings: string[] = [];
    let allowVisionOffload =
      ext === '.jpg' || ext === '.jpeg' || ext === '.png' || ext === '.webp';

    if (ext === '.pdf') {
      const pdf = extractDigitalPdfText(params.filePath);
      if (pdf.status === 'ok') {
        return {
          engine: 'lightweight-pdf-zlib',
          modelId: 'llamaindex/OCRia-nano',
          status: 'ok',
          sha256: ocrResult.sha256,
          isDuplicate: ocrResult.isDuplicate,
          markdownText: pdf.text,
          confidenceEstimate: estimateOcrTextConfidence(pdf.text),
          requiresHumanReview: true,
          warnings: [
            ...ocrResult.warnings,
            ...pdf.warnings,
            'Fallback ligero activado: texto extraído de capa digital PDF sin ONNX.',
          ],
          metadata: ocrResult.metadata,
        };
      }
      extraWarnings.push(...pdf.warnings);
      allowVisionOffload = pdf.status !== 'too_large' && pdf.status !== 'encrypted_pdf';
    }

    if (allowVisionOffload) {
      const ocrMime = detectSupportedOcrMime(params.filePath);
      if (ocrMime) {
        const visionRes = await extractTextWithGeminiVisionOcr(
          {
            filePath: params.filePath,
            mimeType: ocrMime,
            ...(params.institution ? { institution: params.institution } : {}),
          },
          {
            ...(options.apiKey !== undefined ? { apiKey: options.apiKey } : {}),
            ...(options.visionFetchImpl ? { fetchImpl: options.visionFetchImpl } : {}),
            ...(options.visionModels ? { models: options.visionModels } : {}),
          }
        );
        if (visionRes.status === 'ok' && visionRes.markdownText.trim().length > 0) {
          return {
            engine: 'gemini-vision-ocr-offload',
            modelId: 'llamaindex/OCRia-nano',
            status: 'ok',
            sha256: ocrResult.sha256,
            isDuplicate: ocrResult.isDuplicate,
            markdownText: visionRes.markdownText,
            confidenceEstimate: estimateOcrTextConfidence(visionRes.markdownText),
            requiresHumanReview: true,
            warnings: [
              ...ocrResult.warnings,
              ...extraWarnings,
              ...visionRes.warnings,
              `Offload OCR multimodal completado con ${visionRes.modelUsed || 'gemini-vision'} (< 25 MiB RAM local). Requiere revisión humana.`,
            ],
            metadata: ocrResult.metadata,
          };
        }
        extraWarnings.push(...visionRes.warnings);
      }
    }

    return {
      ...ocrResult,
      warnings: [...ocrResult.warnings, ...extraWarnings],
    };
  }

  return ocrResult;
}

export function analyzeOfficialDocumentText(
  text: string,
  meta: { institution?: string; documentDate?: string } = {}
): { intel: ExtractedDocumentIntel; forceHumanReview: boolean; warnings: string[] } {
  const intel = extractDocumentIntelligence(text, meta);
  const warnings: string[] = [];
  let forceHumanReview = false;
  if (intel.promptInjectionFlags.length > 0) {
    forceHumanReview = true;
    warnings.push(
      `Alerta de seguridad: posibles instrucciones embebidas detectadas (${intel.promptInjectionFlags.join(', ')}). Revisión humana obligatoria.`
    );
  }
  return { intel, forceHumanReview, warnings };
}

export function compareOfficialDocumentSnapshots(
  previous: DocumentIntelSnapshot,
  current: DocumentIntelSnapshot
): { diff: DocumentDiffReport; dossierSlug?: string } {
  const diff = compareDocumentVersions(previous, current);
  if (diff.materialChange || diff.requiresHumanReview) {
    const bundle = buildDossierFromDocumentDiff(diff, previous, current);
    return { diff, dossierSlug: bundle.dossier.slug };
  }
  return { diff };
}

async function main() {
  const argv = process.argv.slice(2);
  const filePath = argv.find((a) => !a.startsWith('--'));
  if (!filePath) {
    console.error(
      'Uso: npm --workspace @cholofino/pipeline run ocr:parse -- <ruta-pdf-imagen-o-txt> [--institution=ETAPA] [--source-url=https://...] [--date=YYYY-MM-DD] [--compare-with=<ruta-base>]'
    );
    process.exit(1);
  }

  const startedAt = Date.now();
  const institution = readArg(argv, '--institution=');
  const sourceUrl = readArg(argv, '--source-url=');
  const documentDate = readArg(argv, '--date=');
  const compareWithPath = readArg(argv, '--compare-with=');

  const result = await loadOfficialDocumentForAnalysis({
    filePath,
    ...(institution ? { institution } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(documentDate ? { documentDate } : {}),
  });

  let intel: ExtractedDocumentIntel | undefined;
  let extractedMeta: Record<string, unknown> | undefined;

  if (result.status === 'ok' && result.markdownText) {
    const analyzed = analyzeOfficialDocumentText(result.markdownText, {
      ...(institution ? { institution } : {}),
      ...(documentDate ? { documentDate } : {}),
    });
    intel = analyzed.intel;
    if (analyzed.forceHumanReview) {
      result.requiresHumanReview = true;
      result.warnings.push(...analyzed.warnings);
    }
    extractedMeta = sanitizeDocumentExtractedMeta(intel, {
      modelId: result.modelId,
      isDuplicate: result.isDuplicate,
      warningsCount: result.warnings.length,
    });
  }

  try {
    appendOcrAuditRecord(REPO_ROOT, result);
  } catch (err) {
    console.warn(
      '[ocr:parse] Aviso: no se pudo registrar auditoría OCR:',
      err instanceof Error ? err.message : String(err)
    );
  }

  await recordDocumentRegistryEntry(result, extractedMeta ? { extractedMeta } : {});

  let comparison: DocumentDiffReport | undefined;
  let dossierPersisted = false;

  if (compareWithPath && result.status === 'ok' && result.sha256 && intel) {
    const previousResult = await loadOfficialDocumentForAnalysis({
      filePath: compareWithPath,
      ...(institution ? { institution } : {}),
    });
    if (previousResult.status === 'ok' && previousResult.sha256 && previousResult.markdownText) {
      const prevAnalyzed = analyzeOfficialDocumentText(previousResult.markdownText, {
        ...(institution ? { institution } : {}),
      });
      const previousSnap: DocumentIntelSnapshot = {
        sha256: previousResult.sha256,
        label: basename(compareWithPath),
        ...(institution ? { institution } : {}),
        intel: prevAnalyzed.intel,
      };
      const currentSnap: DocumentIntelSnapshot = {
        sha256: result.sha256,
        label: basename(filePath),
        ...(institution ? { institution } : {}),
        ...(documentDate ? { documentDate } : {}),
        ...(sourceUrl ? { sourceUrl } : {}),
        intel,
      };
      comparison = compareDocumentVersions(previousSnap, currentSnap);
      if (comparison.materialChange || comparison.requiresHumanReview) {
        const bundle = buildDossierFromDocumentDiff(comparison, previousSnap, currentSnap);
        const res = await upsertInvestigationDossierWithLinks(bundle.dossier, bundle.links);
        dossierPersisted = res.ok;
      }
    }
  }

  await recordPipelineTelemetry({
    service: 'investigaciones',
    stage: 'ocr_parse',
    status: result.status === 'ok' ? 'ok' : result.status === 'runtime_unavailable' ? 'warn' : 'error',
    durationMs: Date.now() - startedAt,
    metrics: {
      ocrStatus: result.status,
      requiresHumanReview: result.requiresHumanReview,
      promptInjectionCount: intel?.promptInjectionFlags.length ?? 0,
      compared: Boolean(comparison),
      dossierPersisted,
    },
  });

  console.log(
    JSON.stringify(
      {
        ...result,
        ...(intel ? { intel } : {}),
        ...(comparison ? { comparison, dossierPersisted } : {}),
      },
      null,
      2
    )
  );
  if (result.status !== 'ok') {
    process.exitCode = result.status === 'runtime_unavailable' ? 2 : 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[ocr:parse] Error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
