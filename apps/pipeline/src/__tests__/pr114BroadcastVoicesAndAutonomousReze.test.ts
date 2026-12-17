import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { cleanTtsInput, resolveWebTtsVoice } from '../../../../api/tts.js';
import {
  resolveRezeRvcConfig,
  shouldUseRezeVoiceForVideo,
  toTtsSpokenText,
  type RezeRvcConfig,
} from '../media/videoGenerator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PIPELINE_ROOT = resolve(__dirname, '../..');
const REPO_ROOT = resolve(PIPELINE_ROOT, '../..');

test('PR #114 · toTtsSpokenText y cleanTtsInput normalizan siglas y unidades ecuatorianas', () => {
  const spoken = toTtsSpokenText(
    'Control de EMOV y ETAPA en Av. Ordóñez Lasso Nro. 45 por vehículo a 90 km/h y fuga de 50 m³ con multa de USD 120 ante ECU-911 en cholofino.com.'
  );
  assert.ok(spoken.includes('Emov'));
  assert.ok(spoken.includes('Etapa'));
  assert.ok(spoken.includes('Avenida Ordóñez Lasso'));
  assert.ok(spoken.includes('número 45'));
  assert.ok(spoken.includes('kilómetros por hora'));
  assert.ok(spoken.includes('metros cúbicos'));
  assert.ok(spoken.includes('120 dólares'));
  assert.ok(spoken.includes('ECU nueve once'));
  assert.ok(spoken.includes('Cholo Fino, punto com'));

  const webClean = cleanTtsInput(
    'Llamado al ECU 911 en Av. Américas por exceso a 80 km/h y sanción de USD 45 en cholofino.com.'
  );
  assert.ok(webClean.includes('ECU nueve once'));
  assert.ok(webClean.includes('Avenida Américas'));
  assert.ok(webClean.includes('kilómetros por hora'));
  assert.ok(webClean.includes('45 dólares'));
  assert.ok(webClean.includes('Cholo Fino, punto com'));
});

test('PR #114 · resolveWebTtsVoice valida allowlist Orus/Aoede/Kore/Puck y api/tts expone respaldo', () => {
  assert.equal(resolveWebTtsVoice('aoede'), 'Aoede');
  assert.equal(resolveWebTtsVoice('kore'), 'Kore');
  assert.equal(resolveWebTtsVoice('puck'), 'Puck');
  assert.equal(resolveWebTtsVoice('unknown-voice'), 'Orus');

  const apiSrc = readFileSync(resolve(REPO_ROOT, 'api/tts.ts'), 'utf-8');
  assert.ok(apiSrc.includes('X-Cholofino-Tts-Voice'));
  assert.ok(apiSrc.includes('voiceAttempts'));

  const slugSrc = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/noticias/[slug].astro'), 'utf-8');
  assert.ok(slugSrc.includes('id="audioVoiceBtn"'));
  assert.ok(slugSrc.includes('cholofino_tts_voice'));
  assert.ok(slugSrc.includes('forceLiveTts = true'));
});

test('PR #114 · Reze RVC opera al 50% por defecto, soporta modo secuencial baja RAM y cadena -16 LUFS', () => {
  const rvcCfg: RezeRvcConfig = {
    pythonBin: '/opt/cholofino/reze-venv/bin/python',
    modelPath: '/opt/cholofino/reze-rvc/reze_afinado_700.pth',
    indexPath: '/opt/cholofino/reze-rvc/RezeES_diego.index',
    jarvisDir: '/opt/cholofino/reze-rvc',
    f0Method: 'dio',
    semitones: 5.0,
    indexRate: 0.35,
    protect: 0.35,
  };

  const hits = Array.from({ length: 16 }, (_, idx) =>
    shouldUseRezeVoiceForVideo({
      slug: `cultura-feria-cuenca-${idx}`,
      title: 'Feria cultural y gastronómica en Cuenca',
      categoryLabel: 'Cultura',
      rvcConfig: rvcCfg,
    })
  ).filter(Boolean).length;
  assert.equal(hits, 8);

  const rezePy = readFileSync(resolve(PIPELINE_ROOT, 'scripts/tts_reze_rvc.py'), 'utf-8');
  assert.ok(rezePy.includes('--f0-method'));
  assert.ok(rezePy.includes('stage_extract_contentvec'));
  assert.ok(rezePy.includes('stage_synthesize_rvc'));
  assert.ok(rezePy.includes('gc.collect()'));

  const vgSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/videoGenerator.ts'), 'utf-8');
  assert.ok(vgSrc.includes('loudnorm=I=-16:TP=-1.5:LRA=9'));
  assert.ok(vgSrc.includes('silenceremove=stop_periods=-1:stop_duration=0.30:stop_threshold=-42dB'));
  assert.ok(vgSrc.includes('equalizer=f=6600:t=q:w=2.0:g=-3.0'));
  assert.ok(vgSrc.includes('REZE_RVC_ENDPOINT'));

  const prevEndpoint = process.env.REZE_RVC_ENDPOINT;
  const prevApiKey = process.env.REZE_RVC_API_KEY;
  try {
    process.env.REZE_RVC_ENDPOINT = 'https://reze-example.hf.space/convert';
    process.env.REZE_RVC_API_KEY = 'test-secret';
    const remoteCfg = resolveRezeRvcConfig();
    assert.ok(remoteCfg);
    assert.equal(remoteCfg?.remoteEndpoint, 'https://reze-example.hf.space/convert');
    assert.equal(remoteCfg?.remoteApiKey, 'test-secret');
  } finally {
    if (prevEndpoint === undefined) delete process.env.REZE_RVC_ENDPOINT;
    else process.env.REZE_RVC_ENDPOINT = prevEndpoint;
    if (prevApiKey === undefined) delete process.env.REZE_RVC_API_KEY;
    else process.env.REZE_RVC_API_KEY = prevApiKey;
  }
});
