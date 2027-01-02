import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import sharp from 'sharp';
import {
  extractTextWithGeminiVisionOcr,
  MAX_VISION_OCR_BYTES,
} from '../ingest/geminiVisionOcrOffload.js';
import { loadOfficialDocumentForAnalysis } from '../parseOfficialDocument.js';
import {
  computePerceptualDHash,
  findPerceptualDuplicates,
  hammingDistanceHex64,
  verifyMediaDeepOsint,
} from '../media/osintMediaVerifier.js';

describe('Destilación PR #245 · OCR multimodal offload + OSINT perceptual dHash', () => {
  it('extractTextWithGeminiVisionOcr valida missing_api_key, límite >4MB y no filtra GEMINI_API_KEY', async () => {
    const fakePdf = Buffer.from('%PDF-1.4\n%escaneado\n%%EOF', 'latin1');

    const noKey = await extractTextWithGeminiVisionOcr(
      { buffer: fakePdf, mimeType: 'application/pdf' },
      { apiKey: '' }
    );
    assert.equal(noKey.ok, false);
    assert.equal(noKey.status, 'missing_api_key');

    let called = false;
    const huge = Buffer.alloc(MAX_VISION_OCR_BYTES + 10, 0x20);
    const tooBig = await extractTextWithGeminiVisionOcr(
      { buffer: huge, mimeType: 'application/pdf' },
      {
        apiKey: 'secret_never_leak',
        fetchImpl: (async () => {
          called = true;
          return new Response('{}', { status: 200 });
        }) as typeof fetch,
      }
    );
    assert.equal(tooBig.status, 'file_too_large');
    assert.equal(called, false);

    // Error con fuga de API key -> debe quedar redactado
    const failRes = await extractTextWithGeminiVisionOcr(
      { buffer: fakePdf, mimeType: 'application/pdf' },
      {
        apiKey: 'gem_key_secret_999',
        models: ['gemini-2.5-flash'],
        fetchImpl: (async () => {
          throw new Error('boom gem_key_secret_999 timeout');
        }) as typeof fetch,
      }
    );
    assert.equal(failRes.ok, false);
    assert.equal(failRes.status, 'api_error');
    assert.equal(failRes.warnings.join(' ').includes('gem_key_secret_999'), false);

    // Caso feliz: envía inline_data correcto y temperature=0
    let capturedBody: Record<string, unknown> | null = null;
    const okRes = await extractTextWithGeminiVisionOcr(
      { buffer: fakePdf, mimeType: 'application/pdf', institution: 'ETAPA EP' },
      {
        apiKey: 'gem_key_ok_123',
        models: ['gemini-2.5-flash'],
        fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
          capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ text: '# Resolución\nSIE-ETAPA-2027-001 USD 45,000.00' }],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }) as typeof fetch,
      }
    );
    assert.equal(okRes.ok, true);
    assert.equal(okRes.modelUsed, 'gemini-2.5-flash');
    assert.ok(okRes.markdownText.includes('SIE-ETAPA-2027-001'));
    assert.equal(
      (capturedBody as unknown as { generationConfig?: { temperature?: number } })?.generationConfig
        ?.temperature,
      0
    );
    const parts = (
      capturedBody as unknown as {
        contents?: Array<{ parts?: Array<{ inline_data?: { mime_type?: string } }> }>;
      }
    )?.contents?.[0]?.parts;
    assert.equal(parts?.[1]?.inline_data?.mime_type, 'application/pdf');
  });

  it('loadOfficialDocumentForAnalysis activa gemini-vision-ocr-offload en PDF escaneado sin capa de texto', async () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'cholofino-pr245-ocr-'));
    try {
      const pdfPath = resolve(dir, 'escaneado.pdf');
      // PDF mínimo válido sin operadores de texto Tj/TJ
      writeFileSync(pdfPath, Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF', 'latin1'));

      const result = await loadOfficialDocumentForAnalysis(
        { filePath: pdfPath, institution: 'EMOV EP' },
        {
          apiKey: 'gem_test_scan',
          visionModels: ['gemini-2.5-flash'],
          visionFetchImpl: (async () =>
            new Response(
              JSON.stringify({
                candidates: [
                  {
                    content: {
                      parts: [
                        {
                          text: 'Contrato SIE-EMOV-2027-044 adjudicado por $128,500.00 en Cuenca el 2027-01-01 para señalización vial.',
                        },
                      ],
                    },
                  },
                ],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            )) as typeof fetch,
        }
      );

      assert.equal(result.status, 'ok');
      assert.equal(result.engine, 'gemini-vision-ocr-offload');
      assert.equal(result.requiresHumanReview, true);
      assert.ok(result.markdownText.includes('SIE-EMOV-2027-044'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('computePerceptualDHash y verifyMediaDeepOsint detectan duplicados redimensionados y omiten distintos', async () => {
    // Imagen A: gradiente horizontal 64x64
    const pixelsA = Buffer.alloc(64 * 64 * 3);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const idx = (y * 64 + x) * 3;
        const v = Math.round((x / 63) * 255);
        pixelsA[idx] = v;
        pixelsA[idx + 1] = v;
        pixelsA[idx + 2] = v;
      }
    }
    const imgA = await sharp(pixelsA, { raw: { width: 64, height: 64, channels: 3 } })
      .png()
      .toBuffer();
    const imgAResizedJpeg = await sharp(imgA).resize(32, 32).jpeg({ quality: 60 }).toBuffer();

    // Imagen B: gradiente inverso 64x64 (completamente distinto)
    const pixelsB = Buffer.alloc(64 * 64 * 3);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const idx = (y * 64 + x) * 3;
        const v = 255 - Math.round((x / 63) * 255);
        pixelsB[idx] = v;
        pixelsB[idx + 1] = v;
        pixelsB[idx + 2] = v;
      }
    }
    const imgB = await sharp(pixelsB, { raw: { width: 64, height: 64, channels: 3 } })
      .png()
      .toBuffer();

    const hashA = await computePerceptualDHash(imgA);
    const hashAResized = await computePerceptualDHash(imgAResizedJpeg);
    const hashB = await computePerceptualDHash(imgB);

    assert.ok(hashA && /^[0-9a-f]{16}$/.test(hashA));
    assert.ok(hashAResized && /^[0-9a-f]{16}$/.test(hashAResized));
    assert.ok(hashB && /^[0-9a-f]{16}$/.test(hashB));

    assert.ok(hammingDistanceHex64(hashA, hashAResized) <= 4);
    assert.ok(hammingDistanceHex64(hashA, hashB) > 12);

    const dupes = findPerceptualDuplicates(hashAResized, [
      { id: 'img-a', dhash: hashA, label: 'Foto archivo 2025' },
      { id: 'img-b', dhash: hashB, label: 'Otra foto' },
    ]);
    assert.equal(dupes.length, 1);
    assert.equal(dupes[0]!.id, 'img-a');

    const report = await verifyMediaDeepOsint(imgAResizedJpeg, {
      filename: 'whatsapp-reenviado.jpg',
      knownHashes: [{ id: 'img-a', dhash: hashA, label: 'Foto archivo 2025' }],
      enableGeminiVision: true,
      apiKey: 'gem_vision_osint_test',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: 'Sin marcas de agua visibles; compresión JPEG estándar.' }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch,
    });

    assert.ok(report.flags.includes('recycled_visual_match'));
    assert.equal(report.verdict, 'revisar');
    assert.equal(report.aiVisualHeuristic.checked, true);
    assert.ok(report.verificationLinks.googleLens.startsWith('https://'));
  });
});
