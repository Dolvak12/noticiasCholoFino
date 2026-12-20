import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { NewsSourceSchema } from '@cholofino/shared';
import { OFFICIAL_SOURCES } from '../config/sources.js';
import {
  COMPETITOR_SOCIAL_HANDLES_RE,
  inferSourceNameFromUrl,
} from '../ingest/tavilyClient.js';
import {
  buildExtractiveArticle,
  reviseArticleForEditorialQuality,
} from '../ai/paraphraser.js';
import { evaluateEditorialQuality } from '../editorial/qualityBenchmark.js';
import type { LLMProvider } from '../ai/provider.js';
import type { RawNewsItem } from '../ingest/rssIngestor.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #154 — Fuentes activas de crónica roja y corrección real de factualSeparation', () => {
  it('agrega fuentes directas y radar 7d de crónica roja válidos en OFFICIAL_SOURCES', () => {
    const newIds = [
      'el-mercurio-sucesos-wp',
      'fiscalia-ecuador-azuay',
      'el-universo-seguridad-azuay',
      'wradio-cuenca-wp',
      'bing-news-cuenca-policia-fiscalia-turi',
    ];
    for (const id of newIds) {
      const src = OFFICIAL_SOURCES.find((s) => s.id === id);
      assert.ok(src, `Falta fuente ${id}`);
      assert.equal(src.active, true, `${id} debe estar activa`);
      assert.equal(NewsSourceSchema.safeParse(src).success, true, `${id} inválido en esquema`);
    }

    const bing7dIds = [
      'bing-news-cuenca-sucesos',
      'bing-news-cuenca-dinased',
      'bing-news-cuenca-cronica-roja',
      'bing-news-cuenca-parroquias-sucesos',
      'bing-news-cuenca-policia-fiscalia-turi',
    ];
    for (const id of bing7dIds) {
      const src = OFFICIAL_SOURCES.find((s) => s.id === id);
      assert.ok(src, `Falta radar Bing ${id}`);
      assert.ok(
        src.url.includes('qft=interval%3d%227%22'),
        `${id} debe filtrar a 7 días con qft=interval%3d%227%22`
      );
    }

    // No permitir Google News RSS directo en OFFICIAL_SOURCES (robots.txt Disallow: /)
    assert.equal(
      OFFICIAL_SOURCES.some((s) => s.url.includes('news.google.com/rss/search')),
      false
    );
  });

  it('tavilyClient elimina Quingeo obligatorio en la query social y reconoce páginas públicas de crónica roja', () => {
    const srcText = readFileSync(
      resolve(REPO_ROOT, 'apps/pipeline/src/ingest/tavilyClient.ts'),
      'utf-8'
    );
    assert.equal(
      srcText.includes('Cuenca Azuay Quingeo ("Toquilla Digital"'),
      false,
      'Quingeo no debe quedar como término obligatorio en la consulta social'
    );
    assert.ok(srcText.includes('("cronicacuenca" OR "Crónica Cuenca"'));

    const expectedHandles: Array<[string, string]> = [
      ['https://www.facebook.com/cronicacuenca/posts/123', 'CrónicaCuenca (Radar Social)'],
      ['https://www.facebook.com/BomberosCuenca/posts/456', 'Bomberos Cuenca (Radar Social)'],
      ['https://www.facebook.com/ECU911Austro/posts/789', 'ECU 911 Austro (Radar Social)'],
      [
        'https://www.facebook.com/FiscaliaEcuador/posts/321',
        'Fiscalía General del Estado (Radar Social)',
      ],
      ['https://www.facebook.com/PoliciaEcuador/posts/654', 'Policía Nacional Ecuador (Radar Social)'],
    ];
    for (const [url, expectedName] of expectedHandles) {
      assert.equal(COMPETITOR_SOCIAL_HANDLES_RE.test(url), true, `No matchea ${url}`);
      assert.equal(inferSourceNameFromUrl(url), expectedName, `Nombre incorrecto para ${url}`);
    }
  });

  it('buildExtractiveArticle en suceso sensible logra factualSeparation=10 y sourceAttribution>=7', () => {
    const raw: RawNewsItem = {
      sourceId: 'el-mercurio-sucesos-wp',
      sourceName: 'Diario El Mercurio · Sucesos',
      sourceType: 'verified-media',
      defaultCategory: 'actualidad',
      defaultZone: 'Cuenca',
      title: 'Policía detiene a sospechoso de robo en el sector de la Feria Libre en Cuenca',
      link: 'https://elmercurio.com.ec/cuenca/2026/12/20/ejemplo-robo-feria-libre/',
      publishedAt: '2026-12-20T11:00:00.000Z',
      rawSummary:
        'Un ciudadano fue aprehendido en el sector de la Feria Libre en Cuenca durante un operativo de control. Se incautaron indicios para las diligencias correspondientes.',
      publisherLabel: 'Diario El Mercurio',
    };

    const article = buildExtractiveArticle(raw);
    const report = evaluateEditorialQuality({
      title: article.title,
      summary: article.summary,
      keyPoints: article.keyPoints,
      bodyParagraphs: article.bodyParagraphs,
      sections: article.sections,
      factBox: article.factBox,
      citizenImpact: article.citizenImpact,
      locationQuery: article.locationQuery,
      category: article.category,
      zone: article.zone,
      sources: [{ name: raw.sourceName, url: raw.link }],
    });

    assert.equal(
      report.indicators.factualSeparation.score,
      10,
      `factualSeparation=${report.indicators.factualSeparation.score} (${report.indicators.factualSeparation.note})`
    );
    assert.ok(
      report.indicators.sourceAttribution.score >= 7,
      `sourceAttribution=${report.indicators.sourceAttribution.score}`
    );
  });

  it('reviseArticleForEditorialQuality corrige una nota sin atribución ni presunción y falla seguro ante JSON inválido', async () => {
    const raw: RawNewsItem = {
      sourceId: 'fiscalia-ecuador-azuay',
      sourceName: 'Fiscalía General del Estado',
      sourceType: 'official',
      defaultCategory: 'actualidad',
      defaultZone: 'Cuenca',
      title: 'Operativo judicial en sector Feria Libre de Cuenca deja un detenido',
      link: 'https://www.fiscalia.gob.ec/ejemplo-cuenca/',
      publishedAt: '2026-12-20T10:00:00.000Z',
      rawSummary:
        'Fiscalía y Policía Nacional ejecutaron un operativo en Cuenca. Un ciudadano quedó con prisión preventiva.',
      publisherLabel: 'Fiscalía General del Estado',
    };

    const weakDraft = {
      title: 'Operativo en la Feria Libre de Cuenca deja un detenido por investigación',
      summary: 'La diligencia se ejecutó en el sur de la ciudad y la causa sigue abierta.',
      keyPoints: ['Intervención en el sector Feria Libre.', 'Un ciudadano fue detenido en el lugar.'],
      bodyParagraphs: [
        'Un operativo ejecutado en el sector de la Feria Libre en Cuenca dejó un ciudadano detenido este domingo.',
        'La diligencia se cumplió en horas de la mañana con cierre parcial en calles cercanas al mercado.',
        'El caso pasó a conocimiento de las autoridades judiciales del cantón para las etapas correspondientes.',
        'Los comerciantes del sector retomaron actividades luego del retiro del cerco de seguridad.',
      ],
      category: 'actualidad' as const,
      zone: 'Cuenca' as const,
      badge: 'Cuenca',
      tags: ['cuenca', 'seguridad'],
      fbCaption: 'Operativo en la Feria Libre de Cuenca dejó un detenido este domingo. La zona ya opera con normalidad. ¿Cómo ves la seguridad en el sector?',
    };

    const before = evaluateEditorialQuality({
      ...weakDraft,
      sources: [{ name: raw.sourceName, url: raw.link }],
    });
    assert.ok(before.indicators.factualSeparation.score < 10);

    const improvedJson = {
      ...weakDraft,
      bodyParagraphs: [
        'La Fiscalía General del Estado informó que, según reporte preliminar, un operativo en el sector de la Feria Libre en Cuenca dejó a un ciudadano aprehendido.',
        'La Policía Nacional indicó que la diligencia se ejecutó en horas de la mañana con cierre temporal en vías cercanas al centro de abastos.',
        'El proceso continúa en investigación previa y se respeta la presunción de inocencia del presunto implicado hasta sentencia ejecutoriada.',
        'Autoridades locales señalaron que las actividades comerciales se retomaron una vez concluido el procedimiento.',
      ],
      citizenImpact: 'Se recomienda tomar precauciones y rutas alternas cuando haya operativos en los alrededores de la Feria Libre.',
    };

    const mockProvider: LLMProvider = {
      name: 'mock-llm',
      generateJson: async () => JSON.stringify(improvedJson),
    };
    const revised = await reviseArticleForEditorialQuality(weakDraft, before, raw, mockProvider);
    assert.ok(revised);
    const after = evaluateEditorialQuality({
      ...revised,
      sources: [{ name: raw.sourceName, url: raw.link }],
    });
    assert.equal(after.indicators.factualSeparation.score, 10);
    assert.ok(after.score > before.score);

    const brokenProvider: LLMProvider = {
      name: 'broken-llm',
      generateJson: async () => 'NOT VALID JSON {{{',
    };
    const safeNull = await reviseArticleForEditorialQuality(weakDraft, before, raw, brokenProvider);
    assert.equal(safeNull, null);
  });
});
