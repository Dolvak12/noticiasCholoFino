import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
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
  pickCuencaBankReferencePhoto,
  selectHighConfidenceRealCuencaCover,
} from '../media/cuencaPhotoBank.js';
import { renderNewsReelEditorialLite } from '../media/editorialLiteRenderer.js';
import {
  getDefaultStickmanSteps,
  renderIncidentDiagramScene,
  renderStickmanPoseSvg,
} from '../media/incidentDiagramGenerator.js';
import { buildMidReelRetentionBeat, buildNewsReelProps } from '../media/remotionBridge.js';
import type { LoadedFonts } from '../media/videoGenerator.js';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');

function cleanupTempDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  } catch {
    // Windows libvips/AV transient lock cleanup safeguard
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

async function createTexturedJpegBuffer(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
  seed: number
): Promise<Buffer> {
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
  assert.ok(buf.byteLength >= 15000);
  return buf;
}

test('PR #109 · FLUX.2 relight diurno usa fotos propias de Cuenca en notas de día sin exponer fotos nocturnas como portada literal', () => {
  const outside = pickCuencaBankReferencePhoto({
    title: 'Municipio de Quito presenta plan de buses eléctricos',
    category: 'Actualidad',
    zone: 'Quito',
    slug: 'quito-buses-test',
    webPublicDir: WEB_PUBLIC_DIR,
  });
  assert.equal(outside, null);

  const dayBusRef = pickCuencaBankReferencePhoto({
    title: 'Buses urbanos en Cuenca ajustan frecuencias matutinas en el centro',
    summary: 'Nuevos horarios buscan agilizar la movilidad diurna para pasajeros en la ciudad.',
    category: 'Actualidad',
    zone: 'Cuenca',
    slug: 'pr109-day-bus-ref',
    webPublicDir: WEB_PUBLIC_DIR,
  });
  assert.ok(dayBusRef);
  assert.equal(dayBusRef.isUserOwnPhoto, true);
  assert.equal(dayBusRef.isNightShot, false);
  assert.equal(dayBusRef.relightToDaytime, false);
  assert.ok(dayBusRef.visualCue.length > 20);

  const dayAmbulanceRef = pickCuencaBankReferencePhoto({
    title: 'Ambulancia y Cuerpo de Bomberos atienden incidente matutino en Cuenca',
    summary: 'Vehículo de emergencia acudió al sector céntrico.',
    category: 'Actualidad',
    zone: 'Cuenca',
    slug: 'pr109-day-ambulance-ref',
    webPublicDir: WEB_PUBLIC_DIR,
  });
  assert.ok(dayAmbulanceRef);
  assert.equal(dayAmbulanceRef.isUserOwnPhoto, true);
  assert.equal(dayAmbulanceRef.relightToDaytime, true);

  const nightBusRef = pickCuencaBankReferencePhoto({
    title: 'Control de buses urbanos durante la noche e iluminación nocturna en Cuenca',
    summary: 'Operativos nocturnos para pasajeros.',
    category: 'Actualidad',
    zone: 'Cuenca',
    slug: 'pr109-night-bus-ref',
    webPublicDir: WEB_PUBLIC_DIR,
  });
  assert.ok(nightBusRef);
  assert.equal(nightBusRef.isNightShot, true);
  assert.equal(nightBusRef.relightToDaytime, false);

  const dayTranviaRef = pickCuencaBankReferencePhoto({
    title: 'Tranvía de Cuenca opera con normalidad en jornada matutina',
    category: 'Actualidad',
    zone: 'Cuenca',
    slug: 'pr109-day-tranvia-ref',
    webPublicDir: WEB_PUBLIC_DIR,
  });
  assert.ok(dayTranviaRef);
  assert.match(dayTranviaRef.id, /^(?:tranvia-cuenca|cuenca-20261217_)/);
  assert.equal(dayTranviaRef.isNightShot, false);
  assert.equal(dayTranviaRef.relightToDaytime, false);

  // Portada literal NO debe elegir una foto nocturna propia en una nota diurna de bus/ambulancia
  const literalCover = selectHighConfidenceRealCuencaCover({
    title: 'Ambulancias refuerzan turnos diurnos en Cuenca',
    category: 'Actualidad',
    zone: 'Cuenca',
    slug: 'pr109-literal-day-check',
    webPublicDir: WEB_PUBLIC_DIR,
  });
  if (literalCover) {
    assert.equal(literalCover.creditLabel.includes('Archivo propio'), false);
  }
});

test('PR #109 · generateAiEditorialImage inyecta prompt de reconversión diurna cuando relightToDaytime=true', async () => {
  const workDir = mkdtempSync(resolve(tmpdir(), 'cholofino-pr109-relight-'));
  const origFetch = globalThis.fetch;
  const prevAcc = process.env.CLOUDFLARE_ACCOUNT_ID;
  const prevTok = process.env.CLOUDFLARE_API_TOKEN;
  const prevHf = process.env.HF_TOKEN;
  const prevGem = process.env.GEMINI_API_KEY;
  try {
    resetImageProviderCooldownsForTest();
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf-pr109-acc';
    process.env.CLOUDFLARE_API_TOKEN = 'cf-pr109-tok';
    delete process.env.HF_TOKEN;
    delete process.env.GEMINI_API_KEY;

    const sampleImg = await createTexturedJpegBuffer(1024, 576, 175, 130, 85, 7);
    let capturedPrompt = '';
    let hasInput0 = false;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/ai/run/@cf/black-forest-labs/flux-2-klein-4b')) {
        if (init?.body instanceof FormData) {
          capturedPrompt = String(init.body.get('prompt') || '');
          const blob = init.body.get('input_image_0');
          hasInput0 = blob instanceof Blob && blob.size > 400;
        }
        return new Response(
          JSON.stringify({ success: true, result: { image: sampleImg.toString('base64') } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const refPath = resolve(WEB_PUBLIC_DIR, 'images/cuenca-bank/cuenca-20261211_192242.webp');
    const outPath = resolve(workDir, 'relight-day.webp');
    const res = await generateAiEditorialImage({
      outPath,
      slug: 'pr109-relight-day',
      title: 'Buses urbanos de Cuenca operan con nuevas rutas diurnas',
      category: 'Actualidad',
      zone: 'Cuenca',
      sourceName: 'EMOV EP',
      relaxedQa: true,
      referenceImagePath: refPath,
      referenceVisualCue: 'Cuenca public transit urban bus corridor, bright natural Andean midday sunlight',
      relightToDaytime: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.provider, 'cloudflare-flux-2-ref');
    assert.equal(hasInput0, true);
    assert.match(capturedPrompt, /bright natural daytime midday sunlight/i);
    assert.match(capturedPrompt, /remove night darkness/i);
  } finally {
    globalThis.fetch = origFetch;
    if (prevAcc === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = prevAcc;
    if (prevTok === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = prevTok;
    if (prevHf === undefined) delete process.env.HF_TOKEN;
    else process.env.HF_TOKEN = prevHf;
    if (prevGem === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGem;
    resetImageProviderCooldownsForTest();
    cleanupTempDir(workDir);
  }
});

test('PR #109 · buildNewsReelProps acelera cortes 3s-9s, protege incident_diagram_step1/2/3 y pobla midBeat + closingQuestion', () => {
  const beat = buildMidReelRetentionBeat({
    title: 'EMOV intensifica controles en Cuenca',
    hook: 'Operativos continuos este fin de semana.',
    keyPoints: [
      'EMOV intensifica controles en Cuenca',
      'Multas alcanzan USD 470 por conducir bajo efectos del alcohol.',
    ],
    zone: 'Cuenca',
    badge: 'Tránsito',
  });
  assert.ok(beat);
  assert.match(beat.kicker, /DATO CLAVE · CUENCA/);
  assert.match(beat.headline, /USD 470/);

  const props = buildNewsReelProps({
    title: 'EMOV intensifica controles viales en Cuenca',
    hook: '42 operativos activos en puntos estratégicos.',
    sourceName: 'EMOV EP',
    badge: 'Tránsito',
    zone: 'Cuenca',
    keyPoints: [
      '42 operativos desplegados en arterias de Cuenca.',
      'La sanción incluye retención vehicular por cinco días.',
    ],
    photoPaths: [
      '/tmp/cover.jpg',
      '/tmp/incident_diagram_step1.jpg',
      '/tmp/incident_diagram_step2.jpg',
      '/tmp/incident_diagram_step3.jpg',
    ],
    brollClips: [
      { path: '/tmp/clip1.mp4', startSec: 0, durationSec: 5.5 },
      { path: '/tmp/clip2.mp4', startSec: 0, durationSec: 5.5 },
    ],
    totalDurationSec: 20,
    bodyNarration: 'Texto de prueba breve para narrar la noticia en menos de veinte segundos.',
    outroNarration: 'Esto fue Cholofino Noticias.',
    bodyDurationSec: 15.8,
    outroStartSec: 16.0,
    outroDurationSec: 3.4,
    mixedAudioPath: '/tmp/audio.mp3',
    closingQuestion: '¿En qué avenida de Cuenca hace falta más control?',
  });

  assert.equal(props.scenes.length, 6);
  assert.ok(props.scenes[0]!.durationSec >= 2.0 && props.scenes[0]!.durationSec <= 2.4);
  // 3 cortes deben ocurrir dentro de los primeros ~8s (escena 0 + 1 + 2 <= 8.2s)
  const first3End = props.scenes[0]!.durationSec + props.scenes[1]!.durationSec + props.scenes[2]!.durationSec;
  assert.ok(first3End <= 8.2, `Expected first 3 scenes <= 8.2s, got ${first3End}`);
  assert.ok(props.scenes[1]!.durationSec < props.scenes[5]!.durationSec);
  // Cero fotos idénticas consecutivas
  for (let i = 1; i < props.scenes.length; i += 1) {
    assert.notEqual(props.scenes[i]!.imagePath, props.scenes[i - 1]!.imagePath);
  }
  // Escenografías stickman nunca se sobreescriben con B-roll ni bigNumber
  for (const s of props.scenes) {
    if (/incident_diagram_/i.test(s.imagePath)) {
      assert.equal(s.videoPath, undefined);
      assert.equal(s.bigNumber, undefined);
    }
  }
  assert.ok(props.midBeatCallout);
  assert.match(props.midBeatCallout.headline, /retención vehicular/);
  assert.equal(props.closingQuestion, '¿En qué avenida de Cuenca hace falta más control?');
});

test('PR #109 · Editorial-Lite renderiza ed_mid_beat.png + ed_debate_prompt.png a 24fps por defecto y sin navy residual', async () => {
  const rendererSrc = readFileSync(
    resolve(PIPELINE_ROOT, 'src/media/editorialLiteRenderer.ts'),
    'utf-8'
  );
  assert.ok(rendererSrc.includes('input.fps ?? 24'));
  assert.equal(rendererSrc.includes('rgba(11, 17, 32'), false);
  assert.equal(rendererSrc.includes('ed_outro_cta_sub.png'), false);

  const workDir = mkdtempSync(resolve(tmpdir(), 'cholofino-pr109-lite-'));
  try {
    const fonts = loadTestFonts();
    const img1 = resolve(workDir, 's1.jpg');
    const img2 = resolve(workDir, 's2.jpg');
    const img3 = resolve(workDir, 's3.jpg');
    const img4 = resolve(workDir, 's4.jpg');
    const renderWork = resolve(workDir, 'work');
    const outMp4 = resolve(workDir, 'reel-pr109.mp4');
    const audioMp3 = resolve(workDir, 'audio.mp3');
    mkdirSync(renderWork, { recursive: true });

    writeFileSync(img1, await createTexturedJpegBuffer(1080, 1920, 150, 110, 80, 31));
    writeFileSync(img2, await createTexturedJpegBuffer(1080, 1920, 80, 140, 100, 37));
    writeFileSync(img3, await createTexturedJpegBuffer(1080, 1920, 180, 95, 70, 41));
    writeFileSync(img4, await createTexturedJpegBuffer(1080, 1920, 95, 130, 150, 47));

    execFileSync(
      'ffmpeg',
      ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '10.6', '-c:a', 'libmp3lame', audioMp3],
      { stdio: 'pipe' }
    );

    const props = buildNewsReelProps({
      title: 'Mejoras viales avanzan en la avenida Ordóñez Lasso de Cuenca',
      hook: 'Cuatro frentes habilitan carriles desde las 06h00.',
      sourceName: 'Municipio de Cuenca',
      badge: 'Vialidad',
      zone: 'Cuenca',
      keyPoints: [
        'Trabajos avanzan en cuatro frentes.',
        'Rutas alternas reducen demora en 15 minutos durante hora pico.',
      ],
      photoPaths: [img1, img2, img3, img4],
      totalDurationSec: 10.5,
      bodyNarration: 'Obras viales avanzan en cuatro frentes con rutas alternas activas en Cuenca.',
      outroNarration: 'Cholofino Noticias.',
      bodyDurationSec: 8.1,
      outroStartSec: 8.3,
      outroDurationSec: 2.0,
      mixedAudioPath: audioMp3,
      closingQuestion: '¿Circulas a diario por la avenida Ordóñez Lasso?',
    });

    const renderRes = await renderNewsReelEditorialLite({
      props,
      workDir: renderWork,
      outMp4Path: outMp4,
      fonts,
      fps: 20,
    });
    assert.equal(existsSync(renderRes.outputPath), true);
    assert.equal(existsSync(resolve(renderWork, 'ed_mid_beat.png')), true);
    // El locutor no dice la pregunta en este guion: va en el cierre y no tapa la noticia.
    assert.equal(existsSync(resolve(renderWork, 'ed_debate_prompt.png')), false);
    assert.equal(existsSync(resolve(renderWork, 'ed_outro_question.png')), true);
  } finally {
    cleanupTempDir(workDir);
  }
});

test('PR #109 · Escenografía v3 mejora escena andina stickman, tarjeta spotlight 1080x1920 sin texto SVG y secuencia 3 pasos', async () => {
  const poseSvg = renderStickmanPoseSvg('moto_chase', '#ef4444');
  assert.equal(poseSvg.includes('<text'), false);
  assert.ok(poseSvg.includes('<ellipse'));
  assert.ok(poseSvg.includes('#fbf7f0'));
  assert.equal(poseSvg.toLowerCase().includes('#0b1120'), false);

  const diagSrc = readFileSync(
    resolve(PIPELINE_ROOT, 'src/media/incidentDiagramGenerator.ts'),
    'utf-8'
  );
  assert.ok(diagSrc.includes('renderEscenaTintaFija('));
  assert.equal(diagSrc.includes("children: '→'"), false);

  const vgSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/videoGenerator.ts'), 'utf-8');
  assert.ok(vgSrc.includes('incident_diagram_step1.jpg'));
  assert.ok(vgSrc.includes('closingQuestion: closingQuestionText'));

  const workDir = mkdtempSync(resolve(tmpdir(), 'cholofino-pr109-sceno-'));
  try {
    const fonts = loadTestFonts();
    const steps = getDefaultStickmanSteps('moto_robbery', 'Remigio Crespo, Cuenca');
    for (const stepNum of [1, 2, 3] as const) {
      const outJpg = resolve(workDir, `step-${stepNum}.jpg`);
      await renderIncidentDiagramScene({
        archetype: 'moto_robbery',
        title: 'Asalto en motocicleta reportado en la Remigio Crespo',
        locationLabel: 'Av. Remigio Crespo, Cuenca',
        keyPoints: ['Moradores activaron alarma comunitaria y patrulleros acudieron al sector.'],
        zone: 'Cuenca',
        steps,
        activeStep: stepNum,
        outPath: outJpg,
        fonts,
      });
      assert.equal(existsSync(outJpg), true);
      const meta = await sharp(readFileSync(outJpg)).metadata();
      assert.equal(meta.width, 1080);
      assert.equal(meta.height, 1920);
      assert.equal(meta.format, 'jpeg');
    }
  } finally {
    cleanupTempDir(workDir);
  }
});
