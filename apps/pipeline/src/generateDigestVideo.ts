import dotenv from 'dotenv';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { ArticleFrontmatterSchema, esDelEnfoque, getEcuadorDateKey, isForeignCuencaSpainStory, type ArticleFrontmatter } from '@cholofino/shared';
import {
  buildProportionalWordTimings,
  type RemotionCaptionWord,
} from './media/remotionBridge.js';
import { armarYRevisar, titularHablado, type PlanoDibujado } from './media/reelDibujado.js';
import { abrirConLoNuevo, datoUtil, ordenarPorPeso, paraVoz, planosDeNota, type NotaResumen } from './media/resumenDiario.js';
import {
  esNotaDolorosa,
  invitacionDenuncias,
  loadFonts,
  loadWordTimingsJson,
  probeAudioDuration,
  synthesizeSpeechClip,
} from './media/videoGenerator.js';
import { mezclarSonido, unirVoces } from './media/sonido.js';
import {
  buildFirstCommentText,
  postFacebookCommentWithRetry,
  publishVideoToFacebookPage,
} from './publish/fbPublisher.js';
import { metaAuthHeaders, resolveFbGraphVersion } from './publish/metaGraph.js';
import { fetchWithRetry } from './utils/retryPolicy.js';
import { respetarTurnoDelRespaldo } from './utils/turnoDelRespaldo.js';

export function isTextPlateArticle(art: Pick<ArticleFrontmatter, 'imageCredit'>): boolean {
  return /placa editorial|placa de alerta/i.test(art.imageCredit || '');
}

export function isGenericDigestFillerTitle(
  art: Pick<ArticleFrontmatter, 'title' | 'summary'>
): boolean {
  const norm = `${art.title || ''} ${art.summary || ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^cuenca:\s*resumen\s+de\s+la\s+jornada\s+informativa/.test(norm)) {
    return true;
  }
  return (
    /(resumen\s+de\s+la\s+jornada\s+informativa|emision\s+informativa\s+de\s+la\s+fecha)/.test(
      norm
    ) &&
    /(acontecimientos\s+mas\s+relevantes|resumen\s+de\s+noticias\s+locales|actualidad\s+del\s+austro)/.test(
      norm
    )
  );
}

/**
 * Las tres notas del resumen: primero las de hoy, y entre ellas las que más pesan. El 22 de diciembre de 2026
 * se elegían solo por hora y el incendio de Mollobamba quedó fuera por una nota de cenas navideñas.
 */
export function selectTopDigestArticles(articles: ArticleFrontmatter[], hoy = toDigestDateStr()): ArticleFrontmatter[] {
  const recientes = articles
    // Lo de otras provincias tampoco entra. Una nota de Cuenca, España, que se haya publicado por error no se repite en el resumen.
    .filter((a) => !isGenericDigestFillerTitle(a) && !isForeignCuencaSpainStory(a.title, a.summary, a.sourceUrl) && esDelEnfoque({ ...a, enlace: a.sourceUrl }))
    .sort(
      (a, b) =>
        Number(isTextPlateArticle(a)) - Number(isTextPlateArticle(b)) ||
        new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
    );
  // La dirección lleva el día en que salió la nota; la fecha de la fuente puede ser de la noche anterior.
  const deHoy = recientes.filter((a) =>
    /^\d{4}-\d{2}-\d{2}-/.test(a.slug) ? a.slug.startsWith(`${hoy}-`) : getEcuadorDateKey(new Date(a.publishedAt)) === hoy
  );
  const elegidas = ordenarPorPeso(deHoy).slice(0, 3);
  for (const a of recientes) {
    if (elegidas.length >= 3) break;
    if (!elegidas.includes(a)) elegidas.push(a);
  }
  return abrirConLoNuevo(elegidas, deHoy);
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

/** Así se llama en la voz, en la pantalla y en Facebook. */
const NOMBRE_PROGRAMA = 'Cuenca en 60 segundos';

export function resolveDigestSiteUrl(raw?: string): string {
  const clean = (raw || '').trim().replace(/\/$/, '');
  if (!clean || /vercel\.app/i.test(clean)) return 'https://cholofino.com';
  return clean;
}

const NEWS_DIR = resolve(REPO_ROOT, 'apps/web/src/content/news');
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');
const DIGEST_STATE_PATH = resolve(REPO_ROOT, 'data/digest-state.json');

interface DigestState {
  lastDate?: string;
  videoUrl?: string;
  updatedAt?: string;
}

function truncateHeadline(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const sliced = clean.slice(0, Math.max(12, maxChars - 1)).replace(/\s+\S*$/, '').trim();
  return sliced || clean.slice(0, maxChars).trim();
}

/** Letras que la voz dice en unos 20 segundos: los resúmenes del 24, 26 y 28 de diciembre de 2026 fueron a 17 o 18 por segundo. */
export const LETRAS_DEL_RESUMEN = 345;

/** Todo lo que dice la voz, en orden. */
function letrasDelResumen(bloques: ReadonlyArray<{ titular: string; dato: string }>, top3: readonly NotaResumen[]): number {
  const invitacion = invitacionDenuncias(top3.map((n) => n.title).join('. '), '').voz;
  return [...bloques.flatMap((b) => [b.titular, b.dato]), invitacion, buildDigestOutro(top3).voz].filter(Boolean).join(' ').length;
}

/**
 * Un bloque por nota. Solo la primera, la más fuerte, lleva su dato útil, y solo si el video no pasa de unos 20 segundos.
 * El dato nunca se pierde: va siempre en el texto de Facebook.
 */
export function buildExpressDigestScript(top3: readonly NotaResumen[]): Array<{ titular: string; dato: string }> {
  const bloques = top3.slice(0, 3).map((n, i) => ({ titular: `${paraVoz(titularHablado(n.title))}.`, dato: i === 0 && datoUtil(n) ? `${paraVoz(datoUtil(n))}.` : '' }));
  return letrasDelResumen(bloques, top3) <= LETRAS_DEL_RESUMEN ? bloques : bloques.map((b) => ({ ...b, dato: '' }));
}

export function buildDigestOutro(top3: readonly NotaResumen[]): { voz: string; pregunta: string } {
  // Con muertes de por medio no se pregunta a la gente cuál le afecta más.
  const pregunta = top3.some((n) => esNotaDolorosa(n.title)) ? '' : '¿Cuál te afecta más: 1, 2 o 3?';
  return { voz: `${pregunta} Lee todo en cholofino.com.`.trim(), pregunta };
}

export function buildExpressDigestHeadline(
  top3: ReadonlyArray<Pick<ArticleFrontmatter, 'title'>>
): string {
  const lead = truncateHeadline(top3[0]?.title || 'Lo clave de Cuenca hoy', 68);
  return `⚡ ${lead} · ${NOMBRE_PROGRAMA}`;
}

/**
 * La primera línea es lo único que se lee sin tocar "Ver más": va la noticia más fuerte, no un encabezado igual cada noche.
 * "Cuenca en 60 segundos" se queda en el texto porque así se reconoce si el resumen de hoy ya salió.
 */
export function buildExpressDigestDescription(top3: readonly NotaResumen[]): string {
  const [primera, ...otras] = top3.slice(0, 3);
  if (!primera) return NOMBRE_PROGRAMA;
  const conDato = (n: NotaResumen, marca: string) => {
    const dato = datoUtil(n);
    return `${marca}${titularHablado(n.title)}${dato ? `\n${dato}.` : ''}`;
  };
  return [
    conDato(primera, ''),
    '',
    ...(otras.length ? ['También hoy en Cuenca y Azuay:', ...otras.map((n) => conDato(n, '▪️ ')), ''] : []),
    `${NOMBRE_PROGRAMA}, el resumen de Cholofino Noticias. Síguenos para verlo cada noche.`,
    '¿Pasa algo en tu barrio? Escríbenos por Messenger.',
  ].join('\n');
}

export function toDigestDateStr(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function loadDigestState(repoRoot = REPO_ROOT): DigestState {
  const statePath = resolve(repoRoot, 'data/digest-state.json');
  if (!existsSync(statePath)) return {};
  try {
    return JSON.parse(readFileSync(statePath, 'utf-8')) as DigestState;
  } catch {
    return {};
  }
}

function saveDigestState(state: DigestState, repoRoot = REPO_ROOT): void {
  const statePath = resolve(repoRoot, 'data/digest-state.json');
  const dir = dirname(statePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n', 'utf-8');
}

async function hasDigestPublishedOnFacebookToday(todayEc: string): Promise<boolean> {
  const pageId = process.env.FB_PAGE_ID?.trim();
  const pageToken = process.env.FB_PAGE_TOKEN?.trim();
  const graphVersion = resolveFbGraphVersion();
  if (!pageId || !pageToken) return false;

  const isDigestText = (text?: string): boolean => {
    const raw = String(text || '');
    return (
      /Las 3 noticias clave de Cuenca/i.test(raw) ||
      /Cuenca en 60 segundos/i.test(raw) ||
      /Cuenca en 30\s*s\b/i.test(raw) ||
      /Cuenca en 30 segundos/i.test(raw) ||
      /Resumen diario de Cholofino/i.test(raw) ||
      /#CuencaEn(?:60|30)s\b/i.test(raw)
    );
  };

  try {
    const [postsRes, reelsRes] = await Promise.all([
      fetchWithRetry(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/published_posts?fields=created_time,message&limit=10`,
        { method: 'GET', headers: metaAuthHeaders(pageToken) },
        { operation: 'digest_check_posts', service: 'facebook', maxAttempts: 3, timeoutMs: 8000 }
      ).catch(() => null),
      fetchWithRetry(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/video_reels?fields=created_time,description&limit=6`,
        { method: 'GET', headers: metaAuthHeaders(pageToken) },
        { operation: 'digest_check_reels', service: 'facebook', maxAttempts: 3, timeoutMs: 8000 }
      ).catch(() => null),
    ]);

    if (postsRes?.ok) {
      const json = (await postsRes.json()) as {
        data?: Array<{ created_time?: string; message?: string }>;
      };
      if (
        (json.data || []).some(
          (p) => p.created_time && toDigestDateStr(new Date(p.created_time)) === todayEc && isDigestText(p.message)
        )
      ) {
        return true;
      }
    }

    if (reelsRes?.ok) {
      const json = (await reelsRes.json()) as {
        data?: Array<{ created_time?: string; description?: string }>;
      };
      if (
        (json.data || []).some(
          (r) =>
            r.created_time && toDigestDateStr(new Date(r.created_time)) === todayEc && isDigestText(r.description)
        )
      ) {
        return true;
      }
    }
  } catch {
    // Continuar si el chequeo previo a Meta falla temporalmente
  }

  return false;
}

/**
 * Lee sponsors.json y resuelve un patrocinador activo para el cierre de "Cuenca en 60 segundos"
 * (prioriza patrocinadores locales pagos y hace fallback al patrocinador house activo).
 */
export function resolveActiveDigestSponsor(
  repoRoot: string
): { name: string; headline: string } | null {
  try {
    const sponsorsPath = resolve(repoRoot, 'apps/web/src/content/sponsors.json');
    if (!existsSync(sponsorsPath)) return null;
    const raw = JSON.parse(readFileSync(sponsorsPath, 'utf-8')) as {
      enabled?: boolean;
      sponsors?: Array<{
        id?: string;
        name?: string;
        tier?: string;
        active?: boolean;
        headline?: string;
      }>;
    };
    if (!raw.enabled || !Array.isArray(raw.sponsors)) return null;
    const active = raw.sponsors.filter((s) => Boolean(s && s.active && s.name));
    const paidLocal = active.find((s) => s.tier === 'local' && s.id !== 'local-pauta-cuenca');
    const chosen = paidLocal || active.find((s) => s.tier === 'house');
    if (!chosen?.name) return null;
    return {
      name: String(chosen.name).trim(),
      headline: String(chosen.headline || '').trim(),
    };
  } catch {
    return null;
  }
}

async function main() {
  const skipFb = process.argv.includes('--skip-fb');
  const force = process.argv.includes('--force');
  const todayStr = toDigestDateStr();

  if (!force) {
    const state = loadDigestState(REPO_ROOT);
    if (state.lastDate === todayStr) {
      console.log(`[Cuenca en 60 segundos] Ya se registró resumen diario para ${todayStr} en ${DIGEST_STATE_PATH}. Omitiendo.`);
      return;
    }
    if (!skipFb && (await hasDigestPublishedOnFacebookToday(todayStr))) {
      console.log(`[Cuenca en 60 segundos] Ya existe un resumen diario publicado hoy en Facebook (${todayStr}). Guardando estado.`);
      saveDigestState({ lastDate: todayStr, updatedAt: new Date().toISOString() }, REPO_ROOT);
      return;
    }
  }

  const files = readdirSync(NEWS_DIR).filter((f) => f.endsWith('.md'));
  const articles: ArticleFrontmatter[] = [];

  for (const f of files) {
    const raw = readFileSync(resolve(NEWS_DIR, f), 'utf-8');
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!match?.[1]) continue;
    articles.push(ArticleFrontmatterSchema.parse(YAML.parse(match[1])));
  }

  const top3 = selectTopDigestArticles(articles);
  if (top3.length < 3) {
    throw new Error('Se requieren al menos 3 notas publicadas para compilar Cuenca en 60 segundos.');
  }

  const slug = `cuenca-en-60-segundos-${todayStr}`;
  const videosDir = resolve(REPO_ROOT, 'apps/pipeline/out/videos');
  const workDir = resolve(REPO_ROOT, 'apps/pipeline/out/tmp-video', slug);
  if (!existsSync(videosDir)) mkdirSync(videosDir, { recursive: true });
  if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });

  console.log(`Compilando "Cuenca en 60 segundos" con: ${top3.map((a) => a.title).join(' | ')}`);

  const fonts = loadFonts();
  const voice = process.env.TTS_VOICE?.trim() || 'es-EC-LuisNeural';
  const guion = buildExpressDigestScript(top3);
  const cierre = buildDigestOutro(top3);
  let usedVoiceLabel = voice;

  // Cada frase va en su propio audio: así cada dibujo cambia justo cuando cambia lo que se dice.
  const PAUSA = 0.18;
  const audios: string[] = [];
  const captions: RemotionCaptionWord[] = [];
  let reloj = 0;
  const decir = async (texto: string): Promise<number> => {
    if (!texto) return 0;
    const id = `frase${audios.length + 1}`;
    const mp3 = resolve(workDir, `${id}.wav`);
    const marcas = resolve(workDir, `${id}.json`);
    usedVoiceLabel = await synthesizeSpeechClip(texto, voice, workDir, id, mp3, marcas);
    const dur = probeAudioDuration(mp3);
    const palabras = loadWordTimingsJson(marcas);
    captions.push(
      ...(palabras && palabras.length > 0
        ? palabras.map((w) => ({ word: w.word, start: reloj + w.start, end: reloj + w.end }))
        : buildProportionalWordTimings(texto, reloj + 0.04, Math.max(0.6, dur - 0.08)))
    );
    audios.push(mp3);
    reloj = Number((reloj + dur + PAUSA).toFixed(3));
    return Number((dur + PAUSA).toFixed(3));
  };

  // Abre con la noticia más fuerte. El nombre del programa está siempre arriba, y la fecha acompaña al primer titular.
  const fecha = new Intl.DateTimeFormat('es-EC', { timeZone: 'America/Guayaquil', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  const planos: PlanoDibujado[] = [];
  for (let i = 0; i < top3.length; i++) {
    const duracionTitular = await decir(guion[i]!.titular);
    const duracionDato = await decir(guion[i]!.dato);
    planos.push(...planosDeNota({ nota: top3[i]!, numero: i + 1, total: top3.length, duracionTitular, duracionDato, ...(i === 0 ? { etiqueta: `1 DE ${top3.length} · ${fecha.toUpperCase()}` } : {}) }));
  }
  // Denuncias sale en todos los videos.
  const invitacion = invitacionDenuncias(top3.map((n) => n.title).join('. '), '');
  planos.push({ escena: 'reportar', texto: 'cholofino.com/denuncias', etiqueta: invitacion.etiqueta, durationSec: await decir(invitacion.voz) });
  const outroStartSec = reloj;
  const outroDur = Number(((await decir(cierre.voz)) + 0.3).toFixed(3));
  const totalDuration = Number((outroStartSec + outroDur).toFixed(2));

  const vozCompleta = resolve(workDir, 'voz.wav');
  unirVoces(audios.map((ruta) => ({ ruta, pausa: PAUSA })), vozCompleta);
  const audioPath = resolve(workDir, 'audio.wav');
  mezclarSonido({ voz: vozCompleta, planos, duracion: totalDuration, tono: 'city', semilla: slug, workDir, sale: audioPath });

  const logoPath = resolve(WEB_PUBLIC_DIR, 'images/cholofino-logo-512.png');
  const sponsor = resolveActiveDigestSponsor(REPO_ROOT);
  const outMp4Path = resolve(videosDir, `${slug}.mp4`);
  await armarYRevisar({
    planos,
    textoCompleto: top3.map((n) => `${n.title}. ${n.summary}`).join(' '),
    props: {
      hook: top3[0]!.title,
      ...(cierre.pregunta ? { closingQuestion: cierre.pregunta } : {}),
      ...(sponsor ? { notaCierre: `Presentado por ${sponsor.name}` } : {}),
      captions,
      audioPath,
      sonidoListo: true,
      badgeLabel: 'Resumen',
      sourceLabel: NOMBRE_PROGRAMA,
      outroStartSec,
      ...(existsSync(logoPath) ? { logoPath } : {}),
    },
    outroDurationSec: outroDur,
    workDir,
    outMp4Path,
    fonts,
  });

  rmSync(workDir, { recursive: true, force: true });
  console.log(`✅ Cuenca en 60 segundos listo (${totalDuration}s, voz=${usedVoiceLabel}): ${outMp4Path}`);

  if (!skipFb) {
    try {
      if (await hasDigestPublishedOnFacebookToday(todayStr)) {
        console.log(
          `[Cuenca en 60 segundos] Ya apareció un resumen diario publicado hoy en Facebook (${todayStr}) mientras se renderizaba. Omitiendo subida duplicada.`
        );
        saveDigestState({ lastDate: todayStr, updatedAt: new Date().toISOString() }, REPO_ROOT);
        return;
      }
      const digestTitle = buildExpressDigestHeadline(top3);
      const digestArticleUrl = `${resolveDigestSiteUrl(process.env.SITE_URL)}/resumen-diario/`;
      const fbRes = await publishVideoToFacebookPage({
        videoPath: outMp4Path,
        title: digestTitle,
        description: buildExpressDigestDescription(top3),
        articleUrl: digestArticleUrl,
        // El enlace va en el primer comentario, no en el texto.
        linkInCaption: false,
        tags: ['CuencaEn60s', 'Cuenca', 'Azuay', 'Ecuador'],
        dryRun: false,
      });
      if (fbRes.published) {
        if (!fbRes.commentId && !fbRes.commentPermissionDenied && fbRes.videoId) {
          console.warn(
            `[Facebook Comentario] Reintentando primer comentario del resumen diario en ${fbRes.videoId}...`
          );
          const retryComment = await postFacebookCommentWithRetry(
            fbRes.videoId,
            buildFirstCommentText(digestTitle, digestArticleUrl),
            { initialDelayMs: 25000, maxAttempts: 4 }
          );
          if (retryComment.ok && retryComment.commentId) {
            console.log(
              `[Facebook Comentario] Primer comentario del resumen diario publicado en 2da ronda: ${retryComment.commentId}`
            );
          } else {
            console.warn(
              `[Facebook Comentario] No se pudo publicar el primer comentario del resumen diario en ${fbRes.videoId}: ${retryComment.lastError || 'error desconocido'}`
            );
          }
        }
        saveDigestState(
          {
            lastDate: todayStr,
            videoUrl: fbRes.videoUrl || fbRes.hostedAssetUrl,
            updatedAt: new Date().toISOString(),
          },
          REPO_ROOT
        );
        console.log(
          `[Facebook Video] Enviado a Cholofino Noticias: ${fbRes.videoUrl || fbRes.hostedAssetUrl}`
        );
      } else {
        console.log('[Facebook Video] Sin ZAPIER_VIDEO_WEBHOOK_URL ni FB_PAGE_TOKEN; guardado solo en local.');
      }
    } catch (err) {
      console.warn('[Facebook Video] Error al subir Cuenca en 60 segundos:', (err as Error).message);
    }
  }
}

const isDirectEntry =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  respetarTurnoDelRespaldo('Resumen del día');
  main().catch((err) => {
    console.error('Error generando Cuenca en 60 segundos:', err);
    process.exit(1);
  });
}
