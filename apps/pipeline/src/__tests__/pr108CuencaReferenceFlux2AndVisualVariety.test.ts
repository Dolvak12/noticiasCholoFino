import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import sharp from 'sharp';
import {
  generateAiEditorialImage,
  resetImageProviderCooldownsForTest,
} from '../media/aiEditorialImageGenerator.js';
import {
  HIGH_CONFIDENCE_LANDMARK_TOPICS,
  pickCuencaBankReferencePhoto,
  selectHighConfidenceRealCuencaCover,
} from '../media/cuencaPhotoBank.js';
import {
  resolveVisualsForArticle,
  shouldRotateRealCuencaCover,
} from '../media/visualResolver.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../../../../');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

function cleanupTempDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  } catch {
    // Windows libvips/AV transient lock on tmpdir cleanup should not fail passing tests
  }
}

async function createTexturedJpegBuffer(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
  seed: number
): Promise<Buffer> {
  // Deterministic macro regions (distinct dHash per seed) + fine texture (>20KB JPEG)
  const channels = 3;
  const raw = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * channels;
      const macro =
        (((Math.floor(x / 64) * 19 + Math.floor(y / 64) * 31 + seed * 43) % 97) - 48) * 1.4;
      const fine = ((x * (13 + seed) + y * (29 + seed) + (x ^ y) * 7) % 41) - 20;
      raw[idx] = Math.min(255, Math.max(0, Math.round(r + macro + fine)));
      raw[idx + 1] = Math.min(255, Math.max(0, Math.round(g + macro * 0.7 - fine)));
      raw[idx + 2] = Math.min(255, Math.max(0, Math.round(b - macro * 0.6 + fine)));
    }
  }
  const buf = await sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 88 }).toBuffer();
  assert.ok(buf.byteLength >= 15000, `Test fixture JPEG too small: ${buf.byteLength}`);
  return buf;
}

function withEnvOverrides(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<void>
): Promise<void> {
  const previous: Record<string, string | undefined> = {};
  for (const key of Object.keys(overrides)) {
    previous[key] = process.env[key];
    if (overrides[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = overrides[key];
    }
  }
  return fn().finally(() => {
    for (const key of Object.keys(overrides)) {
      if (previous[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previous[key];
      }
    }
  });
}

test('PR #108: HIGH_CONFIDENCE_LANDMARK_TOPICS excluye wildcards y cubre hitos reales de Cuenca', () => {
  assert.equal(HIGH_CONFIDENCE_LANDMARK_TOPICS.has('cuenca'), false);
  assert.equal(HIGH_CONFIDENCE_LANDMARK_TOPICS.has('ecuador'), false);
  assert.equal(HIGH_CONFIDENCE_LANDMARK_TOPICS.has('actualidad'), false);
  assert.equal(HIGH_CONFIDENCE_LANDMARK_TOPICS.has('tranvia'), true);
  assert.equal(HIGH_CONFIDENCE_LANDMARK_TOPICS.has('tomebamba'), true);
  assert.equal(HIGH_CONFIDENCE_LANDMARK_TOPICS.has('catedral'), true);
  assert.equal(HIGH_CONFIDENCE_LANDMARK_TOPICS.has('cajas'), true);
});

test('PR #108: pickCuencaBankReferencePhoto retorna null fuera de Cuenca/Azuay y prioriza luz diurna vs nocturna', () => {
  const nonCuenca = pickCuencaBankReferencePhoto({
    title: 'SRI actualiza tabla de impuesto a la renta en Ecuador',
    summary: 'Disposición rige a escala nacional para contribuyentes.',
    category: 'Negocios',
    zone: 'Ecuador',
    slug: 'sri-nacional',
    webPublicDir: WEB_PUBLIC_DIR,
  });
  assert.equal(nonCuenca, null);

  const daytimeTranvia = pickCuencaBankReferencePhoto({
    title: 'Tranvía de Cuenca ajusta frecuencias en hora pico matutina',
    summary: 'Operación regular a lo largo de la avenida Las Américas.',
    category: 'Actualidad',
    zone: 'Cuenca',
    slug: 'tranvia-dia-cuenca',
    webPublicDir: WEB_PUBLIC_DIR,
  });
  assert.ok(daytimeTranvia);
  assert.match(daytimeTranvia.id, /^(?:tranvia-cuenca|cuenca-20261217_)/);
  assert.equal(daytimeTranvia.isNightShot, false);
  assert.ok(daytimeTranvia.visualCue.length > 20);
  assert.equal(existsSync(daytimeTranvia.filePath), true);

  const genericDayCuenca = pickCuencaBankReferencePhoto({
    title: 'Empleo juvenil y capacitación digital crecen en Cuenca',
    summary: 'Programas locales impulsan nuevos talleres comunitarios.',
    category: 'Actualidad',
    zone: 'Cuenca',
    slug: 'empleo-cuenca-ref',
    webPublicDir: WEB_PUBLIC_DIR,
  });
  assert.ok(genericDayCuenca);
  assert.equal(genericDayCuenca.isNightShot, false);
  assert.equal(existsSync(genericDayCuenca.filePath), true);

  const nightBus = pickCuencaBankReferencePhoto({
    title: 'Control de buses urbanos durante la noche e iluminación nocturna en Cuenca',
    summary: 'Operativos nocturnos verifican rutas en el centro histórico.',
    category: 'Actualidad',
    zone: 'Cuenca',
    slug: 'bus-noche-cuenca',
    webPublicDir: WEB_PUBLIC_DIR,
  });
  assert.ok(nightBus);
  assert.equal(nightBus.isNightShot, true);
});

test('PR #108: selectHighConfidenceRealCuencaCover solo acepta coincidencias temáticas reales landscape y respeta excludeKeys', () => {
  const unrelated = selectHighConfidenceRealCuencaCover({
    title: 'Conversatorio sobre empleo formal en Cuenca',
    summary: 'Jornada de capacitación laboral en auditorio privado.',
    category: 'Negocios',
    zone: 'Cuenca',
    slug: 'empleo-sin-hito',
    webPublicDir: WEB_PUBLIC_DIR,
  });
  assert.equal(unrelated, null);

  const tomm = selectHighConfidenceRealCuencaCover({
    title: 'Monitoreo preventivo del río Tomebamba tras lluvias en Cuenca',
    summary: 'Autoridades vigilan caudales en el sector de El Barranco.',
    category: 'Actualidad',
    zone: 'Cuenca',
    slug: 'rio-tomebamba-alerta',
    webPublicDir: WEB_PUBLIC_DIR,
  });
  assert.ok(tomm);
  assert.ok(['rio-tomebamba', 'puente-roto-barranco', 'cajas-agua'].includes(tomm.id));

  const excluded = selectHighConfidenceRealCuencaCover({
    title: 'Torneo de fútbol en el estadio de Cuenca suma apoyo local',
    summary: 'Deportivo Cuenca prepara encuentro de fin de semana.',
    category: 'Deportes',
    zone: 'Cuenca',
    slug: 'estadio-cuenca-torneo',
    webPublicDir: WEB_PUBLIC_DIR,
    excludeKeys: new Set(['cuenca-bank:estadio-cuenca']),
  });
  assert.equal(excluded, null);
});

test('PR #108: shouldRotateRealCuencaCover alterna tras portadas IA consecutivas y nunca repite cuenca-bank seguido', () => {
  assert.equal(shouldRotateRealCuencaCover([]), false);
  assert.equal(shouldRotateRealCuencaCover([{ key: 'ai:nota-1' }]), false);
  assert.equal(
    shouldRotateRealCuencaCover([
      { key: 'ai:nota-1' },
      { key: 'ai:nota-1:sec' },
      { key: 'ai:nota-1:tert' },
      { key: 'ai:nota-2:primary-retry' },
    ]),
    true
  );
  assert.equal(
    shouldRotateRealCuencaCover([
      { key: 'ai:nota-1' },
      { key: 'ai:nota-2' },
      { key: 'cuenca-bank:tranvia-cuenca' },
    ]),
    false
  );
  assert.equal(
    shouldRotateRealCuencaCover([
      { key: 'cuenca-bank:tranvia-cuenca' },
      { key: 'ai:nota-3' },
      { key: 'ai:nota-4' },
    ]),
    true
  );
});

test('PR #108: generateAiEditorialImage usa flux-2-klein-4b con multipart input_image_0 y salta ref en conceptual_press', async () => {
  const workDir = mkdtempSync(resolve(tmpdir(), 'cholofino-pr108-ai-'));
  const origFetch = globalThis.fetch;
  try {
    resetImageProviderCooldownsForTest();
    const outPath1 = resolve(workDir, 'doc-cuenca.webp');
    const outPath2 = resolve(workDir, 'policy-press.webp');
    const outPath3 = resolve(workDir, 'fallback-hf.webp');
    const refPath = resolve(WEB_PUBLIC_DIR, 'images/cuenca-bank/rio-tomebamba-cuenca.jpg');
    const sampleImg = await createTexturedJpegBuffer(1024, 576, 160, 120, 90, 1);
    const sampleImgB = await createTexturedJpegBuffer(1024, 576, 70, 150, 110, 5);

    const calledUrls: string[] = [];
    let sawFormDataWithInput0 = false;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      calledUrls.push(url);
      if (url.includes('/ai/run/@cf/black-forest-labs/flux-2-klein-4b')) {
        if (init?.body instanceof FormData) {
          const file = init.body.get('input_image_0');
          const prompt = String(init.body.get('prompt') || '');
          if (file instanceof Blob && file.size > 500 && prompt.includes('Tomebamba')) {
            sawFormDataWithInput0 = true;
          }
        }
        return new Response(
          JSON.stringify({ success: true, result: { image: sampleImg.toString('base64') } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/ai/run/@cf/black-forest-labs/flux-1-schnell')) {
        return new Response(
          JSON.stringify({ success: true, result: { image: sampleImgB.toString('base64') } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    await withEnvOverrides(
      {
        CLOUDFLARE_ACCOUNT_ID: 'cf-acc-test',
        CLOUDFLARE_API_TOKEN: 'cf-tok-test',
        HF_TOKEN: undefined,
        GEMINI_API_KEY: undefined,
        POLLINATIONS_API_KEY: undefined,
        ENABLE_GEMINI_IMAGE: undefined,
      },
      async () => {
        const resDoc = await generateAiEditorialImage({
          outPath: outPath1,
          slug: 'doc-cuenca-test',
          title: 'Trabajos de estabilización avanzan en las orillas del río Tomebamba en Cuenca',
          summary: 'Cuadrillas municipales intervienen taludes tras las lluvias.',
          category: 'Actualidad',
          zone: 'Cuenca',
          sourceName: 'Municipio de Cuenca',
          relaxedQa: true,
          referenceImagePath: refPath,
          referenceVisualCue: 'Tomebamba River corridor in Cuenca Ecuador with historic overhanging colonial houses',
        });
        assert.equal(resDoc.ok, true);
        assert.equal(resDoc.provider, 'cloudflare-flux-2-ref');
        assert.equal(sawFormDataWithInput0, true);
        const metaDoc = await sharp(readFileSync(outPath1)).metadata();
        assert.equal(metaDoc.width, 1200);
        assert.equal(metaDoc.height, 675);
        assert.equal(metaDoc.format, 'webp');

        const urlsBeforePress = calledUrls.length;
        const resPress = await generateAiEditorialImage({
          outPath: outPath2,
          slug: 'concejo-ordenanza-test',
          title: 'Concejo Cantonal analiza nueva ordenanza tributaria en Cuenca',
          summary: 'Comisión revisa reformas presupuestarias.',
          category: 'Política',
          zone: 'Cuenca',
          sourceName: 'Concejo de Cuenca',
          relaxedQa: true,
          referenceImagePath: refPath,
          referenceVisualCue: 'Tomebamba River corridor in Cuenca',
        });
        assert.equal(resPress.ok, true);
        assert.equal(resPress.provider, 'cloudflare-flux');
        const pressCalls = calledUrls.slice(urlsBeforePress);
        assert.equal(pressCalls.some((u) => u.includes('flux-2-klein-4b')), false);
        assert.equal(pressCalls.some((u) => u.includes('flux-1-schnell')), true);
      }
    );

    // Fallback cleanly to Hugging Face when FLUX.2 hits daily neuron quota 429
    resetImageProviderCooldownsForTest();
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/ai/run/@cf/')) {
        return new Response('Daily free allocation of 10,000 neurons exceeded', { status: 429 });
      }
      if (url.includes('router.huggingface.co')) {
        return new Response(new Uint8Array(sampleImg), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    await withEnvOverrides(
      {
        CLOUDFLARE_ACCOUNT_ID: 'cf-acc-test',
        CLOUDFLARE_API_TOKEN: 'cf-tok-test',
        HF_TOKEN: 'hf-tok-test',
        GEMINI_API_KEY: undefined,
        POLLINATIONS_API_KEY: undefined,
        ENABLE_GEMINI_IMAGE: undefined,
      },
      async () => {
        const resFallback = await generateAiEditorialImage({
          outPath: outPath3,
          slug: 'fallback-hf-test',
          title: 'Plan vial mejora intersecciones en Cuenca',
          category: 'Actualidad',
          zone: 'Cuenca',
          sourceName: 'EMOV EP',
          relaxedQa: true,
          referenceImagePath: refPath,
          referenceVisualCue: 'Tomebamba River corridor in Cuenca',
        });
        assert.equal(resFallback.ok, true);
        assert.equal(resFallback.provider, 'huggingface-flux');
      }
    );
  } finally {
    globalThis.fetch = origFetch;
    resetImageProviderCooldownsForTest();
    cleanupTempDir(workDir);
  }
});

test('PR #108: resolveVisualsForArticle alterna foto real de cuenca-bank tras racha IA y retorna a FLUX.2 en la siguiente nota', async () => {
  const workRoot = mkdtempSync(resolve(tmpdir(), 'cholofino-pr108-e2e-'));
  const origFetch = globalThis.fetch;
  try {
    resetImageProviderCooldownsForTest();
    const webPublicDir = resolve(workRoot, 'apps/web/public');
    const bankDir = resolve(webPublicDir, 'images/cuenca-bank');
    const dataDir = resolve(workRoot, 'data');
    mkdirSync(bankDir, { recursive: true });
    mkdirSync(dataDir, { recursive: true });

    const realTranviaBuf = await createTexturedJpegBuffer(1200, 800, 180, 60, 50, 11);
    const realRioBuf = await createTexturedJpegBuffer(1200, 800, 45, 115, 95, 17);
    writeFileSync(resolve(bankDir, 'tranvia-cuenca.jpg'), realTranviaBuf);
    writeFileSync(resolve(bankDir, 'rio-tomebamba-cuenca.jpg'), realRioBuf);

    writeFileSync(
      resolve(bankDir, 'manifest.json'),
      JSON.stringify(
        [
          {
            id: 'tranvia-cuenca',
            file: 'tranvia-cuenca.jpg',
            topics: ['tranvia', 'movilidad', 'emov', 'transporte'],
            creditLabel: 'Archivo Cuenca · Tranvía',
            width: 1200,
            height: 800,
          },
          {
            id: 'rio-tomebamba',
            file: 'rio-tomebamba-cuenca.jpg',
            topics: ['rio', 'tomebamba', 'agua', 'lluvia', 'etapa'],
            creditLabel: 'Archivo Cuenca · Río Tomebamba',
            width: 1200,
            height: 800,
          },
        ],
        null,
        2
      ),
      'utf-8'
    );

    // Seed used-images with 2 consecutive AI primary covers so rotation triggers on the next story
    writeFileSync(
      resolve(dataDir, 'used-images.json'),
      JSON.stringify(
        [
          { key: 'ai:prev-nota-1:primary-retry', usedAt: '2026-12-16T18:00:00.000Z' },
          { key: 'ai:prev-nota-2:primary-retry', usedAt: '2026-12-16T19:00:00.000Z' },
        ],
        null,
        2
      ),
      'utf-8'
    );

    const flux2Img = await createTexturedJpegBuffer(1024, 576, 95, 145, 75, 23);
    const aiEndpointsCalled: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/ai/run/@cf/black-forest-labs/')) {
        aiEndpointsCalled.push(url);
        return new Response(
          JSON.stringify({ success: true, result: { image: flux2Img.toString('base64') } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    await withEnvOverrides(
      {
        CLOUDFLARE_ACCOUNT_ID: 'cf-acc-test',
        CLOUDFLARE_API_TOKEN: 'cf-tok-test',
        HF_TOKEN: undefined,
        GEMINI_API_KEY: undefined,
        POLLINATIONS_API_KEY: undefined,
        ENABLE_GEMINI_IMAGE: undefined,
        PIXABAY_API_KEY: undefined,
      },
      async () => {
        // Note 1: Should rotate to real cuenca-bank tranvia cover with zero AI cover calls
        const firstResolved = await resolveVisualsForArticle({
          slug: 'tranvia-mejora-servicio-cuenca',
          category: 'Actualidad',
          zone: 'Cuenca',
          title: 'Tranvía de Cuenca ajusta horario de mantenimiento eléctrico',
          summary: 'Servicio operará con normalidad durante la jornada diurna.',
          sourceName: 'Tranvía Cuenca',
          tags: ['tranvia', 'movilidad'],
          webPublicDir,
          repoRoot: workRoot,
          needMultiSceneImages: false,
        });

        assert.equal(existsSync(firstResolved.primaryPhotoPath), true);
        assert.match(firstResolved.imageCredit, /Archivo Cuenca · Tranvía/);
        assert.equal(aiEndpointsCalled.length, 0);

        const savedAfterFirst = JSON.parse(
          readFileSync(resolve(dataDir, 'used-images.json'), 'utf-8')
        ) as Array<{ key: string }>;
        assert.equal(savedAfterFirst[savedAfterFirst.length - 1]?.key, 'cuenca-bank:tranvia-cuenca');

        // Note 2: Immediately after a cuenca-bank cover, should NOT pick cuenca-bank first -> uses FLUX.2 ref AI
        const secondResolved = await resolveVisualsForArticle({
          slug: 'caudal-rio-tomebamba-cuenca',
          category: 'Actualidad',
          zone: 'Cuenca',
          title: 'ETAPA mantiene vigilancia en captaciones del río Tomebamba en Cuenca',
          summary: 'Niveles se mantienen estables en la planta de tratamiento.',
          sourceName: 'ETAPA EP',
          tags: ['etapa', 'agua'],
          webPublicDir,
          repoRoot: workRoot,
          needMultiSceneImages: false,
        });

        assert.equal(existsSync(secondResolved.primaryPhotoPath), true);
        assert.match(secondResolved.imageCredit, /cloudflare-flux-2(?:-9b)?-ref/);
        assert.equal(
          aiEndpointsCalled.some((u) => /flux-2-klein-(?:9b|4b)/.test(u)),
          true
        );
      }
    );
  } finally {
    globalThis.fetch = origFetch;
    resetImageProviderCooldownsForTest();
    cleanupTempDir(workRoot);
  }
});
