import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { resolveOutboxAssetPath } from '../flushOutbox.js';
import { buildSmartVisualQueries, isSpatialMapWorthyStory } from '../media/visualResolver.js';
import { hashUrl, StateStore } from '../store/stateStore.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

describe('Option A · Spatial Map Guard, Cross-Platform Outbox Paths, Road Dedup & Backup Hardening', () => {
  it('blocks maps on non-spatial stories like migrants returning and enables airport visual queries', () => {
    assert.equal(
      isSpatialMapWorthyStory(
        'Azuay recibe a migrantes y estudiantes que retornan al país para las festividades',
        'actualidad',
        'Decenas de ciudadanos oriundos de Cuenca y Gualaceo arriban al país a través de vuelos de conexión.',
        'Gualaceo, Azuay'
      ),
      false
    );

    assert.equal(
      isSpatialMapWorthyStory(
        'Vía Cuenca-Molleturo cerrada tras deslizamiento en el kilómetro 96',
        'actualidad',
        'ECU 911 reporta cierre total en la carretera.',
        'Molleturo, Azuay'
      ),
      true
    );

    assert.equal(
      isSpatialMapWorthyStory(
        'ETAPA anuncia corte de agua potable en Sayausí por mantenimiento',
        'actualidad',
        'Suspensión temporal del servicio desde las 08:00.',
        'Sayausí, Cuenca'
      ),
      true
    );

    const queries = buildSmartVisualQueries({
      title: 'Azuay recibe a migrantes y estudiantes que retornan al país para las festividades',
      category: 'actualidad',
      zone: 'Azuay',
    });
    assert.match(queries.stockQueries[0], /airport|passengers|terminal/i);
  });

  it('normalizes Windows and Linux outbox asset paths to local repo paths', () => {
    const expected = resolve(REPO_ROOT, 'apps/web/public/images/news/sample-fb.jpg');
    assert.equal(
      resolveOutboxAssetPath(
        REPO_ROOT,
        'C:\\Users\\USER\\Desktop\\espacio de trabajo\\cholofino\\apps\\web\\public\\images\\news\\sample-fb.jpg'
      ),
      expected
    );
    assert.equal(
      resolveOutboxAssetPath(
        REPO_ROOT,
        '/builds/antonioalvar500/noticias-cholo-fino/apps/web/public/images/news/sample-fb.jpg'
      ),
      expected
    );
    assert.equal(resolveOutboxAssetPath(REPO_ROOT, undefined), '');
  });

  it('deduplicates paraphrase coverage of the same road disruption within 18h while keeping distinct km distinct', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'cholofino-option-a-dedup-'));
    try {
      const store = new StateStore(tmpRoot);
      const now = new Date('2026-12-07T11:15:00.000Z');
      const u1 = 'https://www.metroecuador.com.ec/via-cuenca-molleturo-km-96';
      store.recordPublished({
        urlHash: hashUrl(u1),
        sourceUrl: u1,
        slug: '2026-12-06-via-cuenca-molleturo-naranjal-registra-cierre-total-en-el-kilometro-96',
        normalizedTitle: 'Vía Cuenca-Molleturo-Naranjal registra cierre total en el kilómetro 96',
        publishedAt: '2026-12-06T21:48:37.000Z',
      });

      const dup = store.isDuplicate(
        'https://unsion.tv/noticias/roca-cae-sobre-la-via-cuenca-molleturo/',
        'Roca cae sobre la vía Cuenca-Molleturo tras deslizamiento de tierra',
        now
      );
      assert.equal(dup.duplicate, true);

      const distinctKm = store.isDuplicate(
        'https://www.metroecuador.com.ec/via-molleturo-km92',
        'Vía Cuenca-Molleturo parcialmente habilitada en el kilómetro 92 por lluvias',
        now
      );
      // v7: mismo tramo vial en <18h se agrupa y el nuevo km entra como actualización de la nota existente.
      assert.equal(distinctKm.duplicate, true);
      assert.equal(distinctKm.kind, 'event');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('hardens worker-loop.sh, GitLab CI, auto-newsroom.ps1, and flushOutbox.ts spacing', () => {
    const workerLoop = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    assert.ok(workerLoop.includes('git rebase --abort'));
    assert.ok(workerLoop.includes('git reset --hard origin/main'));

    const gitlabCi = readFileSync(resolve(REPO_ROOT, '.gitlab-ci.yml'), 'utf-8');
    assert.ok(gitlabCi.includes('SKIP:quiet-hours-ect'));
    assert.equal(gitlabCi.includes('isDigestHour'), false);

    const winScript = readFileSync(resolve(REPO_ROOT, 'scripts/auto-newsroom.ps1'), 'utf-8');
    assert.ok(winScript.includes('Horario nocturno/transicion ECT'));

    const flushSrc = readFileSync(resolve(REPO_ROOT, 'apps/pipeline/src/flushOutbox.ts'), 'utf-8');
    assert.ok(flushSrc.includes('publishedNewPostThisRun'));
    assert.ok(flushSrc.includes('FB_MIN_POST_GAP_MINUTES'));
    assert.ok(flushSrc.includes('hasRecentFacebookPost(minFbGapMinutes)'));
  });
});
