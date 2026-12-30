import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { appendOcrAuditRecord } from '../ingest/ocrDocumentParser.js';
import { syncVideoBrandMemoryFromInsights } from '../media/videoLearningSummary.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

describe('PR #146 — Lazo cerrado de aprendizaje de vídeo, auditoría OCR y SEO /videos/', () => {
  it('syncVideoBrandMemoryFromInsights actualiza pacing/J-cut, preserva captions.wordsPerChunk y es idempotente', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'cf-pr146-vid-'));
    try {
      mkdirSync(join(tmp, 'data'), { recursive: true });
      writeFileSync(
        join(tmp, 'data/video-insights.json'),
        JSON.stringify({
          updatedAt: '2026-12-19T23:00:00Z',
          summary: {
            reelsAnalyzed: 31,
            avgDurationSec: 32.4,
            avgWatchSec: 5.1,
            avgRetention3sPct: 99.3,
            avgRetention10sPct: 28.0,
            avgCompletionPct: 13.9,
            avgReplayRatePct: 9.0,
          },
        }),
        'utf-8'
      );
      writeFileSync(
        join(tmp, 'data/video-brand-memory.json'),
        JSON.stringify({
          version: 1,
          pacing: { hookMaxSec: 2.8, scene2Ratio: 0.36 },
          audio: { enableSidechainDucking: true },
          captions: { wordsPerChunk: 3 },
          feedbackLog: [],
        }),
        'utf-8'
      );

      const first = syncVideoBrandMemoryFromInsights(tmp, { nowIso: '2026-12-20T00:00:00Z' });
      assert.equal(first.updated, true);
      assert.equal(first.reason, 'synced');
      assert.ok(first.appliedAdjustments.length >= 2);

      const saved = JSON.parse(readFileSync(join(tmp, 'data/video-brand-memory.json'), 'utf-8'));
      assert.equal(saved.captions.wordsPerChunk, 3);
      assert.equal(saved.pacing.scene2Ratio, 0.32);
      assert.equal(saved.pacing.jCutPreRollSec, 0.18);
      assert.equal(saved.audio.enableJCutOverlap, true);
      assert.equal(saved.feedbackLog.length, 1);

      const second = syncVideoBrandMemoryFromInsights(tmp, { nowIso: '2026-12-20T01:00:00Z' });
      assert.equal(second.updated, false);
      assert.equal(second.reason, 'already_synced');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('appendOcrAuditRecord guarda estadísticas acotadas sin almacenar texto crudo del documento', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'cf-pr146-ocr-'));
    try {
      const secretBody = 'TEXTO CONFIDENCIAL DEL BOLETIN PDF QUE NO DEBE GUARDARSE';
      appendOcrAuditRecord(
        tmp,
        {
          engine: 'liteparse-ocria-nano',
          modelId: 'llamaindex/OCRia-nano',
          status: 'ok',
          sha256: 'abc123',
          isDuplicate: false,
          markdownText: secretBody,
          confidenceEstimate: 0.88,
          requiresHumanReview: false,
          warnings: [],
          metadata: { filePath: '/tmp/boletin.pdf', institution: 'ETAPA EP' },
        },
        { nowIso: '2026-12-20T00:10:00Z' }
      );
      const log2 = appendOcrAuditRecord(
        tmp,
        {
          engine: 'unavailable_fallback',
          modelId: 'llamaindex/OCRia-nano',
          status: 'runtime_unavailable',
          sha256: 'def456',
          isDuplicate: true,
          markdownText: '',
          confidenceEstimate: 0,
          requiresHumanReview: true,
          warnings: [],
          metadata: { filePath: '/tmp/oficio.pdf' },
        },
        { nowIso: '2026-12-20T00:20:00Z' }
      );
      assert.equal(log2.totalProcessed, 2);
      assert.equal(log2.okCount, 1);
      assert.equal(log2.runtimeUnavailableCount, 1);
      assert.equal(log2.duplicateCount, 1);
      assert.equal(log2.avgConfidence, 0.88);
      const raw = readFileSync(join(tmp, 'data/ocr-audit-log.json'), 'utf-8');
      assert.equal(raw.includes(secretBody), false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('videos/index.astro protege los enlaces /videos/${slug}/ con hasWatchPage', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/videos/index.astro'), 'utf-8');
    assert.ok(src.includes('hasWatchPage: boolean'));
    // La lista sale solo de notas con video propio, que siempre tienen su página.
    assert.ok(src.includes('if (!art.nativeVideoUrl) continue;'));
    assert.equal(src.match(/nativeReels\.push\(/g)?.length, 1);
    assert.ok(src.includes('reel.hasWatchPage ? `/videos/${reel.slug}/` : reel.articleHref'));
    assert.ok(src.includes('{reel.hasWatchPage && ('));
  });

  it('estado/index.astro renderiza la tarjeta OCR Documental (OCRia-nano) sin define:vars', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/estado/index.astro'), 'utf-8');
    assert.ok(src.includes('OCR Documental (OCRia-nano)'));
    assert.ok(src.includes('snapshot.ocr'));
    assert.equal(src.includes('define:vars'), false);
  });
});
