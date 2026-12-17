import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #76 · Modernización visual del portal, Hero eager, Header limpio y unificación hacia /denuncias/', () => {
  it('NewsCard carga eager en hero-side y no deja punto huérfano en metadata móvil', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'apps/web/src/components/NewsCard.astro'), 'utf-8');
    assert.equal((src.match(/loading="eager"/g) || []).length, 2);
    assert.ok(src.includes('<span class="whitespace-nowrap">· {dateLabel}</span>'));
    assert.ok(src.includes('<span class="whitespace-nowrap">· {article.readingMinutes} min lectura</span>'));
  });

  it('Header formatea fecha sin capitalize global, quita En Vivo duplicado del nav y añade fade móvil', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'apps/web/src/components/Header.astro'), 'utf-8');
    assert.ok(src.includes('todayRaw.charAt(0).toUpperCase() + todayRaw.slice(1)'));
    assert.equal(src.includes('class="hidden lg:inline text-xs text-slate-400 capitalize'), false);
    assert.equal(src.includes("{ key: 'envivo', label: 'En Vivo'"), false);
    // El menú de secciones pasó a fondo claro: el desvanecido móvil ahora toma el color de superficie.
    assert.ok(src.includes('bg-gradient-to-l from-[var(--surface)] to-transparent lg:hidden'));
  });

  it('index.astro elimina franja redundante Emisión digital y enlaza /denuncias/ en el Pulso de Cuenca', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/index.astro'), 'utf-8');
    assert.equal(src.includes('Emisión digital'), false);
    assert.ok(src.includes('href="/denuncias/"'));
    assert.ok(src.includes('const gridStories = gridStoriesAll.slice(0, 9);'));
  });

  it('CuencaAlertsBar, Footer, Cuenca Hoy y En Vivo dirigen los reportes ciudadanos a /denuncias/ y En Vivo soporta Reels nativos', () => {
    const alertsSrc = readFileSync(resolve(REPO_ROOT, 'apps/web/src/components/CuencaAlertsBar.astro'), 'utf-8');
    const footerSrc = readFileSync(resolve(REPO_ROOT, 'apps/web/src/components/Footer.astro'), 'utf-8');
    const cuencaHoySrc = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/cuenca-hoy/index.astro'), 'utf-8');
    const enVivoSrc = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/envivo/index.astro'), 'utf-8');
    const slugSrc = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/noticias/[slug].astro'), 'utf-8');

    assert.ok(alertsSrc.includes('resolveContextualDenunciaPrompt') && alertsSrc.includes('href={ctx.href}'));
    assert.ok(footerSrc.includes('href="/denuncias/"'));
    assert.ok(cuencaHoySrc.includes('href="/denuncias/"'));
    assert.ok(enVivoSrc.includes('Boolean(a.nativeVideoUrl || a.facebookVideoUrl)'));
    assert.ok(enVivoSrc.includes('nativeVideoUrl={sig.nativeVideoUrl}'));
    assert.ok(enVivoSrc.includes('href="/denuncias/"'));
    assert.ok(slugSrc.includes('lg:pb-14'));
  });
});
