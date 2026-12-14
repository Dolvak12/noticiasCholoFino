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
      const [approvedRes, myRes, confRes, profRes, recentRes] = await Promise.all([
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
      const confRaw = confRes.ok ? ((await confRes.json()) as Array<{ report_id: string }>) : [];
      const profRaw = profRes.ok
        ? ((await profRes.json()) as Array<{ daily_limit?: number; is_banned?: boolean }>)
        : [];
      const recentRaw = recentRes.ok ? ((await recentRes.json()) as Array<{ id: string }>) : [];

      const dailyLimit = profRaw[0]?.daily_limit ?? 3;
      const isBanned = Boolean(profRaw[0]?.is_banned);
      const usedLast24h = recentRaw.length;
      const remainingToday = isBanned ? 0 : Math.max(0, dailyLimit - usedLast24h);

      const [approvedReports, myReports] = await Promise.all([
        attachSignedUrls(env.url, env.serviceKey, approvedRaw),
        attachSignedUrls(env.url, env.serviceKey, myRaw),
      ]);

      return res.status(200).json({
        ok: true,
        user: { id: user.id, email: user.email || '' },
        dailyLimit,
        isBanned,
        usedLast24h,
        remainingToday,
        myApprovedCount,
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
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reportId)) {
      return res.status(400).json({ ok: false, error: 'Identificador de reporte inválido.' });
    }

    const banCheckRes = await fetch(
      `${env.url}/rest/v1/citizen_profiles?id=eq.${encodeURIComponent(user.id)}&select=is_banned`,
      { headers, signal: AbortSignal.timeout(5000) }
    );
    const banRows = banCheckRes.ok
      ? ((await banCheckRes.json()) as Array<{ is_banned?: boolean }>)
      : [];
    if (banRows[0]?.is_banned === true) {
      return res.status(403).json({ ok: false, error: 'Tu cuenta está suspendida temporalmente.' });
    }

    // Se lee la tabla base (no la vista pública) para saber quién es el autor sin exponerlo al cliente
    const reportCheckRes = await fetch(
      `${env.url}/rest/v1/citizen_reports?id=eq.${encodeURIComponent(reportId)}&status=eq.approved&select=id,author_id,confirmations_count`,
      { headers, signal: AbortSignal.timeout(5000) }
    );
    const reportRows = reportCheckRes.ok
      ? ((await reportCheckRes.json()) as Array<{ id: string; author_id: string; confirmations_count: number }>)
      : [];
    if (reportRows.length === 0) {
      return res.status(404).json({ ok: false, error: 'El reporte no existe o aún está en revisión.' });
    }
    if (reportRows[0]!.author_id === user.id) {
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
        confirmationsCount: reportRows[0]!.confirmations_count,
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
      confirmationsCount: updatedRows[0]?.confirmations_count ?? reportRows[0]!.confirmations_count + 1,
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
