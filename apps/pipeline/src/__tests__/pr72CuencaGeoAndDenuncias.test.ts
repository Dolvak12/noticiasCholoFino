import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  CUENCA_BOUNDS,
  CUENCA_CENTER,
  CUENCA_SECTORS,
  REPORT_CATEGORIES,
  haversineMeters,
  isPointInsideCuenca,
} from '../../../web/src/lib/cuencaGeo.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('PR #72 · Geocerca Cuenca, Seguridad Denuncias, CSP y Migración Supabase', () => {
  it('isPointInsideCuenca acepta parroquias de Cuenca y rechaza Guayaquil, Quito y el océano', () => {
    // Centro Histórico (Parque Calderón)
    assert.equal(isPointInsideCuenca(CUENCA_CENTER.lat, CUENCA_CENTER.lng), true);
    // Turi
    assert.equal(isPointInsideCuenca(-2.9235, -79.0052), true);
    // Baños
    assert.equal(isPointInsideCuenca(-2.9206, -79.0648), true);
    // Ricaurte
    assert.equal(isPointInsideCuenca(-2.8639, -78.9632), true);
    // Challuabamba
    assert.equal(isPointInsideCuenca(-2.8258, -78.9201), true);

    // Rechaza Guayaquil (-2.1894, -79.8891)
    assert.equal(isPointInsideCuenca(-2.1894, -79.8891), false);
    // Rechaza Quito (-0.1807, -78.4678)
    assert.equal(isPointInsideCuenca(-0.1807, -78.4678), false);
    // Rechaza Océano / valores inválidos
    assert.equal(isPointInsideCuenca(0, 0), false);
    assert.equal(isPointInsideCuenca(Number.NaN, -79.0), false);

    assert.ok(CUENCA_BOUNDS.minLat < CUENCA_BOUNDS.maxLat);
    assert.ok(CUENCA_BOUNDS.minLng < CUENCA_BOUNDS.maxLng);
    assert.ok(CUENCA_SECTORS.length >= 10);
    assert.ok(REPORT_CATEGORIES.length >= 5);
    assert.ok(haversineMeters(CUENCA_CENTER, { lat: -2.9235, lng: -79.0052 }) > 1000);
  });

  it('vercel.json y apps/web/public/_headers permiten camera, geolocation y conexión a Supabase', () => {
    const vercelRaw = readFileSync(resolve(REPO_ROOT, 'vercel.json'), 'utf-8');
    const headersRaw = readFileSync(resolve(REPO_ROOT, 'apps/web/public/_headers'), 'utf-8');

    for (const raw of [vercelRaw, headersRaw]) {
      assert.ok(raw.includes('camera=(self)'), 'Falta camera=(self) en Permissions-Policy');
      assert.ok(raw.includes('geolocation=(self)'), 'Falta geolocation=(self) en Permissions-Policy');
      assert.ok(raw.includes('https://*.supabase.co'), 'Falta https://*.supabase.co en CSP');
      assert.ok(raw.includes('wss://*.supabase.co'), 'Falta wss://*.supabase.co en CSP');
      assert.ok(raw.includes('blob:'), 'Falta blob: en img-src CSP');
    }
  });

  it('migración SQL blinda cola pending, geocerca Cuenca, SHA-256 único, cuota y bloqueo anon', () => {
    const sql = readFileSync(resolve(REPO_ROOT, 'supabase/migrations/001_denuncias_cuenca.sql'), 'utf-8');

    assert.match(sql, /lat\s+double\s+precision\s+not\s+null\s+check\s*\(\s*lat\s+between\s+-3\.12\s+and\s+-2\.68\s*\)/i);
    assert.match(sql, /lng\s+double\s+precision\s+not\s+null\s+check\s*\(\s*lng\s+between\s+-79\.42\s+and\s+-78\.75\s*\)/i);
    assert.match(sql, /status\s+text\s+not\s+null\s+default\s+'pending'/i);
    assert.match(sql, /citizen_reports_photo_sha256_uidx/i);
    assert.match(sql, /ENABLE\s+ROW\s+LEVEL\s+SECURITY/i);
    assert.match(sql, /REVOKE\s+ALL\s+ON\s+public\.public_cuenca_reports\s+FROM\s+PUBLIC,\s*anon/i);
    assert.match(sql, /GRANT\s+SELECT\s+ON\s+public\.public_cuenca_reports\s+TO\s+authenticated/i);
    assert.match(sql, /enforce_cuenca_report_guard/i);
    assert.match(sql, /'denuncias-evidencia'/);
  });

  it('/api/denuncias.ts exige Bearer token incluso en GET y valida geocerca de Cuenca', () => {
    const apiSrc = readFileSync(resolve(REPO_ROOT, 'api/denuncias.ts'), 'utf-8');
    const authIdx = apiSrc.indexOf('verifySupabaseUser');
    const getIdx = apiSrc.indexOf("if (req.method === 'GET')");
    assert.ok(authIdx > 0 && getIdx > authIdx, 'La verificación de usuario debe ejecutarse ANTES de atender GET');
    assert.ok(apiSrc.includes('isPointInsideCuenca(lat, lng)'));
    assert.ok(apiSrc.includes("status: 'pending'"));
  });
});
