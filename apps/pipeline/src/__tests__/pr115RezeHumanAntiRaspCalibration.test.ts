import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { resolveRezeRvcConfig } from '../media/videoGenerator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PIPELINE_ROOT = resolve(__dirname, '../..');

test('PR #115 · Reze RVC incluye rms_mix_rate, medfilt F0, EQ cálido anti-raspado y defaults calibrados', () => {
  const rezePy = readFileSync(resolve(PIPELINE_ROOT, 'scripts/tts_reze_rvc.py'), 'utf-8');
  assert.ok(rezePy.includes('--rms-mix-rate'));
  assert.ok(rezePy.includes('medfilt(f0, kernel_size=3)'));
  assert.ok(rezePy.includes('default=2.0'));

  const vgSrc = readFileSync(resolve(PIPELINE_ROOT, 'src/media/videoGenerator.ts'), 'utf-8');
  assert.ok(vgSrc.includes('equalizer=f=3800:t=q:w=1.4:g=-2.5'));
  assert.ok(vgSrc.includes('lowpass=f=10000'));
  assert.ok(vgSrc.includes('equalizer=f=240:t=q:w=1.1:g=1.6'));
  assert.equal(vgSrc.includes('equalizer=f=3400:t=q:w=1.3:g=2.8'), false);
  assert.ok(vgSrc.includes('--rms-mix-rate'));

  const prevEndpoint = process.env.REZE_RVC_ENDPOINT;
  const prevSemitones = process.env.REZE_RVC_SEMITONES;
  const prevIndexRate = process.env.REZE_RVC_INDEX_RATE;
  const prevProtect = process.env.REZE_RVC_PROTECT;
  try {
    delete process.env.REZE_RVC_SEMITONES;
    delete process.env.REZE_RVC_INDEX_RATE;
    delete process.env.REZE_RVC_PROTECT;
    process.env.REZE_RVC_ENDPOINT = 'https://reze-example.hf.space/convert';

    const cfg = resolveRezeRvcConfig();
    assert.ok(cfg);
    assert.equal(cfg?.semitones, 2.0);
    assert.equal(cfg?.indexRate, 0.20);
    assert.equal(cfg?.protect, 0.25);
    assert.equal(cfg?.rmsMixRate, 0.25);
  } finally {
    if (prevEndpoint === undefined) delete process.env.REZE_RVC_ENDPOINT;
    else process.env.REZE_RVC_ENDPOINT = prevEndpoint;
    if (prevSemitones === undefined) delete process.env.REZE_RVC_SEMITONES;
    else process.env.REZE_RVC_SEMITONES = prevSemitones;
    if (prevIndexRate === undefined) delete process.env.REZE_RVC_INDEX_RATE;
    else process.env.REZE_RVC_INDEX_RATE = prevIndexRate;
    if (prevProtect === undefined) delete process.env.REZE_RVC_PROTECT;
    else process.env.REZE_RVC_PROTECT = prevProtect;
  }
});
