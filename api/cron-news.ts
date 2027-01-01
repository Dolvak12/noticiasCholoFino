import { timingSafeEqual } from 'node:crypto';

export interface PublishedIndexLike {
  publishedAt?: string;
  slug?: string;
}

export interface PublicationPolicyInput {
  title: string;
  summary?: string;
  indexEntries: PublishedIndexLike[];
  maxDailyArticles?: number;
  allowAutoCrimePublish?: boolean;
  forceDailyLimit?: boolean;
  now?: Date;
}

export interface PublicationPolicyResult {
  allowed: boolean;
  reason?: 'crime_review_required' | 'daily_limit_reached';
  publishedToday: number;
  maxDaily: number;
}

/**
 * Keep identical to packages/shared/src/editorialPolicy.ts (verified by parity test)
 * while keeping Vercel serverless functions free of cross-workspace ESM imports.
 */
export const CRIME_OR_POLICE_SENSITIVE_RE =
  /(aprehend|prision preventiva|sentenci|\brobo[s]?\b|\brobaron\b|asalt|femicid|violac|\barma[sd]?\b|\barmad[oa]s?\b|atropell|homicid|asesin|sicariat|fallec|muert|\bmueren?\b|\bmuri(?:o|eron)\b|cadaver|detenid|captur|allanamiento|secuestr|extorsion|narcotraf|herid|victima|choque fatal|siniestro|balacera|crimen|delito|policia detiene|fiscalia investiga)/i;

function normalizeEditorialText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isCrimeOrPoliceNews(title: string, summary = ''): boolean {
  const combined = normalizeEditorialText(`${title} ${summary}`);
  return CRIME_OR_POLICE_SENSITIVE_RE.test(combined);
}

function getEcuadorDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil',
  }).format(date);
}

function countPublishedTodayInIndex(
  entries: PublishedIndexLike[],
  now: Date = new Date()
): number {
  const todayEc = getEcuadorDateKey(now);
  let count = 0;

  for (const entry of entries) {
    if (!entry) continue;
    const rawDate = entry.publishedAt?.trim();
    if (rawDate) {
      const parsed = new Date(rawDate);
      if (!Number.isNaN(parsed.getTime())) {
        if (getEcuadorDateKey(parsed) === todayEc) {
          count += 1;
        }
        continue;
      }
    }
    if (entry.slug?.startsWith(`${todayEc}-`)) {
      count += 1;
    }
  }

  return count;
}

export function evaluatePublicationPolicy(
  input: PublicationPolicyInput
): PublicationPolicyResult {
  const rawMax = input.maxDailyArticles;
  const maxDaily = rawMax === 0 ? 0 : Math.max(1, Number(rawMax ?? 14) || 14);
  const publishedToday = countPublishedTodayInIndex(input.indexEntries, input.now);

  if (!input.forceDailyLimit && maxDaily > 0 && publishedToday >= maxDaily) {
    return {
      allowed: false,
      reason: 'daily_limit_reached',
      publishedToday,
      maxDaily,
    };
  }

  if (!input.allowAutoCrimePublish && isCrimeOrPoliceNews(input.title, input.summary || '')) {
    return {
      allowed: false,
      reason: 'crime_review_required',
      publishedToday,
      maxDaily,
    };
  }

  return {
    allowed: true,
    publishedToday,
    maxDaily,
  };
}

interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
}

function safeCompareSecret(actual: string, expected: string): boolean {
  const a = Buffer.from(actual, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function isAuthorizedCronRequest(req: ApiRequest, cronSecret: string): boolean {
  const authHeader = String(req.headers.authorization || '').trim();
  const customSecret = String(req.headers['x-cholofino-secret'] || '').trim();
  return (
    safeCompareSecret(authHeader, `Bearer ${cronSecret}`) ||
    safeCompareSecret(customSecret, cronSecret)
  );
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (body: unknown) => void;
}

function cleanHtmlText(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#8220;|&#8221;/g, '"')
    .replace(/&#8211;|&#8212;/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugify(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 75);
}

function yamlScalar(v: string): string {
  return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ')}"`;
}

const ECUADOR_GEO_REGEX =
  /\b(cuenca|azuay|ecuador|ecuatorian[oa]s?|quito|guayaquil|loja|canar|morona|el oro|manabi|guayas|pichincha|tungurahua|ambato|machala|manta|portoviejo|riobamba|ibarra|esmeraldas|galapagos|austro|tomebamba|etapa|emov|centrosur|sri|iess|cne|cpccs|ecu\s?911|asamblea nacional|presidencia|arcsa|bde|tranvia|deportivo cuenca|ligapro|gualaceo|paute|giron|banos|ricaurte|sayausi|totoracocha|cuencan[oa]s?)\b/i;

const CUENCA_AZUAY_REGEX =
  /\b(cuenca|cuencan[oa]s?|azuay|azuay[oa]s?|gualaceo|paute|sigsig|giron|santa isabel|ponce enriquez|chordeleg|nabon|ona|san fernando|pucara|guachapala|el pan|sevilla de oro|banos|ricaurte|sayausi|totoracocha|yanuncay|monay|challuabamba|el valle|san joaquin|tarqui|cumbe|nulti|paccha|llacao|sinincay|sidcay|turi|parque calderon|cajas|molleturo|austro|tomebamba|etapa|emov|centrosur|tranvia|deportivo cuenca|ucuenca|prefectura del azuay|alcaldia de cuenca)\b/gi;

const HIGH_IMPACT_EC_REGEX =
  /\b(corte[s]? de luz|apagon|cenace|mazar|paute|sri|iva\b|impuesto|iess|salario basico|sueldo basico|presupuesto general|reforma tributaria|reforma laboral|ministerio de finanzas|ministerio de trabajo|ministerio de educacion|ministerio de gobierno|aranceles|exportaciones|ano lectivo|becas nacionales|inamhi|alerta meteorologica|decreto ejecutivo|estado de excepcion|asamblea nacional|presidencia de la republica|daniel noboa|elecciones|seleccion de ecuador|ligapro|combustibles|gasolina|subsidio|alerta sanitaria)\b/i;

const OTHER_CITY_LOCAL_REGEX =
  /\b(en quito|a quito|distrito metropolitano de quito|municipio de quito|alcaldia de quito|metro de quito|fiestas de quito|desfile de la confraternidad|parque la carolina|avenida amazonas|en guayaquil|a guayaquil|municipio de guayaquil|alcaldia de guayaquil|metrovia|malecon 2000|en manabi|a manabi|manabi|prefectura de manabi|municipio de manta|en manta|municipio de portoviejo|en portoviejo|chone|jipijapa|montecristi|pedernales|bahia de caraquez|santa elena|salinas|otavalo|latacunga|tulcan|macas|tena|puyo|en ambato|en machala|en santo domingo|en esmeraldas|en ibarra|en riobamba|balzar|colimes|palestina|daule|milagro|babahoyo|quevedo|salitre|yaguachi|duran|samborondon|guayas)\b/i;

/** Copia corta de `packages/shared/src/editorial/alcance.ts`: api/ no importa de otros paquetes. */
const AUSTRO_CLARO_REGEX =
  /\b(cuenca|cuencan[oa]s?|azuay[oa]?s?|austro|canar|azogues|biblian|la troncal|suscal|gualaceo|paute|sigsig|chordeleg|nabon|santa isabel|ponce enriquez|molleturo|sayausi|totoracocha|yanuncay|tomebamba|emov|emac|centrosur|tranvia)\b/i;
const FUERA_DEL_AUSTRO_REGEX =
  /\b(quito|pichincha|guayaquil|guayas|duran|samborondon|esmeraldas|atacames|manabi|manta|portoviejo|santa elena|los rios|babahoyo|quevedo|el oro|machala|huaquillas|loja|zamora chinchipe|morona santiago|macas|pastaza|napo|orellana|sucumbios|tungurahua|ambato|chimborazo|riobamba|guaranda|cotopaxi|latacunga|imbabura|ibarra|otavalo|carchi|tulcan|santo domingo de los|galapagos|colombia|peru|mexico|argentina|chile|espana|venezuela)\b/i;
const AFECTA_AL_PAIS_REGEX =
  /\b(sri|iva|impuestos?|iess|decim[oa]s?|salario basico|jubilad[oa]s?|gasolina|diesel|combustibles?|subsidios?|apagones|cortes? de luz|cenace|estado de excepcion|toque de queda|emergencia nacional|ley|reformas?|elecciones|consulta popular|ano lectivo|feriados?|inamhi|el nino|alerta sanitaria)\b/i;

const HYDROGRAPHIC_BASIN_REGEX =
  /\b(?:la\s+)?cuenca\s+(?:del\s+(?:guayas|daule|babahoyo|jubones|esmeraldas|amazonas|napo|pastaza|mira|santiago|chone|portoviejo|cayambe|vinces|macul|pula)|hidrografica|alta|media|baja|fluvial)\b/gi;

const BOILERPLATE_CRON_REGEX =
  /\b(donativos oficiales|donativos y protocolares|registro de activos de informacion|matriz lotaip|lotaip|rendicion de cuentas formulario|resolucion administrativa nro|actas de sesion ordinaria|infima cuantia|vertiv|centros? de datos|huella de calidad|reposteria|publirreportaje|publinota|etafashion|de prati|sorteo promocional|premio empresarial)\b/i;

function normalizeMatch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function stripHydrographicCuenca(norm: string): string {
  return norm.replace(HYDROGRAPHIC_BASIN_REGEX, ' zona_fluvial ');
}

function isEcuadorRelevant(text: string): boolean {
  return ECUADOR_GEO_REGEX.test(normalizeMatch(text));
}

function scoreLocalRelevance(title: string, body: string, defaultZone: string): number {
  const norm = stripHydrographicCuenca(normalizeMatch(`${title} ${body.slice(0, 800)}`));
  const matches = norm.match(CUENCA_AZUAY_REGEX);
  let score = matches ? new Set(matches.map((m) => m.toLowerCase())).size * 2 : 0;
  if (defaultZone === 'Cuenca' || defaultZone === 'Azuay' || defaultZone === 'Cañar') score += 2;
  return score;
}

export function isCronCandidateAllowed(title: string, body: string, defaultZone: string, link = ''): boolean {
  const combined = `${title} ${body.slice(0, 800)}`;
  const norm = normalizeMatch(combined);
  if (BOILERPLATE_CRON_REGEX.test(norm)) return false;
  const normForLocal = stripHydrographicCuenca(norm);
  const explicitLocalMatches = normForLocal.match(CUENCA_AZUAY_REGEX);
  const explicitLocalHits = explicitLocalMatches ? explicitLocalMatches.length : 0;
  if (OTHER_CITY_LOCAL_REGEX.test(norm) && explicitLocalHits === 0) return false;
  // Cuenca y el Austro primero (decisión del dueño, 25 dic 2026): si el titular es de otra provincia o país, no entra.
  const titulo = normalizeMatch(title);
  const tituloLocal = AUSTRO_CLARO_REGEX.test(stripHydrographicCuenca(titulo));
  if (!tituloLocal && FUERA_DEL_AUSTRO_REGEX.test(titulo)) return false;
  // La sección internacional de un medio de aquí sigue siendo internacional.
  if (!tituloLocal && /\/(?:mundo|internacional(?:es)?)(?:-[\w-]+)?\//i.test(link)) return false;
  if (tituloLocal || AUSTRO_CLARO_REGEX.test(normForLocal)) return true;
  // Que la publique un medio de Cuenca no prueba que sea de aquí: el 28 dic 2026 salió un bombardeo en La Habana.
  if (!isEcuadorRelevant(combined)) return false;
  if (/^(Cuenca|Azuay|Cañar)$/.test(defaultZone) && !/\b(ecuador|nacional|pais)\b/i.test(titulo)) return true;
  // De lo nacional, solo lo que le cambia algo a cualquiera.
  // Tiene que nombrar al Ecuador: "elecciones" o "Fiscalía" existen en todas partes (Oaxaca, 26 dic 2026).
  return AFECTA_AL_PAIS_REGEX.test(titulo) && HIGH_IMPACT_EC_REGEX.test(norm) && /\b(ecuador|ecuatorian[oa]s?|inamhi|cenace|iess|noboa)\b/i.test(norm);
}

function buildCronAiCoverPrompt(title: string, cat: string, zone: string): string {
  const norm = `${title} ${cat}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  let scene = `Contemporary civic and urban architecture in ${zone || 'Cuenca'}, Ecuador under clear Andean daylight`;
  if (/eleccion|electoral|voto|cne|contrapeso|politica|asamblea|gobierno/.test(norm)) {
    scene = 'Symbolic editorial press illustration of a clean ballot box with folded paper ballots beside an abstract regional map of Ecuador on a wooden civic desk, warm daylight';
  } else if (/via|carretera|derrumbe|deslizamiento|molleturo|puente|lluvia/.test(norm)) {
    scene = 'Andean mountain highway winding through misty green valleys in southern Ecuador';
  } else if (/agua|etapa|reservorio|energia|paute|centrosur/.test(norm)) {
    scene = 'Clean Andean mountain river and hydroelectric reservoir engineering in Ecuador';
  } else if (/hospital|salud|iess|medicina|neumonia|vacuna/.test(norm)) {
    scene = 'Modern public hospital courtyard and clean architectural facade in the Ecuadorian Andes';
  } else if (/futbol|estadio|deportivo|deportes|liga/.test(norm)) {
    scene = 'Sunlit municipal football stadium surrounded by Andean mountains';
  }

  return `${scene}. Editorial press illustration, documentary atmosphere, wide 16:9 composition, strictly no text, no letters, no numbers, no logos, no watermarks, no recognizable political faces.`;
}

async function generateUniqueCronCover(
  githubRepo: string,
  githubToken: string,
  slug: string,
  title: string,
  cat: string,
  zone: string
): Promise<{ webCover: string; fbCard: string; hasUniqueCover: boolean; creditLabel: string }> {
  const fallbackPair = {
    webCover: `/images/fallbacks/${cat}.webp`,
    fbCard: `/images/fallbacks/${cat}.jpg`,
    hasUniqueCover: false,
    creditLabel: 'Gráfica institucional Cholofino',
  };

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const cfToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!accountId || !cfToken) {
    return fallbackPair;
  }

  try {
    const prompt = buildCronAiCoverPrompt(title, cat, zone);
    const aiRes = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
        accountId
      )}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfToken}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({ prompt }),
      }
    );
    if (!aiRes.ok) return fallbackPair;

    const aiJson = (await aiRes.json()) as { result?: { image?: string } };
    const b64 = aiJson.result?.image;
    if (!b64) return fallbackPair;

    const imgBuf = Buffer.from(b64, 'base64');
    if (imgBuf.byteLength < 10000) return fallbackPair;

    const isJpeg = imgBuf[0] === 0xff && imgBuf[1] === 0xd8;
    const isPng = imgBuf[0] === 0x89 && imgBuf[1] === 0x50;
    const ext = isJpeg ? 'jpg' : isPng ? 'png' : 'webp';
    const relPath = `/images/news/${slug}-cover.${ext}`;
    const repoPath = `apps/web/public${relPath}`;

    const putRes = await fetch(
      `https://api.github.com/repos/${githubRepo}/contents/${repoPath}`,
      {
        method: 'PUT',
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: `Bearer ${githubToken}`,
          'User-Agent': 'CholofinoCron/8.4',
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: `chore(cron): portada unica ${slug}`,
          content: imgBuf.toString('base64'),
          branch: 'main',
        }),
      }
    );

    if (!putRes.ok) return fallbackPair;
    return {
      webCover: relPath,
      fbCard: relPath,
      hasUniqueCover: true,
      creditLabel: 'Ilustración editorial IA (referencial)',
    };
  } catch {
    return fallbackPair;
  }
}

const diaEnEcuador = (iso: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date(iso));

function clampPublishedIso(rawDate?: string): string {
  // Sin fecha no se sabe si es de hoy: se deja vieja para que no pase.
  if (!rawDate) return new Date(0).toISOString();
  const normalized =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(rawDate.trim())
      ? `${rawDate.trim()}Z`
      : rawDate.trim();
  const ms = new Date(normalized).getTime();
  if (Number.isNaN(ms)) return new Date(0).toISOString();
  return new Date(Math.min(ms, Date.now())).toISOString();
}

function stripCdata(raw: string): string {
  return raw.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, '$1').trim();
}

function extractXmlTag(block: string, tag: string): string {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return match?.[1] ? stripCdata(match[1]) : '';
}

async function fetchWpPosts(url: string, sourceName: string, defaultZone: string) {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(7000),
      headers: {
        'User-Agent': 'CholofinoNewsBot/8.0 (+https://cholofino.com/sobre)',
      },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as Array<{
      date?: string;
      date_gmt?: string;
      link?: string;
      title?: { rendered?: string };
      excerpt?: { rendered?: string };
      content?: { rendered?: string };
    }>;
    return data.map((p) => ({
      sourceName,
      defaultZone,
      title: cleanHtmlText(p.title?.rendered || ''),
      link: (p.link || '').trim(),
      publishedAt: clampPublishedIso(p.date_gmt || p.date),
      body: cleanHtmlText(p.content?.rendered || p.excerpt?.rendered || '').slice(0, 4000),
    }));
  } catch {
    return [];
  }
}

async function fetchRssPosts(url: string, sourceName: string, defaultZone: string) {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(7000),
      headers: {
        'User-Agent': 'CholofinoNewsBot/8.3 (+https://cholofino.com/sobre)',
        Accept: 'application/rss+xml, application/xml, text/xml;q=0.9',
      },
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
    return items.slice(0, 4).map((item) => {
      const encodedBody = extractXmlTag(item, 'content:encoded');
      const desc = extractXmlTag(item, 'description');
      return {
        sourceName,
        defaultZone,
        title: cleanHtmlText(extractXmlTag(item, 'title')),
        link: cleanHtmlText(extractXmlTag(item, 'link')),
        publishedAt: clampPublishedIso(extractXmlTag(item, 'pubDate')),
        body: cleanHtmlText(encodedBody || desc).slice(0, 4000),
      };
    });
  } catch {
    return [];
  }
}

async function callQwenFallback(prompt: string): Promise<string | null> {
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  const groqKey = process.env.GROQ_API_KEY?.trim();
  const endpoint = openRouterKey
    ? 'https://openrouter.ai/api/v1/chat/completions'
    : groqKey
    ? 'https://api.groq.com/openai/v1/chat/completions'
    : '';
  const apiKey = openRouterKey || groqKey || '';
  const model = openRouterKey
    ? process.env.OPENROUTER_MODEL || 'qwen/qwen3.5-27b'
    : process.env.GROQ_MODEL || 'qwen/qwen3-32b';

  if (!endpoint || !apiKey) return null;
  const res = await fetch(endpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(25000),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.25,
      response_format: { type: 'json_object' },
    }),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return json.choices?.[0]?.message?.content || null;
}

async function callGeminiWithRetry(apiKey: string, model: string, prompt: string) {
  const candidates = Array.from(
    new Set([model, 'gemini-2.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-2.5-flash'])
  );
  let lastStatus = 0;

  for (const m of candidates) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      m
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    for (let i = 0; i < 2; i++) {
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: AbortSignal.timeout(25000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.25, responseMimeType: 'application/json' },
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        return json.candidates?.[0]?.content?.parts?.[0]?.text || '';
      }
      lastStatus = res.status;
      if (![429, 500, 502, 503, 504].includes(res.status)) break;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }

  const qwenJson = await callQwenFallback(prompt);
  if (qwenJson) return qwenJson;

  throw new Error(`Gemini HTTP ${lastStatus}`);
}

async function recordPublishFailure(
  githubRepo: string,
  githubToken: string,
  stage: string,
  errorMessage: string
): Promise<void> {
  const entry = {
    timestamp: new Date().toISOString(),
    stage,
    error: errorMessage.slice(0, 400),
  };

  try {
    const fileUrl = `https://api.github.com/repos/${githubRepo}/contents/data/publish-failures.json`;
    const headers = {
      Authorization: `Bearer ${githubToken}`,
      'User-Agent': 'CholofinoCron/8.3',
      Accept: 'application/vnd.github+json',
    };

    let history: Array<{ timestamp: string; stage: string; error: string }> = [];
    let sha: string | undefined;

    const getRes = await fetch(fileUrl, { headers, signal: AbortSignal.timeout(5000) });
    if (getRes.ok) {
      const existing = (await getRes.json()) as { sha?: string; content?: string };
      sha = existing.sha;
      if (existing.content) {
        try {
          const decoded = Buffer.from(existing.content, 'base64').toString('utf-8');
          const parsed = JSON.parse(decoded);
          if (Array.isArray(parsed)) history = parsed;
        } catch {
          history = [];
        }
      }
    }

    const updated = [...history, entry].slice(-30);
    await fetch(fileUrl, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(6000),
      body: JSON.stringify({
        message: `chore(monitor): registrar fallo en ${stage}`,
        content: Buffer.from(JSON.stringify(updated, null, 2), 'utf-8').toString('base64'),
        ...(sha ? { sha } : {}),
        branch: 'main',
      }),
    });
  } catch {
    // Best-effort log; nunca ocultar el error original
  }

  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim();
  if (botToken && chatId) {
    try {
      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        signal: AbortSignal.timeout(5000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: `[Cholofino Cron Fallo]\nEtapa: ${stage}\nError: ${entry.error}`,
          disable_web_page_preview: true,
        }),
      });
    } catch {
      // Ignorar fallo secundario en alerta Telegram
    }
  }
}

async function tryPublishCronToFacebook(input: {
  siteUrl: string;
  slug: string;
  title: string;
  summary: string;
  fbCard: string;
}): Promise<{ published: boolean; postId?: string }> {
  const pageId = (process.env.FB_PAGE_ID || '1540779625777323').trim();
  const pageToken = process.env.FB_PAGE_TOKEN?.trim();
  const graphVersion = (process.env.FB_GRAPH_VERSION || 'v24.0').trim();
  if (!pageId || !pageToken) {
    return { published: false };
  }

  const base = input.siteUrl.replace(/\/$/, '');
  const imageUrl = input.fbCard.startsWith('http') ? input.fbCard : `${base}${input.fbCard}`;
  const articleUrl = `${base}/noticias/${input.slug}/`;

  try {
    const photoForm = new URLSearchParams();
    photoForm.set('url', imageUrl);
    photoForm.set('caption', `${input.title.trim()}\n\n${input.summary.trim()}\n\n#Cuenca #Azuay #CholofinoNoticias`);
    photoForm.set('access_token', pageToken);

    const photoRes = await fetch(
      `https://graph.facebook.com/${encodeURIComponent(graphVersion)}/${encodeURIComponent(pageId)}/photos`,
      { method: 'POST', signal: AbortSignal.timeout(10000), body: photoForm }
    );
    if (!photoRes.ok) {
      return { published: false };
    }

    const photoJson = (await photoRes.json()) as { id?: string; post_id?: string };
    const targetPostId = photoJson.post_id || photoJson.id;
    if (!targetPostId) {
      return { published: false };
    }

    try {
      const commentForm = new URLSearchParams();
      commentForm.set('message', `Lee el reporte completo y detalles en:\n${articleUrl}`);
      commentForm.set('access_token', pageToken);
      await fetch(
        `https://graph.facebook.com/${encodeURIComponent(graphVersion)}/${encodeURIComponent(targetPostId)}/comments`,
        { method: 'POST', signal: AbortSignal.timeout(8000), body: commentForm }
      );
    } catch {
      // No bloquear éxito del post si falla el comentario secundario
    }

    return { published: true, postId: targetPostId };
  } catch {
    return { published: false };
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) {
    return res.status(503).json({ ok: false, error: 'CRON_SECRET not configured' });
  }
  if (!isAuthorizedCronRequest(req, cronSecret)) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }
  const forcePublish = String(req.headers['x-force-publish'] || '') === '1';
  const minIntervalMin = Number.parseInt(
    process.env.MIN_PUBLISH_INTERVAL_MINUTES || '330',
    10
  );

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const githubToken = process.env.GITHUB_TOKEN?.trim();
  const githubRepo = (process.env.GITHUB_REPO || 'Dolvak12/noticiasCholoFino').trim();
  const geminiModel = (process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite').trim();

  const missingEnv: string[] = [];
  if (!geminiKey) missingEnv.push('GEMINI_API_KEY');
  if (!githubToken) missingEnv.push('GITHUB_TOKEN');
  if (missingEnv.length > 0) {
    return res.status(200).json({
      ok: false,
      ready: false,
      missingEnv,
      message: 'Configura GEMINI_API_KEY y GITHUB_TOKEN en Vercel Environment Variables para publicar 24/7 sin PC.',
    });
  }

  try {
    if (!forcePublish && minIntervalMin > 0) {
      try {
        const commitsRes = await fetch(
          `https://api.github.com/repos/${githubRepo}/commits?sha=main&per_page=8`,
          {
            signal: AbortSignal.timeout(4500),
            headers: {
              Authorization: `Bearer ${githubToken}`,
              'User-Agent': 'CholofinoCron/8.4',
              Accept: 'application/vnd.github+json',
            },
          }
        );
        if (commitsRes.ok) {
          const commits = (await commitsRes.json()) as Array<{
            commit?: { message?: string; author?: { date?: string }; committer?: { date?: string } };
          }>;
          const latestNewsCommit = commits.find((c) =>
            /^chore\((worker-l1|gitlab-ci-l2|github-actions-l2|cron|news)\):\s*(publicacion|publicar)/i.test(
              c.commit?.message || ''
            )
          );
          const commitIso =
            latestNewsCommit?.commit?.committer?.date || latestNewsCommit?.commit?.author?.date;
          if (commitIso) {
            const ageMin = (Date.now() - new Date(commitIso).getTime()) / 60000;
            if (ageMin >= 0 && ageMin < minIntervalMin) {
              return res.status(200).json({
                ok: true,
                published: false,
                skipped: true,
                reason: 'recent-worker-or-cron-commit-exists',
                minutesSinceLast: Number(ageMin.toFixed(1)),
              });
            }
          }
        }
      } catch {
        // Continuar al chequeo RSS previo
      }

      try {
        const siteUrl = (process.env.SITE_URL || 'https://cholofino.com').replace(/\/$/, '');
        const rssCheck = await fetch(`${siteUrl}/rss.xml`, { signal: AbortSignal.timeout(4500) });
        if (rssCheck.ok) {
          const xml = await rssCheck.text();
          const m = xml.match(/<item>[\s\S]*?<pubDate>([^<]+)<\/pubDate>/);
          if (m?.[1]) {
            const ageMin = (Date.now() - new Date(m[1]).getTime()) / 60000;
            if (ageMin >= 0 && ageMin < minIntervalMin) {
              return res.status(200).json({
                ok: true,
                published: false,
                skipped: true,
                reason: 'recent-publish-exists',
                minutesSinceLast: Number(ageMin.toFixed(1)),
              });
            }
          }
        }
      } catch {
        // Si falla el chequeo RSS previo, continúa con publicación
      }
    }

    const [
      vozPosts,
      mercurioPosts,
      codigoPosts,
      nuevoTiempoPosts,
      bingCuencaPosts,
      unsionPosts,
      presidenciaPosts,
      elUniversoPosts,
      comercioPosts,
      studioFutbolPosts,
      existingFilesRes,
      publishedIndexRes,
    ] = await Promise.all([
      fetchWpPosts(
        'https://www.lavozdeltomebamba.com/wp-json/wp/v2/posts?per_page=4&_fields=id,date_gmt,link,title,excerpt,content',
        'Radio La Voz del Tomebamba',
        'Cuenca'
      ),
      fetchWpPosts(
        'https://elmercurio.com.ec/wp-json/wp/v2/posts?per_page=4&_fields=id,date_gmt,link,title,excerpt,content',
        'Diario El Mercurio (Cuenca)',
        'Cuenca'
      ),
      fetchWpPosts(
        'https://www.codigocuenca.com/wp-json/wp/v2/posts?per_page=4&_fields=id,date_gmt,link,title,excerpt,content',
        'Código Cuenca',
        'Cuenca'
      ),
      fetchRssPosts('https://www.elnuevotiempo.com/feed/', 'Diario El Nuevo Tiempo (Cuenca)', 'Cuenca'),
      fetchRssPosts(
        'https://www.bing.com/news/search?q=Cuenca+Azuay+Ecuador&format=rss&mkt=es-XL',
        'Medios de Cuenca y Azuay',
        'Cuenca'
      ),
      fetchRssPosts('https://unsion.tv/feed/', 'Unsión TV Cuenca', 'Cuenca'),
      fetchRssPosts(
        'https://www.presidencia.gob.ec/feed/',
        'Presidencia de la República del Ecuador',
        'Ecuador'
      ),
      fetchRssPosts(
        'https://www.eluniverso.com/arc/outboundfeeds/rss/?outputType=xml',
        'Diario El Universo',
        'Ecuador'
      ),
      fetchRssPosts('https://www.elcomercio.com/feed/', 'Diario El Comercio', 'Quito'),
      fetchRssPosts('https://studiofutbol.com.ec/feed/', 'StudioFútbol Ecuador', 'Ecuador'),
      fetch(`https://api.github.com/repos/${githubRepo}/contents/apps/web/src/content/news`, {
        headers: {
          Authorization: `Bearer ${githubToken}`,
          'User-Agent': 'CholofinoCron/8.0',
          Accept: 'application/vnd.github+json',
        },
      }),
      fetch(`https://api.github.com/repos/${githubRepo}/contents/data/published-index.json`, {
        headers: {
          Authorization: `Bearer ${githubToken}`,
          'User-Agent': 'CholofinoCron/8.0',
          Accept: 'application/vnd.github+json',
        },
      }),
    ]);

    const existingNames = new Set<string>();
    if (existingFilesRes.ok) {
      const files = (await existingFilesRes.json()) as Array<{ name?: string }>;
      for (const f of files) {
        if (f.name) existingNames.add(f.name.toLowerCase());
      }
    }

    let indexEntries: PublishedIndexLike[] = [];
    if (publishedIndexRes.ok) {
      try {
        const idxPayload = (await publishedIndexRes.json()) as { content?: string };
        if (idxPayload.content) {
          const decoded = JSON.parse(Buffer.from(idxPayload.content, 'base64').toString('utf8'));
          if (Array.isArray(decoded)) indexEntries = decoded as PublishedIndexLike[];
        }
      } catch {
        indexEntries = [];
      }
    }

    const maxDailyArticles = Math.max(
      1,
      Number.parseInt(process.env.MAX_DAILY_ARTICLES || '14', 10)
    );
    const allowAutoCrime = process.env.ALLOW_AUTO_CRIME_PUBLISH === 'true';
    const forceDaily = process.env.FORCE_DAILY_LIMIT === 'true';

    const dailyPreCheck = evaluatePublicationPolicy({
      title: 'Cron diario Cholofino',
      indexEntries,
      maxDailyArticles,
      allowAutoCrimePublish: true,
      forceDailyLimit: forceDaily,
    });
    if (!dailyPreCheck.allowed) {
      return res.status(200).json({
        ok: true,
        published: false,
        reason: dailyPreCheck.reason,
        publishedToday: dailyPreCheck.publishedToday,
        maxDaily: dailyPreCheck.maxDaily,
      });
    }

    const candidates = [
      ...vozPosts,
      ...mercurioPosts,
      ...codigoPosts,
      ...nuevoTiempoPosts,
      ...bingCuencaPosts,
      ...unsionPosts,
      ...presidenciaPosts,
      ...elUniversoPosts,
      ...comercioPosts,
      ...studioFutbolPosts,
    ]
      .filter(
        (p) =>
          p.title.length >= 18 &&
          p.link.startsWith('http') &&
          p.body.length >= 160 &&
          // Solo lo del día (decisión del dueño, 25 dic 2026).
          diaEnEcuador(p.publishedAt) === diaEnEcuador(new Date().toISOString()) &&
          isCronCandidateAllowed(p.title, p.body, p.defaultZone, p.link) &&
          (allowAutoCrime || !isCrimeOrPoliceNews(p.title, p.body))
      )
      .sort((a, b) => {
        const aLocal = scoreLocalRelevance(a.title, a.body, a.defaultZone) >= 2 ? 1 : 0;
        const bLocal = scoreLocalRelevance(b.title, b.body, b.defaultZone) >= 2 ? 1 : 0;
        if (aLocal !== bLocal) return bLocal - aLocal;
        return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
      });

    const chosen = candidates.find((c) => {
      const datePrefix = diaEnEcuador(c.publishedAt);
      const tokenPart = slugify(c.title).split('-').slice(0, 4).join('-');
      return !Array.from(existingNames).some(
        (name) => name.startsWith(datePrefix) && tokenPart && name.includes(tokenPart)
      );
    });

    if (!chosen) {
      return res.status(200).json({ ok: true, published: false, reason: 'Sin noticias nuevas pendientes.' });
    }

    const prompt = `Eres editor jefe de Cholofino Noticias (Cuenca y Ecuador).
Redacta en español de Ecuador un nota clara y completa (180 a 420 palabras según lo que traiga el despacho; nunca rellenes) basado SOLO en este despacho de ${chosen.sourceName}. NUNCA inventes datos ni copies frases literales. Mantén "summary" corto (1-2 frases) para redes, y desarrolla todos los detalles, cifras, cronología y contexto en 2 o 3 secciones. Los subtítulos son propios de la noticia, nunca genéricos como "Contexto" o "Qué implica para la ciudadanía".
Responde ÚNICAMENTE JSON válido:
{
  "title": "Titular claro (max 110 chars)",
  "summary": "Resumen breve de 1-2 frases para redes (50-210 chars)",
  "category": "actualidad | politica | negocios | deportes | cultura",
  "zone": "Cuenca | Azuay | Quito | Guayaquil | Ecuador",
  "badge": "Etiqueta corta",
  "keyPoints": ["Clave 1 verificada", "Clave 2 verificada", "Clave 3 verificada"],
  "factBox": [
    {"label": "Zona / Alcance", "value": "..."},
    {"label": "Fuente principal", "value": "${chosen.sourceName}"},
    {"label": "Dato / Cifra clave", "value": "..."},
    {"label": "Estado / Fecha", "value": "..."}
  ],
  "citizenImpact": "Qué cambia o qué debe tomar en cuenta la ciudadanía en Cuenca o Ecuador...",
  "lead": "Párrafo inicial periodístico completo (3-4 oraciones)...",
  "sections": [
    {"heading": "<dato más útil de esta sección, en 4 a 9 palabras>", "paragraphs": ["...", "..."]},
    {"heading": "<otro dato propio de esta noticia>", "paragraphs": ["..."]}
  ],
  "tags": ["cuenca", "ecuador"]
}

DESPACHO COMPLETO:
Titular: ${chosen.title}
Texto: ${chosen.body}`;

    const rawJson = await callGeminiWithRetry(geminiKey!, geminiModel, prompt);
    const parsed = JSON.parse(rawJson) as {
      title: string;
      summary: string;
      category: string;
      zone: string;
      badge: string;
      keyPoints: string[];
      factBox: Array<{ label: string; value: string }>;
      citizenImpact: string;
      lead: string;
      sections: Array<{ heading: string; paragraphs: string[] }>;
      tags: string[];
    };

    const slug = `${diaEnEcuador(chosen.publishedAt)}-${slugify(parsed.title)}`.slice(0, 95);
    const finalPolicy = evaluatePublicationPolicy({
      title: parsed.title,
      summary: parsed.summary,
      indexEntries,
      maxDailyArticles,
      allowAutoCrimePublish: allowAutoCrime,
      forceDailyLimit: forceDaily,
    });
    if (!finalPolicy.allowed) {
      return res.status(200).json({
        ok: true,
        published: false,
        slug,
        reason: finalPolicy.reason,
        publishedToday: finalPolicy.publishedToday,
      });
    }
    const cat = ['actualidad', 'politica', 'negocios', 'deportes', 'cultura'].includes(parsed.category)
      ? parsed.category
      : 'actualidad';
    const zone = ['Cuenca', 'Azuay', 'Cañar', 'Quito', 'Guayaquil', 'Ecuador'].includes(parsed.zone)
      ? parsed.zone
      : 'Cuenca';

    const coverAssets = await generateUniqueCronCover(
      githubRepo,
      githubToken!,
      slug,
      parsed.title,
      cat,
      zone
    );
    const siteUrl = (process.env.SITE_URL || 'https://cholofino.com').replace(/\/$/, '');
    // Solo publicar en Facebook desde el cron si se generó una imagen única nueva (nunca reutilizar fallbacks repetidos)
    const fbDirect = coverAssets.hasUniqueCover
      ? await tryPublishCronToFacebook({
          siteUrl,
          slug,
          title: parsed.title.slice(0, 125),
          summary: parsed.summary.slice(0, 250),
          fbCard: coverAssets.fbCard,
        })
      : { published: false as const };

    const mdLines = [
      '---',
      `id: ${slug.slice(-16)}`,
      `slug: ${slug}`,
      `title: ${yamlScalar(parsed.title.slice(0, 125))}`,
      `summary: ${yamlScalar(parsed.summary.slice(0, 250))}`,
      `category: ${cat}`,
      `zone: ${zone}`,
      `badge: ${yamlScalar((parsed.badge || 'Cuenca').slice(0, 26))}`,
      `publishedAt: ${chosen.publishedAt}`,
      'author: Redacción Cholofino',
      `sourceName: ${yamlScalar(chosen.sourceName)}`,
      `sourceUrl: ${chosen.link}`,
      'sourceType: verified-media',
      `coverImage: ${coverAssets.webCover}`,
      `fbCardImage: ${coverAssets.fbCard}`,
      `imageCredit: ${yamlScalar(`${coverAssets.creditLabel} · Fuente: ${chosen.sourceName}`)}`,
      'keyPoints:',
      ...(parsed.keyPoints || []).slice(0, 4).map((k) => `  - ${yamlScalar(k.slice(0, 175))}`),
      'factBox:',
      ...(parsed.factBox || [])
        .slice(0, 5)
        .flatMap((fb) => [`  - label: ${yamlScalar(fb.label)}`, `    value: ${yamlScalar(fb.value)}`]),
      `citizenImpact: ${yamlScalar((parsed.citizenImpact || parsed.summary).slice(0, 400))}`,
      'tags:',
      ...((parsed.tags && parsed.tags.length ? parsed.tags : ['cuenca', 'ecuador']).slice(0, 6).map((t) => `  - ${slugify(t) || 'cuenca'}`)),
      'featured: false',
      ...(fbDirect.published ? ['fbPublished: true'] : []),
      ...(fbDirect.published && fbDirect.postId ? [`fbPostId: ${yamlScalar(fbDirect.postId)}`] : []),
      'readingMinutes: 2',
      '---',
      '',
      parsed.lead,
      '',
      ...(parsed.sections || []).flatMap((sec) => [`## ${sec.heading}`, '', ...sec.paragraphs, '']),
    ];

    const putRes = await fetch(
      `https://api.github.com/repos/${githubRepo}/contents/apps/web/src/content/news/${slug}.md`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${githubToken}`,
          'User-Agent': 'CholofinoCron/8.0',
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: `chore(cron): publicar ${slug}`,
          content: Buffer.from(mdLines.join('\n'), 'utf-8').toString('base64'),
          branch: 'main',
        }),
      }
    );

    if (!putRes.ok) {
      const errText = await putRes.text();
      await recordPublishFailure(
        githubRepo,
        githubToken!,
        'github-put-article',
        `HTTP ${putRes.status}: ${errText}`
      );
      return res.status(502).json({ ok: false, error: `GitHub PUT HTTP ${putRes.status}: ${errText}` });
    }

    return res.status(200).json({
      ok: true,
      published: true,
      slug,
      source: chosen.sourceName,
      fbPublished: fbDirect.published,
    });
  } catch (err) {
    const errMsg = (err as Error).message || String(err);
    await recordPublishFailure(githubRepo, githubToken!, 'cron-news-handler', errMsg);
    return res.status(500).json({ ok: false, error: errMsg });
  }
}
