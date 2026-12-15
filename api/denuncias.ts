import { randomBytes } from 'node:crypto';

interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ApiResponse {
  setHeader?: (name: string, value: string) => void;
  status: (code: number) => ApiResponse;
  json: (body: unknown) => void;
}

interface SupabaseUser {
  id: string;
  email?: string;
}

interface CitizenReportRow {
  id: string;
  category: string;
  title: string;
  description: string;
  parish_or_sector: string;
  lat: number;
  lng: number;
  photo_path?: string | null;
  status: string;
  confirmations_count: number;
  created_at: string;
  moderated_at?: string | null;
}

const CUENCA_BOUNDS = {
  minLat: -3.12,
  maxLat: -2.68,
  minLng: -79.42,
  maxLng: -78.75,
};

const VALID_CATEGORIES = new Set([
  'robo_asalto',
  'seguridad_barrio',
  'transito_vias',
  'servicios_basicos',
  'emergencia_clima',
  'otro',
]);

function isPointInsideCuenca(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= CUENCA_BOUNDS.minLat &&
    lat <= CUENCA_BOUNDS.maxLat &&
    lng >= CUENCA_BOUNDS.minLng &&
    lng <= CUENCA_BOUNDS.maxLng
  );
}

const MOBILE_PHONE_RE = /(?:^|[^\d])(?:\+593[\s-]*|0)9\d[\s-]?\d{3}[\s-]?\d{4}(?!\d)/;
const LANDLINE_AZUAY_RE = /(?:^|[^\d])07[\s-]?\d{3}[\s-]?\d{4}(?!\d)/;
const CEDULA_RUC_RE = /(?:^|[^\d])\d{10}(?:001)?(?!\d)/;
const EMAIL_PII_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;

function detectSensitivePii(text: string): { hasPii: boolean; reasons: string[] } {
  const clean = text || '';
  const reasons: string[] = [];
  if (MOBILE_PHONE_RE.test(clean) || LANDLINE_AZUAY_RE.test(clean)) {
    reasons.push('número telefónico');
  }
  const strippedPhones = clean
    .replace(/(?:\+593[\s-]*|0)9\d[\s-]?\d{3}[\s-]?\d{4}/g, ' ')
    .replace(/\b07[\s-]?\d{3}[\s-]?\d{4}\b/g, ' ');
  if (CEDULA_RUC_RE.test(strippedPhones)) {
    reasons.push('cédula o RUC');
  }
  if (EMAIL_PII_RE.test(clean)) {
    reasons.push('correo electrónico');
  }
  return { hasPii: reasons.length > 0, reasons };
}

function getSupabaseEnv() {
  const url = (process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, serviceKey, configured: Boolean(url && serviceKey) };
}

function extractBearerToken(req: ApiRequest): string {
  const raw = req.headers.authorization;
  const header = Array.isArray(raw) ? raw[0] : raw;
  const trimmed = String(header || '').trim();
  const match = trimmed.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || '';
}

async function verifySupabaseUser(
  supabaseUrl: string,
  serviceKey: string,
  accessToken: string
): Promise<SupabaseUser | null> {
  if (!accessToken) return null;
  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${accessToken}`,
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { id?: string; email?: string };
    return data?.id ? { id: data.id, email: data.email } : null;
  } catch {
    return null;
  }
}

const SAFE_PHOTO_PATH_SEGMENT_RE = /^[0-9]{10,15}-[a-f0-9]{12}\.jpg$/;
// Sector o parroquia: solo letras, números, espacios y puntuación simple (nada de enlaces ni símbolos raros)
const SECTOR_RE = /^[\p{L}\p{N} .,'()/\-]{2,100}$/u;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REFERRAL_CODE_RE = /^[A-Z0-9]{6,12}$/;

type PulseChoice = 'still_active' | 'resolved';

interface PulseSummary {
  stillActiveCount: number;
  resolvedVotesCount: number;
  myPulse: PulseChoice | null;
}

async function isUserBanned(
  supabaseUrl: string,
  headers: Record<string, string>,
  userId: string
): Promise<boolean> {
  const res = await fetch(
    `${supabaseUrl}/rest/v1/citizen_profiles?id=eq.${encodeURIComponent(userId)}&select=is_banned`,
    { headers, signal: AbortSignal.timeout(5000) }
  );
  if (!res.ok) return false;
  const banRows = (await res.json()) as Array<{ is_banned?: boolean }>;
  return banRows[0]?.is_banned === true;
}

async function fetchApprovedReportById(
  supabaseUrl: string,
  headers: Record<string, string>,
  reportId: string
): Promise<{ id: string; author_id: string; confirmations_count: number } | null> {
  const res = await fetch(
    `${supabaseUrl}/rest/v1/citizen_reports?id=eq.${encodeURIComponent(reportId)}&status=eq.approved&select=id,author_id,confirmations_count`,
    { headers, signal: AbortSignal.timeout(5000) }
  );
  if (!res.ok) return null;
  const rows = (await res.json()) as Array<{
    id: string;
    author_id: string;
    confirmations_count: number;
  }>;
  return rows[0] || null;
}

async function fetchPulseMap(
  supabaseUrl: string,
  headers: Record<string, string>,
  reportIds: string[],
  viewerId: string
): Promise<Map<string, PulseSummary>> {
  const map = new Map<string, PulseSummary>();
  const validIds = reportIds.filter((id) => UUID_RE.test(id));
  if (validIds.length === 0) return map;

  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/citizen_report_pulses?report_id=in.(${validIds.map(encodeURIComponent).join(',')})&select=report_id,user_id,pulse`,
      { headers, signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) return map;
    const rows = (await res.json()) as Array<{
      report_id: string;
      user_id?: string;
      pulse: string;
    }>;
    for (const row of rows) {
      if (!row?.report_id) continue;
      const entry = map.get(row.report_id) || {
        stillActiveCount: 0,
        resolvedVotesCount: 0,
        myPulse: null,
      };
      if (row.pulse === 'still_active') entry.stillActiveCount += 1;
      else if (row.pulse === 'resolved') entry.resolvedVotesCount += 1;
      if (row.user_id && row.user_id === viewerId) {
        if (row.pulse === 'still_active' || row.pulse === 'resolved') {
          entry.myPulse = row.pulse;
        }
      }
      map.set(row.report_id, entry);
    }
  } catch {
    /* degradación silenciosa si la migración 004 aún no corre */
  }
  return map;
}

async function ensureUserReferralCode(
  supabaseUrl: string,
  headers: Record<string, string>,
  userId: string,
  hasProfileRow: boolean
): Promise<string> {
  const newCode = randomBytes(4).toString('hex').toUpperCase();
  try {
    if (!hasProfileRow) {
      await fetch(`${supabaseUrl}/rest/v1/citizen_profiles?on_conflict=id`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'resolution=ignore-duplicates,return=minimal' },
        body: JSON.stringify({ id: userId, referral_code: newCode }),
        signal: AbortSignal.timeout(4000),
      });
    } else {
      await fetch(
        `${supabaseUrl}/rest/v1/citizen_profiles?id=eq.${encodeURIComponent(userId)}&referral_code=is.null`,
        {
          method: 'PATCH',
          headers: { ...headers, Prefer: 'return=minimal' },
          body: JSON.stringify({ referral_code: newCode }),
          signal: AbortSignal.timeout(4000),
        }
      );
    }
    return newCode;
  } catch {
    return '';
  }
}

/**
 * Borra una foto ya subida cuando el reporte no llega a guardarse, para no dejar evidencia
 * huérfana en el bucket privado ni gastar el cupo de 6 subidas diarias del vecino.
 */
async function deleteOrphanPhoto(supabaseUrl: string, serviceKey: string, photoPath: string): Promise<void> {
  try {
    await fetch(
      `${supabaseUrl}/storage/v1/object/denuncias-evidencia/${photoPath
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/')}`,
      {
        method: 'DELETE',
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
        signal: AbortSignal.timeout(5000),
      }
    );
  } catch {
    /* si falla, la limpieza queda para el administrador */
  }
}

function isValidUserPhotoPath(userId: string, photoPath: string): boolean {
  if (!photoPath || photoPath.includes('..') || photoPath.includes('\\')) return false;
  const parts = photoPath.split('/');
  if (parts.length !== 2) return false;
  return parts[0] === userId && SAFE_PHOTO_PATH_SEGMENT_RE.test(parts[1] || '');
}

async function signStoragePath(
  supabaseUrl: string,
  serviceKey: string,
  photoPath: string
): Promise<string | null> {
  const cleanPath = photoPath.replace(/^\/+/, '');
  if (!cleanPath) return null;
  try {
    const res = await fetch(
      `${supabaseUrl}/storage/v1/object/sign/denuncias-evidencia/${cleanPath
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/')}`,
      {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ expiresIn: 900 }),
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { signedURL?: string; signedUrl?: string };
    const signed = json.signedURL || json.signedUrl || '';
    if (!signed) return null;
    if (signed.startsWith('http')) return signed;
    const prefix = signed.startsWith('/storage/v1') ? '' : '/storage/v1';
    return `${supabaseUrl}${prefix}${signed.startsWith('/') ? '' : '/'}${signed}`;
  } catch {
    return null;
  }
}

async function attachSignedUrls(
  supabaseUrl: string,
  serviceKey: string,
  rows: CitizenReportRow[]
): Promise<Array<Omit<CitizenReportRow, 'photo_path'> & { photo_url: string | null }>> {
  return Promise.all(
    rows.map(async (row) => {
      const photoUrl = row.photo_path
        ? await signStoragePath(supabaseUrl, serviceKey, row.photo_path)
        : null;
      const { photo_path: _omit, ...publicRow } = row;
      return { ...publicRow, photo_url: photoUrl };
    })
  );
}

async function notifyTelegramNewReport(input: {
  report: CitizenReportRow;
  userEmail?: string;
}): Promise<void> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const chatId =
    process.env.TELEGRAM_ADMIN_CHAT_ID?.trim() || process.env.TELEGRAM_CHAT_ID?.trim() || '';
  if (!botToken || !chatId) return;

  const r = input.report;
  const shortId = r.id.slice(0, 8);
  const mapsUrl = `https://www.openstreetmap.org/?mlat=${r.lat.toFixed(5)}&mlon=${r.lng.toFixed(5)}#map=16/${r.lat.toFixed(5)}/${r.lng.toFixed(5)}`;
  const msg = [
    `🚨 Nueva denuncia ciudadana (Cuenca) — PENDIENTE`,
    `ID: ${r.id}`,
    `Categoría: ${r.category}`,
    `Sector: ${r.parish_or_sector}`,
    `Título: ${r.title}`,
    `Detalle: ${r.description.slice(0, 260)}`,
    `Mapa: ${mapsUrl}`,
    `Foto: ${r.photo_path ? 'Adjunta en bucket privado' : 'Sin foto'}`,
    `Autor: ${input.userEmail || 'Vecino verificado'}`,
    ``,
    `Comandos rápidos: /aprobar ${shortId}  |  /rechazar ${shortId}`,
  ].join('\n');

  await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(6000),
    body: JSON.stringify({
      chat_id: chatId,
      text: msg,
      disable_web_page_preview: true,
      reply_markup: {
        inline_keyboard: [
          [
            { text: '✅ Aprobar en mapa Cuenca', callback_data: `approve_report:${r.id}` },
            { text: '❌ Rechazar', callback_data: `reject_report:${r.id}` },
          ],
        ],
      },
    }),
  }).catch(() => {});
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader?.('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader?.('X-Content-Type-Options', 'nosniff');

  const env = getSupabaseEnv();
  if (!env.configured) {
    return res.status(503).json({
      ok: false,
      error: 'El sistema ciudadano de Supabase aún no está configurado en el servidor.',
    });
  }

  const token = extractBearerToken(req);
  const user = await verifySupabaseUser(env.url, env.serviceKey, token);
  if (!user) {
    return res.status(401).json({
      ok: false,
      error: 'Debes iniciar sesión para ver o enviar denuncias geolocalizadas de Cuenca.',
    });
  }

  const headers = {
    apikey: env.serviceKey,
    Authorization: `Bearer ${env.serviceKey}`,
    'Content-Type': 'application/json',
  };

  if (req.method === 'GET') {
    try {
      const rawLimit = Number(Array.isArray(req.query?.limit) ? req.query?.limit[0] : req.query?.limit);
      const rawOffset = Number(Array.isArray(req.query?.offset) ? req.query?.offset[0] : req.query?.offset);
      const rawSort = String(
        (Array.isArray(req.query?.sort) ? req.query?.sort[0] : req.query?.sort) || 'recent'
      )
        .trim()
        .toLowerCase();

      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(40, Math.round(rawLimit))) : 20;
      const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.round(rawOffset)) : 0;
      const orderClause =
        rawSort === 'confirmed' ? 'confirmations_count.desc,created_at.desc' : 'created_at.desc';

      const since24h = encodeURIComponent(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
      const [approvedRes, myRes, confRes, profRes, recentRes, extProfRes] = await Promise.all([
        fetch(
          `${env.url}/rest/v1/public_cuenca_reports?select=id,category,title,description,parish_or_sector,lat,lng,photo_path,status,confirmations_count,created_at,moderated_at&order=${orderClause}&limit=${limit + 1}&offset=${offset}`,
          { headers, signal: AbortSignal.timeout(7000) }
        ),
        fetch(
          `${env.url}/rest/v1/citizen_reports?author_id=eq.${encodeURIComponent(user.id)}&select=id,category,title,description,parish_or_sector,lat,lng,photo_path,status,confirmations_count,created_at,moderated_at&order=created_at.desc&limit=25`,
          { headers, signal: AbortSignal.timeout(7000) }
        ),
        fetch(
          `${env.url}/rest/v1/citizen_report_confirmations?user_id=eq.${encodeURIComponent(user.id)}&select=report_id`,
          { headers, signal: AbortSignal.timeout(7000) }
        ),
        fetch(
          `${env.url}/rest/v1/citizen_profiles?id=eq.${encodeURIComponent(user.id)}&select=daily_limit,is_banned`,
          { headers, signal: AbortSignal.timeout(7000) }
        ),
        fetch(
          `${env.url}/rest/v1/citizen_reports?author_id=eq.${encodeURIComponent(user.id)}&created_at=gte.${since24h}&select=id`,
          { headers, signal: AbortSignal.timeout(7000) }
        ),
        fetch(
          `${env.url}/rest/v1/citizen_profiles?id=eq.${encodeURIComponent(user.id)}&select=neighborhood,referral_code,referred_by,referrals_count`,
          { headers, signal: AbortSignal.timeout(7000) }
        ).catch(() => null),
      ]);

      if (!approvedRes.ok || !myRes.ok) {
        console.error('[api/denuncias] read failed', {
          approvedStatus: approvedRes.status,
          myStatus: myRes.status,
        });
        return res.status(502).json({ ok: false, code: 'DB_READ_ERROR', error: 'Error consultando base ciudadana.' });
      }

      const approvedFetched = (await approvedRes.json()) as CitizenReportRow[];
      const hasMore = approvedFetched.length > limit;
      const approvedRaw = approvedFetched.slice(0, limit);
      const nextOffset = hasMore ? offset + limit : null;

      const myRaw = (await myRes.json()) as CitizenReportRow[];
      const myApprovedCount = myRaw.filter((r) => r.status === 'approved').length;
      const helpedNeighborsCount = myRaw
        .filter((r) => r.status === 'approved')
        .reduce((acc, r) => acc + Math.max(0, Number(r.confirmations_count || 1) - 1), 0);
      const confRaw = confRes.ok ? ((await confRes.json()) as Array<{ report_id: string }>) : [];
      const profRaw = profRes.ok
        ? ((await profRes.json()) as Array<{ daily_limit?: number; is_banned?: boolean }>)
        : [];
      const recentRaw = recentRes.ok ? ((await recentRes.json()) as Array<{ id: string }>) : [];

      const dailyLimit = profRaw[0]?.daily_limit ?? 3;
      const isBanned = Boolean(profRaw[0]?.is_banned);
      const usedLast24h = recentRaw.length;
      const remainingToday = isBanned ? 0 : Math.max(0, dailyLimit - usedLast24h);

      let neighborhood: string | null = null;
      let referralCode = '';
      let referredBy: string | null = null;
      let referralsCount = 0;
      if (extProfRes && extProfRes.ok) {
        const extRows = (await extProfRes.json()) as Array<{
          neighborhood?: string | null;
          referral_code?: string | null;
          referred_by?: string | null;
          referrals_count?: number;
        }>;
        const ext = extRows[0];
        neighborhood = ext?.neighborhood || null;
        referredBy = ext?.referred_by || null;
        referralsCount = Math.max(0, Number(ext?.referrals_count || 0));
        referralCode = String(ext?.referral_code || '').trim().toUpperCase();
        if (!referralCode) {
          referralCode = await ensureUserReferralCode(env.url, headers, user.id, extRows.length > 0);
        }
      }

      const [approvedReportsBase, myReports, pulseMap] = await Promise.all([
        attachSignedUrls(env.url, env.serviceKey, approvedRaw),
        attachSignedUrls(env.url, env.serviceKey, myRaw),
        fetchPulseMap(
          env.url,
          headers,
          approvedRaw.map((r) => r.id),
          user.id
        ),
      ]);

      const approvedReports = approvedReportsBase.map((r) => {
        const pulse = pulseMap.get(r.id);
        return {
          ...r,
          still_active_count: pulse?.stillActiveCount ?? 0,
          resolved_votes_count: pulse?.resolvedVotesCount ?? 0,
          my_pulse: pulse?.myPulse ?? null,
        };
      });

      return res.status(200).json({
        ok: true,
        user: { id: user.id, email: user.email || '' },
        dailyLimit,
        isBanned,
        usedLast24h,
        remainingToday,
        myApprovedCount,
        profile: {
          neighborhood,
          referralCode,
          referredBy,
          referralsCount,
        },
        stats: {
          myApprovedCount,
          myConfirmationsCount: confRaw.length,
          helpedNeighborsCount,
          referralsCount,
        },
        hasMore,
        nextOffset,
        approvedReports,
        myReports,
        myConfirmedIds: confRaw.map((c) => c.report_id),
      });
    } catch {
      return res.status(500).json({ ok: false, error: 'No se pudo cargar el mapa vecinal de Cuenca.' });
    }
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  let bodyObj: Record<string, unknown> = {};
  try {
    bodyObj =
      typeof req.body === 'string'
        ? (JSON.parse(req.body) as Record<string, unknown>)
        : ((req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>);
  } catch {
    return res.status(400).json({ ok: false, error: 'JSON inválido en la solicitud.' });
  }

  const queryAction = Array.isArray(req.query?.action) ? req.query?.action[0] : req.query?.action;
  const action = String(queryAction || bodyObj.action || '').trim().toLowerCase();

  if (action === 'confirm') {
    const reportId = String(bodyObj.reportId || '').trim();
    if (!UUID_RE.test(reportId)) {
      return res.status(400).json({ ok: false, error: 'Identificador de reporte inválido.' });
    }

    if (await isUserBanned(env.url, headers, user.id)) {
      return res.status(403).json({ ok: false, error: 'Tu cuenta está suspendida temporalmente.' });
    }

    // Se lee la tabla base (no la vista pública) para saber quién es el autor sin exponerlo al cliente
    const targetReport = await fetchApprovedReportById(env.url, headers, reportId);
    if (!targetReport) {
      return res.status(404).json({ ok: false, error: 'El reporte no existe o aún está en revisión.' });
    }
    if (targetReport.author_id === user.id) {
      return res.status(403).json({ ok: false, error: 'No puedes confirmar tu propio reporte.' });
    }

    const insRes = await fetch(`${env.url}/rest/v1/citizen_report_confirmations`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({ report_id: reportId, user_id: user.id }),
      signal: AbortSignal.timeout(5000),
    });

    if (insRes.status === 409) {
      return res.status(200).json({
        ok: true,
        alreadyConfirmed: true,
        confirmationsCount: targetReport.confirmations_count,
      });
    }
    if (!insRes.ok) {
      return res.status(400).json({ ok: false, error: 'No se pudo registrar tu confirmación.' });
    }

    const updatedRes = await fetch(
      `${env.url}/rest/v1/public_cuenca_reports?id=eq.${encodeURIComponent(reportId)}&select=confirmations_count`,
      { headers, signal: AbortSignal.timeout(5000) }
    );
    const updatedRows = updatedRes.ok
      ? ((await updatedRes.json()) as Array<{ confirmations_count: number }>)
      : [];
    return res.status(200).json({
      ok: true,
      alreadyConfirmed: false,
      confirmationsCount: updatedRows[0]?.confirmations_count ?? targetReport.confirmations_count + 1,
    });
  }

  if (action === 'pulse') {
    const reportId = String(bodyObj.reportId || '').trim();
    const pulse = String(bodyObj.pulse || '').trim();
    if (!UUID_RE.test(reportId)) {
      return res.status(400).json({ ok: false, error: 'Identificador de reporte inválido.' });
    }
    if (pulse !== 'still_active' && pulse !== 'resolved') {
      return res.status(400).json({ ok: false, error: 'Estado en vivo inválido.' });
    }
    if (await isUserBanned(env.url, headers, user.id)) {
      return res.status(403).json({ ok: false, error: 'Tu cuenta está suspendida temporalmente.' });
    }

    const targetReport = await fetchApprovedReportById(env.url, headers, reportId);
    if (!targetReport) {
      return res.status(404).json({ ok: false, error: 'El reporte no existe o aún está en revisión.' });
    }

    const upRes = await fetch(`${env.url}/rest/v1/citizen_report_pulses?on_conflict=report_id,user_id`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        report_id: reportId,
        user_id: user.id,
        pulse,
        updated_at: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(5000),
    });

    if (!upRes.ok) {
      const errBody = await upRes.text().catch(() => '');
      if (upRes.status === 404 || /PGRST205|citizen_report_pulses/i.test(errBody)) {
        return res.status(503).json({
          ok: false,
          error: 'La función de estado en vivo se está activando; intenta en unos minutos.',
        });
      }
      return res.status(400).json({ ok: false, error: 'No se pudo actualizar el estado del reporte.' });
    }

    const pulseMap = await fetchPulseMap(env.url, headers, [reportId], user.id);
    const summary = pulseMap.get(reportId);
    return res.status(200).json({
      ok: true,
      reportId,
      pulse,
      stillActiveCount: summary?.stillActiveCount ?? (pulse === 'still_active' ? 1 : 0),
      resolvedVotesCount: summary?.resolvedVotesCount ?? (pulse === 'resolved' ? 1 : 0),
    });
  }

  if (action === 'set_neighborhood') {
    if (await isUserBanned(env.url, headers, user.id)) {
      return res.status(403).json({ ok: false, error: 'Tu cuenta está suspendida temporalmente.' });
    }
    const rawSector = String(bodyObj.neighborhood ?? '').replace(/\s+/g, ' ').trim();
    const cleanSector = rawSector ? rawSector : null;
    if (cleanSector) {
      if (!SECTOR_RE.test(cleanSector) || detectSensitivePii(cleanSector).hasPii) {
        return res.status(400).json({ ok: false, error: 'Elige un sector o parroquia válida de Cuenca.' });
      }
    }

    const upRes = await fetch(`${env.url}/rest/v1/citizen_profiles?on_conflict=id`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ id: user.id, neighborhood: cleanSector }),
      signal: AbortSignal.timeout(5000),
    });
    if (!upRes.ok) {
      return res.status(400).json({ ok: false, error: 'No se pudo guardar tu barrio.' });
    }
    return res.status(200).json({ ok: true, neighborhood: cleanSector });
  }

  if (action === 'claim_referral') {
    const referralCode = String(bodyObj.referralCode || '').trim().toUpperCase();
    if (!REFERRAL_CODE_RE.test(referralCode)) {
      return res.status(400).json({ ok: false, error: 'Código de invitación inválido.' });
    }

    const meRes = await fetch(
      `${env.url}/rest/v1/citizen_profiles?id=eq.${encodeURIComponent(user.id)}&select=id,is_banned,referred_by`,
      { headers, signal: AbortSignal.timeout(5000) }
    );
    if (!meRes.ok) {
      return res.status(503).json({ ok: false, error: 'El sistema de invitaciones se está activando.' });
    }
    const meRows = (await meRes.json()) as Array<{
      id?: string;
      is_banned?: boolean;
      referred_by?: string | null;
    }>;
    if (meRows[0]?.is_banned === true) {
      return res.status(403).json({ ok: false, error: 'Tu cuenta está suspendida temporalmente.' });
    }
    if (meRows[0]?.referred_by) {
      return res.status(200).json({ ok: true, claimed: false, reason: 'already_referred' });
    }

    const refRes = await fetch(
      `${env.url}/rest/v1/citizen_profiles?referral_code=eq.${encodeURIComponent(referralCode)}&select=id,neighborhood`,
      { headers, signal: AbortSignal.timeout(5000) }
    );
    if (!refRes.ok) {
      return res.status(503).json({ ok: false, error: 'El sistema de invitaciones se está activando.' });
    }
    const refRows = (await refRes.json()) as Array<{ id: string; neighborhood?: string | null }>;
    if (refRows.length === 0) {
      return res.status(404).json({ ok: false, error: 'Código de invitación no encontrado.' });
    }
    const referrer = refRows[0]!;
    if (referrer.id === user.id) {
      return res.status(400).json({ ok: false, error: 'No puedes usar tu propio enlace de invitación.' });
    }

    if (meRows.length === 0) {
      await fetch(`${env.url}/rest/v1/citizen_profiles?on_conflict=id`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'resolution=ignore-duplicates,return=minimal' },
        body: JSON.stringify({ id: user.id }),
        signal: AbortSignal.timeout(5000),
      });
    }

    const patchRes = await fetch(
      `${env.url}/rest/v1/citizen_profiles?id=eq.${encodeURIComponent(user.id)}&referred_by=is.null`,
      {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=minimal' },
        body: JSON.stringify({ referred_by: referrer.id }),
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!patchRes.ok) {
      return res.status(400).json({ ok: false, error: 'No se pudo registrar la invitación.' });
    }

    return res.status(200).json({
      ok: true,
      claimed: true,
      referrerNeighborhood: referrer.neighborhood || null,
    });
  }

  const category = String(bodyObj.category || '').trim();
  const title = String(bodyObj.title || '').replace(/\s+/g, ' ').trim();
  const description = String(bodyObj.description || '').replace(/\s+/g, ' ').trim();
  const parishOrSector = String(bodyObj.parishOrSector || '').replace(/\s+/g, ' ').trim();
  const lat = Number(bodyObj.lat);
  const lng = Number(bodyObj.lng);
  const photoPath = bodyObj.photoPath ? String(bodyObj.photoPath).trim() : null;
  const photoSha256 = bodyObj.photoSha256 ? String(bodyObj.photoSha256).trim().toLowerCase() : null;

  // Si el envío se rechaza, la foto que el navegador ya subió se borra (solo si la ruta es del propio vecino)
  const rejectWithCleanup = async (status: number, error: string) => {
    if (photoPath && isValidUserPhotoPath(user.id, photoPath)) {
      await deleteOrphanPhoto(env.url, env.serviceKey, photoPath);
    }
    return res.status(status).json({ ok: false, error });
  };

  if (!VALID_CATEGORIES.has(category)) {
    return rejectWithCleanup(400, 'Selecciona una categoría válida.');
  }
  if (title.length < 8 || title.length > 140) {
    return rejectWithCleanup(400, 'El titular debe tener entre 8 y 140 caracteres.');
  }
  if (description.length < 15 || description.length > 1200) {
    return rejectWithCleanup(400, 'Describe brevemente lo ocurrido (mínimo 15 caracteres).');
  }
  if (!SECTOR_RE.test(parishOrSector)) {
    return rejectWithCleanup(400, 'Indica el sector o parroquia de Cuenca.');
  }
  if (!isPointInsideCuenca(lat, lng)) {
    return rejectWithCleanup(400, 'Esta sección es exclusiva para el cantón Cuenca. Ubica el marcador dentro de Cuenca.');
  }
  const piiCheck = detectSensitivePii(`${title} ${description} ${parishOrSector}`);
  if (piiCheck.hasPii) {
    return rejectWithCleanup(
      400,
      `Por privacidad (LOPDP Ecuador), retira ${piiCheck.reasons.join(' / ')} antes de enviar la denuncia.`
    );
  }
  if (photoPath && !isValidUserPhotoPath(user.id, photoPath)) {
    return res.status(403).json({ ok: false, error: 'La fotografía no pertenece a tu sesión actual.' });
  }
  if (photoSha256 && !/^[a-f0-9]{64}$/.test(photoSha256)) {
    return rejectWithCleanup(400, 'Firma de evidencia inválida.');
  }

  const insertRes = await fetch(`${env.url}/rest/v1/citizen_reports`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify({
      author_id: user.id,
      category,
      title,
      description,
      parish_or_sector: parishOrSector,
      lat,
      lng,
      photo_path: photoPath,
      photo_sha256: photoSha256,
      status: 'pending',
    }),
    signal: AbortSignal.timeout(7000),
  });

  if (!insertRes.ok) {
    const errText = await insertRes.text();
    if (errText.includes('citizen_reports_photo_sha256_uidx') || insertRes.status === 409) {
      return rejectWithCleanup(409, 'Esta misma fotografía ya fue utilizada en otro reporte ciudadano.');
    }
    if (/l[ií]mite diario|suspendida/i.test(errText)) {
      return rejectWithCleanup(429, 'Alcanzaste tu límite de reportes diarios o tu cuenta está restringida.');
    }
    return rejectWithCleanup(400, 'No se pudo registrar la denuncia. Verifica los datos.');
  }

  const inserted = (await insertRes.json()) as CitizenReportRow[];
  const created = inserted[0];
  if (created) {
    await notifyTelegramNewReport({ report: created, userEmail: user.email });
  }

  const safeCreated = created
    ? (({ photo_path: _omit, ...rest }) => rest)(created)
    : undefined;

  return res.status(201).json({
    ok: true,
    report: safeCreated,
    message: 'Denuncia enviada a verificación editorial antes de mostrarse en el mapa de Cuenca.',
  });
}
