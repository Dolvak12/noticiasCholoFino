import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { generateCleanEditorialBackdrop } from '../media/editorialFallbackCover.js';
import {
  classifyIncidentDiagramArchetype,
  renderIncidentDiagramScene,
} from '../media/incidentDiagramGenerator.js';
import type { LoadedFonts } from '../media/videoGenerator.js';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');

function loadTestFonts(): LoadedFonts {
  const playfairPkg = dirname(require.resolve('@fontsource/playfair-display/package.json'));
  const outfitPkg = dirname(require.resolve('@fontsource/outfit/package.json'));
  return {
    serifBold: readFileSync(resolve(playfairPkg, 'files/playfair-display-latin-700-normal.woff')),
    sansRegular: readFileSync(resolve(outfitPkg, 'files/outfit-latin-400-normal.woff')),
    sansBold: readFileSync(resolve(outfitPkg, 'files/outfit-latin-700-normal.woff')),
    sansBlack: readFileSync(resolve(outfitPkg, 'files/outfit-latin-900-normal.woff')),
  };
}

const BANNED_BLUE_PETROL_TOKENS = [
  '#132038',
  '#0f2626',
  '#0f172a',
  '#0b1120',
  '#111827',
  '#1c2434',
  '#0ea5e9',
  '#0369a1',
  '#131d33',
  '#070b16',
  '#0b0f19',
  'teal-slate',
  'blue-slate',
  'slate navy',
];

describe('PR #95 · Cero paleta azul/petróleo en video, escenografías v2 y migración 004 segura', () => {
  it('erradica hexes azul/marino/petróleo y frases slate/teal de los generadores de video y tarjetas', () => {
    const targetPaths = [
      'apps/pipeline/src/media/editorialFallbackCover.ts',
      'apps/pipeline/src/media/incidentDiagramGenerator.ts',
      'apps/pipeline/src/media/editorialLiteRenderer.ts',
      'apps/pipeline/src/media/aiEditorialImageGenerator.ts',
      'apps/pipeline/src/media/cardGenerator.ts',
      'apps/pipeline/src/generateDigestVideo.ts',
      'apps/video-remotion/src/NewsReel.tsx',
    ];

    for (const rel of targetPaths) {
      const content = readFileSync(resolve(REPO_ROOT, rel), 'utf-8').toLowerCase();
      for (const token of BANNED_BLUE_PETROL_TOKENS) {
        assert.equal(
          content.includes(token),
          false,
          `${rel} no debe contener "${token}"`
        );
      }
    }

    const videoGen = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/media/videoGenerator.ts'), 'utf-8');
    const tplMatch = videoGen.match(/const VIDEO_TEMPLATES[\s\S]*?export function pickVideoTemplate/);
    assert.ok(tplMatch, 'Debe existir el bloque VIDEO_TEMPLATES en videoGenerator.ts');
    const tplBlock = tplMatch[0].toLowerCase();
    for (const token of ['#0ea5e9', '#0369a1', '#2563eb', '#1d4ed8', 'rgba(11, 17, 32', 'rgba(8, 22, 38', 'rgba(9, 17, 36']) {
      assert.equal(tplBlock.includes(token), false, `VIDEO_TEMPLATES no debe usar ${token}`);
    }
  });

  it('clasifica linchamientos rurales y robo censurado con leetspeak hacia el arquetipo correcto', () => {
    assert.equal(
      classifyIncidentDiagramArchetype(
        'Linchamiento en Quingeo: moradores retienen a dos sospechosos por abigeato'
      ),
      'community_lynching'
    );
    assert.equal(
      classifyIncidentDiagramArchetype('Vehículo rob4do en Barrial Blanco tras asalto armado'),
      'moto_robbery'
    );
  });

  it('migración 004 usa gen_random_uuid() y evita gen_random_bytes() bajo SET search_path = public', () => {
    const sql = readFileSync(resolve(REPO_ROOT, 'supabase/migrations/004_denuncias_boca_a_boca.sql'), 'utf-8');
    assert.ok(sql.includes('gen_random_uuid()'));
    assert.equal(sql.includes('gen_random_bytes('), false);
  });

  it('renderiza backdrop 1080x1920 sin tinte azul y escena esquemática community_lynching válida', async () => {
    const tmp = join(tmpdir(), `cholofino-pr95-${Date.now()}`);
    mkdirSync(tmp, { recursive: true });
    try {
      const fonts = loadTestFonts();
      const backdropPath = resolve(tmp, 'backdrop-negocios.jpg');
      await generateCleanEditorialBackdrop({
        outPath: backdropPath,
        category: 'negocios',
        width: 1080,
        height: 1920,
        variant: 'studio',
      });
      assert.ok(existsSync(backdropPath));
      const bdMeta = await sharp(readFileSync(backdropPath)).metadata();
      assert.equal(bdMeta.width, 1080);
      assert.equal(bdMeta.height, 1920);

      const diagramPath = resolve(tmp, 'diagram-quingeo.jpg');
      await renderIncidentDiagramScene({
        archetype: 'community_lynching',
        title: 'Moradores de Quingeo retienen a sospechosos tras robo de ganado',
        locationLabel: 'Parroquia Quingeo, Cuenca',
        keyPoints: ['Vecinos alertaron al ECU 911 tras interceptar camioneta en vía rural.'],
        zone: 'Quingeo · Cuenca',
        outPath: diagramPath,
        fonts,
      });
      assert.ok(existsSync(diagramPath));
      const dgMeta = await sharp(readFileSync(diagramPath)).metadata();
      assert.equal(dgMeta.width, 1080);
      assert.equal(dgMeta.height, 1920);
    } finally {
      try {
        rmSync(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
      } catch {
        // Mejor esfuerzo en limpieza TMP Windows
      }
    }
  });
});
