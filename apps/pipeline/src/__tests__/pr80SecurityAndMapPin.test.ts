import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const read = (p: string) => readFileSync(resolve(REPO_ROOT, p), 'utf-8');

describe('PR #80 — Seguridad Supabase/API y pin rojo visible en /denuncias/', () => {
  it('restaura permisos SELECT de service_role y cierra escalación RLS/Storage en 002', () => {
    const sql = read('supabase/migrations/002_denuncias_security_hardening.sql');
    assert.ok(sql.includes('GRANT SELECT ON public.public_cuenca_reports TO service_role;'));
    assert.ok(
      sql.includes(
        'GRANT ALL ON public.citizen_profiles, public.citizen_reports, public.citizen_report_confirmations TO service_role;'
      )
    );
    assert.ok(sql.includes('REVOKE INSERT, UPDATE, DELETE ON public.citizen_profiles FROM authenticated;'));
    assert.ok(sql.includes('REVOKE INSERT, UPDATE, DELETE ON public.citizen_reports FROM authenticated;'));
    assert.ok(sql.includes('REVOKE SELECT ON public.public_cuenca_reports FROM authenticated;'));
    assert.ok(sql.includes('denuncias_evidencia_upload_own') && sql.includes('< 6'));
  });

  it('endurece /api/denuncias.ts con cabeceras privadas, path estricto, chequeo de baneo y sin photo_path crudo', () => {
    const api = read('api/denuncias.ts');
    assert.ok(api.includes("Cache-Control', 'private, no-store, max-age=0'"));
    assert.ok(api.includes("X-Content-Type-Options', 'nosniff'"));
    assert.ok(api.includes('function isValidUserPhotoPath(') && api.includes("photoPath.includes('..')"));
    assert.ok(api.includes("banRows[0]?.is_banned === true"));
    assert.ok(api.includes('photo_path: _omit'));
    assert.ok(api.includes("code: 'DB_READ_ERROR'"));
  });

  it('usa :global(...) y SVG gota roja (#c0161d, iconAnchor [18, 44]) para que el pin sea visible en Leaflet', () => {
    const page = read('apps/web/src/pages/denuncias.astro');
    assert.ok(page.includes(':global(.cholofino-pin-wrap)'));
    assert.ok(page.includes(':global(.cuenca-pin-root)'));
    assert.ok(page.includes(':global(.cuenca-pin-svg)'));
    assert.ok(page.includes(':global(.cuenca-pin-pulse)'));
    assert.ok(page.includes('iconAnchor: [18, 44]'));
    assert.ok(page.includes('#c0161d'));
    assert.ok(page.includes('triggerPinDropAnimation()'));
  });
});
