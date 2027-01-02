import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { sanitizeDocumentExtractedMeta } from '@cholofino/shared';
import {
  analyzeOfficialDocumentText,
  loadOfficialDocumentForAnalysis,
} from '../parseOfficialDocument.js';
import type { OcrExtractionResult } from '../ingest/ocrDocumentParser.js';
import { recordDocumentRegistryEntry } from '../store/intelligenceDb.js';

export const ALLOWED_OFFICIAL_PDF_HOSTS: readonly string[] = [
  'www.cuenca.gob.ec',
  'cuenca.gob.ec',
  'www.azuay.gob.ec',
  'azuay.gob.ec',
  'www.etapa.net.ec',
  'etapa.net.ec',
  'www.emov.gob.ec',
  'emov.gob.ec',
  'datosabiertos.compraspublicas.gob.ec',
  'www.compraspublicas.gob.ec',
  'www.contraloria.gob.ec',
];

const ALLOWED_HOST_SET = new Set(ALLOWED_OFFICIAL_PDF_HOSTS);
export const MAX_OFFICIAL_PDF_BYTES = 4 * 1024 * 1024;
export const DEFAULT_HARVEST_TIMEOUT_MS = 8_000;
export const DEFAULT_MAX_HARVEST_DOCS = 5;

const DEFAULT_OFFICIAL_FEED_URLS: readonly string[] = [
  'https://www.azuay.gob.ec/feed/',
  'https://www.etapa.net.ec/feed',
];

export interface HarvestCandidate {
  url: string;
  institution?: string;
}

export interface HarvestOfficialDocumentsReport {
  discovered: number;
  attempted: number;
  ingested: number;
  skipped: number;
  errors: string[];
  sha256s: string[];
}

export interface HarvestOfficialDocumentsOptions {
  candidates?: readonly HarvestCandidate[];
  feedUrls?: readonly string[];
  sercopRecords?: readonly unknown[];
  sercopCandidatesPath?: string;
  maxDocuments?: number;
  timeoutMs?: number;
  maxBytes?: number;
  fetchImpl?: typeof fetch;
  analyzeImpl?: (params: {
    filePath: string;
    institution?: string;
    sourceUrl?: string;
    documentDate?: string;
  }) => Promise<OcrExtractionResult>;
  persistImpl?: (
    ocrResult: OcrExtractionResult,
    options?: { extractedMeta?: Record<string, unknown> }
  ) => Promise<{ ok: boolean; reason?: string }>;
}

/**
 * Permite únicamente HTTPS hacia hosts oficiales de Cuenca/Azuay/Ecuador, bloqueando IPs privadas,
 * localhost, credenciales embebidas y redirecciones hacia dominios terceros.
 */
export function isAllowedOfficialPdfUrl(rawUrl: string): boolean {
  const clean = String(rawUrl || '').trim();
  if (!clean || clean.length > 600) return false;
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) ||
    host.startsWith('[') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return false;
  }
  return ALLOWED_HOST_SET.has(host);
}

function guessInstitutionFromUrl(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes('etapa')) return 'ETAPA EP';
    if (host.includes('emov')) return 'EMOV EP';
    if (host.includes('cuenca.gob.ec')) return 'Municipio de Cuenca';
    if (host.includes('azuay.gob.ec')) return 'Prefectura del Azuay';
    if (host.includes('compraspublicas')) return 'SERCOP';
    if (host.includes('contraloria')) return 'Contraloría General del Estado';
    return host;
  } catch {
    return 'Institución pública';
  }
}

export function discoverOfficialPdfUrlsFromFeedXml(xml: string, baseUrl: string): string[] {
  if (!xml || typeof xml !== 'string') return [];
  const found = new Set<string>();
  const rawMatches = xml.matchAll(/(?:href|url)=["']([^"']+\.pdf(?:\?[^"']*)?)["']|>(https?:\/\/[^<\s]+\.pdf(?:\?[^<\s]*)?)</gi);
  for (const m of rawMatches) {
    const raw = (m[1] || m[2] || '').trim().replace(/&amp;/g, '&');
    if (!raw) continue;
    try {
      const absolute = new URL(raw, baseUrl).toString();
      if (isAllowedOfficialPdfUrl(absolute)) {
        found.add(absolute);
      }
    } catch {
      // ignorar URL inválida
    }
  }
  return [...found];
}

export function discoverOfficialPdfUrlsFromSercopRecords(records: readonly unknown[]): string[] {
  const found = new Set<string>();

  const walk = (node: unknown, depth: number): void => {
    if (!node || depth > 6) return;
    if (typeof node === 'string') {
      const trimmed = node.trim();
      if (/\.pdf(?:\?|$)/i.test(trimmed) && isAllowedOfficialPdfUrl(trimmed)) {
        found.add(trimmed);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      for (const val of Object.values(node as Record<string, unknown>)) {
        walk(val, depth + 1);
      }
    }
  };

  for (const rec of records) {
    walk(rec, 0);
  }
  return [...found];
}

function hasPdfMagicBytes(buf: Buffer): boolean {
  return buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-';
}

/**
 * Recolecta, valida (%PDF-, <= 4 MB, host oficial), analiza (zlib/Gemini + LOPDP) y registra
 * metadatos de PDFs oficiales en `documents_registry` de forma fail-open e idempotente por SHA-256.
 */
export async function harvestOfficialDocuments(
  options: HarvestOfficialDocumentsOptions = {}
): Promise<HarvestOfficialDocumentsReport> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const analyzeImpl = options.analyzeImpl ?? loadOfficialDocumentForAnalysis;
  const persistImpl = options.persistImpl ?? recordDocumentRegistryEntry;
  const maxDocuments = Math.max(1, Math.min(10, options.maxDocuments ?? DEFAULT_MAX_HARVEST_DOCS));
  const timeoutMs = Math.max(1_000, Math.min(15_000, options.timeoutMs ?? DEFAULT_HARVEST_TIMEOUT_MS));
  const maxBytes = Math.max(1024, Math.min(MAX_OFFICIAL_PDF_BYTES, options.maxBytes ?? MAX_OFFICIAL_PDF_BYTES));

  const errors: string[] = [];
  const candidateMap = new Map<string, HarvestCandidate>();

  for (const c of options.candidates ?? []) {
    if (isAllowedOfficialPdfUrl(c.url)) {
      candidateMap.set(c.url, {
        url: c.url,
        institution: c.institution ?? guessInstitutionFromUrl(c.url),
      });
    } else {
      errors.push('blocked_disallowed_url');
    }
  }

  let sercopSources: readonly unknown[] = options.sercopRecords ?? [];
  if (sercopSources.length === 0 && options.sercopCandidatesPath && existsSync(options.sercopCandidatesPath)) {
    try {
      const parsed = JSON.parse(readFileSync(options.sercopCandidatesPath, 'utf-8')) as {
        records?: unknown[];
      };
      if (Array.isArray(parsed.records)) {
        sercopSources = parsed.records;
      }
    } catch {
      errors.push('sercop_candidates_parse_error');
    }
  }

  if (sercopSources.length > 0) {
    for (const url of discoverOfficialPdfUrlsFromSercopRecords(sercopSources)) {
      if (!candidateMap.has(url)) {
        candidateMap.set(url, { url, institution: guessInstitutionFromUrl(url) });
      }
    }
  }

  const feedsToCheck =
    options.candidates !== undefined ? (options.feedUrls ?? []) : (options.feedUrls ?? DEFAULT_OFFICIAL_FEED_URLS);
  for (const feedUrl of feedsToCheck) {
    if (!isAllowedOfficialPdfUrl(feedUrl)) continue;
    try {
      const res = await fetchImpl(feedUrl, {
        headers: { 'User-Agent': 'CholofinoBot/1.0 (+https://cholofino.com)' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) continue;
      const xml = await res.text();
      for (const pdfUrl of discoverOfficialPdfUrlsFromFeedXml(xml, feedUrl)) {
        if (!candidateMap.has(pdfUrl)) {
          candidateMap.set(pdfUrl, { url: pdfUrl, institution: guessInstitutionFromUrl(pdfUrl) });
        }
      }
    } catch (err) {
      const kind = err instanceof Error ? err.name : 'network_error';
      errors.push(`feed_${kind}`);
    }
  }

  const targets = [...candidateMap.values()].slice(0, maxDocuments);
  const sha256s: string[] = [];
  let attempted = 0;
  let ingested = 0;
  let skipped = 0;
  const workDir = mkdtempSync(resolve(tmpdir(), 'cholofino-pdf-harvest-'));

  try {
    for (let idx = 0; idx < targets.length; idx += 1) {
      const target = targets[idx]!;
      attempted += 1;

      if (!isAllowedOfficialPdfUrl(target.url)) {
        skipped += 1;
        errors.push('blocked_disallowed_url');
        continue;
      }

      try {
        const res = await fetchImpl(target.url, {
          headers: {
            Accept: 'application/pdf,application/octet-stream;q=0.9',
            'User-Agent': 'CholofinoBot/1.0 (+https://cholofino.com)',
          },
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (!res.ok) {
          skipped += 1;
          errors.push(`http_${res.status}`);
          continue;
        }

        const contentLength = Number(res.headers.get('content-length') || 0);
        if (Number.isFinite(contentLength) && contentLength > maxBytes) {
          skipped += 1;
          errors.push('too_large_header');
          continue;
        }

        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > maxBytes) {
          skipped += 1;
          errors.push('too_large_body');
          continue;
        }
        if (!hasPdfMagicBytes(buf)) {
          skipped += 1;
          errors.push('not_pdf_magic');
          continue;
        }

        const sha256 = createHash('sha256').update(buf).digest('hex');
        const tmpFile = resolve(workDir, `doc_${idx}_${sha256.slice(0, 12)}.pdf`);
        writeFileSync(tmpFile, buf);

        const institution = target.institution ?? guessInstitutionFromUrl(target.url);
        const rawOcr = await analyzeImpl({
          filePath: tmpFile,
          institution,
          sourceUrl: target.url,
        });

        const analysis = rawOcr.markdownText.trim()
          ? analyzeOfficialDocumentText(rawOcr.markdownText, {
              institution,
              ...(rawOcr.metadata.documentDate ? { documentDate: rawOcr.metadata.documentDate } : {}),
            })
          : null;

        const safeMeta = analysis
          ? sanitizeDocumentExtractedMeta(analysis.intel)
          : { modelId: rawOcr.modelId, warningsCount: rawOcr.warnings.length };

        const finalOcr: OcrExtractionResult = {
          ...rawOcr,
          sha256: rawOcr.sha256 || sha256,
          requiresHumanReview: analysis ? analysis.forceHumanReview || rawOcr.requiresHumanReview : rawOcr.requiresHumanReview,
          metadata: {
            ...rawOcr.metadata,
            institution,
            sourceUrl: target.url,
          },
        };

        const sourceHost = (() => {
          try {
            return new URL(target.url).hostname.toLowerCase();
          } catch {
            return '';
          }
        })();
        const fetchedAt = new Date().toISOString();
        const httpContentType = String(res.headers.get('content-type') || 'application/pdf').split(';')[0]!.trim();

        const persistRes = await persistImpl(finalOcr, {
          extractedMeta: {
            ...safeMeta,
            source: 'autonomous_pdf_harvester',
            sourceHost,
            sourceUrl: target.url,
            institution,
            sha256: finalOcr.sha256 || sha256,
            byteLength: buf.length,
            bytes: buf.length,
            httpContentType,
            fetchedAt,
            provenanceVerified: true,
            warningsCount: finalOcr.warnings.length + (analysis?.warnings.length ?? 0),
          },
        });

        if (persistRes.ok) {
          ingested += 1;
          sha256s.push(finalOcr.sha256 || sha256);
        } else {
          skipped += 1;
          errors.push(`persist_${persistRes.reason ?? 'err'}`);
        }
      } catch (err) {
        skipped += 1;
        const kind = err instanceof Error ? err.name : 'network_error';
        errors.push(`fetch_${kind}`);
      }
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }

  return {
    discovered: candidateMap.size,
    attempted,
    ingested,
    skipped,
    errors,
    sha256s,
  };
}
