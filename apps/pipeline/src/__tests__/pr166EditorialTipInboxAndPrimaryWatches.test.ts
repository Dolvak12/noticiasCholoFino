import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import {
  consumeLocalEditorialTips,
  EDITORIAL_TIP_MARKER,
  getEditorialTipsDir,
  loadEditorialTips,
} from '../ingest/editorialTipInbox.js';
import { CUENCA_CHANGEDETECTION_WATCHES } from '../seedChangedetection.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const TELEGRAM_WEBHOOK_TS = readFileSync(resolve(REPO_ROOT, 'api/telegram-webhook.ts'), 'utf8');
const SIDECAR_RADAR_TS = readFileSync(
  resolve(REPO_ROOT, 'apps/pipeline/src/ingest/sidecarFeedRadar.ts'),
  'utf8'
);
const RUN_TS = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/run.ts'), 'utf8');

test('PR #166: loadEditorialTips loads fresh local P0 tips, cleans expired files, and consumes processed links', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'cholofino-tips-'));
  try {
    const tipsDir = getEditorialTipsDir(tempRoot);
    mkdirSync(tipsDir, { recursive: true });
    const nowMs = Date.parse('2026-12-22T16:00:00.000Z');

    writeFileSync(
      join(tipsDir, 'fresh.json'),
      JSON.stringify({
        id: 'tip-fresh-1',
        title: 'Cierre vial en Av. Ordóñez Lasso por choque múltiple',
        summary: 'Reportan dos carriles cerrados en sentido hacia Sayausí; EMOV EP y Bomberos en el sitio.',
        category: 'actualidad',
        zone: 'Cuenca',
        createdAt: '2026-12-22T15:30:00.000Z',
      }),
      'utf8'
    );
    writeFileSync(
      join(tipsDir, 'expired.json'),
      JSON.stringify({
        id: 'tip-old-1',
        title: 'Alerta antigua vencida',
        summary: 'Este reporte tiene más de 18 horas.',
        createdAt: '2026-12-20T00:00:00.000Z',
      }),
      'utf8'
    );

    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    try {
      const loaded = await loadEditorialTips(tempRoot, { nowMs });
      assert.equal(loaded.length, 1);
      assert.equal(loaded[0].sourceType, 'official');
      assert.equal(loaded[0].defaultZone, 'Cuenca');
      assert.equal(loaded[0].link, 'https://cholofino.com/denuncias/#editorial-tip-tip-fresh-1');
      assert.equal(existsSync(join(tipsDir, 'expired.json')), false, 'Expired tip file must be deleted');

      consumeLocalEditorialTips(tempRoot, new Set([loaded[0].link]));
      assert.equal(existsSync(join(tipsDir, 'fresh.json')), false, 'Consumed tip file must be removed');
    } finally {
      if (prevUrl !== undefined) process.env.SUPABASE_URL = prevUrl;
      if (prevKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('PR #166: expands changedetection primary official portals to 10 verified HTTP 200 URLs', () => {
  const urls = CUENCA_CHANGEDETECTION_WATCHES.map((w) => w.url);
  assert.equal(urls.length, 10);
  assert.ok(urls.includes('https://www.policia.gob.ec/noticias/'));
  assert.ok(urls.includes('https://www.etapa.net.ec/'));
  assert.ok(urls.includes('https://www.centrosur.gob.ec/'));
  assert.ok(!urls.some((u) => u.includes('fiscalia.gob.ec/sala-de-prensa')), 'Stub URL must stay excluded');
  assert.match(SIDECAR_RADAR_TS, /const MAX_CHANGEDETECTION_WATCHES = 12;/);
});

test('PR #166: telegram-webhook supports /alerta and /p0 for admin and run.ts wires editorialTipInbox', () => {
  assert.match(TELEGRAM_WEBHOOK_TS, /\/\^\\\/\(\?:alerta\|p0\)\\s\+\(\[\\s\\S\]\+\)\$\/i/);
  assert.match(TELEGRAM_WEBHOOK_TS, new RegExp(EDITORIAL_TIP_MARKER));
  assert.match(TELEGRAM_WEBHOOK_TS, /inferCitizenReportCategory/);
  assert.match(RUN_TS, /loadEditorialTips\(REPO_ROOT\)/);
  assert.match(RUN_TS, /consumeLocalEditorialTips\(REPO_ROOT, consumedYoutubeLinks\)/);
});
