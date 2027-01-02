import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  buildRadarCuencaSnapshot,
  isDisruptionSignal,
  type RadarSourceArticle,
} from '@cholofino/shared';
import {
  formatRadarTelegramDigestLines,
  runRadarCuencaMonitor,
} from '../intelligence/radarCuencaMonitor.js';
import { runAutonomousPulse } from '../runAutonomousPulse.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const NOW = Date.parse('2027-01-02T15:00:00Z');

describe('PR #259 — Radar Cuenca: corredores, servicios, parroquias y anomalías', () => {
  it('clasifica alerta_activa (<24h con disrupción), aviso_reciente (<72h) y sin_alertas_recientes sin inventar "Abierta"', () => {
    const articles: RadarSourceArticle[] = [
      {
        slug: 'molleturo-cierre-1',
        title: 'Cierre vial por derrumbe en la vía Cuenca–Molleturo',
        summary: 'ECU 911 reporta cierre parcial en el km 49 por deslizamiento.',
        zone: 'Cuenca',
        publishedAt: '2027-01-02T11:00:00Z',
        tags: ['Molleturo', 'Vialidad'],
      },
      {
        slug: 'etapa-aviso-1',
        title: 'ETAPA EP informa mantenimiento preventivo de red de agua',
        summary: 'Trabajos técnicos programados en sector Sayausí.',
        zone: 'Cuenca',
        publishedAt: '2026-12-31T10:00:00Z',
        tags: ['ETAPA'],
      },
      {
        slug: 'emov-viejo-1',
        title: 'Tranvía operó con horario extendido por feriado',
        summary: 'EMOV reportó normalización del servicio urbano.',
        zone: 'Cuenca',
        publishedAt: '2026-12-20T10:00:00Z',
        tags: ['Tranvía'],
      },
    ];

    const snap = buildRadarCuencaSnapshot(articles, NOW);
    const molleturo = snap.tracks.find((t) => t.id === 'via-molleturo')!;
    const etapa = snap.tracks.find((t) => t.id === 'agua-etapa')!;
    const emov = snap.tracks.find((t) => t.id === 'movilidad-emov')!;
    const centrosur = snap.tracks.find((t) => t.id === 'energia-centrosur')!;

    assert.equal(molleturo.status, 'alerta_activa');
    assert.equal(molleturo.disruptionCount24h, 1);
    assert.equal(etapa.status, 'aviso_reciente');
    assert.equal(emov.status, 'sin_alertas_recientes');
    assert.ok(emov.latestBulletin, 'conserva último boletín de archivo de 30 días');
    assert.equal(centrosur.status, 'sin_alertas_recientes');
    assert.equal(centrosur.latestBulletin, null);

    // Regla de honestidad: nunca afirma "Abierta" ni "Normal" por falta de reportes
    const labels = snap.tracks.map((t) => t.statusLabel).join(' ');
    assert.equal(/\b(abierta|despejada|normal)\b/i.test(labels), false);
  });

  it('evita falsos positivos de cajas navideñas, 1 de mayo, La Voz del Tomebamba y notas de Quito', () => {
    const articles: RadarSourceArticle[] = [
      {
        slug: 'cajas-navidenas',
        title: 'Entregan cajas navideñas en el cantón Cuenca',
        summary: 'Jornada solidaria municipal con cajas de alimentos.',
        zone: 'Cuenca',
        publishedAt: '2027-01-02T12:00:00Z',
      },
      {
        slug: 'feriado-mayo',
        title: 'Feriado del 1 de mayo deja movimiento turístico en Cuenca',
        summary: 'Balance de hoteles y gastronomía.',
        zone: 'Cuenca',
        publishedAt: '2027-01-02T12:00:00Z',
      },
      {
        slug: 'radio-tomebamba',
        title: 'La Voz del Tomebamba informa sobre sesión municipal en Cuenca',
        summary: 'Radio Tomebamba transmitió la rueda de prensa.',
        zone: 'Cuenca',
        publishedAt: '2027-01-02T12:00:00Z',
      },
      {
        slug: 'quito-corte',
        title: 'Corte de agua en el norte de Quito por rotura de tubería',
        summary: 'EPMAPS suspende el servicio en Pichincha.',
        zone: 'Quito',
        publishedAt: '2027-01-02T13:00:00Z',
      },
    ];

    const snap = buildRadarCuencaSnapshot(articles, NOW);
    assert.equal(snap.tracks.find((t) => t.id === 'via-molleturo')?.count24h, 0);
    assert.equal(snap.tracks.find((t) => t.id === 'rios-clima')?.count24h, 0);
    assert.equal(snap.tracks.find((t) => t.id === 'agua-etapa')?.count24h, 0);
    assert.equal(snap.totals.territories7d, 0);
    assert.equal(isDisruptionSignal('La Voz del Tomebamba informa sesión municipal'), false);
    assert.equal(isDisruptionSignal('Crecida del río Tomebamba activa alerta naranja'), true);
  });

  it('mapea parroquias rurales sin inflar Centro Histórico y detecta spikes (>=2 disrupciones en 48h)', () => {
    const articles: RadarSourceArticle[] = [
      {
        slug: 'sayausi-1',
        title: 'Cierre de vía por deslizamiento en Sayausí',
        summary: 'Maquinaria despeja la zona en la parroquia Sayausí.',
        zone: 'Cuenca',
        publishedAt: '2027-01-02T10:00:00Z',
      },
      {
        slug: 'sayausi-2',
        title: 'Corte de agua potable por rotura de tubería en Sayausí',
        summary: 'ETAPA EP atiende fuga principal en Sayausí.',
        zone: 'Cuenca',
        publishedAt: '2027-01-01T18:00:00Z',
      },
      {
        slug: 'general-cuenca',
        title: 'Municipio de Cuenca aprueba ordenanza de presupuesto',
        summary: 'Sesión ordinaria del Concejo Cantonal de Cuenca.',
        zone: 'Cuenca',
        publishedAt: '2027-01-02T09:00:00Z',
      },
    ];

    const snap = buildRadarCuencaSnapshot(articles, NOW);
    const sayausi = snap.territories.find((t) => t.territoryId === 'sayausi');
    const centro = snap.territories.find((t) => t.territoryId === 'centro-historico');

    assert.ok(sayausi, 'debe mapear parroquia Sayausí');
    assert.equal(sayausi.severity, 'alta');
    assert.equal(sayausi.disruptionCount48h, 2);
    assert.equal(centro, undefined, 'nota cantonal genérica no debe inflar Centro Histórico');

    const terSpike = snap.spikes.find((s) => s.scope === 'territory' && s.refId === 'sayausi');
    assert.ok(terSpike, 'debe emitir spike territorial para Sayausí');
    assert.equal(terSpike.severity, 'alta');
    assert.equal(terSpike.autonomyLevel, 'B');
  });

  it('runRadarCuencaMonitor escribe atómicamente, respeta dryRun y se integra fail-open con runAutonomousPulse', async () => {
    const tmp = mkdtempSync(resolve(tmpdir(), 'cf-radar-'));
    try {
      const articles: RadarSourceArticle[] = [
        {
          slug: 'molleturo-a',
          title: 'Derrumbe obliga a cierre vial en vía Cuenca–Molleturo',
          summary: 'ECU 911 reporta paso interrumpido.',
          zone: 'Cuenca',
          publishedAt: '2027-01-02T12:00:00Z',
        },
        {
          slug: 'molleturo-b',
          title: 'Nuevo deslizamiento en Molleturo restringe paso vehicular',
          summary: 'MTOP trabaja en km 53.',
          zone: 'Cuenca',
          publishedAt: '2027-01-01T20:00:00Z',
        },
      ];

      const dryRes = await runRadarCuencaMonitor({
        repoRoot: tmp,
        dryRun: true,
        nowMs: NOW,
        articlesOverride: articles,
        skipTelemetry: true,
      });
      assert.equal(dryRes.snapshotWritten, false);
      assert.equal(existsSync(dryRes.snapshotPath), false);
      assert.ok(formatRadarTelegramDigestLines(dryRes.snapshot).length >= 2);

      const liveRes = await runRadarCuencaMonitor({
        repoRoot: tmp,
        dryRun: false,
        nowMs: NOW,
        articlesOverride: articles,
        skipTelemetry: true,
      });
      assert.equal(liveRes.snapshotWritten, true);
      assert.equal(existsSync(liveRes.snapshotPath), true);
      const saved = JSON.parse(readFileSync(liveRes.snapshotPath, 'utf-8'));
      assert.equal(saved.version, 1);
      assert.ok(saved.totals.spikesDetected >= 1);

      const pulse = await runAutonomousPulse({
        repoRoot: REPO_ROOT,
        dryRun: true,
        skipSeed: true,
        skipInvestigar: true,
        skipDocumentHarvest: true,
        skipSupervisor: true,
        skipCuencaGeo: true,
        skipTelegram: true,
        articlesOverride: [],
      });
      assert.equal(pulse.ok, true);
      assert.equal(typeof pulse.radar.activeAlertTracks, 'number');
      assert.equal(pulse.radar.snapshotWritten, false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('componentes web y endpoint cumplen seguridad (0 innerHTML, 0 define:vars) y api/ sigue en 9 archivos', () => {
    const panel = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/components/RadarCuencaPanel.astro'),
      'utf-8'
    );
    const page = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/cuenca-hoy/index.astro'),
      'utf-8'
    );
    const jsonRoute = readFileSync(
      resolve(REPO_ROOT, 'apps/web/src/pages/cuenca-hoy/radar.json.ts'),
      'utf-8'
    );

    assert.equal(panel.includes('innerHTML'), false);
    assert.equal(panel.includes('define:vars'), false);
    assert.ok(panel.includes('Nota metodológica'));
    assert.ok(panel.includes('api.open-meteo.com'));
    assert.ok(page.includes('<RadarCuencaPanel'));
    assert.ok(jsonRoute.includes('buildRadarCuencaSnapshot'));

    const apiFiles = readdirSync(resolve(REPO_ROOT, 'api')).filter((f) => f.endsWith('.ts'));
    assert.equal(apiFiles.length, 9);
  });
});
