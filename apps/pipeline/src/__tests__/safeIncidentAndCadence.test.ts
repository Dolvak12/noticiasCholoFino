import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { enforcePipelinePublicationPolicy } from '../editorial/gate.js';
import { isSafeIncidentMapOnlyStory, resolveVisualsForArticle } from '../media/visualResolver.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

const NOTA_COMPLETA = {
  keyPoints: [
    'La Policía Nacional atendió un presunto robo en el sector Feria Libre.',
    'El operativo se desplegó el lunes 21 de diciembre a las 18:00.',
    'La Fiscalía del Azuay investiga lo ocurrido.',
  ],
  bodyParagraphs: [
    'La Policía Nacional informó que el lunes 21 de diciembre atendió un presunto robo en el sector Feria Libre, en la avenida de las Américas, en el oeste de Cuenca. El operativo reunió a 12 uniformados y duró cerca de dos horas, según el reporte institucional.',
    'Según la institución, no hubo personas heridas. La Fiscalía del Azuay abrió una investigación previa y pidió las grabaciones de las cámaras del ECU 911 instaladas en la zona.',
    'La Policía recomendó a los comerciantes y compradores reportar cualquier novedad al 911 y denunciar los robos en la Fiscalía dentro de las primeras horas.',
  ],
  factBox: [
    { label: 'Lugar', value: 'Feria Libre, Cuenca' },
    { label: 'Fuente principal', value: 'Policía Nacional' },
    { label: 'Uniformados', value: '12' },
  ],
  citizenImpact: 'Quienes compran en la Feria Libre pueden reportar emergencias al 911 y denunciar robos en la Fiscalía del Azuay.',
  locationQuery: 'Feria Libre, Cuenca',
  category: 'actualidad' as const,
  zone: 'Cuenca' as const,
};

describe('PR #15 · Safe Incident Auto-Publishing & 9/day Balanced Cadence', () => {
  it('flags accidents, robberies, and crime alerts for map-only safe mode while leaving normal news untouched', () => {
    assert.equal(
      isSafeIncidentMapOnlyStory(
        'Choque múltiple en la avenida Ordóñez Lasso deja congestión vehicular',
        'actualidad',
        'Agentes de la EMOV atienden el siniestro vial.'
      ),
      true
    );
    assert.equal(
      isSafeIncidentMapOnlyStory(
        'Ciudadano reporta presunto asalto cerca del sector Feria Libre en Cuenca',
        'actualidad',
        'La Policía Nacional inició un operativo preventivo en la zona.'
      ),
      true
    );
    assert.equal(
      isSafeIncidentMapOnlyStory(
        'ETAPA mejora planta de agua potable en Sayausí',
        'actualidad',
        'La obra beneficiará a 12 barrios de Cuenca.'
      ),
      false
    );
  });

  it('never downloads official photos, stock, portraits, or AI visuals on safe-incident stories', async () => {
    const tmpRoot = join(tmpdir(), `cholofino-safe-inc-${Date.now()}`);
    const webPublicDir = resolve(tmpRoot, 'apps/web/public');
    mkdirSync(webPublicDir, { recursive: true });
    mkdirSync(resolve(tmpRoot, 'data'), { recursive: true });
    writeFileSync(resolve(tmpRoot, 'data/used-images.json'), '[]\n', 'utf-8');

    const tilePng = await sharp({
      create: { width: 256, height: 256, channels: 3, background: { r: 64, g: 92, b: 128 } },
    })
      .png()
      .toBuffer();

    const fetchedUrls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      fetchedUrls.push(url);

      if (url.includes('nominatim.openstreetmap.org')) {
        return new Response(
          JSON.stringify([{ lat: '-2.8974', lon: '-79.0045', display_name: 'Av. Ordóñez Lasso, Cuenca, Azuay, Ecuador' }]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('arcgisonline.com') || url.includes('tile.openstreetmap.org')) {
        return new Response(new Uint8Array(tilePng), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      return new Response('unexpected external image/stock call', { status: 500 });
    }) as typeof fetch;

    try {
      const visuals = await resolveVisualsForArticle({
        slug: '2026-12-06-choque-ordonez-lasso',
        category: 'actualidad',
        zone: 'Cuenca',
        title: 'Choque vehicular en la avenida Ordóñez Lasso genera desvío de tránsito',
        summary: 'Reportan presunto asalto previo y congestión atendida por agentes civiles.',
        sourceName: 'Policía Nacional / EMOV EP',
        tags: ['cuenca', 'transito'],
        featuredPeople: ['Daniel Noboa'],
        officialImageUrl: 'https://www.policia.gob.ec/wp-content/uploads/detenido-rostro.jpg',
        officialImageUrls: ['https://www.policia.gob.ec/wp-content/uploads/sospechoso-2.jpg'],
        locationQuery: 'Avenida Ordóñez Lasso, Cuenca',
        webPublicDir,
        repoRoot: tmpRoot,
        dryRun: true,
      });

      assert.equal(existsSync(visuals.primaryPhotoPath), true);
      assert.equal(existsSync(visuals.secondaryPhotoPath), true);
      assert.equal(existsSync(visuals.tertiaryPhotoPath), true);
      assert.equal(visuals.featuredPerson, undefined);
      assert.equal(
        fetchedUrls.some((u) => u.includes('policia.gob.ec')),
        false,
        'No debe descargar fotos policiales/oficiales en modo seguro'
      );
      assert.equal(
        fetchedUrls.some((u) => u.includes('pixabay.com') || u.includes('pexels.com') || u.includes('wikimedia.org')),
        false,
        'No debe consultar stock ni retratos en modo seguro'
      );
      assert.equal(
        fetchedUrls.some((u) => u.includes('api.cloudflare.com')),
        false,
        'No debe generar imágenes IA en modo seguro'
      );
    } finally {
      globalThis.fetch = origFetch;
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('applies curated default MAX_DAILY_ARTICLES=14, allows MAX_DAILY_ARTICLES=0 override, enforces MAX_DAILY_ARTICLES=8, and respects ALLOW_AUTO_CRIME_PUBLISH=false', async () => {
    const tmpRoot = join(tmpdir(), `cholofino-gate-8-${Date.now()}`);
    mkdirSync(resolve(tmpRoot, 'data'), { recursive: true });
    const prevAllow = process.env.ALLOW_AUTO_CRIME_PUBLISH;
    const prevMax = process.env.MAX_DAILY_ARTICLES;
    delete process.env.ALLOW_AUTO_CRIME_PUBLISH;
    delete process.env.MAX_DAILY_ARTICLES;

    try {
      const todayEc = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(
        new Date()
      );
      const sevenToday = Array.from({ length: 7 }, (_, idx) => ({
        slug: `${todayEc}-nota-${idx + 1}`,
        publishedAt: new Date().toISOString(),
      }));
      const eightToday = [
        ...sevenToday,
        { slug: `${todayEc}-nota-8`, publishedAt: new Date().toISOString() },
      ];
      writeFileSync(resolve(tmpRoot, 'data/published-index.json'), JSON.stringify(eightToday), 'utf-8');

      const defaultFifteenth = await enforcePipelinePublicationPolicy({
        repoRoot: tmpRoot,
        slug: `${todayEc}-nota-default-curated`,
        title: 'ETAPA habilita nuevo reservorio en sector sur de Cuenca',
        summary: 'Obra hidrosanitaria entra en operación dentro del tope curado de 14 notas.',
        sourceName: 'ETAPA EP',
        dryRun: false,
      });
      assert.equal(defaultFifteenth.allowed, true);
      assert.equal(defaultFifteenth.maxDaily, 14);

      process.env.MAX_DAILY_ARTICLES = '0';
      const unlimitedNinth = await enforcePipelinePublicationPolicy({
        repoRoot: tmpRoot,
        slug: `${todayEc}-nota-9-unlimited`,
        title: 'ETAPA habilita nuevo reservorio en sector sur de Cuenca',
        summary: 'Obra hidrosanitaria con tope explícito 0 ilimitado.',
        sourceName: 'ETAPA EP',
        dryRun: false,
      });
      assert.equal(unlimitedNinth.allowed, true);
      assert.equal(unlimitedNinth.maxDaily, 0);

      process.env.MAX_DAILY_ARTICLES = '8';
      writeFileSync(resolve(tmpRoot, 'data/published-index.json'), JSON.stringify(sevenToday), 'utf-8');
      const allowedEighth = await enforcePipelinePublicationPolicy({
        repoRoot: tmpRoot,
        slug: `${todayEc}-asalto-feria-libre`,
        title: 'Policía atiende presunto robo en sector Feria Libre de Cuenca',
        summary: 'Uniformados desplegaron operativo sin novedad mayor en la zona.',
        sourceName: 'Policía Nacional',
        rawPayload: { link: 'https://www.policia.gob.ec/operativo', sourceType: 'official' },
        rewrittenPayload: NOTA_COMPLETA,
        dryRun: true,
      });
      assert.equal(allowedEighth.allowed, true);
      assert.equal(allowedEighth.maxDaily, 8);

      process.env.ALLOW_AUTO_CRIME_PUBLISH = 'false';
      const killedSwitch = await enforcePipelinePublicationPolicy({
        repoRoot: tmpRoot,
        slug: `${todayEc}-asalto-feria-libre-2`,
        title: 'Policía atiende presunto robo en sector Feria Libre de Cuenca',
        summary: 'Uniformados desplegaron operativo.',
        sourceName: 'Policía Nacional',
        dryRun: true,
      });
      assert.equal(killedSwitch.allowed, false);
      assert.equal(killedSwitch.reason, 'crime_review_required');

      delete process.env.ALLOW_AUTO_CRIME_PUBLISH;
      writeFileSync(resolve(tmpRoot, 'data/published-index.json'), JSON.stringify(eightToday), 'utf-8');
      const ninthBlocked = await enforcePipelinePublicationPolicy({
        repoRoot: tmpRoot,
        slug: `${todayEc}-nota-9`,
        title: 'ETAPA habilita reservorio en Cuenca',
        summary: 'Obra hidrosanitaria.',
        sourceName: 'ETAPA EP',
        dryRun: false,
      });
      assert.equal(ninthBlocked.allowed, false);
      assert.equal(ninthBlocked.reason, 'daily_limit_reached');
    } finally {
      if (prevAllow === undefined) delete process.env.ALLOW_AUTO_CRIME_PUBLISH;
      else process.env.ALLOW_AUTO_CRIME_PUBLISH = prevAllow;
      if (prevMax === undefined) delete process.env.MAX_DAILY_ARTICLES;
      else process.env.MAX_DAILY_ARTICLES = prevMax;
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('configures ~1h50m-2h active web cadence, wake floor, and 30-min empty-cycle retry in scripts/worker-loop.sh', () => {
    const loopSrc = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    assert.ok(loopSrc.includes('STEP_BASE=6600'));
    assert.ok(loopSrc.includes('STEP_BASE=7200'));
    assert.ok(loopSrc.includes('STEP_BASE=1800'));
    assert.ok(loopSrc.includes('MIN_WAKE_SECONDS'));
    assert.ok(loopSrc.includes('CYCLE_PUBLISHED=1'));
  });

  it('counts PUBLISHED_TODAY strictly by Ecuador date without double-counting UTC-dated previous-night slugs', () => {
    const loopSrc = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');
    assert.ok(
      !loopSrc.includes('(x.slug&&x.slug.startsWith('),
      'worker-loop.sh must not OR publishedAt with UTC slug prefix'
    );
    const match =
      loopSrc.match(/count_published_today_ec\(\)\s*\{\s*node -e "([^"]+)"/) ||
      loopSrc.match(/PUBLISHED_TODAY=\$\(node -e "([^"]+)"/);
    assert.ok(match, 'PUBLISHED_TODAY node one-liner should be present in scripts/worker-loop.sh');
    assert.ok(loopSrc.includes('PUBLISHED_TODAY=$(count_published_today_ec)'));

    const tmpRoot = join(tmpdir(), `cholofino-ect-count-${Date.now()}`);
    mkdirSync(resolve(tmpRoot, 'data'), { recursive: true });
    try {
      const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' });
      const now = new Date();
      const todayEc = fmt.format(now);
      const todayNoonIso = `${todayEc}T17:00:00.000Z`; // 12:00 ECT (same date in ECT)
      const [y, m, d] = todayEc.split('-').map(Number);
      // 20:00 ECT yesterday = 01:00 UTC today -> previous-day in ECT, today-prefixed UTC slug
      const yesterdayNightUtcOfTodayIso = new Date(Date.UTC(y, m - 1, d, 1, 0, 0)).toISOString();
      const tomorrowUtcSlugPrefix = new Date(Date.UTC(y, m - 1, d + 1, 0, 0, 0))
        .toISOString()
        .slice(0, 10);

      writeFileSync(
        resolve(tmpRoot, 'data/published-index.json'),
        JSON.stringify([
          { publishedAt: yesterdayNightUtcOfTodayIso, slug: `${todayEc}-nota-de-anoche` },
          { publishedAt: todayNoonIso, slug: `${tomorrowUtcSlugPrefix}-nota-de-hoy-noche` },
          { slug: `${todayEc}-legacy-sin-fecha` },
        ]),
        'utf-8'
      );

      let printed = '';
      const fn = new Function(
        'require',
        'console',
        match[1].replace("fs.readFileSync('data/published-index.json'", `fs.readFileSync(${JSON.stringify(resolve(tmpRoot, 'data/published-index.json'))}`)
      );
      fn(
        (id: string) => {
          if (id === 'fs') return { readFileSync };
          throw new Error(`Unexpected require: ${id}`);
        },
        { log: (v: unknown) => { printed = String(v); } }
      );
      assert.equal(printed, '2');
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
