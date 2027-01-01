import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { parseEditorialBigNumber } from '../media/editorialLiteRenderer.js';
import { renderNewsReelViaRemotion } from '../media/remotionBridge.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const EDITORIAL_LITE_SRC = readFileSync(
  resolve(REPO_ROOT, 'apps/pipeline/src/media/editorialLiteRenderer.ts'),
  'utf8'
);

test('parseEditorialBigNumber preserves % and km suffixes on the active editorial engine', () => {
  const parsedPct = parseEditorialBigNumber('15%', 'Sanción económica');
  assert.ok(parsedPct);
  assert.equal(parsedPct.target, 15);
  assert.equal(parsedPct.suffix, '%');
  assert.equal(parsedPct.label, 'Sanción económica');

  const parsedKm = parseEditorialBigNumber('12 km', 'Vía cerrada');
  assert.ok(parsedKm);
  assert.equal(parsedKm.suffix, 'km');
});

test('editorialLiteRenderer keeps Cholofino warm amber (#FBBF24) and dark ink (#141210) brand tokens', () => {
  assert.match(EDITORIAL_LITE_SRC, /'#FBBF24'/, 'Debe mantener el acento ámbar editorial #FBBF24');
  assert.match(EDITORIAL_LITE_SRC, /'#141210'/, 'Debe mantener la tinta oscura editorial #141210');
});

test('apps/video-remotion is retired and renderNewsReelViaRemotion fails with clear guidance', async () => {
  assert.equal(
    existsSync(resolve(REPO_ROOT, 'apps/video-remotion')),
    false,
    'apps/video-remotion debe permanecer eliminado'
  );
  await assert.rejects(
    () =>
      renderNewsReelViaRemotion({
        repoRoot: REPO_ROOT,
        props: {
          hook: 'Prueba',
          scenes: [{ imagePath: '/tmp/scene1.jpg', durationSec: 4 }],
          captions: [],
          audioPath: '/tmp/voice.mp3',
          sourceLabel: 'Cholofino',
        },
        outMp4Path: resolve(REPO_ROOT, 'apps/pipeline/out/unused-remotion-test.mp4'),
      }),
    /retirado.*VIDEO_ENGINE=editorial/i
  );
});
