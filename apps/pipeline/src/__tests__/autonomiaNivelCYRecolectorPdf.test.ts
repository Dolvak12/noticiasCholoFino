import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  canPublishDossierAutonomously,
  canPublishWithSupervisorGate,
  InvestigationDossierSchema,
} from '@cholofino/shared';
import * as telegramWebhookMod from '../../../../api/telegram-webhook.js';
import {
  ExternalJudgeUnavailableError,
  type LLMProvider,
} from '../ai/provider.js';
import {
  auditDossierWithCrossModelSupervisor,
  evaluateNivelCDeterministicSafety,
} from '../editorial/nivelCSupervisorAgent.js';
import {
  discoverOfficialPdfUrlsFromFeedXml,
  discoverOfficialPdfUrlsFromSercopRecords,
  harvestOfficialDocuments,
  isAllowedOfficialPdfUrl,
} from '../intelligence/officialDocumentHarvester.js';
import {
  loadApprovedInvestigationDossiers,
  resetApprovedDossierInboxWarningsForTest,
} from '../ingest/approvedDossierInbox.js';
import { resetIntelligenceDbWarningsForTest } from '../store/intelligenceDb.js';

type HandlerFn = (req: unknown, res: unknown) => Promise<unknown>;

function resolveHandler(mod: unknown): HandlerFn {
  const m = mod as { default?: unknown };
  if (typeof m.default === 'function') return m.default as HandlerFn;
  if (m.default && typeof (m.default as { default?: unknown }).default === 'function') {
    return (m.default as { default: HandlerFn }).default;
  }
  throw new Error('No se pudo resolver default handler');
}

function createMockRes() {
  let statusCode = 200;
  let body: Record<string, unknown> = {};
  const res = {
    status(c: number) {
      statusCode = c;
      return res;
    },
    json(p: unknown) {
      body = (p && typeof p === 'object' ? p : { value: p }) as Record<string, unknown>;
      return res;
    },
  };
  return { res, getStatus: () => statusCode, getBody: () => body };
}

const tgHandler = resolveHandler(telegramWebhookMod);
const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_ENV = {
  SUPABASE_URL: process.env.SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
  TELEGRAM_ADMIN_CHAT_ID: process.env.TELEGRAM_ADMIN_CHAT_ID,
  TELEGRAM_WEBHOOK_SECRET: process.env.TELEGRAM_WEBHOOK_SECRET,
};

const DOSSIER_ID = 'aaaa1111-2222-3333-4444-555555555555';
const ADMIN_CHAT = '777000111';
const HOOK_SECRET = 'hook_secret_pr250';

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  for (const [k, v] of Object.entries(ORIGINAL_ENV)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetApprovedDossierInboxWarningsForTest();
  resetIntelligenceDbWarningsForTest();
});

describe('PR #250 — Autonomía Nivel C blindada (Opción 2) y recolector automático de PDFs oficiales', () => {
  it('isAllowedOfficialPdfUrl acepta solo HTTPS en allowlist oficial y bloquea SSRF/terceros', () => {
    assert.equal(isAllowedOfficialPdfUrl('https://www.cuenca.gob.ec/resolucion-2027.pdf'), true);
    assert.equal(isAllowedOfficialPdfUrl('https://www.etapa.net.ec/boletin.pdf'), true);
    assert.equal(
      isAllowedOfficialPdfUrl('https://datosabiertos.compraspublicas.gob.ec/doc/pliego.pdf'),
      true
    );
    assert.equal(isAllowedOfficialPdfUrl('http://www.cuenca.gob.ec/insecure.pdf'), false);
    assert.equal(isAllowedOfficialPdfUrl('https://evil.example.com/fake.pdf'), false);
    assert.equal(isAllowedOfficialPdfUrl('https://127.0.0.1/secret.pdf'), false);
    assert.equal(isAllowedOfficialPdfUrl('https://169.254.169.254/latest/meta-data'), false);
    assert.equal(isAllowedOfficialPdfUrl('https://user:pass@www.cuenca.gob.ec/a.pdf'), false);
  });

  it('descubre URLs PDF desde XML y registros SERCOP filtrando hosts no oficiales', () => {
    const xml = `
      <rss><channel>
        <item><enclosure url="https://www.etapa.net.ec/docs/acta-2027.pdf" type="application/pdf" /></item>
        <item><link>https://sitio-ajeno.com/malware.pdf</link></item>
        <item><a href="/docs/informe-vial.pdf">Informe</a></item>
      </channel></rss>
    `;
    const fromXml = discoverOfficialPdfUrlsFromFeedXml(xml, 'https://www.cuenca.gob.ec/feed/');
    assert.ok(fromXml.includes('https://www.etapa.net.ec/docs/acta-2027.pdf'));
    assert.ok(fromXml.includes('https://www.cuenca.gob.ec/docs/informe-vial.pdf'));
    assert.equal(fromXml.some((u) => u.includes('sitio-ajeno')), false);

    const fromSercop = discoverOfficialPdfUrlsFromSercopRecords([
      { tender: { documents: [{ url: 'https://datosabiertos.compraspublicas.gob.ec/p1.pdf' }] } },
      { other: 'https://atacante.io/x.pdf' },
    ]);
    assert.deepEqual(fromSercop, ['https://datosabiertos.compraspublicas.gob.ec/p1.pdf']);
  });

  it('harvestOfficialDocuments rechaza > 4 MB y no-PDF, extrae PDF válido y redacta cédulas LOPDP', async () => {
    const persisted: Array<{ sha256: string | null; meta?: Record<string, unknown> }> = [];
    const fakePdf = Buffer.from('%PDF-1.4\nETAPA EP contrato 2027\n%%EOF', 'latin1');

    const report = await harvestOfficialDocuments({
      candidates: [
        { url: 'https://www.etapa.net.ec/valido.pdf', institution: 'ETAPA EP' },
        { url: 'https://www.cuenca.gob.ec/no-es-pdf.pdf', institution: 'Municipio de Cuenca' },
        { url: 'https://www.azuay.gob.ec/pesado.pdf', institution: 'Prefectura del Azuay' },
        { url: 'https://sitio-externo.test/bloqueado.pdf' },
      ],
      fetchImpl: (async (url: string | URL | Request) => {
        const s = String(url);
        if (s.includes('valido.pdf')) {
          return new Response(fakePdf, {
            status: 200,
            headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(fakePdf.length) },
          });
        }
        if (s.includes('no-es-pdf.pdf')) {
          return new Response('<html>not a pdf</html>', { status: 200 });
        }
        if (s.includes('pesado.pdf')) {
          return new Response('', {
            status: 200,
            headers: { 'Content-Length': String(5 * 1024 * 1024) },
          });
        }
        return new Response('', { status: 404 });
      }) as typeof fetch,
      analyzeImpl: async ({ filePath, sourceUrl, institution }) => ({
        engine: 'lightweight-pdf-zlib',
        modelId: 'llamaindex/OCRia-nano',
        status: 'ok',
        sha256: 'abc123def4567890abc123def4567890',
        isDuplicate: false,
        markdownText:
          'Resolución SIE-ETAPA-2027-010 adjudica USD 145.000. Cédula 0102030405 del representante.',
        confidenceEstimate: 0.9,
        requiresHumanReview: true,
        warnings: [],
        metadata: { filePath, sourceUrl, institution },
      }),
      persistImpl: async (ocr, opts) => {
        persisted.push({ sha256: ocr.sha256, meta: opts?.extractedMeta });
        return { ok: true };
      },
    });

    assert.equal(report.ingested, 1);
    assert.equal(report.skipped, 2);
    assert.ok(report.errors.includes('blocked_disallowed_url'));
    assert.ok(report.errors.includes('not_pdf_magic'));
    assert.ok(report.errors.includes('too_large_header'));
    assert.equal(persisted.length, 1);
    const metaJson = JSON.stringify(persisted[0]!.meta ?? {});
    assert.equal(metaJson.includes('0102030405'), false, 'La cédula no debe persistirse sin redactar');
  });

  it('supervisor Nivel C mantiene compatibilidad previa, bloquea acusaciones/cédulas y falla cerrado sin proveedor externo', async () => {
    const cleanDossier = InvestigationDossierSchema.parse({
      slug: 'variacion-sercop-etapa-2027',
      title: 'Variación contractual SERCOP en ETAPA EP',
      autonomyLevel: 'C',
      status: 'review_required',
      humanApproved: false,
      summary: 'El contrato SIE-ETAPA-2027-010 registró una variación del 18% respecto al valor inicial.',
      facts: [
        {
          statement: 'El portal OCDS SERCOP registra un monto adjudicado actualizado de USD 118.000.',
          sourceRef: 'sercop:ocds-5k4abc-etapa-2027-010',
          verifiedAt: '2027-01-01',
        },
      ],
      hypotheses: ['Confirmar con ETAPA EP la resolución técnica que respalda la ampliación.'],
      timeline: [{ date: '2027-01-01', event: 'Publicación de actualización en SERCOP.' }],
    });

    // Compatibilidad estricta: canPublishDossierAutonomously sigue bloqueando Nivel C sin humano
    assert.deepEqual(canPublishDossierAutonomously(cleanDossier), {
      allowed: false,
      reason: 'nivel_c_requires_human_approval',
    });

    // 1. Acusación bloqueada deterministamente (0 llamadas LLM)
    let llmCalls = 0;
    const mockProviderOk: LLMProvider = {
      name: 'gemini',
      async generateJson() {
        return '{}';
      },
      async generateJsonExcludingSlot(excluded) {
        llmCalls += 1;
        assert.equal(excluded, 'gemini');
        return {
          raw: JSON.stringify({
            approved: true,
            neutralTone: true,
            noAccusations: true,
            noNaturalPersons: true,
            reasons: ['Documento descriptivo respaldado por SERCOP.'],
          }),
          slot: 'groq',
          label: 'llama-3.3-70b-versatile',
        };
      },
    };

    const accusatory = {
      ...cleanDossier,
      summary: 'Se detectó presunta corrupción y robo en el contrato de ETAPA EP.',
    };
    const accOut = await auditDossierWithCrossModelSupervisor(accusatory, {
      provider: mockProviderOk,
      writerSlot: 'gemini',
    });
    assert.equal(accOut.audit.approved, false);
    assert.equal(accOut.audit.containsAccusatoryLanguage, true);
    assert.equal(accOut.humanApproved, false);
    assert.equal(llmCalls, 0);

    // 2. Cédula / persona natural bloqueada deterministamente
    const withId = evaluateNivelCDeterministicSafety({
      ...cleanDossier,
      summary: 'Firmado por el proveedor con cédula 0104567890.',
    });
    assert.equal(withId.passed, false);
    assert.equal(withId.containsNaturalPersonName, true);

    // 3. Falla cerrado si no hay proveedor externo distinto al redactor
    const unavailableProvider: LLMProvider = {
      name: 'gemini',
      async generateJson() {
        return '{}';
      },
      async generateJsonExcludingSlot() {
        throw new ExternalJudgeUnavailableError('sin proveedor externo');
      },
    };
    const failClosed = await auditDossierWithCrossModelSupervisor(cleanDossier, {
      provider: unavailableProvider,
      writerSlot: 'gemini',
    });
    assert.equal(failClosed.audit.approved, false);
    assert.equal(failClosed.mode, 'blocked');
    assert.equal(failClosed.decisionReason, 'external_supervisor_unavailable');
    assert.equal(failClosed.humanApproved, false);

    // 4. Aprueba expediente SERCOP limpio con proveedor externo (humanApproved sigue siendo false)
    const okOut = await auditDossierWithCrossModelSupervisor(cleanDossier, {
      provider: mockProviderOk,
      writerSlot: 'gemini',
    });
    assert.equal(okOut.audit.approved, true);
    assert.equal(okOut.mode, 'ai_supervisor');
    assert.equal(okOut.audit.provider, 'groq:llama-3.3-70b-versatile');
    assert.equal(okOut.humanApproved, false);
    assert.equal(llmCalls, 1);

    // Retractado siempre bloqueado por canPublishWithSupervisorGate
    const retractedGate = canPublishWithSupervisorGate(
      { ...cleanDossier, retractedAt: '2027-01-01T22:00:00Z' },
      okOut.audit
    );
    assert.equal(retractedGate.allowed, false);
    assert.equal(retractedGate.reason, 'dossier_retracted');
  });

  it('approvedDossierInbox acepta humano o supervisor IA, excluye retirados y degrada ante HTTP 400 (006 pendiente)', async () => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sk_test_never_leak_pr250';
    const nowIso = new Date().toISOString();
    const seenUrls: string[] = [];

    globalThis.fetch = (async (url: string | URL | Request) => {
      const s = String(url);
      seenUrls.push(s);
      if (seenUrls.length === 1 && s.includes('ai_supervisor_approved')) {
        return new Response(JSON.stringify({ code: 'PGRST204' }), { status: 400 });
      }
      return new Response(
        JSON.stringify([
          {
            id: DOSSIER_ID,
            slug: 'exp-ai-ok',
            title: 'Seguimiento SERCOP ETAPA EP',
            status: 'ready',
            human_approved: false,
            ai_supervisor_approved: true,
            ai_supervisor_approved_at: nowIso,
            retracted_at: null,
          },
          {
            id: 'bbbb1111-2222-3333-4444-555555555555',
            slug: 'exp-retracted',
            title: 'NO debe salir',
            status: 'ready',
            human_approved: false,
            ai_supervisor_approved: true,
            ai_supervisor_approved_at: nowIso,
            retracted_at: nowIso,
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const items = await loadApprovedInvestigationDossiers();
    assert.equal(seenUrls.length, 2, 'Debe hacer fallback automático V2 -> V1 ante HTTP 400');
    assert.equal(items.length, 1);
    assert.ok(items[0]!.link.includes('exp-ai-ok'));
  });

  it('Telegram retract_dossier y /retirar_expediente bloquean a no-admin y retiran para admin con fallback HTTP 400', async () => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sk_test_never_leak_pr250';
    process.env.TELEGRAM_BOT_TOKEN = 'tg_bot_pr250';
    process.env.TELEGRAM_ADMIN_CHAT_ID = ADMIN_CHAT;
    process.env.TELEGRAM_WEBHOOK_SECRET = HOOK_SECRET;

    const patches: Array<Record<string, unknown>> = [];
    let firstPatch = true;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const s = String(url);
      if (s.includes('/investigation_dossiers') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        patches.push(body);
        if (firstPatch && 'retracted_at' in body) {
          firstPatch = false;
          return new Response(JSON.stringify({ code: 'PGRST204' }), { status: 400 });
        }
        return new Response(
          JSON.stringify([{ id: DOSSIER_ID, title: 'Expediente ETAPA', status: 'archived' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    // No-admin bloqueado (0 PATCHes)
    await tgHandler(
      {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': HOOK_SECRET },
        body: {
          callback_query: {
            id: 'cb-non-admin-retract',
            data: `retract_dossier:${DOSSIER_ID}`,
            from: { id: 999111222 },
            message: { chat: { id: 999111222 } },
          },
        },
      },
      createMockRes().res
    );
    assert.equal(patches.length, 0);

    // Admin retracta -> primer PATCH devuelve 400 (006 pendiente), segundo PATCH hace fallback limpio
    const adminRes = createMockRes();
    await tgHandler(
      {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': HOOK_SECRET },
        body: {
          callback_query: {
            id: 'cb-admin-retract',
            data: `retract_dossier:${DOSSIER_ID}`,
            from: { id: Number(ADMIN_CHAT) },
            message: { chat: { id: Number(ADMIN_CHAT) } },
          },
        },
      },
      adminRes.res
    );
    assert.equal(adminRes.getStatus(), 200);
    assert.equal(patches.length, 2);
    assert.equal(patches[0]!.ai_supervisor_approved, false);
    assert.equal(typeof patches[0]!.retracted_at, 'string');
    assert.equal(patches[1]!.status, 'archived');
    assert.equal(patches[1]!.human_approved, false);
  });
});
