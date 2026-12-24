import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveDigestSiteUrl } from '../generateDigestVideo.js';

test('resolveDigestSiteUrl reemplaza vacío y dominios vercel.app por https://cholofino.com', () => {
  assert.equal(resolveDigestSiteUrl(undefined), 'https://cholofino.com');
  assert.equal(resolveDigestSiteUrl(''), 'https://cholofino.com');
  assert.equal(resolveDigestSiteUrl('   '), 'https://cholofino.com');
  assert.equal(
    resolveDigestSiteUrl('https://cholofino-noticias.vercel.app'),
    'https://cholofino.com'
  );
  assert.equal(
    resolveDigestSiteUrl('https://cholofino-noticias.vercel.app/'),
    'https://cholofino.com'
  );
});

test('resolveDigestSiteUrl preserva dominios propios y quita barra final', () => {
  assert.equal(resolveDigestSiteUrl('https://cholofino.com/'), 'https://cholofino.com');
  assert.equal(
    resolveDigestSiteUrl('https://noticias.cholofino.com/'),
    'https://noticias.cholofino.com'
  );
});
