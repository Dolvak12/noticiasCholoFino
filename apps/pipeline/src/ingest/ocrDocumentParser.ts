import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface OcrDocumentMetadata {
  sourceUrl?: string;
  institution?: string;
  documentDate?: string;
  filePath: string;
}

export interface OcrExtractionResult {
  engine:
    | 'liteparse-ocria-nano'
    | 'lightweight-pdf-zlib'
    | 'gemini-vision-ocr-offload'
    | 'unavailable_fallback';
  modelId: 'llamaindex/OCRia-nano';
  status: 'ok' | 'runtime_unavailable' | 'parse_error' | 'file_missing';
  sha256: string | null;
  isDuplicate: boolean;
  markdownText: string;
  confidenceEstimate: number;
  requiresHumanReview: boolean;
  warnings: string[];
  metadata: OcrDocumentMetadata;
}

export function computeDocumentSha256(filePath: string): string | null {
  if (!existsSync(filePath)) return null;
  const buf = readFileSync(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

export function estimateOcrTextConfidence(text: string): number {
  const clean = (text || '').trim();
  if (!clean) return 0;
  const totalChars = clean.length;
  const readableChars = (clean.match(/[A-Za-zÁÉÍÓÚÑáéíóúñ0-9.,;:()\-/%$\s]/g) || []).length;
  const garbageRatio = 1 - readableChars / Math.max(1, totalChars);
  const wordCount = clean.split(/\s+/).length;
  let score = 0.9 - garbageRatio * 0.8;
  if (wordCount < 15) score -= 0.25;
  if (/\uFFFD/.test(clean)) score -= 0.3;
  return Number(Math.max(0, Math.min(1, score)).toFixed(2));
}

export async function isLiteParseCliAvailable(
  binary = process.env.LITEPARSE_BIN || 'lit'
): Promise<boolean> {
  try {
    await execFileAsync(binary, ['--version'], { timeout: 5_000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Parses PDFs or scanned official documents using LlamaIndex LiteParse + OCRia-nano
 * (32M-param CPU ONNX pipeline with LayoutNet). Fails gracefully when the runtime is
 * not installed and flags outputs for human editorial verification before publishing.
 */
export async function parseDocumentWithOcriaNano(
  metadata: OcrDocumentMetadata,
  options: {
    seenHashes?: ReadonlySet<string>;
    minConfidence?: number;
    binary?: string;
    runCommand?: (bin: string, args: string[]) => Promise<{ stdout: string }>;
  } = {}
): Promise<OcrExtractionResult> {
  const warnings: string[] = [];
  const minConfidence = options.minConfidence ?? 0.72;
  const sha256 = computeDocumentSha256(metadata.filePath);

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
      warnings: [`Archivo no encontrado: ${metadata.filePath}`],
      metadata,
    };
  }

  const isDuplicate = Boolean(options.seenHashes?.has(sha256));
  if (isDuplicate) {
    warnings.push('Documento duplicado (SHA-256 ya procesado previamente).');
  }

  const binary = options.binary || process.env.LITEPARSE_BIN || 'lit';
  const runner =
    options.runCommand ||
    (async (bin: string, args: string[]) => {
      const res = await execFileAsync(bin, args, {
        timeout: 45_000,
        maxBuffer: 8 * 1024 * 1024,
      });
      return { stdout: res.stdout };
    });

  if (!options.runCommand) {
    const installed = await isLiteParseCliAvailable(binary);
    if (!installed) {
      return {
        engine: 'unavailable_fallback',
        modelId: 'llamaindex/OCRia-nano',
        status: 'runtime_unavailable',
        sha256,
        isDuplicate,
        markdownText: '',
        confidenceEstimate: 0,
        requiresHumanReview: true,
        warnings: [
          ...warnings,
          'LiteParse / OCRia-nano no está instalado en este entorno; no se realizó extracción OCR automática.',
        ],
        metadata,
      };
    }
  }

  try {
    const { stdout } = await runner(binary, [
      'parse',
      metadata.filePath,
      '--ocr-backend',
      'ocria-nano',
      '--format',
      'markdown',
    ]);
    const markdownText = (stdout || '').trim();
    const confidenceEstimate = estimateOcrTextConfidence(markdownText);
    const requiresHumanReview =
      confidenceEstimate < minConfidence || isDuplicate || markdownText.length < 40;
    if (confidenceEstimate < minConfidence) {
      warnings.push(
        `Confianza OCR estimada (${confidenceEstimate}) inferior al umbral (${minConfidence}).`
      );
    }
    return {
      engine: 'liteparse-ocria-nano',
      modelId: 'llamaindex/OCRia-nano',
      status: 'ok',
      sha256,
      isDuplicate,
      markdownText,
      confidenceEstimate,
      requiresHumanReview,
      warnings,
      metadata,
    };
  } catch (err) {
    return {
      engine: 'liteparse-ocria-nano',
      modelId: 'llamaindex/OCRia-nano',
      status: 'parse_error',
      sha256,
      isDuplicate,
      markdownText: '',
      confidenceEstimate: 0,
      requiresHumanReview: true,
      warnings: [
        ...warnings,
        `Error ejecutando LiteParse: ${err instanceof Error ? err.message : String(err)}`,
      ],
      metadata,
    };
  }
}

export interface OcrAuditEntry {
  processedAt: string;
  sha256: string | null;
  status: OcrExtractionResult['status'];
  confidenceEstimate: number;
  isDuplicate: boolean;
  requiresHumanReview: boolean;
  institution?: string;
}

export interface OcrAuditLog {
  totalProcessed: number;
  okCount: number;
  runtimeUnavailableCount: number;
  duplicateCount: number;
  avgConfidence: number;
  lastRunAt: string | null;
  recentRuns: OcrAuditEntry[];
}

export function appendOcrAuditRecord(
  repoRoot: string,
  result: OcrExtractionResult,
  options: { nowIso?: string } = {}
): OcrAuditLog {
  const logPath = resolve(repoRoot, 'data/ocr-audit-log.json');
  let prev: Partial<OcrAuditLog> = {};
  if (existsSync(logPath)) {
    try {
      prev = JSON.parse(readFileSync(logPath, 'utf-8')) as Partial<OcrAuditLog>;
    } catch {
      prev = {};
    }
  }

  const processedAt = options.nowIso || new Date().toISOString();
  const entry: OcrAuditEntry = {
    processedAt,
    sha256: result.sha256,
    status: result.status,
    confidenceEstimate: result.confidenceEstimate,
    isDuplicate: result.isDuplicate,
    requiresHumanReview: result.requiresHumanReview,
    ...(result.metadata.institution ? { institution: result.metadata.institution } : {}),
  };

  const prevTotal = Number(prev.totalProcessed ?? 0);
  const prevOk = Number(prev.okCount ?? 0);
  const prevUnavailable = Number(prev.runtimeUnavailableCount ?? 0);
  const prevDup = Number(prev.duplicateCount ?? 0);
  const prevAvgConf = Number(prev.avgConfidence ?? 0);

  const okCount = prevOk + (result.status === 'ok' ? 1 : 0);
  const avgConfidence =
    result.status === 'ok'
      ? Number(((prevAvgConf * prevOk + result.confidenceEstimate) / okCount).toFixed(2))
      : prevAvgConf;

  const recentRuns = [
    ...(Array.isArray(prev.recentRuns) ? prev.recentRuns : []),
    entry,
  ].slice(-25);

  const nextLog: OcrAuditLog = {
    totalProcessed: prevTotal + 1,
    okCount,
    runtimeUnavailableCount: prevUnavailable + (result.status === 'runtime_unavailable' ? 1 : 0),
    duplicateCount: prevDup + (result.isDuplicate ? 1 : 0),
    avgConfidence,
    lastRunAt: processedAt,
    recentRuns,
  };

  mkdirSync(dirname(logPath), { recursive: true });
  writeFileSync(logPath, JSON.stringify(nextLog, null, 2) + '\n', 'utf-8');
  return nextLog;
}
