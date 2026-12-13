import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  isLightEditorialStoryForReze,
  shouldUseRezeVoiceForVideo,
  type RezeRvcConfig,
} from '../media/videoGenerator.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

const MOCK_RVC_CFG: RezeRvcConfig = {
  pythonBin: '/usr/bin/python3',
  modelPath: '/models/reze_afinado_700.pth',
  indexPath: '/models/RezeCSM40k.index',
  rvcDir: '/rvc-core',
  jarvisDir: '/jarvis-ia',
  semitones: 7.0,
  indexRate: 0.3,
  protect: 0.33,
};

describe('PR #56 · Voces broadcast mejoradas, Edge/Gemini resilientes y adaptador Reze RVC', () => {
  it('restringe Reze RVC exclusivamente a notas ligeras/culturales/eventos y bloquea sucesos o delitos', () => {
    assert.equal(
      isLightEditorialStoryForReze({
        title: 'Festival gastronómico y feria artesanal dinamizan El Barranco de Cuenca este fin de semana',
        categoryLabel: 'Cultura',
        badge: 'Cultura',
        safeIncidentMode: false,
      }),
      true
    );

    assert.equal(
      isLightEditorialStoryForReze({
        title: 'Operativo policial frustra asalto en el Centro Histórico de Cuenca tras alerta ciudadana',
        categoryLabel: 'Actualidad',
        badge: 'Seguridad',
        safeIncidentMode: true,
      }),
      false
    );

    assert.equal(
      isLightEditorialStoryForReze({
        title: 'Fiscalía inicia proceso por presunto robo y violencia en la terminal',
        categoryLabel: 'Actualidad',
        badge: 'Actualidad',
        safeIncidentMode: false,
      }),
      false
    );

    assert.equal(
      isLightEditorialStoryForReze({
        title: 'TCE resuelve impugnación electoral sobre autoridades locales',
        categoryLabel: 'Política',
        badge: 'Política',
        safeIncidentMode: false,
      }),
      false
    );
  });

  it('shouldUseRezeVoiceForVideo desactiva Reze en Oracle sin pesos y respeta safeIncidentMode y rotación', () => {
    assert.equal(
      shouldUseRezeVoiceForVideo({
        slug: 'festival-barranco',
        title: 'Festival gastronómico en El Barranco de Cuenca',
        categoryLabel: 'Cultura',
        rvcConfig: null,
      }),
      false
    );

    assert.equal(
      shouldUseRezeVoiceForVideo({
        slug: 'asalto-centro',
        title: 'Operativo policial frustra asalto en el Centro Histórico',
        categoryLabel: 'Actualidad',
        safeIncidentMode: true,
        explicitVoice: 'reze',
        rvcConfig: MOCK_RVC_CFG,
      }),
      false
    );

    assert.equal(
      shouldUseRezeVoiceForVideo({
        slug: 'festival-barranco',
        title: 'Festival gastronómico en El Barranco de Cuenca',
        categoryLabel: 'Cultura',
        explicitVoice: 'reze',
        rvcConfig: MOCK_RVC_CFG,
      }),
      true
    );

    const lightHits = Array.from({ length: 16 }, (_, idx) =>
      shouldUseRezeVoiceForVideo({
        slug: `feria-cultura-cuenca-${idx}`,
        title: 'Feria artesanal y concierto cultural en Cuenca',
        categoryLabel: 'Cultura',
        rvcConfig: MOCK_RVC_CFG,
      })
    ).filter(Boolean).length;
    assert.ok(lightHits >= 2 && lightHits <= 8, `Rotación esperada ~25%, obtuvo ${lightHits}/16`);
  });

  it('configura Edge TTS con WordBoundary, Piper ágil 0.86, Gemini resiliente y cadena EQ vocal', () => {
    const edgePy = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/scripts/tts_edge.py'), 'utf-8');
    assert.ok(edgePy.includes('boundary="WordBoundary"'));
    assert.ok(edgePy.includes('certifi'));
    assert.ok(edgePy.includes('range(1, 4)'));

    const piperPy = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/scripts/tts_piper.py'), 'utf-8');
    assert.ok(piperPy.includes('SynthesisConfig'));
    assert.ok(piperPy.includes('0.86'));

    const rezePy = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/scripts/tts_reze_rvc.py'), 'utf-8');
    assert.ok(rezePy.includes('--semitones'));
    assert.ok(rezePy.includes('--index-rate'));
    assert.ok(rezePy.includes('--protect'));

    const dockerfile = readFileSync(resolve(REPO_ROOT, 'Dockerfile.worker'), 'utf-8');
    assert.ok(dockerfile.includes('edge-tts>=7.4.2'));

    const vgSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/media/videoGenerator.ts'), 'utf-8');
    assert.ok(vgSrc.includes('enhanceBroadcastVoiceMp3'));
    assert.ok(vgSrc.includes('outro-v6-cta-'));
    assert.equal(vgSrc.includes('gemini-3.8-flash-lite-tts'), false);
  });
});
