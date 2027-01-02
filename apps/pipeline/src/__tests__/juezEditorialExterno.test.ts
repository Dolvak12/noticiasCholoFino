import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import type { RewrittenArticle } from '../ai/paraphraser.js';
import {
  ExternalJudgeUnavailableError,
  FallbackLLMProvider,
  type ChatMessage,
  type LLMProvider,
  type LLMProviderSlotId,
} from '../ai/provider.js';
import {
  detectIntraArticleRepetition,
  detectKnownEntitySpellingErrors,
  detectStaleRecapAsBreaking,
  enforceExternalEditorialJudgeGate,
  evaluateWithExternalEditorialJudge,
} from '../editorial/externalEditorialJudge.js';
import {
  getEditorialLearningHints,
  loadEditorialQualityMemory,
  recordEditorialQualityEvaluation,
} from '../editorial/editorialQualityMemory.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

const ENV_KEYS = [
  'GEMINI_API_KEY',
  'GROQ_API_KEY',
  'NVIDIA_API_KEY',
  'CEREBRAS_API_KEY',
  'MISTRAL_API_KEY',
  'OPENROUTER_API_KEY',
  'DEEPSEEK_API_KEY',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'HF_TOKEN',
  'LLM_API_KEY',
  'LLM_FALLBACK_ORDER',
] as const;

const SAVED_ENV = new Map<string, string | undefined>();
for (const k of ENV_KEYS) SAVED_ENV.set(k, process.env[k]);
const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  for (const k of ENV_KEYS) {
    const v = SAVED_ENV.get(k);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function clearProviderEnv() {
  for (const k of ENV_KEYS) delete process.env[k];
}

function parseMarkdownArticleForTest(filePath: string) {
  const raw = readFileSync(filePath, 'utf-8');
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  assert.ok(m, `Frontmatter válido en ${filePath}`);
  const meta = parseYaml(m[1]!) as Record<string, unknown>;
  const bodyRaw = m[2]!.trim();

  const bodyParagraphs: string[] = [];
  const sections: Array<{ heading: string; paragraphs: string[] }> = [];
  let current: { heading: string; paragraphs: string[] } | null = null;

  for (const block of bodyRaw.split(/\r?\n\r?\n+/)) {
    const t = block.trim();
    if (!t) continue;
    if (t.startsWith('## ')) {
      current = { heading: t.slice(3).trim(), paragraphs: [] };
      sections.push(current);
    } else if (current) {
      current.paragraphs.push(t);
    } else {
      bodyParagraphs.push(t);
    }
  }

  return {
    title: String(meta.title || ''),
    summary: String(meta.summary || ''),
    keyPoints: Array.isArray(meta.keyPoints) ? meta.keyPoints.map(String) : [],
    bodyParagraphs,
    sections,
    citizenImpact: typeof meta.citizenImpact === 'string' ? meta.citizenImpact : '',
  };
}

function makeDraft(overrides: Partial<RewrittenArticle> = {}): RewrittenArticle {
  return {
    title: 'ETAPA ejecuta mantenimiento de red de agua en Sayausí este viernes',
    summary: 'Trabajos programados afectarán temporalmente el servicio entre las 08:00 y las 14:00.',
    category: 'actualidad',
    zone: 'Cuenca',
    badge: 'Servicios',
    keyPoints: [
      'Corte entre 08:00 y 14:00 en Sayausí.',
      'Se recomienda almacenar agua potable antes del inicio.',
    ],
    bodyParagraphs: [
      'ETAPA EP anunció trabajos programados en la red de agua potable de Sayausí este viernes de 08:00 a 14:00.',
      'La entidad recomendó almacenar agua potable para cubrir el consumo doméstico durante seis horas.',
    ],
    factBox: [
      { label: 'Entidad', value: 'ETAPA EP' },
      { label: 'Horario', value: '08:00 a 14:00' },
    ],
    citizenImpact: 'Almacena agua antes de las 08:00 del viernes si resides en Sayausí.',
    fbCaption: 'Mantenimiento programado de agua potable en Sayausí este viernes de 08:00 a 14:00.',
    tags: ['cuenca', 'etapa'],
    locationQuery: 'Sayausí, Cuenca, Azuay, Ecuador',
    ...overrides,
  };
}

function createCrossModelMockProvider(params: {
  writerSlot: LLMProviderSlotId;
  judgeSlot: LLMProviderSlotId;
  judgeResponses: Array<Record<string, unknown> | Error>;
}) {
  let idx = 0;
  const excludedSeen: Array<LLMProviderSlotId | null> = [];
  const provider: LLMProvider = {
    name: 'mock-multi-ai',
    async generateJson() {
      return '{}';
    },
    getLastUsedProvider() {
      return { slot: params.writerSlot, label: params.writerSlot };
    },
    async generateJsonExcludingSlot(
      excludedSlot: LLMProviderSlotId | null,
      _messages: ChatMessage[]
    ) {
      excludedSeen.push(excludedSlot);
      assert.notEqual(excludedSlot, params.judgeSlot, 'El juez nunca debe usar la familia del redactor');
      const next = params.judgeResponses[Math.min(idx, params.judgeResponses.length - 1)];
      idx += 1;
      if (next instanceof Error) throw next;
      return {
        raw: JSON.stringify(next),
        slot: params.judgeSlot,
        label: `MockJudge (${params.judgeSlot})`,
      };
    },
  };
  return { provider, excludedSeen };
}

describe('PR #246 · Juez Editorial Externo Cross-Model y Memoria de Calidad', () => {
  it('FallbackLLMProvider.generateJsonExcludingSlot excluye estrictamente la familia redactora', async () => {
    clearProviderEnv();
    process.env.GEMINI_API_KEY = 'gem_key_test';
    process.env.GROQ_API_KEY = 'groq_key_test';
    process.env.LLM_FALLBACK_ORDER = 'gemini,groq';

    const calledHosts: string[] = [];
    globalThis.fetch = (async (url: string | URL | Request) => {
      const s = String(url);
      calledHosts.push(s);
      if (s.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (s.includes('api.groq.com')) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"verdict":"approve"}' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const router = new FallbackLLMProvider();
    await router.generateJson([{ role: 'user', content: 'Redacta en json' }]);
    assert.equal(router.getLastUsedProvider().slot, 'gemini');

    calledHosts.length = 0;
    const judgeCall = await router.generateJsonExcludingSlot('gemini', [
      { role: 'user', content: 'Audita en json' },
    ]);
    assert.equal(judgeCall.slot, 'groq');
    assert.equal(
      calledHosts.some((u) => u.includes('generativelanguage.googleapis.com')),
      false
    );

    // Si solo existe Gemini y se excluye gemini -> lanza ExternalJudgeUnavailableError sin llamar a Gemini
    clearProviderEnv();
    process.env.GEMINI_API_KEY = 'gem_only_test';
    process.env.LLM_FALLBACK_ORDER = 'gemini';
    let gemCalls = 0;
    globalThis.fetch = (async (url: string | URL | Request) => {
      if (String(url).includes('generativelanguage.googleapis.com')) gemCalls += 1;
      return new Response('', { status: 500 });
    }) as typeof fetch;

    const soloRouter = new FallbackLLMProvider();
    await assert.rejects(
      () => soloRouter.generateJsonExcludingSlot('gemini', [{ role: 'user', content: 'json' }]),
      ExternalJudgeUnavailableError
    );
    assert.equal(gemCalls, 0);
  });

  it('detecta hecho viejo + repetición + citizenImpact genérico en el artículo real de Lloret (2027-01-01)', () => {
    const lloretPath = resolve(
      REPO_ROOT,
      'apps/web/src/content/news/2027-01-01-juan-cristobal-lloret-gana-la-alcaldia-de-cuenca-en-comicios-de-noviembre.md'
    );
    const article = parseMarkdownArticleForTest(lloretPath);

    const stale = detectStaleRecapAsBreaking(article, article.title, '2027-01-01');
    assert.equal(stale.isStale, true);
    assert.ok((stale.daysOld ?? 0) >= 30);

    const reps = detectIntraArticleRepetition(article);
    assert.ok(reps.some((r) => r.code === 'intra_article_repetition'));
    assert.ok(reps.some((r) => r.code === 'generic_citizen_impact'));
  });

  it('detecta el error real de nombre propio "Marisol Peñalosa" en la nota de Cristian Zamora (2027-01-01)', () => {
    const zamoraPath = resolve(
      REPO_ROOT,
      'apps/web/src/content/news/2027-01-01-cuenca-cristian-zamora-enfrenta-prision-preventiva-y-pedido-de-extradicion-des.md'
    );
    const article = parseMarkdownArticleForTest(zamoraPath);

    const spelling = detectKnownEntitySpellingErrors(article);
    assert.ok(
      spelling.some((s) => s.wrong === 'Marisol Peñalosa' && s.expected === 'Marisol Peñaloza')
    );
  });

  it('Recorrido D (Opción A): rechaza en pasada 1, reescribe 1 vez y aprueba en pasada 2 con familia distinta', async () => {
    const { provider, excludedSeen } = createCrossModelMockProvider({
      writerSlot: 'gemini',
      judgeSlot: 'groq',
      judgeResponses: [
        {
          verdict: 'rewrite_required',
          externalScore: 45,
          unsupportedClaims: ['Asegura que la obra ya fue liquidada sin respaldo en la fuente'],
          staleRecapAsBreaking: false,
          repetitionIssues: ['Sección repetitiva'],
          entitySpellingIssues: [],
          sensationalismIssues: [],
          concreteFixInstructions: ['Elimina la afirmación de liquidación y recorta repetición.'],
        },
        {
          verdict: 'approve',
          externalScore: 88,
          unsupportedClaims: [],
          staleRecapAsBreaking: false,
          repetitionIssues: [],
          entitySpellingIssues: [],
          sensationalismIssues: [],
          concreteFixInstructions: [],
        },
      ],
    });

    const outcome = await enforceExternalEditorialJudgeGate({
      article: makeDraft(),
      rawTitle: 'ETAPA ejecuta mantenimiento en Sayausí',
      sourceFacts: 'ETAPA EP anunció mantenimiento este viernes de 08:00 a 14:00 en Sayausí.',
      todayEc: '2027-01-01',
      writerSlot: 'gemini',
      provider,
      rewriteFn: async (draft) =>
        makeDraft({
          ...draft,
          summary: 'ETAPA suspenderá el agua este viernes de 08:00 a 14:00 en Sayausí por mantenimiento.',
        }),
    });

    assert.equal(outcome.publishable, true);
    assert.equal(outcome.rewritten, true);
    assert.equal(outcome.pass1.externalScore, 45);
    assert.equal(outcome.pass2?.externalScore, 88);
    assert.equal(outcome.pass1.judgeSlot, 'groq');
    assert.deepEqual(excludedSeen, ['gemini', 'gemini']);
  });

  it('Recorrido D (Opción A): retiene en cuarentena si la reescritura vuelve a fallar', async () => {
    const { provider } = createCrossModelMockProvider({
      writerSlot: 'gemini',
      judgeSlot: 'openrouter',
      judgeResponses: [
        {
          verdict: 'rewrite_required',
          externalScore: 42,
          unsupportedClaims: ['Cifra inventada de 500 millones'],
          staleRecapAsBreaking: false,
          repetitionIssues: [],
          entitySpellingIssues: [],
          sensationalismIssues: [],
          concreteFixInstructions: ['Quita la cifra de 500 millones.'],
        },
        {
          verdict: 'rewrite_required',
          externalScore: 51,
          unsupportedClaims: ['Sigue incluyendo cifra sin respaldo'],
          staleRecapAsBreaking: false,
          repetitionIssues: [],
          entitySpellingIssues: [],
          sensationalismIssues: [],
          concreteFixInstructions: ['Eliminar afirmación sin fuente.'],
        },
      ],
    });

    const outcome = await enforceExternalEditorialJudgeGate({
      article: makeDraft(),
      rawTitle: 'ETAPA ejecuta mantenimiento en Sayausí',
      sourceFacts: 'ETAPA EP informó mantenimiento programado.',
      todayEc: '2027-01-01',
      writerSlot: 'gemini',
      provider,
      rewriteFn: async (draft) => draft,
    });

    assert.equal(outcome.publishable, false);
    assert.equal(outcome.rewritten, true);
    assert.equal(outcome.finalVerdict, 'rewrite_required');
    assert.ok(outcome.quarantineReasons.some((r) => r.includes('Afirmaciones sin respaldo')));
  });

  it('falla cerrado en notas sensibles (Nivel C) cuando no hay juez externo disponible', async () => {
    const { provider } = createCrossModelMockProvider({
      writerSlot: 'gemini',
      judgeSlot: 'groq',
      judgeResponses: [new ExternalJudgeUnavailableError('sin cuota')],
    });

    const res = await evaluateWithExternalEditorialJudge({
      article: makeDraft(),
      rawTitle: 'Investigación sensible',
      sourceFacts: 'Datos preliminares de fiscalía.',
      todayEc: '2027-01-01',
      writerSlot: 'gemini',
      provider,
      isSensitiveNivelC: true,
    });

    assert.equal(res.judgeStatus, 'external_unavailable');
    assert.equal(res.externalVerified, false);
    assert.equal(res.verdict, 'human_review_required');
  });

  it('editorialQualityMemory persiste evaluaciones y activa recordatorios con >=3 ocurrencias', () => {
    const tmpRoot = mkdtempSync(resolve(tmpdir(), 'cholofino-pr246-mem-'));
    try {
      const makeOutcome = (initialScore: number, finalScore: number, patterns: string[]) => ({
        publishable: true,
        article: makeDraft(),
        rewritten: initialScore !== finalScore,
        finalVerdict: 'approve' as const,
        quarantineReasons: [],
        pass1: {
          verdict: (initialScore < 70 ? 'rewrite_required' : 'approve') as 'approve' | 'rewrite_required',
          judgeStatus: 'verified_cross_model' as const,
          externalVerified: true,
          externalScore: initialScore,
          writerSlot: 'gemini' as const,
          judgeSlot: 'groq' as const,
          judgeLabel: 'Groq',
          unsupportedClaims: [],
          staleRecapAsBreaking: false,
          repetitionIssues: [],
          entitySpellingIssues: [],
          sensationalismIssues: [],
          concreteFixInstructions: [],
          patternCodes: patterns,
        },
        pass2:
          initialScore !== finalScore
            ? {
                verdict: 'approve' as const,
                judgeStatus: 'verified_cross_model' as const,
                externalVerified: true,
                externalScore: finalScore,
                writerSlot: 'gemini' as const,
                judgeSlot: 'groq' as const,
                judgeLabel: 'Groq',
                unsupportedClaims: [],
                staleRecapAsBreaking: false,
                repetitionIssues: [],
                entitySpellingIssues: [],
                sensationalismIssues: [],
                concreteFixInstructions: [],
                patternCodes: [],
              }
            : null,
      });

      recordEditorialQualityEvaluation(tmpRoot, 'nota-1', makeOutcome(55, 86, ['intra_article_repetition']));
      recordEditorialQualityEvaluation(tmpRoot, 'nota-2', makeOutcome(60, 88, ['intra_article_repetition']));
      assert.equal(getEditorialLearningHints(tmpRoot).length, 0);

      recordEditorialQualityEvaluation(tmpRoot, 'nota-3', makeOutcome(50, 90, ['intra_article_repetition', 'entity_spelling']));
      const mem = loadEditorialQualityMemory(tmpRoot);
      assert.equal(mem.summary.totalEvaluated, 3);
      assert.equal(mem.summary.rewrittenAndApproved, 3);
      assert.equal(mem.summary.avgInitialScore, 55);
      assert.equal(mem.summary.avgFinalScore, 88);
      assert.equal(mem.summary.topRecurringPatterns[0]!.code, 'intra_article_repetition');
      assert.equal(mem.summary.topRecurringPatterns[0]!.count, 3);

      const hints = getEditorialLearningHints(tmpRoot);
      assert.equal(hints.length, 1);
      assert.ok(hints[0]!.includes('subtítulos ##'));
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
