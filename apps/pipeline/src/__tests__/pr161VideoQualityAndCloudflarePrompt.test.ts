import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildKineticOpeningHook } from '../media/remotionBridge.js';
import { cleanKeyPointNoEllipsis } from '../media/aiEditorialImageGenerator.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

test('buildKineticOpeningHook enriches bare percentage stat with matching factBox label', () => {
  const hook = buildKineticOpeningHook({
    title: 'Cuenca: desde este 16 de diciembre rige la prohibición de dos ocupantes en motocicleta',
    hook: 'La multa equivale al 15% del salario básico.',
    badge: 'MOVILIDAD',
    factBox: [{ label: 'Sanción económica', value: '15% del SBU' }],
    keyPoints: ['La multa equivale al 15% del salario básico.'],
  });
  assert.ok(hook.heroLine.startsWith('15%'), `Expected heroLine to start with 15%, got: ${hook.heroLine}`);
  assert.ok(hook.heroLine.includes('·'), `Expected enriched label separator in heroLine: ${hook.heroLine}`);
  assert.ok(hook.heroLine.includes('SANCIÓN'), `Expected factBox label in heroLine: ${hook.heroLine}`);
});

test('cleanKeyPointNoEllipsis keeps bullets crisp without trailing ellipsis', () => {
  const longBullet =
    'Entró en vigencia la ordenanza que limita el transporte de dos personas en motocicleta dentro de las zonas urbanas de Cuenca.';
  const cleaned = cleanKeyPointNoEllipsis(longBullet, 130);
  assert.equal(cleaned.includes('...'), false);
  assert.equal(cleaned.includes('…'), false);
  assert.ok(cleaned.length > 80);

  const veryLong = `${longBullet} Además contempla excepciones específicas para familiares directos y grupos prioritarios establecidos en la norma municipal vigente.`;
  const clipped = cleanKeyPointNoEllipsis(veryLong, 130);
  assert.equal(clipped.includes('...'), false);
  assert.equal(clipped.includes('…'), false);
  assert.ok(clipped.length <= 130);
});

test('editorialLiteRenderer preserves unit suffix on BigNumber and caps bitrate for mobile', () => {
  const rendererSrc = readFileSync(
    resolve(REPO_ROOT, 'apps/pipeline/src/media/editorialLiteRenderer.ts'),
    'utf8'
  );
  assert.ok(rendererSrc.includes('parsedBig.suffix'));
  assert.ok(rendererSrc.includes("'-maxrate'"));
  assert.ok(rendererSrc.includes("'3200k'"));
  assert.ok(rendererSrc.includes("'-bufsize'"));
  assert.ok(rendererSrc.includes("'6400k'"));
  // crf 28 sin adelanto de cuadros da la misma calidad medida que crf 26 con adelanto, y usa 85 MB menos.
  assert.ok(rendererSrc.includes("'-crf', '28', '-rc-lookahead', '0'"));
});

test('tryCloudflareFlux caps prompt length safely below Cloudflare 2048 limit', () => {
  const aiGenSrc = readFileSync(
    resolve(REPO_ROOT, 'apps/pipeline/src/media/aiEditorialImageGenerator.ts'),
    'utf8'
  );
  assert.ok(aiGenSrc.includes('compactPromptForFastDiffusion(prompt).slice(0, 1950).trim()'));
  assert.ok(aiGenSrc.includes('cleanKeyPointNoEllipsis(p, 130)'));
});
