import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import * as denunciasApi from '../../../../api/denuncias.js';
import {
  buildAlertShareLink,
  buildAlertWhatsAppText,
  buildInviteLink,
  buildInviteWhatsAppText,
  computeNeighborRank,
  parseDenunciasEntryContext,
  sanitizeReferralCode,
} from '../../../web/src/lib/denunciasViral.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const apiModule = denunciasApi as unknown as { default: any };
const handler: (req: any, res: any) => Promise<void> =
  typeof apiModule.default === 'function' ? apiModule.default : apiModule.default.default;

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const REPORT_ID = '33333333-3333-4333-8333-333333333333';
const realFetch = globalThis.fetch;

function mockRes() {
  const out: { status: number; body: any } = { status: 0, body: null };
  const res = {
    setHeader: () => {},
    status(code: number) {
      out.status = code;
      return res;
    },
    json(body: unknown) {
      out.body = body;
    },
  };
  return { res, out };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('PR #92 · Motor boca a boca, pulso en vivo, Mi Barrio y referidos en /denuncias/', () => {
  let migrate004Ready = true;
  let existingReferredBy: string | null = null;
  let referrerOwnerId = OTHER_ID;

  beforeEach(() => {
    migrate004Ready = true;
    existingReferredBy = null;
    referrerOwnerId = OTHER_ID;
    process.env.SUPABASE_URL = 'https://demo.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key-de-prueba';

    globalThis.fetch = (async (input: any, init: any = {}) => {
      const url = String(input);
      const method = (init.method || 'GET').toUpperCase();

      if (url.includes('/auth/v1/user')) {
        return jsonResponse({ id: USER_ID, email: 'vecino@cuenca.ec' });
      }
      if (url.includes('/rest/v1/public_cuenca_reports')) {
        return jsonResponse([
          {
            id: REPORT_ID,
            category: 'transito_vias',
            title: 'Cierre en Av. Solano',
            description: 'Desvío por trabajos municipales',
            parish_or_sector: 'El Vergel',
            lat: -2.905,
            lng: -78.997,
            photo_path: null,
            status: 'approved',
            confirmations_count: 5,
            created_at: new Date().toISOString(),
          },
        ]);
      }
      if (url.includes('/rest/v1/citizen_reports?author_id=eq.') && url.includes('select=id,category')) {
        return jsonResponse([
          {
            id: REPORT_ID,
            category: 'transito_vias',
            title: 'Cierre en Av. Solano',
            description: 'Desvío por trabajos municipales',
            parish_or_sector: 'El Vergel',
            lat: -2.905,
            lng: -78.997,
            photo_path: null,
            status: 'approved',
            confirmations_count: 5,
            created_at: new Date().toISOString(),
          },
        ]);
      }
      if (url.includes('/rest/v1/citizen_reports?author_id=eq.') && url.includes('select=id')) {
        return jsonResponse([{ id: REPORT_ID }]);
      }
      if (url.includes('/rest/v1/citizen_reports?id=eq.')) {
        return jsonResponse([{ id: REPORT_ID, author_id: OTHER_ID, confirmations_count: 5 }]);
      }
      if (url.includes('/rest/v1/citizen_report_confirmations')) {
        return jsonResponse([{ report_id: REPORT_ID }]);
      }
      if (url.includes('/rest/v1/citizen_report_pulses')) {
        if (!migrate004Ready) {
          return new Response(JSON.stringify({ code: 'PGRST205' }), { status: 404 });
        }
        if (method === 'POST') return new Response(null, { status: 201 });
        return jsonResponse([
          { report_id: REPORT_ID, user_id: USER_ID, pulse: 'still_active' },
          { report_id: REPORT_ID, user_id: OTHER_ID, pulse: 'still_active' },
        ]);
      }
      if (url.includes('/rest/v1/citizen_profiles?referral_code=eq.')) {
        return jsonResponse([{ id: referrerOwnerId, neighborhood: 'El Batán' }]);
      }
      if (url.includes('select=neighborhood,referral_code,referred_by,referrals_count')) {
        if (!migrate004Ready) return jsonResponse({ message: 'column does not exist' }, 400);
        return jsonResponse([
          {
            neighborhood: 'El Vergel',
            referral_code: 'CUENCA99',
            referred_by: existingReferredBy,
            referrals_count: 2,
          },
        ]);
      }
      if (url.includes('select=id,is_banned,referred_by')) {
        return jsonResponse([{ id: USER_ID, is_banned: false, referred_by: existingReferredBy }]);
      }
      if (url.includes('/rest/v1/citizen_profiles')) {
        if (method === 'GET') return jsonResponse([{ is_banned: false, daily_limit: 3 }]);
        return new Response(null, { status: 200 });
      }
      return jsonResponse([]);
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('denunciasViral calcula rangos reales, limpia parámetros y arma enlaces WhatsApp', () => {
    assert.equal(sanitizeReferralCode(' abc1234 '), 'ABC1234');
    assert.equal(sanitizeReferralCode('<script>'), '');

    const ctx = parseDenunciasEntryContext(
      `?alerta=${REPORT_ID.toUpperCase()}&sector=El%20Vergel%20https://evil.test&ref=cuenca99&cat=transito_vias`
    );
    assert.equal(ctx.reportId, REPORT_ID);
    assert.equal(ctx.sector, 'El Vergel');
    assert.equal(ctx.referralCode, 'CUENCA99');
    assert.equal(ctx.category, 'transito_vias');

    const badCtx = parseDenunciasEntryContext('?alerta=no-es-uuid&ref=bad!');
    assert.equal(badCtx.reportId, '');
    assert.equal(badCtx.referralCode, '');

    const rank0 = computeNeighborRank({
      approvedCount: 0,
      confirmationsCount: 2,
      referralsCount: 0,
      helpedNeighborsCount: 0,
    });
    assert.equal(rank0.rank, 'Vecino');
    assert.equal(rank0.nextRank, 'Vigía del Barrio');
    assert.equal(rank0.points, 4);

    const rank1 = computeNeighborRank({
      approvedCount: 1,
      confirmationsCount: 1,
      referralsCount: 1,
      helpedNeighborsCount: 4,
    });
    assert.equal(rank1.rank, 'Vigía del Barrio');
    assert.equal(rank1.points, 27);
    assert.equal(rank1.helpedNeighbors, 4);

    const rank2 = computeNeighborRank({
      approvedCount: 3,
      confirmationsCount: 5,
      referralsCount: 1,
      helpedNeighborsCount: 12,
    });
    assert.equal(rank2.rank, 'Referente de Cuenca');
    assert.equal(rank2.nextRank, null);
    assert.equal(rank2.progressPct, 100);

    const alertUrl = buildAlertShareLink('https://cholofino.com/', {
      reportId: REPORT_ID,
      sector: 'El Vergel',
      referralCode: 'CUENCA99',
    });
    assert.ok(alertUrl.includes(`alerta=${REPORT_ID}`));
    assert.ok(alertUrl.includes('ref=CUENCA99'));
    const waAlert = buildAlertWhatsAppText({
      title: 'Cierre vial en Av. Solano',
      sector: 'El Vergel',
      categoryLabel: 'Tránsito y Vías',
      confirmationsCount: 4,
      stillActiveCount: 2,
      resolvedVotesCount: 0,
      url: alertUrl,
    });
    assert.ok(waAlert.includes('Confirmado activo (2)') || waAlert.includes('confirmado activo (2)'));
    assert.ok(waAlert.includes(alertUrl));

    const inviteUrl = buildInviteLink('https://cholofino.com', {
      referralCode: 'CUENCA99',
      neighborhood: 'El Vergel',
    });
    assert.ok(inviteUrl.startsWith('https://cholofino.com/denuncias/?ref=CUENCA99'));
    assert.ok(buildInviteWhatsAppText({ neighborhood: 'El Vergel', url: inviteUrl }).includes('El Vergel'));
  });

  it('GET /api/denuncias devuelve perfil, stats y pulsos y degrada sin romper antes de migrar 004', async () => {
    const auth = { authorization: 'Bearer tok' };
    const { res, out } = mockRes();
    await handler({ method: 'GET', headers: auth, query: {} }, res);
    assert.equal(out.status, 200);
    assert.equal(out.body.profile.referralCode, 'CUENCA99');
    assert.equal(out.body.profile.neighborhood, 'El Vergel');
    assert.equal(out.body.stats.helpedNeighborsCount, 4);
    assert.equal(out.body.approvedReports[0].still_active_count, 2);
    assert.equal(out.body.approvedReports[0].my_pulse, 'still_active');

    migrate004Ready = false;
    const r2 = mockRes();
    await handler({ method: 'GET', headers: auth, query: {} }, r2.res);
    assert.equal(r2.out.status, 200);
    assert.equal(r2.out.body.approvedReports[0].still_active_count, 0);
    assert.equal(r2.out.body.profile.referralCode, '');
  });

  it('POST /api/denuncias valida pulse, set_neighborhood y claim_referral', async () => {
    const auth = { authorization: 'Bearer tok' };

    const pOk = mockRes();
    await handler(
      { method: 'POST', headers: auth, query: { action: 'pulse' }, body: { reportId: REPORT_ID, pulse: 'still_active' } },
      pOk.res
    );
    assert.equal(pOk.out.status, 200);
    assert.equal(pOk.out.body.stillActiveCount, 2);

    migrate004Ready = false;
    const pPendingMig = mockRes();
    await handler(
      { method: 'POST', headers: auth, query: { action: 'pulse' }, body: { reportId: REPORT_ID, pulse: 'resolved' } },
      pPendingMig.res
    );
    assert.equal(pPendingMig.out.status, 503);

    const nbBad = mockRes();
    await handler(
      { method: 'POST', headers: auth, query: { action: 'set_neighborhood' }, body: { neighborhood: 'Llamar 0991234567' } },
      nbBad.res
    );
    assert.equal(nbBad.out.status, 400);

    const nbOk = mockRes();
    await handler(
      { method: 'POST', headers: auth, query: { action: 'set_neighborhood' }, body: { neighborhood: 'El Batán' } },
      nbOk.res
    );
    assert.equal(nbOk.out.status, 200);
    assert.equal(nbOk.out.body.neighborhood, 'El Batán');

    referrerOwnerId = USER_ID;
    const selfRef = mockRes();
    await handler(
      { method: 'POST', headers: auth, query: { action: 'claim_referral' }, body: { referralCode: 'CUENCA99' } },
      selfRef.res
    );
    assert.equal(selfRef.out.status, 400);

    referrerOwnerId = OTHER_ID;
    const refOk = mockRes();
    await handler(
      { method: 'POST', headers: auth, query: { action: 'claim_referral' }, body: { referralCode: 'cuenca99' } },
      refOk.res
    );
    assert.equal(refOk.out.status, 200);
    assert.equal(refOk.out.body.claimed, true);

    existingReferredBy = OTHER_ID;
    const refDup = mockRes();
    await handler(
      { method: 'POST', headers: auth, query: { action: 'claim_referral' }, body: { referralCode: 'CUENCA99' } },
      refDup.res
    );
    assert.equal(refDup.out.status, 200);
    assert.equal(refDup.out.body.claimed, false);
  });

  it('migración 004 y denuncias.astro contienen los ganchos de boca a boca y reglas de seguridad', () => {
    const sql = readFileSync(resolve(REPO_ROOT, 'supabase/migrations/004_denuncias_boca_a_boca.sql'), 'utf-8');
    assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS referral_code'));
    assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.citizen_report_pulses'));
    assert.ok(sql.includes('REVOKE ALL ON public.citizen_report_pulses FROM PUBLIC, anon, authenticated'));
    assert.ok(sql.includes('trg_sync_referrals_count'));

    const astro = readFileSync(resolve(REPO_ROOT, 'apps/web/src/pages/denuncias.astro'), 'utf-8');
    for (const hook of [
      'id="sharedEntryBanner"',
      'id="myNeighborhoodBar"',
      'id="neighborImpactCard"',
      'id="shareCardDialog"',
      'data-pulse-id=',
      'data-share-card-id=',
      'id="inviteWhatsappBtn"',
    ]) {
      assert.ok(astro.includes(hook), hook);
    }
    assert.equal(/red vecinal|red social/i.test(astro), false);
    assert.equal(astro.includes('font-extrabold'), false);
    assert.equal(/🛰|📍|📷|⚠️|📲/.test(astro), false);
  });
});
