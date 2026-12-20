import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterGoogleNewsEntries,
  isGoogleNewsSitemapEligible,
} from '../../../web/src/lib/googleNewsEligibility.ts';
import { resolveAuthorProfile, resolveAuthorUrl } from '../../../web/src/lib/authors.ts';

const NOW = Date.parse('2026-12-20T18:00:00.000Z');
const RECENT = '2026-12-20T12:00:00.000Z';
const STALE = '2026-12-17T12:00:00.000Z';

test('isGoogleNewsSitemapEligible accepts original, official, bulletin and multi-source articles', () => {
  assert.equal(
    isGoogleNewsSitemapEligible({
      slug: 'a',
      title: 'Investigación',
      publishedAt: RECENT,
      coverImage: '/a.webp',
      sourceType: 'original',
    }),
    true
  );

  assert.equal(
    isGoogleNewsSitemapEligible({
      slug: 'b',
      title: 'Investigación flag',
      publishedAt: RECENT,
      coverImage: '/b.webp',
      sourceType: 'verified-media',
      isOriginalInvestigation: true,
    }),
    true
  );

  assert.equal(
    isGoogleNewsSitemapEligible({
      slug: 'c',
      title: 'Boletín oficial',
      publishedAt: RECENT,
      coverImage: '/c.webp',
      sourceType: 'official',
    }),
    true
  );

  assert.equal(
    isGoogleNewsSitemapEligible({
      slug: 'd',
      title: 'Boletín institucional',
      publishedAt: RECENT,
      coverImage: '/d.webp',
      sourceType: 'bulletin',
    }),
    true
  );

  assert.equal(
    isGoogleNewsSitemapEligible({
      slug: 'e',
      title: 'Síntesis multifuente',
      publishedAt: RECENT,
      coverImage: '/e.webp',
      sourceType: 'verified-media',
      additionalSources: [{ name: 'Fuente 2', url: 'https://example.org/2' }],
    }),
    true
  );
});

test('isGoogleNewsSitemapEligible rejects single-source verified-media rewrites', () => {
  assert.equal(
    isGoogleNewsSitemapEligible({
      slug: 'rewrite',
      title: 'Reescritura de un solo medio',
      publishedAt: RECENT,
      coverImage: '/r.webp',
      sourceType: 'verified-media',
    }),
    false
  );

  assert.equal(
    isGoogleNewsSitemapEligible({
      slug: 'rewrite-empty',
      title: 'Reescritura sin fuentes adicionales',
      publishedAt: RECENT,
      coverImage: '/r2.webp',
      sourceType: 'verified-media',
      additionalSources: [],
    }),
    false
  );
});

test('filterGoogleNewsEntries enforces 48h window, eligibility and newest-first order', () => {
  const result = filterGoogleNewsEntries(
    [
      {
        slug: 'stale-official',
        title: 'Antigua oficial',
        publishedAt: STALE,
        coverImage: '/s.webp',
        sourceType: 'official',
      },
      {
        slug: 'single-source',
        title: 'Un solo medio',
        publishedAt: RECENT,
        coverImage: '/m.webp',
        sourceType: 'verified-media',
      },
      {
        slug: 'multi-source',
        title: 'Multifuente',
        publishedAt: '2026-12-20T10:00:00.000Z',
        coverImage: '/ms.webp',
        sourceType: 'verified-media',
        additionalSources: [{ name: 'Fuente B', url: 'https://example.org/b' }],
      },
      {
        slug: 'original-newest',
        title: 'Original reciente',
        publishedAt: '2026-12-20T14:00:00.000Z',
        coverImage: '/o.webp',
        sourceType: 'original',
      },
    ],
    NOW,
    10
  );

  assert.deepEqual(
    result.map((x) => x.slug),
    ['original-newest', 'multi-source']
  );
});

test('resolveAuthorProfile and resolveAuthorUrl map known authors to /autor/ pages', () => {
  const antonio = resolveAuthorProfile('Antonio Álvarez');
  assert.ok(antonio);
  assert.equal(antonio.type, 'Person');
  assert.equal(antonio.url, '/autor/antonio-alvarez/');
  assert.equal(resolveAuthorUrl('Antonio Álvarez'), '/autor/antonio-alvarez/');
  assert.equal(resolveAuthorUrl('Antonio Álvarez', '/sobre/#equipo'), '/autor/antonio-alvarez/');

  const redaccion = resolveAuthorProfile('Redacción Cholofino');
  assert.ok(redaccion);
  assert.equal(redaccion.type, 'Organization');
  assert.equal(redaccion.url, '/autor/redaccion-cholofino/');
  assert.equal(resolveAuthorUrl('Redacción Cholofino'), '/autor/redaccion-cholofino/');

  assert.equal(resolveAuthorUrl('Autor Externo', '/autor/invitado/'), '/autor/invitado/');
  assert.equal(resolveAuthorUrl('Autor Desconocido'), '/sobre/#redaccion');
});
