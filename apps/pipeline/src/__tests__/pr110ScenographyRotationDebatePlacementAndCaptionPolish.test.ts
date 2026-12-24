import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import sharp from 'sharp';
import {
  generateIncidentEditorialIllustration,
  renderEditorialFactsInfogramScene,
  resetImageProviderCooldownsForTest,
  selectEditorialFactsVariant,
} from '../media/aiEditorialImageGenerator.js';
import { groupEditorialCaptions } from '../media/editorialLiteRenderer.js';
import {
  readRecentScenographyStyles,
  recordScenographyStyle,
  selectIncidentDioramaArtStyle,
  selectIncidentScenographyStyle,
  type IncidentDiagramArchetype,
  type IncidentScenographyStyle,
} from '../media/incidentDiagramGenerator.js';
import type { LoadedFonts } from '../media/videoGenerator.js';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PIPELINE_ROOT = resolve(__dirname, '../..');

function cleanupTempDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  } catch {
    // Safeguard para bloqueos transitorios en Windows
  }
}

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

async function createBackdropFile(filePath: string): Promise<void> {
  const width = 640;
  const height = 480;
  const channels = 3;
  const raw = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * channels;
      raw[idx] = Math.min(255, Math.max(20, 75 + ((x >> 4) * 7) % 90));
      raw[idx + 1] = Math.min(255, Math.max(20, 62 + ((y >> 4) * 5) % 80));
      raw[idx + 2] = Math.min(255, Math.max(20, 52 + (((x + y) >> 5) * 6) % 70));
    }
  }
  await sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 86 }).toFile(filePath);
}

test('PR #110 · selectIncidentScenographyStyle rota los 3 estilos y evita rachas consecutivas', () => {
  const cases: Array<{ slug: string; archetype: IncidentDiagramArchetype }> = [
    { slug: '2026-12-16-robo-feria-libre', archetype: 'moto_robbery' },
    { slug: '2026-12-16-incendio-totoracocha', archetype: 'fire_rescue' },
    { slug: '2026-12-16-deslizamiento-via-giron', archetype: 'road_blockade_landslide' },
    { slug: '2026-12-16-operativo-centro-cuenca', archetype: 'police_operation' },
    { slug: '2026-12-16-choque-americas-ordonez', archetype: 'traffic_crash' },
    { slug: '2026-12-16-linchamiento-quingeo', archetype: 'community_lynching' },
    { slug: '2026-12-16-estafa-locales-cuenca', archetype: 'fraud_scam_commerce' },
    { slug: '2026-12-16-denuncia-sinincay-agua', archetype: 'citizen_denuncia' },
    { slug: '2026-12-16-peritaje-parque-calderon', archetype: 'homicide_investigation' },
    { slug: '2026-12-16-alerta-crs-turi', archetype: 'jail_riot_turi' },
    { slug: '2026-12-16-asalto-bus-banos', archetype: 'moto_robbery' },
    { slug: '2026-12-16-cierre-molleturo-km49', archetype: 'road_blockade_landslide' },
  ];

  const recent: IncidentScenographyStyle[] = [];
  const seen = new Set<IncidentScenographyStyle>();

  for (const item of cases) {
    const picked = selectIncidentScenographyStyle({
      slug: item.slug,
      archetype: item.archetype,
      hasAiImageProvider: true,
      keyPointCount: 3,
      recentStyles: recent,
    });
    if (recent.length > 0) {
      assert.notEqual(
        picked,
        recent[recent.length - 1],
        `No debe repetir estilo consecutivo para ${item.slug}`
      );
    }
    recent.push(picked);
    seen.add(picked);
  }

  assert.equal(seen.has('stickman-v3'), true);
  assert.equal(seen.has('ai-diorama'), true);
  assert.equal(seen.has('tactical-dossier'), true);

  // Sin proveedor IA ni suficientes keyPoints, degrada de forma segura a stickman-v3
  assert.equal(
    selectIncidentScenographyStyle({
      slug: 'test-only-stickman',
      archetype: 'moto_robbery',
      hasAiImageProvider: false,
      keyPointCount: 1,
      recentStyles: ['stickman-v3'],
    }),
    'stickman-v3'
  );

  // Historial en archivo temporal no ensucia el repo
  const tmp = mkdtempSync(resolve(tmpdir(), 'cholofino-pr110-hist-'));
  try {
    const histPath = resolve(tmp, 'styles.json');
    recordScenographyStyle('stickman-v3', histPath);
    recordScenographyStyle('ai-diorama', histPath);
    assert.deepEqual(readRecentScenographyStyles(histPath), ['stickman-v3', 'ai-diorama']);
  } finally {
    cleanupTempDir(tmp);
  }
});

test('PR #110 · selectIncidentDioramaArtStyle y selectEditorialFactsVariant distribuyen variantes', () => {
  const dioramaStyles = new Set(
    ['s-1', 's-2', 's-3', 's-4', 's-5', 's-6', 's-7', 's-8', 's-9'].map((slug) =>
      selectIncidentDioramaArtStyle(slug, 'moto_robbery')
    )
  );
  assert.equal(dioramaStyles.has('vox-isometric'), true);
  assert.equal(dioramaStyles.has('woodcut-noir'), true);
  assert.equal(dioramaStyles.has('architectural-cutaway'), true);

  const urgentVariants = new Set(
    ['u-1', 'u-2', 'u-3', 'u-4', 'u-5', 'u-6'].map((slug) =>
      selectEditorialFactsVariant({ slug, isUrgent: true })
    )
  );
  assert.equal(urgentVariants.has('tactical-dossier'), true);
  assert.equal(urgentVariants.has('impact-bicolor'), true);
});

test('PR #110 · renderEditorialFactsInfogramScene genera placa tactical-dossier 1080x1920 sin tonos azules', async () => {
  const tmp = mkdtempSync(resolve(tmpdir(), 'cholofino-pr110-dossier-'));
  try {
    const fonts = loadTestFonts();
    const bgPath = resolve(tmp, 'backdrop.jpg');
    const outPath = resolve(tmp, 'editorial_facts_card.jpg');
    await createBackdropFile(bgPath);

    const ok = await renderEditorialFactsInfogramScene({
      outPath,
      badge: 'SEGURIDAD',
      title: 'Operativo nocturno bloqueó fuga tras asalto en El Vergel',
      locationLabel: 'El Vergel · Cuenca',
      keyPoints: [
        'Dos sospechosos retenidos cerca de la avenida 12 de Abril.',
        'La Policía incautó una motocicleta sin placa y dos teléfonos.',
        'Tránsito restringió un carril durante cuarenta minutos.',
      ],
      isUrgent: true,
      variant: 'tactical-dossier',
      backgroundPhotoPath: bgPath,
      fonts,
    });

    assert.equal(ok, true);
    assert.equal(existsSync(outPath), true);
    const buf = readFileSync(outPath);
    assert.ok(buf.byteLength > 20_000);
    const meta = await sharp(buf).metadata();
    assert.equal(meta.width, 1080);
    assert.equal(meta.height, 1920);
  } finally {
    cleanupTempDir(tmp);
  }
});

test('PR #110 · groupEditorialCaptions corta en pausas vocálicas y reinicios de oración sin romper nombres propios', () => {
  // Pausa >= 0.16s antes de mayúscula inicial divide la oración aunque falte punto final
  const splitChunks = groupEditorialCaptions([
    { word: 'cerraron', start: 8.6, end: 8.95 },
    { word: 'el', start: 8.97, end: 9.08 },
    { word: 'sector', start: 9.1, end: 9.42 },
    { word: 'Las', start: 9.64, end: 9.9 },
    { word: 'cámaras', start: 9.92, end: 10.3 },
  ]);
  assert.equal(splitChunks.length, 2);
  assert.deepEqual(
    splitChunks[0]?.words.map((w) => w.word),
    ['cerraron', 'el', 'sector']
  );
  assert.deepEqual(
    splitChunks[1]?.words.map((w) => w.word),
    ['Las', 'cámaras']
  );

  // Nombre propio dentro de la misma oración con pausa mínima (< 0.10s) permanece junto
  const intactChunks = groupEditorialCaptions([
    { word: 'en', start: 1.0, end: 1.15 },
    { word: 'sector', start: 1.17, end: 1.4 },
    { word: 'El', start: 1.44, end: 1.56 },
    { word: 'Arenal', start: 1.58, end: 1.95 },
  ]);
  assert.equal(intactChunks.length, 1);
  assert.deepEqual(
    intactChunks[0]?.words.map((w) => w.word),
    ['en', 'sector', 'El', 'Arenal']
  );
});

test('PR #110 · la pregunta ocupa la pantalla sin montarse sobre la cifra ni el mapa y videoGenerator preserva stickman + rotación', () => {
  const edSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/editorialLiteRenderer.ts'), 'utf8');
  const vgSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/videoGenerator.ts'), 'utf8');
  const aiSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/aiEditorialImageGenerator.ts'), 'utf8');
  const diagSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/incidentDiagramGenerator.ts'), 'utf8');

  assert.match(edSrc, /poner\(debatePromptInfo\.file, `0:0:eof_action=repeat:enable=/);
  assert.ok(edSrc.includes('renderFullscreenQuestionPng'));
  assert.match(edSrc, /for \(const r of \[\.\.\.blockedTopRanges\]/);
  assert.ok(!edSrc.includes("y=292:eof_action=repeat:enable='between(t\\\\,${dpSt}"));

  // lowerThirdInfo se calcula antes que debatePromptInfo para garantizar no-solapamiento
  const ltDeclPos = edSrc.indexOf('let lowerThirdInfo:');
  const dpDeclPos = edSrc.indexOf('let debatePromptInfo:');
  assert.ok(ltDeclPos > 0 && dpDeclPos > ltDeclPos);

  // videoGenerator integra selector rotativo sin perder los steps stickman ni diorama
  assert.ok(vgSrc.includes('selectIncidentScenographyStyle'));
  assert.ok(vgSrc.includes('incident_diagram_diorama.jpg'));
  assert.ok(vgSrc.includes("variant: 'tactical-dossier'"));
  assert.ok(vgSrc.includes('incident_diagram_step1.jpg'));
  assert.ok(vgSrc.includes('incident_diagram_step2.jpg'));
  assert.ok(vgSrc.includes('incident_diagram_step3.jpg'));

  // Cero tonos azules o petróleo prohibidos por PR #95
  const banned = [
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
  for (const src of [edSrc, aiSrc, diagSrc]) {
    const lower = src.toLowerCase();
    for (const token of banned) {
      assert.equal(lower.includes(token), false, `Token azul/petróleo prohibido encontrado: ${token}`);
    }
  }
});

test('PR #110 · tryCloudflareFlux envía { prompt, steps } sin width/height a flux-1-schnell para evitar HTTP 400', async () => {
  const prevAcc = process.env.CLOUDFLARE_ACCOUNT_ID;
  const prevTok = process.env.CLOUDFLARE_API_TOKEN;
  const prevFetch = globalThis.fetch;
  resetImageProviderCooldownsForTest();
  process.env.CLOUDFLARE_ACCOUNT_ID = 'cf-acct-test';
  process.env.CLOUDFLARE_API_TOKEN = 'cf-tok-test';

  let sentPayload: Record<string, unknown> | null = null;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/ai/run/@cf/black-forest-labs/flux-1-schnell')) {
      sentPayload = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      const png = await sharp({
        create: { width: 576, height: 1024, channels: 3, background: { r: 160, g: 120, b: 90 } },
      })
        .png()
        .toBuffer();
      return new Response(new Uint8Array(png), {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;

  const tmp = mkdtempSync(resolve(tmpdir(), 'cholofino-pr110-cf-'));
  try {
    const outPath = resolve(tmp, 'diorama.jpg');
    const ok = await generateIncidentEditorialIllustration({
      outPath,
      slug: '2026-12-16-robo-feria-libre',
      archetype: 'moto_robbery',
      title: 'Asalto en El Arenal',
      fonts: loadTestFonts(),
    });
    assert.equal(ok, true);
    assert.ok(sentPayload);
    const payload = sentPayload as Record<string, unknown>;
    assert.equal(typeof payload.prompt, 'string');
    assert.equal(typeof payload.steps, 'number');
    assert.equal('width' in payload, false);
    assert.equal('height' in payload, false);
  } finally {
    resetImageProviderCooldownsForTest();
    globalThis.fetch = prevFetch;
    if (prevAcc === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = prevAcc;
    if (prevTok === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = prevTok;
    cleanupTempDir(tmp);
  }
});
