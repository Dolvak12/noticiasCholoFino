import dotenv from 'dotenv';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { ArticleFrontmatterSchema, getEcuadorDateKey, type ArticleFrontmatter } from '@cholofino/shared';
import { renderNewsReelEditorialLite } from './media/editorialLiteRenderer.js';
import {
  buildProportionalWordTimings,
  mixVoiceAndBedToMp3,
  type RemotionCaptionWord,
  type RemotionSceneInput,
} from './media/remotionBridge.js';
import { datoUtil, escenasDeNota, ordenarPorPeso, paraVoz, titularHablado, type NotaResumen } from './media/resumenDiario.js';
import { revisarReel } from './media/revisionReel.js';
import {
  ensureMusicBedForTone,
  esNotaDolorosa,
  loadFonts,
  loadWordTimingsJson,
  probeAudioDuration,
  synthesizeSpeechClip,
} from './media/videoGenerator.js';
import { publishVideoToFacebookPage } from './publish/fbPublisher.js';
import { fetchWithRetry } from './utils/retryPolicy.js';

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
    .filter((a) => !isGenericDigestFillerTitle(a))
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
  return elegidas;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
dotenv.config({ path: resolve(REPO_ROOT, '.env') });
dotenv.config();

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

/** Un bloque por nota (titular y dato útil) y el cierre. */
export function buildExpressDigestScript(top3: readonly NotaResumen[]): Array<{ titular: string; dato: string }> {
  return top3.slice(0, 3).map((n) => ({ titular: `${paraVoz(titularHablado(n.title))}.`, dato: datoUtil(n) ? `${paraVoz(datoUtil(n))}.` : '' }));
}

export function buildDigestOutro(top3: readonly NotaResumen[]): { voz: string; pregunta: string } {
  // Con muertes de por medio no se pregunta a la gente cuál le afecta más.
  const pregunta = top3.some((n) => esNotaDolorosa(n.title)) ? '' : '¿Cuál te afecta más hoy?';
  return { voz: `${pregunta} Lee todo en cholofino.com.`.trim(), pregunta };
}

export function buildExpressDigestHeadline(
  top3: ReadonlyArray<Pick<ArticleFrontmatter, 'title'>>
): string {
  const lead = truncateHeadline(top3[0]?.title || 'Lo clave de Cuenca hoy', 68);
  return `⚡ ${lead} · Cuenca en 30s`;
}

export function buildExpressDigestDescription(top3: readonly NotaResumen[]): string {
  const bloques = top3.slice(0, 3).map((n, i) => {
    const dato = datoUtil(n);
    return `${i + 1}️⃣ ${titularHablado(n.title)}${dato ? `\n${dato}.` : ''}`;
  });
  return ['Lo que pasó hoy en Cuenca y Azuay:', '', ...bloques, '', '👇 ¿Pasa algo en tu barrio? Repórtalo en cholofino.com/denuncias'].join('\n');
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
  const graphVersion = process.env.FB_GRAPH_VERSION?.trim() || 'v22.0';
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
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/published_posts?fields=created_time,message&limit=10&access_token=${encodeURIComponent(pageToken)}`,
        { method: 'GET' },
        { operation: 'digest_check_posts', service: 'facebook', maxAttempts: 3, timeoutMs: 8000 }
      ).catch(() => null),
      fetchWithRetry(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(pageId)}/video_reels?fields=created_time,description&limit=6&access_token=${encodeURIComponent(pageToken)}`,
        { method: 'GET' },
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

  console.log(`Compilando "Cuenca en 30 segundos" con: ${top3.map((a) => a.title).join(' | ')}`);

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
    const mp3 = resolve(workDir, `${id}.mp3`);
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

  const tiempos: Array<{ duracionTitular: number; duracionDato: number }> = [];
  for (let i = 0; i < top3.length; i++) {
    const duracionTitular = await decir(guion[i]!.titular);
    tiempos.push({ duracionTitular, duracionDato: await decir(guion[i]!.dato) });
  }
  const outroStartSec = reloj;
  const outroDur = Number(((await decir(cierre.voz)) + 0.3).toFixed(3));
  const totalDuration = Number((outroStartSec + outroDur).toFixed(2));

  const vozCompleta = resolve(workDir, 'voz.mp3');
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      ...audios.flatMap((a) => ['-i', a]),
      '-filter_complex',
      `${audios.map((_, i) => `[${i}:a]aresample=24000,aformat=channel_layouts=mono,apad=pad_dur=${PAUSA}[a${i}]`).join(';')};${audios.map((_, i) => `[a${i}]`).join('')}concat=n=${audios.length}:v=0:a=1[v]`,
      '-map',
      '[v]',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '128k',
      vozCompleta,
    ],
    { stdio: 'pipe' }
  );
  const audioPath = resolve(workDir, 'audio.mp3');
  mixVoiceAndBedToMp3({
    voicePath: vozCompleta,
    musicBedPath: ensureMusicBedForTone(REPO_ROOT, 'city'),
    totalDurationSec: totalDuration,
    outAudioPath: audioPath,
    audioConfig: {
      enableSidechainDucking: true,
      bedBaseVolume: 0.18,
      duckThreshold: 0.03,
      duckRatio: 6,
      enableTransitionSfx: false,
      sfxVolume: 0,
    },
  });

  const logoPath = resolve(WEB_PUBLIC_DIR, 'images/cholofino-logo-512.png');
  const sponsor = resolveActiveDigestSponsor(REPO_ROOT);
  const outMp4Path = resolve(videosDir, `${slug}.mp4`);
  // El motor revisa su propio video. Si algo sale vacío o congelado lo rehace con dibujos sencillos, sin esperar a nadie.
  const armar = async (sencillo: boolean) => {
    const scenes: RemotionSceneInput[] = [];
    for (let i = 0; i < top3.length; i++) {
      scenes.push(...(await escenasDeNota({ nota: top3[i]!, numero: i + 1, total: top3.length, ...tiempos[i]!, workDir, fonts, sencillo })));
    }
    // Bajo el cierre queda el último dibujo: la tarjeta de marca entra deslizándose sobre él.
    scenes.push({ ...scenes[scenes.length - 1]!, durationSec: outroDur });
    await renderNewsReelEditorialLite({
      props: {
        hook: top3[0]!.title,
        sinGancho: true,
        ...(cierre.pregunta ? { closingQuestion: cierre.pregunta } : {}),
        ...(sponsor ? { notaCierre: `Presentado por ${sponsor.name}` } : {}),
        scenes,
        captions,
        audioPath,
        badgeLabel: 'Resumen',
        sourceLabel: 'Lo clave de hoy en Cuenca',
        outroStartSec,
        ...(existsSync(logoPath) ? { logoPath } : {}),
      },
      workDir,
      outMp4Path,
      fonts,
    });
    return revisarReel(outMp4Path, outroStartSec);
  };
  let fallas = await armar(false);
  if (fallas.length > 0) {
    console.warn(`[Resumen] Se rehace solo: ${fallas.map((f) => `${f.tipo} en ${f.segundo}s`).join(', ')}`);
    fallas = await armar(true);
  }
  if (fallas.length > 0) {
    rmSync(outMp4Path, { force: true });
    throw new Error(`El resumen no pasó la revisión automática: ${fallas.map((f) => `${f.tipo} en ${f.segundo}s`).join(', ')}`);
  }

  rmSync(workDir, { recursive: true, force: true });
  console.log(`✅ Cuenca en 60 segundos listo (${totalDuration}s, voz=${usedVoiceLabel}): ${outMp4Path}`);

  if (!skipFb) {
    try {
      const fbRes = await publishVideoToFacebookPage({
        videoPath: outMp4Path,
        title: buildExpressDigestHeadline(top3),
        description: buildExpressDigestDescription(top3),
        articleUrl: `${(process.env.SITE_URL || 'https://cholofino.com').replace(/\/$/, '')}/resumen-diario/`,
        tags: ['CuencaEn30s', 'Cuenca', 'Azuay', 'Ecuador'],
        dryRun: false,
      });
      if (fbRes.published) {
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
  main().catch((err) => {
    console.error('Error generando Cuenca en 60 segundos:', err);
    process.exit(1);
  });
}
