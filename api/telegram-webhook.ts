import { timingSafeEqual } from 'node:crypto';

function safeCompareSecret(actual: string, expected: string): boolean {
  if (!expected || !actual) return false;
  const a = Buffer.from(actual, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function isAuthorizedBearerSecret(
  authHeader: string | string[] | undefined,
  expectedSecret: string | undefined
): boolean {
  const expected = expectedSecret?.trim() || '';
  if (!expected) return false;
  const rawHeader = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  const incoming = String(rawHeader || '').trim();
  return safeCompareSecret(incoming, `Bearer ${expected}`);
}

interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (body: unknown) => void;
}

interface SearchIndexItem {
  slug: string;
  title: string;
  summary: string;
  zone: string;
  sourceName: string;
  publishedAt: string;
  tags?: string[];
}

interface TelegramUpdate {
  update_id?: number;
  message?: {
    message_id?: number;
    text?: string;
    caption?: string;
    chat?: {
      id?: number;
      type?: string;
      first_name?: string;
      username?: string;
    };
    from?: {
      id?: number;
      first_name?: string;
      username?: string;
    };
    photo?: Array<{ file_id?: string }>;
    video?: { file_id?: string };
    document?: { file_id?: string; file_name?: string };
  };
  callback_query?: {
    id?: string;
    data?: string;
    from?: { id?: number; username?: string };
    message?: { chat?: { id?: number }; message_id?: number };
  };
}

const TIP_OR_PAUTA_REGEX =
  /\b(denuncia|reporte|accidente|choque|corte|agua|luz|via|vias|cerrad|desliz|inund|foto|video|noticia|emergencia|robo|trafico|sector|barrio|parroquia|etapa|centrosur|emov|tranvia|molleturo|cajas|pauta|publicidad|anunciar|rectificacion|aclaracion)\b/i;

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
}

async function fetchLatestNewsItems(siteUrl: string): Promise<SearchIndexItem[]> {
  try {
    const res = await fetch(`${siteUrl.replace(/\/$/, '')}/search-index.json`, {
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return [];
    const items = (await res.json()) as SearchIndexItem[];
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

function buildNewsContext(siteUrl: string, items: SearchIndexItem[], queryText: string): string {
  if (items.length === 0) return '';
  const words = normalizeWords(queryText);
  const scored = items.map((item, idx) => {
    const hay = `${item.title} ${item.summary} ${item.zone} ${(item.tags || []).join(' ')}`
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    let hits = 0;
    for (const w of words) {
      if (hay.includes(w)) hits++;
    }
    return { item, hits, idx };
  });

  const matches = scored.filter((s) => s.hits > 0).sort((a, b) => b.hits - a.hits || a.idx - b.idx);
  const chosen = (matches.length > 0 ? matches.slice(0, 5) : scored.slice(0, 4)).map((s) => s.item);
  const base = siteUrl.replace(/\/$/, '');

  return chosen
    .map((n) => `- [${n.zone}] ${n.title}: ${n.summary} (${base}/noticias/${n.slug}/)`)
    .join('\n');
}

async function generateNaturalReply(input: {
  siteUrl: string;
  userText: string;
  hasAttachment: boolean;
  newsContext: string;
}): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const primaryModel = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  const models = Array.from(new Set([primaryModel, 'gemini-2.5-flash-lite']));
  const base = input.siteUrl.replace(/\/$/, '');

  const prompt = `Eres parte del equipo de redacción de Cholofino Noticias en Cuenca, Ecuador, respondiendo mensajes en Telegram (@CholofinoSoporteBot).

REGLAS ESTRICTAS DE TONO:
- Habla como periodista cuencano amable, directo y profesional ("hola, gracias por escribirnos...", "buen día...").
- Respuestas claras y cortas (2 a 4 frases, máximo ~480 caracteres).
- CERO frases robóticas: NO digas "Soy un asistente virtual", "¡Claro que sí!", "¡Con gusto!", "Aquí tienes la información solicitada" ni pongas menús numerados 1/2/3.
- Si envían reporte ciudadano, foto, video, corte de luz/agua o cierre vial: agradece de forma cercana, confirma que pasa a redacción y pide solo el dato que falte (sector exacto, hora aproximada y si prefieren anonimato).
- Si preguntan por una noticia o servicio en Cuenca/Ecuador: apóyate únicamente en las NOTAS RECIENTES de abajo y comparte el enlace solo si ayuda; si no está ahí, dilo honestamente y recomienda revisar ${base}/cuenca-hoy/.
- Si preguntan por publicidad o pauta: responde cordial, comparte ${base}/contacto/ e invítales a dejar aquí el nombre de su negocio y qué desean difundir.
- Si piden rectificación: indica amablemente que envíen la URL de la nota y el respaldo oficial por este mismo chat o vía ${base}/terminos/#rectificacion.

NOTAS RECIENTES EN CHOLOFINO:
${input.newsContext || '(Sin notas cargadas en este momento)'}

MENSAJE DEL LECTOR:
${input.userText.trim() || '(Envió un archivo adjunto sin texto)'}${input.hasAttachment ? '\n[Incluye foto, video o documento adjunto]' : ''}`;

  if (apiKey) {
    for (const model of models) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(9500),
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: { temperature: 0.4, maxOutputTokens: 240 },
            }),
          }
        );
        if (!res.ok) continue;
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const out = json.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join(' ').trim();
        if (out) return out.slice(0, 900);
      } catch {
        // intentar siguiente modelo o fallback
      }
    }
  }

  if (input.hasAttachment || TIP_OR_PAUTA_REGEX.test(input.userText)) {
    return `Hola, gracias por escribir a redacción. Recibimos tu mensaje y lo revisamos en seguida; si puedes sumar el sector exacto y la hora aproximada nos ayuda muchísimo. También tienes las alertas del día en ${base}/cuenca-hoy/`;
  }

  return `Hola, gracias por escribir a Cholofino Noticias. Puedes revisar las notas actualizadas de Cuenca y el Azuay en ${base}/cuenca-hoy/ o contarnos qué reporte ciudadano o consulta de pauta necesitas.`;
}

async function moderateCitizenReportInSupabase(
  reportIdOrPrefix: string,
  decision: 'approved' | 'rejected'
): Promise<{ ok: boolean; message: string }> {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || '')
    .trim()
    .replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !serviceKey) {
    return { ok: false, message: 'Supabase no está configurado en variables de entorno.' };
  }

  const cleanTarget = reportIdOrPrefix.trim().toLowerCase();
  if (!/^[a-f0-9-]{6,36}$/.test(cleanTarget)) {
    return { ok: false, message: 'ID o prefijo de reporte inválido.' };
  }

  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };

  let targetId = cleanTarget;
  if (cleanTarget.length < 36) {
    const listRes = await fetch(
      `${supabaseUrl}/rest/v1/citizen_reports?select=id,title,status&order=created_at.desc&limit=50`,
      { headers, signal: AbortSignal.timeout(5000) }
    );
    if (!listRes.ok) {
      return { ok: false, message: 'Error consultando denuncias pendientes en Supabase.' };
    }
    const rows = (await listRes.json()) as Array<{ id: string; title: string; status: string }>;
    const matched = rows.find((r) => r.id.toLowerCase().startsWith(cleanTarget));
    if (!matched) {
      return { ok: false, message: `No se encontró ninguna denuncia con prefijo ${cleanTarget}.` };
    }
    targetId = matched.id;
  }

  const patchRes = await fetch(
    `${supabaseUrl}/rest/v1/citizen_reports?id=eq.${encodeURIComponent(targetId)}`,
    {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({
        status: decision,
        moderated_at: new Date().toISOString(),
        moderation_note: `Moderado vía Telegram (${decision})`,
      }),
      signal: AbortSignal.timeout(5000),
    }
  );
  if (!patchRes.ok) {
    return { ok: false, message: 'No se pudo actualizar el estado en Supabase.' };
  }
  const updated = (await patchRes.json()) as Array<{ id: string; title: string; status: string }>;
  if (!updated[0]) {
    return { ok: false, message: `No existe la denuncia ${targetId}.` };
  }
  const verb = decision === 'approved' ? 'APROBADA y visible en /denuncias/' : 'RECHAZADA y oculta';
  return {
    ok: true,
    message: `Denuncia "${updated[0].title}" (${updated[0].id.slice(0, 8)}) marcada como ${verb}.`,
  };
}

function inferCitizenReportCategory(text: string): string {
  const norm = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (/\b(robo|asalto|sicariato|balacera|arma|homicidio|asesinat|secuestro|extorsion|detenid|aprehend|allanamiento)\b/.test(norm)) {
    return 'robo_asalto';
  }
  if (/\b(choque|accidente|siniestro|emov|via|vias|cierre|desvio|trafico|transito|atropell|volcamiento|molleturo)\b/.test(norm)) {
    return 'transito_vias';
  }
  if (/\b(agua|etapa|luz|energia|centrosur|corte|suspension|alcantarillado|basura|emac)\b/.test(norm)) {
    return 'servicios_basicos';
  }
  if (/\b(lluvia|inundacion|desbordamiento|deslizamiento|derrumbe|incendio|sismo|alerta|emergencia|bomberos|riesgos)\b/.test(norm)) {
    return 'emergencia_clima';
  }
  if (/\b(policia|guardia|operativo|patrullaje|inseguridad|denuncia|barrio|vecino)\b/.test(norm)) {
    return 'seguridad_barrio';
  }
  return 'otro';
}

async function enqueueEditorialTipInSupabase(
  rawText: string,
  senderLabel: string
): Promise<{ ok: boolean; message: string }> {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || '')
    .trim()
    .replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !serviceKey) {
    return {
      ok: false,
      message: 'Supabase no está configurado en variables de entorno para encolar alertas P0.',
    };
  }

  const cleanText = rawText.replace(/\s+/g, ' ').trim();
  if (cleanText.length < 15) {
    return {
      ok: false,
      message: 'Incluye al menos una frase clara (15+ caracteres). Ejemplo: /alerta Choque en Av. Ordóñez Lasso y cierre de dos carriles',
    };
  }

  const firstLine = rawText.split(/\r?\n/)[0]?.trim() || cleanText;
  const firstSentence = firstLine.split(/(?<=[.!?])\s+/)[0]?.trim() || firstLine;
  const title = firstSentence.slice(0, 115);
  const description = cleanText.slice(0, 1200);
  const category = inferCitizenReportCategory(cleanText);

  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/citizen_reports`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      signal: AbortSignal.timeout(6000),
      body: JSON.stringify({
        category,
        title,
        description,
        parish_or_sector: 'Cuenca',
        lat: -2.9001,
        lng: -79.0059,
        status: 'approved',
        moderation_note: 'EDITORIAL_P0_TELEGRAM',
        moderated_at: new Date().toISOString(),
      }),
    });
    if (!res.ok) {
      return { ok: false, message: `No se pudo encolar la alerta en Supabase (HTTP ${res.status}).` };
    }
    const inserted = (await res.json()) as Array<{ id?: string; title?: string }>;
    const shortId = inserted[0]?.id ? inserted[0].id.slice(0, 8) : 'ok';
    return {
      ok: true,
      message: [
        `Alerta P0 encolada (${shortId}) · categoría: ${category}`,
        `Titular base: "${title}"`,
        `Enviada por: ${senderLabel}`,
        `El worker de Oracle la recogerá en el próximo ciclo, la corroborará con fuentes oficiales/abiertas y redactará la nota si cumple filtros.`,
      ].join('\n'),
    };
  } catch (err) {
    return { ok: false, message: `Error conectando con Supabase: ${(err as Error).message}` };
  }
}

async function moderateInvestigationDossierInSupabase(
  dossierIdOrPrefix: string,
  decision: 'ready' | 'archived'
): Promise<{ ok: boolean; message: string }> {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || '')
    .trim()
    .replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !serviceKey) {
    return { ok: false, message: 'Supabase no está configurado en variables de entorno.' };
  }

  const cleanTarget = dossierIdOrPrefix.trim().toLowerCase();
  if (!/^[a-f0-9-]{6,36}$/.test(cleanTarget)) {
    return { ok: false, message: 'ID o prefijo de expediente inválido.' };
  }

  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };

  let targetId = cleanTarget;
  try {
    if (cleanTarget.length < 36) {
      const listRes = await fetch(
        `${supabaseUrl}/rest/v1/investigation_dossiers?select=id,slug,title,status,autonomy_level&order=updated_at.desc&limit=50`,
        { headers, signal: AbortSignal.timeout(5000) }
      );
      if (!listRes.ok) {
        return { ok: false, message: 'Error consultando expedientes pendientes en Supabase.' };
      }
      const rows = (await listRes.json()) as Array<{
        id: string;
        slug: string;
        title: string;
        status: string;
      }>;
      const matched = rows.find((r) => r.id.toLowerCase().startsWith(cleanTarget));
      if (!matched) {
        return { ok: false, message: `No se encontró ningún expediente con prefijo ${cleanTarget}.` };
      }
      targetId = matched.id;
    }

    const nowIso = new Date().toISOString();
    const payload =
      decision === 'ready'
        ? {
            status: 'ready',
            human_approved: true,
            human_approved_at: nowIso,
            updated_at: nowIso,
          }
        : {
            status: 'archived',
            human_approved: false,
            updated_at: nowIso,
          };

    const patchRes = await fetch(
      `${supabaseUrl}/rest/v1/investigation_dossiers?id=eq.${encodeURIComponent(targetId)}`,
      {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!patchRes.ok) {
      return { ok: false, message: `No se pudo actualizar el expediente (HTTP ${patchRes.status}).` };
    }
    const updated = (await patchRes.json()) as Array<{
      id: string;
      title: string;
      status: string;
      autonomy_level?: string;
    }>;
    if (!updated[0]) {
      return { ok: false, message: `No existe el expediente ${targetId.slice(0, 8)}.` };
    }
    const verb =
      decision === 'ready'
        ? 'APROBADO (listo para redacción automática)'
        : 'ARCHIVADO (fuera de publicación)';
    return {
      ok: true,
      message: `Expediente "${updated[0].title}" (${updated[0].id.slice(0, 8)}) marcado como ${verb}.`,
    };
  } catch (err) {
    const kind = err instanceof Error ? err.name : 'network_error';
    return { ok: false, message: `Error conectando con Supabase (${kind}).` };
  }
}

async function listPendingInvestigationDossiersInSupabase(
  limit = 5
): Promise<{ ok: boolean; message: string; replyMarkup?: unknown }> {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || '')
    .trim()
    .replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !serviceKey) {
    return { ok: false, message: 'Supabase no está configurado en variables de entorno.' };
  }

  const clamped = Math.max(1, Math.min(5, limit));
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/investigation_dossiers?status=eq.review_required&order=updated_at.desc&limit=${clamped}&select=id,slug,title,autonomy_level,updated_at`,
      {
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) {
      return { ok: false, message: `Error consultando expedientes (HTTP ${res.status}).` };
    }
    const rows = (await res.json()) as Array<{
      id: string;
      slug: string;
      title: string;
      autonomy_level: string;
    }>;
    if (!Array.isArray(rows) || rows.length === 0) {
      return { ok: true, message: 'No hay expedientes pendientes de revisión en este momento.' };
    }

    const lines = [
      `Expedientes pendientes de revisión (${rows.length}):`,
      ...rows.map(
        (r, i) =>
          `${i + 1}. [Nivel ${r.autonomy_level || 'C'}] ${r.title} (${r.id.slice(0, 8)})`
      ),
      '',
      'Toca un botón para aprobar (pasa a redacción) o archivar:',
    ];
    const inlineKeyboard = rows.map((r, i) => [
      { text: `✅ Aprobar #${i + 1}`, callback_data: `approve_dossier:${r.id}` },
      { text: `🗂️ Archivar #${i + 1}`, callback_data: `archive_dossier:${r.id}` },
    ]);
    return {
      ok: true,
      message: lines.join('\n'),
      replyMarkup: { inline_keyboard: inlineKeyboard },
    };
  } catch (err) {
    const kind = err instanceof Error ? err.name : 'network_error';
    return { ok: false, message: `Error conectando con Supabase (${kind}).` };
  }
}

async function sendTelegramMessage(
  botToken: string,
  chatId: number | string,
  text: string,
  disablePreview = false,
  replyMarkup?: unknown
): Promise<void> {
  await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(6000),
    body: JSON.stringify({
      chat_id: chatId,
      text,
      disable_web_page_preview: disablePreview,
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    }),
  });
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const adminChatId = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim() || '';
  const channelId = process.env.TELEGRAM_CHANNEL_ID?.trim() || '';
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || '';
  const siteUrl = (process.env.SITE_URL || 'https://cholofino.com').replace(/\/$/, '');

  if (req.method === 'GET') {
    const isAuthorized = isAuthorizedBearerSecret(req.headers.authorization, process.env.CRON_SECRET);
    if (!isAuthorized) {
      return res.status(200).json({ ok: true });
    }
    return res.status(200).json({
      ok: true,
      botConfigured: Boolean(botToken),
      adminChatConfigured: Boolean(adminChatId),
      channelConfigured: Boolean(channelId),
      secretConfigured: Boolean(webhookSecret),
    });
  }

  if (req.method === 'PUT') {
    const cronSecret = process.env.CRON_SECRET?.trim() || '';
    if (!isAuthorizedBearerSecret(req.headers.authorization, cronSecret)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    if (!botToken || !webhookSecret) {
      return res.status(503).json({
        ok: false,
        error: 'TELEGRAM_BOT_TOKEN or TELEGRAM_WEBHOOK_SECRET not configured',
      });
    }

    const sanitize = (input: unknown): string => {
      let out = String(input ?? '');
      for (const secret of [botToken, webhookSecret, cronSecret]) {
        if (secret && secret.length >= 6) {
          out = out.split(secret).join('[REDACTED]');
        }
      }
      return out.slice(0, 300);
    };

    const webhookUrl = `${siteUrl}/api/telegram-webhook/`;
    const apiBase = `https://api.telegram.org/bot${botToken}`;

    try {
      const setRes = await fetch(`${apiBase}/setWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: webhookUrl,
          secret_token: webhookSecret,
          allowed_updates: ['message', 'callback_query'],
        }),
        signal: AbortSignal.timeout(8000),
      });
      const setJson = (await setRes.json().catch(() => null)) as {
        ok?: boolean;
        description?: string;
      } | null;

      if (!setRes.ok || !setJson?.ok) {
        return res.status(502).json({
          ok: false,
          error: 'Telegram setWebhook failed',
          description: setJson?.description ? sanitize(setJson.description) : `HTTP ${setRes.status}`,
        });
      }

      const [meRes, infoRes] = await Promise.all([
        fetch(`${apiBase}/getMe`, { signal: AbortSignal.timeout(6000) }).catch(() => null),
        fetch(`${apiBase}/getWebhookInfo`, { signal: AbortSignal.timeout(6000) }).catch(() => null),
      ]);

      const meJson = meRes?.ok
        ? ((await meRes.json().catch(() => null)) as { result?: { username?: string } } | null)
        : null;
      const infoJson = infoRes?.ok
        ? ((await infoRes.json().catch(() => null)) as {
            result?: {
              url?: string;
              has_custom_certificate?: boolean;
              pending_update_count?: number;
              last_error_date?: number;
              last_error_message?: string;
              allowed_updates?: string[];
            };
          } | null)
        : null;
      const infoResult = infoJson?.result;

      return res.status(200).json({
        ok: true,
        botUsername: meJson?.result?.username || null,
        webhookUrl: infoResult?.url || webhookUrl,
        hasCustomCertificate: Boolean(infoResult?.has_custom_certificate),
        pendingUpdateCount:
          typeof infoResult?.pending_update_count === 'number'
            ? infoResult.pending_update_count
            : null,
        lastErrorDate: infoResult?.last_error_date ?? null,
        lastErrorMessage: infoResult?.last_error_message
          ? sanitize(infoResult.last_error_message)
          : null,
        allowedUpdates: Array.isArray(infoResult?.allowed_updates)
          ? infoResult.allowed_updates
          : [],
      });
    } catch (err) {
      return res.status(502).json({
        ok: false,
        error: 'Telegram setWebhook request failed',
        description: sanitize(err instanceof Error ? err.message : 'network error'),
      });
    }
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  if (!webhookSecret) {
    return res.status(503).json({
      ok: false,
      error: 'TELEGRAM_WEBHOOK_SECRET not configured',
    });
  }

  const incomingSecretHeader = req.headers['x-telegram-bot-api-secret-token'];
  const incomingSecret = String(
    Array.isArray(incomingSecretHeader) ? incomingSecretHeader[0] : incomingSecretHeader || ''
  ).trim();
  if (!safeCompareSecret(incomingSecret, webhookSecret)) {
    return res.status(401).json({ ok: false, error: 'Invalid Telegram secret token' });
  }

  if (!botToken) {
    return res.status(200).json({ ok: true, skipped: 'TELEGRAM_BOT_TOKEN missing' });
  }

  const update = (typeof req.body === 'object' && req.body ? req.body : {}) as TelegramUpdate;

  if (update.callback_query?.id) {
    const cb = update.callback_query;
    const senderId = String(cb.from?.id || cb.message?.chat?.id || '');
    const isAdmin = Boolean(adminChatId && senderId === String(adminChatId));
    const data = String(cb.data || '');
    const reportMatch = data.match(/^(approve_report|reject_report):([a-f0-9-]+)$/i);
    const dossierMatch = data.match(/^(approve_dossier|archive_dossier):([a-f0-9-]{6,36})$/i);
    const match = data.match(/^(approve|reject):([a-z0-9-]+)$/i);
    let ackText = 'Acción registrada.';
    if (!isAdmin) {
      ackText = 'Solo el administrador autorizado puede revisar notas, expedientes o denuncias.';
    } else if (dossierMatch) {
      const modRes = await moderateInvestigationDossierInSupabase(
        dossierMatch[2],
        dossierMatch[1].toLowerCase() === 'approve_dossier' ? 'ready' : 'archived'
      );
      ackText = modRes.message;
    } else if (reportMatch) {
      const modRes = await moderateCitizenReportInSupabase(
        reportMatch[2],
        reportMatch[1].toLowerCase() === 'approve_report' ? 'approved' : 'rejected'
      );
      ackText = modRes.message;
    } else if (match?.[1] === 'approve') {
      ackText = `Nota marcada como APROBADA (${match[2]}). Puedes publicarla revisando apps/pipeline/quarantine/${match[2]}*.json.`;
    } else if (match?.[1] === 'reject') {
      ackText = `Nota DESCARTADA (${match[2]}). Permanece fuera de publicación.`;
    }

    await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({ callback_query_id: cb.id, text: ackText.slice(0, 180) }),
    }).catch(() => {});

    if (isAdmin && (match || reportMatch || dossierMatch)) {
      await sendTelegramMessage(botToken, adminChatId, ackText, true).catch(() => {});
    }
    return res.status(200).json({ ok: true });
  }

  const msg = update.message;
  const chatId = msg?.chat?.id;
  if (!msg || !chatId || msg.chat?.type !== 'private') {
    return res.status(200).json({ ok: true });
  }

  const text = (msg.text || msg.caption || '').trim();
  const hasAttachment = Boolean(msg.photo?.length || msg.video || msg.document);
  const senderLabel = msg.from?.username
    ? `@${msg.from.username}`
    : msg.from?.first_name || String(chatId);

  let reply = '';
  let replyMarkup: unknown;
  const lower = text.toLowerCase();
  const isAdminPrivate = Boolean(adminChatId && String(chatId) === String(adminChatId));

  const cmdDossierMod = text.match(/^\/(aprobar_expediente|archivar_expediente)\s+([a-f0-9-]{6,36})/i);
  const cmdDossierList = /^\/(?:expedientes|pendientes)\b/i.test(text);
  const cmdMod = text.match(/^\/(aprobar|rechazar)\s+([a-f0-9-]{6,36})/i);
  const cmdAlert = text.match(/^\/(?:alerta|p0)\s+([\s\S]+)$/i);
  if (cmdDossierMod && isAdminPrivate) {
    const decision = cmdDossierMod[1].toLowerCase() === 'aprobar_expediente' ? 'ready' : 'archived';
    const modRes = await moderateInvestigationDossierInSupabase(cmdDossierMod[2], decision);
    reply = modRes.message;
  } else if (cmdDossierList && isAdminPrivate) {
    const listRes = await listPendingInvestigationDossiersInSupabase(5);
    reply = listRes.message;
    replyMarkup = listRes.replyMarkup;
  } else if (cmdMod && isAdminPrivate) {
    const decision = cmdMod[1].toLowerCase() === 'aprobar' ? 'approved' : 'rejected';
    const modRes = await moderateCitizenReportInSupabase(cmdMod[2], decision);
    reply = modRes.message;
  } else if (cmdAlert && isAdminPrivate) {
    const tipRes = await enqueueEditorialTipInSupabase(cmdAlert[1], senderLabel);
    reply = tipRes.message;
  } else if (lower.startsWith('/start')) {
    const payload = text.split(/\s+/)[1] || '';
    if (payload.includes('pauta')) {
      reply = `Hola, gracias por comunicarte con Cholofino Noticias sobre pauta comercial en Cuenca y Azuay. Puedes ver los formatos en ${siteUrl}/contacto/ y dejarnos por aquí el nombre de tu negocio, qué deseas difundir y un número o enlace para coordinar.`;
    } else if (payload.includes('rectificacion') || payload.includes('legal')) {
      reply = `Hola, gracias por escribir a redacción de Cholofino Noticias. Para revisar una rectificación o consulta editorial, indícanos por aquí el enlace de la nota y el respaldo oficial; la revisamos en un máximo de 24 horas hábiles.`;
    } else {
      reply = `Hola, gracias por escribir a Cholofino Noticias Cuenca. Por aquí recibimos reportes ciudadanos (cierres viales, agua, energía, emergencias con foto o sector), consultas sobre noticias o solicitudes de pauta.\n\nComandos rápidos:\n/noticias — últimas notas de Cuenca y Azuay\n/cuenca — vías, agua ETAPA, Centrosur y guías\n/pauta — espacios comerciales`;
    }
  } else if (lower.startsWith('/noticias') || lower.startsWith('/hoy')) {
    const items = await fetchLatestNewsItems(siteUrl);
    if (items.length === 0) {
      reply = `Consulta las últimas noticias de Cuenca y el Azuay directo en portada: ${siteUrl}/`;
    } else {
      const lines = items
        .slice(0, 4)
        .map((n) => `• [${n.zone}] ${n.title}\n${siteUrl}/noticias/${n.slug}/`);
      reply = `Últimas noticias verificadas en Cholofino:\n\n${lines.join('\n\n')}`;
    }
  } else if (lower.startsWith('/cuenca')) {
    reply = `Monitor Cuenca Hoy (vías, agua ETAPA, energía Centrosur y Tranvía):\n${siteUrl}/cuenca-hoy/\n\nGuías prácticas de Cuenca:\n${siteUrl}/guias/`;
  } else if (lower.startsWith('/pauta')) {
    reply = `Espacios patrocinados para negocios de Cuenca y Azuay (web + tarjetas en Facebook sin anuncios invasivos): ${siteUrl}/contacto/\n\nSi quieres cotizar, cuéntanos por aquí de qué trata tu negocio y qué alcance buscas.`;
  } else {
    const items = await fetchLatestNewsItems(siteUrl);
    const context = buildNewsContext(siteUrl, items, text);
    reply = await generateNaturalReply({
      siteUrl,
      userText: text,
      hasAttachment,
      newsContext: context,
    });
  }

  await sendTelegramMessage(botToken, chatId, reply, true, replyMarkup).catch(() => {});

  // Reenviar alerta a la redacción cuando sea reporte ciudadano, pauta o adjunto (y no sea el mismo admin probando)
  if (
    adminChatId &&
    String(chatId) !== String(adminChatId) &&
    (hasAttachment || TIP_OR_PAUTA_REGEX.test(text) || lower.includes('pauta'))
  ) {
    const forward = [
      `[Telegram Cholofino · Nuevo mensaje]`,
      `De: ${senderLabel} (chat_id: ${chatId})`,
      `Texto: ${text || '(solo adjunto)'}`,
      `Adjuntos: ${hasAttachment ? 'Sí' : 'No'}`,
    ].join('\n');
    await sendTelegramMessage(botToken, adminChatId, forward, true).catch(() => {});
  }

  return res.status(200).json({ ok: true });
}
