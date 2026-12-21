import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { parseBigNumberDisplay } from '../../../video-remotion/src/types.ts';
import {
  normalizeLocalMediaPath,
  resolveLocalMediaCandidates,
} from '../../../video-remotion/src/render.ts';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const NEWS_REEL_TSX = readFileSync(
  resolve(REPO_ROOT, 'apps/video-remotion/src/NewsReel.tsx'),
  'utf8'
);
const RENDER_TS = readFileSync(
  resolve(REPO_ROOT, 'apps/video-remotion/src/render.ts'),
  'utf8'
);

test('parseBigNumberDisplay preserves % suffix and NewsReel renders unit suffixes inline', () => {
  const parsedPct = parseBigNumberDisplay('15%', 'Sanción económica');
  assert.ok(parsedPct);
  assert.equal(parsedPct.target, 15);
  assert.equal(parsedPct.suffix, '%');
  assert.equal(parsedPct.label, 'Sanción económica');

  const parsedKm = parseBigNumberDisplay('12 km', 'Vía cerrada');
  assert.ok(parsedKm);
  assert.equal(parsedKm.suffix, 'km');

  assert.match(
    NEWS_REEL_TSX,
    /<BigNumberBlock[\s\S]*?suffix=\{parsedNumber\.suffix\}/,
    'SceneLayer must pass suffix to BigNumberBlock'
  );
  assert.match(
    NEWS_REEL_TSX,
    /const UNIT_SUFFIX_RE = \/\^\(%\|K\|M\|B\|km\|h\|d\|g\\\/l\|m\|s\)\$\/i;/,
    'BigNumberBlock must keep compact unit suffixes inline'
  );
  assert.match(
    NEWS_REEL_TSX,
    /\{formatted\}\s*\{inlineSuffix\}/,
    'BigNumberBlock must render inlineSuffix directly after formatted number'
  );
});

test('render.ts normalizes file:// logo paths and serves logoPath via local media server', () => {
  const rawWinFileUri = 'file:///C:/tmp/cholofino-logo-512.png';
  const normalizedWin = normalizeLocalMediaPath(rawWinFileUri);
  assert.ok(normalizedWin);
  assert.ok(!normalizedWin.startsWith('file://'), 'file:// URI must be converted to filesystem path');
  assert.match(normalizedWin, /cholofino-logo-512\.png$/);

  const candidates = resolveLocalMediaCandidates({
    hook: 'Prueba',
    scenes: [{ imagePath: '/tmp/scene1.jpg', durationSec: 4 }],
    captions: [],
    audioPath: '/tmp/voice.mp3',
    sourceLabel: 'Cholofino',
    logoPath: rawWinFileUri,
  });
  assert.equal(candidates.length, 3);
  assert.ok(candidates.some((p) => !p.startsWith('file://') && p.endsWith('cholofino-logo-512.png')));

  assert.match(
    RENDER_TS,
    /logoPath:\s*normalizedLogo\s*\?\s*mediaServer\.urlMap\.get\(normalizedLogo\)/,
    'renderNewsReelWithRemotion must map logoPath through mediaServer.urlMap'
  );
});

test('WordCaptionsOverlay uses Cholofino warm amber pill highlight instead of RED_WORD', () => {
  const overlayMatch = NEWS_REEL_TSX.match(
    /const WordCaptionsOverlay:[\s\S]*?const OutroScrollParallaxCta:/
  );
  assert.ok(overlayMatch, 'WordCaptionsOverlay section must exist');
  const overlayCode = overlayMatch[0];
  assert.doesNotMatch(
    overlayCode,
    /RED_WORD/,
    'Active caption word must no longer use harsh RED_WORD'
  );
  assert.match(
    overlayCode,
    /backgroundColor:\s*isCurrent\s*\?\s*'#FBBF24'\s*:\s*'transparent'/,
    'Active caption word must use warm amber pill background (#FBBF24)'
  );
  assert.match(
    overlayCode,
    /color:\s*isCurrent\s*\?\s*'#141210'\s*:\s*'#FFFFFF'/,
    'Active caption word must use dark ink (#141210) on amber pill'
  );
});
