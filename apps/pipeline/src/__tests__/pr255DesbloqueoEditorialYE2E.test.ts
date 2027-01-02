import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { ArticleFrontmatterSchema } from '@cholofino/shared';
import type { RewrittenArticle } from '../ai/paraphraser.js';
import type { ChatMessage, LLMProvider, LLMProviderSlotId } from '../ai/provider.js';
import {
  detectTerritorialGeographyErrors,
  enforceExternalEditorialJudgeGate,
  evaluateWithExternalEditorialJudge,
  isVerifiedEcuadorGeoFact,
} from '../editorial/externalEditorialJudge.js';
import { buscarAntecedentes, extensionSegunDossier, limpiarCacheAntecedentes } from '../editorial/redaccion.js';
import { recordEditorialQualityEvaluation, loadEditorialQualityMemory } from '../editorial/editorialQualityMemory.js';
import { writeArticleMarkdown } from '../publish/webPublisher.js';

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
      'La entidad indicó que la suspensión temporal permitirá el cambio de válvulas en el sector.',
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

function createMockCrossModel(
  writerSlot: LLMProviderSlotId,
  judgeSlot: LLMProviderSlotId,
  responses: Array<Record<string, unknown>>
) {
  let calls = 0;
  const provider: LLMProvider = {
    name: 'mock-cross-model',
    async generateJson() {
      return '{}';
    },
    getLastUsedProvider() {
      return { slot: writerSlot, label: writerSlot };
    },
    async generateJsonExcludingSlot(excluded: LLMProviderSlotId | null, _messages: ChatMessage[]) {
      assert.notEqual(excluded, judgeSlot, 'El juez externo nunca debe ser la familia redactora');
      const res = responses[Math.min(calls, responses.length - 1)]!;
      calls += 1;
      return {
        raw: JSON.stringify(res),
        slot: judgeSlot,
        label: `MockJudge (${judgeSlot})`,
      };
    },
  };
  return { provider, getCalls: () => calls };
}

function safeCdata(str: string): string {
  return String(str || '').replace(/\]\]>/g, ']]]]><![CDATA[>');
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

describe('PR #255 · Desbloqueo editorial P0, geografía Ecuador y E2E hasta RSS', () => {
  it('valida geografía positiva verdadera de Ecuador / Azuay / Cañar sin falsos positivos', () => {
    assert.equal(isVerifiedEcuadorGeoFact('provincia de Azuay', 'Hecho ocurrido en Santa Isabel.'), true);
    assert.equal(isVerifiedEcuadorGeoFact('Azuay', 'Mantenimiento vial en Cuenca y Gualaceo.'), true);
    assert.equal(isVerifiedEcuadorGeoFact('provincia de Cañar', 'Robo de camioneta en Azogues.'), true);
    assert.equal(isVerifiedEcuadorGeoFact('Cañar', 'Operativo en Biblián y La Troncal.'), true);
    assert.equal(isVerifiedEcuadorGeoFact('Tungurahua', 'Diablada tradicional en Píllaro.'), true);
    assert.equal(isVerifiedEcuadorGeoFact('Santa Isabel está en Azuay', 'Incidente en Santa Isabel.'), true);
    assert.equal(isVerifiedEcuadorGeoFact('Azogues está en Cañar', 'Control en Azogues.'), true);

    // Jamás debe filtrar afirmaciones mixtas, cifras, acciones policiales o geografías falsas
    assert.equal(isVerifiedEcuadorGeoFact('Azogues está en Azuay', 'Control en Azogues.'), false);
    assert.equal(isVerifiedEcuadorGeoFact('cantón azuayo de Azogues', 'Control en Azogues.'), false);
    assert.equal(isVerifiedEcuadorGeoFact('provincia de Azuay, 5 detenidos', 'En Santa Isabel.'), false);
    assert.equal(isVerifiedEcuadorGeoFact('según el reporte oficial en Azuay', 'En Cuenca.'), false);
    assert.equal(isVerifiedEcuadorGeoFact('cadena de custodia en Azuay', 'En Santa Isabel.'), false);
  });

  it('detecta errores territoriales reales (Azogues -> Azuay, Biblián -> Azuay, Santa Isabel/Cuenca -> Cañar)', () => {
    const azoguesWrong = makeDraft({
      title: 'Robo de una camioneta en Azogues moviliza a los propietarios',
      bodyParagraphs: [
        'El hecho ocurrió en la zona urbana del cantón azuayo de Azogues durante la madrugada.',
        'Los propietarios pidieron apoyo ciudadano para ubicar el vehículo.',
      ],
    });
    const hits1 = detectTerritorialGeographyErrors(azoguesWrong);
    assert.ok(hits1.some((h) => h.place === 'Azogues' && h.expectedProvince === 'Cañar'));

    const biblianWrong = makeDraft({
      title: 'Cierre vial temporal en Biblián',
      bodyParagraphs: [
        'Se reportan trabajos de asfaltado en Biblián, en la provincia de Azuay.',
        'Los conductores deben tomar la ruta alterna.',
      ],
    });
    assert.ok(detectTerritorialGeographyErrors(biblianWrong).some((h) => h.place === 'Biblián'));

    const santaIsabelWrong = makeDraft({
      title: 'Emergencia vial en Santa Isabel',
      bodyParagraphs: [
        'Equipos atienden un deslizamiento en Santa Isabel, provincia de Cañar.',
        'El paso permanece habilitado en un carril.',
      ],
    });
    assert.ok(detectTerritorialGeographyErrors(santaIsabelWrong).some((h) => h.place === 'Santa Isabel'));

    const cuencaWrong = makeDraft({
      title: 'Obras en el centro de Cuenca',
      bodyParagraphs: [
        'El proyecto avanza en Cuenca, cantón cañarense con alto flujo peatonal.',
        'Los trabajos durarán dos semanas.',
      ],
    });
    assert.ok(detectTerritorialGeographyErrors(cuencaWrong).some((h) => h.place === 'Cuenca'));

    // Corredor vial Cuenca-Azogues NO debe generar falso error geográfico
    const corridorOk = makeDraft({
      title: 'Mantenimiento en la vía Cuenca-Azogues este fin de semana',
      bodyParagraphs: [
        'Los trabajos se ejecutan en el tramo de la vía Cuenca-Azogues sin cierre total.',
        'Los conductores pueden transitar por dos carriles habilitados.',
      ],
    });
    assert.equal(detectTerritorialGeographyErrors(corridorOk).length, 0);
  });

  it('Record #2 (903 MW): aprueba en pasada 2 con 85/100 y 0 bloqueantes aunque haya 1 nota menor de estilo', async () => {
    const { provider } = createMockCrossModel('gemini', 'groq', [
      {
        verdict: 'rewrite_required',
        externalScore: 45,
        unsupportedClaims: ['Cifra de reserva adicional no presente en la fuente'],
        staleRecapAsBreaking: false,
        repetitionIssues: ['Párrafo 3 repite la idea de mitigar déficits.'],
        entitySpellingIssues: [],
        sensationalismIssues: [],
        concreteFixInstructions: ['Elimina la cifra sin respaldo y recorta el párrafo repetitivo.'],
      },
      {
        verdict: 'rewrite_required',
        externalScore: 85,
        unsupportedClaims: [],
        staleRecapAsBreaking: false,
        repetitionIssues: [
          'El tercer párrafo repite la idea de mitigar déficits sin añadir cifras nuevas.',
        ],
        entitySpellingIssues: [],
        sensationalismIssues: [],
        concreteFixInstructions: ['Acortar el tercer párrafo.'],
      },
    ]);

    const draft = makeDraft({
      title: 'Ecuador busca sumar 903 MW para evitar cortes de luz en 2027',
      bodyParagraphs: [
        'El Ministerio de Energía informó un plan para incorporar 903 MW antes del estiaje de 2027.',
        'La medida busca reducir el déficit eléctrico nacional mediante nuevos contratos.',
      ],
    });

    const outcome = await enforceExternalEditorialJudgeGate({
      article: draft,
      rawTitle: 'Ecuador busca sumar 903 MW',
      sourceFacts: 'El Ministerio de Energía informó un plan para incorporar 903 MW en 2027.',
      todayEc: '2027-01-02',
      writerSlot: 'gemini',
      provider,
      rewriteFn: async (d) => d,
    });

    assert.equal(outcome.publishable, true);
    assert.equal(outcome.rewritten, true);
    assert.equal(outcome.finalVerdict, 'approve');
    assert.equal(outcome.pass2?.externalScore, 85);
    assert.equal(outcome.pass2?.blockingIssues?.length ?? 0, 0);
  });

  it('Record #4/#5: buscarAntecedentes no mezcla consulta minera de Santa Isabel en un homicidio en Santa Isabel', () => {
    const tmp = mkdtempSync(resolve(tmpdir(), 'cholofino-pr255-ant-'));
    try {
      limpiarCacheAntecedentes();
      const newsDir = resolve(tmp, 'apps/web/src/content/news');
      mkdirSync(newsDir, { recursive: true });
      writeFileSync(
        resolve(newsDir, 'consulta-minera-santa-isabel.md'),
        [
          '---',
          'slug: consulta-minera-santa-isabel',
          'title: "Santa Isabel avanza hacia consulta popular sobre minería metálica"',
          'summary: "La Corte Constitucional emitió dictamen favorable en Santa Isabel para la consulta sobre minería."',
          'publishedAt: 2026-12-22T12:00:00Z',
          'keyPoints:',
          '  - "Dictamen favorable para Santa Isabel."',
          '---',
          '',
          'Texto.',
        ].join('\n')
      );

      // 1) Nota de homicidio en Santa Isabel -> jamás recibe antecedente minero
      const crimeAnt = buscarAntecedentes(
        tmp,
        {
          title: 'Azuay registra su primera muerte violenta de 2027 en Santa Isabel',
          summary: 'Un ataque dejó una persona fallecida en el cantón Santa Isabel.',
        },
        { ahora: new Date('2027-01-02T12:00:00Z'), minimo: 1 }
      );
      assert.deepEqual(crimeAnt, []);

      // 2) Nota no violenta sobre otro tema en Santa Isabel -> tampoco debe cruzar solo por raíz geográfica
      const unrelatedAnt = buscarAntecedentes(
        tmp,
        {
          title: 'Santa Isabel inaugura feria agrícola comunitaria este domingo',
          summary: 'Productores locales se reúnen en el parque central de Santa Isabel.',
        },
        { ahora: new Date('2027-01-02T12:00:00Z'), minimo: 1 }
      );
      assert.deepEqual(unrelatedAnt, []);

      // 3) Dossier breve (< 150 palabras) exige 0 secciones ##
      assert.match(extensionSegunDossier('dato '.repeat(60)).secciones, /^0 secciones/);
    } finally {
      limpiarCacheAntecedentes();
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('Record #13/#14 (isSensitiveNivelC): permite reescritura para quitar "cadena de custodia"; aprueba si limpia y retiene si persiste', async () => {
    // A) Reescritura exitosa elimina "cadena de custodia" (solo "provincia de Azuay" era falso positivo geo)
    const { provider: providerClean } = createMockCrossModel('gemini', 'groq', [
      {
        verdict: 'rewrite_required',
        externalScore: 65,
        unsupportedClaims: ['provincia de Azuay', 'cadena de custodia'],
        staleRecapAsBreaking: false,
        repetitionIssues: [],
        entitySpellingIssues: [],
        sensationalismIssues: [],
        concreteFixInstructions: ['Elimina la mención no respaldada a cadena de custodia.'],
      },
      {
        verdict: 'approve',
        externalScore: 86,
        unsupportedClaims: ['provincia de Azuay'],
        staleRecapAsBreaking: false,
        repetitionIssues: [],
        entitySpellingIssues: [],
        sensationalismIssues: [],
        concreteFixInstructions: [],
      },
    ]);

    const okOutcome = await enforceExternalEditorialJudgeGate({
      article: makeDraft({
        title: 'Detienen a un sospechoso tras operativo en Santa Isabel',
        bodyParagraphs: [
          'La Policía detuvo a un sospechoso en Santa Isabel, provincia de Azuay.',
          'Los indicios quedaron bajo cadena de custodia.',
        ],
      }),
      rawTitle: 'Detienen a sospechoso en Santa Isabel',
      sourceFacts: 'Policía reportó detención de sospechoso en Santa Isabel.',
      todayEc: '2027-01-02',
      writerSlot: 'gemini',
      provider: providerClean,
      isSensitiveNivelC: true,
      rewriteFn: async (d) => ({
        ...d,
        bodyParagraphs: [
          'La Policía detuvo a un sospechoso en Santa Isabel, provincia de Azuay.',
          'El caso quedó a órdenes de las autoridades competentes.',
        ],
      }),
    });
    assert.equal(okOutcome.publishable, true);
    assert.equal(okOutcome.rewritten, true);
    assert.equal(okOutcome.finalVerdict, 'approve');

    // B) Si persiste "cadena de custodia", termina en human_review_required (fail-closed)
    const { provider: providerPersist } = createMockCrossModel('gemini', 'groq', [
      {
        verdict: 'rewrite_required',
        externalScore: 60,
        unsupportedClaims: ['cadena de custodia'],
        staleRecapAsBreaking: false,
        repetitionIssues: [],
        entitySpellingIssues: [],
        sensationalismIssues: [],
        concreteFixInstructions: ['Elimina cadena de custodia.'],
      },
      {
        verdict: 'rewrite_required',
        externalScore: 60,
        unsupportedClaims: ['cadena de custodia'],
        staleRecapAsBreaking: false,
        repetitionIssues: [],
        entitySpellingIssues: [],
        sensationalismIssues: [],
        concreteFixInstructions: ['Elimina cadena de custodia.'],
      },
    ]);

    const blockedOutcome = await enforceExternalEditorialJudgeGate({
      article: makeDraft({
        title: 'Detienen a un sospechoso en Santa Isabel',
        bodyParagraphs: [
          'Detención registrada en Santa Isabel.',
          'Los indicios quedaron bajo cadena de custodia.',
        ],
      }),
      rawTitle: 'Detienen a sospechoso en Santa Isabel',
      sourceFacts: 'Policía reportó detención en Santa Isabel.',
      todayEc: '2027-01-02',
      writerSlot: 'gemini',
      provider: providerPersist,
      isSensitiveNivelC: true,
      rewriteFn: async (d) => d,
    });
    assert.equal(blockedOutcome.publishable, false);
    assert.equal(blockedOutcome.finalVerdict, 'human_review_required');
  });

  it('anti-bypass: bloquea aunque el juez devuelva externalScore 96 y verdict approve si hay error geográfico o claim sin respaldo', async () => {
    const { provider } = createMockCrossModel('gemini', 'groq', [
      {
        verdict: 'approve',
        externalScore: 96,
        unsupportedClaims: ['según el reporte oficial'],
        staleRecapAsBreaking: false,
        repetitionIssues: [],
        entitySpellingIssues: [],
        sensationalismIssues: [],
        concreteFixInstructions: [],
      },
    ]);

    const evalRes = await evaluateWithExternalEditorialJudge({
      article: makeDraft({
        title: 'Robo en el cantón azuayo de Azogues',
        bodyParagraphs: [
          'Un vehículo fue sustraído en el cantón azuayo de Azogues según el reporte oficial.',
          'La ciudadanía solicita información para dar con el paradero del automotor.',
        ],
      }),
      rawTitle: 'Robo en Azogues',
      sourceFacts: 'Post vecinal reporta robo de camioneta en Azogues.',
      todayEc: '2027-01-02',
      writerSlot: 'gemini',
      provider,
    });

    assert.notEqual(evalRes.verdict, 'approve');
    assert.ok((evalRes.geographyErrors?.length ?? 0) >= 1);
    assert.ok((evalRes.blockingIssues?.length ?? 0) >= 2);
    assert.ok(evalRes.patternCodes.includes('geography_error'));
    assert.ok(evalRes.externalScore <= 50);
  });

  it('tope duro de 2 reescrituras y corte temprano si la reescritura 1 no muestra progreso', async () => {
    // Caso 1: Sin mejora en intento 1 -> corta en attempt=1 (total 2 llamadas al juez, 1 reescritura)
    let rewriteCallsNoProgress = 0;
    const noProgress = createMockCrossModel('gemini', 'groq', [
      {
        verdict: 'rewrite_required',
        externalScore: 45,
        unsupportedClaims: ['dato inventado'],
        staleRecapAsBreaking: false,
        repetitionIssues: [],
        entitySpellingIssues: [],
        sensationalismIssues: [],
        concreteFixInstructions: ['Quita dato inventado.'],
      },
      {
        verdict: 'rewrite_required',
        externalScore: 45,
        unsupportedClaims: ['dato inventado'],
        staleRecapAsBreaking: false,
        repetitionIssues: [],
        entitySpellingIssues: [],
        sensationalismIssues: [],
        concreteFixInstructions: ['Quita dato inventado.'],
      },
    ]);
    const resNoProg = await enforceExternalEditorialJudgeGate({
      article: makeDraft(),
      rawTitle: 'Nota',
      sourceFacts: 'Fuente.',
      todayEc: '2027-01-02',
      writerSlot: 'gemini',
      provider: noProgress.provider,
      rewriteFn: async (d) => {
        rewriteCallsNoProgress += 1;
        return d;
      },
    });
    assert.equal(resNoProg.publishable, false);
    assert.equal(rewriteCallsNoProgress, 1);
    assert.equal(noProgress.getCalls(), 2);

    // Caso 2: Pide maxRewrites=99 -> clamped a 2; hay progreso en intento 1 -> aprueba en pasada 3
    let rewriteCallsMax = 0;
    const withProgress = createMockCrossModel('gemini', 'groq', [
      {
        verdict: 'rewrite_required',
        externalScore: 45,
        unsupportedClaims: ['claim A', 'claim B'],
        staleRecapAsBreaking: false,
        repetitionIssues: [],
        entitySpellingIssues: [],
        sensationalismIssues: [],
        concreteFixInstructions: ['Elimina claim A y claim B.'],
      },
      {
        verdict: 'rewrite_required',
        externalScore: 68,
        unsupportedClaims: ['claim B'],
        staleRecapAsBreaking: false,
        repetitionIssues: [],
        entitySpellingIssues: [],
        sensationalismIssues: [],
        concreteFixInstructions: ['Elimina claim B.'],
      },
      {
        verdict: 'approve',
        externalScore: 84,
        unsupportedClaims: [],
        staleRecapAsBreaking: false,
        repetitionIssues: [],
        entitySpellingIssues: [],
        sensationalismIssues: [],
        concreteFixInstructions: [],
      },
    ]);
    const resProg = await enforceExternalEditorialJudgeGate({
      article: makeDraft(),
      rawTitle: 'Nota con progreso',
      sourceFacts: 'Fuente.',
      todayEc: '2027-01-02',
      writerSlot: 'gemini',
      provider: withProgress.provider,
      maxRewrites: 99,
      rewriteFn: async (d) => {
        rewriteCallsMax += 1;
        return d;
      },
    });
    assert.equal(resProg.publishable, true);
    assert.equal(resProg.rewriteAttempts, 2);
    assert.equal(rewriteCallsMax, 2);
    assert.equal(resProg.pass3?.externalScore, 84);
  });

  it('E2E completo: juez cross-model (pass 1 -> rewrite -> pass 2 approve) -> writeArticleMarkdown -> RSS válido', async () => {
    const tmpRoot = mkdtempSync(resolve(tmpdir(), 'cholofino-pr255-e2e-'));
    try {
      const { provider } = createMockCrossModel('gemini', 'groq', [
        {
          verdict: 'rewrite_required',
          externalScore: 52,
          unsupportedClaims: ['según el reporte oficial de cortes mensuales'],
          staleRecapAsBreaking: false,
          repetitionIssues: ['Sección redundante repite la apertura.'],
          entitySpellingIssues: [],
          sensationalismIssues: [],
          concreteFixInstructions: ['Borra "reporte oficial de cortes mensuales" y omite la sección repetitiva.'],
        },
        {
          verdict: 'approve',
          externalScore: 87,
          unsupportedClaims: ['provincia de Azuay'],
          staleRecapAsBreaking: false,
          repetitionIssues: ['Párrafo final breve reiterativo.'],
          entitySpellingIssues: [],
          sensationalismIssues: [],
          concreteFixInstructions: [],
        },
      ]);

      const initialDraft = makeDraft({
        title: 'ETAPA suspende servicio de agua en Sayausí este viernes por mantenimiento',
        summary: 'El corte regirá de 08:00 a 14:00 en Sayausí, provincia de Azuay.',
        bodyParagraphs: [
          'ETAPA EP informó que suspenderá el servicio de agua potable en Sayausí, provincia de Azuay, este viernes entre las 08:00 y las 14:00.',
          'Según el reporte oficial de cortes mensuales, los trabajos buscan mejorar la presión en el sector.',
        ],
        sections: [
          {
            heading: 'Corte en Sayausí',
            paragraphs: [
              'ETAPA EP suspenderá el servicio de agua potable en Sayausí entre las 08:00 y las 14:00.',
            ],
          },
        ],
      });

      const outcome = await enforceExternalEditorialJudgeGate({
        article: initialDraft,
        rawTitle: 'ETAPA mantenimiento de agua en Sayausí',
        sourceFacts:
          'ETAPA EP informó suspensión de agua potable en Sayausí este viernes de 08:00 a 14:00 por mantenimiento de red.',
        todayEc: '2027-01-02',
        writerSlot: 'gemini',
        provider,
        rewriteFn: async (draft) => ({
          ...draft,
          sections: undefined,
          bodyParagraphs: [
            'ETAPA EP informó que suspenderá el servicio de agua potable en Sayausí, provincia de Azuay, este viernes entre las 08:00 y las 14:00.',
            'La entidad señaló que las labores corresponden a mantenimiento programado en la red de distribución.',
          ],
        }),
      });

      assert.equal(outcome.publishable, true);
      assert.equal(outcome.rewritten, true);
      assert.equal(outcome.finalVerdict, 'approve');

      // Registrar en memoria editorial y confirmar summary actualizado
      const mem = recordEditorialQualityEvaluation(tmpRoot, outcome.article.title, outcome);
      assert.equal(mem.summary.rewrittenAndApproved, 1);
      assert.equal(loadEditorialQualityMemory(tmpRoot).summary.quarantined, 0);

      // Publicar Markdown real con writeArticleMarkdown
      const slug = '2027-01-02-etapa-mantenimiento-agua-sayausi';
      const publishedAt = '2027-01-02T14:55:00.000Z';
      const mdPath = writeArticleMarkdown({
        repoRoot: tmpRoot,
        siteUrl: 'https://cholofino.com',
        frontmatter: {
          id: 'e2e-pr255-sayausi',
          slug,
          title: outcome.article.title,
          summary: outcome.article.summary,
          category: outcome.article.category,
          zone: outcome.article.zone,
          badge: outcome.article.badge,
          publishedAt,
          author: 'Redacción Cholofino',
          sourceName: 'ETAPA EP',
          sourceUrl: 'https://www.etapa.net.ec/',
          sourceType: 'official',
          coverImage: '/images/fallbacks/cuenca-default.jpg',
          keyPoints: outcome.article.keyPoints,
          tags: outcome.article.tags,
          featured: false,
          readingMinutes: 2,
          videoPublished: false,
          fbPublished: false,
        },
        paragraphs: outcome.article.bodyParagraphs,
        sections: outcome.article.sections,
      });

      const rawMd = readFileSync(mdPath, 'utf-8');
      const fmMatch = rawMd.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
      assert.ok(fmMatch, 'Archivo Markdown publicado debe tener frontmatter válido');
      const parsedFm = ArticleFrontmatterSchema.parse(parseYaml(fmMatch[1]!));
      assert.equal(parsedFm.slug, slug);
      assert.equal(parsedFm.zone, 'Cuenca');

      // Serializar contrato RSS equivalente a apps/web/src/pages/rss.xml.ts
      const baseUrl = 'https://cholofino.com';
      const itemUrl = `${baseUrl}/noticias/${parsedFm.slug}/`;
      const imgUrl = `${baseUrl}${parsedFm.coverImage}`;
      const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
  <title>Cholofino Noticias</title>
  <link>${escapeXml(baseUrl)}/</link>
  <item>
    <title><![CDATA[${safeCdata(parsedFm.title)}]]></title>
    <link>${escapeXml(itemUrl)}</link>
    <guid isPermaLink="true">${escapeXml(itemUrl)}</guid>
    <pubDate>${new Date(parsedFm.publishedAt).toUTCString()}</pubDate>
    <description><![CDATA[${safeCdata(parsedFm.summary)}]]></description>
    <enclosure url="${escapeXml(imgUrl)}" length="0" type="image/jpeg" />
  </item>
</channel>
</rss>`;

      assert.match(rssXml, /<item>/);
      assert.ok(rssXml.includes(parsedFm.title));
      assert.ok(rssXml.includes(`<link>${itemUrl}</link>`));
      assert.ok(rssXml.includes(`<guid isPermaLink="true">${itemUrl}</guid>`));
      assert.ok(rssXml.includes(`<pubDate>${new Date(publishedAt).toUTCString()}</pubDate>`));
      assert.ok(rssXml.includes(`<enclosure url="${imgUrl}"`));
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
