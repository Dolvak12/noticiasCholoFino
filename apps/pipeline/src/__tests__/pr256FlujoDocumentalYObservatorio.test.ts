import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { resolveFbGraphVersion } from '../publish/metaGraph.js';
import { extraerDocumentosPdfSercop, fichaDe, type Registro } from '../ingest/sercop.js';
import { buildSercopDocumentCandidates, resolveSercopYearsForSync } from '../contratos.js';
import { harvestOfficialDocuments } from '../intelligence/officialDocumentHarvester.js';
import { auditPromisesTracker } from '../editorial/promisesTracker.js';
import { runAutonomousPulse } from '../runAutonomousPulse.js';

const REAL_CUENCA_RECORD: Registro = {
  ocid: 'ocds-5wno2w-SIE-ETAPA-2026-99-123456',
  buyer: {
    id: 'EC-RUC-0160050020001-123456',
    name: 'EMPRESA PUBLICA MUNICIPAL ETAPA EP',
  },
  parties: [
    {
      id: 'EC-RUC-0160050020001-123456',
      address: { region: 'AZUAY', locality: 'CUENCA' },
    },
  ],
  tender: {
    title: 'SIE-ETAPA-2026-99-123456',
    description: 'MEJORAMIENTO DE RED DE AGUA POTABLE EN LA PARROQUIA SAYAUSI DE CUENCA',
    procurementMethod: 'open',
    procurementMethodDetails: 'Subasta Inversa Electrónica',
    numberOfTenderers: 3,
    lots: [{ value: { amount: 250000 } }],
    documents: [
      {
        url: 'https://www.etapa.net.ec/docs/pliego-sayausi-2026.pdf',
        title: 'Pliego',
        format: 'application/pdf',
      },
      {
        url: 'https://malicious.example.com/fake.pdf',
        title: 'Tercero no oficial',
      },
    ],
  },
  awards: [
    {
      id: 'a1',
      date: '2026-11-12T10:00:00-05:00',
      value: { amount: 240000 },
      suppliers: [{ id: 'EC-RUC-0190078825001-111', name: 'CONSTRUCTORA ANDINA S.A.' }],
      documents: [
        {
          url: 'https://www.etapa.net.ec/docs/resolucion-adjudicacion.pdf',
          title: 'Resolución',
        },
      ],
    },
  ],
  contracts: [
    {
      awardID: 'a1',
      dateSigned: '2026-11-25T00:00:00-05:00',
      period: { endDate: '2027-06-30T00:00:00-05:00' },
    },
  ],
};

describe('PR #256 · Flujo documental, Observatorio vivo y Meta Graph v24.0', () => {
  it('resolveFbGraphVersion eleva versiones obsoletas (< v24) a v24.0 y respeta v25+', () => {
    assert.equal(resolveFbGraphVersion(undefined), 'v24.0');
    assert.equal(resolveFbGraphVersion('   '), 'v24.0');
    assert.equal(resolveFbGraphVersion('v22.0'), 'v24.0');
    assert.equal(resolveFbGraphVersion('v23.0'), 'v24.0');
    assert.equal(resolveFbGraphVersion('v24.0'), 'v24.0');
    assert.equal(resolveFbGraphVersion('v25.0'), 'v25.0');
  });

  it('extraerDocumentosPdfSercop y fichaDe agregan parroquia, enlace oficial y conteo de PDFs', () => {
    const pdfs = extraerDocumentosPdfSercop(REAL_CUENCA_RECORD);
    assert.equal(pdfs.length, 3);
    assert.ok(pdfs.includes('https://www.etapa.net.ec/docs/pliego-sayausi-2026.pdf'));
    assert.ok(pdfs.includes('https://www.etapa.net.ec/docs/resolucion-adjudicacion.pdf'));

    const ficha = fichaDe(REAL_CUENCA_RECORD)!;
    assert.ok(ficha);
    assert.equal(ficha.parroquia, 'Sayausí');
    assert.ok(ficha.fuenteOficialUrl?.includes('ocds-5wno2w-SIE-ETAPA-2026-99-123456'));
    assert.equal(ficha.documentosOficiales, 3);
  });

  it('resolveSercopYearsForSync incluye el año previo en Q1 y buildSercopDocumentCandidates filtra hosts no oficiales', () => {
    assert.deepEqual(resolveSercopYearsForSync('2027-01-02'), [2027, 2026]);
    assert.deepEqual(resolveSercopYearsForSync('2027-03-31'), [2027, 2026]);
    assert.deepEqual(resolveSercopYearsForSync('2027-04-01'), [2027]);

    const manifest = buildSercopDocumentCandidates(
      [
        {
          ocid: REAL_CUENCA_RECORD.ocid,
          codigo: 'SIE-ETAPA-2026-99',
          entidad: 'ETAPA EP',
          pdfUrls: extraerDocumentosPdfSercop(REAL_CUENCA_RECORD),
        },
      ],
      '2027-01-02T15:00:00Z'
    );
    assert.equal(manifest.totalContractsWithDocs, 1);
    assert.equal(manifest.totalPdfUrls, 2);
    assert.ok(manifest.records[0]!.pdfUrls.every((u) => u.startsWith('https://www.etapa.net.ec/')));
  });

  it('harvestOfficialDocuments lee sercopCandidatesPath, valida %PDF-, redacta LOPDP y guarda procedencia completa', async () => {
    const tmp = mkdtempSync(resolve(tmpdir(), 'cholofino-pr256-harv-'));
    try {
      const candPath = resolve(tmp, 'sercop-document-candidates.json');
      writeFileSync(
        candPath,
        JSON.stringify({
          updatedAt: '2027-01-02T15:00:00Z',
          totalContractsWithDocs: 1,
          totalPdfUrls: 1,
          records: [
            {
              ocid: REAL_CUENCA_RECORD.ocid,
              codigo: 'SIE-ETAPA-2026-99',
              entidad: 'ETAPA EP',
              pdfUrls: ['https://www.etapa.net.ec/docs/pliego-sayausi-2026.pdf'],
            },
          ],
        })
      );

      const persistedMetas: Array<Record<string, unknown>> = [];
      const fakePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF', 'latin1');

      const report = await harvestOfficialDocuments({
        sercopCandidatesPath: candPath,
        feedUrls: [],
        maxDocuments: 3,
        fetchImpl: (async () =>
          new Response(fakePdf, {
            status: 200,
            headers: {
              'content-type': 'application/pdf; charset=binary',
              'content-length': String(fakePdf.length),
            },
          })) as typeof fetch,
        analyzeImpl: async ({ filePath, sourceUrl, institution }) => ({
          engine: 'lightweight-pdf-zlib',
          modelId: 'llamaindex/OCRia-nano',
          status: 'ok',
          sha256: '',
          isDuplicate: false,
          markdownText:
            'Resolución ETAPA EP SIE-ETAPA-2026-99 adjudicación USD 240,000.00 fecha 2026-11-12 cédula 0102345678 RUC 0160050020001.',
          confidenceEstimate: 0.95,
          requiresHumanReview: false,
          warnings: [],
          metadata: { filePath, institution, sourceUrl },
        }),
        persistImpl: async (_ocr, opts) => {
          persistedMetas.push(opts?.extractedMeta ?? {});
          return { ok: true };
        },
      });

      assert.equal(report.discovered, 1);
      assert.equal(report.ingested, 1);
      assert.equal(persistedMetas.length, 1);
      const meta = persistedMetas[0]!;
      assert.equal(meta.sourceHost, 'www.etapa.net.ec');
      assert.equal(meta.institution, 'ETAPA EP');
      assert.equal(meta.provenanceVerified, true);
      assert.equal(meta.httpContentType, 'application/pdf');
      assert.equal(meta.byteLength, fakePdf.length);
      assert.equal(typeof meta.sha256, 'string');
      assert.equal((meta.sha256 as string).length, 64);
      assert.equal(typeof meta.fetchedAt, 'string');
      // Verificar que ninguna cédula personal pasó sin redactar
      assert.equal(JSON.stringify(meta).includes('0102345678'), false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('promisesTracker reporta asumenDate y sinAsumir reales de promesas.json y runAutonomousPulse dry-run funciona', async () => {
    const repoRoot = resolve(import.meta.dirname, '../../../..');
    const report = auditPromisesTracker(repoRoot, '2027-01-02');
    assert.equal(report.asumenDate, '2027-05-14');
    assert.equal(report.counts.total, 22);
    assert.equal(report.counts.sinAsumir, 22);
    assert.equal(report.counts.plazoVencido, 0);

    const pulse = await runAutonomousPulse({
      repoRoot,
      dryRun: true,
      skipInvestigar: true,
      skipTelegram: true,
      skipDocumentHarvest: true,
      skipSupervisor: true,
      skipCuencaGeo: true,
      todayEc: '2027-01-02',
    });
    assert.equal(pulse.ok, true);
    assert.equal(pulse.promises.sinAsumir, 22);
    assert.equal(pulse.promises.asumenDate, '2027-05-14');
    assert.ok(readFileSync(resolve(repoRoot, 'scripts/worker-loop.sh'), 'utf-8').includes('pipeline:contratos'));
  });
});
