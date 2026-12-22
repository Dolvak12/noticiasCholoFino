import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it, afterEach } from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import {
  buildEditorialPrompt,
  generateAiEditorialImage,
  resetImageProviderCooldownsForTest,
} from '../media/aiEditorialImageGenerator.js';
import {
  buildStickmanStoryboardSvg,
  classifyIncidentDiagramArchetype,
  getDefaultStickmanSteps,
  planStickmanStoryboardSteps,
  renderIncidentDiagramScene,
} from '../media/incidentDiagramGenerator.js';
import { shouldRenderDataFactsScene, type LoadedFonts } from '../media/videoGenerator.js';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_ENV = { ...process.env };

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

async function makeSamplePngBuffer(width: number, height: number): Promise<Buffer> {
  const channels = 3;
  const raw = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * channels;
      raw[idx] = (145 + ((x * 5 + y * 3) % 70)) % 256;
      raw[idx + 1] = (105 + ((x * 3 + y * 7) % 60)) % 256;
      raw[idx + 2] = (75 + ((x * 2 + y * 5) % 45)) % 256;
    }
  }
  return sharp(raw, { raw: { width, height, channels } }).png().toBuffer();
}

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  process.env = { ...ORIGINAL_ENV };
  resetImageProviderCooldownsForTest();
});

describe('PR #104 · Fase 2 Visual: Escenografías Stickman LLM, IA obligatoria y formato 9:16 + placas de datos', () => {
  it('clasifica los 10 arquetipos locales y devuelve null en notas culturales', () => {
    assert.equal(classifyIncidentDiagramArchetype('Linchamiento en Quingeo: quema de vehículo'), 'community_lynching');
    assert.equal(classifyIncidentDiagramArchetype('Asalto en moto en la Remigio Crespo'), 'moto_robbery');
    assert.equal(classifyIncidentDiagramArchetype('DINASED investiga homicidio en Cuenca'), 'homicide_investigation');
    assert.equal(classifyIncidentDiagramArchetype('Choque múltiple en la avenida España'), 'traffic_crash');
    assert.equal(classifyIncidentDiagramArchetype('Policía ejecuta allanamiento y captura'), 'police_operation');
    assert.equal(classifyIncidentDiagramArchetype('Bomberos controlan incendio en bodega'), 'fire_rescue');
    assert.equal(classifyIncidentDiagramArchetype('Deslizamiento provoca cierre vial en Molleturo'), 'road_blockade_landslide');
    assert.equal(classifyIncidentDiagramArchetype('Reportan incidente en cárcel de Turi'), 'jail_riot_turi');
    assert.equal(classifyIncidentDiagramArchetype('Alerta por billetes falsos en comercios'), 'fraud_scam_commerce');
    assert.equal(classifyIncidentDiagramArchetype('Denuncia vecinal por bache peligroso'), 'citizen_denuncia');
    assert.equal(classifyIncidentDiagramArchetype('Feria cultural en el Museo Pumapungo'), null);
  });

  it('renderiza storyboard stickman 1080x1920 progresivo con etiqueta RECONSTRUCCIÓN ILUSTRATIVA y sin azul petróleo', async () => {
    const tmpDir = join(tmpdir(), `cholofino-pr104-stickman-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });
    try {
      const fonts = loadTestFonts();
      const steps = getDefaultStickmanSteps('fire_rescue', 'Totoracocha, Cuenca');
      const svgPreview = buildStickmanStoryboardSvg(steps, '#d97706', 2);
      assert.ok(svgPreview.includes('FOCO DE HUMO'));
      assert.equal(svgPreview.toLowerCase().includes('#0b1120'), false);

      const step2Out = join(tmpDir, 'stickman-step2.jpg');
      const step3Out = join(tmpDir, 'stickman-step3.jpg');
      await renderIncidentDiagramScene({
        archetype: 'fire_rescue',
        title: 'Bomberos controlan incendio estructural en bodega de Totoracocha',
        locationLabel: 'Totoracocha, Cuenca',
        keyPoints: ['Vecinos alertaron llamas al ECU 911 y bomberos controlaron el fuego.'],
        zone: 'Totoracocha',
        steps,
        activeStep: 2,
        outPath: step2Out,
        fonts,
      });
      await renderIncidentDiagramScene({
        archetype: 'fire_rescue',
        title: 'Bomberos controlan incendio estructural en bodega de Totoracocha',
        locationLabel: 'Totoracocha, Cuenca',
        keyPoints: ['Vecinos alertaron llamas al ECU 911 y bomberos controlaron el fuego.'],
        zone: 'Totoracocha',
        steps,
        activeStep: 3,
        outPath: step3Out,
        fonts,
      });

      assert.equal(existsSync(step2Out), true);
      assert.equal(existsSync(step3Out), true);
      const m2 = await sharp(readFileSync(step2Out)).metadata();
      const m3 = await sharp(readFileSync(step3Out)).metadata();
      assert.equal(m2.width, 1080);
      assert.equal(m2.height, 1920);
      assert.equal(m3.width, 1080);
      assert.equal(m3.height, 1920);

      const genSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/media/incidentDiagramGenerator.ts'), 'utf8');
      assert.ok(genSrc.includes('RECONSTRUCCIÓN ILUSTRATIVA'));
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('planStickmanStoryboardSteps parsea JSON de LLM válido y cae al storyboard local si falla', async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.NVIDIA_API_KEY;
    delete process.env.CEREBRAS_API_KEY;
    delete process.env.MISTRAL_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    process.env.OPENROUTER_API_KEY = 'or-test-key';

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify([
                  { label: 'Deslizamiento vial', caption: 'Lluvias cubren calzada en km 90', pose: 'landslide_road' },
                  { label: 'Cierre preventivo', caption: 'Colocan cinta y desvían autos', pose: 'crime_tape' },
                  { label: 'Maquinaria en ruta', caption: 'Equipos limpian vía hacia la costa', pose: 'neighborhood_report' },
                ]),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const okSteps = await planStickmanStoryboardSteps({
      archetype: 'road_blockade_landslide',
      title: 'Cierre vial por deslizamiento en la Cuenca-Molleturo',
      locationLabel: 'Molleturo, Azuay',
    });
    assert.equal(okSteps.length, 3);
    assert.equal(okSteps[0]!.pose, 'landslide_road');
    assert.equal(okSteps[0]!.label, 'Deslizamiento vial');

    globalThis.fetch = (async () => new Response('invalid json response', { status: 200 })) as typeof fetch;
    const fallbackSteps = await planStickmanStoryboardSteps({
      archetype: 'road_blockade_landslide',
      title: 'Cierre vial por deslizamiento en la Cuenca-Molleturo',
      locationLabel: 'Molleturo, Azuay',
    });
    assert.equal(fallbackSteps.length, 3);
    assert.equal(fallbackSteps[0]!.pose, 'landslide_road');
  });

  it('genera imágenes IA verticales nativas 9:16 (1080x1920) enviando portrait_16_9 / 576x1024', async () => {
    const promptVertical = buildEditorialPrompt({
      title: 'Obras en el Parque Calderón de Cuenca',
      category: 'actualidad',
      zone: 'Centro Histórico',
      aspectRatio: '9:16',
    });
    assert.ok(promptVertical.includes('vertical 9:16'));

    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.CLOUDFLARE_ACCOUNT_ID;
    delete process.env.CLOUDFLARE_API_TOKEN;
    process.env.HF_TOKEN = 'hf-test-key';

    const tmpDir = join(tmpdir(), `cholofino-pr104-916-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });
    const sampleVertPng = await makeSamplePngBuffer(576, 1024);

    let receivedImageSize = '';
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === 'https://router.huggingface.co/fal-ai/fal-ai/flux/schnell') {
        const body = JSON.parse(String(init?.body || '{}')) as { image_size?: string };
        receivedImageSize = body.image_size || '';
        return new Response(new Uint8Array(sampleVertPng), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    try {
      const outVert = join(tmpDir, 'reel-vert.webp');
      const res = await generateAiEditorialImage({
        outPath: outVert,
        slug: 'obras-cuenca-vert',
        title: 'Obras en el Parque Calderón de Cuenca',
        category: 'actualidad',
        zone: 'Cuenca',
        sourceName: 'Test',
        aspectRatio: '9:16',
        variantAngle: 'secondary',
        relaxedQa: true,
      });
      assert.equal(res.ok, true);
      assert.equal(receivedImageSize, 'portrait_16_9');
      const meta = await sharp(readFileSync(outVert)).metadata();
      assert.equal(meta.width, 1080);
      assert.equal(meta.height, 1920);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('activa placas de datos ante cifras cívicas/económicas o factBox y exige reintento IA en visualResolver', () => {
    assert.equal(
      shouldRenderDataFactsScene({
        safeIncidentMode: false,
        nonMapSourceCount: 3,
        title: 'Inversión vial de USD 5,5 millones avanza en Cuenca y Girón',
        keyPoints: [
          'La obra beneficia a 12 parroquias rurales del Azuay.',
          'Se intervendrán 18 kilómetros de calzada.',
        ],
      }),
      true
    );
    assert.equal(
      shouldRenderDataFactsScene({
        safeIncidentMode: false,
        nonMapSourceCount: 3,
        title: 'Nota cultural tranquila',
        keyPoints: ['Solo un punto válido largo'],
      }),
      false
    );

    const vrSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/media/visualResolver.ts'), 'utf8');
    const retryPos = vrSrc.indexOf('ai:${input.slug}:primary-retry');
    const bankPos = vrSrc.indexOf('selectCuencaBankPhotos({');
    assert.ok(retryPos !== -1 && bankPos !== -1 && retryPos < bankPos, 'Reintento IA debe ir antes de selectCuencaBankPhotos');
    assert.ok(vrSrc.includes("aspectRatio: '9:16'"));

    const vgSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/media/videoGenerator.ts'), 'utf8');
    // Los rótulos salen de los datos de la nota; el motor ya no le pide a un modelo que escriba los pasos del suceso.
    assert.equal(vgSrc.includes('planStickmanStoryboardSteps('), false);
    assert.ok(vgSrc.includes('renderIncidentDiagramClip('));
    assert.ok(vgSrc.includes('incident_diagram_step2.jpg'));
  });
});
