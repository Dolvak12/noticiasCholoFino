import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { cleanTtsInput } from '../../../../api/tts.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

describe('T21 · TTS Audio Player Single-Voice Lock & Sentence-Safe Truncation', () => {
  it('cleans markup/URLs/symbols and truncates cleanly at sentence boundaries without cutting words', () => {
    const raw =
      '<p>Primera oración completa sobre Cuenca https://cholofino.com/nota.</p> Segunda oración completa sobre el Tranvía y la Terminal Sur! Tercera oración larga con cifras → 27.500 pasajeros diarios en operación comercial.';
    const cleaned = cleanTtsInput(raw, 130);

    assert.equal(cleaned.includes('<p>'), false);
    assert.equal(cleaned.includes('https://'), false);
    assert.equal(cleaned.includes('→'), false);
    assert.ok(cleaned.length <= 130);
    assert.ok(cleaned.endsWith('.') || cleaned.endsWith('!'));
  });

  it('uses fast Gemini 2.5 Flash TTS without slow prompt wrappers, handles 429 cleanly, and validates WAV payload', () => {
    const apiSrc = readFileSync(resolve(REPO_ROOT, 'api/tts.ts'), 'utf-8');
    assert.equal(apiSrc.includes('gemini-3.8-flash-lite-tts'), false);
    assert.equal(apiSrc.includes('gemini-2.5-pro-preview-tts'), false);
    assert.equal(apiSrc.includes('Lee en voz alta'), false);
    assert.ok(apiSrc.includes('gemini-2.5-flash-preview-tts'));
    assert.ok(apiSrc.includes('parts: [{ text }]'));
    assert.ok(apiSrc.includes('upstream.status === 429'));
    assert.ok(apiSrc.includes('Retry-After'));
    assert.ok(apiSrc.includes('wavBuffer.length <= 44'));
  });

  it('guards against double playback with requestSeq, AbortController, hardStopAudio, and strips charts/tables', () => {
    const slugSrc = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/noticias/[slug].astro'), 'utf-8');
    assert.ok(slugSrc.includes('var isLoading = false;'));
    assert.ok(slugSrc.includes('var requestSeq = 0;'));
    assert.ok(slugSrc.includes('AbortController'));
    assert.ok(slugSrc.includes('var hardStopAudio = function'));
    assert.ok(slugSrc.includes('figure.data-chart, svg, table'));
    assert.ok(slugSrc.includes("window.addEventListener('pagehide'"));
  });
});
