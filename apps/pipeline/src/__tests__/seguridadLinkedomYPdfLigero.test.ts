import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { extractDocumentIntelligence } from '@cholofino/shared';
import { extractArticleTextAndImage } from '../ingest/enricher.js';
import {
  extractDigitalPdfTextFromBuffer,
  MIN_DIGITAL_TEXT_CHARS,
} from '../ingest/lightweightPdfExtractor.js';
import { loadOfficialDocumentForAnalysis } from '../parseOfficialDocument.js';
import {
  MAX_RAW_HTML_BYTES,
  prepareSafeHtmlInput,
  safeParseHtml,
} from '../security/safeHtmlParser.js';

const SRC_ROOT = resolve(import.meta.dirname, '..');

function buildPdfWithStreams(streams: Array<{ body: Buffer; flate?: boolean }>, extraDict = ''): Buffer {
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n', 'latin1')];
  if (extraDict) parts.push(Buffer.from(`1 0 obj << /Type /Catalog ${extraDict} >> endobj\n`, 'latin1'));
  streams.forEach((s, idx) => {
    const objNum = idx + 2;
    const payload = s.flate ? deflateSync(s.body) : s.body;
    const filter = s.flate ? '/Filter /FlateDecode ' : '';
    parts.push(
      Buffer.from(`${objNum} 0 obj << ${filter}/Length ${payload.byteLength} >>\nstream\n`, 'latin1')
    );
    parts.push(payload);
    parts.push(Buffer.from('\nendstream\nendobj\n', 'latin1'));
  });
  parts.push(Buffer.from('%%EOF\n', 'latin1'));
  return Buffer.concat(parts);
}

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (name === '__tests__') continue;
      out.push(...collectTsFiles(full));
    } else if (name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

describe('PR #238 — Seguridad linkedom (safeHtmlParser) y lector PDF digital ligero', () => {
  it('safeParseHtml parsea HTML editorial válido y limpia <script>/<svg> pesados', () => {
    const bigSvg = `<svg>${'<path d="M0 0"/>'.repeat(500)}</svg>`;
    const bigScript = `<script>${'var x = 1;'.repeat(500)}</script>`;
    const html = `<!doctype html><html><body>${bigScript}${bigSvg}<article><h1>Obra en Sayausí</h1><p>ETAPA EP confirmó la reparación de la red de agua potable en Sayausí para este lunes con cuadrillas técnicas permanentes.</p></article></body></html>`;

    const prep = prepareSafeHtmlInput(html);
    assert.equal(prep.safe, true);
    assert.equal(prep.html.includes('<script'), false);
    assert.equal(prep.html.includes('<svg'), false);

    const parsed = safeParseHtml(html);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.document.querySelector('h1')?.textContent, 'Obra en Sayausí');
    }

    const extracted = extractArticleTextAndImage(html, 'https://cuenca.gob.ec/nota');
    assert.ok(extracted.text.includes('Sayausí'));
  });

  it('safeParseHtml bloquea anidamiento profundo (>96) y HTML >2 MB sin caer; enricher hace fallback', () => {
    const deepHtml = `${'<div>'.repeat(250)}contenido profundo${'</div>'.repeat(250)}`;
    const deepRes = safeParseHtml(deepHtml);
    assert.equal(deepRes.ok, false);
    if (!deepRes.ok) assert.equal(deepRes.reason, 'html_nesting_too_deep');

    const withParagraph = `${deepHtml}<p>Comunicado oficial verificable de la entidad municipal de Cuenca sobre mantenimiento vial.</p>`;
    const fallback = extractArticleTextAndImage(withParagraph, 'https://cuenca.gob.ec/deep');
    assert.ok(fallback.text.includes('mantenimiento vial'));

    const hugeHtml = `<p>${'a'.repeat(MAX_RAW_HTML_BYTES + 100)}</p>`;
    const hugeRes = safeParseHtml(hugeHtml);
    assert.equal(hugeRes.ok, false);
    if (!hugeRes.ok) assert.equal(hugeRes.reason, 'raw_html_too_large');
  });

  it('guard estático: ningún archivo de producción importa linkedom fuera de security/safeHtmlParser.ts', () => {
    const files = collectTsFiles(SRC_ROOT);
    const offenders: string[] = [];
    for (const file of files) {
      if (file.replace(/\\/g, '/').endsWith('/security/safeHtmlParser.ts')) continue;
      const src = readFileSync(file, 'utf-8');
      if (/from\s+['"]linkedom['"]/.test(src)) {
        offenders.push(file);
      }
    }
    assert.deepEqual(offenders, []);
  });

  it('extractDigitalPdfTextFromBuffer extrae texto español (sin comprimir y /FlateDecode) para inteligencia documental', () => {
    const rawStream = Buffer.from(
      'BT /F1 12 Tf (ETAPA EP proceso SIE-ETAPA-2026-015 en la parroquia Sayaus\\355 por $125,450.50 con fecha 2026-12-01.) Tj ET',
      'latin1'
    );

    const uncompressedPdf = buildPdfWithStreams([{ body: rawStream, flate: false }]);
    const r1 = extractDigitalPdfTextFromBuffer(uncompressedPdf);
    assert.equal(r1.status, 'ok');
    assert.equal(r1.isLikelyScanned, false);
    assert.ok(r1.text.includes('Sayausí'));
    assert.ok(r1.text.includes('SIE-ETAPA-2026-015'));

    const compressedPdf = buildPdfWithStreams([{ body: rawStream, flate: true }]);
    const r2 = extractDigitalPdfTextFromBuffer(compressedPdf);
    assert.equal(r2.status, 'ok');
    assert.equal(r2.flateStreamsDecoded, 1);
    assert.ok(r2.text.includes('$125,450.50'));

    const intel = extractDocumentIntelligence(r2.text);
    assert.ok(intel.institutions.includes('ETAPA EP'));
    assert.ok(intel.territoryIds.includes('sayausi'));
    assert.ok(intel.contractCodes.includes('SIE-ETAPA-2026-015'));
    assert.ok(intel.amountsUsd.includes(125450.5));
    assert.ok(intel.dates.includes('2026-12-01'));
  });

  it('detecta PDF escaneado, PDF cifrado y aplica límite anti-zip-bomb', () => {
    const scannedPdf = buildPdfWithStreams([
      { body: Buffer.from('binary image bytes', 'latin1'), flate: false },
    ]);
    const scanned = extractDigitalPdfTextFromBuffer(scannedPdf);
    assert.equal(scanned.status, 'scanned_needs_ocr');
    assert.equal(scanned.isLikelyScanned, true);
    assert.equal(scanned.text, '');
    assert.ok(scanned.text.length < MIN_DIGITAL_TEXT_CHARS);

    const encryptedPdf = buildPdfWithStreams([], '/Encrypt 9 0 R');
    const enc = extractDigitalPdfTextFromBuffer(encryptedPdf);
    assert.equal(enc.status, 'encrypted_pdf');

    const bombStream = Buffer.from(`BT (${'X'.repeat(5000)}) Tj ET`, 'latin1');
    const bombPdf = buildPdfWithStreams([{ body: bombStream, flate: true }]);
    const bounded = extractDigitalPdfTextFromBuffer(bombPdf, { maxStreamInflateBytes: 128 });
    assert.notEqual(bounded.status, 'ok');
    assert.ok(bounded.warnings.some((w) => w.includes('FlateDecode')));
  });

  it('loadOfficialDocumentForAnalysis usa fallback lightweight-pdf-zlib si OCRia-nano no está instalado', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'cholofino-pdf-'));
    try {
      const pdfPath = join(tmp, 'resolucion-etapa.pdf');
      const stream = Buffer.from(
        'BT (Municipio de Cuenca y ETAPA EP contrato SIE-ETAPA-2026-777 por $48,200.00 en Ricaurte.) Tj ET',
        'latin1'
      );
      writeFileSync(pdfPath, buildPdfWithStreams([{ body: stream, flate: true }]));

      const prevBin = process.env.LITEPARSE_BIN;
      process.env.LITEPARSE_BIN = 'binario-inexistente-cholofino-test';
      try {
        const res = await loadOfficialDocumentForAnalysis({
          filePath: pdfPath,
          institution: 'ETAPA EP',
        });
        assert.equal(res.status, 'ok');
        assert.equal(res.engine, 'lightweight-pdf-zlib');
        assert.equal(res.requiresHumanReview, true);
        assert.ok(res.sha256 && res.sha256.length === 64);
        assert.ok(res.markdownText.includes('SIE-ETAPA-2026-777'));
      } finally {
        if (prevBin === undefined) delete process.env.LITEPARSE_BIN;
        else process.env.LITEPARSE_BIN = prevBin;
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
