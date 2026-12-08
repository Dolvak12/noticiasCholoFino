import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { countPublishedTodayInIndex } from '@cholofino/shared';
import { canonicalizeUrl, extractNumbers, hashUrl, StateStore } from '../store/stateStore.js';
import { appendArticleUpdate, writeArticleMarkdown } from '../publish/webPublisher.js';
import {
  consumeYoutubeInbox,
  getYoutubeOutDir,
  loadYoutubeInbox,
  writeYoutubeInboxItems,
} from '../ingest/youtubeInbox.js';
import { harvestOfficialPortraits, lookupPeopleBank } from '../media/peopleBank.js';
import type { RawNewsItem } from '../ingest/rssIngestor.js';
import { isSameOutlet, outletKey } from '../ingest/enricher.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../../..');

function tmp(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `cholofino-v7-${prefix}-`));
}

describe('v7 · Guardado del índice en el worker (causa raíz de las repeticiones del 8-dic)', () => {
  const loop = readFileSync(resolve(REPO_ROOT, 'scripts/worker-loop.sh'), 'utf-8');

  it('no usa un git add masivo que aborta si falta una ruta, y persiste el banco de caras', () => {
    assert.ok(!/git add [^\n]*digest-state\.json[^\n]*2>\/dev\/null/.test(loop));
    assert.ok(loop.includes('[ -e "$p" ] && git add -- "$p" || true'));
    assert.ok(loop.includes('data/editorial-queue.json data/people-bank.json; do'));
    assert.ok(loop.includes('for p in apps/web/src/content/news data/outbox.json data/published-index.json; do'));
  });

  it('no hace reset --hard cuando quedan commits sin subir', () => {
    const idxAhead = loop.indexOf('if [ "${AHEAD_COUNT:-0}" -gt 0 ]; then\n      # Nunca reset --hard');
    const idxReset = loop.indexOf('git reset --hard origin/main');
    assert.ok(idxAhead > 0 && idxReset > idxAhead, 'el reset debe estar en la rama else del chequeo AHEAD');
  });

  it('el vigía de YouTube puede despertar al worker y el radar viejo queda apagado por defecto', () => {
    assert.ok(loop.includes('sleep_or_wake "$TOTAL_SLEEP"'));
    assert.ok(loop.includes('[ "${YT_WATCH_ENABLED:-true}" = "false" ] && [ -n "$YT_SLOT" ]'));
  });
});

describe('v7 · Dedup por hecho', () => {
  it('canonicaliza URLs (www, https, slash, utm) y en YouTube conserva v y t', () => {
    assert.equal(
      canonicalizeUrl('http://www.ElMercurio.com.ec/cuenca/nota/?utm_source=fb&fbclid=1#x'),
      canonicalizeUrl('https://elmercurio.com.ec/cuenca/nota')
    );
    assert.notEqual(
      canonicalizeUrl('https://www.youtube.com/watch?v=abcdefghijk&t=10s'),
      canonicalizeUrl('https://www.youtube.com/watch?v=abcdefghijk&t=95s')
    );
    assert.equal(
      canonicalizeUrl('https://www.youtube.com/watch?v=abcdefghijk&t=10s&feature=share'),
      canonicalizeUrl('https://youtube.com/watch?t=10s&v=abcdefghijk')
    );
  });

  it('detecta la misma URL con variantes como duplicado de tipo url', () => {
    const root = tmp('url');
    try {
      const store = new StateStore(root);
      store.recordPublished({
        urlHash: hashUrl('https://elmercurio.com.ec/cuenca/2026/12/08/corte-agua-cuenca-bloqueo-planta-sustag/'),
        sourceUrl: 'https://elmercurio.com.ec/cuenca/2026/12/08/corte-agua-cuenca-bloqueo-planta-sustag/',
        slug: '2026-12-08-18-700-conexiones-sin-agua',
        normalizedTitle: '18.700 conexiones sin agua en Cuenca',
        publishedAt: '2026-12-08T11:00:00.000Z',
      });
      const d = store.isDuplicate(
        'https://www.elmercurio.com.ec/cuenca/2026/12/08/corte-agua-cuenca-bloqueo-planta-sustag?utm_source=x',
        'Cuenca: 18.700 conexiones sin agua potable por fallas en planta de Sustag'
      );
      assert.equal(d.duplicate, true);
      assert.equal(d.kind, 'url');
      assert.equal(d.matchSlug, '2026-12-08-18-700-conexiones-sin-agua');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('agrupa la misma vía en el mismo día aunque cambie el kilómetro (Molleturo km 90 vs km 92)', () => {
    const root = tmp('km');
    try {
      const store = new StateStore(root);
      const now = new Date('2026-12-06T15:00:00.000Z');
      store.recordPublished({
        urlHash: hashUrl('https://a.test/1'),
        sourceUrl: 'https://a.test/1',
        slug: 'via-molleturo-km-92',
        normalizedTitle: 'Vía Cuenca–Molleturo parcialmente habilitada en el kilómetro 92 por lluvias',
        summary: 'El paso en la vía Cuenca Molleturo es parcial por deslizamientos.',
        publishedAt: '2026-12-06T12:00:00.000Z',
        firstPublishedAt: '2026-12-06T12:10:00.000Z',
      });
      const d = store.isDuplicate(
        'https://b.test/2',
        'Vía Cuenca–Molleturo–El Empalme cerrada por deslizamiento en el kilómetro 90',
        now,
        '2026-12-06T14:30:00.000Z',
        'Cierre total por caída de rocas en Molleturo.'
      );
      assert.equal(d.duplicate, true);
      assert.equal(d.kind, 'event');
      assert.equal(d.matchSlug, 'via-molleturo-km-92');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('detecta el mismo hecho redactado distinto usando la bajada', () => {
    const root = tmp('fact');
    try {
      const store = new StateStore(root);
      store.recordPublished({
        urlHash: hashUrl('https://a.test/zamora'),
        sourceUrl: 'https://a.test/zamora',
        slug: 'zamora-renuncia',
        normalizedTitle: 'Cristian Zamora anuncia su renuncia a la Alcaldía de Cuenca',
        summary:
          'El alcalde Cristian Zamora dejará el cargo el 17 de diciembre; el Concejo Cantonal designará reemplazo entre los 15 concejales.',
        publishedAt: '2026-12-07T20:00:00.000Z',
        firstPublishedAt: '2026-12-07T20:05:00.000Z',
      });
      const d = store.isDuplicate(
        'https://b.test/procedimiento',
        'El procedimiento legal que activará el Concejo tras la salida del burgomaestre',
        new Date('2026-12-08T10:00:00.000Z'),
        '2026-12-08T09:00:00.000Z',
        'Zamora deja la Alcaldía de Cuenca el 17 de diciembre y el Concejo Cantonal elegirá entre sus 15 concejales.'
      );
      assert.equal(d.duplicate, true);
      assert.equal(d.matchSlug, 'zamora-renuncia');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('no confunde noticias distintas', () => {
    const root = tmp('distinct');
    try {
      const store = new StateStore(root);
      store.recordPublished({
        urlHash: hashUrl('https://a.test/tranvia'),
        sourceUrl: 'https://a.test/tranvia',
        slug: 'tranvia-horario',
        normalizedTitle: 'Tranvía de Cuenca amplía su horario por feriado',
        summary: 'El servicio operará hasta las 23:00 durante el feriado de diciembre.',
        publishedAt: '2026-12-08T10:00:00.000Z',
      });
      const d = store.isDuplicate(
        'https://b.test/deportivo',
        'Deportivo Cuenca presenta a su nuevo entrenador para 2027',
        new Date('2026-12-08T12:00:00.000Z'),
        '2026-12-08T11:00:00.000Z',
        'El club anunció al técnico que dirigirá al equipo en la LigaPro.'
      );
      assert.equal(d.duplicate, false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('extractNumbers normaliza miles', () => {
    assert.deepEqual([...extractNumbers('18.700 conexiones y 47 familias, km 92')].sort(), ['18700', '47', '92']);
  });
});

describe('v7 · Tope diario por hora real de publicación', () => {
  it('cuenta firstPublishedAt (no la fecha de la fuente) y no cuenta actualizaciones', () => {
    const now = new Date('2026-12-08T17:00:00.000Z');
    const n = countPublishedTodayInIndex(
      [
        { publishedAt: '2026-12-07T15:00:00.000Z', firstPublishedAt: '2026-12-08T14:00:00.000Z' },
        { publishedAt: '2026-12-08T15:00:00.000Z', firstPublishedAt: '2026-12-08T15:10:00.000Z', isUpdate: true },
        { publishedAt: '2026-12-08T16:00:00.000Z' },
      ],
      now
    );
    assert.equal(n, 2);
  });
});

describe('v7 · Actualizar en vez de duplicar', () => {
  it('anexa un bloque Actualización, marca updatedAt y no repite el mismo texto', () => {
    const root = tmp('update');
    try {
      writeArticleMarkdown({
        repoRoot: root,
        siteUrl: 'https://cholofino-noticias.vercel.app',
        paragraphs: [
          'La vía Cuenca Molleturo registra paso parcial en el kilómetro 92 por las lluvias de la madrugada, según el reporte oficial.',
          'Las autoridades recomiendan circular con precaución y revisar el estado de la vía antes de salir.',
        ],
        frontmatter: {
          id: 'abc123',
          slug: '2026-12-06-via-molleturo',
          title: 'Vía Cuenca–Molleturo con paso parcial por lluvias',
          summary: 'El kilómetro 92 tiene paso parcial y se pide precaución a los conductores que viajan a la Costa.',
          category: 'actualidad',
          zone: 'Cuenca',
          badge: 'Vías',
          publishedAt: '2026-12-06T12:00:00.000Z',
          author: 'Redacción Cholofino',
          sourceName: 'ECU 911',
          sourceUrl: 'https://www.ecu911.gob.ec/x',
          sourceType: 'official',
          coverImage: '/images/news/x.webp',
          tags: ['cuenca'],
          featured: false,
          readingMinutes: 1,
        },
      } as Parameters<typeof writeArticleMarkdown>[0]);
      const args = {
        repoRoot: root,
        slug: '2026-12-06-via-molleturo',
        updateText: 'La vía quedó con cierre total en el kilómetro 96 a las 15:00 por una nueva caída de rocas.',
        sourceName: 'Unsión TV',
        sourceUrl: 'https://unsion.tv/x',
        at: new Date('2026-12-06T20:00:00.000Z'),
      };
      assert.equal(appendArticleUpdate(args), true);
      assert.equal(appendArticleUpdate(args), false);
      const md = readFileSync(join(root, 'apps/web/src/content/news/2026-12-06-via-molleturo.md'), 'utf-8');
      assert.match(md, /## Actualización · 15:00/);
      assert.match(md, /updatedAt: 2026-12-06T20:00:00.000Z/);
      assert.match(md, /\(Fuente: \[Unsión TV\]\(https:\/\/unsion\.tv\/x\)\)/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('v7 · Buzón de YouTube', () => {
  const item = (t: number): RawNewsItem => ({
    sourceId: 'unsion-tv-yt',
    sourceName: 'Unsión TV Cuenca (YouTube)',
    sourceType: 'verified-media',
    defaultCategory: 'actualidad',
    defaultZone: 'Cuenca',
    title: `Bloque ${t} del noticiero de Unsión`,
    link: `https://www.youtube.com/watch?v=abcdefghijk&t=${t}s`,
    publishedAt: new Date().toISOString(),
    rawSummary: 'Resumen',
    publisherLabel: 'Unsión',
  });

  it('escribe, despierta al worker, carga en orden de emisión y consume lo decidido', () => {
    const root = tmp('inbox');
    try {
      const n = writeYoutubeInboxItems(root, [
        { item: item(300), videoId: 'abcdefghijk', segmentIndex: 1, createdAt: new Date().toISOString() },
        { item: item(10), videoId: 'abcdefghijk', segmentIndex: 0, createdAt: new Date().toISOString() },
      ]);
      assert.equal(n, 2);
      assert.ok(existsSync(join(getYoutubeOutDir(root), 'wake')));
      const loaded = loadYoutubeInbox(root);
      assert.deepEqual(loaded.map((x) => x.link.split('t=')[1]), ['10s', '300s']);
      consumeYoutubeInbox(root, new Set([loaded[0].link]));
      assert.equal(loadYoutubeInbox(root).length, 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('descarta bloques de más de 36 h', () => {
    const root = tmp('inbox-old');
    try {
      writeYoutubeInboxItems(root, [
        { item: item(5), videoId: 'zzzzzzzzzzz', segmentIndex: 0, createdAt: '2026-01-01T00:00:00.000Z' },
      ]);
      assert.equal(loadYoutubeInbox(root).length, 0);
      assert.equal(readdirSync(join(getYoutubeOutDir(root), 'yt-inbox')).length, 0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('v7 · Banco de caras', () => {
  const html = `<html><body>
    <figure><img src="/fotos/concejal-perez.jpg" width="800"><figcaption>La concejala Ana María Pérez durante la sesión del Concejo.</figcaption></figure>
    <figure><img src="/fotos/grupo.jpg"><figcaption>Ana María Pérez junto a autoridades municipales.</figcaption></figure>
    <img src="/img/logo-alcaldia.png" alt="Ana María Pérez">
  </body></html>`;

  it('guarda solo fotos individuales de páginas oficiales con el nombre en el pie', () => {
    const root = tmp('faces');
    try {
      mkdirSync(join(root, 'data'), { recursive: true });
      const added = harvestOfficialPortraits(html, 'https://www.cuenca.gob.ec/boletin/1', ['Ana María Pérez'], {
        title: 'Concejo aprueba ordenanza de movilidad',
      }, root);
      assert.equal(added, 1);
      const found = lookupPeopleBank('ana maria perez', root);
      assert.equal(found.length, 1);
      assert.equal(found[0].url, 'https://www.cuenca.gob.ec/fotos/concejal-perez.jpg');
      assert.match(found[0].creditLabel, /cuenca\.gob\.ec/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('ignora medios privados, policía y notas de sucesos', () => {
    const root = tmp('faces-block');
    try {
      assert.equal(harvestOfficialPortraits(html, 'https://elmercurio.com.ec/x', ['Ana María Pérez'], {}, root), 0);
      assert.equal(harvestOfficialPortraits(html, 'https://www.policia.gob.ec/x', ['Ana María Pérez'], {}, root), 0);
      assert.equal(
        harvestOfficialPortraits(html, 'https://www.cuenca.gob.ec/x', ['Ana María Pérez'], {
          title: 'Aprehendido sospechoso de robo en El Batán',
        }, root),
        0
      );
      writeFileSync(join(root, 'marker'), '');
      assert.equal(lookupPeopleBank('Ana María Pérez', root).length, 0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('v7 · Un medio no se confirma a sí mismo', () => {
  it('reconoce a Unsión en YouTube, en su web y sin tilde como el mismo medio', () => {
    assert.equal(outletKey('Unsión TV Cuenca (YouTube)'), 'unsion');
    assert.ok(isSameOutlet('https://www.unsion.tv/noticias/cuenca-agua', 'Unsión TV Cuenca (YouTube)'));
    assert.ok(isSameOutlet('Unsion Noticias', 'Unsión TV Cuenca (YouTube)'));
    assert.ok(isSameOutlet('Unsión TV', 'Unsión TV Cuenca (YouTube)'));
  });

  it('no confunde medios distintos', () => {
    assert.equal(isSameOutlet('El Mercurio', 'Unsión TV Cuenca (YouTube)'), false);
    assert.equal(isSameOutlet('https://www.cuenca.gob.ec/boletin', 'Unsión TV Cuenca (YouTube)'), false);
    assert.equal(isSameOutlet('https://www.elmercurio.com.ec/x', 'El Mercurio'), true);
  });

  it('reconoce a Telerama en YouTube y en su web como el mismo medio', () => {
    assert.equal(outletKey('Telerama Digital (YouTube)'), 'telerama');
    assert.equal(isSameOutlet('https://www.telerama.ec/x', 'Telerama Digital (YouTube)'), true);
  });
});
