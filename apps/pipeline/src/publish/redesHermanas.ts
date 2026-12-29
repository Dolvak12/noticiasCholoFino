/**
 * Lleva a Instagram y TikTok los reels que ya salieron en Facebook.
 *
 * - Instagram: API oficial de Meta, con el mismo token de la Página (hace falta el permiso instagram_content_publish).
 * - TikTok: por Buffer. TikTok no aprueba aplicaciones hechas solo para subir a cuentas propias, y sin aprobación
 *   todo video queda privado; Buffer ya tiene ese permiso.
 *
 * Las dos vienen apagadas. Se prenden con INSTAGRAM_PUBLISH_ENABLED=true y TIKTOK_PUBLISH_ENABLED=true.
 * Un fallo aquí nunca toca lo de Facebook. Ante la duda de si algo salió, no se repite: mejor uno menos que uno doble.
 */
import type { OutboxReceipt } from './outbox.js';
import { buildSmartHashtags, formatExternalSourceLine, sanitizeFacebookCaptionAntiSpam } from './fbPublisher.js';
import { getEcuadorHour } from './outboxPolicy.js';

export type RedHermana = 'instagram' | 'tiktok';

export interface EnvioHermano {
  /** preparando: aún no se pidió publicar. enviando: se pidió y falta confirmar. */
  estado: 'preparando' | 'enviando' | 'publicado' | 'fallido' | 'dudoso';
  id?: string;
  contenedor?: string;
  intentos: number;
  en: string;
  error?: string;
}

type ConRedes = Pick<
  OutboxReceipt,
  'slug' | 'title' | 'caption' | 'tags' | 'categoryLabel' | 'zone' | 'sourceName' | 'mode' | 'status' | 'nativeVideoUrl' | 'dispatchedAt' | 'priorityScore' | 'instagram' | 'tiktok'
>;

const HORA = 3600_000;
const MAX_INTENTOS = 3;
const MAX_CONTENEDOR_MS = 23 * HORA;

export interface AjustesRed {
  activa: boolean;
  maximoDiario: number;
  minutosEntre: number;
  horasDeVida: number;
}

function numero(valor: string | undefined, defecto: number, minimo: number): number {
  const n = Number.parseInt(valor?.trim() || '', 10);
  return Number.isFinite(n) ? Math.max(minimo, n) : defecto;
}

export function ajustesDe(red: RedHermana, env: NodeJS.ProcessEnv = process.env): AjustesRed {
  const p = red === 'instagram' ? 'INSTAGRAM' : 'TIKTOK';
  const credenciales =
    red === 'instagram'
      ? Boolean(env.INSTAGRAM_USER_ID?.trim() && env.FB_PAGE_TOKEN?.trim())
      : Boolean(env.BUFFER_API_KEY?.trim() && env.BUFFER_ORGANIZATION_ID?.trim() && env.BUFFER_TIKTOK_CHANNEL_ID?.trim());
  return {
    activa: env[`${p}_PUBLISH_ENABLED`]?.trim() === 'true' && credenciales,
    maximoDiario: numero(env[`${p}_MAX_DAILY_POSTS`], red === 'instagram' ? 5 : 3, 0),
    minutosEntre: numero(env[`${p}_MIN_GAP_MINUTES`], 90, 15),
    horasDeVida: 8,
  };
}

function diaEc(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date(ms));
}

/** Cuenta también lo dudoso: pudo haber salido. */
function ocupaCupo(e?: EnvioHermano): e is EnvioHermano {
  return e?.estado === 'publicado' || e?.estado === 'enviando' || e?.estado === 'dudoso';
}

/** El reel que toca: ya publicado en Facebook, con video en línea, reciente y el de mayor prioridad. */
export function elegirParaRed<T extends ConRedes>(
  items: readonly T[],
  red: RedHermana,
  ajustes: AjustesRed,
  ahora = Date.now()
): T | undefined {
  // Lo que quedó a medias se termina primero, sin gastar otro cupo.
  const aMedias = items.find((i) => i[red]?.estado === 'enviando' || (i[red]?.estado === 'preparando' && i[red]?.contenedor));
  if (aMedias) return aMedias;

  if (getEcuadorHour(ahora) < 6) return undefined;
  const enviados = items.map((i) => i[red]).filter(ocupaCupo);
  if (enviados.filter((e) => diaEc(Date.parse(e.en)) === diaEc(ahora)).length >= ajustes.maximoDiario) return undefined;
  const ultimo = Math.max(0, ...enviados.map((e) => Date.parse(e.en) || 0));
  if (ahora - ultimo < ajustes.minutosEntre * 60_000) return undefined;

  return items
    .filter((i) => {
      const salio = Date.parse(i.dispatchedAt || '');
      return (
        i.mode === 'video' &&
        i.status !== 'pending' &&
        i.status !== 'failed' &&
        Boolean(i.nativeVideoUrl?.startsWith('https://')) &&
        Number.isFinite(salio) &&
        ahora - salio >= 0 &&
        ahora - salio <= ajustes.horasDeVida * HORA &&
        (!i[red] || (i[red].estado === 'preparando' && i[red].intentos < MAX_INTENTOS))
      );
    })
    .sort((a, b) => (b.priorityScore ?? 0) - (a.priorityScore ?? 0) || Date.parse(b.dispatchedAt!) - Date.parse(a.dispatchedAt!))[0];
}

/** Allí los enlaces no se pueden tocar: se manda a la biografía. */
export function textoParaRed(item: ConRedes): string {
  const cuerpo = sanitizeFacebookCaptionAntiSpam(item.caption);
  const fuente = /📌\s*fuente:/i.test(cuerpo) ? '' : formatExternalSourceLine(item.sourceName);
  const etiquetas = buildSmartHashtags(item.tags, item.categoryLabel, item.zone, `${item.title} ${item.caption}`);
  return `${cuerpo}${fuente}\n\n🔗 Nota completa en cholofino.com (enlace en la biografía)\n\n${etiquetas}`.slice(0, 2100);
}

export interface Medios {
  fetchFn?: typeof fetch;
  dormir?: (ms: number) => Promise<void>;
  env?: NodeJS.ProcessEnv;
  /** Guarda el estado en disco antes de cada paso que no se puede deshacer. */
  guardar?: () => void;
  ahora?: () => number;
}

/** Nunca dejar un token en el registro ni en data/, que es público. */
function limpiar(texto: string, env: NodeJS.ProcessEnv): string {
  let t = texto.replace(/(access_token=)[^&\s"]+/gi, '$1***');
  for (const secreto of [env.FB_PAGE_TOKEN, env.BUFFER_API_KEY]) if (secreto?.trim()) t = t.split(secreto.trim()).join('***');
  return t.slice(0, 220);
}

async function graph(ruta: string, datos: Record<string, string>, metodo: 'GET' | 'POST', m: Medios) {
  const env = m.env ?? process.env;
  const base = `https://graph.facebook.com/${env.FB_GRAPH_VERSION?.trim() || 'v22.0'}/${ruta}`;
  const cuerpo = new URLSearchParams(datos);
  const cabeceras = { Authorization: `Bearer ${env.FB_PAGE_TOKEN?.trim()}` };
  const res = await (m.fetchFn ?? fetch)(metodo === 'GET' ? `${base}?${cuerpo}` : base, {
    method: metodo,
    headers: cabeceras,
    ...(metodo === 'POST' ? { body: cuerpo } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  const texto = await res.text();
  if (!res.ok) throw new Error(`Instagram HTTP ${res.status}: ${limpiar(texto, env)}`);
  return JSON.parse(texto) as { id?: string; status_code?: string; status?: string };
}

export async function publicarEnInstagram(item: ConRedes, m: Medios = {}): Promise<EnvioHermano> {
  const env = m.env ?? process.env;
  const ahora = m.ahora ?? Date.now;
  const dormir = m.dormir ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const usuario = encodeURIComponent(env.INSTAGRAM_USER_ID!.trim());
  const sello = () => new Date(ahora()).toISOString();
  const envio: EnvioHermano = (item.instagram = item.instagram ?? { estado: 'preparando', intentos: 0, en: sello() });

  try {
    if (envio.contenedor && ahora() - Date.parse(envio.en) > MAX_CONTENEDOR_MS) {
      envio.estado = envio.estado === 'enviando' ? 'dudoso' : 'fallido';
      envio.error = 'contenedor-vencido';
      return envio;
    }
    if (!envio.contenedor) {
      envio.intentos++;
      envio.en = sello();
      const creado = await graph(
        `${usuario}/media`,
        { media_type: 'REELS', video_url: item.nativeVideoUrl!, caption: textoParaRed(item), share_to_feed: 'true' },
        'POST',
        m
      );
      if (!creado.id) throw new Error('Instagram no devolvió el contenedor');
      envio.contenedor = creado.id;
      m.guardar?.();
    }

    // Meta pide mirar una vez por minuto, hasta cinco. Si no alcanza, sigue en la próxima vuelta.
    for (let i = 0; i < 5; i++) {
      const { status_code: codigo, status } = await graph(envio.contenedor, { fields: 'status_code,status' }, 'GET', m);
      if (codigo === 'PUBLISHED') {
        Object.assign(envio, { estado: 'publicado', error: undefined });
        return envio;
      }
      if (codigo === 'ERROR' || codigo === 'EXPIRED') {
        envio.estado = envio.intentos >= MAX_INTENTOS ? 'fallido' : 'preparando';
        envio.contenedor = undefined;
        envio.error = limpiar(`${codigo}: ${status || ''}`, env);
        return envio;
      }
      if (codigo === 'FINISHED') {
        // Ya se había pedido publicar y no consta: no se pide otra vez.
        if (envio.estado === 'enviando') {
          Object.assign(envio, { estado: 'dudoso', error: 'publicacion-sin-confirmar' });
          return envio;
        }
        Object.assign(envio, { estado: 'enviando', en: sello() });
        m.guardar?.();
        const publicado = await graph(`${usuario}/media_publish`, { creation_id: envio.contenedor }, 'POST', m);
        Object.assign(envio, { estado: 'publicado', id: publicado.id, error: undefined });
        return envio;
      }
      if (i < 4) await dormir(60_000);
    }
    return envio;
  } catch (err) {
    envio.error = limpiar((err as Error).message, env);
    if (envio.estado === 'preparando' && !envio.contenedor && envio.intentos >= MAX_INTENTOS) envio.estado = 'fallido';
    return envio;
  }
}

const CREAR_EN_BUFFER = `mutation Publicar($input: CreatePostInput!) {
  createPost(input: $input) {
    ... on PostActionSuccess { post { id } }
    ... on MutationError { message }
  }
}`;

async function buffer(url: string, cuerpo: unknown, m: Medios, cabeceras: Record<string, string> = {}) {
  const env = m.env ?? process.env;
  const res = await (m.fetchFn ?? fetch)(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.BUFFER_API_KEY!.trim()}`, ...cabeceras },
    body: JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(75_000),
  });
  const texto = await res.text();
  if (!res.ok) throw Object.assign(new Error(`Buffer HTTP ${res.status}: ${limpiar(texto, env)}`), { claro: res.status < 500 });
  return JSON.parse(texto);
}

/** Buffer no acepta el enlace del video en la publicación: primero se lo guarda y devuelve un número. */
async function subirABuffer(item: ConRedes, m: Medios): Promise<string> {
  const env = m.env ?? process.env;
  const dormir = m.dormir ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const organizationId = env.BUFFER_ORGANIZATION_ID!.trim();
  const subido = (await buffer(
    'https://uploads.buffer.com/uploads/url',
    { url: item.nativeVideoUrl, metadata: { filename: `${item.slug.slice(0, 80)}.mp4`, organizationId } },
    m,
    { Prefer: 'wait=60' }
  )) as { id?: string; status?: string };
  if (!subido.id) throw new Error('Buffer no devolvió el video');
  let estado = subido.status;
  for (const espera of [5, 10, 20, 40, 60]) {
    if (estado !== 'processing') break;
    await dormir(espera * 1000);
    const r = (await buffer(
      'https://api.buffer.com',
      {
        query: `query { assets(input: { organizationId: ${JSON.stringify(organizationId)}, ids: [${JSON.stringify(subido.id)}] }) { edges { node { id status } } } }`,
      },
      m
    )) as { data?: { assets?: { edges?: Array<{ node?: { id?: string; status?: string } }> } } };
    estado = r.data?.assets?.edges?.find((e) => e.node?.id === subido.id)?.node?.status ?? 'processing';
  }
  if (estado !== 'ready') throw new Error(`Buffer no terminó de recibir el video (${estado})`);
  return subido.id;
}

export async function publicarEnTikTok(item: ConRedes, m: Medios = {}): Promise<EnvioHermano> {
  const env = m.env ?? process.env;
  const ahora = m.ahora ?? Date.now;
  const envio: EnvioHermano = (item.tiktok = item.tiktok ?? { estado: 'preparando', intentos: 0, en: '' });
  if (envio.estado === 'enviando') {
    Object.assign(envio, { estado: 'dudoso', error: 'publicacion-sin-confirmar' });
    return envio;
  }
  Object.assign(envio, { intentos: envio.intentos + 1, en: new Date(ahora()).toISOString() });

  const rechazado = (motivo: string): EnvioHermano => {
    Object.assign(envio, {
      estado: envio.intentos >= MAX_INTENTOS ? 'fallido' : 'preparando',
      error: limpiar(motivo, env),
    });
    return envio;
  };

  let video: string;
  try {
    video = await subirABuffer(item, m);
  } catch (err) {
    return rechazado((err as Error).message);
  }

  envio.estado = 'enviando';
  m.guardar?.();
  try {
    const json = (await buffer(
      'https://api.buffer.com',
      {
        query: CREAR_EN_BUFFER,
        variables: {
          input: {
            channelId: env.BUFFER_TIKTOK_CHANNEL_ID!.trim(),
            text: textoParaRed(item),
            schedulingType: 'automatic',
            mode: 'customScheduled',
            dueAt: new Date(ahora() + 3 * 60_000).toISOString(),
            assets: [{ video: { id: video } }],
          },
        },
      },
      m
    )) as { data?: { createPost?: { post?: { id?: string }; message?: string } }; errors?: Array<{ message?: string }> };
    const id = json.data?.createPost?.post?.id;
    if (!id) return rechazado(json.data?.createPost?.message || json.errors?.[0]?.message || 'Buffer no devolvió la publicación');
    Object.assign(envio, { estado: 'publicado', id, error: undefined });
    return envio;
  } catch (err) {
    if ((err as { claro?: boolean }).claro) return rechazado((err as Error).message);
    // Sin respuesta clara: pudo haber entrado.
    Object.assign(envio, { estado: 'dudoso', error: limpiar((err as Error).message, env) });
    return envio;
  }
}

/** Un reel por red en cada vuelta. */
export async function llevarARedesHermanas(items: ConRedes[], m: Medios = {}): Promise<boolean> {
  let cambio = false;
  for (const red of ['instagram', 'tiktok'] as const) {
    const ajustes = ajustesDe(red, m.env);
    if (!ajustes.activa) continue;
    const item = elegirParaRed(items, red, ajustes, (m.ahora ?? Date.now)());
    if (!item) continue;
    const r = red === 'instagram' ? await publicarEnInstagram(item, m) : await publicarEnTikTok(item, m);
    cambio = true;
    console.log(`[${red === 'instagram' ? 'Instagram' : 'TikTok'}] ${item.slug}: ${r.estado}${r.error ? ` (${r.error})` : ''}`);
  }
  return cambio;
}
