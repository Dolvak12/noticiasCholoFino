import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #137 — Fase 6: Seguridad OWASP/HSTS y tablero consolidado del Plan Maestro', () => {
  it('vercel.json incluye Strict-Transport-Security junto con CSP y X-Frame-Options', () => {
    const vercel = readFileSync(resolve(REPO_ROOT, 'vercel.json'), 'utf-8');
    assert.ok(vercel.includes('Strict-Transport-Security'));
    assert.ok(vercel.includes('max-age=63072000'));
    assert.ok(vercel.includes('Content-Security-Policy'));
    assert.ok(vercel.includes('X-Frame-Options'));
    assert.ok(vercel.includes('X-Content-Type-Options'));
  });

  it('publica docs/SECURITY_AUDIT_OWASP.md y docs/MASTER_PLAN_STATUS.md con hallazgos reales', () => {
    const secPath = resolve(REPO_ROOT, 'docs/SECURITY_AUDIT_OWASP.md');
    const statusPath = resolve(REPO_ROOT, 'docs/MASTER_PLAN_STATUS.md');
    assert.ok(existsSync(secPath));
    assert.ok(existsSync(statusPath));

    const sec = readFileSync(secPath, 'utf-8');
    assert.ok(sec.includes('OWASP Top 10'));
    assert.ok(sec.includes('astro@7.5.2'));
    assert.ok(sec.includes('32 alertas'));

    const status = readFileSync(statusPath, 'utf-8');
    // Las cifras cambian con cada publicación: se exige que existan, no un valor fijo.
    assert.match(status, /PRs #131 → #\d+/);
    assert.ok(status.includes('desconectada de producción'));
    assert.match(status, /\d+`? páginas/);
  });
});
