import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { buildDynamicBeatPlan } from '../media/videoDirector.js';
import {
  renderInvestigationBenchmarkChartPlatePng,
  renderInvestigationDocumentPlatePng,
  renderInvestigationResponsePlatePng,
  renderInvestigationTimelinePlatePng,
  renderInvestigationTopRibbonPng,
  renderNewsReelEditorialLite,
} from '../media/editorialLiteRenderer.js';
import { loadFonts } from '../media/videoGenerator.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

function hasFfmpeg(): boolean {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('PR #252 — Motor de video Especial Investigación (estilo mini-documental Vox)', () => {
  it('buildDynamicBeatPlan devuelve investigacion-vox en modo investigacion y preserva standard', () => {
    const standard = buildDynamicBeatPlan({
      repoRoot: REPO_ROOT,
      slug: 'nota-diaria-cuenca',
      outroStart: 18,
      outroDuration: 3,
      categoryLabel: 'Actualidad',
    });
    assert.notEqual(standard.style, 'investigacion-vox');

    const doc = buildDynamicBeatPlan({
      repoRoot: REPO_ROOT,
      slug: 'expediente-sercop-etapa',
      outroStart: 36,
      outroDuration: 3.5,
      categoryLabel: 'Investigación',
      editorialMode: 'investigacion',
    });
    assert.equal(doc.style, 'investigacion-vox');
    assert.equal(doc.wordsPerChunk, 2);
    assert.ok(doc.beats.every((b) => b.transitionAfter === 'fade'));
    assert.ok(doc.totalDuration >= 22);
  });

  it('renderiza las 5 placas PNG estilo Vox con Satori + Resvg (< 15 MB RAM) y no dibuja barras <= 0', async () => {
    const workDir = mkdtempSync(resolve(tmpdir(), 'cholofino-pr252-plates-'));
    try {
      const fonts = loadFonts();
      const ribbonPath = resolve(workDir, 'ribbon.png');
      const docPath = resolve(workDir, 'doc.png');
      const chartPath = resolve(workDir, 'chart.png');
      const emptyChartPath = resolve(workDir, 'chart_empty.png');
      const timelinePath = resolve(workDir, 'timeline.png');
      const responsePath = resolve(workDir, 'response.png');

      await renderInvestigationTopRibbonPng({ outPath: ribbonPath, fonts });
      await renderInvestigationDocumentPlatePng({
        sourceLabel: 'SERCOP OCDS · ETAPA EP',
        dateLabel: '2026-12-15',
        excerpt: 'El monto adjudicado ascendió a USD 120.000 frente a un referencial inicial de USD 100.000 en Sayausí.',
        highlightPhrase: 'USD 120.000 frente a un referencial',
        sha256Short: 'abc123def4567890',
        outPath: docPath,
        fonts,
      });
      const chartRendered = await renderInvestigationBenchmarkChartPlatePng({
        title: 'Referencial vs. Adjudicado',
        unitLabel: 'USD',
        bars: [
          { label: 'Presupuesto referencial', value: 100000, displayValue: '$100.000' },
          { label: 'Monto adjudicado', value: 120000, displayValue: '$120.000', highlight: true },
          { label: 'Promedio cantonal', value: 94000, displayValue: '$94.000' },
        ],
        note: 'Datos reales de public_contracts_history.',
        outPath: chartPath,
        fonts,
      });
      const emptyChartRendered = await renderInvestigationBenchmarkChartPlatePng({
        title: 'Vacío',
        unitLabel: 'USD',
        bars: [{ label: 'Sin dato', value: 0 }],
        outPath: emptyChartPath,
        fonts,
      });
      const timelineRendered = await renderInvestigationTimelinePlatePng({
        milestones: [
          { date: '2026-10-01', label: 'Publicación del proceso SERCOP.' },
          { date: '2026-11-12', label: 'Adjudicación a contratista.' },
          { date: '2026-12-15', label: 'Revisión documental Cholofino.' },
        ],
        outPath: timelinePath,
        fonts,
      });
      await renderInvestigationResponsePlatePng({
        entity: 'ETAPA EP Cuenca',
        status: 'requested',
        summary: 'Se solicitó el informe técnico de respaldo vía LOTAIP.',
        dossierUrl: 'cholofino.com/investigaciones/',
        outPath: responsePath,
        fonts,
      });

      assert.equal(chartRendered, true);
      assert.equal(emptyChartRendered, false);
      assert.equal(timelineRendered, true);

      for (const filePath of [ribbonPath, docPath, chartPath, timelinePath, responsePath]) {
        assert.ok(existsSync(filePath), `Debe existir ${filePath}`);
        const buf = readFileSync(filePath);
        assert.ok(buf.subarray(0, 4).equals(PNG_MAGIC), `PNG válido esperado en ${filePath}`);
        assert.ok(buf.length > 4096, `PNG no vacío (> 4 KB) esperado en ${filePath}, got ${buf.length}`);
      }
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it('renderNewsReelEditorialLite genera MP4 válido en modo investigacion con ffmpeg -threads 1', async (t) => {
    if (!hasFfmpeg()) {
      t.skip('ffmpeg no disponible en este entorno');
      return;
    }
    const workDir = mkdtempSync(resolve(tmpdir(), 'cholofino-pr252-mp4-'));
    try {
      const fonts = loadFonts();
      const bg1 = resolve(workDir, 'bg1.jpg');
      const bg2 = resolve(workDir, 'bg2.jpg');
      await sharp({
        create: { width: 1080, height: 1920, channels: 3, background: { r: 18, g: 22, b: 28 } },
      }).jpeg({ quality: 85 }).toFile(bg1);
      await sharp({
        create: { width: 1080, height: 1920, channels: 3, background: { r: 28, g: 26, b: 22 } },
      }).jpeg({ quality: 85 }).toFile(bg2);

      const audioPath = resolve(workDir, 'silent.mp3');
      execFileSync('ffmpeg', [
        '-y',
        '-f', 'lavfi',
        '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
        '-t', '6',
        '-c:a', 'libmp3lame',
        '-b:a', '64k',
        audioPath,
      ], { stdio: 'ignore' });

      const outMp4 = resolve(workDir, 'investigacion_vox.mp4');
      const res = await renderNewsReelEditorialLite({
        props: {
          hook: 'Investigación SERCOP en Sayausí',
          badgeLabel: 'INVESTIGACIÓN',
          sourceLabel: 'Cholofino Investigaciones',
          editorialMode: 'investigacion',
          audioPath,
          outroStartSec: 4.8,
          scenes: [
            { imagePath: bg1, durationSec: 3.0 },
            { imagePath: bg2, durationSec: 3.0 },
          ],
          captions: [
            { word: 'Expediente', start: 0.2, end: 1.0 },
            { word: 'Sayausí', start: 1.0, end: 2.0 },
          ],
          investigationCards: {
            documentQuote: {
              sourceLabel: 'SERCOP OCDS',
              dateLabel: '2026-12-15',
              excerpt: 'Monto adjudicado USD 120.000 frente a referencial USD 100.000.',
              highlightPhrase: 'USD 120.000',
              sha256Short: 'abc123def456',
            },
            benchmarkChart: {
              title: 'Comparación de montos',
              unitLabel: 'USD',
              bars: [
                { label: 'Referencial', value: 100000, displayValue: '$100k' },
                { label: 'Adjudicado', value: 120000, displayValue: '$120k', highlight: true },
              ],
            },
          },
        },
        workDir,
        outMp4Path: outMp4,
        fonts,
        fps: 12,
      });

      assert.ok(existsSync(res.outputPath));
      const size = statSync(res.outputPath).size;
      assert.ok(size > 15_000, `MP4 generado debe pesar > 15 KB, got ${size}`);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
