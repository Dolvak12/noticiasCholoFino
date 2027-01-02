import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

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
  decision: 'ready' | 'archived' | 'retracted',
  retractedReason?: string
): Promise<{ ok: boolean; message: string }> {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || '')
    .trim()
    .replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !serviceKey) {
    return { ok: false, message: 'Supabase no está configurado en variables de entorno.' };
  }

  const cleanTarget = dossierIdOrPrefix.trim().toLowerCase();
  if (!/^[a-z0-9-]{4,120}$/.test(cleanTarget)) {
    return { ok: false, message: 'ID o prefijo de expediente inválido.' };
  }

  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };

  let targetId = cleanTarget;
  try {
    const isFullUuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(cleanTarget);
    if (!isFullUuid) {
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
      const matched = rows.find(
        (r) =>
          r.id.toLowerCase().startsWith(cleanTarget) ||
          r.slug.toLowerCase() === cleanTarget
      );
      if (!matched) {
        return { ok: false, message: `No se encontró ningún expediente con prefijo ${cleanTarget}.` };
      }
      targetId = matched.id;
    }

    const nowIso = new Date().toISOString();
    const safeReason = (retractedReason || 'Retirado por administrador vía Telegram').trim().slice(0, 380);
    const payload =
      decision === 'ready'
        ? {
            status: 'ready',
            human_approved: true,
            human_approved_at: nowIso,
            updated_at: nowIso,
          }
        : decision === 'retracted'
          ? {
              status: 'archived',
              human_approved: false,
              ai_supervisor_approved: false,
              retracted_at: nowIso,
              retracted_reason: safeReason,
              updated_at: nowIso,
            }
          : {
              status: 'archived',
              human_approved: false,
              updated_at: nowIso,
            };

    let patchRes = await fetch(
      `${supabaseUrl}/rest/v1/investigation_dossiers?id=eq.${encodeURIComponent(targetId)}`,
      {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      }
    );
    if (decision === 'retracted' && (patchRes.status === 400 || patchRes.status === 422)) {
      patchRes = await fetch(
        `${supabaseUrl}/rest/v1/investigation_dossiers?id=eq.${encodeURIComponent(targetId)}`,
        {
          method: 'PATCH',
          headers: { ...headers, Prefer: 'return=representation' },
          body: JSON.stringify({
            status: 'archived',
            human_approved: false,
            updated_at: nowIso,
          }),
          signal: AbortSignal.timeout(5000),
        }
      );
    }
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
        : decision === 'retracted'
          ? 'RETIRADO Y ARCHIVADO de publicación'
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

function sanitizePostgrestTerm(raw: string): string {
  return String(raw || '')
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/[,().*%\\"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

function slugifyInvestigationTopic(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'tema';
}

function parseRangeTotal(header: string | null): number | null {
  if (!header) return null;
  const idx = header.lastIndexOf('/');
  if (idx < 0) return null;
  const val = header.slice(idx + 1).trim();
  if (!val || val === '*') return null;
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function getSupabaseEnvSafe(): { supabaseUrl: string; serviceKey: string } | null {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || '')
    .trim()
    .replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !serviceKey) return null;
  return { supabaseUrl, serviceKey };
}

async function queryContractsInSupabase(query: string): Promise<string> {
  const env = getSupabaseEnvSafe();
  if (!env) return 'Supabase no está configurado en variables de entorno.';
  const term = sanitizePostgrestTerm(query);
  if (term.length < 2) {
    return 'Indica al menos 2 caracteres para buscar contratos (ejemplo: /contratos etapa).';
  }

  const encoded = encodeURIComponent(term);
  const url = `${env.supabaseUrl}/rest/v1/public_contracts_history?select=codigo,entidad,objeto,adjudicado,modalidad,fecha_adjudicacion&or=(objeto.ilike.*${encoded}*,entidad.ilike.*${encoded}*,codigo.ilike.*${encoded}*)&order=adjudicado.desc&limit=5`;

  try {
    const res = await fetch(url, {
      headers: {
        apikey: env.serviceKey,
        Authorization: `Bearer ${env.serviceKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return `No se pudo consultar contratos en Supabase (HTTP ${res.status}).`;
    }
    const rows = (await res.json()) as Array<{
      codigo?: string;
      entidad?: string;
      objeto?: string;
      adjudicado?: number;
      modalidad?: string;
      fecha_adjudicacion?: string;
    }>;
    if (!Array.isArray(rows) || rows.length === 0) {
      return `Sin contratos coincidentes para "${term}" en public_contracts_history.`;
    }
    const lines = rows.map((r, i) => {
      const monto =
        typeof r.adjudicado === 'number'
          ? `$${r.adjudicado.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
          : 'monto N/D';
      const obj = String(r.objeto || '').replace(/\s+/g, ' ').slice(0, 95);
      return `${i + 1}. ${r.entidad || 'Entidad N/D'} — ${monto}\n   ${r.codigo || 'sin código'} (${r.fecha_adjudicacion || 's/f'}) · ${obj}`;
    });
    return `Contratos SERCOP encontrados para "${term}" (${rows.length}):\n\n${lines.join('\n\n')}`;
  } catch (err) {
    const kind = err instanceof Error ? err.name : 'network_error';
    return `Error consultando contratos en Supabase (${kind}).`;
  }
}

async function getLiveNewsroomStatusFromSupabase(): Promise<string> {
  const env = getSupabaseEnvSafe();
  if (!env) return 'Supabase no está configurado en variables de entorno.';

  const headHeaders = {
    apikey: env.serviceKey,
    Authorization: `Bearer ${env.serviceKey}`,
    Prefer: 'count=exact',
  };
  const getHeaders = {
    apikey: env.serviceKey,
    Authorization: `Bearer ${env.serviceKey}`,
    Accept: 'application/json',
  };

  const headCount = async (pathWithFilter: string): Promise<string> => {
    try {
      const res = await fetch(`${env.supabaseUrl}${pathWithFilter}`, {
        method: 'HEAD',
        headers: headHeaders,
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) return `HTTP ${res.status}`;
      const n = parseRangeTotal(res.headers?.get('content-range') ?? null);
      return n === null ? 'N/D' : String(n);
    } catch {
      return 'err';
    }
  };

  const [entities, contracts, dossiersTotal, dossiersPending, reels, telemetryRes] =
    await Promise.all([
      headCount('/rest/v1/civic_entities?select=id'),
      headCount('/rest/v1/public_contracts_history?select=id'),
      headCount('/rest/v1/investigation_dossiers?select=id'),
      headCount('/rest/v1/investigation_dossiers?select=id&status=eq.review_required'),
      headCount('/rest/v1/reel_performance_history?select=id'),
      fetch(
        `${env.supabaseUrl}/rest/v1/pipeline_telemetry?select=service,stage,status,duration_ms,created_at&order=created_at.desc&limit=3`,
        { headers: getHeaders, signal: AbortSignal.timeout(4500) }
      ).catch(() => null),
    ]);

  let telemetryLines = '• Sin telemetría reciente.';
  if (telemetryRes && telemetryRes.ok) {
    const rows = (await telemetryRes.json().catch(() => [])) as Array<{
      service?: string;
      stage?: string;
      status?: string;
      duration_ms?: number | null;
      created_at?: string;
    }>;
    if (Array.isArray(rows) && rows.length > 0) {
      telemetryLines = rows
        .map((t) => {
          const ts = t.created_at ? String(t.created_at).slice(0, 16).replace('T', ' ') : 's/f';
          const ms = typeof t.duration_ms === 'number' ? ` (${t.duration_ms}ms)` : '';
          return `• [${t.status || 'ok'}] ${t.service || 'core'}/${t.stage || 'run'}${ms} · ${ts}Z`;
        })
        .join('\n');
    }
  }

  return [
    'Estado en vivo — Cholofino 2027:',
    `• Entidades cívicas: ${entities}`,
    `• Contratos SERCOP: ${contracts}`,
    `• Expedientes: ${dossiersTotal} (${dossiersPending} pendientes Nivel C)`,
    `• Historial Reels: ${reels}`,
    '',
    'Redacción 7 roles (6 operativos, 1 parcial):',
    'Observador · Detector · Investigador · Verificador OSINT · Redactor · Editor · Distribuidor',
    'Stack IA: Gemini Flash -> Groq -> OpenRouter (qwen/qwen3.5-27b) + reglas deterministas OCRia/LOPDP.',
    '',
    'Última telemetría:',
    telemetryLines,
  ].join('\n');
}

async function draftGroundedInvestigativeSummary(
  topic: string,
  facts: string[]
): Promise<string> {
  const fallback =
    facts.length > 0
      ? `Expediente abierto para "${topic}" con ${facts.length} dato(s) recuperado(s) de fuentes internas de Cholofino y SERCOP. Requiere verificación y aprobación humana Nivel C antes de pasar a redacción.`
      : `Expediente abierto para "${topic}" sin coincidencias previas en contratos ni archivo reciente. Requiere recopilación de fuentes primarias y revisión humana Nivel C.`;

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || facts.length === 0) return fallback;

  const primaryModel = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  const prompt = `Redacta un resumen periodístico de máximo 2 frases (máximo 280 caracteres) sobre el tema "${topic}" usando ÚNICAMENTE los hechos listados. Prohibido inventar fechas, cifras, culpables o conclusiones no comprobadas.\n\nHECHOS:\n${facts.slice(0, 8).map((f) => `- ${f}`).join('\n')}`;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${primaryModel}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(4500),
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 140 },
        }),
      }
    );
    if (!res.ok) return fallback;
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const out = json.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join(' ').trim();
    return out ? out.slice(0, 320) : fallback;
  } catch {
    return fallback;
  }
}

async function investigateTopicAndCreateDossier(
  rawTopic: string,
  siteUrl: string
): Promise<{ ok: boolean; message: string; replyMarkup?: unknown }> {
  const env = getSupabaseEnvSafe();
  if (!env) return { ok: false, message: 'Supabase no está configurado en variables de entorno.' };

  const term = sanitizePostgrestTerm(rawTopic);
  if (term.length < 3) {
    return {
      ok: false,
      message: 'Indica un tema de al menos 3 caracteres (ejemplo: /investigar agua potable sayausi).',
    };
  }

  const encoded = encodeURIComponent(term);
  const headers = {
    apikey: env.serviceKey,
    Authorization: `Bearer ${env.serviceKey}`,
    Accept: 'application/json',
  };

  try {
    const [contractsRes, entitiesRes, existingRes, newsItems] = await Promise.all([
      fetch(
        `${env.supabaseUrl}/rest/v1/public_contracts_history?select=codigo,entidad,objeto,adjudicado,fecha_adjudicacion&or=(objeto.ilike.*${encoded}*,entidad.ilike.*${encoded}*,codigo.ilike.*${encoded}*)&order=adjudicado.desc&limit=5`,
        { headers, signal: AbortSignal.timeout(5000) }
      ).catch(() => null),
      fetch(
        `${env.supabaseUrl}/rest/v1/civic_entities?select=name,entity_type&name.ilike.*${encoded}*&limit=5`,
        { headers, signal: AbortSignal.timeout(4500) }
      ).catch(() => null),
      fetch(
        `${env.supabaseUrl}/rest/v1/investigation_dossiers?select=id,title,status&title.ilike.*${encoded}*&limit=3`,
        { headers, signal: AbortSignal.timeout(4500) }
      ).catch(() => null),
      fetchLatestNewsItems(siteUrl),
    ]);

    const contracts =
      contractsRes && contractsRes.ok
        ? ((await contractsRes.json().catch(() => [])) as Array<{
            codigo?: string;
            entidad?: string;
            objeto?: string;
            adjudicado?: number;
            fecha_adjudicacion?: string;
          }>)
        : [];
    const entities =
      entitiesRes && entitiesRes.ok
        ? ((await entitiesRes.json().catch(() => [])) as Array<{
            name?: string;
            entity_type?: string;
          }>)
        : [];
    const existing =
      existingRes && existingRes.ok
        ? ((await existingRes.json().catch(() => [])) as Array<{
            id?: string;
            title?: string;
            status?: string;
          }>)
        : [];

    const words = normalizeWords(term);
    const relatedNews = newsItems
      .filter((item) => {
        if (words.length === 0) return false;
        const hay = `${item.title} ${item.summary} ${item.zone}`
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');
        return words.some((w) => hay.includes(w));
      })
      .slice(0, 5);

    const facts: Array<{ statement: string; source: string }> = [];
    for (const c of contracts) {
      const monto =
        typeof c.adjudicado === 'number'
          ? `$${c.adjudicado.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
          : 'monto N/D';
      facts.push({
        statement: `Contrato ${c.codigo || 's/c'} (${c.entidad || 'Entidad N/D'}, ${c.fecha_adjudicacion || 's/f'}) por ${monto}: ${String(c.objeto || '').slice(0, 120)}`,
        source: 'public_contracts_history',
      });
    }
    for (const e of entities) {
      facts.push({
        statement: `Entidad registrada: ${e.name || 'N/D'} (${e.entity_type || 'civic'})`,
        source: 'civic_entities',
      });
    }
    for (const n of relatedNews) {
      facts.push({
        statement: `Nota previa [${n.zone}]: ${n.title} (${siteUrl}/noticias/${n.slug}/)`,
        source: 'cholofino_news',
      });
    }

    const hypotheses = [
      `¿Existe pronunciamiento oficial actualizado de las entidades vinculadas a "${term}"?`,
      contracts.length > 0
        ? '¿Los contratos encontrados registran adendas, retrasos o actas de entrega-recepción?'
        : `¿Existen procesos SERCOP o resoluciones recientes relacionados con "${term}"?`,
      '¿Qué vacíos de información o contradicciones deben contrastarse antes de publicar?',
    ];

    const summary = await draftGroundedInvestigativeSummary(
      term,
      facts.map((f) => f.statement)
    );
    const todayIso = new Date().toISOString();
    const ymd = todayIso.slice(0, 10).replace(/-/g, '');
    const slug = `tg-inv-${slugifyInvestigationTopic(term)}-${ymd}-${randomBytes(2).toString('hex')}`;
    const title = `Investigación: ${term}`.slice(0, 200);

    const insertRes = await fetch(`${env.supabaseUrl}/rest/v1/investigation_dossiers`, {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      body: JSON.stringify({
        slug,
        title,
        autonomy_level: 'C',
        status: 'review_required',
        human_approved: false,
        summary,
        facts_json: facts,
        hypotheses_json: hypotheses,
        timeline_json: [
          {
            date: todayIso.slice(0, 10),
            event: `Expediente abierto vía Telegram (/investigar) sobre "${term}".`,
          },
        ],
        updated_at: todayIso,
      }),
      signal: AbortSignal.timeout(6000),
    });

    if (!insertRes.ok) {
      return {
        ok: false,
        message: `No se pudo crear el expediente en Supabase (HTTP ${insertRes.status}).`,
      };
    }

    const created = (await insertRes.json().catch(() => [])) as Array<{ id?: string }>;
    const dossierId = created?.[0]?.id || '';

    const briefLines = [
      `Expediente Nivel C creado (${dossierId ? dossierId.slice(0, 8) : slug}):`,
      title,
      '',
      summary,
      '',
      `• Contratos SERCOP: ${contracts.length}`,
      `• Entidades cívicas: ${entities.length}`,
      `• Notas previas Cholofino: ${relatedNews.length}`,
      `• Expedientes similares existentes: ${existing.length}`,
      '',
      'Preguntas de verificación:',
      ...hypotheses.map((h) => `- ${h}`),
    ];

    const replyMarkup = dossierId
      ? {
          inline_keyboard: [
            [
              { text: '✅ Aprobar expediente', callback_data: `approve_dossier:${dossierId}` },
              { text: '🗂️ Archivar', callback_data: `archive_dossier:${dossierId}` },
            ],
          ],
        }
      : undefined;

    return { ok: true, message: briefLines.join('\n').slice(0, 3800), replyMarkup };
  } catch (err) {
    const kind = err instanceof Error ? err.name : 'network_error';
    return { ok: false, message: `Error ejecutando /investigar (${kind}).` };
  }
}

const MAX_TELEGRAM_MULTIMODAL_BYTES = 4 * 1024 * 1024; // 4 MB

function detectBufferMimeSimple(
  buf: Buffer
): 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.byteLength >= 4 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) {
    return 'application/pdf';
  }
  if (buf.byteLength >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.byteLength >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    buf.byteLength >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

async function downloadTelegramFileSafe(
  botToken: string,
  fileId: string,
  maxBytes = MAX_TELEGRAM_MULTIMODAL_BYTES
): Promise<
  | { ok: true; buffer: Buffer; filePath: string; sha256: string }
  | { ok: false; error: string }
> {
  try {
    const metaRes = await fetch(
      `https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`,
      { signal: AbortSignal.timeout(6000) }
    );
    if (!metaRes.ok) {
      return { ok: false, error: `No se pudo consultar el archivo en Telegram (HTTP ${metaRes.status}).` };
    }
    const metaJson = (await metaRes.json()) as {
      ok?: boolean;
      result?: { file_path?: string; file_size?: number };
    };
    const filePath = metaJson.result?.file_path?.trim() || '';
    const fileSize = metaJson.result?.file_size ?? 0;
    if (!metaJson.ok || !filePath) {
      return { ok: false, error: 'Telegram no devolvió ruta del archivo.' };
    }
    if (fileSize > maxBytes) {
      return { ok: false, error: `El archivo excede el límite de 4 MB (${fileSize} bytes).` };
    }

    const dlRes = await fetch(
      `https://api.telegram.org/file/bot${botToken}/${filePath.replace(/^\/+/, '')}`,
      { signal: AbortSignal.timeout(10_000) }
    );
    if (!dlRes.ok) {
      return { ok: false, error: `No se pudo descargar el archivo desde Telegram (HTTP ${dlRes.status}).` };
    }
    const arrayBuf = await dlRes.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    if (buffer.byteLength > maxBytes) {
      return { ok: false, error: `El archivo descargado excede 4 MB (${buffer.byteLength} bytes).` };
    }
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    return { ok: true, buffer, filePath, sha256 };
  } catch (err) {
    const kind = err instanceof Error ? err.name : 'network_error';
    return { ok: false, error: `Error descargando archivo de Telegram (${kind}).` };
  }
}

function extractOcrMetaLopdp(rawText: string): {
  sanitizedText: string;
  amountsUsd: string[];
  sercopCodes: string[];
  dates: string[];
  institutionalRucs: string[];
  redactedPersonalIdCount: number;
} {
  let redactedPersonalIdCount = 0;
  const institutionalRucsSet = new Set<string>();

  const sanitizedText = rawText.replace(/\b(\d{10}|\d{13})\b/g, (match) => {
    if (match.length === 13 && (match[2] === '6' || match[2] === '9') && match.endsWith('001')) {
      institutionalRucsSet.add(match);
      return match;
    }
    if (match.length === 10 || match.length === 13) {
      redactedPersonalIdCount += 1;
      return '[ID_REDACTADO_LOPDP]';
    }
    return match;
  });

  const amountsUsd = Array.from(
    new Set(
      (sanitizedText.match(/(?:USD|\$)\s?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})?/gi) || []).map((a) =>
        a.replace(/\s+/g, ' ').trim()
      )
    )
  ).slice(0, 12);

  const sercopCodes = Array.from(
    new Set(
      (
        sanitizedText.match(
          /\b(?:ocds-[a-z0-9-]+|(?:SIE|LICO|LICBS|MCO|MCBS|MCB|CDC|RE|FI|COTO)-[A-Z0-9-]{4,})\b/gi
        ) || []
      ).map((c) => c.toUpperCase())
    )
  ).slice(0, 12);

  const dates = Array.from(
    new Set(sanitizedText.match(/\b(?:\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})\b/g) || [])
  ).slice(0, 10);

  return {
    sanitizedText,
    amountsUsd,
    sercopCodes,
    dates,
    institutionalRucs: Array.from(institutionalRucsSet).slice(0, 8),
    redactedPersonalIdCount,
  };
}

async function callGeminiVisionRaw(
  buffer: Buffer,
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp',
  prompt: string,
  maxOutputTokens = 2048,
  temperature = 0
): Promise<{ ok: true; text: string; model: string } | { ok: false; error: string }> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return { ok: false, error: 'GEMINI_API_KEY no configurada en Vercel.' };

  const configuredPrimary = (process.env.GEMINI_VISION_OCR_MODEL || '').trim();
  const models = Array.from(
    new Set([
      ...(configuredPrimary ? [configuredPrimary] : []),
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
    ])
  );
  const b64 = buffer.toString('base64');

  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(18_000),
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: prompt },
                  { inline_data: { mime_type: mimeType, data: b64 } },
                ],
              },
            ],
            generationConfig: { temperature, maxOutputTokens },
          }),
        }
      );
      if (!res.ok) continue;
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = (json.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || '')
        .join('\n')
        .trim();
      if (text) return { ok: true, text, model };
    } catch {
      // probar siguiente modelo
    }
  }
  return { ok: false, error: 'No se pudo procesar el archivo con Gemini Vision.' };
}

async function runTelegramAdminOcr(
  botToken: string,
  fileId: string,
  institutionHint?: string
): Promise<string> {
  const dl = await downloadTelegramFileSafe(botToken, fileId, MAX_TELEGRAM_MULTIMODAL_BYTES);
  if (!dl.ok) return `OCR detenido: ${dl.error}`;

  const mime = detectBufferMimeSimple(dl.buffer);
  if (!mime) {
    return 'OCR detenido: formato no soportado (envía PDF, JPEG, PNG o WEBP <= 4 MB).';
  }

  const prompt = `Transcribe literalmente el texto visible de este documento oficial${institutionHint ? ` (${institutionHint})` : ''} en Markdown limpio. Conserva tablas, montos, códigos SERCOP, fechas e instituciones exactamente como aparecen. Prohibido resumir, inventar o completar datos ilegibles; usa [ILEGIBLE] si no se lee.`;
  const ocrRes = await callGeminiVisionRaw(dl.buffer, mime, prompt, 2048, 0);
  if (!ocrRes.ok) return `OCR falló: ${ocrRes.error}`;

  const meta = extractOcrMetaLopdp(ocrRes.text);
  const env = getSupabaseEnvSafe();
  let savedStatus = 'No guardado (Supabase no configurado)';
  if (env) {
    try {
      const saveRes = await fetch(
        `${env.supabaseUrl}/rest/v1/documents_registry?on_conflict=sha256`,
        {
          method: 'POST',
          headers: {
            apikey: env.serviceKey,
            Authorization: `Bearer ${env.serviceKey}`,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates,return=minimal',
          },
          body: JSON.stringify([
            {
              sha256: dl.sha256,
              institution: institutionHint || null,
              engine: 'gemini-vision-ocr-offload',
              status: 'ok',
              confidence: meta.sanitizedText.length >= 60 ? 0.85 : 0.6,
              requires_human_review: true,
              extracted_meta: {
                mimeType: mime,
                modelUsed: ocrRes.model,
                amountsUsd: meta.amountsUsd,
                sercopCodes: meta.sercopCodes,
                dates: meta.dates,
                institutionalRucs: meta.institutionalRucs,
                redactedPersonalIdCount: meta.redactedPersonalIdCount,
                excerpt: meta.sanitizedText.slice(0, 500),
              },
              processed_at: new Date().toISOString(),
            },
          ]),
          signal: AbortSignal.timeout(5000),
        }
      );
      savedStatus = saveRes.ok
        ? 'Guardado en documents_registry ✅'
        : `No guardado (HTTP ${saveRes.status})`;
    } catch {
      savedStatus = 'No guardado (error de red con Supabase)';
    }
  }

  return [
    `OCR multimodal completado (${ocrRes.model}, <25 MiB RAM local):`,
    `• SHA-256: ${dl.sha256.slice(0, 12)}… · ${mime}`,
    `• Montos USD: ${meta.amountsUsd.length ? meta.amountsUsd.slice(0, 5).join(', ') : 'ninguno'}`,
    `• Códigos SERCOP/OCID: ${meta.sercopCodes.length ? meta.sercopCodes.slice(0, 5).join(', ') : 'ninguno'}`,
    `• Fechas: ${meta.dates.length ? meta.dates.slice(0, 4).join(', ') : 'ninguna'}`,
    `• Cédulas/IDs redactados (LOPDP): ${meta.redactedPersonalIdCount}`,
    `• Registro: ${savedStatus}`,
    '',
    'Extracto (revisión humana obligatoria):',
    meta.sanitizedText.slice(0, 900),
  ].join('\n');
}

async function runTelegramAdminOsint(botToken: string, fileId: string): Promise<string> {
  const dl = await downloadTelegramFileSafe(botToken, fileId, MAX_TELEGRAM_MULTIMODAL_BYTES);
  if (!dl.ok) return `OSINT detenido: ${dl.error}`;

  const mime = detectBufferMimeSimple(dl.buffer);
  if (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp') {
    return 'OSINT detenido: envía una imagen JPEG, PNG o WEBP (<= 4 MB).';
  }

  const scanText = dl.buffer
    .subarray(0, Math.min(dl.buffer.byteLength, 512 * 1024))
    .toString('latin1');
  const hasC2pa = /\bjumb\b|\bc2pa\b|c2pa\.actions|c2pa\.assertions/i.test(scanText);
  const editHits = [
    ['Adobe Photoshop', /adobe\s*photoshop/i],
    ['GIMP', /\bgimp\b/i],
    ['Canva', /\bcanva\b/i],
    ['Lightroom', /adobe\s*(?:photoshop\s*)?lightroom/i],
    ['Snapseed', /\bsnapseed\b/i],
  ]
    .filter(([, re]) => (re as RegExp).test(scanText))
    .map(([label]) => label as string);
  const aiHits = [
    ['Midjourney', /\bmidjourney\b/i],
    ['DALL-E', /\bdall[- ]?e\b/i],
    ['Stable Diffusion', /stable\s*diffusion/i],
    ['ComfyUI', /\bcomfyui\b/i],
    ['Adobe Firefly', /adobe\s*firefly/i],
    ['c2pa.ai_generated', /c2pa\.ai_generated|trainedalgorithmicmedia/i],
    ['Google Imagen / AI', /\bgoogle\s+imagen\b|\bmade\s+with\s+google\s+ai\b/i],
  ]
    .filter(([, re]) => (re as RegExp).test(scanText))
    .map(([label]) => label as string);

  const hasExif = mime === 'image/jpeg' && scanText.includes('Exif\u0000\u0000');
  const verdict = aiHits.length > 0 ? 'alerta_manipulacion' : editHits.length > 0 ? 'revisar' : 'verificado';

  const visionRes = await callGeminiVisionRaw(
    dl.buffer,
    mime,
    'Actúa como verificador OSINT. En máximo 3 líneas describe únicamente señales visibles: marcas de agua ajenas, sellos de fecha/hora, textos superpuestos o anomalías visuales de IA. No afirmes de forma definitiva si es real o falsa.',
    220,
    0.1
  );

  return [
    `Verificación OSINT (${verdict}):`,
    `• SHA-256: ${dl.sha256.slice(0, 12)}… · ${mime} (${Math.round(dl.buffer.byteLength / 1024)} KB)`,
    `• EXIF presente: ${hasExif ? 'Sí' : 'No (normal en WhatsApp/redes; no prueba manipulación)'}`,
    `• Manifiesto C2PA/JUMBF: ${hasC2pa ? 'Sí' : 'No'}`,
    `• Software edición: ${editHits.length ? editHits.join(', ') : 'ninguno detectado'}`,
    `• Señales IA: ${aiHits.length ? aiHits.join(', ') : 'ninguna en metadatos'}`,
    '',
    visionRes.ok
      ? `Heurística visual (${visionRes.model} — no concluyente):\n${visionRes.text.slice(0, 450)}`
      : 'Heurística visual omitida (Gemini Vision no disponible).',
    '',
    'Búsqueda inversa manual ($0): https://lens.google.com/ · https://tineye.com/ · https://www.suncalc.org/#/-2.9001,-79.0059,13/',
  ].join('\n');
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
    const dossierMatch = data.match(/^(approve_dossier|archive_dossier|retract_dossier):([a-f0-9-]{6,36})$/i);
    const match = data.match(/^(approve|reject):([a-z0-9-]+)$/i);
    let ackText = 'Acción registrada.';
    if (!isAdmin) {
      ackText = 'Solo el administrador autorizado puede revisar notas, expedientes o denuncias.';
    } else if (dossierMatch) {
      const action = dossierMatch[1].toLowerCase();
      const decision =
        action === 'approve_dossier'
          ? 'ready'
          : action === 'retract_dossier'
            ? 'retracted'
            : 'archived';
      const modRes = await moderateInvestigationDossierInSupabase(dossierMatch[2], decision);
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

  const attachedFileId =
    msg.document?.file_id ||
    (Array.isArray(msg.photo) && msg.photo.length > 0
      ? msg.photo[msg.photo.length - 1]?.file_id
      : undefined);
  const isPdfDocument = Boolean(
    msg.document?.file_id &&
      (msg.document.file_name || '').toLowerCase().endsWith('.pdf')
  );
  const cmdOcrMatch = text.match(/^\/(?:ocr|documento)(?:\s+([\s\S]+))?$/i);
  const cmdOsintMatch = /^\/(?:osint|verificar)\b/i.test(text);
  const cmdInvestigar = text.match(/^\/investigar\s+([\s\S]+)$/i);
  const cmdContratos = text.match(/^\/contratos\s+([\s\S]+)$/i);
  const cmdEstado = /^\/(?:estado|agentes)\b/i.test(text);
  const cmdComandos = /^\/(?:comandos|ayuda)\b/i.test(text);
  const cmdDossierRetract = text.match(/^\/retirar_expediente\s+([a-z0-9-]{4,120})(?:\s+([\s\S]+))?$/i);
  const cmdDossierMod = text.match(/^\/(aprobar_expediente|archivar_expediente)\s+([a-f0-9-]{6,36})/i);
  const cmdDossierList = /^\/(?:expedientes|pendientes)\b/i.test(text);
  const cmdMod = text.match(/^\/(aprobar|rechazar)\s+([a-f0-9-]{6,36})/i);
  const cmdAlert = text.match(/^\/(?:alerta|p0)\s+([\s\S]+)$/i);
  if ((cmdOcrMatch || (isPdfDocument && !text)) && isAdminPrivate) {
    reply = attachedFileId
      ? await runTelegramAdminOcr(botToken, attachedFileId, cmdOcrMatch?.[1]?.trim())
      : 'Adjunta un PDF o foto oficial (<= 4 MB) junto con /ocr [institución].';
  } else if (cmdOsintMatch && isAdminPrivate) {
    reply = attachedFileId
      ? await runTelegramAdminOsint(botToken, attachedFileId)
      : 'Adjunta una imagen JPEG, PNG o WEBP (<= 4 MB) junto con /osint.';
  } else if (cmdInvestigar && isAdminPrivate) {
    const invRes = await investigateTopicAndCreateDossier(cmdInvestigar[1], siteUrl);
    reply = invRes.message;
    replyMarkup = invRes.replyMarkup;
  } else if (cmdContratos && isAdminPrivate) {
    reply = await queryContractsInSupabase(cmdContratos[1]);
  } else if (cmdEstado && isAdminPrivate) {
    reply = await getLiveNewsroomStatusFromSupabase();
  } else if (cmdComandos && isAdminPrivate) {
    reply = [
      'Comandos de redacción (solo admin):',
      '/ocr [entidad] (con PDF/foto) — OCR multimodal destilado, redacción LOPDP y guardado en documents_registry',
      '/osint (con foto) — metadatos forenses, señales IA/C2PA y heurística visual',
      '/investigar <tema> — cruza SERCOP, entidades y notas previas y crea expediente Nivel C',
      '/contratos <consulta> — busca contratos públicos en Supabase',
      '/estado — conteos en vivo, 7 roles y última telemetría',
      '/expedientes — lista expedientes pendientes con botones de 1 toque',
      '/aprobar_expediente <id> | /archivar_expediente <id>',
      '/retirar_expediente <id|slug> [motivo] — retira de inmediato un expediente aprobado por IA supervisora',
      '/alerta <texto> — envía tip editorial urgente al worker',
      '/aprobar <id> | /rechazar <id> — modera denuncias ciudadanas',
    ].join('\n');
  } else if (cmdDossierRetract && isAdminPrivate) {
    const modRes = await moderateInvestigationDossierInSupabase(
      cmdDossierRetract[1],
      'retracted',
      cmdDossierRetract[2]?.trim()
    );
    reply = modRes.message;
  } else if (cmdDossierMod && isAdminPrivate) {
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
